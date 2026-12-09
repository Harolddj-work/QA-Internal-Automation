ALTER TABLE public.profiles ADD COLUMN must_change_password boolean NOT NULL DEFAULT false;

CREATE FUNCTION public.require_initial_password_change()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.raw_app_meta_data ->> 'qa_temporary_password' = 'true' THEN
    UPDATE public.profiles SET must_change_password = true WHERE id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;

-- Supabase may apply app metadata after the INSERT in the same Auth transaction.
-- The INSERT trigger runs after on_auth_user_created, which inserts the profile.
CREATE TRIGGER qa_require_initial_password_change AFTER INSERT ON auth.users
FOR EACH ROW EXECUTE FUNCTION public.require_initial_password_change();
CREATE TRIGGER qa_require_initial_password_change_on_metadata AFTER UPDATE OF raw_app_meta_data ON auth.users
FOR EACH ROW WHEN (OLD.raw_app_meta_data ->> 'qa_temporary_password' IS DISTINCT FROM 'true'
  AND NEW.raw_app_meta_data ->> 'qa_temporary_password' = 'true')
EXECUTE FUNCTION public.require_initial_password_change();

CREATE FUNCTION public.complete_initial_password_change()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  UPDATE public.profiles SET must_change_password = false
  WHERE id = NEW.id AND must_change_password;
  RETURN NEW;
END;
$$;

-- Auth clears recovery_token in a password change. Sign-in password re-encryption only writes the hash.
CREATE TRIGGER qa_complete_initial_password_change AFTER UPDATE OF recovery_token ON auth.users
FOR EACH ROW WHEN (OLD.encrypted_password IS DISTINCT FROM NEW.encrypted_password
  AND COALESCE(NEW.encrypted_password, '') <> '')
EXECUTE FUNCTION public.complete_initial_password_change();

REVOKE ALL ON FUNCTION public.require_initial_password_change(), public.complete_initial_password_change()
FROM PUBLIC, anon, authenticated;

-- The self-profile policy still lets pending users read the password requirement.
CREATE OR REPLACE FUNCTION public.is_active_user()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.profiles
    WHERE id = auth.uid() AND is_active AND NOT must_change_password);
$$;

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.profiles
    WHERE id = auth.uid() AND role = 'admin' AND is_active AND NOT must_change_password);
$$;

CREATE TABLE public.projects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  workbook_name text NOT NULL CHECK (length(workbook_name) BETWEEN 1 AND 255),
  workbook_key text GENERATED ALWAYS AS (lower(workbook_name)) STORED,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, workbook_key),
  UNIQUE (id, user_id)
);

ALTER TABLE public.execution_runs ADD COLUMN project_id uuid;
ALTER TABLE public.execution_runs ADD CONSTRAINT execution_runs_project_owner_fkey
  FOREIGN KEY (project_id, user_id) REFERENCES public.projects(id, user_id) ON DELETE SET NULL (project_id);

WITH named_runs AS (
  SELECT r.user_id,
    left(coalesce(nullif(btrim(r.metadata ->> 'sourceFileName'), ''), w.original_filename), 255) AS name,
    r.created_at
  FROM public.execution_runs r LEFT JOIN public.workbooks w ON w.id = r.workbook_id
)
INSERT INTO public.projects (user_id, workbook_name, created_at)
SELECT DISTINCT ON (user_id, lower(name)) user_id, name, created_at
FROM named_runs WHERE name IS NOT NULL AND name <> ''
ORDER BY user_id, lower(name), created_at, name;

UPDATE public.execution_runs r SET project_id = p.id FROM public.projects p
WHERE r.user_id = p.user_id AND p.workbook_key = lower(left(coalesce(
  nullif(btrim(r.metadata ->> 'sourceFileName'), ''),
  (SELECT w.original_filename FROM public.workbooks w WHERE w.id = r.workbook_id)), 255));

CREATE INDEX execution_runs_project_created_idx ON public.execution_runs (project_id, created_at DESC, id);
CREATE INDEX projects_created_idx ON public.projects (created_at DESC, id);

