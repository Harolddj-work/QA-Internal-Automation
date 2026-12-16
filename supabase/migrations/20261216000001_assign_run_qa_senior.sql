CREATE FUNCTION public.qa_submit_review(root uuid, note text, senior uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  review_id uuid;
  project uuid;
BEGIN
  -- Reuse the run submission checks, snapshot, and root run lock.
  review_id := public.qa_submit_review(root, note);
  SELECT r.project_id INTO project FROM public.qa_reviews r WHERE r.id = review_id;

  IF senior IS NULL OR senior = auth.uid() OR NOT EXISTS (
    SELECT 1 FROM public.qa_project_seniors(project) s WHERE s.id = senior
  ) THEN
    RAISE EXCEPTION 'Choose an active QA Senior on this project other than yourself.' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.qa_reviews r WHERE r.root_run_id = root
      AND r.status IN ('certified', 'certified_with_exceptions')
  ) THEN
    RAISE EXCEPTION 'This run has already been certified.' USING ERRCODE = '22023';
  END IF;

  UPDATE public.qa_reviews SET reviewer_id = senior, status = 'in_review' WHERE id = review_id;
  UPDATE public.audit_logs SET metadata = metadata || jsonb_build_object(
      'assignedReviewerId', senior, 'note', nullif(btrim(note), '')
    )
    WHERE target_type = 'qa_review' AND target_id = review_id::text AND action = 'qa.review_submitted';
  RETURN review_id;
END;
$$;

REVOKE ALL ON FUNCTION public.qa_submit_review(uuid,text,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.qa_submit_review(uuid,text,uuid) TO authenticated;
NOTIFY pgrst, 'reload schema';
