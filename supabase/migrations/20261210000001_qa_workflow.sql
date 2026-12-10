-- QA responsibilities are independent of the system administrator role.
ALTER TABLE public.profiles ADD COLUMN qa_role text NOT NULL DEFAULT 'qa'
  CHECK (qa_role IN ('qa', 'qa_senior', 'qa_manager'));

CREATE FUNCTION public.qa_role() RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT qa_role FROM public.profiles WHERE id = auth.uid() AND public.is_active_user();
$$;

CREATE FUNCTION public.qa_project_member(project uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.is_active_user() AND EXISTS (
    SELECT 1 FROM public.projects p WHERE p.id = project AND (p.user_id = auth.uid() OR EXISTS (
      SELECT 1 FROM public.project_members m WHERE m.project_id = p.id AND m.user_id = auth.uid()
    ))
  );
$$;

CREATE OR REPLACE FUNCTION public.can_access_project(target_project uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.qa_project_member(target_project) OR (
    (public.is_admin() OR public.qa_role() = 'qa_manager') AND EXISTS (
      SELECT 1 FROM public.projects WHERE id = target_project
    )
  );
$$;

CREATE FUNCTION public.qa_protect_role() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NEW.qa_role IS DISTINCT FROM OLD.qa_role AND current_user NOT IN ('postgres', 'service_role', 'supabase_admin') THEN
    RAISE EXCEPTION 'QA role changes require administrator access.' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER qa_protect_role BEFORE UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.qa_protect_role();

CREATE TABLE public.qa_cases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES public.projects ON DELETE CASCADE,
  case_key text NOT NULL CHECK (length(case_key) BETWEEN 1 AND 150),
  current_version integer NOT NULL DEFAULT 1,
  retired boolean NOT NULL DEFAULT false,
  UNIQUE (project_id, case_key)
);
CREATE UNIQUE INDEX qa_cases_project_key_ci_idx ON public.qa_cases (project_id, lower(case_key));
CREATE TABLE public.qa_case_versions (
  case_id uuid NOT NULL REFERENCES public.qa_cases ON DELETE CASCADE,
  version integer NOT NULL,
  content jsonb NOT NULL CHECK (jsonb_typeof(content) = 'object'),
  author_id uuid REFERENCES public.profiles ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (case_id, version)
);
ALTER TABLE public.qa_cases ADD FOREIGN KEY (id, current_version) REFERENCES public.qa_case_versions (case_id, version) DEFERRABLE INITIALLY DEFERRED;

CREATE TABLE public.qa_jobs (
  run_id uuid PRIMARY KEY REFERENCES public.execution_runs ON DELETE CASCADE,
  root_run_id uuid NOT NULL REFERENCES public.execution_runs ON DELETE RESTRICT,
  parent_run_id uuid REFERENCES public.execution_runs ON DELETE RESTRICT,
  selection jsonb NOT NULL,
  result jsonb,
  progress jsonb,
  challenge jsonb,
  lease uuid,
  lease_until timestamptz,
  artifact_prefix text,
  error text
);
CREATE INDEX qa_jobs_chain_idx ON public.qa_jobs (root_run_id);
CREATE TABLE public.qa_job_responses (
  run_id uuid REFERENCES public.qa_jobs ON DELETE CASCADE,
  challenge_id uuid NOT NULL,
  encrypted_payload text,
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (run_id, challenge_id)
);
CREATE TABLE public.qa_operational_logs (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  run_id uuid REFERENCES public.execution_runs ON DELETE SET NULL,
  event text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX qa_operational_logs_created_idx ON public.qa_operational_logs (created_at);

CREATE TABLE public.qa_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES public.projects ON DELETE CASCADE,
  root_run_id uuid NOT NULL REFERENCES public.execution_runs ON DELETE RESTRICT,
  submitted_by uuid REFERENCES public.profiles ON DELETE SET NULL,
  reviewer_id uuid REFERENCES public.profiles ON DELETE SET NULL,
  manager_id uuid REFERENCES public.profiles ON DELETE SET NULL,
  manager_name text,
  status text NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted', 'in_review', 'approved', 'returned', 'certified', 'certified_with_exceptions')),
  snapshot jsonb NOT NULL,
  submission_note text NOT NULL DEFAULT '',
  review_note text,
  decision_note text,
  exceptions jsonb NOT NULL DEFAULT '{}'::jsonb,
  submitted_at timestamptz NOT NULL DEFAULT now(),
  reviewed_at timestamptz,
  certified_at timestamptz
);
CREATE UNIQUE INDEX qa_reviews_one_open_idx ON public.qa_reviews (root_run_id) WHERE status IN ('submitted','in_review','approved');
CREATE INDEX qa_reviews_project_idx ON public.qa_reviews (project_id, submitted_at DESC);
CREATE TABLE public.qa_failure_classifications (
  run_id uuid NOT NULL REFERENCES public.execution_runs ON DELETE CASCADE,
  case_id uuid NOT NULL REFERENCES public.qa_cases ON DELETE RESTRICT,
  category text NOT NULL CHECK (category IN ('Product', 'Test', 'Automation', 'Environment', 'Data', 'AI Variance')),
  actor_id uuid REFERENCES public.profiles ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (run_id, case_id)
);

ALTER TABLE public.qa_cases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.qa_case_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.qa_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.qa_job_responses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.qa_operational_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.qa_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.qa_failure_classifications ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.qa_cases, public.qa_case_versions, public.qa_jobs, public.qa_job_responses, public.qa_operational_logs, public.qa_reviews, public.qa_failure_classifications FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.qa_cases, public.qa_case_versions, public.qa_reviews, public.qa_failure_classifications TO authenticated;
GRANT SELECT (run_id, root_run_id, parent_run_id, selection, result, progress, challenge, error) ON public.qa_jobs TO authenticated;
GRANT ALL ON public.qa_cases, public.qa_case_versions, public.qa_jobs, public.qa_job_responses, public.qa_operational_logs, public.qa_reviews, public.qa_failure_classifications TO service_role;
CREATE POLICY qa_cases_read ON public.qa_cases FOR SELECT TO authenticated USING (public.can_access_project(project_id));
CREATE POLICY qa_case_versions_read ON public.qa_case_versions FOR SELECT TO authenticated USING (EXISTS (SELECT 1 FROM public.qa_cases WHERE id = case_id));
CREATE POLICY qa_jobs_read ON public.qa_jobs FOR SELECT TO authenticated USING (EXISTS (SELECT 1 FROM public.execution_runs WHERE id = run_id));
CREATE POLICY qa_reviews_read ON public.qa_reviews FOR SELECT TO authenticated USING (public.can_access_project(project_id));
CREATE POLICY qa_failure_read ON public.qa_failure_classifications FOR SELECT TO authenticated USING (EXISTS (SELECT 1 FROM public.execution_runs WHERE id = run_id));
CREATE VIEW public.qa_case_library WITH (security_invoker = true) AS
  SELECT c.id, c.project_id, c.case_key, c.current_version, c.retired, v.content
  FROM public.qa_cases c JOIN public.qa_case_versions v ON v.case_id = c.id AND v.version = c.current_version;
REVOKE ALL ON public.qa_case_library FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.qa_case_library TO authenticated;
CREATE VIEW public.qa_review_queue WITH (security_invoker = true) AS
  SELECT r.id, r.project_id, r.status, r.submitted_at, p.name AS project_name
  FROM public.qa_reviews r JOIN public.projects p ON p.id = r.project_id
  WHERE (public.qa_role() = 'qa_manager' AND r.status = 'approved')
     OR (public.qa_role() = 'qa_senior' AND public.qa_project_member(r.project_id) AND r.submitted_by IS DISTINCT FROM auth.uid()
       AND (r.status = 'submitted' OR (r.status = 'in_review' AND r.reviewer_id = auth.uid())));
REVOKE ALL ON public.qa_review_queue FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.qa_review_queue TO authenticated;
INSERT INTO storage.buckets (id, name, public) VALUES ('qa-workbench-results', 'qa-workbench-results', false) ON CONFLICT (id) DO NOTHING;

-- Queue runs and their evidence are writable only by the QA RPCs and worker.
CREATE FUNCTION public.qa_managed_run(target uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.qa_jobs WHERE run_id = target);
$$;
REVOKE ALL ON FUNCTION public.qa_managed_run(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.qa_managed_run(uuid) TO authenticated;
CREATE POLICY qa_managed_run_update ON public.execution_runs AS RESTRICTIVE FOR UPDATE TO authenticated
  USING (NOT public.qa_managed_run(id)) WITH CHECK (NOT public.qa_managed_run(id));
CREATE POLICY qa_managed_run_delete ON public.execution_runs AS RESTRICTIVE FOR DELETE TO authenticated
  USING (NOT public.qa_managed_run(id));

CREATE FUNCTION public.qa_save_case(project uuid, case_key text, content jsonb, target uuid DEFAULT NULL, expected_version integer DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE saved public.qa_cases;
BEGIN
  IF NOT public.qa_project_member(project) THEN RAISE EXCEPTION 'Project membership required.' USING ERRCODE = '42501'; END IF;
  IF jsonb_typeof(content) IS DISTINCT FROM 'object' OR length(content::text) > 50000
     OR nullif(btrim(content->>'title'), '') IS NULL OR length(content->>'title') > 240
     OR coalesce(content->>'method','') NOT IN ('exact','contains','keyword','regex','semantic')
     OR jsonb_typeof(content->'assertionMethods') IS DISTINCT FROM 'object'
     OR jsonb_typeof(content->'draft') IS DISTINCT FROM 'boolean'
     OR EXISTS (SELECT 1 FROM unnest(ARRAY['title','precondition','testData','steps','expected']) AS field
       WHERE jsonb_typeof(content->field) IS DISTINCT FROM 'string')
     OR (NOT content @> '{"draft":true}' AND coalesce(btrim(content->>'skipReason'), '') = ''
       AND (btrim(content->>'precondition') = '' OR btrim(content->>'steps') = '' OR btrim(content->>'expected') = '')) THEN
    RAISE EXCEPTION 'Invalid test case.' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM unnest(ARRAY['title','precondition','testData','steps','expected','skipReason','loginGroup']) AS field
    WHERE content->>field ~* '(password|secret|api[_ -]?key|access[_ -]?token|otp[_ -]?code)[[:space:]]*[:=][[:space:]]*[^[:space:]{]'
      OR content->>field ~* 'Bearer[[:space:]]+[a-z0-9.+/-]{8,}') THEN
    RAISE EXCEPTION 'Remove inline credentials and use the configured test environment.' USING ERRCODE = '22023';
  END IF;
  IF target IS NULL THEN
    INSERT INTO public.qa_cases (project_id, case_key) VALUES (project, btrim(case_key)) RETURNING * INTO saved;
  ELSE
    UPDATE public.qa_cases SET current_version = current_version + 1
      WHERE id = target AND project_id = project AND NOT retired AND current_version = expected_version RETURNING * INTO saved;
    IF NOT FOUND THEN RAISE EXCEPTION 'The case changed or was retired. Reload and try again.' USING ERRCODE = '40001'; END IF;
  END IF;
  INSERT INTO public.qa_case_versions (case_id, version, content, author_id) VALUES (saved.id, saved.current_version, content, auth.uid());
  INSERT INTO public.audit_logs (actor_id, action, target_type, target_id, metadata) VALUES (
    auth.uid(), CASE WHEN target IS NULL THEN 'qa.case_created' ELSE 'qa.case_edited' END, 'qa_case', saved.id::text,
    jsonb_build_object('projectId', project, 'version', saved.current_version));
  RETURN saved.id;
END;
$$;

CREATE FUNCTION public.qa_remove_case(project uuid, target uuid, remove_draft boolean DEFAULT false)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE item public.qa_cases;
BEGIN
  IF NOT public.qa_project_member(project) THEN RAISE EXCEPTION 'Project membership required.' USING ERRCODE = '42501'; END IF;
  SELECT * INTO item FROM public.qa_cases WHERE id = target AND project_id = project FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Test case not found.' USING ERRCODE = '22023'; END IF;
  IF remove_draft THEN
    IF EXISTS (SELECT 1 FROM public.qa_jobs j WHERE j.selection @> jsonb_build_array(jsonb_build_object('caseId', target)))
       OR NOT EXISTS (SELECT 1 FROM public.qa_case_versions v WHERE v.case_id = target AND v.version = item.current_version AND v.content @> '{"draft":true}') THEN
      RAISE EXCEPTION 'Only unused drafts can be deleted.' USING ERRCODE = '22023';
    END IF;
    DELETE FROM public.qa_cases WHERE id = target;
  ELSE
    UPDATE public.qa_cases SET retired = true WHERE id = target;
  END IF;
  INSERT INTO public.audit_logs (actor_id, action, target_type, target_id, metadata) VALUES (auth.uid(),
    CASE WHEN remove_draft THEN 'qa.draft_deleted' ELSE 'qa.case_retired' END, 'qa_case', target::text, jsonb_build_object('projectId', project));
END;
$$;

CREATE FUNCTION public.qa_import_cases(project uuid, imported jsonb) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE entry jsonb; existing public.qa_cases; previous_content jsonb;
BEGIN
  IF NOT public.qa_project_member(project) THEN RAISE EXCEPTION 'Project membership required.' USING ERRCODE = '42501'; END IF;
  IF jsonb_typeof(imported) IS DISTINCT FROM 'array' OR jsonb_array_length(imported) NOT BETWEEN 1 AND 500 THEN
    RAISE EXCEPTION 'Import between 1 and 500 cases at a time.' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(imported) AS x(entry) GROUP BY lower(btrim(x.entry->>'key')) HAVING count(*) > 1) THEN
    RAISE EXCEPTION 'The import contains duplicate case IDs.' USING ERRCODE = '22023';
  END IF;
  FOR entry IN SELECT x FROM jsonb_array_elements(imported) x ORDER BY lower(x->>'key') LOOP
    SELECT * INTO existing FROM public.qa_cases WHERE project_id = project AND lower(case_key) = lower(btrim(entry->>'key')) FOR UPDATE;
    IF FOUND THEN
      SELECT content INTO previous_content FROM public.qa_case_versions WHERE case_id = existing.id AND version = existing.current_version;
      PERFORM public.qa_save_case(project, existing.case_key, (entry->'content') || jsonb_strip_nulls(jsonb_build_object(
        'method', previous_content->'method', 'assertionMethods', previous_content->'assertionMethods',
        'loginGroup', previous_content->'loginGroup', 'skipReason', previous_content->'skipReason'
      )), existing.id, existing.current_version);
    ELSE
      PERFORM public.qa_save_case(project, entry->>'key', entry->'content');
    END IF;
  END LOOP;
  RETURN jsonb_array_length(imported);
END;
$$;

CREATE FUNCTION public.qa_assign_role(target uuid, next_role text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE previous text;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Administrator access required.' USING ERRCODE = '42501'; END IF;
  IF next_role NOT IN ('qa','qa_senior','qa_manager') THEN RAISE EXCEPTION 'Invalid QA role.' USING ERRCODE = '22023'; END IF;
  SELECT qa_role INTO previous FROM public.profiles WHERE id = target FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Employee not found.' USING ERRCODE = '22023'; END IF;
  IF previous = next_role THEN RETURN; END IF;
  UPDATE public.profiles SET qa_role = next_role WHERE id = target;
  INSERT INTO public.audit_logs (actor_id, action, target_type, target_id, metadata) VALUES (
    auth.uid(), 'qa.role_changed', 'profile', target::text, jsonb_build_object('previousRole', previous, 'newRole', next_role));
END;
$$;

CREATE FUNCTION public.qa_enqueue(project uuid, selected uuid[] DEFAULT NULL, previous uuid DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE job uuid := gen_random_uuid(); root uuid := job; snapshots jsonb;
BEGIN
  IF NOT public.qa_project_member(project) THEN RAISE EXCEPTION 'Project membership required.' USING ERRCODE = '42501'; END IF;
  IF previous IS NULL THEN
    PERFORM id FROM public.qa_cases WHERE project_id = project AND NOT retired AND (selected IS NULL OR id = ANY(selected)) ORDER BY id FOR SHARE;
    SELECT jsonb_agg(jsonb_build_object('caseId', c.id, 'key', c.case_key, 'version', v.version, 'content', v.content) ORDER BY c.case_key, c.id)
      INTO snapshots FROM public.qa_cases c JOIN public.qa_case_versions v ON v.case_id = c.id AND v.version = c.current_version
      WHERE c.project_id = project AND NOT c.retired AND (selected IS NULL OR c.id = ANY(selected)) AND NOT v.content @> '{"draft":true}';
    IF selected IS NOT NULL AND coalesce(jsonb_array_length(snapshots),0) <> cardinality(selected) THEN
      RAISE EXCEPTION 'Some selected cases have been retired, changed to drafts, or do not belong to this project.' USING ERRCODE = '22023';
    END IF;
  ELSE
    SELECT j.root_run_id, (SELECT jsonb_agg(item ORDER BY ordinal) FROM jsonb_array_elements(j.selection) WITH ORDINALITY AS s(item, ordinal)
      WHERE EXISTS (SELECT 1 FROM jsonb_array_elements(j.result->'cases') AS r(row)
        WHERE row->>'caseId' = item->>'caseId' AND row->>'status' = 'FAIL'))
      INTO root, snapshots FROM public.qa_jobs j JOIN public.execution_runs r ON r.id = j.run_id
      WHERE j.run_id = previous AND r.project_id = project AND r.status = 'COMPLETED';
  END IF;
  IF snapshots IS NULL OR jsonb_array_length(snapshots) NOT BETWEEN 1 AND 500 THEN
    RAISE EXCEPTION 'Choose between 1 and 500 ready cases, or select a completed run with failed assertions.' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.execution_runs (id, user_id, project_id, status, total_cases, metadata)
    VALUES (job, auth.uid(), project, 'QUEUED', jsonb_array_length(snapshots), jsonb_build_object('sourceFileName', CASE WHEN previous IS NULL THEN 'Project test cases' ELSE 'Failed-case rerun' END));
  INSERT INTO public.qa_jobs (run_id, root_run_id, parent_run_id, selection) VALUES (job, root, previous, snapshots);
  INSERT INTO public.audit_logs (actor_id, action, target_type, target_id, metadata) VALUES (auth.uid(),
    CASE WHEN previous IS NULL THEN 'qa.run_queued' ELSE 'qa.rerun_queued' END, 'execution_run', job::text,
    jsonb_build_object('projectId', project, 'parentRunId', previous, 'caseCount', jsonb_array_length(snapshots)));
  RETURN job;
END;
$$;

CREATE FUNCTION public.qa_claim_job() RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE job record; token uuid := gen_random_uuid();
BEGIN
  -- Interrupted browser jobs can have performed external actions. Fail them explicitly instead of replaying them.
  WITH expired AS (UPDATE public.qa_jobs SET lease = NULL, lease_until = NULL, challenge = NULL, error = 'The worker stopped before this run completed.'
    WHERE lease_until < clock_timestamp() RETURNING run_id)
  UPDATE public.execution_runs SET status = 'FAILED', completed_at = clock_timestamp() WHERE id IN (SELECT run_id FROM expired) AND status = 'RUNNING';
  DELETE FROM public.qa_job_responses WHERE expires_at < clock_timestamp();
  DELETE FROM public.qa_operational_logs WHERE created_at < clock_timestamp() - interval '90 days';
  SELECT j.run_id, r.project_id, r.user_id, j.selection INTO job FROM public.qa_jobs j JOIN public.execution_runs r ON r.id = j.run_id
    WHERE r.status = 'QUEUED' ORDER BY r.created_at, r.id LIMIT 1 FOR UPDATE OF j SKIP LOCKED;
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
  RETURN jsonb_build_object('runId', job.run_id, 'projectId', job.project_id, 'selection', job.selection, 'lease', token);
END;
$$;

CREATE FUNCTION public.qa_finish_job(job uuid, token uuid, outcome jsonb, artifact text, problem text DEFAULT NULL)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  UPDATE public.qa_jobs SET lease = NULL, lease_until = NULL, progress = NULL, challenge = NULL, result = outcome, artifact_prefix = artifact, error = problem
    WHERE run_id = job AND lease = token AND lease_until > clock_timestamp();
  IF NOT FOUND THEN RETURN false; END IF;
  DELETE FROM public.qa_job_responses WHERE run_id = job;
  UPDATE public.execution_runs SET status = CASE WHEN problem IS NULL THEN 'COMPLETED' ELSE 'FAILED' END, completed_at = clock_timestamp(),
    passed_cases = coalesce((outcome->'counts'->>'PASS')::integer, 0), failed_cases = coalesce((outcome->'counts'->>'FAIL')::integer, 0),
    flaky_cases = coalesce((outcome->'counts'->>'FLAKY')::integer, 0), cannot_run_cases = coalesce((outcome->'counts'->>'ERROR')::integer, 0)
      + coalesce((outcome->'counts'->>'BLOCKED')::integer, 0) + coalesce((outcome->'counts'->>'SKIPPED')::integer, 0),
    metadata = metadata || CASE WHEN artifact IS NULL THEN '{}'::jsonb ELSE '{"outputFileName":"qa-results.xlsx"}'::jsonb END WHERE id = job;
  INSERT INTO public.qa_operational_logs (run_id, event) VALUES (job, CASE WHEN problem IS NULL THEN 'Run completed' ELSE 'Run failed' END);
  RETURN true;
END;
$$;

CREATE FUNCTION public.qa_sync_job(job uuid, token uuid, next_progress jsonb, next_challenge jsonb)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  UPDATE public.qa_jobs SET lease_until = clock_timestamp() + interval '2 minutes', progress = next_progress, challenge = next_challenge
    WHERE run_id = job AND lease = token AND lease_until > clock_timestamp();
  RETURN FOUND;
END;
$$;

CREATE FUNCTION public.qa_store_response(job uuid, actor uuid, challenge_id uuid, encrypted text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE expiry timestamptz;
BEGIN
  SELECT (j.challenge->>'expiresAt')::timestamptz INTO expiry
    FROM public.qa_jobs j JOIN public.execution_runs r ON r.id = j.run_id JOIN public.projects pr ON pr.id = r.project_id JOIN public.profiles p ON p.id = actor
    WHERE j.run_id = job AND r.user_id = actor AND p.is_active AND NOT p.must_change_password
      AND (pr.user_id = actor OR EXISTS (SELECT 1 FROM public.project_members m WHERE m.project_id = pr.id AND m.user_id = actor))
      AND r.status = 'RUNNING' AND j.lease_until > clock_timestamp() AND j.challenge->>'challengeId' = challenge_id::text
    FOR UPDATE OF j;
  IF NOT FOUND OR expiry <= clock_timestamp() THEN RETURN false; END IF;
  INSERT INTO public.qa_job_responses (run_id, challenge_id, encrypted_payload, expires_at)
    VALUES (job, challenge_id, encrypted, expiry) ON CONFLICT DO NOTHING;
  RETURN FOUND;
END;
$$;

CREATE FUNCTION public.qa_take_response(job uuid, token uuid, challenge_key uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE payload text;
BEGIN
  SELECT response.encrypted_payload INTO payload FROM public.qa_job_responses response
    JOIN public.qa_jobs j ON j.run_id = response.run_id
    WHERE j.run_id = job AND j.lease = token AND j.lease_until > clock_timestamp()
      AND response.challenge_id = challenge_key AND response.expires_at > clock_timestamp() FOR UPDATE OF response;
  IF payload IS NULL THEN RETURN NULL; END IF;
  UPDATE public.qa_job_responses SET encrypted_payload = NULL WHERE run_id = job AND challenge_id = challenge_key;
  RETURN payload;
END;
$$;

CREATE FUNCTION public.qa_run_rollup(root uuid) RETURNS jsonb LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT coalesce(jsonb_agg(latest.item ORDER BY latest.item->>'key'), '[]'::jsonb) FROM (
    SELECT DISTINCT ON (item->>'caseId') jsonb_build_object('caseId', item->>'caseId', 'key', item->>'key',
      'title', item->>'title', 'version', item->'version', 'status', item->>'status', 'runId', r.id) AS item
    FROM public.qa_jobs j JOIN public.execution_runs r ON r.id = j.run_id CROSS JOIN LATERAL jsonb_array_elements(j.result->'cases') AS x(item)
    WHERE j.root_run_id = root AND r.status = 'COMPLETED'
    ORDER BY item->>'caseId', r.created_at DESC, r.id DESC
  ) latest;
$$;

CREATE FUNCTION public.qa_submit_review(root uuid, note text DEFAULT '') RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE project uuid; summary jsonb; review_id uuid;
BEGIN
  SELECT r.project_id INTO project FROM public.execution_runs r JOIN public.qa_jobs j ON j.run_id = r.id
    WHERE r.id = root AND j.root_run_id = root AND r.user_id = auth.uid() AND r.status = 'COMPLETED' FOR UPDATE OF r;
  IF NOT FOUND OR NOT public.qa_project_member(project) THEN RAISE EXCEPTION 'Only the run submitter can request review.' USING ERRCODE = '42501'; END IF;
  IF EXISTS (SELECT 1 FROM public.qa_jobs j JOIN public.execution_runs r ON r.id = j.run_id WHERE j.root_run_id = root AND r.status IN ('QUEUED','RUNNING')) THEN
    RAISE EXCEPTION 'Wait for the active reruns to finish.' USING ERRCODE = '22023';
  END IF;
  summary := public.qa_run_rollup(root);
  IF jsonb_array_length(summary) = 0 OR EXISTS (SELECT 1 FROM jsonb_array_elements(summary) x WHERE x->>'status' NOT IN ('PASS','FLAKY','SKIPPED')) THEN
    RAISE EXCEPTION 'Resolve failures, execution errors and blocked cases before submitting.' USING ERRCODE = '22023';
  END IF;
  IF length(coalesce(note, '')) > 2000 OR (exists (SELECT 1 FROM jsonb_array_elements(summary) x WHERE x->>'status' IN ('FLAKY','SKIPPED')) AND nullif(btrim(note), '') IS NULL) THEN
    RAISE EXCEPTION 'Explain any flaky or skipped cases in the submission.' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.qa_reviews (project_id, root_run_id, submitted_by, snapshot, submission_note)
    VALUES (project, root, auth.uid(), summary, coalesce(btrim(note), '')) RETURNING id INTO review_id;
  INSERT INTO public.audit_logs (actor_id, action, target_type, target_id, metadata)
    VALUES (auth.uid(), 'qa.review_submitted', 'qa_review', review_id::text, jsonb_build_object('projectId', project, 'rootRunId', root));
  RETURN review_id;
END;
$$;

CREATE FUNCTION public.qa_review_action(review_id uuid, decision text, note text DEFAULT '', waivers jsonb DEFAULT '{}'::jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE item public.qa_reviews; next_status text; needed integer;
BEGIN
  SELECT * INTO item FROM public.qa_reviews WHERE id = review_id FOR UPDATE;
  IF NOT FOUND OR NOT public.can_access_project(item.project_id) THEN RAISE EXCEPTION 'Review not available.' USING ERRCODE = '42501'; END IF;
  IF length(coalesce(note, '')) > 2000 THEN RAISE EXCEPTION 'Notes are limited to 2000 characters.' USING ERRCODE = '22023'; END IF;
  IF decision IN ('claim','approve','senior_return') THEN
    IF public.qa_role() IS DISTINCT FROM 'qa_senior' OR NOT public.qa_project_member(item.project_id) OR item.submitted_by = auth.uid()
      OR (decision = 'claim' AND item.status <> 'submitted')
      OR (decision <> 'claim' AND (item.status <> 'in_review' OR item.reviewer_id IS DISTINCT FROM auth.uid())) THEN
      RAISE EXCEPTION 'This review action is not available to you.' USING ERRCODE = '42501';
    END IF;
    IF decision = 'senior_return' AND nullif(btrim(note), '') IS NULL THEN RAISE EXCEPTION 'Enter a return reason.' USING ERRCODE = '22023'; END IF;
    IF decision = 'approve' AND nullif(btrim(note), '') IS NULL AND EXISTS (
      SELECT 1 FROM jsonb_array_elements(item.snapshot) x WHERE x->>'status' IN ('FLAKY','SKIPPED')
    ) THEN RAISE EXCEPTION 'Explain the recommended exceptions.' USING ERRCODE = '22023'; END IF;
    next_status := CASE decision WHEN 'claim' THEN 'in_review' WHEN 'approve' THEN 'approved' ELSE 'returned' END;
    UPDATE public.qa_reviews SET status = next_status, reviewer_id = auth.uid(), review_note = nullif(btrim(note), ''),
      reviewed_at = CASE WHEN decision <> 'claim' THEN clock_timestamp() END WHERE id = review_id;
  ELSIF decision IN ('release','manager_return') THEN
    IF public.qa_role() IS DISTINCT FROM 'qa_manager' OR item.status <> 'approved' THEN RAISE EXCEPTION 'Only a QA Manager can decide an approved review.' USING ERRCODE = '42501'; END IF;
    IF decision = 'manager_return' AND nullif(btrim(note), '') IS NULL THEN RAISE EXCEPTION 'Enter a return reason.' USING ERRCODE = '22023'; END IF;
    SELECT count(*) INTO needed FROM jsonb_array_elements(item.snapshot) x WHERE x->>'status' IN ('FLAKY','SKIPPED');
    IF decision = 'release' AND (jsonb_typeof(waivers) IS DISTINCT FROM 'object' OR
      (SELECT count(*) FROM jsonb_object_keys(waivers)) <> needed OR EXISTS (
        SELECT 1 FROM jsonb_array_elements(item.snapshot) x WHERE x->>'status' IN ('FLAKY','SKIPPED')
          AND (jsonb_typeof(waivers -> (x->>'caseId')) IS DISTINCT FROM 'string' OR coalesce(length(btrim(waivers->>(x->>'caseId'))), 0) NOT BETWEEN 1 AND 1000)
      )) THEN RAISE EXCEPTION 'Provide a reason for every flaky or skipped case.' USING ERRCODE = '22023'; END IF;
    next_status := CASE WHEN decision = 'manager_return' THEN 'returned' WHEN needed > 0 THEN 'certified_with_exceptions' ELSE 'certified' END;
    UPDATE public.qa_reviews SET status = next_status, manager_id = auth.uid(), decision_note = nullif(btrim(note), ''),
      manager_name = (SELECT coalesce(nullif(display_name, ''), email) FROM public.profiles WHERE id = auth.uid()),
      exceptions = CASE WHEN decision = 'release' THEN waivers ELSE '{}'::jsonb END,
      certified_at = CASE WHEN decision = 'release' THEN clock_timestamp() END WHERE id = review_id;
  ELSE RAISE EXCEPTION 'Invalid review action.' USING ERRCODE = '22023'; END IF;
  INSERT INTO public.audit_logs (actor_id, action, target_type, target_id, metadata) VALUES (auth.uid(), 'qa.review_' || decision,
    'qa_review', review_id::text, jsonb_build_object('projectId', item.project_id, 'status', next_status));
END;
$$;

CREATE FUNCTION public.qa_classify_failure(job uuid, target uuid, classification text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE project uuid;
BEGIN
  SELECT r.project_id INTO project FROM public.execution_runs r JOIN public.qa_jobs j ON j.run_id = r.id WHERE r.id = job
    AND EXISTS (SELECT 1 FROM jsonb_array_elements(j.result->'cases') x WHERE x->>'caseId' = target::text AND x->>'status' NOT IN ('PASS','SKIPPED'));
  IF NOT FOUND OR NOT (public.qa_project_member(project) OR public.qa_role() = 'qa_manager') THEN RAISE EXCEPTION 'Failure not available.' USING ERRCODE = '42501'; END IF;
  INSERT INTO public.qa_failure_classifications (run_id, case_id, category, actor_id) VALUES (job, target, classification, auth.uid())
    ON CONFLICT (run_id, case_id) DO UPDATE SET category = excluded.category, actor_id = excluded.actor_id, updated_at = clock_timestamp();
  INSERT INTO public.audit_logs (actor_id, action, target_type, target_id, metadata) VALUES (auth.uid(), 'qa.failure_classified', 'execution_run', job::text,
    jsonb_build_object('projectId', project, 'caseId', target, 'category', classification));
END;
$$;

CREATE FUNCTION public.qa_audit_membership() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO public.audit_logs (actor_id, action, target_type, target_id, metadata)
      VALUES (auth.uid(), 'qa.member_added', 'project', NEW.project_id::text, jsonb_build_object('userId', NEW.user_id));
  ELSE
    INSERT INTO public.audit_logs (actor_id, action, target_type, target_id, metadata)
      VALUES (auth.uid(), 'qa.member_removed', 'project', OLD.project_id::text, jsonb_build_object('userId', OLD.user_id));
  END IF;
  RETURN NULL;
END;
$$;
CREATE TRIGGER qa_audit_membership AFTER INSERT OR DELETE ON public.project_members FOR EACH ROW EXECUTE FUNCTION public.qa_audit_membership();

REVOKE ALL ON FUNCTION public.qa_role(), public.qa_project_member(uuid), public.qa_save_case(uuid,text,jsonb,uuid,integer), public.qa_remove_case(uuid,uuid,boolean), public.qa_enqueue(uuid,uuid[],uuid), public.qa_submit_review(uuid,text), public.qa_review_action(uuid,text,text,jsonb), public.qa_classify_failure(uuid,uuid,text), public.qa_claim_job(), public.qa_finish_job(uuid,uuid,jsonb,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.qa_role(), public.qa_project_member(uuid), public.qa_save_case(uuid,text,jsonb,uuid,integer), public.qa_remove_case(uuid,uuid,boolean), public.qa_enqueue(uuid,uuid[],uuid), public.qa_submit_review(uuid,text), public.qa_review_action(uuid,text,text,jsonb), public.qa_classify_failure(uuid,uuid,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.qa_claim_job(), public.qa_finish_job(uuid,uuid,jsonb,text,text) TO service_role;
REVOKE ALL ON FUNCTION public.qa_sync_job(uuid,uuid,jsonb,jsonb), public.qa_store_response(uuid,uuid,uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.qa_sync_job(uuid,uuid,jsonb,jsonb), public.qa_store_response(uuid,uuid,uuid,text) TO service_role;
REVOKE ALL ON FUNCTION public.qa_take_response(uuid,uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.qa_take_response(uuid,uuid,uuid) TO service_role;
REVOKE ALL ON FUNCTION public.qa_import_cases(uuid,jsonb), public.qa_assign_role(uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.qa_import_cases(uuid,jsonb), public.qa_assign_role(uuid,text) TO authenticated;
REVOKE ALL ON FUNCTION public.qa_run_rollup(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.qa_run_rollup(uuid) TO authenticated;

-- Hosted instances with pg_cron also prune when the queue worker is stopped.
DO $$ BEGIN
  IF to_regprocedure('cron.schedule(text,text,text)') IS NOT NULL THEN
    EXECUTE $schedule$SELECT cron.schedule('qa-operational-log-retention', '17 2 * * *',
      $cmd$DELETE FROM public.qa_operational_logs WHERE created_at < now() - interval '90 days';
      DELETE FROM public.qa_job_responses WHERE expires_at < now();$cmd$)$schedule$;
  END IF;
END $$;
