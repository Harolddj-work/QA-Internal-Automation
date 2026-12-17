ALTER TABLE public.projects ADD COLUMN qa_source_base_url text;

CREATE TABLE public.qa_project_environments (
  id uuid PRIMARY KEY,
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 100),
  base_url text NOT NULL CHECK (base_url ~ '^https?://[^/?#@[:space:]]+(/[^?#[:space:]]*)?$'),
  auth_mode text NOT NULL CHECK (auth_mode IN ('none', 'login', 'zendesk_oauth')),
  ticket_forms jsonb NOT NULL CHECK (jsonb_typeof(ticket_forms) = 'object'),
  credentials text,
  CHECK ((auth_mode = 'none') = (credentials IS NULL))
);
CREATE UNIQUE INDEX qa_project_environment_name_idx ON public.qa_project_environments(project_id, lower(name));
ALTER TABLE public.qa_project_environments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.qa_project_environments FROM PUBLIC, anon, authenticated;
GRANT SELECT (id, project_id, name, base_url, auth_mode, ticket_forms) ON public.qa_project_environments TO authenticated;
GRANT ALL ON public.qa_project_environments TO service_role;
CREATE POLICY qa_project_environments_read ON public.qa_project_environments FOR SELECT TO authenticated
  USING (public.can_access_project(project_id));

ALTER TABLE public.qa_jobs ADD COLUMN environment jsonb, ADD COLUMN environment_credentials text;

CREATE FUNCTION public.qa_save_project_environment(
  project uuid, target uuid, config jsonb, encrypted_credentials text, original_base_url text DEFAULT NULL
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  original text;
  existing public.qa_project_environments;
  next_base text := config->>'base_url';
  next_mode text := config->>'auth_mode';
  sealed text := encrypted_credentials;
BEGIN
  SELECT p.qa_source_base_url INTO original FROM public.projects p
    WHERE p.id = project AND public.is_active_user() AND (p.user_id = auth.uid() OR public.is_admin()) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Only the project owner or an administrator can manage environments.' USING ERRCODE = '42501'; END IF;

  SELECT e.* INTO existing FROM public.qa_project_environments e WHERE e.id = target AND e.project_id = project;
  IF jsonb_typeof(config->'ticket_forms') IS DISTINCT FROM 'object' OR length((config->'ticket_forms')::text) > 8000 THEN
    RAISE EXCEPTION 'Enter valid ticket form mappings.' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_each(config->'ticket_forms') AS form(key, item)
    WHERE key !~ '^[A-Z][A-Z0-9_]{0,39}$' OR jsonb_typeof(item) <> 'object'
       OR coalesce(item->>'value', '') !~ '^[A-Za-z0-9_-]{1,80}$'
       OR (item ? 'original' AND coalesce(item->>'original', '') !~ '^[A-Za-z0-9_-]{1,80}$')) THEN
    RAISE EXCEPTION 'Enter valid ticket form names and IDs.' USING ERRCODE = '22023';
  END IF;
  IF next_mode = 'none' THEN
    sealed := NULL;
  ELSIF sealed IS NULL THEN
    IF existing.id IS NULL OR existing.base_url <> next_base OR existing.auth_mode <> next_mode THEN
      RAISE EXCEPTION 'Enter credentials for this Base URL and authentication mode.' USING ERRCODE = '22023';
    END IF;
    sealed := existing.credentials;
  END IF;

  IF original IS NULL OR original_base_url IS NOT NULL THEN
    IF original_base_url IS NOT NULL AND original_base_url !~ '^https?://[^/?#@[:space:]]+(/[^?#[:space:]]*)?$' THEN
      RAISE EXCEPTION 'Enter a valid original Base URL.' USING ERRCODE = '22023';
    END IF;
    UPDATE public.projects SET qa_source_base_url = coalesce(original_base_url, next_base) WHERE id = project;
  END IF;
  IF existing.id IS NULL THEN
    INSERT INTO public.qa_project_environments(id, project_id, name, base_url, auth_mode, ticket_forms, credentials)
    VALUES (target, project, btrim(config->>'name'), next_base, next_mode, config->'ticket_forms', sealed);
  ELSE
    UPDATE public.qa_project_environments SET name = btrim(config->>'name'), base_url = next_base,
      auth_mode = next_mode, ticket_forms = config->'ticket_forms', credentials = sealed
    WHERE id = target AND project_id = project;
  END IF;
  RETURN target;
