-- Phase 1: QA Automation Workbench — Database Foundation
-- Tables: profiles, workbooks, execution_runs, execution_case_results, execution_screenshots, audit_logs
-- Security: RLS enabled on all tables, non-recursive SECURITY DEFINER helpers,
--           privilege-escalation guards, and safe handle_new_user() trigger.

-- Ensure pgcrypto/gen_random_uuid availability (standard in Supabase Postgres).
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ============================================================================
-- 1. TABLES
-- ============================================================================

-- 1.1 User Profiles (1:1 with auth.users)
CREATE TABLE public.profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email text NOT NULL,
  display_name text,
  role text NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 1.2 Uploaded Workbooks (stored in Cloudflare R2)
CREATE TABLE public.workbooks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  original_filename text NOT NULL,
  object_key text NOT NULL UNIQUE,
  file_size bigint NOT NULL CHECK (file_size >= 0),
  mime_type text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT workbooks_id_user_id_uidx UNIQUE (id, user_id)
);

-- 1.3 Playwright Execution Runs
CREATE TABLE public.execution_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  workbook_id uuid,
  status text NOT NULL DEFAULT 'QUEUED'
    CHECK (status IN ('QUEUED', 'RUNNING', 'COMPLETED', 'FAILED')),
  total_cases integer NOT NULL DEFAULT 0 CHECK (total_cases >= 0),
  passed_cases integer NOT NULL DEFAULT 0 CHECK (passed_cases >= 0),
  failed_cases integer NOT NULL DEFAULT 0 CHECK (failed_cases >= 0),
  flaky_cases integer NOT NULL DEFAULT 0 CHECK (flaky_cases >= 0),
  cannot_run_cases integer NOT NULL DEFAULT 0 CHECK (cannot_run_cases >= 0),
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  CONSTRAINT execution_runs_workbook_owner_fkey
    FOREIGN KEY (workbook_id, user_id)
    REFERENCES public.workbooks (id, user_id)
    ON DELETE SET NULL (workbook_id)
);

-- 1.4 Per-Case Execution Results
CREATE TABLE public.execution_case_results (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id uuid NOT NULL REFERENCES public.execution_runs(id) ON DELETE CASCADE,
  test_case_id text NOT NULL,
  test_case_name text NOT NULL,
  status text NOT NULL
    CHECK (status IN ('PASS', 'FAIL', 'FLAKY', 'CANNOT_RUN', 'CANNOT RUN')),
  disposition text
    CHECK (
      disposition IS NULL
      OR disposition IN (
        'EXECUTED',
        'PREFLIGHT_BLOCKED',
        'CONVERSION_BLOCKED',
        'PIPELINE_BLOCKED',
        'NOT_SELECTED',
        'ALREADY_PASSED'
      )
    ),
  error_message text,
  attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count >= 0 AND attempt_count <= 3),
  duration_ms integer CHECK (duration_ms IS NULL OR duration_ms >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  CONSTRAINT execution_case_results_id_run_id_uidx UNIQUE (id, run_id)
);

-- 1.5 Execution Screenshot References (stored in Cloudflare R2)
CREATE TABLE public.execution_screenshots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id uuid NOT NULL REFERENCES public.execution_runs(id) ON DELETE CASCADE,
  case_result_id uuid,
  object_key text NOT NULL UNIQUE,
  filename text NOT NULL,
  content_type text NOT NULL DEFAULT 'image/png',
  file_size bigint NOT NULL CHECK (file_size >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT execution_screenshots_case_result_run_fkey
    FOREIGN KEY (case_result_id, run_id)
    REFERENCES public.execution_case_results (id, run_id)
    ON DELETE SET NULL (case_result_id)
);

-- 1.6 Administrative & Security Audit Logs
CREATE TABLE public.audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  action text NOT NULL,
  target_type text,
  target_id text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ============================================================================
-- 2. INDEXES
-- ============================================================================

