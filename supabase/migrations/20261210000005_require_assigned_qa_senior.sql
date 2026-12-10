CREATE FUNCTION public.qa_project_senior_candidates(project uuid)
RETURNS TABLE (id uuid, name text, email text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT p.id, coalesce(nullif(btrim(p.display_name), ''), p.email), p.email
  FROM public.profiles p
  WHERE p.qa_role = 'qa_senior' AND p.is_active AND NOT p.must_change_password
    AND EXISTS (SELECT 1 FROM public.projects pr WHERE pr.id = project
      AND (public.is_admin() OR (public.is_active_user() AND pr.user_id = auth.uid())))
  ORDER BY 2, p.id;
$$;

REVOKE ALL ON FUNCTION public.qa_project_senior_candidates(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.qa_project_senior_candidates(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.qa_assign_project_senior(project uuid, senior uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE project_owner uuid; current_senior uuid; senior_name text; open_review public.qa_reviews;
BEGIN
  SELECT user_id, qa_senior_id INTO project_owner, current_senior FROM public.projects WHERE id = project
    AND (public.is_admin() OR (public.is_active_user() AND user_id = auth.uid())) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Only the project owner or an admin can assign the QA Senior.' USING ERRCODE = '42501'; END IF;

  SELECT * INTO open_review FROM public.qa_reviews WHERE project_id = project AND root_run_id IS NULL
    AND status IN ('submitted', 'in_review');
  IF senior IS NULL THEN
    IF current_senior IS NULL THEN RETURN; END IF;
    IF open_review.id IS NOT NULL THEN
      RAISE EXCEPTION 'Choose a replacement QA Senior while the project is waiting for or in senior review.' USING ERRCODE = '22023';
    END IF;
  ELSE
    IF open_review.submitted_by = senior THEN
      RAISE EXCEPTION 'Choose a QA Senior other than the person who submitted the project.' USING ERRCODE = '22023';
    END IF;
    SELECT name INTO senior_name FROM public.qa_project_senior_candidates(project) WHERE id = senior;
    IF NOT FOUND THEN RAISE EXCEPTION 'Choose an active QA Senior who has completed password setup.' USING ERRCODE = '22023'; END IF;
    IF senior <> project_owner THEN
      INSERT INTO public.project_members (project_id, user_id) VALUES (project, senior) ON CONFLICT DO NOTHING;
    END IF;
    IF current_senior = senior THEN RETURN; END IF;
  END IF;

  UPDATE public.projects SET qa_senior_id = senior WHERE id = project;
  UPDATE public.qa_reviews SET status = 'submitted', reviewer_id = NULL
    WHERE id = open_review.id AND status = 'in_review' AND reviewer_id IS DISTINCT FROM senior;
  INSERT INTO public.audit_logs (actor_id, action, target_type, target_id, metadata)
    VALUES (auth.uid(), 'qa.project_reviewer_changed', 'project', project::text, jsonb_build_object('reviewerName', senior_name));
END;
$$;

CREATE OR REPLACE FUNCTION public.qa_submit_project_review(project uuid, confirm_incomplete boolean DEFAULT false, note text DEFAULT '') RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE summary jsonb; review_id uuid;
BEGIN
  IF NOT public.qa_project_member(project) THEN RAISE EXCEPTION 'Project membership required.' USING ERRCODE = '42501'; END IF;
  PERFORM id FROM public.projects WHERE id = project FOR UPDATE;
  IF NOT public.qa_project_member(project) THEN RAISE EXCEPTION 'Project membership required.' USING ERRCODE = '42501'; END IF;
  IF public.qa_project_assignee(project, auth.uid()) IS NULL THEN
    RAISE EXCEPTION 'Assign an active QA Senior other than the person submitting before sending the project for review.' USING ERRCODE = '22023';
  END IF;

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

CREATE OR REPLACE FUNCTION public.qa_review_action(review_id uuid, decision text, note text DEFAULT '', waivers jsonb DEFAULT '{}'::jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE item public.qa_reviews; assigned uuid;
BEGIN
  SELECT * INTO item FROM public.qa_reviews WHERE id = review_id;
  IF NOT FOUND OR NOT public.can_access_project(item.project_id) THEN RAISE EXCEPTION 'Review not available.' USING ERRCODE = '42501'; END IF;
  IF item.root_run_id IS NULL THEN
    SELECT qa_senior_id INTO assigned FROM public.projects WHERE id = item.project_id FOR UPDATE;
    SELECT * INTO item FROM public.qa_reviews WHERE id = review_id FOR UPDATE;
    IF decision IN ('claim', 'approve', 'senior_return') AND assigned IS NOT NULL
      AND public.qa_project_assignee(item.project_id, item.submitted_by) IS DISTINCT FROM auth.uid() THEN
      RAISE EXCEPTION 'Only the assigned QA Senior can review this project.' USING ERRCODE = '42501';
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
       AND (r.root_run_id IS NOT NULL OR p.qa_senior_id IS NULL OR public.qa_project_assignee(r.project_id, r.submitted_by) = auth.uid())
       AND (r.status = 'submitted' OR (r.status = 'in_review' AND r.reviewer_id = auth.uid())));

NOTIFY pgrst, 'reload schema';
