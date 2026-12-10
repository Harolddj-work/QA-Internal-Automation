CREATE TABLE public.zendesk_oauth_entries (
  id text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('state', 'session')),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  payload text NOT NULL,
  PRIMARY KEY (kind, id)
);

CREATE INDEX zendesk_oauth_entries_expires_at_idx
  ON public.zendesk_oauth_entries (expires_at);

ALTER TABLE public.zendesk_oauth_entries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.zendesk_oauth_entries FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, DELETE ON TABLE public.zendesk_oauth_entries TO service_role;
