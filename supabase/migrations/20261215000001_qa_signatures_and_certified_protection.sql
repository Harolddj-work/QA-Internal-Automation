-- Package 4 Consolidated Migration (Features 4.1 & 4.3):
-- 1. Feature 4.1: Electronic approval/certification signature persistence & server-side enforcement.
-- 2. Feature 4.3: Atomic certified-project re-submission protection in qa_submit_project_review.
--
-- IMPORTANT: Unapplied migration prepared for project owner review and approval.
-- Do NOT apply to remote Supabase without explicit approval.

CREATE TABLE IF NOT EXISTS public.qa_review_signatures (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  review_id uuid NOT NULL REFERENCES public.qa_reviews(id) ON DELETE CASCADE,
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  action text NOT NULL CHECK (action IN ('approve', 'release')),
  revision integer NOT NULL CHECK (revision >= 1),
  signer_id uuid NOT NULL REFERENCES public.profiles(id),
  signer_name text NOT NULL CHECK (btrim(signer_name) <> ''),
  signer_role text NOT NULL CHECK (signer_role IN ('qa_senior', 'qa_manager')),
  signature_data text NOT NULL CHECK (
    signature_data LIKE 'data:image/png;base64,%'
    AND length(signature_data) BETWEEN 80 AND 220000
  ),
  signed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT qa_review_signatures_unique_event UNIQUE (review_id, revision, action)
);

CREATE INDEX IF NOT EXISTS qa_review_signatures_review_idx
  ON public.qa_review_signatures (review_id, revision DESC, signed_at DESC);

ALTER TABLE public.qa_review_signatures ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS qa_review_signatures_read ON public.qa_review_signatures;
CREATE POLICY qa_review_signatures_read ON public.qa_review_signatures
  FOR SELECT TO authenticated
  USING (public.can_access_project(project_id));

-- No direct INSERT/UPDATE/DELETE policies for authenticated users; writes occur
-- exclusively through SECURITY DEFINER review RPCs.
REVOKE INSERT, UPDATE, DELETE ON TABLE public.qa_review_signatures FROM anon, authenticated;
GRANT SELECT ON TABLE public.qa_review_signatures TO authenticated;

