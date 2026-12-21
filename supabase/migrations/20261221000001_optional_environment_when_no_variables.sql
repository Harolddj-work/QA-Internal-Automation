-- Allow preparing and running test cases without selecting a project environment
-- when none of the selected cases reference environment variables (e.g. {{BASE_URL}}).

CREATE OR REPLACE FUNCTION public.qa_project_run_environment(project uuid, target uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE source_base text; chosen public.qa_project_environments;
BEGIN
  IF NOT public.qa_project_member(project) THEN RAISE EXCEPTION 'Project membership is required.' USING ERRCODE = '42501'; END IF;
  IF target IS NULL THEN RETURN NULL; END IF;
  SELECT p.qa_source_base_url INTO source_base FROM public.projects p WHERE p.id = project;
  SELECT * INTO chosen FROM public.qa_project_environments WHERE id = target AND project_id = project;
  IF NOT FOUND THEN RAISE EXCEPTION 'The selected environment does not belong to this project.' USING ERRCODE = '22023'; END IF;
  RETURN (to_jsonb(chosen) - 'credentials' - 'project_id') || jsonb_build_object('sourceBaseUrl', source_base);
END;
$$;

CREATE OR REPLACE FUNCTION public.qa_case_uses_environment_variables(content jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT
    coalesce(content->'conversation'->>'url', '') ~* '\{\{[[:space:]]*(BASE_URL|TICKET_FORM_[A-Z0-9_]+|ENV_USERNAME|ENV_PASSWORD)[[:space:]]*\}\}'
    OR EXISTS (
      SELECT 1
      FROM unnest(ARRAY['steps', 'testData', 'expected', 'precondition']) AS field
      WHERE coalesce(content->>field, '') ~* '\{\{[[:space:]]*(BASE_URL|TICKET_FORM_[A-Z0-9_]+|ENV_USERNAME|ENV_PASSWORD)[[:space:]]*\}\}'
    );
$$;

CREATE OR REPLACE FUNCTION public.qa_enqueue(project uuid, selected uuid[] DEFAULT NULL, previous uuid DEFAULT NULL, target_environment uuid DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  job uuid;
  chosen jsonb;
  sealed text;
  job_selection jsonb;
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
  IF chosen IS NULL THEN
    SELECT j.selection INTO job_selection FROM public.qa_jobs j WHERE j.run_id = job;
    IF EXISTS (
      SELECT 1
      FROM jsonb_array_elements(coalesce(job_selection, '[]'::jsonb)) AS item
      WHERE coalesce(btrim(item->'content'->>'skipReason'), '') = ''
        AND public.qa_case_uses_environment_variables(item->'content')
    ) THEN
      RAISE EXCEPTION 'Select a project environment before running cases that use environment variables (such as {{BASE_URL}}).' USING ERRCODE = '22023';
    END IF;
  ELSE
    UPDATE public.qa_jobs SET environment = chosen, environment_credentials = sealed WHERE run_id = job;
    UPDATE public.execution_runs SET metadata = metadata || jsonb_build_object(
      'targetEnvironment', chosen->>'name', 'targetEnvironmentId', chosen->>'id', 'targetBaseUrl', chosen->>'base_url'
    ) WHERE id = job;
  END IF;
  RETURN job;
END;
$$;

REVOKE ALL ON FUNCTION public.qa_case_uses_environment_variables(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.qa_case_uses_environment_variables(jsonb) TO authenticated;

NOTIFY pgrst, 'reload schema';
