-- ============================================================================
-- MIGRATION PROPOSAL ONLY — DO NOT APPLY OR PUSH REMOTELY WITHOUT REVIEW
-- ============================================================================
-- Feature: AUTO-1C Optional Project-Level QA Policies
--
-- Backward Compatibility:
--   - Completely optional per project. Projects with no row in
--     `public.qa_project_policies` continue to behave identically to before.
--   - Application read paths gracefully handle missing table (`42P01` /
--     `PGRST205` / `PGRST204`) and return an empty policy with
--     `migrationPending: true` until this migration is applied.
--   - Existing `execution_runs`, `qa_jobs`, `qa_cases`, and `qa_case_versions`
--     schemas are untouched.
--
-- Rollback SQL (safe to run if reverting this proposal):
--   DROP FUNCTION IF EXISTS public.qa_delete_project_policy(uuid);
--   DROP FUNCTION IF EXISTS public.qa_save_project_policy(uuid, jsonb, text, text);
--   DROP TABLE IF EXISTS public.qa_project_policies;
--   NOTIFY pgrst, 'reload schema';
-- ============================================================================

CREATE TABLE public.qa_project_policies (
  project_id uuid PRIMARY KEY REFERENCES public.projects(id) ON DELETE CASCADE,
  policy jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(policy) = 'object' AND length(policy::text) <= 16000),
  policy_version text NOT NULL CHECK (char_length(btrim(policy_version)) BETWEEN 1 AND 64),
  policy_hash text NOT NULL CHECK (policy_hash ~ '^[a-f0-9]{64}$'),
  updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.qa_project_policies ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.qa_project_policies FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.qa_project_policies TO authenticated;
GRANT ALL ON public.qa_project_policies TO service_role;

CREATE POLICY qa_project_policies_read ON public.qa_project_policies
  FOR SELECT TO authenticated
  USING (public.can_access_project(project_id));

CREATE FUNCTION public.qa_save_project_policy(
  project uuid,
  next_policy jsonb,
  next_version text,
  next_hash text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  saved_at timestamptz := now();
  trimmed_version text := btrim(coalesce(next_version, ''));
BEGIN
  PERFORM 1 FROM public.projects p
    WHERE p.id = project AND public.is_active_user() AND (p.user_id = auth.uid() OR public.is_admin())
    FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Only the project owner or an administrator can manage project policies.' USING ERRCODE = '42501';
  END IF;

  IF next_policy IS NULL OR jsonb_typeof(next_policy) <> 'object' OR length(next_policy::text) > 16000 THEN
    RAISE EXCEPTION 'Enter a valid project QA policy object within the 16 KB limit.' USING ERRCODE = '22023';
  END IF;

  IF char_length(trimmed_version) < 1 OR char_length(trimmed_version) > 64 THEN
    RAISE EXCEPTION 'Enter a valid policy version.' USING ERRCODE = '22023';
  END IF;

  IF coalesce(next_hash, '') !~ '^[a-f0-9]{64}$' THEN
    RAISE EXCEPTION 'Enter a valid SHA-256 policy hash.' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.qa_project_policies (
    project_id,
    policy,
    policy_version,
    policy_hash,
    updated_by,
    updated_at
  )
  VALUES (
    project,
    next_policy,
    trimmed_version,
    next_hash,
    auth.uid(),
    saved_at
  )
  ON CONFLICT (project_id) DO UPDATE SET
    policy = EXCLUDED.policy,
    policy_version = EXCLUDED.policy_version,
    policy_hash = EXCLUDED.policy_hash,
    updated_by = EXCLUDED.updated_by,
    updated_at = EXCLUDED.updated_at;

  RETURN jsonb_build_object(
    'projectId', project,
    'policyVersion', trimmed_version,
    'policyHash', next_hash,
    'updatedAt', saved_at
  );
END;
$$;

CREATE FUNCTION public.qa_delete_project_policy(project uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM 1 FROM public.projects p
    WHERE p.id = project AND public.is_active_user() AND (p.user_id = auth.uid() OR public.is_admin())
    FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Only the project owner or an administrator can manage project policies.' USING ERRCODE = '42501';
  END IF;

  DELETE FROM public.qa_project_policies WHERE project_id = project;
  RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION public.qa_save_project_policy(uuid, jsonb, text, text),
  public.qa_delete_project_policy(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.qa_save_project_policy(uuid, jsonb, text, text),
  public.qa_delete_project_policy(uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';
