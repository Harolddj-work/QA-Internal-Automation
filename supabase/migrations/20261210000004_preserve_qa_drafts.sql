CREATE OR REPLACE FUNCTION public.qa_remove_case(project uuid, target uuid, remove_draft boolean DEFAULT false)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT public.qa_project_member(project) THEN RAISE EXCEPTION 'Project membership required.' USING ERRCODE = '42501'; END IF;
  IF remove_draft THEN RAISE EXCEPTION 'Drafts can be retired to keep their case history.' USING ERRCODE = '22023'; END IF;
  UPDATE public.qa_cases SET retired = true WHERE id = target AND project_id = project AND NOT retired;
  IF FOUND THEN
    INSERT INTO public.audit_logs (actor_id, action, target_type, target_id, metadata)
      VALUES (auth.uid(), 'qa.case_retired', 'qa_case', target::text, jsonb_build_object('projectId', project));
  ELSIF NOT EXISTS (SELECT 1 FROM public.qa_cases WHERE id = target AND project_id = project) THEN
    RAISE EXCEPTION 'Test case not found.' USING ERRCODE = '22023';
  END IF;
END;
$$;
