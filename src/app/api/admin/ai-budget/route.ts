import { createSupabaseAdminClient } from "@/infrastructure/supabase/admin";
import { isValidUuid } from "@/infrastructure/supabase/api-auth-core";
import { requireApiAdminUser } from "@/infrastructure/supabase/require-api-user";
import {
  loadEffectiveAiTokenBudgetConfig,
  mergeAiTokenBudgetConfig,
  readAiTokenBudgetConfig,
} from "@/modules/administration/services/ai-token-budget";

export const runtime = "nodejs";

const privateHeaders = { "Cache-Control": "private, no-store" };

function parseOptionalLimit(value: unknown, field: string): { ok: true; value: number | null } | { ok: false; error: string } {
  if (value === undefined || value === null || value === "") {
    return { ok: true, value: null };
  }
  const num = Number(value);
  if (!Number.isFinite(num) || num < 1_000 || num > 10_000_000_000) {
    return { ok: false, error: `${field} must be between 1,000 and 10,000,000,000 tokens.` };
  }
  return { ok: true, value: Math.round(num) };
}

export async function GET(): Promise<Response> {
  const auth = await requireApiAdminUser();
  if (!auth.ok) return auth.response;

  const config = await loadEffectiveAiTokenBudgetConfig(auth.supabase);
  return Response.json({ config }, { headers: privateHeaders });
}

export async function PUT(request: Request): Promise<Response> {
  const auth = await requireApiAdminUser();
  if (!auth.ok) return auth.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Enter a valid JSON payload." }, { status: 400, headers: privateHeaders });
  }

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return Response.json({ error: "Invalid threshold settings payload." }, { status: 400, headers: privateHeaders });
  }

  const record = body as Record<string, unknown>;
  const reset = record.reset === true;

  let overallTokenLimit: number | null = null;
  let defaultProjectThreshold: number | null = null;
  const projectThresholds: Record<string, number> = {};

  if (!reset) {
    const overallParsed = parseOptionalLimit(record.overallTokenLimit, "Overall soft token limit");
    if (!overallParsed.ok) {
      return Response.json({ error: overallParsed.error }, { status: 400, headers: privateHeaders });
    }
    const defaultProjectParsed = parseOptionalLimit(record.defaultProjectThreshold, "Default per-project threshold");
    if (!defaultProjectParsed.ok) {
      return Response.json({ error: defaultProjectParsed.error }, { status: 400, headers: privateHeaders });
    }
    overallTokenLimit = overallParsed.value;
    defaultProjectThreshold = defaultProjectParsed.value;

    if (record.projectThresholds !== undefined && record.projectThresholds !== null) {
      if (typeof record.projectThresholds !== "object" || Array.isArray(record.projectThresholds)) {
        return Response.json({ error: "Per-project thresholds must be a map of project IDs to token counts." }, { status: 400, headers: privateHeaders });
      }
      for (const [projectId, rawVal] of Object.entries(record.projectThresholds as Record<string, unknown>)) {
        if (!isValidUuid(projectId)) continue;
        const parsed = parseOptionalLimit(rawVal, `Project threshold (${projectId})`);
        if (!parsed.ok) {
          return Response.json({ error: parsed.error }, { status: 400, headers: privateHeaders });
        }
        if (parsed.value !== null) {
          projectThresholds[projectId] = parsed.value;
        }
      }
    }
  }

  const admin = createSupabaseAdminClient();
  const { error } = await admin.from("ai_token_budget_settings").upsert(
    {
      id: "global",
      overall_token_limit: overallTokenLimit,
      default_project_threshold: defaultProjectThreshold,
      project_thresholds: projectThresholds,
      updated_at: new Date().toISOString(),
      updated_by: auth.user.id,
    },
    { onConflict: "id" },
  );

  if (error) {
    if (error.code === "42P01" || error.code === "PGRST205") {
      return Response.json(
        { error: "Apply Supabase migration 20261224000001_ai_usage_metrics_and_plan_cache.sql to persist shared thresholds on the server." },
        { status: 503, headers: privateHeaders },
      );
    }
    return Response.json(
      { error: "Unable to save AI token threshold settings." },
      { status: 500, headers: privateHeaders },
    );
  }

  await admin
    .from("audit_logs")
    .insert({
      actor_id: auth.user.id,
      action: reset ? "ai.token_budget_reset" : "ai.token_budget_updated",
      target_type: "ai_token_budget_settings",
      target_id: "global",
      metadata: {
        overallTokenLimit,
        defaultProjectThreshold,
        projectOverrideCount: Object.keys(projectThresholds).length,
      },
    })
    .then(() => undefined, () => undefined);

  const effective = mergeAiTokenBudgetConfig(readAiTokenBudgetConfig(), {
    overallTokenLimit,
    defaultProjectThreshold,
    projectThresholds,
  });

  return Response.json({ config: effective }, { headers: privateHeaders });
}
