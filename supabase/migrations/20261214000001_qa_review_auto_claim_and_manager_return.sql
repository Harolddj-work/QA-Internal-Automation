-- Stage 3.6.2 & 3.6.3 (+ Revision Guard): Automatic Review Claiming, QA Manager Return to QA Senior, & Optimistic Concurrency
-- - Adds revision integer NOT NULL DEFAULT 1 to public.qa_reviews and increments atomically on every state transition or reviewer reassignment.
-- - Drops legacy 4-argument qa_review_action / qa_review_action_core overloads so callers cannot bypass expected_revision validation.
-- - Auto-claims explicitly assigned project reviews upon submission (status = 'in_review', reviewer_id = assigned QA Senior).
-- - Preserves backward-compatible manual 'claim' for any legacy status = 'submitted' reviews.
-- - Routes QA Manager 'manager_return' back to the assigned QA Senior (status = 'in_review') instead of closing to 'returned'.
-- - Validates legacy run-level review reviewers against active project QA Seniors before reassigning on manager return.
-- - Preserves per-event historical notes (including explicit NULL notes) in audit_logs.metadata without falling back to later notes.
-- - Re-asserts internal SECURITY DEFINER / search_path / EXECUTE restrictions on qa_review_action_core.
-- - Adds partial index on certified reviews for Stage 3.7 Certified Projects directory queries.

ALTER TABLE public.qa_reviews
  ADD COLUMN IF NOT EXISTS revision integer NOT NULL DEFAULT 1 CHECK (revision >= 1);

-- Remove legacy 4-argument overloads so stale-action protection cannot be bypassed.
DROP FUNCTION IF EXISTS public.qa_review_action(uuid, text, text, jsonb);
DROP FUNCTION IF EXISTS public.qa_review_action_core(uuid, text, text, jsonb);

