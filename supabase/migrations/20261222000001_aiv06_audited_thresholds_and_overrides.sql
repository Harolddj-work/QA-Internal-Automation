-- AIV-06: Audited AI Validation Thresholds & QA Verdict Overrides
-- 1. Stores audited Pass / Fail thresholds per project (public.projects.qa_thresholds)
--    with a mandatory change reason recorded in public.audit_logs.
-- 2. Stores QA verdict overrides with mandatory reason (public.qa_verdict_overrides),
--    preserving the original automated verdict, actor identity, and timestamp, with audit logging.
-- 3. Updates public.qa_run_rollup(root) so QA-overridden verdicts flow cleanly into
--    the combined suite status and review readiness while preserving originalStatus/overrideReason.

-- ---------------------------------------------------------------------------
-- 1. Project Audited Thresholds
-- ---------------------------------------------------------------------------

ALTER TABLE public.projects
  ADD COLUMN IF NOT EXISTS qa_thresholds jsonb
  CHECK (
    qa_thresholds IS NULL
    OR (
      jsonb_typeof(qa_thresholds) = 'object'
      AND (qa_thresholds->>'passThreshold') ~ '^\d+$'
      AND (qa_thresholds->>'failThreshold') ~ '^\d+$'
      AND (qa_thresholds->>'passThreshold')::integer BETWEEN 1 AND 100
      AND (qa_thresholds->>'failThreshold')::integer BETWEEN 0 AND 99
      AND (qa_thresholds->>'failThreshold')::integer < (qa_thresholds->>'passThreshold')::integer
    )
  );

CREATE OR REPLACE FUNCTION public.qa_save_thresholds(
  project uuid,
  pass_threshold integer,
  fail_threshold integer,
  change_reason text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  previous_thresholds jsonb;
  next_thresholds jsonb;
  cleaned_reason text := btrim(coalesce(change_reason, ''));
BEGIN
  IF NOT public.is_active_user() THEN
    RAISE EXCEPTION 'Active user account is required.' USING ERRCODE = '42501';
  END IF;

  IF NOT (public.qa_project_member(project) OR public.is_admin() OR public.qa_role() = 'qa_manager') THEN
    RAISE EXCEPTION 'Project membership or QA Manager access is required to update AI thresholds.' USING ERRCODE = '42501';
  END IF;

  IF pass_threshold IS NULL OR pass_threshold < 1 OR pass_threshold > 100 THEN
    RAISE EXCEPTION 'Pass threshold must be a whole number between 1 and 100.' USING ERRCODE = '22023';
  END IF;

  IF fail_threshold IS NULL OR fail_threshold < 0 OR fail_threshold > 99 THEN
    RAISE EXCEPTION 'Fail threshold must be a whole number between 0 and 99.' USING ERRCODE = '22023';
  END IF;

  IF fail_threshold >= pass_threshold THEN
    RAISE EXCEPTION 'Fail threshold must be lower than Pass threshold so a Needs Review band exists.' USING ERRCODE = '22023';
  END IF;

  IF char_length(cleaned_reason) < 3 OR char_length(cleaned_reason) > 500 THEN
    RAISE EXCEPTION 'Provide a reason for updating the AI thresholds (3 to 500 characters).' USING ERRCODE = '22023';
  END IF;

  SELECT p.qa_thresholds INTO previous_thresholds
  FROM public.projects p
  WHERE p.id = project
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Project not found.' USING ERRCODE = 'P0002';
  END IF;

  next_thresholds := jsonb_build_object(
    'passThreshold', pass_threshold,
    'failThreshold', fail_threshold
  );

  UPDATE public.projects
  SET qa_thresholds = next_thresholds
  WHERE id = project;

  INSERT INTO public.audit_logs (actor_id, action, target_type, target_id, metadata)
  VALUES (
    auth.uid(),
    'qa.thresholds_updated',
    'project',
    project::text,
    jsonb_build_object(
      'projectId', project,
      'previous', coalesce(previous_thresholds, jsonb_build_object('passThreshold', 80, 'failThreshold', 50)),
      'next', next_thresholds,
      'reason', cleaned_reason
    )
  );

  RETURN next_thresholds;
END;
$$;

CREATE OR REPLACE FUNCTION public.qa_threshold_audit_history(project uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  entries jsonb;
BEGIN
  IF NOT public.is_active_user() THEN
    RAISE EXCEPTION 'Active user account is required.' USING ERRCODE = '42501';
  END IF;

  IF NOT public.can_access_project(project) THEN
    RAISE EXCEPTION 'Project access is required.' USING ERRCODE = '42501';
  END IF;

  SELECT coalesce(
    jsonb_agg(row_data ORDER BY row_data->>'createdAt' DESC),
    '[]'::jsonb
  ) INTO entries
  FROM (
    SELECT jsonb_build_object(
      'id', l.id::text,
      'actorName', coalesce(nullif(btrim(pr.display_name), ''), pr.email, 'QA Member'),
      'previous', l.metadata->'previous',
      'next', l.metadata->'next',
      'reason', coalesce(l.metadata->>'reason', ''),
      'createdAt', l.created_at
    ) AS row_data
    FROM public.audit_logs l
    LEFT JOIN public.profiles pr ON pr.id = l.actor_id
    WHERE l.action = 'qa.thresholds_updated'
      AND l.target_type = 'project'
      AND l.target_id = project::text
    ORDER BY l.created_at DESC
    LIMIT 20
  ) recent;

  RETURN entries;
END;
$$;

-- ---------------------------------------------------------------------------
-- 2. QA Verdict Overrides
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.qa_verdict_overrides (
  run_id uuid NOT NULL REFERENCES public.execution_runs ON DELETE CASCADE,
  case_id uuid NOT NULL REFERENCES public.qa_cases ON DELETE RESTRICT,
  original_status text NOT NULL CHECK (
    original_status IN ('PASS', 'FAIL', 'NEEDS_REVIEW', 'FLAKY', 'ERROR', 'SKIPPED', 'BLOCKED')
  ),
  override_status text NOT NULL CHECK (override_status IN ('PASS', 'FAIL')),
  reason text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 3 AND 1000),
  actor_id uuid REFERENCES public.profiles ON DELETE SET NULL,
  actor_name text NOT NULL CHECK (char_length(btrim(actor_name)) BETWEEN 1 AND 160),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (run_id, case_id)
);

CREATE INDEX IF NOT EXISTS qa_verdict_overrides_run_idx
  ON public.qa_verdict_overrides (run_id, updated_at DESC);

ALTER TABLE public.qa_verdict_overrides ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS qa_verdict_overrides_read ON public.qa_verdict_overrides;
CREATE POLICY qa_verdict_overrides_read ON public.qa_verdict_overrides
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.execution_runs WHERE id = run_id));

