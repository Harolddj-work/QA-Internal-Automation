-- SIG-1 to SIG-6 Additive Migration:
-- 1. Persistent in-app notifications (public.qa_notifications) with strict recipient RLS
--    and deterministic event deduplication.
-- 2. Senior QA current-revision signature integrity guard before Manager certification.
-- 3. Transactional notification emission inside existing QA review SECURITY DEFINER RPCs.
--
-- Prerequisites (must be applied in order BEFORE this migration):
--   1. 20261214000001_qa_review_auto_claim_and_manager_return.sql
--   2. 20261215000001_qa_signatures_and_certified_protection.sql
--   3. 20261216000007_assign_run_qa_senior.sql
--   4. 20261216000008_allow_run_qa_senior_candidates.sql
--
-- IMPORTANT: Do NOT apply to remote Supabase without explicit user approval.
-- Rollback notes (manual, non-destructive unless dropping notifications):
--   - Re-apply function definitions from 20261214000001 / 20261215000001 / 20261216000008.
--   - Drop public.qa_create_notification(...) and (only if discarding notifications) public.qa_notifications.

-- ---------------------------------------------------------------------------
-- 1. Notification Persistence & Recipient-Scoped Access Control
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.qa_notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  recipient_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  event_type text NOT NULL CHECK (
    event_type IN (
      'review_assigned',
      'review_submitted',
      'review_resubmitted',
      'senior_revision_requested',
      'senior_approved',
      'manager_revision_requested',
      'manager_certified'
    )
  ),
  title text NOT NULL CHECK (btrim(title) <> '' AND length(title) <= 140),
  body text NOT NULL CHECK (btrim(body) <> '' AND length(body) <= 300),
  project_id uuid REFERENCES public.projects(id) ON DELETE CASCADE,
  review_id uuid REFERENCES public.qa_reviews(id) ON DELETE CASCADE,
  href text NOT NULL CHECK (href LIKE '/%' AND length(href) <= 300),
  dedupe_key text NOT NULL CHECK (btrim(dedupe_key) <> '' AND length(dedupe_key) <= 180),
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT qa_notifications_recipient_dedupe_unique UNIQUE (recipient_id, dedupe_key)
);

