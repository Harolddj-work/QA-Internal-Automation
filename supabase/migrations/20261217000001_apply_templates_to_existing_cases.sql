CREATE FUNCTION public.qa_apply_template_to_case(
  project uuid, case_key text, content jsonb, source_template uuid, target uuid, expected_version integer
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid := auth.uid();
  source public.qa_case_templates;
  saved uuid;
  saved_case public.qa_cases;
  provenance jsonb;
BEGIN
  IF NOT public.qa_project_member(project) THEN
    RAISE EXCEPTION 'Project membership required.' USING ERRCODE = '42501';
  END IF;
  IF target IS NULL OR expected_version IS NULL OR expected_version < 1 THEN
    RAISE EXCEPTION 'Invalid case version.' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO source FROM public.qa_case_templates t
  WHERE t.id = source_template AND NOT t.retired AND (
    t.scope = 'team' OR (t.scope = 'project' AND t.project_id = project)
    OR (t.scope = 'personal' AND t.owner_id = actor)
  ) FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This template is no longer available. Choose another template before saving.' USING ERRCODE = '22023';
  END IF;

  saved := public.qa_save_case(project, case_key, content, target, expected_version);
  SELECT * INTO STRICT saved_case FROM public.qa_cases c WHERE c.id = saved;
  provenance := jsonb_strip_nulls(jsonb_build_object(
    'scope', source.scope, 'templateName', CASE WHEN source.scope <> 'personal' THEN source.name END
  ));

  UPDATE public.qa_case_versions
  SET template_source = provenance
  WHERE case_id = saved AND version = saved_case.current_version;

  INSERT INTO public.audit_logs (actor_id, action, target_type, target_id, metadata)
  VALUES (actor, 'qa.template_applied_to_case', 'qa_case', saved::text, provenance || jsonb_build_object(
    'projectId', project, 'templateId', source.id, 'caseKey', saved_case.case_key, 'version', saved_case.current_version
  ));
  RETURN saved;
END;
$$;

REVOKE ALL ON FUNCTION public.qa_apply_template_to_case(uuid, text, jsonb, uuid, uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.qa_apply_template_to_case(uuid, text, jsonb, uuid, uuid, integer) TO authenticated;

CREATE INDEX audit_logs_template_use_project_idx ON public.audit_logs ((metadata->>'projectId'), created_at DESC, id DESC)
WHERE action IN (
  'qa.template_created', 'qa.template_edited', 'qa.template_retired', 'qa.case_created_from_template', 'qa.template_applied_to_case'
);
DROP INDEX IF EXISTS public.audit_logs_template_activity_project_idx;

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
      WHERE a.action IN ('qa.template_created', 'qa.template_edited', 'qa.template_retired', 'qa.case_created_from_template', 'qa.template_applied_to_case')
        AND (project IS NULL OR a.metadata->>'projectId' = project::text)
        AND (event_filter IS NULL OR a.action = event_filter)
        AND (from_time IS NULL OR a.created_at >= from_time)
        AND (until_time IS NULL OR a.created_at < until_time)
        AND (term IS NULL OR strpos(lower(concat_ws(' ', p.display_name, p.email, a.metadata->>'caseKey',
          a.metadata->>'templateName', CASE WHEN a.metadata->>'scope' = 'personal' THEN 'personal template' END)), lower(term)) > 0)
    ), page_rows AS (
      SELECT id, created_at, action, actor,
        CASE WHEN action IN ('qa.case_created_from_template', 'qa.template_applied_to_case') THEN target_id END AS "caseId",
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
