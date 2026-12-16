ALTER TABLE public.qa_case_versions ADD COLUMN template_source jsonb;

CREATE FUNCTION public.qa_log_case_template_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid := nullif(current_setting('qa.template_actor', true), '')::uuid;
  event text := 'qa.template_created';
  previous_scope text;
  project uuid := NEW.project_id;
  template_name text := CASE WHEN NEW.scope <> 'personal' THEN NEW.name END;
  fields text[];
BEGIN
  IF actor IS NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW IS NOT DISTINCT FROM OLD THEN RETURN NEW; END IF;
    event := CASE WHEN NEW.retired AND NOT OLD.retired THEN 'qa.template_retired' ELSE 'qa.template_edited' END;
    previous_scope := OLD.scope;
    project := coalesce(project, OLD.project_id);
    IF template_name IS NULL AND OLD.scope = 'project' THEN template_name := OLD.name; END IF;
    fields := ARRAY(
      SELECT field FROM unnest(ARRAY['title','precondition','testData','steps','expected','method']) AS keys(field)
      WHERE NEW.content->field IS DISTINCT FROM OLD.content->field
    );
    IF NEW.scope IS DISTINCT FROM OLD.scope THEN fields := array_append(fields, 'visibility'); END IF;
    IF NEW.name IS DISTINCT FROM OLD.name THEN fields := array_append(fields, 'name'); END IF;
  END IF;
  INSERT INTO public.audit_logs (actor_id, action, target_type, target_id, metadata)
  VALUES (actor, event, 'qa_case_template', NEW.id::text, jsonb_strip_nulls(jsonb_build_object(
    'projectId', project, 'scope', NEW.scope, 'previousScope', previous_scope, 'templateName', template_name,
    'changedFields', CASE WHEN cardinality(fields) > 0 THEN fields END
  )));
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.qa_log_case_template_change() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER qa_case_template_audit AFTER INSERT OR UPDATE ON public.qa_case_templates
FOR EACH ROW EXECUTE FUNCTION public.qa_log_case_template_change();

