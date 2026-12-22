import { isValidUuid } from "@/infrastructure/supabase/api-auth-core";
import { requireApiUser } from "@/infrastructure/supabase/require-api-user";
import {
  DEFAULT_QA_THRESHOLDS,
  type QaThresholdAuditEntry,
  type QaThresholdConfig,
} from "../../../../../../apps/worker/src/qa/contracts.ts";
import {
  parseQaThresholdConfig,
  safeParseQaThresholdConfig,
  validateThresholdChangeReason,
} from "../../../../../../apps/worker/src/qa/thresholds.ts";

export const runtime = "nodejs";
const headers = { "Cache-Control": "private, no-store" };

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ projectId: string }> },
) {
  const auth = await requireApiUser();
  if (!auth.ok) return auth.response;
  const { projectId } = await params;
  if (!isValidUuid(projectId)) {
    return Response.json({ error: "Project not found." }, { status: 404, headers });
  }

  const { data: projectRow, error: accessError } = await auth.supabase
    .from("projects")
    .select("id")
    .eq("id", projectId)
    .maybeSingle();
  if (accessError) {
    return Response.json({ error: "Unable to load project." }, { status: 500, headers });
  }
  if (!projectRow) {
    return Response.json({ error: "Project not found." }, { status: 404, headers });
  }

  const [thresholdRes, historyRes] = await Promise.all([
    auth.supabase.from("projects").select("qa_thresholds").eq("id", projectId).maybeSingle(),
    auth.supabase.rpc("qa_threshold_audit_history", { project: projectId }),
  ]);

  if (
    thresholdRes.error?.code === "42703"
    || historyRes.error?.code === "PGRST202"
    || historyRes.error?.code === "42883"
  ) {
    return Response.json(
      {
        data: DEFAULT_QA_THRESHOLDS,
        history: [],
        migrationRequired: true,
      },
      { headers },
    );
  }
  if (thresholdRes.error) {
    return Response.json({ error: "Unable to load AI thresholds." }, { status: 500, headers });
  }

  const data: QaThresholdConfig = safeParseQaThresholdConfig(thresholdRes.data?.qa_thresholds);
  const history: QaThresholdAuditEntry[] = Array.isArray(historyRes.data)
    ? (historyRes.data as QaThresholdAuditEntry[])
    : [];
  return Response.json({ data, history, migrationRequired: false }, { headers });
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ projectId: string }> },
) {
  const auth = await requireApiUser();
  if (!auth.ok) return auth.response;
  const { projectId } = await params;
  if (!isValidUuid(projectId)) {
    return Response.json({ error: "Project not found." }, { status: 404, headers });
  }

  const body: unknown = await request.json().catch(() => null);
  let thresholds: QaThresholdConfig;
  let reason: string;
  try {
    thresholds = parseQaThresholdConfig(body);
    reason = validateThresholdChangeReason(
      body && typeof body === "object" && !Array.isArray(body)
        ? (body as Record<string, unknown>).reason
        : undefined,
    );
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Enter valid AI thresholds and a reason." },
      { status: 400, headers },
    );
  }

  const { data: saved, error } = await auth.supabase.rpc("qa_save_thresholds", {
    project: projectId,
    pass_threshold: thresholds.passThreshold,
    fail_threshold: thresholds.failThreshold,
    change_reason: reason,
  });

  if (error?.code === "42501") {
    return Response.json({ error: error.message }, { status: 403, headers });
  }
  if (error?.code === "22023") {
    return Response.json({ error: error.message }, { status: 400, headers });
  }
  if (error?.code === "P0002") {
    return Response.json({ error: error.message }, { status: 404, headers });
  }
  if (error?.code === "PGRST202" || error?.code === "42883" || error?.code === "42703") {
    return Response.json(
      {
        error:
          "Database migration required: apply supabase/migrations/20261222000001_aiv06_audited_thresholds_and_overrides.sql before saving AI thresholds.",
      },
      { status: 503, headers },
    );
  }
  if (error) {
    return Response.json({ error: "Unable to save AI thresholds." }, { status: 500, headers });
  }

  const historyRes = await auth.supabase.rpc("qa_threshold_audit_history", { project: projectId });
  const history: QaThresholdAuditEntry[] = Array.isArray(historyRes.data)
    ? (historyRes.data as QaThresholdAuditEntry[])
    : [];

  return Response.json(
    { data: safeParseQaThresholdConfig(saved), history },
    { headers },
  );
}