CREATE OR REPLACE FUNCTION public.qa_assign_project_senior(project uuid, senior uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE project_owner uuid; current_senior uuid; senior_name text; open_review public.qa_reviews;
BEGIN
  SELECT user_id, qa_senior_id INTO project_owner, current_senior FROM public.projects WHERE id = project
    AND (public.is_admin() OR (public.is_active_user() AND user_id = auth.uid())) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Only the project owner or an admin can assign the QA Senior.' USING ERRCODE = '42501'; END IF;

  SELECT * INTO open_review FROM public.qa_reviews WHERE project_id = project AND root_run_id IS NULL
    AND status IN ('submitted', 'in_review', 'approved') FOR UPDATE;
  IF senior IS NULL THEN
    IF current_senior IS NULL THEN RETURN; END IF;
    IF open_review.id IS NOT NULL THEN
      RAISE EXCEPTION 'Choose a replacement QA Senior while the project has an open review.' USING ERRCODE = '22023';
    END IF;
  ELSE
    IF open_review.id IS NOT NULL AND open_review.submitted_by = senior THEN
      RAISE EXCEPTION 'Choose a QA Senior other than the person who submitted the project.' USING ERRCODE = '22023';
    END IF;
    SELECT name INTO senior_name FROM public.qa_project_senior_candidates(project) WHERE id = senior;
    IF NOT FOUND THEN RAISE EXCEPTION 'Choose an active QA Senior who has completed password setup.' USING ERRCODE = '22023'; END IF;
    IF senior <> project_owner THEN
      INSERT INTO public.project_members (project_id, user_id) VALUES (project, senior) ON CONFLICT DO NOTHING;
    END IF;
    IF current_senior = senior AND (
      open_review.id IS NULL
      OR open_review.status = 'approved'
      OR (open_review.status = 'in_review' AND open_review.reviewer_id = senior)
    ) THEN
      RETURN;
    END IF;
  END IF;

  UPDATE public.projects SET qa_senior_id = senior WHERE id = project;
  IF open_review.id IS NOT NULL AND senior IS NOT NULL THEN
    IF open_review.status IN ('submitted', 'in_review') THEN
      UPDATE public.qa_reviews
        SET status = 'in_review', reviewer_id = senior, revision = revision + 1
        WHERE id = open_review.id AND status IN ('submitted', 'in_review');
    ELSIF open_review.status = 'approved' AND current_senior IS DISTINCT FROM senior THEN
      UPDATE public.qa_reviews
        SET revision = revision + 1
        WHERE id = open_review.id AND status = 'approved';
    END IF;
  END IF;
  INSERT INTO public.audit_logs (actor_id, action, target_type, target_id, metadata)
    VALUES (auth.uid(), 'qa.project_reviewer_changed', 'project', project::text, jsonb_build_object('reviewerName', senior_name));
END;
$$;

CREATE OR REPLACE FUNCTION public.qa_submit_project_review(project uuid, confirm_incomplete boolean DEFAULT false, note text DEFAULT '') RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE summary jsonb; review_id uuid; assignee uuid; clean_note text;
BEGIN
  IF NOT public.qa_project_member(project) THEN RAISE EXCEPTION 'Project membership required.' USING ERRCODE = '42501'; END IF;
  PERFORM id FROM public.projects WHERE id = project FOR UPDATE;
  IF NOT public.qa_project_member(project) THEN RAISE EXCEPTION 'Project membership required.' USING ERRCODE = '42501'; END IF;

  assignee := public.qa_project_assignee(project, auth.uid());
  IF assignee IS NULL THEN
    RAISE EXCEPTION 'Assign an active QA Senior other than the person submitting before sending the project for review.' USING ERRCODE = '22023';
  END IF;

  summary := public.qa_project_review_snapshot(project);
  IF jsonb_array_length(summary) = 0 THEN RAISE EXCEPTION 'Add a test case before submitting the project.' USING ERRCODE = '22023'; END IF;
  IF confirm_incomplete IS DISTINCT FROM true AND EXISTS (SELECT 1 FROM jsonb_array_elements(summary) x WHERE x->>'status' <> 'PASS') THEN
    RAISE EXCEPTION 'Some cases have not passed. Confirm that you want to send the whole project to QA Senior.' USING ERRCODE = '22023';
  END IF;
  IF length(coalesce(note, '')) > 2000 THEN RAISE EXCEPTION 'Notes are limited to 2000 characters.' USING ERRCODE = '22023'; END IF;

  clean_note := coalesce(btrim(note), '');
  INSERT INTO public.qa_reviews (project_id, submitted_by, reviewer_id, status, revision, snapshot, submission_note)
    VALUES (project, auth.uid(), assignee, 'in_review', 1, summary, clean_note) RETURNING id INTO review_id;
  -- Always include explicit 'note' key (nullable) so history never falls back to a later note.
  INSERT INTO public.audit_logs (actor_id, action, target_type, target_id, metadata)
    VALUES (auth.uid(), 'qa.review_submitted', 'qa_review', review_id::text,
      jsonb_build_object('projectId', project, 'assignedReviewerId', assignee, 'note', nullif(clean_note, '')));
  RETURN review_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.qa_review_action_core(review_id uuid, decision text, expected_revision integer, note text DEFAULT '', waivers jsonb DEFAULT '{}'::jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE item public.qa_reviews; next_status text; needed integer; exception_statuses text[]; target_reviewer uuid; clean_note text;
BEGIN
  IF expected_revision IS NULL OR expected_revision < 1 THEN
    RAISE EXCEPTION 'A valid review revision is required.' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO item FROM public.qa_reviews WHERE id = review_id FOR UPDATE;
  IF NOT FOUND OR NOT public.can_access_project(item.project_id) THEN RAISE EXCEPTION 'Review not available.' USING ERRCODE = '42501'; END IF;
  IF item.revision IS DISTINCT FROM expected_revision THEN
    RAISE EXCEPTION 'This review was updated in another session. Reload before submitting a decision.' USING ERRCODE = '40001';
  END IF;
  IF length(coalesce(note, '')) > 2000 THEN RAISE EXCEPTION 'Notes are limited to 2000 characters.' USING ERRCODE = '22023'; END IF;
  clean_note := nullif(btrim(note), '');

  IF decision IN ('claim','approve','senior_return') THEN
    IF public.qa_role() IS DISTINCT FROM 'qa_senior' OR NOT public.qa_project_member(item.project_id) OR item.submitted_by = auth.uid()
      OR (decision = 'claim' AND item.status <> 'submitted')
      OR (decision <> 'claim' AND (item.status <> 'in_review' OR item.reviewer_id IS DISTINCT FROM auth.uid())) THEN
      RAISE EXCEPTION 'This review action is not available to you.' USING ERRCODE = '42501';
    END IF;
    IF decision = 'senior_return' AND clean_note IS NULL THEN RAISE EXCEPTION 'Enter a return reason.' USING ERRCODE = '22023'; END IF;
    IF decision = 'approve' AND clean_note IS NULL AND EXISTS (
      SELECT 1 FROM jsonb_array_elements(item.snapshot) x WHERE x->>'status' IN ('FLAKY','SKIPPED')
    ) THEN RAISE EXCEPTION 'Explain the recommended exceptions.' USING ERRCODE = '22023'; END IF;

    next_status := CASE decision WHEN 'claim' THEN 'in_review' WHEN 'approve' THEN 'approved' ELSE 'returned' END;
    UPDATE public.qa_reviews SET
      status = next_status,
      revision = item.revision + 1,
      reviewer_id = auth.uid(),
      review_note = CASE WHEN decision = 'claim' THEN item.review_note ELSE clean_note END,
      decision_note = CASE WHEN decision = 'approve' THEN NULL ELSE item.decision_note END,
      reviewed_at = CASE WHEN decision <> 'claim' THEN clock_timestamp() ELSE item.reviewed_at END
      WHERE id = review_id;

  ELSIF decision IN ('release','manager_return') THEN
    IF public.qa_role() IS DISTINCT FROM 'qa_manager' OR item.status <> 'approved' THEN RAISE EXCEPTION 'Only a QA Manager can decide an approved review.' USING ERRCODE = '42501'; END IF;
    IF decision = 'manager_return' AND clean_note IS NULL THEN RAISE EXCEPTION 'Enter a return reason.' USING ERRCODE = '22023'; END IF;
    exception_statuses := CASE WHEN item.root_run_id IS NULL THEN ARRAY['FLAKY', 'SKIPPED', 'NOT_RUN'] ELSE ARRAY['FLAKY', 'SKIPPED'] END;
    SELECT count(*) INTO needed FROM jsonb_array_elements(item.snapshot) x WHERE x->>'status' = ANY(exception_statuses);
    IF decision = 'release' THEN
      IF jsonb_typeof(waivers) IS DISTINCT FROM 'object' THEN
        RAISE EXCEPTION 'Provide a reason for every case that needs an exception.' USING ERRCODE = '22023';
      END IF;
      IF (SELECT count(*) FROM jsonb_object_keys(waivers)) <> needed OR EXISTS (
        SELECT 1 FROM jsonb_array_elements(item.snapshot) x WHERE x->>'status' = ANY(exception_statuses)
          AND (jsonb_typeof(waivers -> (x->>'caseId')) IS DISTINCT FROM 'string'
            OR coalesce(waivers->>(x->>'caseId'), '') !~ '[^[:space:]]'
            OR length(waivers->>(x->>'caseId')) > 1000)
      ) THEN RAISE EXCEPTION 'Provide a reason for every case that needs an exception.' USING ERRCODE = '22023'; END IF;
    END IF;

    IF decision = 'manager_return' THEN
      IF item.root_run_id IS NULL THEN
        -- Project-level review: route back to active, eligible assigned QA Senior.
        target_reviewer := public.qa_project_assignee(item.project_id, item.submitted_by);
      ELSE
        -- Legacy run-level review: verify previous reviewer is still an active, eligible QA Senior member.
        SELECT s.id INTO target_reviewer
        FROM public.qa_project_seniors(item.project_id) s
        WHERE s.id = item.reviewer_id AND s.id IS DISTINCT FROM item.submitted_by;
      END IF;
      -- Fall back to 'submitted' (unassigned) only if the prior senior is no longer active/eligible/member.
      next_status := CASE WHEN target_reviewer IS NOT NULL THEN 'in_review' ELSE 'submitted' END;
      UPDATE public.qa_reviews SET
        status = next_status,
        revision = item.revision + 1,
        reviewer_id = target_reviewer,
        manager_id = auth.uid(),
        decision_note = clean_note,
        manager_name = (SELECT coalesce(nullif(display_name, ''), email) FROM public.profiles WHERE id = auth.uid()),
        exceptions = '{}'::jsonb,
        certified_at = NULL
        WHERE id = review_id;
    ELSE
      next_status := CASE WHEN needed > 0 THEN 'certified_with_exceptions' ELSE 'certified' END;
      UPDATE public.qa_reviews SET
        status = next_status,
        revision = item.revision + 1,
        manager_id = auth.uid(),
        decision_note = clean_note,
        manager_name = (SELECT coalesce(nullif(display_name, ''), email) FROM public.profiles WHERE id = auth.uid()),
        exceptions = waivers,
        certified_at = clock_timestamp()
        WHERE id = review_id;
    END IF;
  ELSE RAISE EXCEPTION 'Invalid review action.' USING ERRCODE = '22023'; END IF;

  -- Always include explicit 'note' key (nullable) so intentionally empty notes are preserved distinctly from legacy rows.
  INSERT INTO public.audit_logs (actor_id, action, target_type, target_id, metadata) VALUES (
    auth.uid(),
    'qa.review_' || decision,
    'qa_review',
    review_id::text,
    jsonb_build_object('projectId', item.project_id, 'status', next_status, 'revision', item.revision + 1, 'note', clean_note)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.qa_review_action(review_id uuid, decision text, expected_revision integer, note text DEFAULT '', waivers jsonb DEFAULT '{}'::jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE item public.qa_reviews; assigned uuid;
BEGIN
  IF expected_revision IS NULL OR expected_revision < 1 THEN
    RAISE EXCEPTION 'A valid review revision is required.' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO item FROM public.qa_reviews WHERE id = review_id;
  IF NOT FOUND OR NOT public.can_access_project(item.project_id) THEN RAISE EXCEPTION 'Review not available.' USING ERRCODE = '42501'; END IF;

  IF item.root_run_id IS NULL THEN
    -- Serialize review actions with project reviewer changes using consistent lock order (projects -> qa_reviews).
    SELECT qa_senior_id INTO assigned FROM public.projects WHERE id = item.project_id FOR UPDATE;
    SELECT * INTO item FROM public.qa_reviews WHERE id = review_id FOR UPDATE;
    IF item.revision IS DISTINCT FROM expected_revision THEN
      RAISE EXCEPTION 'This review was updated in another session. Reload before submitting a decision.' USING ERRCODE = '40001';
    END IF;
    IF decision IN ('claim', 'approve', 'senior_return') AND assigned IS NOT NULL
      AND public.qa_project_assignee(item.project_id, item.submitted_by) IS DISTINCT FROM auth.uid() THEN
      RAISE EXCEPTION 'Only the assigned QA Senior can review this project.' USING ERRCODE = '42501';
    END IF;
    IF decision = 'approve' THEN
      IF EXISTS (SELECT 1 FROM jsonb_array_elements(item.snapshot) x
        WHERE coalesce(x->>'status', '') NOT IN ('PASS', 'FLAKY', 'SKIPPED', 'NOT_RUN')) THEN
        RAISE EXCEPTION 'Return this project to QA to resolve failed, blocked, or errored cases before sending it to QA Manager.' USING ERRCODE = '22023';
      END IF;
      IF coalesce(note, '') !~ '[^[:space:]]' AND EXISTS (SELECT 1 FROM jsonb_array_elements(item.snapshot) x WHERE x->>'status' = 'NOT_RUN') THEN
        RAISE EXCEPTION 'Explain why the unrun cases are being sent to QA Manager.' USING ERRCODE = '22023';
      END IF;
    END IF;
    IF decision = 'release' AND EXISTS (SELECT 1 FROM jsonb_array_elements(item.snapshot) x
      WHERE coalesce(x->>'status', '') NOT IN ('PASS', 'FLAKY', 'SKIPPED', 'NOT_RUN')) THEN
      RAISE EXCEPTION 'Resolve failed, blocked, or errored cases in a new submission before certification.' USING ERRCODE = '22023';
    END IF;
  END IF;

  PERFORM public.qa_review_action_core(review_id, decision, expected_revision, note, waivers);
END;
$$;

CREATE OR REPLACE FUNCTION public.qa_project_review_events(project uuid)
RETURNS TABLE (id uuid, action text, actor text, reason text, created_at timestamptz, review_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT a.id, a.action, coalesce(nullif(btrim(p.display_name), ''), p.email, 'Former or system user'),
    CASE a.action
      WHEN 'qa.review_submitted' THEN
        CASE WHEN a.metadata ? 'note' THEN a.metadata->>'note' ELSE nullif(r.submission_note, '') END
      WHEN 'qa.review_senior_return' THEN
        CASE WHEN a.metadata ? 'note' THEN a.metadata->>'note' ELSE r.review_note END
      WHEN 'qa.review_manager_return' THEN
        CASE WHEN a.metadata ? 'note' THEN a.metadata->>'note' ELSE r.decision_note END
      WHEN 'qa.review_approve' THEN
        CASE WHEN a.metadata ? 'note' THEN a.metadata->>'note' ELSE r.review_note END
      WHEN 'qa.review_release' THEN
        CASE WHEN a.metadata ? 'note' THEN a.metadata->>'note' ELSE r.decision_note END
      WHEN 'qa.project_reviewer_changed' THEN a.metadata->>'reviewerName'
    END,
    a.created_at,
    r.id
  FROM public.audit_logs a LEFT JOIN public.profiles p ON p.id = a.actor_id
  LEFT JOIN public.qa_reviews r ON a.target_type = 'qa_review' AND a.target_id = r.id::text
  WHERE public.can_access_project(project) AND ((r.project_id = project AND a.action LIKE 'qa.review_%')
    OR (a.target_type = 'project' AND a.target_id = project::text AND a.action = 'qa.project_reviewer_changed'))
  ORDER BY a.created_at DESC, a.id DESC LIMIT 50;
$$;

-- Defense-in-depth: ensure internal core RPC cannot be invoked directly by PUBLIC, anon, or authenticated callers.
REVOKE ALL ON FUNCTION public.qa_review_action_core(uuid,text,integer,text,jsonb) FROM PUBLIC, anon, authenticated;

-- Re-assert intended public RPC grants without broadening access.
REVOKE ALL ON FUNCTION public.qa_assign_project_senior(uuid,uuid),
  public.qa_submit_project_review(uuid,boolean,text),
  public.qa_review_action(uuid,text,integer,text,jsonb),
  public.qa_project_review_events(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.qa_assign_project_senior(uuid,uuid),
  public.qa_submit_project_review(uuid,boolean,text),
  public.qa_review_action(uuid,text,integer,text,jsonb),
  public.qa_project_review_events(uuid) TO authenticated;

CREATE INDEX IF NOT EXISTS qa_reviews_certified_idx
  ON public.qa_reviews (certified_at DESC)
  WHERE status IN ('certified', 'certified_with_exceptions');

NOTIFY pgrst, 'reload schema';
