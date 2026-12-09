DROP FUNCTION public.resolve_workbook_project(text);
ALTER TABLE public.projects RENAME COLUMN workbook_name TO name;
ALTER TABLE public.projects RENAME COLUMN workbook_key TO name_key;
ALTER TABLE public.projects ADD COLUMN description text NOT NULL DEFAULT '' CHECK (length(description) <= 1000);

CREATE TABLE public.project_members (
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  PRIMARY KEY (project_id, user_id)
);
CREATE INDEX project_members_user_project_idx ON public.project_members (user_id, project_id);
ALTER TABLE public.project_members ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.project_members FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.can_access_project(target_project uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.is_active_user() AND EXISTS (
    SELECT 1 FROM public.projects p WHERE p.id = target_project
      AND (p.user_id = auth.uid() OR public.is_admin() OR EXISTS (
        SELECT 1 FROM public.project_members m WHERE m.project_id = p.id AND m.user_id = auth.uid()
      ))
  );
$$;
REVOKE ALL ON FUNCTION public.can_access_project(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_access_project(uuid) TO authenticated;

CREATE FUNCTION public.set_project_members(target_project uuid, member_emails text[])
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  project_owner uuid;
  requested_email text;
  member_id uuid;
  requested_members uuid[] := array[]::uuid[];
BEGIN
  SELECT p.user_id INTO project_owner FROM public.projects p
  WHERE p.id = target_project AND public.is_active_user()
    AND (p.user_id = auth.uid() OR public.is_admin())
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Only the project owner or an administrator can manage access.' USING ERRCODE = '42501';
  END IF;

  FOR requested_email IN SELECT DISTINCT lower(btrim(email)) FROM unnest(member_emails) AS entry(email) LOOP
    SELECT id INTO member_id FROM public.profiles
      WHERE lower(email) = requested_email AND is_active;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'No active workbench account for %.', requested_email USING ERRCODE = '22023';
    END IF;
    IF member_id <> project_owner THEN
      requested_members := array_append(requested_members, member_id);
    END IF;
  END LOOP;

  DELETE FROM public.project_members
    WHERE project_id = target_project AND NOT (user_id = ANY(requested_members));
  INSERT INTO public.project_members (project_id, user_id)
    SELECT target_project, id FROM unnest(requested_members) AS member(id) ON CONFLICT DO NOTHING;
END;
$$;

CREATE FUNCTION public.create_project(project_name text, project_description text, member_emails text[])
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE project_id uuid;
BEGIN
  IF NOT public.is_active_user() THEN
    RAISE EXCEPTION 'An active workbench account is required.' USING ERRCODE = '42501';
  END IF;
  INSERT INTO public.projects (name, description, user_id)
    VALUES (btrim(project_name), btrim(project_description), auth.uid()) RETURNING id INTO project_id;
  PERFORM public.set_project_members(project_id, member_emails);
  RETURN project_id;
END;
$$;

CREATE FUNCTION public.project_people(target_project uuid)
RETURNS TABLE (id uuid, email text, display_name text, is_owner boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT profile.id, profile.email, profile.display_name, project.user_id = profile.id AS is_owner
  FROM public.projects project JOIN public.profiles profile ON (
    profile.id = project.user_id OR EXISTS (
      SELECT 1 FROM public.project_members member WHERE member.project_id = project.id AND member.user_id = profile.id
    )
  )
  WHERE project.id = target_project AND public.can_access_project(target_project)
  ORDER BY is_owner DESC, profile.email;
$$;

REVOKE ALL ON FUNCTION public.set_project_members(uuid, text[]), public.create_project(text, text, text[]), public.project_people(uuid)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_project_members(uuid, text[]), public.create_project(text, text, text[]), public.project_people(uuid)
  TO authenticated;

DROP POLICY projects_read ON public.projects;
DROP POLICY projects_insert ON public.projects;
REVOKE INSERT ON public.projects FROM authenticated;
CREATE POLICY projects_read ON public.projects FOR SELECT TO authenticated USING (public.can_access_project(id));

ALTER TABLE public.execution_runs DROP CONSTRAINT execution_runs_project_owner_fkey;
ALTER TABLE public.execution_runs ADD CONSTRAINT execution_runs_project_fkey
  FOREIGN KEY (project_id) REFERENCES public.projects(id) ON DELETE SET NULL;

DROP POLICY execution_runs_select_own_or_admin ON public.execution_runs;
CREATE POLICY execution_runs_select_by_project ON public.execution_runs FOR SELECT TO authenticated
  USING (public.is_admin() OR public.can_access_project(project_id)
    OR (project_id IS NULL AND user_id = auth.uid() AND public.is_active_user()));

-- Keep existing workbook ownership checks and apply project access to new project runs.
CREATE POLICY execution_runs_insert_project_access ON public.execution_runs AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK (project_id IS NOT NULL AND public.can_access_project(project_id));
CREATE POLICY execution_runs_update_project_access ON public.execution_runs AS RESTRICTIVE FOR UPDATE TO authenticated
  USING (project_id IS NULL OR public.can_access_project(project_id))
  WITH CHECK (project_id IS NULL OR public.can_access_project(project_id));
ALTER POLICY execution_runs_delete_own_or_admin ON public.execution_runs
  USING (public.is_admin() OR (user_id = auth.uid() AND public.is_active_user()
    AND (project_id IS NULL OR public.can_access_project(project_id))));
REVOKE UPDATE ON public.execution_runs FROM authenticated;
GRANT UPDATE (status, total_cases, passed_cases, failed_cases, flaky_cases, cannot_run_cases,
  started_at, completed_at, metadata) ON public.execution_runs TO authenticated;

DROP POLICY execution_case_results_select_own_or_admin ON public.execution_case_results;
CREATE POLICY execution_case_results_select_by_run ON public.execution_case_results FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.execution_runs r WHERE r.id = run_id));
DROP POLICY execution_screenshots_select_own_or_admin ON public.execution_screenshots;
CREATE POLICY execution_screenshots_select_by_run ON public.execution_screenshots FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.execution_runs r WHERE r.id = run_id));

