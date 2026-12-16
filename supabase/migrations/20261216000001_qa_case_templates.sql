CREATE TABLE public.qa_case_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  project_id uuid REFERENCES public.projects(id) ON DELETE CASCADE,
  scope text NOT NULL CHECK (scope IN ('personal', 'project', 'team')),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 100),
  content jsonb NOT NULL CHECK (jsonb_typeof(content) = 'object'),
  retired boolean NOT NULL DEFAULT false,
  CHECK ((scope = 'project') = (project_id IS NOT NULL))
);

ALTER TABLE public.qa_case_templates ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.qa_case_templates FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.qa_list_case_templates(project uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid := auth.uid();
  admin boolean := public.is_admin();
  project_owner boolean;
BEGIN
  IF NOT public.qa_project_member(project) THEN
    RAISE EXCEPTION 'Project membership required.' USING ERRCODE = '42501';
  END IF;
  SELECT p.user_id = actor INTO project_owner FROM public.projects p WHERE p.id = project;

  RETURN jsonb_build_object(
    'canShareProject', admin OR project_owner,
    'canShareTeam', admin,
    'templates', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', t.id, 'name', t.name, 'scope', t.scope, 'content', t.content,
        'canManage', CASE t.scope WHEN 'personal' THEN t.owner_id = actor
          WHEN 'project' THEN admin OR project_owner ELSE admin END
      ) ORDER BY lower(t.name), t.id)
      FROM public.qa_case_templates t
      WHERE NOT t.retired AND (
        (t.scope = 'personal' AND t.owner_id = actor)
        OR (t.scope = 'project' AND t.project_id = project)
        OR t.scope = 'team'
      )
    ), '[]'::jsonb)
  );
END;
$$;

-- The case template API validates content before using this service-only function.
CREATE FUNCTION public.qa_write_case_template(
  actor uuid, project uuid, target uuid, next_scope text, next_name text, next_content jsonb, retire boolean
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  admin boolean;
  project_owner boolean;
  existing public.qa_case_templates;
BEGIN
  SELECT p.role = 'admin', pr.user_id = actor INTO admin, project_owner
  FROM public.profiles p JOIN public.projects pr ON pr.id = project
  WHERE p.id = actor AND p.is_active AND NOT p.must_change_password
    AND (pr.user_id = actor OR EXISTS (
      SELECT 1 FROM public.project_members m WHERE m.project_id = project AND m.user_id = actor
    ));
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Project membership required.' USING ERRCODE = '42501';
  END IF;

  IF target IS NOT NULL THEN
    SELECT * INTO existing FROM public.qa_case_templates t
    WHERE t.id = target AND NOT t.retired AND (
      (t.scope = 'personal' AND t.owner_id = actor)
      OR (t.scope = 'project' AND t.project_id = project AND (admin OR project_owner))
      OR (t.scope = 'team' AND admin)
    ) FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'This template is unavailable or you cannot manage it.' USING ERRCODE = '42501';
    END IF;
  END IF;

  IF retire THEN
    IF target IS NULL THEN
      RAISE EXCEPTION 'Choose a template to retire.' USING ERRCODE = '22023';
    END IF;
    UPDATE public.qa_case_templates SET retired = true WHERE id = target;
    RETURN;
  END IF;

  IF next_scope IS NULL OR next_scope NOT IN ('personal', 'project', 'team') THEN
    RAISE EXCEPTION 'Choose who can use this template.' USING ERRCODE = '22023';
  END IF;
  IF (next_scope = 'project' AND NOT (admin OR project_owner)) OR (next_scope = 'team' AND NOT admin) THEN
    RAISE EXCEPTION 'You cannot share a template with this audience.' USING ERRCODE = '42501';
  END IF;

  IF target IS NULL THEN
    INSERT INTO public.qa_case_templates (owner_id, project_id, scope, name, content)
    VALUES (actor, CASE WHEN next_scope = 'project' THEN project END, next_scope, next_name, next_content);
  ELSE
    UPDATE public.qa_case_templates
    SET scope = next_scope, name = next_name, content = next_content,
        project_id = CASE WHEN next_scope = 'project' THEN project END,
        owner_id = CASE WHEN next_scope = 'personal' THEN actor ELSE owner_id END
    WHERE id = target;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.qa_list_case_templates(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.qa_list_case_templates(uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.qa_write_case_template(uuid, uuid, uuid, text, text, jsonb, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.qa_write_case_template(uuid, uuid, uuid, text, text, jsonb, boolean) TO service_role;