-- profiles
CREATE UNIQUE INDEX profiles_email_lower_uidx ON public.profiles (lower(email))
  WHERE email <> '';
CREATE INDEX profiles_role_idx ON public.profiles (role);
CREATE INDEX profiles_created_at_idx ON public.profiles (created_at DESC);

-- workbooks
CREATE INDEX workbooks_user_id_idx ON public.workbooks (user_id);
CREATE INDEX workbooks_created_at_idx ON public.workbooks (created_at DESC);

-- execution_runs
CREATE INDEX execution_runs_user_id_idx ON public.execution_runs (user_id);
CREATE INDEX execution_runs_workbook_id_idx ON public.execution_runs (workbook_id)
  WHERE workbook_id IS NOT NULL;
CREATE INDEX execution_runs_status_idx ON public.execution_runs (status);
CREATE INDEX execution_runs_created_at_idx ON public.execution_runs (created_at DESC);
CREATE INDEX execution_runs_user_created_idx ON public.execution_runs (user_id, created_at DESC);

-- execution_case_results
CREATE INDEX execution_case_results_run_id_idx ON public.execution_case_results (run_id);
CREATE INDEX execution_case_results_status_idx ON public.execution_case_results (status);
CREATE INDEX execution_case_results_created_at_idx ON public.execution_case_results (created_at DESC);

-- execution_screenshots
CREATE INDEX execution_screenshots_run_id_idx ON public.execution_screenshots (run_id);
CREATE INDEX execution_screenshots_case_result_id_idx ON public.execution_screenshots (case_result_id)
  WHERE case_result_id IS NOT NULL;
CREATE INDEX execution_screenshots_created_at_idx ON public.execution_screenshots (created_at DESC);

-- audit_logs
CREATE INDEX audit_logs_actor_id_idx ON public.audit_logs (actor_id)
  WHERE actor_id IS NOT NULL;
CREATE INDEX audit_logs_created_at_idx ON public.audit_logs (created_at DESC);
CREATE INDEX audit_logs_action_idx ON public.audit_logs (action);

-- ============================================================================
-- 3. SECURITY FUNCTIONS & TRIGGERS
-- ============================================================================

-- Generic updated_at maintenance trigger
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

CREATE TRIGGER profiles_set_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- Defense-in-depth trigger preventing client JWTs from modifying id, email, role, or is_active.
-- Only trusted server-side service_role calls (SUPABASE_SECRET_KEY) or database owners
-- (SQL Editor / migrations) may modify privileged identity/authorization fields.
CREATE OR REPLACE FUNCTION public.protect_profile_privileged_fields()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF (
    NEW.id IS DISTINCT FROM OLD.id
    OR NEW.email IS DISTINCT FROM OLD.email
    OR NEW.role IS DISTINCT FROM OLD.role
    OR NEW.is_active IS DISTINCT FROM OLD.is_active
  ) THEN
    IF auth.role() IS DISTINCT FROM 'service_role'
       AND current_user NOT IN ('service_role', 'postgres', 'supabase_admin', 'supabase_auth_admin') THEN
      RAISE EXCEPTION 'Only trusted server-side administrative operations may modify id, email, role, or is_active.'
        USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER profiles_protect_privileged_fields
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.protect_profile_privileged_fields();

-- Non-recursive helper checking whether the caller is an active administrator.
-- SECURITY DEFINER bypasses profiles RLS safely to avoid recursive policy evaluation.
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles
    WHERE id = auth.uid()
      AND role = 'admin'
      AND is_active = true
  );
$$;

-- Non-recursive helper checking whether the caller has an active profile.
CREATE OR REPLACE FUNCTION public.is_active_user()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles
    WHERE id = auth.uid()
      AND is_active = true
  );
$$;

REVOKE ALL ON FUNCTION public.set_updated_at() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.protect_profile_privileged_fields() FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.is_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_admin() TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.is_active_user() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_active_user() TO authenticated, service_role;