CREATE FUNCTION public.qa_save_case_from_template(project uuid, case_key text, content jsonb, source_template uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid := auth.uid();
  source public.qa_case_templates;
  saved uuid;
  provenance jsonb;
BEGIN
  IF NOT public.qa_project_member(project) THEN
    RAISE EXCEPTION 'Project membership required.' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO source FROM public.qa_case_templates t
  WHERE t.id = source_template AND NOT t.retired AND (
    t.scope = 'team' OR (t.scope = 'project' AND t.project_id = project)
    OR (t.scope = 'personal' AND t.owner_id = actor)
  ) FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This template is no longer available. Choose another template before saving.' USING ERRCODE = '22023';
  END IF;
  saved := public.qa_save_case(project, case_key, content);
  provenance := jsonb_strip_nulls(jsonb_build_object(
    'scope', source.scope, 'templateName', CASE WHEN source.scope <> 'personal' THEN source.name END
  ));
  UPDATE public.qa_case_versions SET template_source = provenance WHERE case_id = saved AND version = 1;
  INSERT INTO public.audit_logs (actor_id, action, target_type, target_id, metadata)
  VALUES (actor, 'qa.case_created_from_template', 'qa_case', saved::text, provenance || jsonb_build_object(
    'projectId', project, 'templateId', source.id, 'caseKey', btrim(case_key), 'version', 1
  ));
  RETURN saved;
END;
$$;

REVOKE ALL ON FUNCTION public.qa_save_case_from_template(uuid, text, jsonb, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.qa_save_case_from_template(uuid, text, jsonb, uuid) TO authenticated;

CREATE INDEX audit_logs_template_activity_project_idx ON public.audit_logs ((metadata->>'projectId'), created_at DESC, id DESC)
WHERE action IN ('qa.template_created', 'qa.template_edited', 'qa.template_retired', 'qa.case_created_from_template');

CREATE FUNCTION public.qa_template_activity(
  project uuid, term text, event_filter text, from_time timestamptz, until_time timestamptz,
  page_number integer, page_size integer, snapshot_at timestamptz, check_new boolean
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  cutoff timestamptz := coalesce(snapshot_at, statement_timestamp());
  row_limit integer := greatest(1, least(50, page_size));
BEGIN
  IF (project IS NULL AND NOT public.is_admin())
     OR (project IS NOT NULL AND NOT public.qa_project_member(project)) THEN
    RAISE EXCEPTION 'Template activity access required.' USING ERRCODE = '42501';
  END IF;
  RETURN (
    WITH matching AS (
      SELECT a.id, a.created_at, a.action, coalesce(p.display_name, p.email, 'System') AS actor,
        a.target_id, a.metadata
      FROM public.audit_logs a LEFT JOIN public.profiles p ON p.id = a.actor_id
      WHERE a.action IN ('qa.template_created', 'qa.template_edited', 'qa.template_retired', 'qa.case_created_from_template')
        AND (project IS NULL OR a.metadata->>'projectId' = project::text)
        AND (event_filter IS NULL OR a.action = event_filter)
        AND (from_time IS NULL OR a.created_at >= from_time)
        AND (until_time IS NULL OR a.created_at < until_time)
        AND (term IS NULL OR strpos(lower(concat_ws(' ', p.display_name, p.email, a.metadata->>'caseKey',
          a.metadata->>'templateName', CASE WHEN a.metadata->>'scope' = 'personal' THEN 'personal template' END)), lower(term)) > 0)
    ), page_rows AS (
      SELECT id, created_at, action, actor,
        CASE WHEN action = 'qa.case_created_from_template' THEN target_id END AS "caseId",
        metadata->>'caseKey' AS "caseKey", metadata->>'projectId' AS "projectId",
        metadata->>'templateName' AS "templateName", metadata->>'scope' AS scope,
        metadata->>'previousScope' AS "previousScope", (metadata->>'version')::int AS version,
        metadata->'changedFields' AS "changedFields"
      FROM matching WHERE created_at <= cutoff AND NOT check_new
      ORDER BY created_at DESC, id DESC
      LIMIT row_limit OFFSET (greatest(1, least(page_number, 1000000)) - 1) * row_limit
    )
    SELECT CASE WHEN check_new THEN jsonb_build_object(
      'hasNew', EXISTS (SELECT 1 FROM matching WHERE created_at > cutoff)
    ) ELSE jsonb_build_object(
      'snapshot', cutoff, 'total', (SELECT count(*) FROM matching WHERE created_at <= cutoff),
      'logs', coalesce((SELECT jsonb_agg(to_jsonb(row) ORDER BY row.created_at DESC, row.id DESC) FROM page_rows row), '[]'::jsonb)
    ) END
  );
END;
$$;

REVOKE ALL ON FUNCTION public.qa_template_activity(uuid, text, text, timestamptz, timestamptz, integer, integer, timestamptz, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.qa_template_activity(uuid, text, text, timestamptz, timestamptz, integer, integer, timestamptz, boolean) TO authenticated;

-- Attach the verified actor to the database audit trigger in both write paths.
CREATE OR REPLACE FUNCTION public.qa_write_case_template(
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

  PERFORM set_config('qa.template_actor', actor::text, true);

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

CREATE OR REPLACE FUNCTION public.qa_admin_write_team_case_template(
  actor uuid, target uuid, next_name text, next_content jsonb, retire boolean
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = actor AND p.role = 'admin' AND p.is_active AND NOT p.must_change_password
  ) THEN
    RAISE EXCEPTION 'Administrator access required.' USING ERRCODE = '42501';
  END IF;

  PERFORM set_config('qa.template_actor', actor::text, true);

  IF target IS NULL AND NOT retire THEN
    INSERT INTO public.qa_case_templates (owner_id, scope, name, content)
    VALUES (actor, 'team', next_name, next_content);
    RETURN;
  END IF;

  IF retire THEN
    UPDATE public.qa_case_templates SET retired = true
    WHERE id = target AND scope = 'team' AND NOT retired;
  ELSE
    UPDATE public.qa_case_templates SET name = next_name, content = next_content
    WHERE id = target AND scope = 'team' AND NOT retired;
  END IF;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Team template not found.' USING ERRCODE = 'P0002';
  END IF;
END;
$$;
