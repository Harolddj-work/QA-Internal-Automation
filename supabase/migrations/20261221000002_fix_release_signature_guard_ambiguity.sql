-- Fix SQLSTATE 42702 (ambiguous column reference "review_id") in qa_review_action_core
-- during Manager certification ('release'). Replaces `WHERE s.review_id = review_id`
-- with `WHERE s.review_id = item.id` against the locked qa_reviews row.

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
  review_href := '/projects/' || item.project_id::text || '/reviews/' || item.id::text;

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
      WHERE id = item.id;

    IF decision = 'approve' THEN
      INSERT INTO public.qa_review_signatures (
        review_id, project_id, action, revision, signer_id, signer_name, signer_role, signature_data, signed_at
      ) VALUES (
        item.id, item.project_id, 'approve', next_revision, auth.uid(), coalesce(actor_name, 'QA Senior'), 'qa_senior', clean_signature, clock_timestamp()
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
        WHERE id = item.id;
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
        WHERE id = item.id;

      INSERT INTO public.qa_review_signatures (
        review_id, project_id, action, revision, signer_id, signer_name, signer_role, signature_data, signed_at
      ) VALUES (
        item.id, item.project_id, 'release', next_revision, auth.uid(), coalesce(actor_name, 'QA Manager'), 'qa_manager', clean_signature, clock_timestamp()
      );
    END IF;
  ELSE
    RAISE EXCEPTION 'Invalid review action.' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.audit_logs (actor_id, action, target_type, target_id, metadata) VALUES (
    auth.uid(),
    'qa.review_' || decision,
    'qa_review',
    item.id::text,
    jsonb_build_object(
      'projectId', item.project_id,
      'status', next_status,
      'revision', next_revision,
      'note', clean_note,
      'signed', decision IN ('approve', 'release')
    )
  );

  IF decision = 'senior_return' THEN
    PERFORM public.qa_create_notification(
      item.submitted_by,
      'senior_revision_requested',
      'Revision requested by QA Senior',
      coalesce(nullif(btrim(project_name), ''), 'A project') || ' was returned for revisions. Open the review to view feedback.',
      item.project_id,
      item.id,
      review_href,
      'senior_revision_requested:' || item.id::text || ':rev' || next_revision::text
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
        item.id,
        review_href,
        'senior_approved:' || item.id::text || ':rev' || next_revision::text
      );
    END LOOP;

    PERFORM public.qa_create_notification(
      item.submitted_by,
      'senior_approved',
      'QA Senior approved your report',
      coalesce(nullif(btrim(project_name), ''), 'A project') || ' was approved and forwarded to QA Manager.',
      item.project_id,
      item.id,
      review_href,
      'senior_approved:' || item.id::text || ':rev' || next_revision::text
    );
  ELSIF decision = 'manager_return' THEN
    PERFORM public.qa_create_notification(
      coalesce(target_reviewer, item.reviewer_id),
      'manager_revision_requested',
      'Revision requested by QA Manager',
      coalesce(nullif(btrim(project_name), ''), 'A project') || ' was returned for follow-up review.',
      item.project_id,
      item.id,
      review_href,
      'manager_revision_requested:' || item.id::text || ':rev' || next_revision::text
    );
    PERFORM public.qa_create_notification(
      item.submitted_by,
      'manager_revision_requested',
      'Revision requested by QA Manager',
      coalesce(nullif(btrim(project_name), ''), 'A project') || ' was returned to QA Senior by QA Manager.',
      item.project_id,
      item.id,
      review_href,
      'manager_revision_requested:' || item.id::text || ':rev' || next_revision::text
    );
  ELSIF decision = 'release' THEN
    PERFORM public.qa_create_notification(
      item.reviewer_id,
      'manager_certified',
      'Report certified',
      coalesce(nullif(btrim(project_name), ''), 'A project') || ' received final QA Manager certification.',
      item.project_id,
      item.id,
      review_href,
      'manager_certified:' || item.id::text || ':rev' || next_revision::text
    );
    PERFORM public.qa_create_notification(
      item.submitted_by,
      'manager_certified',
      'Your report was certified',
      coalesce(nullif(btrim(project_name), ''), 'A project') || ' received final QA Manager certification.',
      item.project_id,
      item.id,
      review_href,
      'manager_certified:' || item.id::text || ':rev' || next_revision::text
    );
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.qa_review_action_core(uuid, text, integer, text, jsonb, text)
  FROM PUBLIC, anon, authenticated;

NOTIFY pgrst, 'reload schema';
