-- Personal, shareable, encrypted OAuth Library.
-- Purely additive schema so existing tables, policies, and repositories sharing
-- this Supabase database remain unaffected.
--
-- Security model:
-- 1. OAuth configs are strictly personal by default: only the owner (`user_id`)
--    and explicitly shared members (`oauth_config_members`) can view a config.
-- 2. Only the owner can edit, delete, or manage member access for a config.
-- 3. Encrypted OAuth client secrets live in `oauth_config_secrets`, which has
--    all grants revoked from `PUBLIC`, `anon`, and `authenticated`. The server
--    verifies `can_access_oauth_config(config_id)` under the caller's session
--    before reading or decrypting secrets via `service_role`.

CREATE TABLE IF NOT EXISTS public.oauth_configs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  name text NOT NULL,
  provider text NOT NULL DEFAULT 'zendesk' CHECK (provider IN ('zendesk')),
  subdomain text NOT NULL,
  brand_subdomains text[] NOT NULL DEFAULT '{}'::text[],
  client_id text NOT NULL,
  scopes text NOT NULL DEFAULT 'tickets:read read',
  redirect_uri text,
  has_client_secret boolean NOT NULL DEFAULT false,
  secret_masked_preview text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT oauth_configs_name_len CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  CONSTRAINT oauth_configs_subdomain_len CHECK (char_length(btrim(subdomain)) BETWEEN 1 AND 63),
  CONSTRAINT oauth_configs_client_id_len CHECK (char_length(btrim(client_id)) BETWEEN 1 AND 200)
);

CREATE INDEX IF NOT EXISTS oauth_configs_user_id_idx
  ON public.oauth_configs (user_id, updated_at DESC);

CREATE INDEX IF NOT EXISTS oauth_configs_subdomain_idx
  ON public.oauth_configs (lower(subdomain));

