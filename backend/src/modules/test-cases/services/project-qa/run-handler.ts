import { jsonOk } from "@/infrastructure/http/api-response";
import { createSupabaseAdminClient } from "@/infrastructure/supabase/admin";
import { isValidUuid } from "@/infrastructure/supabase/api-auth-core";
import { executeQaRunDirectly } from "@/modules/automation/services/qa-direct-runner";
import { isExecutionRunCancelled } from "@/modules/automation/services/run-cancellation";
import { getZendeskAccountSessionStatus } from "@/modules/connections/services/zendesk-account-session";
import { getZendeskOAuthSession } from "@/modules/connections/services/zendesk-oauth-store";
import {
  findMissingDynamicDependency,
  toDynamicProjectCase,
} from "@/modules/test-cases/services/dynamic-dependencies";
import type { DynamicProjectCase } from "@qa/backend/contracts/conversion/utils/project-context";
import type {
  EffectiveRunConfigSnapshot,
  QaCaseSnapshot,
} from "@qa/backend/contracts/qa/contracts";
import type { LibraryCase } from "@/shared/qa/qa-workflow";
import {
  projectQaProblem,
  promoteReadyImportedDrafts,
  runProjectQaRpc,
  type ProjectQaContext,
} from "./shared";

async function copyFrozenRetrySnapshots(previousRunId: string, retryRunId: string): Promise<void> {
  try {
    const admin = createSupabaseAdminClient();
    const [{ data: parentJob }, { data: retryJob }] = await Promise.all([
      admin.from("qa_jobs").select("selection").eq("run_id", previousRunId).maybeSingle(),
      admin.from("qa_jobs").select("selection").eq("run_id", retryRunId).maybeSingle(),
    ]);
    if (!Array.isArray(parentJob?.selection) || !Array.isArray(retryJob?.selection)) return;

    const parentSnapshots = new Map<string, EffectiveRunConfigSnapshot>();
    for (const entry of parentJob.selection as QaCaseSnapshot[]) {
      if (entry?.caseId && entry.effectiveConfigSnapshot) {
        parentSnapshots.set(`${entry.caseId}:${entry.version}`, entry.effectiveConfigSnapshot);
      }
    }
    if (parentSnapshots.size === 0) return;

    let copiedAny = false;
    const nextSelection = (retryJob.selection as QaCaseSnapshot[]).map((entry) => {
      if (!entry || entry.effectiveConfigSnapshot) return entry;
      const frozen = parentSnapshots.get(`${entry.caseId}:${entry.version}`);
      if (!frozen) return entry;
      copiedAny = true;
      return { ...entry, effectiveConfigSnapshot: frozen };
    });
    if (copiedAny) {
      await admin.from("qa_jobs").update({ selection: nextSelection }).eq("run_id", retryRunId);
    }
  } catch {
    // Best-effort: legacy pre-AUTO-1B parent runs without snapshots still retry cleanly.
  }
}

export async function handleRunCases(
  ctx: ProjectQaContext,
  body: Record<string, unknown>,
  environmentId: string | undefined,
): Promise<Response> {
  const { auth, projectId } = ctx;

  if (
    body.selected !== undefined
    && (
      !Array.isArray(body.selected)
      || body.selected.length < 1
      || body.selected.length > 500
      || !body.selected.every((id) => typeof id === "string" && isValidUuid(id))
    )
  ) {
    return projectQaProblem("Choose valid test cases.");
  }
  if (body.previous !== undefined && (typeof body.previous !== "string" || !isValidUuid(body.previous))) {
    return projectQaProblem("Invalid previous run.");
  }

  let interactionId: string | null = null;
  if (typeof body.interactionId === "string" && body.interactionId.trim()) {
    if (!isValidUuid(body.interactionId.trim())) {
      return projectQaProblem("Invalid automation interaction identifier.");
    }
    interactionId = body.interactionId.trim();
  }

  let zendeskOAuthKey =
    typeof body.zendeskOAuthKey === "string" && body.zendeskOAuthKey.trim()
      ? body.zendeskOAuthKey.trim()
      : null;
  let zendeskSubdomain =
    typeof body.zendeskSubdomain === "string" && body.zendeskSubdomain.trim()
      ? body.zendeskSubdomain.trim().toLowerCase()
      : null;

  if (
    !zendeskOAuthKey
    && typeof body.zendeskOAuthSessionId === "string"
    && body.zendeskOAuthSessionId.trim()
  ) {
    const sessionId = body.zendeskOAuthSessionId.trim();
    if (!isValidUuid(sessionId)) {
      return projectQaProblem("Invalid Zendesk OAuth session identifier.");
    }
    const oauthSession = getZendeskOAuthSession(sessionId, auth.user.id);
    if (oauthSession) {
      zendeskOAuthKey = oauthSession.accessToken;
      if (!zendeskSubdomain) zendeskSubdomain = oauthSession.subdomain;
    } else if (body.requiresOAuthStrictly === true) {
      return projectQaProblem(
        "Your Zendesk OAuth session expired. Please reconnect and retry.",
        401,
      );
    }
  }

  const allowedOrigins =
    typeof body.allowedOrigins === "string" && body.allowedOrigins.trim()
      ? body.allowedOrigins.trim()
      : null;

  let projectContextCases: DynamicProjectCase[] | undefined;
  const { data: activeRows } = await auth.supabase
    .from("qa_case_library")
    .select("id,case_key,current_version,retired,content")
    .eq("project_id", projectId)
    .eq("retired", false);
  const allActiveCases = (activeRows ?? []) as LibraryCase[];

  if (allActiveCases.length > 0) {
    projectContextCases = allActiveCases.map((item) => toDynamicProjectCase(item, environmentId));
    if (Array.isArray(body.selected) && body.selected.length > 0) {
      const selectedSet = new Set(body.selected as string[]);
      const selectedLibraryCases = allActiveCases.filter((item) => selectedSet.has(item.id));
      const savedStatus = !environmentId ? await getZendeskAccountSessionStatus(auth.user.id) : null;
      const connectedSite =
        zendeskSubdomain || (savedStatus?.signedIn ? savedStatus.subdomain : null);
      const missingDep = findMissingDynamicDependency(
        selectedLibraryCases,
        allActiveCases,
        environmentId,
        connectedSite,
      );
      if (missingDep) return projectQaProblem(missingDep.message, 400);
      await promoteReadyImportedDrafts(selectedLibraryCases);
    } else {
      await promoteReadyImportedDrafts(allActiveCases);
    }
  }

  const rpcResult = await runProjectQaRpc(ctx, "qa_enqueue", {
    project: projectId,
    ...(body.selected ? { selected: [...new Set(body.selected as string[])] } : {}),
    ...(body.previous ? { previous: body.previous } : {}),
    ...(environmentId ? { target_environment: environmentId } : {}),
  });
  if (!rpcResult.ok) return rpcResult.response;

  const runId = rpcResult.data;
  if (typeof runId !== "string") {
    return jsonOk({ data: runId });
  }

  const previousRunId = typeof body.previous === "string" ? body.previous : null;
  if (previousRunId) {
    await copyFrozenRetrySnapshots(previousRunId, runId);
  }

  const run = await executeQaRunDirectly({
    runId,
    projectId,
    userId: auth.user.id,
    interactionId,
    allowedOrigins,
    zendeskOAuthKey,
    zendeskSubdomain,
    projectContextCases,
  });
  const cancelled = !run && (await isExecutionRunCancelled(auth.supabase, runId));

  return jsonOk({
    data: runId,
    ...(run ? { run } : {}),
    ...(cancelled ? { status: "CANCELLED" } : {}),
  });
}
