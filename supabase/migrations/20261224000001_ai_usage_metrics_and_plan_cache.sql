-- AI usage metrics (cached input & reasoning tokens, all-time input/output/model views),
-- server-persisted advisory token budget settings, and persistent AI plan/analysis cache.

ALTER TABLE public.ai_usage_events
  ADD COLUMN IF NOT EXISTS cached_input_tokens integer NOT NULL DEFAULT 0 CHECK (cached_input_tokens >= 0),
  ADD COLUMN IF NOT EXISTS reasoning_tokens integer NOT NULL DEFAULT 0 CHECK (reasoning_tokens >= 0);

-- Append all-time input/output/cached/reasoning totals to existing views (column order preserved).
CREATE OR REPLACE VIEW public.ai_usage_totals WITH (security_invoker = true) AS
SELECT
  count(*) AS requests,
  coalesce(sum(total_tokens), 0) AS total_tokens,
  sum(estimated_cost_usd) AS estimated_cost_usd,
  count(*) FILTER (WHERE estimated_cost_usd IS NULL) AS unpriced_requests,
  coalesce(sum(input_tokens), 0) AS input_tokens,
  coalesce(sum(output_tokens), 0) AS output_tokens,
  coalesce(sum(cached_input_tokens), 0) AS cached_input_tokens,
  coalesce(sum(reasoning_tokens), 0) AS reasoning_tokens
FROM public.ai_usage_events
WHERE public.is_admin();

CREATE OR REPLACE VIEW public.ai_usage_by_project WITH (security_invoker = true) AS
SELECT
  p.id AS project_id,
  p.name AS project_name,
  owner.email AS owner_email,
  count(*) AS requests,
  sum(e.total_tokens) AS total_tokens,
  sum(e.estimated_cost_usd) AS estimated_cost_usd,
  count(*) FILTER (WHERE e.estimated_cost_usd IS NULL) AS unpriced_requests,
  coalesce(sum(e.input_tokens), 0) AS input_tokens,
  coalesce(sum(e.output_tokens), 0) AS output_tokens,
  coalesce(sum(e.cached_input_tokens), 0) AS cached_input_tokens,
  coalesce(sum(e.reasoning_tokens), 0) AS reasoning_tokens
FROM public.ai_usage_events e
JOIN public.projects p ON p.id = e.project_id
JOIN public.profiles owner ON owner.id = p.user_id
WHERE public.is_admin()
GROUP BY p.id, owner.email;

CREATE OR REPLACE VIEW public.ai_usage_by_activity WITH (security_invoker = true) AS
SELECT
  activity,
  count(*) AS requests,
  sum(total_tokens) AS total_tokens,
  sum(estimated_cost_usd) AS estimated_cost_usd,
  count(*) FILTER (WHERE estimated_cost_usd IS NULL) AS unpriced_requests,
  coalesce(sum(input_tokens), 0) AS input_tokens,
  coalesce(sum(output_tokens), 0) AS output_tokens,
  coalesce(sum(cached_input_tokens), 0) AS cached_input_tokens,
  coalesce(sum(reasoning_tokens), 0) AS reasoning_tokens
FROM public.ai_usage_events
WHERE public.is_admin()
GROUP BY activity;

CREATE OR REPLACE VIEW public.project_ai_usage_by_activity WITH (security_invoker = true) AS
SELECT
  project_id,
  activity,
  count(*) AS requests,
  sum(total_tokens) AS total_tokens,
  sum(estimated_cost_usd) AS estimated_cost_usd,
  count(*) FILTER (WHERE estimated_cost_usd IS NULL) AS unpriced_requests,
  coalesce(sum(input_tokens), 0) AS input_tokens,
  coalesce(sum(output_tokens), 0) AS output_tokens,
  coalesce(sum(cached_input_tokens), 0) AS cached_input_tokens,
  coalesce(sum(reasoning_tokens), 0) AS reasoning_tokens
FROM public.ai_usage_events
GROUP BY project_id, activity;

CREATE OR REPLACE VIEW public.ai_usage_by_model WITH (security_invoker = true) AS
SELECT
  model,
  count(*) AS requests,
  sum(total_tokens) AS total_tokens,
  sum(estimated_cost_usd) AS estimated_cost_usd,
  count(*) FILTER (WHERE estimated_cost_usd IS NULL) AS unpriced_requests,
  coalesce(sum(input_tokens), 0) AS input_tokens,
  coalesce(sum(output_tokens), 0) AS output_tokens,
  coalesce(sum(cached_input_tokens), 0) AS cached_input_tokens,
  coalesce(sum(reasoning_tokens), 0) AS reasoning_tokens
FROM public.ai_usage_events
WHERE public.is_admin()
GROUP BY model;

REVOKE ALL ON public.ai_usage_by_model FROM anon, authenticated;
GRANT SELECT ON public.ai_usage_by_model TO authenticated;

-- Server-persisted advisory AI token thresholds (shared across Admin UI and Project views).
CREATE TABLE IF NOT EXISTS public.ai_token_budget_settings (
  id text PRIMARY KEY DEFAULT 'global' CHECK (id = 'global'),
  overall_token_limit bigint CHECK (overall_token_limit IS NULL OR overall_token_limit > 0),
  default_project_threshold bigint CHECK (default_project_threshold IS NULL OR default_project_threshold > 0),
  project_thresholds jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL
);

ALTER TABLE public.ai_token_budget_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ai_token_budget_settings_read ON public.ai_token_budget_settings;
CREATE POLICY ai_token_budget_settings_read
  ON public.ai_token_budget_settings
  FOR SELECT
  TO authenticated
  USING (public.is_active_user());

REVOKE ALL ON public.ai_token_budget_settings FROM anon, authenticated;
GRANT SELECT ON public.ai_token_budget_settings TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ai_token_budget_settings TO service_role;

-- Persistent content-addressed AI plan & preparation cache so re-uploading or re-running
-- previously prepared workbooks/test cases reuses verified AI plans without burning tokens.
CREATE TABLE IF NOT EXISTS public.ai_plan_cache (
  cache_key text PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('planner', 'case_analysis', 'workbook_conversion')),
  project_id uuid REFERENCES public.projects(id) ON DELETE CASCADE,
  model text NOT NULL,
  prompt_version text NOT NULL,
  payload jsonb NOT NULL,
  hit_count integer NOT NULL DEFAULT 0 CHECK (hit_count >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS ai_plan_cache_project_kind_idx
  ON public.ai_plan_cache (project_id, kind);
CREATE INDEX IF NOT EXISTS ai_plan_cache_last_used_idx
  ON public.ai_plan_cache (last_used_at DESC);

ALTER TABLE public.ai_plan_cache ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.ai_plan_cache FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ai_plan_cache TO service_role;
