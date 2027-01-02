export type TokenThresholdStatus = "ok" | "warning" | "exceeded";

export interface AiTokenBudgetConfig {
  /** Soft overall token limit (never blocks execution). */
  overallTokenLimit: number;
  /** Default soft per-project token threshold (never blocks execution). */
  defaultProjectThreshold: number;
  /** Percentage at which a soft warning badge is shown (default 80). */
  warningPercent: number;
  /** Optional per-project overrides from QA_AI_PROJECT_THRESHOLDS_JSON. */
  projectThresholds: Record<string, number>;
}

export interface TokenBudgetEvaluation {
  used: number;
  limit: number;
  /** Remaining tokens before reaching the soft threshold (clamped at 0 when exceeded). */
  remaining: number;
  /** Tokens over the soft threshold (0 when within limit). */
  overBy: number;
  /** Raw percentage used (can exceed 100 when over threshold). */
  percentUsed: number;
  /** Clamped 0-100 percentage for progress bars. */
  barPercent: number;
  status: TokenThresholdStatus;
}

export const DEFAULT_OVERALL_TOKEN_LIMIT = 5_000_000;
export const DEFAULT_PROJECT_TOKEN_THRESHOLD = 1_000_000;
export const DEFAULT_WARNING_PERCENT = 80;

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  if (!raw?.trim()) return fallback;
  const parsed = Number(raw.replace(/[,_\s]/g, ""));
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
  return Math.round(parsed);
}

function parseWarningPercent(raw: string | undefined, fallback: number): number {
  if (!raw?.trim()) return fallback;
  const parsed = Number(raw.trim());
  if (!Number.isFinite(parsed) || parsed <= 0 || parsed >= 100) return fallback;
  return Math.round(parsed);
}

function parseProjectThresholdsJson(
  raw: string | undefined,
): Record<string, number> {
  if (!raw?.trim()) return {};
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {};
    }
    const result: Record<string, number> = {};
    for (const [projectId, value] of Object.entries(parsed)) {
      const num = Number(value);
      if (projectId.trim() && Number.isFinite(num) && num > 0) {
        result[projectId.trim()] = Math.round(num);
      }
    }
    return result;
  } catch {
    return {};
  }
}

/**
 * Reads optional soft token budget defaults from server environment variables.
 * All limits are advisory-only and never block AI requests.
 */
export function readAiTokenBudgetConfig(
  env: Record<string, string | undefined> = process.env,
): AiTokenBudgetConfig {
  return {
    overallTokenLimit: parsePositiveInt(
      env.QA_AI_TOKEN_LIMIT,
      DEFAULT_OVERALL_TOKEN_LIMIT,
    ),
    defaultProjectThreshold: parsePositiveInt(
      env.QA_AI_PROJECT_TOKEN_THRESHOLD,
      DEFAULT_PROJECT_TOKEN_THRESHOLD,
    ),
    warningPercent: parseWarningPercent(
      env.QA_AI_WARNING_PERCENT,
      DEFAULT_WARNING_PERCENT,
    ),
    projectThresholds: parseProjectThresholdsJson(
      env.QA_AI_PROJECT_THRESHOLDS_JSON,
    ),
  };
}

/**
 * Evaluates token usage against a soft threshold without blocking execution.
 */
export function evaluateTokenBudget(
  usedTokens: number,
  limitTokens: number,
  warningPercent = DEFAULT_WARNING_PERCENT,
): TokenBudgetEvaluation {
  const used = Math.max(0, Math.round(Number.isFinite(usedTokens) ? usedTokens : 0));
  const limit = Math.max(1, Math.round(Number.isFinite(limitTokens) && limitTokens > 0 ? limitTokens : 1));
  const remaining = Math.max(0, limit - used);
  const overBy = Math.max(0, used - limit);
  const percentUsed = Math.round((used / limit) * 1000) / 10;
  const barPercent = Math.min(100, Math.max(0, Math.round((used / limit) * 100)));

  let status: TokenThresholdStatus = "ok";
  if (used >= limit) {
    status = "exceeded";
  } else if (percentUsed >= warningPercent) {
    status = "warning";
  }

  return {
    used,
    limit,
    remaining,
    overBy,
    percentUsed,
    barPercent,
    status,
  };
}

