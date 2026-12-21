ALTER TABLE public.execution_runs
  DROP CONSTRAINT execution_runs_status_check,
  ADD CONSTRAINT execution_runs_status_check
    CHECK (status IN ('QUEUED', 'RUNNING', 'COMPLETED', 'FAILED', 'CANCELLED')),
  ADD COLUMN interaction_id uuid;

CREATE UNIQUE INDEX execution_runs_owner_interaction_idx
  ON public.execution_runs (user_id, interaction_id) WHERE interaction_id IS NOT NULL;

CREATE FUNCTION public.qa_cancel_run(target uuid DEFAULT NULL, interaction uuid DEFAULT NULL)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  run_key uuid;
  run_status text;
  managed boolean;
BEGIN
  IF (target IS NULL) = (interaction IS NULL) THEN RETURN 'NOT_FOUND'; END IF;
  SELECT r.id INTO run_key FROM public.execution_runs r
    WHERE r.user_id = auth.uid() AND public.qa_project_member(r.project_id)
      AND (r.id = target OR r.interaction_id = interaction);
  IF NOT FOUND THEN RETURN 'NOT_FOUND'; END IF;

  -- Match the lock order used by workers to serialize cancellation and completion.
  PERFORM 1 FROM public.qa_jobs WHERE run_id = run_key FOR UPDATE;
  managed := FOUND;
  SELECT r.status INTO run_status FROM public.execution_runs r
    WHERE r.id = run_key AND r.user_id = auth.uid() AND public.qa_project_member(r.project_id)
    FOR UPDATE;
  IF NOT FOUND THEN RETURN 'NOT_FOUND'; END IF;
  IF run_status NOT IN ('QUEUED', 'RUNNING') THEN RETURN run_status; END IF;

  IF managed THEN
    UPDATE public.qa_jobs SET lease = NULL, lease_until = NULL, progress = NULL,
      challenge = NULL, environment_credentials = NULL, error = 'Run cancelled.'
      WHERE run_id = run_key;
    DELETE FROM public.qa_job_responses WHERE run_id = run_key;
    INSERT INTO public.qa_operational_logs (run_id, event) VALUES (run_key, 'Run cancelled');
  END IF;
  UPDATE public.execution_runs SET status = 'CANCELLED', completed_at = clock_timestamp()
    WHERE id = run_key;
  RETURN 'CANCELLED';
END;
$$;

REVOKE ALL ON FUNCTION public.qa_cancel_run(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.qa_cancel_run(uuid, uuid) TO authenticated;
