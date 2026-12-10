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
      WHERE coalesce(x->>'status', '') NOT IN ('PASS', 'FLAKY', 'SKIPPED')) THEN
      RAISE EXCEPTION 'Certification is blocked until all outstanding cases are resolved in a new submission.' USING ERRCODE = '22023';
    END IF;
  END IF;
  PERFORM public.qa_review_action_core(review_id, decision, note, waivers);
END;
$$;

NOTIFY pgrst, 'reload schema';