-- Secure signup trigger: always assigns default role = 'user' and is_active = true.
-- Never reads role or privilege fields from user-supplied signup metadata.
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_display_name text;
BEGIN
  v_display_name := NULLIF(
    btrim(
      COALESCE(
        NEW.raw_user_meta_data ->> 'display_name',
        NEW.raw_user_meta_data ->> 'full_name',
        ''
      )
    ),
    ''
  );

  INSERT INTO public.profiles (
    id,
    email,
    display_name,
    role,
    is_active
  )
  VALUES (
    NEW.id,
    COALESCE(NEW.email, ''),
    v_display_name,
    'user',
    true
  )
  ON CONFLICT (id) DO NOTHING;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_new_user();

-- ============================================================================
-- 4. ROW LEVEL SECURITY (RLS)
-- ============================================================================

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workbooks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.execution_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.execution_case_results ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.execution_screenshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

-- 4.1 profiles policies
-- Users read only their own profile; active admins read all profiles.
-- Users may update only their own non-privileged fields (trigger blocks role/is_active).
-- Client INSERT/DELETE are disabled; provisioning/removal go through auth.users & service_role.
CREATE POLICY profiles_select_own_or_admin
  ON public.profiles
  FOR SELECT
  TO authenticated
  USING (id = auth.uid() OR public.is_admin());

CREATE POLICY profiles_update_own
  ON public.profiles
  FOR UPDATE
  TO authenticated
  USING (id = auth.uid() AND public.is_active_user())
  WITH CHECK (id = auth.uid() AND public.is_active_user());

-- 4.2 workbooks policies
CREATE POLICY workbooks_select_own_or_admin
  ON public.workbooks
  FOR SELECT
  TO authenticated
  USING ((user_id = auth.uid() AND public.is_active_user()) OR public.is_admin());

CREATE POLICY workbooks_insert_own
  ON public.workbooks
  FOR INSERT
  TO authenticated
  WITH CHECK (user_id = auth.uid() AND public.is_active_user());

CREATE POLICY workbooks_update_own
  ON public.workbooks
  FOR UPDATE
  TO authenticated
  USING (user_id = auth.uid() AND public.is_active_user())
  WITH CHECK (user_id = auth.uid() AND public.is_active_user());

CREATE POLICY workbooks_delete_own_or_admin
  ON public.workbooks
  FOR DELETE
  TO authenticated
  USING ((user_id = auth.uid() AND public.is_active_user()) OR public.is_admin());

-- 4.3 execution_runs policies
CREATE POLICY execution_runs_select_own_or_admin
  ON public.execution_runs
  FOR SELECT
  TO authenticated
  USING ((user_id = auth.uid() AND public.is_active_user()) OR public.is_admin());

CREATE POLICY execution_runs_insert_own
  ON public.execution_runs
  FOR INSERT
  TO authenticated
  WITH CHECK (
    user_id = auth.uid()
    AND public.is_active_user()
    AND (
      workbook_id IS NULL
      OR EXISTS (
        SELECT 1
        FROM public.workbooks w
        WHERE w.id = workbook_id
          AND w.user_id = auth.uid()
      )
    )
  );

CREATE POLICY execution_runs_update_own
  ON public.execution_runs
  FOR UPDATE
  TO authenticated
  USING (user_id = auth.uid() AND public.is_active_user())
  WITH CHECK (
    user_id = auth.uid()
    AND public.is_active_user()
    AND (
      workbook_id IS NULL
      OR EXISTS (
        SELECT 1
        FROM public.workbooks w
        WHERE w.id = workbook_id
          AND w.user_id = auth.uid()
      )
    )
  );

CREATE POLICY execution_runs_delete_own_or_admin
  ON public.execution_runs
  FOR DELETE
  TO authenticated
  USING ((user_id = auth.uid() AND public.is_active_user()) OR public.is_admin());

