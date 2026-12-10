CREATE OR REPLACE FUNCTION public.qa_review_action_core(review_id uuid, decision text, note text DEFAULT '', waivers jsonb DEFAULT '{}'::jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE item public.qa_reviews; next_status text; needed integer; exception_statuses text[];
BEGIN
  SELECT * INTO item FROM public.qa_reviews WHERE id = review_id FOR UPDATE;
  IF NOT FOUND OR NOT public.can_access_project(item.project_id) THEN RAISE EXCEPTION 'Review not available.' USING ERRCODE = '42501'; END IF;
  IF length(coalesce(note, '')) > 2000 THEN RAISE EXCEPTION 'Notes are limited to 2000 characters.' USING ERRCODE = '22023'; END IF;
  IF decision IN ('claim','approve','senior_return') THEN
    IF public.qa_role() IS DISTINCT FROM 'qa_senior' OR NOT public.qa_project_member(item.project_id) OR item.submitted_by = auth.uid()
      OR (decision = 'claim' AND item.status <> 'submitted')
      OR (decision <> 'claim' AND (item.status <> 'in_review' OR item.reviewer_id IS DISTINCT FROM auth.uid())) THEN
      RAISE EXCEPTION 'This review action is not available to you.' USING ERRCODE = '42501';
    END IF;
    IF decision = 'senior_return' AND nullif(btrim(note), '') IS NULL THEN RAISE EXCEPTION 'Enter a return reason.' USING ERRCODE = '22023'; END IF;
    IF decision = 'approve' AND nullif(btrim(note), '') IS NULL AND EXISTS (
      SELECT 1 FROM jsonb_array_elements(item.snapshot) x WHERE x->>'status' IN ('FLAKY','SKIPPED')
    ) THEN RAISE EXCEPTION 'Explain the recommended exceptions.' USING ERRCODE = '22023'; END IF;
    next_status := CASE decision WHEN 'claim' THEN 'in_review' WHEN 'approve' THEN 'approved' ELSE 'returned' END;
    UPDATE public.qa_reviews SET status = next_status, reviewer_id = auth.uid(), review_note = nullif(btrim(note), ''),
      reviewed_at = CASE WHEN decision <> 'claim' THEN clock_timestamp() END WHERE id = review_id;
  ELSIF decision IN ('release','manager_return') THEN
    IF public.qa_role() IS DISTINCT FROM 'qa_manager' OR item.status <> 'approved' THEN RAISE EXCEPTION 'Only a QA Manager can decide an approved review.' USING ERRCODE = '42501'; END IF;
    IF decision = 'manager_return' AND nullif(btrim(note), '') IS NULL THEN RAISE EXCEPTION 'Enter a return reason.' USING ERRCODE = '22023'; END IF;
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
    next_status := CASE WHEN decision = 'manager_return' THEN 'returned' WHEN needed > 0 THEN 'certified_with_exceptions' ELSE 'certified' END;
    UPDATE public.qa_reviews SET status = next_status, manager_id = auth.uid(), decision_note = nullif(btrim(note), ''),
      manager_name = (SELECT coalesce(nullif(display_name, ''), email) FROM public.profiles WHERE id = auth.uid()),
      exceptions = CASE WHEN decision = 'release' THEN waivers ELSE '{}'::jsonb END,
      certified_at = CASE WHEN decision = 'release' THEN clock_timestamp() END WHERE id = review_id;
  ELSE RAISE EXCEPTION 'Invalid review action.' USING ERRCODE = '22023'; END IF;
  INSERT INTO public.audit_logs (actor_id, action, target_type, target_id, metadata) VALUES (auth.uid(), 'qa.review_' || decision,
    'qa_review', review_id::text, jsonb_build_object('projectId', item.project_id, 'status', next_status));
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
  PERFORM public.qa_review_action_core(review_id, decision, note, waivers);
END;
$$;

NOTIFY pgrst, 'reload schema';