CREATE TABLE public.project_conversions (
  id uuid PRIMARY KEY,
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'RUNNING' CHECK (status IN ('RUNNING', 'COMPLETED', 'FAILED')),
  total_cases integer CHECK (total_cases >= 0),
  ready_cases integer CHECK (ready_cases >= 0),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX project_conversions_project_created_idx ON public.project_conversions (project_id, created_at DESC, id);

CREATE TABLE public.ai_usage_events (
  response_id text PRIMARY KEY,
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  activity text NOT NULL CHECK (activity IN ('Workbook preparation', 'Automation planning')),
  model text NOT NULL,
  input_tokens integer NOT NULL CHECK (input_tokens >= 0),
  output_tokens integer NOT NULL CHECK (output_tokens >= 0),
  total_tokens integer NOT NULL CHECK (total_tokens >= 0),
  estimated_cost_usd numeric CHECK (estimated_cost_usd >= 0),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ai_usage_events_created_idx ON public.ai_usage_events (created_at DESC, response_id);
CREATE INDEX ai_usage_events_project_idx ON public.ai_usage_events (project_id);

ALTER TABLE public.projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.project_conversions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_usage_events ENABLE ROW LEVEL SECURITY;

CREATE POLICY projects_read ON public.projects FOR SELECT TO authenticated
USING (public.is_active_user() AND (user_id = auth.uid() OR public.is_admin()));
CREATE POLICY projects_insert ON public.projects FOR INSERT TO authenticated
WITH CHECK (public.is_active_user() AND user_id = auth.uid());
CREATE POLICY project_conversions_read ON public.project_conversions FOR SELECT TO authenticated
USING (EXISTS (SELECT 1 FROM public.projects WHERE projects.id = project_id));
CREATE POLICY project_conversions_write ON public.project_conversions FOR ALL TO authenticated
USING (EXISTS (SELECT 1 FROM public.projects WHERE projects.id = project_id AND projects.user_id = auth.uid()))
WITH CHECK (EXISTS (SELECT 1 FROM public.projects WHERE projects.id = project_id AND projects.user_id = auth.uid()));
CREATE POLICY ai_usage_admin_read ON public.ai_usage_events FOR SELECT TO authenticated USING (public.is_admin());

REVOKE ALL ON public.projects, public.project_conversions, public.ai_usage_events FROM anon, authenticated;
GRANT SELECT, INSERT ON public.projects TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.project_conversions TO authenticated;
GRANT SELECT ON public.ai_usage_events TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.projects, public.project_conversions, public.ai_usage_events TO service_role;

CREATE VIEW public.ai_usage_totals WITH (security_invoker = true) AS
SELECT count(*) AS requests, coalesce(sum(total_tokens), 0) AS total_tokens,
  sum(estimated_cost_usd) AS estimated_cost_usd,
  count(*) FILTER (WHERE estimated_cost_usd IS NULL) AS unpriced_requests
FROM public.ai_usage_events;

CREATE VIEW public.ai_usage_by_project WITH (security_invoker = true) AS
SELECT p.id AS project_id, p.workbook_name, owner.email AS owner_email, count(*) AS requests,
  sum(e.total_tokens) AS total_tokens, sum(e.estimated_cost_usd) AS estimated_cost_usd,
  count(*) FILTER (WHERE e.estimated_cost_usd IS NULL) AS unpriced_requests
FROM public.ai_usage_events e JOIN public.projects p ON p.id = e.project_id
JOIN public.profiles owner ON owner.id = p.user_id
GROUP BY p.id, owner.email;

CREATE VIEW public.ai_usage_by_activity WITH (security_invoker = true) AS
SELECT activity, count(*) AS requests, sum(total_tokens) AS total_tokens,
  sum(estimated_cost_usd) AS estimated_cost_usd,
  count(*) FILTER (WHERE estimated_cost_usd IS NULL) AS unpriced_requests
FROM public.ai_usage_events GROUP BY activity;

REVOKE ALL ON public.ai_usage_totals, public.ai_usage_by_project, public.ai_usage_by_activity FROM anon, authenticated;
GRANT SELECT ON public.ai_usage_totals, public.ai_usage_by_project, public.ai_usage_by_activity TO authenticated;

CREATE FUNCTION public.resolve_workbook_project(workbook text)
RETURNS uuid LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE project uuid;
BEGIN
  INSERT INTO public.projects (user_id, workbook_name) VALUES (auth.uid(), workbook)
  ON CONFLICT (user_id, workbook_key) DO NOTHING RETURNING id INTO project;
  IF project IS NULL THEN
    SELECT id INTO project FROM public.projects
    WHERE user_id = auth.uid() AND workbook_key = lower(workbook);
  END IF;
  RETURN project;
END;
$$;
REVOKE ALL ON FUNCTION public.resolve_workbook_project(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.resolve_workbook_project(text) TO authenticated;

CREATE VIEW public.project_activity WITH (security_invoker = true) AS
SELECT id, project_id, 'Automation run'::text AS activity, status, total_cases,
  passed_cases, failed_cases, flaky_cases, cannot_run_cases, NULL::integer AS ready_cases,
  metadata ->> 'outputFileName' AS output_file_name, created_at
FROM public.execution_runs WHERE project_id IS NOT NULL
UNION ALL
SELECT id, project_id, 'Workbook preparation', status, total_cases,
  NULL, NULL, NULL, NULL, ready_cases, NULL, created_at
FROM public.project_conversions;
REVOKE ALL ON public.project_activity FROM anon, authenticated;
GRANT SELECT ON public.project_activity TO authenticated;