ALTER TABLE public.project_conversions ADD COLUMN user_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL;
ALTER TABLE public.project_conversions ADD COLUMN workbook_name text;
UPDATE public.project_conversions c SET user_id = p.user_id, workbook_name = p.name
  FROM public.projects p WHERE c.project_id = p.id;
ALTER TABLE public.project_conversions ALTER COLUMN workbook_name SET NOT NULL;

DROP POLICY project_conversions_write ON public.project_conversions;
CREATE POLICY project_conversions_insert ON public.project_conversions FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid() AND public.can_access_project(project_id));
CREATE POLICY project_conversions_update ON public.project_conversions FOR UPDATE TO authenticated
  USING (user_id = auth.uid() AND public.can_access_project(project_id))
  WITH CHECK (user_id = auth.uid() AND public.can_access_project(project_id));
REVOKE UPDATE ON public.project_conversions FROM authenticated;
GRANT UPDATE (status, total_cases, ready_cases) ON public.project_conversions TO authenticated;

CREATE OR REPLACE VIEW public.project_activity WITH (security_invoker = true) AS
SELECT id, project_id, 'Automation run'::text AS activity, status, total_cases,
  passed_cases, failed_cases, flaky_cases, cannot_run_cases, NULL::integer AS ready_cases,
  metadata ->> 'outputFileName' AS output_file_name, created_at, metadata ->> 'sourceFileName' AS workbook_name
FROM public.execution_runs WHERE project_id IS NOT NULL
UNION ALL
SELECT id, project_id, 'Workbook preparation', status, total_cases,
  NULL, NULL, NULL, NULL, ready_cases, NULL, created_at, workbook_name
FROM public.project_conversions;

DROP POLICY ai_usage_admin_read ON public.ai_usage_events;
CREATE POLICY ai_usage_project_read ON public.ai_usage_events FOR SELECT TO authenticated
  USING (public.can_access_project(project_id));

CREATE VIEW public.project_ai_usage_by_activity WITH (security_invoker = true) AS
SELECT project_id, activity, count(*) AS requests, sum(total_tokens) AS total_tokens,
  sum(estimated_cost_usd) AS estimated_cost_usd,
  count(*) FILTER (WHERE estimated_cost_usd IS NULL) AS unpriced_requests
FROM public.ai_usage_events GROUP BY project_id, activity;
REVOKE ALL ON public.project_ai_usage_by_activity FROM anon, authenticated;
GRANT SELECT ON public.project_ai_usage_by_activity TO authenticated;

CREATE OR REPLACE VIEW public.ai_usage_totals WITH (security_invoker = true) AS
SELECT count(*) AS requests, coalesce(sum(total_tokens), 0) AS total_tokens,
  sum(estimated_cost_usd) AS estimated_cost_usd,
  count(*) FILTER (WHERE estimated_cost_usd IS NULL) AS unpriced_requests
FROM public.ai_usage_events WHERE public.is_admin();

ALTER VIEW public.ai_usage_by_project RENAME COLUMN workbook_name TO project_name;
CREATE OR REPLACE VIEW public.ai_usage_by_project WITH (security_invoker = true) AS
SELECT p.id AS project_id, p.name AS project_name, owner.email AS owner_email, count(*) AS requests,
  sum(e.total_tokens) AS total_tokens, sum(e.estimated_cost_usd) AS estimated_cost_usd,
  count(*) FILTER (WHERE e.estimated_cost_usd IS NULL) AS unpriced_requests
FROM public.ai_usage_events e JOIN public.projects p ON p.id = e.project_id
JOIN public.profiles owner ON owner.id = p.user_id WHERE public.is_admin()
GROUP BY p.id, owner.email;

CREATE OR REPLACE VIEW public.ai_usage_by_activity WITH (security_invoker = true) AS
SELECT activity, count(*) AS requests, sum(total_tokens) AS total_tokens,
  sum(estimated_cost_usd) AS estimated_cost_usd,
  count(*) FILTER (WHERE estimated_cost_usd IS NULL) AS unpriced_requests
FROM public.ai_usage_events WHERE public.is_admin() GROUP BY activity;
