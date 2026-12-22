import { requireApiUser } from "@/infrastructure/supabase/require-api-user";
import { createSupabaseAdminClient } from "@/infrastructure/supabase/admin";
import { getSupabaseServerConfig } from "@/config/env";
import { isValidUuid } from "@/infrastructure/supabase/api-auth-core";
import { loadRunComparison } from "@/modules/automation/services/previous-qa-run";
import { cancelExecutionRun } from "@/modules/automation/services/run-cancellation";
import { failureCategories, isRecord, type QaVerdictOverride } from "@/modules/reviews/services/qa-workflow";
import {
  summarizeRunCertifications,
  type RawRunReviewRow,
} from "@/modules/reviews/services/run-certification";
import { sealResponse } from "../../../../../../apps/worker/src/qa/sealed-response.ts";
import { validateVerdictOverrideInput } from "../../../../../../apps/worker/src/qa/thresholds.ts";

export const runtime = "nodejs";
const headers = { "Cache-Control": "private, no-store" };
const fail = (error: string, status: number) => Response.json({ error }, { status, headers });
type Context = { params: Promise<{ runId: string }> };

export async function GET(_request: Request, { params }: Context) {
  const auth = await requireApiUser();
  if (!auth.ok) return auth.response;
  const { runId } = await params;
  if (!isValidUuid(runId)) return fail("Run not found.", 404);
  const [run, job, classifications, overridesRes] = await Promise.all([
    auth.supabase.from("execution_runs").select("status,user_id,project_id,started_at,completed_at,created_at").eq("id", runId).maybeSingle(),
    auth.supabase.from("qa_jobs").select("root_run_id,parent_run_id,selection,result,progress,challenge,error").eq("run_id", runId).maybeSingle(),
    auth.supabase.from("qa_failure_classifications").select("case_id,category").eq("run_id", runId),
    auth.supabase
      .from("qa_verdict_overrides")
      .select("case_id,original_status,override_status,reason,actor_id,actor_name,updated_at")
      .eq("run_id", runId),
  ]);
  if (run.error || job.error || classifications.error) return fail("Unable to load the test run.", 500);
  if (overridesRes.error && overridesRes.error.code !== "42P01" && overridesRes.error.code !== "PGRST205") {
    return fail("Unable to load verdict overrides.", 500);
  }
  const overrides: Record<string, QaVerdictOverride> = Object.fromEntries(
    (overridesRes.data ?? []).map((row) => [
      row.case_id,
      {
        caseId: row.case_id,
        originalStatus: row.original_status,
        overrideStatus: row.override_status,
        reason: row.reason,
        actorId: row.actor_id,
        actorName: row.actor_name,
        updatedAt: row.updated_at,
      } satisfies QaVerdictOverride,
    ]),
  );
  if (!run.data || !job.data) return fail("Run not found.", 404);
  const { root_run_id, parent_run_id, selection, result, progress, challenge, error } = job.data;
  const [suite, reviewsRes, rootRunRes, chainJobsRes, comparisonRes] = await Promise.all([
    run.data.status === "COMPLETED"
      ? auth.supabase.rpc("qa_run_rollup", { root: root_run_id })
      : Promise.resolve({ data: [], error: null }),
    auth.supabase
      .from("qa_reviews")
      .select(
        "id,root_run_id,status,submitted_by,manager_name,submitted_at,reviewed_at,certified_at,submission_note,review_note,decision_note,exceptions",
      )
      .eq("root_run_id", root_run_id)
      .order("submitted_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(20),
    root_run_id !== runId
      ? auth.supabase
          .from("execution_runs")
          .select("user_id")
          .eq("id", root_run_id)
          .maybeSingle()
      : Promise.resolve({ data: { user_id: run.data.user_id }, error: null }),
    auth.supabase
      .from("qa_jobs")
      .select("run_id")
      .eq("root_run_id", root_run_id),
    loadRunComparison(auth.supabase, {
      id: runId,
      projectId: run.data.project_id,
      parentRunId: parent_run_id,
      startedAt: run.data.started_at ?? run.data.created_at,
      status: run.data.status,
    }, Array.isArray(result?.cases) ? result.cases : undefined),
  ]);
  if (suite.error || reviewsRes.error || rootRunRes.error || chainJobsRes.error) {
    return fail("Unable to load the combined suite result.", 500);
  }
  if (comparisonRes.error) return fail("Unable to compare this run with the previous run.", 500);
  const chainRunIds = (chainJobsRes.data ?? []).map((item) => item.run_id);
  const activeChainRes =
    chainRunIds.length > 0
      ? await auth.supabase
          .from("execution_runs")
          .select("id")
          .in("id", chainRunIds)
          .in("status", ["QUEUED", "RUNNING"])
          .limit(1)
      : { data: [], error: null };
  if (activeChainRes.error) {
    return fail("Unable to verify active reruns.", 500);
  }
  const certification = summarizeRunCertifications(
    (reviewsRes.data ?? []) as RawRunReviewRow[],
  );
  return Response.json({ runId, rootRunId: root_run_id, parentRunId: parent_run_id, selection, result, progress, error,
    challenge: run.data.user_id === auth.user.id && challenge && Date.parse(challenge.expiresAt) > Date.now() ? challenge : null,
    status: run.data.status, userId: run.data.user_id,
    rootRunUserId: rootRunRes.data?.user_id ?? run.data.user_id,
    hasActiveRerun: (activeChainRes.data ?? []).length > 0,
    startedAt: run.data.started_at, completedAt: run.data.completed_at, createdAt: run.data.created_at,
    classifications: Object.fromEntries((classifications.data ?? []).map(row => [row.case_id, row.category])),
    overrides,
    suite: suite.data ?? [],
    certification,
    comparison: comparisonRes.comparison,
  }, { headers });
}

export async function POST(request: Request, { params }: Context) {
  const auth = await requireApiUser();
  if (!auth.ok) return auth.response;
  const { runId } = await params;
  if (!isValidUuid(runId)) return fail("Run not found.", 404);
  const body: unknown = await request.json().catch(() => null);
  if (!isRecord(body)) return fail("Invalid run action.", 400);
  if (body.action === "cancel") {
    return cancelExecutionRun(auth.supabase, { target: runId });
  } else if (body.action === "2fa") {
    if (typeof body.challengeId !== "string" || !isValidUuid(body.challengeId)) return fail("Invalid verification challenge.", 400);
    const code = typeof body.code === "string" ? body.code.trim() : "";
    if (body.cancel !== true && (!code || code.length > 64 || /[\r\n]/.test(code))) return fail("Enter a valid verification code.", 400);
    const payload = JSON.stringify({ challengeId: body.challengeId, ...(body.cancel === true ? { cancelled: true } : { code }) });
    const encrypted = sealResponse(payload, getSupabaseServerConfig().secretKey, `${runId}:${body.challengeId}`);
    const { data, error } = await createSupabaseAdminClient().rpc("qa_store_response", { job: runId, actor: auth.user.id, challenge_id: body.challengeId, encrypted });
    if (error) return fail("Unable to submit the verification response.", 500);
    if (!data) return fail("This verification challenge has expired or already has a response.", 409);
  } else if (body.action === "classify") {
    if (typeof body.caseId !== "string" || !isValidUuid(body.caseId) || !failureCategories.some(category => category === body.category)) return fail("Select a valid failure category.", 400);
    const { error } = await auth.supabase.rpc("qa_classify_failure", { job: runId, target: body.caseId, classification: body.category });
    if (error) return fail("Unable to classify this failure.", error.code === "42501" ? 403 : 500);
  } else if (body.action === "override") {
    if (typeof body.caseId !== "string" || !isValidUuid(body.caseId)) {
      return fail("Select a valid test case to override.", 400);
    }
    let parsedOverride: ReturnType<typeof validateVerdictOverrideInput>;
    try {
      parsedOverride = validateVerdictOverrideInput({
        overrideStatus: body.overrideStatus,
        reason: body.reason,
      });
    } catch (error) {
      return fail(error instanceof Error ? error.message : "Provide a valid override verdict and reason.", 400);
    }
    const { data, error } = await auth.supabase.rpc("qa_override_verdict", {
      job: runId,
      target: body.caseId,
      next_status: parsedOverride.overrideStatus,
      override_reason: parsedOverride.reason,
    });
    if (error?.code === "42501") return fail(error.message, 403);
    if (error?.code === "22023") return fail(error.message, 400);
    if (error?.code === "P0002") return fail(error.message, 404);
    if (error?.code === "PGRST202" || error?.code === "42883" || error?.code === "42P01") {
      return fail("Database migration required: apply supabase/migrations/20261222000001_aiv06_audited_thresholds_and_overrides.sql before saving QA overrides.", 503);
    }
    if (error) return fail("Unable to save the QA verdict override.", 500);
    return Response.json({ ok: true, override: data }, { headers });
  } else if (body.action === "clear_override") {
    if (typeof body.caseId !== "string" || !isValidUuid(body.caseId)) {
      return fail("Select a valid test case.", 400);
    }
    const { error } = await auth.supabase.rpc("qa_clear_verdict_override", {
      job: runId,
      target: body.caseId,
    });
    if (error?.code === "42501") return fail(error.message, 403);
    if (error?.code === "PGRST202" || error?.code === "42883" || error?.code === "42P01") {
      return fail("Database migration required: apply supabase/migrations/20261222000001_aiv06_audited_thresholds_and_overrides.sql.", 503);
    }
    if (error) return fail("Unable to clear the QA verdict override.", 500);
  } else {
    return fail("Unsupported run action.", 400);
  }
  return Response.json({ ok: true }, { headers });
}
