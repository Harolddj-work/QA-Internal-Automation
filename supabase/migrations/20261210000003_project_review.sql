ALTER TABLE public.projects ADD COLUMN qa_senior_id uuid REFERENCES public.profiles ON DELETE SET NULL;
ALTER TABLE public.qa_reviews ALTER COLUMN root_run_id DROP NOT NULL;
CREATE UNIQUE INDEX qa_reviews_one_open_project_idx ON public.qa_reviews (project_id)
  WHERE root_run_id IS NULL AND status IN ('submitted', 'in_review', 'approved');

CREATE FUNCTION public.qa_project_seniors(project uuid)
RETURNS TABLE (id uuid, name text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT p.id, coalesce(nullif(btrim(p.display_name), ''), p.email)
  FROM public.projects pr JOIN public.profiles p ON (p.id = pr.user_id OR EXISTS (
    SELECT 1 FROM public.project_members m WHERE m.project_id = pr.id AND m.user_id = p.id
  ))
  WHERE pr.id = project AND public.can_access_project(pr.id) AND p.qa_role = 'qa_senior'
    AND p.is_active AND NOT p.must_change_password
  ORDER BY 2, p.id;
$$;

CREATE FUNCTION public.qa_project_assignee(project uuid, submitter uuid)
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT s.id FROM public.projects pr JOIN public.qa_project_seniors(project) s ON s.id = pr.qa_senior_id
  WHERE pr.id = project AND s.id IS DISTINCT FROM submitter;
$$;

CREATE FUNCTION public.qa_assign_project_senior(project uuid, senior uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE current_senior uuid; senior_name text;
BEGIN
  SELECT qa_senior_id INTO current_senior FROM public.projects WHERE id = project
    AND (public.is_admin() OR (public.is_active_user() AND user_id = auth.uid())) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Only the project owner or an admin can assign the reviewer.' USING ERRCODE = '42501'; END IF;
  IF current_senior IS NOT DISTINCT FROM senior THEN RETURN; END IF;
  IF senior IS NOT NULL THEN
    SELECT name INTO senior_name FROM public.qa_project_seniors(project) WHERE id = senior;
    IF NOT FOUND THEN RAISE EXCEPTION 'Choose an active QA Senior on this project.' USING ERRCODE = '22023'; END IF;
  END IF;
  UPDATE public.projects SET qa_senior_id = senior WHERE id = project;
  UPDATE public.qa_reviews SET status = 'submitted', reviewer_id = NULL
    WHERE project_id = project AND root_run_id IS NULL AND status = 'in_review';
  INSERT INTO public.audit_logs (actor_id, action, target_type, target_id, metadata)
    VALUES (auth.uid(), 'qa.project_reviewer_changed', 'project', project::text, jsonb_build_object('reviewerName', senior_name));
END;
$$;

CREATE FUNCTION public.qa_project_review_snapshot(project uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH current_cases AS (
    SELECT id, current_version, case_key, content FROM public.qa_case_library WHERE project_id = project AND NOT retired
  ), latest_results AS (
    SELECT DISTINCT ON (c.id) c.id, r.id AS run_id, item->>'status' AS status
    FROM public.execution_runs r JOIN public.qa_jobs j ON j.run_id = r.id
    CROSS JOIN LATERAL jsonb_array_elements(j.result->'cases') AS entries(item)
    JOIN current_cases c ON item->>'caseId' = c.id::text AND item->>'version' = c.current_version::text
    WHERE r.project_id = project AND r.status = 'COMPLETED'
    ORDER BY c.id, r.created_at DESC, r.id DESC
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('caseId', c.id, 'key', c.case_key, 'title', c.content->>'title',
    'version', c.current_version, 'status', coalesce(r.status, 'NOT_RUN'), 'runId', r.run_id) ORDER BY c.case_key), '[]'::jsonb)
  FROM current_cases c LEFT JOIN latest_results r ON r.id = c.id;
$$;

CREATE FUNCTION public.qa_submit_project_review(project uuid, confirm_incomplete boolean DEFAULT false, note text DEFAULT '') RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE summary jsonb; review_id uuid;
BEGIN
  IF NOT public.qa_project_member(project) THEN RAISE EXCEPTION 'Project membership required.' USING ERRCODE = '42501'; END IF;
  PERFORM id FROM public.projects WHERE id = project FOR UPDATE;
  summary := public.qa_project_review_snapshot(project);
  IF jsonb_array_length(summary) = 0 THEN RAISE EXCEPTION 'Add a test case before submitting the project.' USING ERRCODE = '22023'; END IF;
  IF confirm_incomplete IS DISTINCT FROM true AND EXISTS (SELECT 1 FROM jsonb_array_elements(summary) x WHERE x->>'status' <> 'PASS') THEN
    RAISE EXCEPTION 'Some cases have not passed. Confirm that you want to send the whole project to QA Senior.' USING ERRCODE = '22023';
  END IF;
  IF length(coalesce(note, '')) > 2000 THEN RAISE EXCEPTION 'Notes are limited to 2000 characters.' USING ERRCODE = '22023'; END IF;
  INSERT INTO public.qa_reviews (project_id, submitted_by, snapshot, submission_note)
    VALUES (project, auth.uid(), summary, coalesce(btrim(note), '')) RETURNING id INTO review_id;
  INSERT INTO public.audit_logs (actor_id, action, target_type, target_id, metadata)
    VALUES (auth.uid(), 'qa.review_submitted', 'qa_review', review_id::text, jsonb_build_object('projectId', project));
  RETURN review_id;
END;
$$;

ALTER FUNCTION public.qa_review_action(uuid,text,text,jsonb) RENAME TO qa_review_action_core;
REVOKE ALL ON FUNCTION public.qa_review_action_core(uuid,text,text,jsonb) FROM PUBLIC, anon, authenticated;
CREATE FUNCTION public.qa_review_action(review_id uuid, decision text, note text DEFAULT '', waivers jsonb DEFAULT '{}'::jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE item public.qa_reviews; assigned uuid;
BEGIN
  SELECT * INTO item FROM public.qa_reviews WHERE id = review_id;
  IF NOT FOUND OR NOT public.can_access_project(item.project_id) THEN RAISE EXCEPTION 'Review not available.' USING ERRCODE = '42501'; END IF;
  IF item.root_run_id IS NULL THEN
    -- Serialize review actions with project reviewer changes.
    PERFORM id FROM public.projects WHERE id = item.project_id FOR UPDATE;
    SELECT * INTO item FROM public.qa_reviews WHERE id = review_id FOR UPDATE;
    IF decision = 'claim' THEN
      assigned := public.qa_project_assignee(item.project_id, item.submitted_by);
      IF assigned IS NOT NULL AND assigned IS DISTINCT FROM auth.uid() THEN
        RAISE EXCEPTION 'This project is assigned to another QA Senior.' USING ERRCODE = '42501';
      END IF;
    END IF;
    IF decision IN ('approve', 'release') AND EXISTS (SELECT 1 FROM jsonb_array_elements(item.snapshot) x
      WHERE x->>'status' NOT IN ('PASS','FLAKY','SKIPPED')) THEN
      RAISE EXCEPTION 'Return this project to QA to resolve failed, blocked, errored, or untested cases before approval.' USING ERRCODE = '22023';
    END IF;
  END IF;
  PERFORM public.qa_review_action_core(review_id, decision, note, waivers);
END;
$$;

CREATE OR REPLACE VIEW public.qa_review_queue WITH (security_invoker = true) AS
  SELECT r.id, r.project_id, r.status, r.submitted_at, p.name AS project_name
  FROM public.qa_reviews r JOIN public.projects p ON p.id = r.project_id
  WHERE (public.qa_role() = 'qa_manager' AND r.status = 'approved')
     OR (public.qa_role() = 'qa_senior' AND public.qa_project_member(r.project_id) AND r.submitted_by IS DISTINCT FROM auth.uid()
       AND ((r.status = 'submitted' AND (r.root_run_id IS NOT NULL OR public.qa_project_assignee(r.project_id, r.submitted_by) IS NULL
         OR public.qa_project_assignee(r.project_id, r.submitted_by) = auth.uid()))
       OR (r.status = 'in_review' AND r.reviewer_id = auth.uid())));

CREATE FUNCTION public.qa_project_review_events(project uuid)
RETURNS TABLE (id uuid, action text, actor text, reason text, created_at timestamptz, review_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT a.id, a.action, coalesce(nullif(btrim(p.display_name), ''), p.email, 'Former or system user'),
    CASE a.action WHEN 'qa.review_submitted' THEN nullif(r.submission_note, '')
      WHEN 'qa.review_senior_return' THEN r.review_note WHEN 'qa.review_manager_return' THEN r.decision_note
      WHEN 'qa.review_approve' THEN r.review_note WHEN 'qa.review_release' THEN r.decision_note
      WHEN 'qa.project_reviewer_changed' THEN a.metadata->>'reviewerName' END, a.created_at, r.id
  FROM public.audit_logs a LEFT JOIN public.profiles p ON p.id = a.actor_id
  LEFT JOIN public.qa_reviews r ON a.target_type = 'qa_review' AND a.target_id = r.id::text
  WHERE public.can_access_project(project) AND ((r.project_id = project AND a.action LIKE 'qa.review_%')
    OR (a.target_type = 'project' AND a.target_id = project::text AND a.action = 'qa.project_reviewer_changed'))
  ORDER BY a.created_at DESC, a.id DESC LIMIT 50;
$$;

-- Also covers installations where the earlier standalone restore migration was skipped.
CREATE OR REPLACE FUNCTION public.qa_restore_case(project uuid, target uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT public.qa_project_member(project) THEN RAISE EXCEPTION 'Project membership required.' USING ERRCODE = '42501'; END IF;
  UPDATE public.qa_cases SET retired = false WHERE id = target AND project_id = project AND retired;
  IF FOUND THEN
    INSERT INTO public.audit_logs (actor_id, action, target_type, target_id, metadata)
      VALUES (auth.uid(), 'qa.case_restored', 'qa_case', target::text, jsonb_build_object('projectId', project));
  ELSIF NOT EXISTS (SELECT 1 FROM public.qa_cases WHERE id = target AND project_id = project) THEN
    RAISE EXCEPTION 'Test case not found.' USING ERRCODE = '22023';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.qa_project_seniors(uuid), public.qa_project_assignee(uuid,uuid), public.qa_assign_project_senior(uuid,uuid),
  public.qa_project_review_snapshot(uuid), public.qa_submit_project_review(uuid,boolean,text), public.qa_review_action(uuid,text,text,jsonb),
  public.qa_project_review_events(uuid), public.qa_restore_case(uuid,uuid), public.qa_submit_review(uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.qa_project_seniors(uuid), public.qa_project_assignee(uuid,uuid), public.qa_assign_project_senior(uuid,uuid),
  public.qa_project_review_snapshot(uuid), public.qa_submit_project_review(uuid,boolean,text), public.qa_review_action(uuid,text,text,jsonb),
  public.qa_project_review_events(uuid), public.qa_restore_case(uuid,uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';
