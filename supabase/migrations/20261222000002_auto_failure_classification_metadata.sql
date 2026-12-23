-- ============================================================================
-- DEF-02: Automatic Failure Classification Metadata & Audited Override/Reset
-- PROPOSAL ONLY — DO NOT APPLY REMOTELY WITHOUT EXPLICIT APPROVAL
-- ============================================================================
-- Adds backward-compatible provenance/override columns to
-- public.qa_failure_classifications and introduces audited SECURITY DEFINER
-- RPCs with certified-run immutability enforcement.
-- Preserves existing public.qa_classify_failure(uuid, uuid, text) unchanged.
-- ============================================================================

ALTER TABLE public.qa_failure_classifications
  ADD COLUMN IF NOT EXISTS original_category text
    CHECK (
      original_category IS NULL
      OR original_category IN (
        'Product',
        'Test',
        'Automation',
        'Environment',
        'Data',
        'AI Variance',
        'Unclassified'
      )
    ),
  ADD COLUMN IF NOT EXISTS classification_source text NOT NULL DEFAULT 'manual_override'
    CHECK (
      classification_source IN (
        'auto_deterministic',
        'auto_ai_assisted',
        'manual_override',
        'historical'
      )
    ),
  ADD COLUMN IF NOT EXISTS override_reason text
    CHECK (override_reason IS NULL OR char_length(override_reason) <= 500),
  ADD COLUMN IF NOT EXISTS overridden_at timestamptz;

COMMENT ON COLUMN public.qa_failure_classifications.original_category IS
  'Original system-assigned failure category (or Unclassified) preserved when QA overrides the classification.';
COMMENT ON COLUMN public.qa_failure_classifications.classification_source IS
  'Provenance of the stored classification: auto_deterministic, auto_ai_assisted, manual_override, or historical.';
COMMENT ON COLUMN public.qa_failure_classifications.override_reason IS
  'Brief QA rationale recorded when overriding or reclassifying a failure (max 500 chars).';
COMMENT ON COLUMN public.qa_failure_classifications.overridden_at IS
  'Timestamp when a QA user explicitly overrode the failure classification.';

