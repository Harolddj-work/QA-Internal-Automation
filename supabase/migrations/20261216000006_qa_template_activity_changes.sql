-- Record before/after values for safe fields without copying case or template content into the audit log.
CREATE OR REPLACE FUNCTION public.qa_log_case_template_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid := nullif(current_setting('qa.template_actor', true), '')::uuid;
  event text := 'qa.template_created';
  previous_scope text;
  project uuid := NEW.project_id;
  template_name text := CASE WHEN NEW.scope <> 'personal' THEN NEW.name END;
  fields text[];
  changes jsonb := '[]'::jsonb;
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
    IF NEW.scope IS DISTINCT FROM OLD.scope THEN
      changes := changes || jsonb_build_array(jsonb_build_object('field', 'visibility', 'before', OLD.scope, 'after', NEW.scope));
    END IF;
    IF NEW.name IS DISTINCT FROM OLD.name AND OLD.scope <> 'personal' AND NEW.scope <> 'personal' THEN
      changes := changes || jsonb_build_array(jsonb_build_object('field', 'name', 'before', OLD.name, 'after', NEW.name));
    END IF;
    IF NEW.content->>'method' IS DISTINCT FROM OLD.content->>'method'
      AND OLD.content->>'method' IN ('exact', 'contains', 'keyword', 'regex', 'semantic')
      AND NEW.content->>'method' IN ('exact', 'contains', 'keyword', 'regex', 'semantic') THEN
      changes := changes || jsonb_build_array(jsonb_build_object(
        'field', 'method', 'before', OLD.content->>'method', 'after', NEW.content->>'method'
      ));
    END IF;
    IF NEW.retired AND NOT OLD.retired THEN
      changes := changes || jsonb_build_array(jsonb_build_object('field', 'status', 'before', 'Active', 'after', 'Retired'));
    END IF;
  END IF;
  INSERT INTO public.audit_logs (actor_id, action, target_type, target_id, metadata)
  VALUES (actor, event, 'qa_case_template', NEW.id::text, jsonb_strip_nulls(jsonb_build_object(
    'projectId', project, 'scope', NEW.scope, 'previousScope', previous_scope, 'templateName', template_name,
    'changedFields', CASE WHEN cardinality(fields) > 0 THEN fields END,
    'changes', CASE WHEN jsonb_array_length(changes) > 0 THEN changes END
  )));
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.qa_template_activity(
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
        metadata->'changedFields' AS "changedFields", metadata->'changes' AS changes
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
