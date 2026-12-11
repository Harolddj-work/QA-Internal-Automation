-- Purely additive separate table for encrypted test-case credentials.
-- Does NOT alter any existing tables, views, triggers, policies, or RPCs so
-- other repositories sharing this Supabase database remain completely unaffected.

CREATE TABLE IF NOT EXISTS public.qa_case_credentials (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  case_id uuid REFERENCES public.qa_cases(id) ON DELETE CASCADE,
  token text NOT NULL UNIQUE,
  label text NOT NULL DEFAULT 'credential',
  encrypted_value text NOT NULL,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS qa_case_credentials_project_idx
  ON public.qa_case_credentials (project_id);

CREATE INDEX IF NOT EXISTS qa_case_credentials_case_idx
  ON public.qa_case_credentials (case_id);

-- Strict server-only access: browsers and PostgREST anon/authenticated roles
-- can never query encrypted credential rows directly. The Next.js server
-- verifies active user + qa_project_member(project_id) before reading or
-- writing via service_role.
ALTER TABLE public.qa_case_credentials ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.qa_case_credentials FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.qa_case_credentials TO service_role;

NOTIFY pgrst, 'reload schema';