-- ============================================================================
-- Audited override RPC with reason & certified-run immutability protection
-- ============================================================================
CREATE OR REPLACE FUNCTION public.qa_classify_failure_with_reason(
  job uuid,
  target uuid,
  classification text,
  reason text,
  original text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_project uuid;
  v_root_run_id uuid;
  v_trimmed_reason text;
  v_prev_category text;
  v_original_category text;
  v_certified boolean;
BEGIN
  IF NOT public.is_active_user() THEN
    RAISE EXCEPTION 'Active account required.' USING ERRCODE = '42501';
  END IF;

  IF classification IS NULL OR classification NOT IN (
    'Product', 'Test', 'Automation', 'Environment', 'Data', 'AI Variance'
  ) THEN
    RAISE EXCEPTION 'Select a valid failure category.' USING ERRCODE = '22023';
  END IF;

  v_trimmed_reason := nullif(btrim(coalesce(reason, '')), '');
  IF v_trimmed_reason IS NULL OR char_length(v_trimmed_reason) < 3 OR char_length(v_trimmed_reason) > 500 THEN
    RAISE EXCEPTION 'Provide a brief reason (3 to 500 characters) when changing a failure category.'
      USING ERRCODE = '22023';
  END IF;

  IF original IS NOT NULL AND original NOT IN (
    'Product', 'Test', 'Automation', 'Environment', 'Data', 'AI Variance', 'Unclassified'
  ) THEN
    RAISE EXCEPTION 'Invalid original failure category.' USING ERRCODE = '22023';
  END IF;

  SELECT r.project_id, j.root_run_id
    INTO v_project, v_root_run_id
    FROM public.execution_runs r
    JOIN public.qa_jobs j ON j.run_id = r.id
   WHERE r.id = job
     AND EXISTS (
       SELECT 1
         FROM jsonb_array_elements(j.result->'cases') x
        WHERE x->>'caseId' = target::text
          AND x->>'status' NOT IN ('PASS', 'SKIPPED')
     );

  IF NOT FOUND OR NOT (public.qa_project_member(v_project) OR public.qa_role() = 'qa_manager') THEN
    RAISE EXCEPTION 'Failure not available.' USING ERRCODE = '42501';
  END IF;

  SELECT EXISTS (
    SELECT 1
      FROM public.qa_reviews rv
     WHERE rv.root_run_id = v_root_run_id
       AND rv.status IN ('certified', 'certified_with_exceptions')
  ) INTO v_certified;

  IF v_certified THEN
    RAISE EXCEPTION 'Certified run classifications are locked and cannot be modified.'
      USING ERRCODE = '42501';
  END IF;

  SELECT fc.category, fc.original_category
    INTO v_prev_category, v_original_category
    FROM public.qa_failure_classifications fc
   WHERE fc.run_id = job
     AND fc.case_id = target;

  v_original_category := coalesce(v_original_category, original, v_prev_category);

  INSERT INTO public.qa_failure_classifications (
    run_id,
    case_id,
    category,
    actor_id,
    updated_at,
    original_category,
    classification_source,
    override_reason,
    overridden_at
  )
  VALUES (
    job,
    target,
    classification,
    auth.uid(),
    clock_timestamp(),
    v_original_category,
    'manual_override',
    v_trimmed_reason,
    clock_timestamp()
  )
  ON CONFLICT (run_id, case_id) DO UPDATE SET
    category = excluded.category,
    actor_id = excluded.actor_id,
    updated_at = clock_timestamp(),
    original_category = coalesce(public.qa_failure_classifications.original_category, excluded.original_category),
    classification_source = 'manual_override',
    override_reason = excluded.override_reason,
    overridden_at = clock_timestamp();

  INSERT INTO public.audit_logs (actor_id, action, target_type, target_id, metadata)
  VALUES (
    auth.uid(),
    'qa.failure_classification_overridden',
    'qa_run',
    job::text,
    jsonb_build_object(
      'projectId', v_project,
      'caseId', target,
      'originalCategory', v_original_category,
      'previousCategory', v_prev_category,
      'effectiveCategory', classification,
      'reason', v_trimmed_reason,
      'updatedAt', clock_timestamp()
    )
  );
END;
$$;

-- ============================================================================
-- Audited reset RPC restoring automatic classification
-- ============================================================================
CREATE OR REPLACE FUNCTION public.qa_reset_failure_classification(
  job uuid,
  target uuid,
  reason text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_project uuid;
  v_root_run_id uuid;
  v_trimmed_reason text;
  v_prev_category text;
  v_original_category text;
  v_certified boolean;
BEGIN
  IF NOT public.is_active_user() THEN
    RAISE EXCEPTION 'Active account required.' USING ERRCODE = '42501';
  END IF;

  v_trimmed_reason := nullif(btrim(coalesce(reason, '')), '');
  IF v_trimmed_reason IS NULL OR char_length(v_trimmed_reason) < 3 OR char_length(v_trimmed_reason) > 500 THEN
    RAISE EXCEPTION 'Provide a brief reason (3 to 500 characters) when resetting a failure classification.'
      USING ERRCODE = '22023';
  END IF;

  SELECT r.project_id, j.root_run_id
    INTO v_project, v_root_run_id
    FROM public.execution_runs r
    JOIN public.qa_jobs j ON j.run_id = r.id
   WHERE r.id = job
     AND EXISTS (
       SELECT 1
         FROM jsonb_array_elements(j.result->'cases') x
        WHERE x->>'caseId' = target::text
          AND x->>'status' NOT IN ('PASS', 'SKIPPED')
     );

  IF NOT FOUND OR NOT (public.qa_project_member(v_project) OR public.qa_role() = 'qa_manager') THEN
    RAISE EXCEPTION 'Failure not available.' USING ERRCODE = '42501';
  END IF;

  SELECT EXISTS (
    SELECT 1
      FROM public.qa_reviews rv
     WHERE rv.root_run_id = v_root_run_id
       AND rv.status IN ('certified', 'certified_with_exceptions')
  ) INTO v_certified;

  IF v_certified THEN
    RAISE EXCEPTION 'Certified run classifications are locked and cannot be modified.'
      USING ERRCODE = '42501';
  END IF;

  SELECT fc.category, fc.original_category
    INTO v_prev_category, v_original_category
    FROM public.qa_failure_classifications fc
   WHERE fc.run_id = job
     AND fc.case_id = target;

  DELETE FROM public.qa_failure_classifications
   WHERE run_id = job
     AND case_id = target;

  INSERT INTO public.audit_logs (actor_id, action, target_type, target_id, metadata)
  VALUES (
    auth.uid(),
    'qa.failure_classification_reset',
    'qa_run',
    job::text,
    jsonb_build_object(
      'projectId', v_project,
      'caseId', target,
      'previousCategory', v_prev_category,
      'originalCategory', v_original_category,
      'reason', v_trimmed_reason,
      'updatedAt', clock_timestamp()
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION
  public.qa_classify_failure_with_reason(uuid, uuid, text, text, text),
  public.qa_reset_failure_classification(uuid, uuid, text)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION
  public.qa_classify_failure_with_reason(uuid, uuid, text, text, text),
  public.qa_reset_failure_classification(uuid, uuid, text)
TO authenticated;

-- ============================================================================
-- ROLLBACK PLAN (manual execution only if migration must be reverted)
-- ============================================================================
-- REVOKE EXECUTE ON FUNCTION
--   public.qa_classify_failure_with_reason(uuid, uuid, text, text, text),
--   public.qa_reset_failure_classification(uuid, uuid, text)
-- FROM authenticated;
-- DROP FUNCTION IF EXISTS public.qa_reset_failure_classification(uuid, uuid, text);
-- DROP FUNCTION IF EXISTS public.qa_classify_failure_with_reason(uuid, uuid, text, text, text);
-- ALTER TABLE public.qa_failure_classifications
--   DROP COLUMN IF EXISTS overridden_at,
--   DROP COLUMN IF EXISTS override_reason,
--   DROP COLUMN IF EXISTS classification_source,
--   DROP COLUMN IF EXISTS original_category;
-- ============================================================================
