CREATE FUNCTION public.search_project_members(search_text text, target_project uuid DEFAULT NULL)
RETURNS TABLE (id uuid, email text, display_name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT p.id, p.email, p.display_name
  FROM public.profiles p
  WHERE public.is_active_user()
    AND (target_project IS NULL OR EXISTS (
      SELECT 1 FROM public.projects project WHERE project.id = target_project
      AND (project.user_id = auth.uid() OR public.is_admin())
    ))
    AND length(btrim(search_text)) BETWEEN 2 AND 120
    AND p.is_active
    AND p.id <> auth.uid()
    AND NOT EXISTS (
      SELECT 1 FROM public.projects project WHERE project.id = target_project AND project.user_id = p.id
    )
    AND (strpos(lower(p.email), lower(btrim(search_text))) > 0
      OR strpos(lower(p.display_name), lower(btrim(search_text))) > 0)
  ORDER BY lower(coalesce(p.display_name, p.email)), p.email, p.id
  LIMIT 10;
$$;

CREATE FUNCTION public.project_owner_options()
RETURNS TABLE (id uuid, email text, display_name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT p.id, p.email, p.display_name
  FROM public.profiles p
  WHERE EXISTS (
    SELECT 1 FROM public.projects project
    WHERE project.user_id = p.id AND public.can_access_project(project.id)
  )
  ORDER BY lower(coalesce(p.display_name, p.email)), p.id;
$$;

REVOKE ALL ON FUNCTION public.search_project_members(text, uuid), public.project_owner_options()
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.search_project_members(text, uuid), public.project_owner_options()
  TO authenticated;
