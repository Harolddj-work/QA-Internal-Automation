CREATE OR REPLACE FUNCTION public.qa_restore_case(project uuid, target uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT public.qa_project_member(project) THEN
    RAISE EXCEPTION 'Project membership required.' USING ERRCODE = '42501';
  END IF;
  UPDATE public.qa_cases SET retired = false WHERE id = target AND project_id = project AND retired;
  IF NOT FOUND THEN
    IF NOT EXISTS (SELECT 1 FROM public.qa_cases WHERE id = target AND project_id = project) THEN
      RAISE EXCEPTION 'Test case not found.' USING ERRCODE = '22023';
    END IF;
    RETURN;
  END IF;
  INSERT INTO public.audit_logs (actor_id, action, target_type, target_id, metadata)
    VALUES (auth.uid(), 'qa.case_restored', 'qa_case', target::text, jsonb_build_object('projectId', project));
END;
$$;

REVOKE ALL ON FUNCTION public.qa_restore_case(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.qa_restore_case(uuid, uuid) TO authenticated;
