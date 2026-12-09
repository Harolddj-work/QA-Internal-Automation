-- The Shared with Me view only needs to read the signed-in user's memberships.
CREATE POLICY project_members_select_own ON public.project_members
  FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) AND (SELECT public.is_active_user()));

GRANT SELECT (project_id, user_id) ON public.project_members TO authenticated;