END;
$$;

CREATE FUNCTION public.qa_duplicate_project(source uuid, project_name text, original_base_url text DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE copy_id uuid; source_project public.projects;
BEGIN
  SELECT * INTO source_project FROM public.projects p
    WHERE p.id = source AND (public.qa_project_member(source) OR public.is_admin());
  IF NOT FOUND THEN RAISE EXCEPTION 'Project membership is required to duplicate this project.' USING ERRCODE = '42501'; END IF;
  IF source_project.qa_source_base_url IS NULL AND (original_base_url IS NULL OR original_base_url !~ '^https?://[^/?#@[:space:]]+(/[^?#[:space:]]*)?$') THEN
    RAISE EXCEPTION 'Enter the original Base URL used in the saved cases.' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.projects(name, description, user_id, qa_source_base_url)
    VALUES (btrim(project_name), source_project.description, auth.uid(), coalesce(source_project.qa_source_base_url, original_base_url))
    RETURNING id INTO copy_id;

  WITH source_cases AS MATERIALIZED (
    SELECT gen_random_uuid() AS new_id, c.case_key, c.retired, v.content
    FROM public.qa_cases c JOIN public.qa_case_versions v ON v.case_id = c.id AND v.version = c.current_version
    WHERE c.project_id = source
  ), copies AS (
    INSERT INTO public.qa_cases(id, project_id, case_key, retired)
    SELECT new_id, copy_id, case_key, retired FROM source_cases RETURNING id
  )
  INSERT INTO public.qa_case_versions(case_id, version, content, author_id)
    SELECT new_id, 1, content, auth.uid() FROM source_cases JOIN copies ON copies.id = source_cases.new_id;

  INSERT INTO public.audit_logs(actor_id, action, target_type, target_id, metadata)
    VALUES (auth.uid(), 'qa.project_duplicated', 'project', copy_id::text, jsonb_build_object('sourceProjectId', source));
  RETURN copy_id;
END;
$$;

CREATE FUNCTION public.qa_project_run_environment(project uuid, target uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE source_base text; chosen public.qa_project_environments;
BEGIN
  IF NOT public.qa_project_member(project) THEN RAISE EXCEPTION 'Project membership is required.' USING ERRCODE = '42501'; END IF;
  SELECT p.qa_source_base_url INTO source_base FROM public.projects p WHERE p.id = project;
  IF target IS NULL THEN
    IF source_base IS NULL THEN RETURN NULL; END IF;
    RAISE EXCEPTION 'Select a project environment before preparing or running cases.' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO chosen FROM public.qa_project_environments WHERE id = target AND project_id = project;
  IF NOT FOUND THEN RAISE EXCEPTION 'The selected environment does not belong to this project.' USING ERRCODE = '22023'; END IF;
  RETURN (to_jsonb(chosen) - 'credentials' - 'project_id') || jsonb_build_object('sourceBaseUrl', source_base);
END;
$$;

-- Keep the original case selection and audit behavior behind the environment-aware entry point.
ALTER FUNCTION public.qa_enqueue(uuid, uuid[], uuid) RENAME TO qa_enqueue_base;
REVOKE ALL ON FUNCTION public.qa_enqueue_base(uuid, uuid[], uuid) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.qa_enqueue(project uuid, selected uuid[] DEFAULT NULL, previous uuid DEFAULT NULL, target_environment uuid DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE job uuid; chosen jsonb; sealed text;
BEGIN
  IF NOT public.qa_project_member(project) THEN RAISE EXCEPTION 'Project membership is required.' USING ERRCODE = '42501'; END IF;
  -- Serialize with settings updates, including edits to a selected environment.
  PERFORM 1 FROM public.projects p WHERE p.id = project FOR SHARE;
  IF previous IS NOT NULL THEN
    SELECT (j.environment->>'id')::uuid INTO target_environment
    FROM public.qa_jobs j JOIN public.execution_runs r ON r.id = j.run_id
    WHERE j.run_id = previous AND r.project_id = project;
  END IF;
  chosen := public.qa_project_run_environment(project, target_environment);
  IF chosen IS NOT NULL THEN
    SELECT e.credentials INTO sealed FROM public.qa_project_environments e WHERE e.id = target_environment AND e.project_id = project;
  END IF;
  job := public.qa_enqueue_base(project, selected, previous);
  IF chosen IS NOT NULL THEN
    UPDATE public.qa_jobs SET environment = chosen, environment_credentials = sealed WHERE run_id = job;
    UPDATE public.execution_runs SET metadata = metadata || jsonb_build_object(
      'targetEnvironment', chosen->>'name', 'targetEnvironmentId', chosen->>'id', 'targetBaseUrl', chosen->>'base_url'
    ) WHERE id = job;
  END IF;
  RETURN job;
END;
$$;

CREATE FUNCTION public.qa_clear_finished_environment_credentials()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  UPDATE public.qa_jobs SET environment_credentials = NULL WHERE run_id = NEW.id AND environment_credentials IS NOT NULL;
  RETURN NEW;
END;
$$;
CREATE TRIGGER qa_clear_finished_environment_credentials AFTER UPDATE OF status ON public.execution_runs
  FOR EACH ROW WHEN (NEW.status IN ('COMPLETED', 'FAILED') AND OLD.status IS DISTINCT FROM NEW.status)
  EXECUTE FUNCTION public.qa_clear_finished_environment_credentials();

-- Older workers must never claim a job they would execute with legacy settings.
CREATE FUNCTION public.qa_claim_project_job(include_environments boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE job record; token uuid := gen_random_uuid();
BEGIN
  WITH expired AS (UPDATE public.qa_jobs SET lease = NULL, lease_until = NULL, challenge = NULL,
      error = 'The worker stopped before this run completed.', environment_credentials = NULL
    WHERE lease_until < clock_timestamp() RETURNING run_id)
  UPDATE public.execution_runs SET status = 'FAILED', completed_at = clock_timestamp()
    WHERE id IN (SELECT run_id FROM expired) AND status IN ('RUNNING', 'QUEUED');
  DELETE FROM public.qa_job_responses WHERE expires_at < clock_timestamp();
  DELETE FROM public.qa_operational_logs WHERE created_at < clock_timestamp() - interval '90 days';
  SELECT j.run_id, r.project_id, r.user_id, j.selection, j.environment, j.environment_credentials INTO job
    FROM public.qa_jobs j JOIN public.execution_runs r ON r.id = j.run_id
    WHERE r.status = 'QUEUED' AND j.lease IS NULL AND (include_environments OR j.environment IS NULL)
    ORDER BY r.created_at, r.id LIMIT 1 FOR UPDATE OF j SKIP LOCKED;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles p JOIN public.projects pr ON pr.id = job.project_id
    WHERE p.id = job.user_id AND p.is_active AND NOT p.must_change_password AND (pr.user_id = p.id OR EXISTS (
      SELECT 1 FROM public.project_members m WHERE m.project_id = pr.id AND m.user_id = p.id))) THEN
    UPDATE public.qa_jobs SET error = 'The submitter no longer has access to this project.' WHERE run_id = job.run_id;
    UPDATE public.execution_runs SET status = 'FAILED', completed_at = clock_timestamp() WHERE id = job.run_id;
    RETURN NULL;
  END IF;
  UPDATE public.qa_jobs SET lease = token, lease_until = clock_timestamp() + interval '2 minutes' WHERE run_id = job.run_id;
  UPDATE public.execution_runs SET status = 'RUNNING', started_at = clock_timestamp() WHERE id = job.run_id;
  INSERT INTO public.qa_operational_logs (run_id, event) VALUES (job.run_id, 'Run started');
  RETURN jsonb_build_object('runId', job.run_id, 'projectId', job.project_id, 'selection', job.selection,
    'lease', token, 'environment', job.environment, 'environmentCredentials', job.environment_credentials);
END;
$$;

CREATE OR REPLACE FUNCTION public.qa_claim_job() RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$ SELECT public.qa_claim_project_job(false); $$;

REVOKE ALL ON FUNCTION public.qa_claim_project_job(boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.qa_claim_project_job(boolean) TO service_role;

REVOKE ALL ON FUNCTION public.qa_save_project_environment(uuid, uuid, jsonb, text, text),
  public.qa_duplicate_project(uuid, text, text), public.qa_project_run_environment(uuid, uuid),
  public.qa_enqueue(uuid, uuid[], uuid, uuid), public.qa_clear_finished_environment_credentials() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.qa_save_project_environment(uuid, uuid, jsonb, text, text),
  public.qa_duplicate_project(uuid, text, text), public.qa_project_run_environment(uuid, uuid),
  public.qa_enqueue(uuid, uuid[], uuid, uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';