-- Server-only encrypted secrets table (AES-256-GCM envelope stored here).
CREATE TABLE IF NOT EXISTS public.oauth_config_secrets (
  config_id uuid PRIMARY KEY REFERENCES public.oauth_configs(id) ON DELETE CASCADE,
  client_secret_encrypted text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Member-access sharing table for personal OAuth configs.
CREATE TABLE IF NOT EXISTS public.oauth_config_members (
  config_id uuid NOT NULL REFERENCES public.oauth_configs(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  added_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (config_id, user_id)
);

CREATE INDEX IF NOT EXISTS oauth_config_members_user_id_idx
  ON public.oauth_config_members (user_id, config_id);

-- Automatic updated_at maintenance.
CREATE OR REPLACE FUNCTION public.oauth_library_set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS oauth_configs_updated_at_trg ON public.oauth_configs;
CREATE TRIGGER oauth_configs_updated_at_trg
  BEFORE UPDATE ON public.oauth_configs
  FOR EACH ROW
  EXECUTE FUNCTION public.oauth_library_set_updated_at();

DROP TRIGGER IF EXISTS oauth_config_secrets_updated_at_trg ON public.oauth_config_secrets;
CREATE TRIGGER oauth_config_secrets_updated_at_trg
  BEFORE UPDATE ON public.oauth_config_secrets
  FOR EACH ROW
  EXECUTE FUNCTION public.oauth_library_set_updated_at();

-- Helper: true ONLY if the current user is explicitly shared on this OAuth config.
-- Kept separate from owner checks so `oauth_configs` SELECT RLS can check
-- `user_id = auth.uid()` directly on the tuple (avoiding Postgres STABLE
-- snapshot visibility failures during INSERT ... RETURNING).
CREATE OR REPLACE FUNCTION public.is_oauth_config_member(target_config uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.oauth_config_members m
    WHERE m.config_id = target_config
      AND m.user_id = auth.uid()
  );
$$;

-- Helper: true ONLY if the current active user owns this OAuth config.
CREATE OR REPLACE FUNCTION public.is_oauth_config_owner(target_config uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT public.is_active_user() AND EXISTS (
    SELECT 1
    FROM public.oauth_configs c
    WHERE c.id = target_config
      AND c.user_id = auth.uid()
  );
$$;

-- Helper: true ONLY if the current active user owns OR is explicitly shared on this OAuth config.
-- Intentionally does NOT grant global admin visibility so OAuth Libraries remain personal.
CREATE OR REPLACE FUNCTION public.can_access_oauth_config(target_config uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT public.is_active_user() AND (
    EXISTS (
      SELECT 1
      FROM public.oauth_configs c
      WHERE c.id = target_config
        AND c.user_id = auth.uid()
    )
    OR EXISTS (
      SELECT 1
      FROM public.oauth_config_members m
      WHERE m.config_id = target_config
        AND m.user_id = auth.uid()
    )
  );
$$;

-- List owner + shared members for an accessible OAuth config.
CREATE OR REPLACE FUNCTION public.oauth_config_people(target_config uuid)
RETURNS TABLE (
  user_id uuid,
  email text,
  display_name text,
  access_role text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT p.id AS user_id, p.email, p.display_name, 'owner'::text AS access_role
  FROM public.oauth_configs c
  JOIN public.profiles p ON p.id = c.user_id
  WHERE c.id = target_config
    AND public.can_access_oauth_config(target_config)

  UNION ALL

  SELECT p.id AS user_id, p.email, p.display_name, 'member'::text AS access_role
  FROM public.oauth_config_members m
  JOIN public.profiles p ON p.id = m.user_id
  WHERE m.config_id = target_config
    AND public.can_access_oauth_config(target_config)
  ORDER BY access_role DESC, email ASC;
$$;

-- Owner-only atomic member list replacement by email (mirrors set_project_members).
CREATE OR REPLACE FUNCTION public.set_oauth_config_members(
  target_config uuid,
  member_emails text[]
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  owner_id uuid;
  normalized text[];
  missing_emails text[];
  member_ids uuid[];
BEGIN
  IF NOT public.is_oauth_config_owner(target_config) THEN
    RAISE EXCEPTION 'You cannot manage access for this OAuth configuration.'
      USING ERRCODE = '42501';
  END IF;

  SELECT c.user_id INTO owner_id
  FROM public.oauth_configs c
  WHERE c.id = target_config;

  SELECT coalesce(array_agg(DISTINCT lower(btrim(e))), '{}'::text[])
  INTO normalized
  FROM unnest(coalesce(member_emails, '{}'::text[])) AS e
  WHERE btrim(coalesce(e, '')) <> '';

  IF array_length(normalized, 1) > 50 THEN
    RAISE EXCEPTION 'An OAuth configuration can be shared with at most 50 members.'
      USING ERRCODE = '22023';
  END IF;

  IF array_length(normalized, 1) IS NOT NULL THEN
    SELECT array_agg(e)
    INTO missing_emails
    FROM unnest(normalized) AS e
    WHERE NOT EXISTS (
      SELECT 1
      FROM public.profiles p
      WHERE lower(p.email) = e
        AND p.is_active
    );

    IF array_length(missing_emails, 1) IS NOT NULL THEN
      RAISE EXCEPTION 'Unknown or inactive user email(s): %', array_to_string(missing_emails, ', ')
        USING ERRCODE = '22023';
    END IF;

    SELECT coalesce(array_agg(p.id), '{}'::uuid[])
    INTO member_ids
    FROM public.profiles p
    WHERE lower(p.email) = ANY(normalized)
      AND p.is_active
      AND p.id <> owner_id;
  ELSE
    member_ids := '{}'::uuid[];
  END IF;

  DELETE FROM public.oauth_config_members
  WHERE config_id = target_config
    AND NOT (user_id = ANY(member_ids));

  IF array_length(member_ids, 1) IS NOT NULL THEN
    INSERT INTO public.oauth_config_members (config_id, user_id, added_by)
    SELECT target_config, uid, auth.uid()
    FROM unnest(member_ids) AS uid
    ON CONFLICT (config_id, user_id) DO NOTHING;
  END IF;
END;
$$;

-- Search active users that can be shared on a personal OAuth config.
CREATE OR REPLACE FUNCTION public.search_oauth_config_members(
  search_text text,
  target_config uuid DEFAULT NULL
)
RETURNS TABLE (id uuid, email text, display_name text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT p.id, p.email, p.display_name
  FROM public.profiles p
  WHERE public.is_active_user()
    AND (target_config IS NULL OR public.is_oauth_config_owner(target_config))
    AND length(btrim(search_text)) BETWEEN 2 AND 120
    AND p.is_active
    AND p.id <> auth.uid()
    AND NOT EXISTS (
      SELECT 1
      FROM public.oauth_configs c
      WHERE c.id = target_config
        AND c.user_id = p.id
    )
    AND (
      strpos(lower(p.email), lower(btrim(search_text))) > 0
      OR strpos(lower(coalesce(p.display_name, '')), lower(btrim(search_text))) > 0
    )
  ORDER BY lower(coalesce(p.display_name, p.email)), p.email, p.id
  LIMIT 10;
$$;

-- Enable Row Level Security on all 3 tables.
ALTER TABLE public.oauth_configs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.oauth_config_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.oauth_config_secrets ENABLE ROW LEVEL SECURITY;

-- Policies for oauth_configs (personal + explicitly shared only).
-- Checks `user_id = auth.uid()` directly on the row so `INSERT ... RETURNING`
-- succeeds without querying `oauth_configs` inside a STABLE function snapshot.
DROP POLICY IF EXISTS oauth_configs_select ON public.oauth_configs;
CREATE POLICY oauth_configs_select
  ON public.oauth_configs
  FOR SELECT
  TO authenticated
  USING (
    public.is_active_user()
    AND (
      user_id = auth.uid()
      OR public.is_oauth_config_member(id)
    )
  );

DROP POLICY IF EXISTS oauth_configs_insert ON public.oauth_configs;
CREATE POLICY oauth_configs_insert
  ON public.oauth_configs
  FOR INSERT
  TO authenticated
  WITH CHECK (public.is_active_user() AND user_id = auth.uid());

DROP POLICY IF EXISTS oauth_configs_update ON public.oauth_configs;
CREATE POLICY oauth_configs_update
  ON public.oauth_configs
  FOR UPDATE
  TO authenticated
  USING (public.is_active_user() AND user_id = auth.uid())
  WITH CHECK (public.is_active_user() AND user_id = auth.uid());

DROP POLICY IF EXISTS oauth_configs_delete ON public.oauth_configs;
CREATE POLICY oauth_configs_delete
  ON public.oauth_configs
  FOR DELETE
  TO authenticated
  USING (public.is_active_user() AND user_id = auth.uid());

-- Policies for oauth_config_members.
DROP POLICY IF EXISTS oauth_config_members_select ON public.oauth_config_members;
CREATE POLICY oauth_config_members_select
  ON public.oauth_config_members
  FOR SELECT
  TO authenticated
  USING (public.can_access_oauth_config(config_id));

DROP POLICY IF EXISTS oauth_config_members_insert ON public.oauth_config_members;
CREATE POLICY oauth_config_members_insert
  ON public.oauth_config_members
  FOR INSERT
  TO authenticated
  WITH CHECK (public.is_oauth_config_owner(config_id));

DROP POLICY IF EXISTS oauth_config_members_delete ON public.oauth_config_members;
CREATE POLICY oauth_config_members_delete
  ON public.oauth_config_members
  FOR DELETE
  TO authenticated
  USING (public.is_oauth_config_owner(config_id));

-- Strict table and function grants.
REVOKE ALL ON public.oauth_configs FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.oauth_configs TO authenticated, service_role;

REVOKE ALL ON public.oauth_config_members FROM PUBLIC, anon;
GRANT SELECT, INSERT, DELETE ON public.oauth_config_members TO authenticated, service_role;

-- Secrets table is strictly server-only (`service_role`).
REVOKE ALL ON public.oauth_config_secrets FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.oauth_config_secrets TO service_role;

REVOKE ALL ON FUNCTION
  public.is_oauth_config_member(uuid),
  public.is_oauth_config_owner(uuid),
  public.can_access_oauth_config(uuid),
  public.oauth_config_people(uuid),
  public.set_oauth_config_members(uuid, text[]),
  public.search_oauth_config_members(text, uuid)
FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION
  public.is_oauth_config_member(uuid),
  public.is_oauth_config_owner(uuid),
  public.can_access_oauth_config(uuid),
  public.oauth_config_people(uuid),
  public.set_oauth_config_members(uuid, text[]),
  public.search_oauth_config_members(text, uuid)
TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