CREATE INDEX IF NOT EXISTS qa_notifications_recipient_created_idx
  ON public.qa_notifications (recipient_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS qa_notifications_recipient_unread_idx
  ON public.qa_notifications (recipient_id, created_at DESC)
  WHERE read_at IS NULL;

ALTER TABLE public.qa_notifications ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS qa_notifications_select_own ON public.qa_notifications;
CREATE POLICY qa_notifications_select_own ON public.qa_notifications
  FOR SELECT TO authenticated
  USING (recipient_id = auth.uid());

DROP POLICY IF EXISTS qa_notifications_update_own ON public.qa_notifications;
CREATE POLICY qa_notifications_update_own ON public.qa_notifications
  FOR UPDATE TO authenticated
  USING (recipient_id = auth.uid())
  WITH CHECK (recipient_id = auth.uid());

REVOKE ALL ON TABLE public.qa_notifications FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.qa_notifications TO authenticated;
GRANT UPDATE (read_at) ON TABLE public.qa_notifications TO authenticated;
GRANT ALL ON TABLE public.qa_notifications TO service_role;

-- Internal SECURITY DEFINER helper; callers cannot insert arbitrary notifications directly.
CREATE OR REPLACE FUNCTION public.qa_create_notification(
  p_recipient uuid,
  p_event_type text,
  p_title text,
  p_body text,
  p_project_id uuid,
  p_review_id uuid,
  p_href text,
  p_dedupe_key text
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF p_recipient IS NULL OR p_recipient = auth.uid() THEN
    RETURN;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = p_recipient
      AND p.is_active = true
      AND coalesce(p.must_change_password, false) = false
  ) THEN
    RETURN;
  END IF;

  IF p_href IS NULL OR p_href NOT LIKE '/%' OR p_href LIKE '//%' THEN
    RETURN;
  END IF;

  INSERT INTO public.qa_notifications (
    recipient_id,
    event_type,
    title,
    body,
    project_id,
    review_id,
    href,
    dedupe_key
  ) VALUES (
    p_recipient,
    p_event_type,
    left(btrim(p_title), 140),
    left(btrim(p_body), 300),
    p_project_id,
    p_review_id,
    left(p_href, 300),
    left(btrim(p_dedupe_key), 180)
  )
  ON CONFLICT (recipient_id, dedupe_key) DO NOTHING;
END;
$$;

REVOKE ALL ON FUNCTION public.qa_create_notification(uuid, text, text, text, uuid, uuid, text, text)
  FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Reviewer Assignment with Notification Emission
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.qa_assign_project_senior(project uuid, senior uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  project_owner uuid;
  current_senior uuid;
  project_name text;
  senior_name text;
  open_review public.qa_reviews;
  target_href text;
  next_open_revision integer;
BEGIN
  SELECT user_id, qa_senior_id, name
    INTO project_owner, current_senior, project_name
    FROM public.projects
    WHERE id = project
      AND (public.is_admin() OR (public.is_active_user() AND user_id = auth.uid()))
    FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Only the project owner or an admin can assign the QA Senior.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO open_review
    FROM public.qa_reviews
    WHERE project_id = project
      AND root_run_id IS NULL
      AND status IN ('submitted', 'in_review', 'approved')
    FOR UPDATE;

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
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Choose an active QA Senior who has completed password setup.' USING ERRCODE = '22023';
    END IF;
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
  next_open_revision := 0;

  IF open_review.id IS NOT NULL AND senior IS NOT NULL THEN
    IF open_review.status IN ('submitted', 'in_review') THEN
      UPDATE public.qa_reviews
        SET status = 'in_review', reviewer_id = senior, revision = revision + 1
        WHERE id = open_review.id AND status IN ('submitted', 'in_review')
        RETURNING revision INTO next_open_revision;
    ELSIF open_review.status = 'approved' AND current_senior IS DISTINCT FROM senior THEN
      UPDATE public.qa_reviews
        SET revision = revision + 1
        WHERE id = open_review.id AND status = 'approved'
        RETURNING revision INTO next_open_revision;
    END IF;
  END IF;

  INSERT INTO public.audit_logs (actor_id, action, target_type, target_id, metadata)
    VALUES (
      auth.uid(),
      'qa.project_reviewer_changed',
      'project',
      project::text,
      jsonb_build_object('reviewerName', senior_name)
    );

  IF senior IS NOT NULL THEN
    target_href := CASE
      WHEN open_review.id IS NOT NULL THEN '/projects/' || project::text || '/reviews/' || open_review.id::text
      ELSE '/projects/' || project::text || '?tab=reviews'
    END;
    PERFORM public.qa_create_notification(
      senior,
      'review_assigned',
      'Review assigned',
      coalesce(nullif(btrim(project_name), ''), 'A project') || ' was assigned to you for QA Senior review.',
      project,
      open_review.id,
      target_href,
      'review_assigned:' || project::text || ':' || senior::text || ':rev' || coalesce(next_open_revision, 0)::text
    );
  END IF;
END;
$$;

-- ---------------------------------------------------------------------------
-- 3. Project Submission & Resubmission with Notification Emission
-- ---------------------------------------------------------------------------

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
  project_name text;
  is_resubmission boolean;
BEGIN
  IF NOT public.qa_project_member(project) THEN
    RAISE EXCEPTION 'Project membership required.' USING ERRCODE = '42501';
  END IF;

  -- Serialize concurrent project submissions and reviewer changes on the project row.
  SELECT name INTO project_name FROM public.projects WHERE id = project FOR UPDATE;

  IF NOT public.qa_project_member(project) THEN
    RAISE EXCEPTION 'Project membership required.' USING ERRCODE = '42501';
  END IF;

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

  is_resubmission := EXISTS (
    SELECT 1
    FROM public.qa_reviews r
    WHERE r.project_id = project
      AND r.root_run_id IS NULL
      AND r.status = 'returned'
  );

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

  PERFORM public.qa_create_notification(
    assignee,
    CASE WHEN is_resubmission THEN 'review_resubmitted' ELSE 'review_submitted' END,
    CASE WHEN is_resubmission THEN 'Report resubmitted' ELSE 'Report submitted' END,
    coalesce(nullif(btrim(project_name), ''), 'A project') ||
      CASE WHEN is_resubmission THEN ' was resubmitted for your QA Senior review.' ELSE ' was submitted for your QA Senior review.' END,
    project,
    review_id,
    '/projects/' || project::text || '/reviews/' || review_id::text,
    (CASE WHEN is_resubmission THEN 'review_resubmitted:' ELSE 'review_submitted:' END) || review_id::text || ':rev1'
  );

  RETURN review_id;
END;
$$;

-- ---------------------------------------------------------------------------
-- 4. Run Submission & Resubmission with Notification Emission
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.qa_submit_review(root uuid, note text, senior uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  review_id uuid;
  project uuid;
  project_name text;
  is_resubmission boolean;
BEGIN
  review_id := public.qa_submit_review(root, note);
  SELECT r.project_id, p.name
    INTO project, project_name
    FROM public.qa_reviews r
    JOIN public.projects p ON p.id = r.project_id
    WHERE r.id = review_id;

  IF senior IS NULL OR senior = auth.uid() THEN
    RAISE EXCEPTION 'Choose an active QA Senior other than yourself.' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.qa_reviews r
    WHERE r.root_run_id = root
      AND r.status IN ('certified', 'certified_with_exceptions')
  ) THEN
    RAISE EXCEPTION 'This run has already been certified.' USING ERRCODE = '22023';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.qa_project_seniors(project) s WHERE s.id = senior) THEN
    -- This candidate list is available only to the project owner or an admin
    -- (enforced inside qa_project_senior_candidates).
    IF NOT EXISTS (SELECT 1 FROM public.qa_project_senior_candidates(project) s WHERE s.id = senior) THEN
      RAISE EXCEPTION 'This QA Senior is unavailable for this project.' USING ERRCODE = '22023';
    END IF;
    INSERT INTO public.project_members (project_id, user_id) VALUES (project, senior)
      ON CONFLICT DO NOTHING;
  END IF;

  is_resubmission := EXISTS (
    SELECT 1 FROM public.qa_reviews r
    WHERE r.root_run_id = root
      AND r.id <> review_id
      AND r.status = 'returned'
  );

  UPDATE public.qa_reviews SET reviewer_id = senior, status = 'in_review' WHERE id = review_id;
  UPDATE public.audit_logs
    SET metadata = metadata || jsonb_build_object(
      'assignedReviewerId', senior,
      'note', nullif(btrim(note), '')
    )
    WHERE target_type = 'qa_review' AND target_id = review_id::text AND action = 'qa.review_submitted';

  PERFORM public.qa_create_notification(
    senior,
    CASE WHEN is_resubmission THEN 'review_resubmitted' ELSE 'review_submitted' END,
    CASE WHEN is_resubmission THEN 'Run report resubmitted' ELSE 'Run report submitted' END,
    coalesce(nullif(btrim(project_name), ''), 'A project') ||
      ' (' || left(root::text, 8) || ')' ||
      CASE WHEN is_resubmission THEN ' was resubmitted for your QA Senior review.' ELSE ' was submitted for your QA Senior review.' END,
    project,
    review_id,
    '/projects/' || project::text || '/reviews/' || review_id::text,
    (CASE WHEN is_resubmission THEN 'review_resubmitted:' ELSE 'review_submitted:' END) || review_id::text || ':rev1'
  );

  RETURN review_id;
END;
$$;

-- ---------------------------------------------------------------------------
-- 5. Core Review Action: Senior Signature Integrity Guard + Notifications
-- ---------------------------------------------------------------------------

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
  project_name text;
  next_revision integer;
  review_href text;
  manager_row record;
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
  SELECT name INTO project_name FROM public.projects WHERE id = item.project_id;
  review_href := '/projects/' || item.project_id::text || '/reviews/' || review_id::text;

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
      -- Enforce that an immutable QA Senior sign-off signature exists for the exact
      -- current revision (rejects unsigned legacy approvals and stale revisions).
      IF NOT EXISTS (
        SELECT 1 FROM public.qa_review_signatures s
        WHERE s.review_id = item.id
          AND s.action = 'approve'
          AND s.revision = item.revision
          AND s.signer_role = 'qa_senior'
          AND s.signer_id IS DISTINCT FROM item.submitted_by
      ) THEN
        RAISE EXCEPTION 'A valid QA Senior approval signature for the current revision is required before certification.' USING ERRCODE = '22023';
      END IF;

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

  -- Transactional notifications emitted ONLY after state transitions and signature persistence succeed.
  -- Note: Browser print-to-PDF cannot reliably emit a server-verifiable certificate_issued event,
  -- so certification emits manager_certified without fabricating certificate_issued.
  IF decision = 'senior_return' THEN
    PERFORM public.qa_create_notification(
      item.submitted_by,
      'senior_revision_requested',
      'Revision requested by QA Senior',
      coalesce(nullif(btrim(project_name), ''), 'A project') || ' was returned for revisions. Open the review to view feedback.',
      item.project_id,
      review_id,
      review_href,
      'senior_revision_requested:' || review_id::text || ':rev' || next_revision::text
    );
  ELSIF decision = 'approve' THEN
    FOR manager_row IN
      SELECT p.id
      FROM public.profiles p
      WHERE p.is_active = true
        AND coalesce(p.must_change_password, false) = false
        AND p.qa_role = 'qa_manager'
        AND p.id IS DISTINCT FROM auth.uid()
    LOOP
      PERFORM public.qa_create_notification(
        manager_row.id,
        'senior_approved',
        'QA Senior approved report',
        coalesce(nullif(btrim(project_name), ''), 'A project') || ' is awaiting final QA Manager certification.',
        item.project_id,
        review_id,
        review_href,
        'senior_approved:' || review_id::text || ':rev' || next_revision::text
      );
    END LOOP;

    PERFORM public.qa_create_notification(
      item.submitted_by,
      'senior_approved',
      'QA Senior approved your report',
      coalesce(nullif(btrim(project_name), ''), 'A project') || ' was approved and forwarded to QA Manager.',
      item.project_id,
      review_id,
      review_href,
      'senior_approved:' || review_id::text || ':rev' || next_revision::text
    );
  ELSIF decision = 'manager_return' THEN
    PERFORM public.qa_create_notification(
      coalesce(target_reviewer, item.reviewer_id),
      'manager_revision_requested',
      'Revision requested by QA Manager',
      coalesce(nullif(btrim(project_name), ''), 'A project') || ' was returned for follow-up review.',
      item.project_id,
      review_id,
      review_href,
      'manager_revision_requested:' || review_id::text || ':rev' || next_revision::text
    );
    PERFORM public.qa_create_notification(
      item.submitted_by,
      'manager_revision_requested',
      'Revision requested by QA Manager',
      coalesce(nullif(btrim(project_name), ''), 'A project') || ' was returned to QA Senior by QA Manager.',
      item.project_id,
      review_id,
      review_href,
      'manager_revision_requested:' || review_id::text || ':rev' || next_revision::text
    );
  ELSIF decision = 'release' THEN
    PERFORM public.qa_create_notification(
      item.reviewer_id,
      'manager_certified',
      'Report certified',
      coalesce(nullif(btrim(project_name), ''), 'A project') || ' received final QA Manager certification.',
      item.project_id,
      review_id,
      review_href,
      'manager_certified:' || review_id::text || ':rev' || next_revision::text
    );
    PERFORM public.qa_create_notification(
      item.submitted_by,
      'manager_certified',
      'Your report was certified',
      coalesce(nullif(btrim(project_name), ''), 'A project') || ' received final QA Manager certification.',
      item.project_id,
      review_id,
      review_href,
      'manager_certified:' || review_id::text || ':rev' || next_revision::text
    );
  END IF;
END;
$$;

-- Re-assert strict function execution permissions.
REVOKE ALL ON FUNCTION public.qa_review_action_core(uuid, text, integer, text, jsonb, text)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.qa_assign_project_senior(uuid, uuid),
  public.qa_submit_project_review(uuid, boolean, text),
  public.qa_submit_review(uuid, text, uuid)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.qa_assign_project_senior(uuid, uuid),
  public.qa_submit_project_review(uuid, boolean, text),
  public.qa_submit_review(uuid, text, uuid)
  TO authenticated;

NOTIFY pgrst, 'reload schema';