-- 4.4 execution_case_results policies (scoped via parent execution_runs.user_id)
CREATE POLICY execution_case_results_select_own_or_admin
  ON public.execution_case_results
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.execution_runs r
      WHERE r.id = run_id
        AND ((r.user_id = auth.uid() AND public.is_active_user()) OR public.is_admin())
    )
  );

CREATE POLICY execution_case_results_insert_own
  ON public.execution_case_results
  FOR INSERT
  TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.execution_runs r
      WHERE r.id = run_id
        AND r.user_id = auth.uid()
        AND public.is_active_user()
    )
  );

CREATE POLICY execution_case_results_update_own
  ON public.execution_case_results
  FOR UPDATE
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.execution_runs r
      WHERE r.id = run_id
        AND r.user_id = auth.uid()
        AND public.is_active_user()
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.execution_runs r
      WHERE r.id = run_id
        AND r.user_id = auth.uid()
        AND public.is_active_user()
    )
  );

CREATE POLICY execution_case_results_delete_own_or_admin
  ON public.execution_case_results
  FOR DELETE
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.execution_runs r
      WHERE r.id = run_id
        AND ((r.user_id = auth.uid() AND public.is_active_user()) OR public.is_admin())
    )
  );

-- 4.5 execution_screenshots policies (scoped via parent execution_runs.user_id)
CREATE POLICY execution_screenshots_select_own_or_admin
  ON public.execution_screenshots
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.execution_runs r
      WHERE r.id = run_id
        AND ((r.user_id = auth.uid() AND public.is_active_user()) OR public.is_admin())
    )
  );

CREATE POLICY execution_screenshots_insert_own
  ON public.execution_screenshots
  FOR INSERT
  TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.execution_runs r
      WHERE r.id = run_id
        AND r.user_id = auth.uid()
        AND public.is_active_user()
    )
    AND (
      case_result_id IS NULL
      OR EXISTS (
        SELECT 1
        FROM public.execution_case_results c
        WHERE c.id = case_result_id
          AND c.run_id = run_id
      )
    )
  );

CREATE POLICY execution_screenshots_delete_own_or_admin
  ON public.execution_screenshots
  FOR DELETE
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.execution_runs r
      WHERE r.id = run_id
        AND ((r.user_id = auth.uid() AND public.is_active_user()) OR public.is_admin())
    )
  );

-- 4.6 audit_logs policies
-- Read-only for active admins; NO INSERT/UPDATE/DELETE policies for anon/authenticated.
-- Audit entries are inserted strictly server-side using SUPABASE_SECRET_KEY (service_role).
CREATE POLICY audit_logs_select_admin
  ON public.audit_logs
  FOR SELECT
  TO authenticated
  USING (public.is_admin());

-- ============================================================================
-- 5. EXPLICIT DATABASE PRIVILEGES (LEAST-PRIVILEGE GRANTS)
-- ============================================================================
-- Revoke default/broad table grants from PUBLIC, anon, and authenticated, then grant
-- only the minimum table/column operations required alongside RLS.

REVOKE ALL ON TABLE
  public.profiles,
  public.workbooks,
  public.execution_runs,
  public.execution_case_results,
  public.execution_screenshots,
  public.audit_logs
FROM PUBLIC, anon, authenticated;

-- Authenticated user privileges (further constrained row-by-row via RLS)
GRANT SELECT, UPDATE (display_name) ON TABLE public.profiles TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.workbooks TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.execution_runs TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.execution_case_results TO authenticated;
GRANT SELECT, INSERT, DELETE ON TABLE public.execution_screenshots TO authenticated;
GRANT SELECT ON TABLE public.audit_logs TO authenticated;

-- Trusted server-side privileges (SUPABASE_SECRET_KEY / service_role)
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  public.profiles,
  public.workbooks,
  public.execution_runs,
  public.execution_case_results,
  public.execution_screenshots
TO service_role;

-- Audit logs remain append-only even for server API routes
GRANT SELECT, INSERT ON TABLE public.audit_logs TO service_role;
