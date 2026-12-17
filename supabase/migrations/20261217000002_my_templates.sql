CREATE FUNCTION public.qa_list_personal_case_templates() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid := auth.uid();
BEGIN
  IF NOT public.is_active_user() THEN
    RAISE EXCEPTION 'An active account is required.' USING ERRCODE = '42501';
  END IF;

  RETURN jsonb_build_object(
    'canShareProject', false,
    'canShareTeam', false,
    'templates', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', t.id, 'name', t.name, 'scope', t.scope, 'content', t.content, 'canManage', true
      ) ORDER BY lower(t.name), t.id)
      FROM public.qa_case_templates t
      WHERE t.scope = 'personal' AND t.owner_id = actor AND NOT t.retired
    ), '[]'::jsonb)
  );
END;
$$;

-- The API validates template content and supplies the authenticated actor.
CREATE FUNCTION public.qa_write_personal_case_template(
  actor uuid, target uuid, next_name text, next_content jsonb, retire boolean
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = actor AND p.is_active AND NOT p.must_change_password
  ) THEN
    RAISE EXCEPTION 'An active account is required.' USING ERRCODE = '42501';
  END IF;

  PERFORM set_config('qa.template_actor', actor::text, true);

  IF target IS NULL THEN
    IF retire THEN
      RAISE EXCEPTION 'Choose a template to retire.' USING ERRCODE = '22023';
    END IF;
    INSERT INTO public.qa_case_templates (owner_id, scope, name, content)
    VALUES (actor, 'personal', next_name, next_content);
    RETURN;
  END IF;

  IF retire THEN
    UPDATE public.qa_case_templates SET retired = true
    WHERE id = target AND owner_id = actor AND scope = 'personal' AND NOT retired;
  ELSE
    UPDATE public.qa_case_templates SET name = next_name, content = next_content
    WHERE id = target AND owner_id = actor AND scope = 'personal' AND NOT retired;
  END IF;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Personal template not found.' USING ERRCODE = 'P0002';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.qa_list_personal_case_templates() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.qa_list_personal_case_templates() TO authenticated;

REVOKE ALL ON FUNCTION public.qa_write_personal_case_template(uuid, uuid, text, jsonb, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.qa_write_personal_case_template(uuid, uuid, text, jsonb, boolean) TO service_role;