REVOKE ALL ON TABLE public.qa_verdict_overrides FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.qa_verdict_overrides TO authenticated;
GRANT ALL ON TABLE public.qa_verdict_overrides TO service_role;

CREATE OR REPLACE FUNCTION public.qa_override_verdict(
  job uuid,
  target uuid,
  next_status text,
  override_reason text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  project uuid;
  orig_status text;
  cleaned_reason text := btrim(coalesce(override_reason, ''));
  reviewer_name text;
  saved public.qa_verdict_overrides;
BEGIN
  IF NOT public.is_active_user() THEN
    RAISE EXCEPTION 'Active user account is required.' USING ERRCODE = '42501';
  END IF;

  IF next_status NOT IN ('PASS', 'FAIL') THEN
    RAISE EXCEPTION 'Override verdict must be either PASS or FAIL.' USING ERRCODE = '22023';
  END IF;

  IF char_length(cleaned_reason) < 3 OR char_length(cleaned_reason) > 1000 THEN
    RAISE EXCEPTION 'A plain-language reason (3 to 1000 characters) is required for every QA verdict override.' USING ERRCODE = '22023';
  END IF;

  SELECT r.project_id, x->>'status'
  INTO project, orig_status
  FROM public.execution_runs r
  JOIN public.qa_jobs j ON j.run_id = r.id
  CROSS JOIN LATERAL jsonb_array_elements(coalesce(j.result->'cases', '[]'::jsonb)) AS x
  WHERE r.id = job
    AND r.status = 'COMPLETED'
    AND x->>'caseId' = target::text
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Completed test case result not found for this run.' USING ERRCODE = 'P0002';
  END IF;

  IF NOT (public.qa_project_member(project) OR public.qa_role() = 'qa_manager' OR public.is_admin()) THEN
    RAISE EXCEPTION 'Project membership or QA Manager access is required to override verdicts.' USING ERRCODE = '42501';
  END IF;

  SELECT coalesce(nullif(btrim(display_name), ''), email, 'QA Reviewer')
  INTO reviewer_name
  FROM public.profiles
  WHERE id = auth.uid();

  INSERT INTO public.qa_verdict_overrides (
    run_id, case_id, original_status, override_status, reason, actor_id, actor_name, updated_at
  ) VALUES (
    job, target, orig_status, next_status, cleaned_reason, auth.uid(), coalesce(reviewer_name, 'QA Reviewer'), clock_timestamp()
  )
  ON CONFLICT (run_id, case_id) DO UPDATE SET
    override_status = excluded.override_status,
    reason = excluded.reason,
    actor_id = excluded.actor_id,
    actor_name = excluded.actor_name,
    updated_at = clock_timestamp()
  RETURNING * INTO saved;

  INSERT INTO public.audit_logs (actor_id, action, target_type, target_id, metadata)
  VALUES (
    auth.uid(),
    'qa.verdict_overridden',
    'execution_run',
    job::text,
    jsonb_build_object(
      'projectId', project,
      'caseId', target,
      'originalStatus', saved.original_status,
      'overrideStatus', saved.override_status,
      'reason', saved.reason
    )
  );

  RETURN jsonb_build_object(
    'caseId', saved.case_id::text,
    'originalStatus', saved.original_status,
    'overrideStatus', saved.override_status,
    'reason', saved.reason,
    'actorId', saved.actor_id::text,
    'actorName', saved.actor_name,
    'updatedAt', saved.updated_at
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.qa_clear_verdict_override(
  job uuid,
  target uuid
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  project uuid;
  removed public.qa_verdict_overrides;
BEGIN
  IF NOT public.is_active_user() THEN
    RAISE EXCEPTION 'Active user account is required.' USING ERRCODE = '42501';
  END IF;

  SELECT r.project_id INTO project
  FROM public.execution_runs r
  WHERE r.id = job;

  IF NOT FOUND OR NOT (public.qa_project_member(project) OR public.qa_role() = 'qa_manager' OR public.is_admin()) THEN
    RAISE EXCEPTION 'Project membership or QA Manager access is required.' USING ERRCODE = '42501';
  END IF;

  DELETE FROM public.qa_verdict_overrides
  WHERE run_id = job AND case_id = target
  RETURNING * INTO removed;

  IF FOUND THEN
    INSERT INTO public.audit_logs (actor_id, action, target_type, target_id, metadata)
    VALUES (
      auth.uid(),
      'qa.verdict_override_cleared',
      'execution_run',
      job::text,
      jsonb_build_object(
        'projectId', project,
        'caseId', target,
        'previousOverrideStatus', removed.override_status,
        'restoredStatus', removed.original_status
      )
    );
  END IF;
END;
$$;

-- ---------------------------------------------------------------------------
-- 3. Update qa_run_rollup so QA overrides apply to the combined suite rollup
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.qa_run_rollup(root uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT coalesce(jsonb_agg(latest.item ORDER BY latest.item->>'key'), '[]'::jsonb)
  FROM (
    SELECT DISTINCT ON (item->>'caseId')
      jsonb_build_object(
        'caseId', item->>'caseId',
        'key', item->>'key',
        'title', item->>'title',
        'version', item->'version',
        'status', coalesce(ov.override_status, item->>'status'),
        'runId', r.id
      ) || CASE
        WHEN ov.case_id IS NOT NULL THEN jsonb_build_object(
          'originalStatus', ov.original_status,
          'overrideReason', ov.reason,
          'overriddenBy', ov.actor_name,
          'overriddenAt', ov.updated_at
        )
        ELSE '{}'::jsonb
      END AS item
    FROM public.qa_jobs j
    JOIN public.execution_runs r ON r.id = j.run_id
    CROSS JOIN LATERAL jsonb_array_elements(j.result->'cases') AS x(item)
    LEFT JOIN public.qa_verdict_overrides ov
      ON ov.run_id = r.id AND ov.case_id::text = item->>'caseId'
    WHERE j.root_run_id = root AND r.status = 'COMPLETED'
    ORDER BY item->>'caseId', r.created_at DESC, r.id DESC
  ) latest;
$$;

REVOKE ALL ON FUNCTION
  public.qa_save_thresholds(uuid, integer, integer, text),
  public.qa_threshold_audit_history(uuid),
  public.qa_override_verdict(uuid, uuid, text, text),
  public.qa_clear_verdict_override(uuid, uuid)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION
  public.qa_save_thresholds(uuid, integer, integer, text),
  public.qa_threshold_audit_history(uuid),
  public.qa_override_verdict(uuid, uuid, text, text),
  public.qa_clear_verdict_override(uuid, uuid)
TO authenticated;

NOTIFY pgrst, 'reload schema';