-- Feature 4.3: Enforce certified-project submission protection atomically under project row lock.
CREATE OR REPLACE FUNCTION public.qa_submit_project_review(
  project uuid,
  confirm_incomplete boolean DEFAULT false,
  note text DEFAULT ''
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  summary jsonb;
  review_id uuid;
  assignee uuid;
  clean_note text;
BEGIN
  IF NOT public.qa_project_member(project) THEN
    RAISE EXCEPTION 'Project membership required.' USING ERRCODE = '42501';
  END IF;

  -- Serialize concurrent project submissions and reviewer changes on the project row.
  PERFORM id FROM public.projects WHERE id = project FOR UPDATE;

  IF NOT public.qa_project_member(project) THEN
    RAISE EXCEPTION 'Project membership required.' USING ERRCODE = '42501';
  END IF;

  -- Block re-submission of already certified projects.
  IF EXISTS (
    SELECT 1
    FROM public.qa_reviews r
    WHERE r.project_id = project
      AND r.root_run_id IS NULL
      AND r.status IN ('certified', 'certified_with_exceptions')
  ) THEN
    RAISE EXCEPTION 'This project has already been certified.' USING ERRCODE = '22023';
  END IF;

  assignee := public.qa_project_assignee(project, auth.uid());
  IF assignee IS NULL THEN
    RAISE EXCEPTION 'Assign an active QA Senior other than the person submitting before sending the project for review.' USING ERRCODE = '22023';
  END IF;

  summary := public.qa_project_review_snapshot(project);
  IF jsonb_array_length(summary) = 0 THEN
    RAISE EXCEPTION 'Add a test case before submitting the project.' USING ERRCODE = '22023';
  END IF;
  IF confirm_incomplete IS DISTINCT FROM true AND EXISTS (
    SELECT 1 FROM jsonb_array_elements(summary) x WHERE x->>'status' <> 'PASS'
  ) THEN
    RAISE EXCEPTION 'Some cases have not passed. Confirm that you want to send the whole project to QA Senior.' USING ERRCODE = '22023';
  END IF;
  IF length(coalesce(note, '')) > 2000 THEN
    RAISE EXCEPTION 'Notes are limited to 2000 characters.' USING ERRCODE = '22023';
  END IF;

  clean_note := coalesce(btrim(note), '');
  INSERT INTO public.qa_reviews (project_id, submitted_by, reviewer_id, status, revision, snapshot, submission_note)
    VALUES (project, auth.uid(), assignee, 'in_review', 1, summary, clean_note)
    RETURNING id INTO review_id;

  INSERT INTO public.audit_logs (actor_id, action, target_type, target_id, metadata)
    VALUES (
      auth.uid(),
      'qa.review_submitted',
      'qa_review',
      review_id::text,
      jsonb_build_object('projectId', project, 'assignedReviewerId', assignee, 'note', nullif(clean_note, ''))
    );

  RETURN review_id;
END;
$$;

-- Feature 4.1: Replace 5-arg overloads so signature enforcement cannot be bypassed via legacy RPC calls.
DROP FUNCTION IF EXISTS public.qa_review_action(uuid, text, integer, text, jsonb);
DROP FUNCTION IF EXISTS public.qa_review_action_core(uuid, text, integer, text, jsonb);

CREATE OR REPLACE FUNCTION public.qa_review_action_core(
  review_id uuid,
  decision text,
  expected_revision integer,
  note text DEFAULT '',
  waivers jsonb DEFAULT '{}'::jsonb,
  signature_data text DEFAULT NULL
)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  item public.qa_reviews;
  next_status text;
  needed integer;
  exception_statuses text[];
  target_reviewer uuid;
  clean_note text;
  clean_signature text;
  actor_role text;
  actor_name text;
  next_revision integer;
BEGIN
  IF expected_revision IS NULL OR expected_revision < 1 THEN
    RAISE EXCEPTION 'A valid review revision is required.' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO item FROM public.qa_reviews WHERE id = review_id FOR UPDATE;
  IF NOT FOUND OR NOT public.can_access_project(item.project_id) THEN
    RAISE EXCEPTION 'Review not available.' USING ERRCODE = '42501';
  END IF;
  IF item.revision IS DISTINCT FROM expected_revision THEN
    RAISE EXCEPTION 'This review was updated in another session. Reload before submitting a decision.' USING ERRCODE = '40001';
  END IF;
  IF length(coalesce(note, '')) > 2000 THEN
    RAISE EXCEPTION 'Notes are limited to 2000 characters.' USING ERRCODE = '22023';
  END IF;
  clean_note := nullif(btrim(note), '');
  clean_signature := nullif(btrim(coalesce(signature_data, '')), '');
  actor_role := public.qa_role();
  SELECT coalesce(nullif(btrim(display_name), ''), email) INTO actor_name
    FROM public.profiles
    WHERE id = auth.uid();

  IF decision IN ('approve', 'release') THEN
    IF clean_signature IS NULL
      OR clean_signature NOT LIKE 'data:image/png;base64,%'
      OR length(clean_signature) < 80
      OR length(clean_signature) > 220000 THEN
      RAISE EXCEPTION 'A valid handwritten PNG signature is required for this decision.' USING ERRCODE = '22023';
    END IF;
  ELSIF clean_signature IS NOT NULL THEN
    RAISE EXCEPTION 'Signatures are only accepted for approval and certification decisions.' USING ERRCODE = '22023';
  END IF;

  next_revision := item.revision + 1;

  IF decision IN ('claim', 'approve', 'senior_return') THEN
    IF actor_role IS DISTINCT FROM 'qa_senior'
      OR NOT public.qa_project_member(item.project_id)
      OR item.submitted_by = auth.uid()
      OR (decision = 'claim' AND item.status <> 'submitted')
      OR (decision <> 'claim' AND (item.status <> 'in_review' OR item.reviewer_id IS DISTINCT FROM auth.uid())) THEN
      RAISE EXCEPTION 'This review action is not available to you.' USING ERRCODE = '42501';
    END IF;
    IF decision = 'senior_return' AND clean_note IS NULL THEN
      RAISE EXCEPTION 'Enter a return reason.' USING ERRCODE = '22023';
    END IF;
    IF decision = 'approve' AND clean_note IS NULL AND EXISTS (
      SELECT 1 FROM jsonb_array_elements(item.snapshot) x WHERE x->>'status' IN ('FLAKY', 'SKIPPED')
    ) THEN
      RAISE EXCEPTION 'Explain the recommended exceptions.' USING ERRCODE = '22023';
    END IF;

    next_status := CASE decision WHEN 'claim' THEN 'in_review' WHEN 'approve' THEN 'approved' ELSE 'returned' END;
    UPDATE public.qa_reviews SET
      status = next_status,
      revision = next_revision,
      reviewer_id = auth.uid(),
      review_note = CASE WHEN decision = 'claim' THEN item.review_note ELSE clean_note END,
      decision_note = CASE WHEN decision = 'approve' THEN NULL ELSE item.decision_note END,
      reviewed_at = CASE WHEN decision <> 'claim' THEN clock_timestamp() ELSE item.reviewed_at END
      WHERE id = review_id;

    IF decision = 'approve' THEN
      INSERT INTO public.qa_review_signatures (
        review_id, project_id, action, revision, signer_id, signer_name, signer_role, signature_data, signed_at
      ) VALUES (
        review_id, item.project_id, 'approve', next_revision, auth.uid(), coalesce(actor_name, 'QA Senior'), 'qa_senior', clean_signature, clock_timestamp()
      );
    END IF;

  ELSIF decision IN ('release', 'manager_return') THEN
    IF actor_role IS DISTINCT FROM 'qa_manager' OR item.status <> 'approved' THEN
      RAISE EXCEPTION 'Only a QA Manager can decide an approved review.' USING ERRCODE = '42501';
    END IF;
    IF decision = 'manager_return' AND clean_note IS NULL THEN
      RAISE EXCEPTION 'Enter a return reason.' USING ERRCODE = '22023';
    END IF;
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
      ) THEN
        RAISE EXCEPTION 'Provide a reason for every case that needs an exception.' USING ERRCODE = '22023';
      END IF;
    END IF;

    IF decision = 'manager_return' THEN
      IF item.root_run_id IS NULL THEN
        target_reviewer := public.qa_project_assignee(item.project_id, item.submitted_by);
      ELSE
        SELECT s.id INTO target_reviewer
        FROM public.qa_project_seniors(item.project_id) s
        WHERE s.id = item.reviewer_id AND s.id IS DISTINCT FROM item.submitted_by;
      END IF;
      next_status := CASE WHEN target_reviewer IS NOT NULL THEN 'in_review' ELSE 'submitted' END;
      UPDATE public.qa_reviews SET
        status = next_status,
        revision = next_revision,
        reviewer_id = target_reviewer,
        manager_id = auth.uid(),
        decision_note = clean_note,
        manager_name = actor_name,
        exceptions = '{}'::jsonb,
        certified_at = NULL
        WHERE id = review_id;
    ELSE
      next_status := CASE WHEN needed > 0 THEN 'certified_with_exceptions' ELSE 'certified' END;
      UPDATE public.qa_reviews SET
        status = next_status,
        revision = next_revision,
        manager_id = auth.uid(),
        decision_note = clean_note,
        manager_name = actor_name,
        exceptions = waivers,
        certified_at = clock_timestamp()
        WHERE id = review_id;

      INSERT INTO public.qa_review_signatures (
        review_id, project_id, action, revision, signer_id, signer_name, signer_role, signature_data, signed_at
      ) VALUES (
        review_id, item.project_id, 'release', next_revision, auth.uid(), coalesce(actor_name, 'QA Manager'), 'qa_manager', clean_signature, clock_timestamp()
      );
    END IF;
  ELSE
    RAISE EXCEPTION 'Invalid review action.' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.audit_logs (actor_id, action, target_type, target_id, metadata) VALUES (
    auth.uid(),
    'qa.review_' || decision,
    'qa_review',
    review_id::text,
    jsonb_build_object(
      'projectId', item.project_id,
      'status', next_status,
      'revision', next_revision,
      'note', clean_note,
      'signed', decision IN ('approve', 'release')
    )
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.qa_review_action(
  review_id uuid,
  decision text,
  expected_revision integer,
  note text DEFAULT '',
  waivers jsonb DEFAULT '{}'::jsonb,
  signature_data text DEFAULT NULL
)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  item public.qa_reviews;
  assigned uuid;
BEGIN
  IF expected_revision IS NULL OR expected_revision < 1 THEN
    RAISE EXCEPTION 'A valid review revision is required.' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO item FROM public.qa_reviews WHERE id = review_id;
  IF NOT FOUND OR NOT public.can_access_project(item.project_id) THEN
    RAISE EXCEPTION 'Review not available.' USING ERRCODE = '42501';
  END IF;

  IF item.root_run_id IS NULL THEN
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
      IF EXISTS (
        SELECT 1 FROM jsonb_array_elements(item.snapshot) x
        WHERE coalesce(x->>'status', '') NOT IN ('PASS', 'FLAKY', 'SKIPPED', 'NOT_RUN')
      ) THEN
        RAISE EXCEPTION 'Return this project to QA to resolve failed, blocked, or errored cases before sending it to QA Manager.' USING ERRCODE = '22023';
      END IF;
      IF coalesce(note, '') !~ '[^[:space:]]' AND EXISTS (
        SELECT 1 FROM jsonb_array_elements(item.snapshot) x WHERE x->>'status' = 'NOT_RUN'
      ) THEN
        RAISE EXCEPTION 'Explain why the unrun cases are being sent to QA Manager.' USING ERRCODE = '22023';
      END IF;
    END IF;
    IF decision = 'release' AND EXISTS (
      SELECT 1 FROM jsonb_array_elements(item.snapshot) x
      WHERE coalesce(x->>'status', '') NOT IN ('PASS', 'FLAKY', 'SKIPPED', 'NOT_RUN')
    ) THEN
      RAISE EXCEPTION 'Resolve failed, blocked, or errored cases in a new submission before certification.' USING ERRCODE = '22023';
    END IF;
  END IF;

  PERFORM public.qa_review_action_core(review_id, decision, expected_revision, note, waivers, signature_data);
END;
$$;

-- Restrict internal core function from direct client execution.
REVOKE ALL ON FUNCTION public.qa_review_action_core(uuid, text, integer, text, jsonb, text) FROM PUBLIC, anon, authenticated;

-- Grant only authorized public RPCs to authenticated role.
REVOKE ALL ON FUNCTION public.qa_submit_project_review(uuid, boolean, text),
  public.qa_review_action(uuid, text, integer, text, jsonb, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.qa_submit_project_review(uuid, boolean, text),
  public.qa_review_action(uuid, text, integer, text, jsonb, text) TO authenticated;

NOTIFY pgrst, 'reload schema';