export interface StoredAiTokenBudgetSettings {
  overallTokenLimit?: number | null;
  defaultProjectThreshold?: number | null;
  projectThresholds?: Record<string, number> | null;
}

export function sanitizeProjectThresholds(
  raw: unknown,
): Record<string, number> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {};
  }
  const result: Record<string, number> = {};
  for (const [projectId, value] of Object.entries(raw as Record<string, unknown>)) {
    const num = Number(value);
    if (projectId.trim() && Number.isFinite(num) && num > 0) {
      result[projectId.trim()] = Math.round(num);
    }
  }
  return result;
}

export function mergeAiTokenBudgetConfig(
  base: AiTokenBudgetConfig,
  stored?: StoredAiTokenBudgetSettings | null,
): AiTokenBudgetConfig {
  if (!stored) return base;
  const overall =
    stored.overallTokenLimit != null && Number.isFinite(Number(stored.overallTokenLimit)) && Number(stored.overallTokenLimit) > 0
      ? Math.round(Number(stored.overallTokenLimit))
      : base.overallTokenLimit;
  const defaultProject =
    stored.defaultProjectThreshold != null && Number.isFinite(Number(stored.defaultProjectThreshold)) && Number(stored.defaultProjectThreshold) > 0
      ? Math.round(Number(stored.defaultProjectThreshold))
      : base.defaultProjectThreshold;
  const storedProjects = sanitizeProjectThresholds(stored.projectThresholds);
  return {
    overallTokenLimit: overall,
    defaultProjectThreshold: defaultProject,
    warningPercent: base.warningPercent,
    projectThresholds: {
      ...base.projectThresholds,
      ...storedProjects,
    },
  };
}

interface BudgetSettingsReader {
  from: (table: string) => {
    select: (columns: string) => {
      eq: (column: string, value: string) => {
        maybeSingle: () => PromiseLike<{ data: Record<string, unknown> | null; error: { code?: string } | null }>;
      };
    };
  };
}

/**
 * Loads server-persisted advisory AI token thresholds merged over environment defaults.
 * Gracefully falls back to environment defaults if the migration has not been applied yet.
 */
export async function loadEffectiveAiTokenBudgetConfig(
  supabase: unknown,
  env: Record<string, string | undefined> = process.env,
): Promise<AiTokenBudgetConfig> {
  const base = readAiTokenBudgetConfig(env);
  try {
    const client = supabase as BudgetSettingsReader;
    const { data, error } = await client
      .from("ai_token_budget_settings")
      .select("overall_token_limit, default_project_threshold, project_thresholds")
      .eq("id", "global")
      .maybeSingle();
    if (error || !data) return base;
    return mergeAiTokenBudgetConfig(base, {
      overallTokenLimit: data.overall_token_limit != null ? Number(data.overall_token_limit) : null,
      defaultProjectThreshold: data.default_project_threshold != null ? Number(data.default_project_threshold) : null,
      projectThresholds: sanitizeProjectThresholds(data.project_thresholds),
    });
  } catch {
    return base;
  }
}

export function resolveProjectTokenThreshold(
  projectId: string,
  config: Pick<AiTokenBudgetConfig, "defaultProjectThreshold" | "projectThresholds">,
  overrides?: Readonly<Record<string, number>>,
): number {
  const override = overrides?.[projectId];
  if (override && Number.isFinite(override) && override > 0) {
    return Math.round(override);
  }
  const configured = config.projectThresholds[projectId];
  if (configured && Number.isFinite(configured) && configured > 0) {
    return Math.round(configured);
  }
  return config.defaultProjectThreshold;
}
