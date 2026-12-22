CREATE FUNCTION public.qa_retire_cases(project uuid, targets uuid[])
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  matched_count integer;
  retired_count integer;
BEGIN
  IF NOT public.qa_project_member(project) THEN
    RAISE EXCEPTION 'Project membership required.' USING ERRCODE = '42501';
  END IF;
  IF coalesce(cardinality(targets), 0) = 0 OR array_position(targets, NULL::uuid) IS NOT NULL THEN
    RAISE EXCEPTION 'Choose valid test cases to retire.' USING ERRCODE = '22023';
  END IF;

  -- Lock in the same order as run creation and validate the entire selection before updating it.
  PERFORM c.id FROM public.qa_cases c
    WHERE c.project_id = project AND c.id = ANY(targets)
    ORDER BY c.id FOR UPDATE;
  GET DIAGNOSTICS matched_count = ROW_COUNT;
  IF matched_count <> (SELECT count(DISTINCT id) FROM unnest(targets) AS selection(id)) THEN
    RAISE EXCEPTION 'Some cases are no longer available in this project. Refresh and try again.' USING ERRCODE = '40001';
  END IF;

  WITH retired AS (
    UPDATE public.qa_cases c
      SET retired = true
      WHERE c.project_id = project AND c.id = ANY(targets) AND NOT c.retired
      RETURNING c.id
  )
  INSERT INTO public.audit_logs (actor_id, action, target_type, target_id, metadata)
    SELECT auth.uid(), 'qa.case_retired', 'qa_case', id::text, jsonb_build_object('projectId', project)
    FROM retired;
  GET DIAGNOSTICS retired_count = ROW_COUNT;
  RETURN retired_count;
END;
$$;

REVOKE ALL ON FUNCTION public.qa_retire_cases(uuid, uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.qa_retire_cases(uuid, uuid[]) TO authenticated;
