import { requireApiUser } from "@/infrastructure/supabase/require-api-user";
import { createSupabaseAdminClient } from "@/infrastructure/supabase/admin";
import { getSupabaseServerConfig } from "@/config/env";
import { isValidUuid } from "@/infrastructure/supabase/api-auth-core";
import {
  buildEffectiveClassificationMap,
  normalizeFailureCategory,
  UNCLASSIFIED_CATEGORY,
  type ClassifiableCaseLike,
} from "@/modules/automation/services/failure-classification";
import { loadRunComparison } from "@/modules/automation/services/previous-qa-run";
import { cancelExecutionRun } from "@/modules/automation/services/run-cancellation";
import {
  failureCategories,
  isRecord,
  type AutoFailureClassification,
  type FailureCategory,
  type FailureClassificationOverrideRecord,
  type QaVerdictOverride,
} from "@/modules/reviews/services/qa-workflow";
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

const CLASSIFICATION_AUDIT_ACTIONS = [
  "qa.failure_classification_overridden",
  "qa.failure_classification_reset",
] as const;

const MIN_REASON_LENGTH = 3;
const MAX_REASON_LENGTH = 500;

interface RawAuditLogRow {
  actor_id: string | null;
  action: string;
  metadata: unknown;
  created_at: string;
}

function parseClassificationAuditRows(rows: readonly RawAuditLogRow[]): {
  classificationOverrides: Record<string, FailureClassificationOverrideRecord>;
  classificationHistory: Record<string, FailureClassificationOverrideRecord[]>;
} {
  const classificationOverrides: Record<string, FailureClassificationOverrideRecord> = {};
  const classificationHistory: Record<string, FailureClassificationOverrideRecord[]> = {};

  for (const row of rows) {
    if (!isRecord(row.metadata)) continue;
    const caseId = typeof row.metadata.caseId === "string" ? row.metadata.caseId : null;
    if (!caseId || !isValidUuid(caseId)) continue;

    const action: "override" | "reset" =
      row.action === "qa.failure_classification_reset" ? "reset" : "override";
    const originalRaw =
      typeof row.metadata.originalCategory === "string"
        ? row.metadata.originalCategory
        : null;
    const originalCategory: FailureCategory | typeof UNCLASSIFIED_CATEGORY =
      normalizeFailureCategory(originalRaw) ?? UNCLASSIFIED_CATEGORY;

    const effectiveCategory =
      normalizeFailureCategory(
        typeof row.metadata.effectiveCategory === "string"
          ? row.metadata.effectiveCategory
          : null,
      ) ??
      normalizeFailureCategory(originalRaw) ??
      normalizeFailureCategory(
        typeof row.metadata.previousCategory === "string"
          ? row.metadata.previousCategory
          : null,
      );

    if (!effectiveCategory) continue;

    const reason =
      typeof row.metadata.reason === "string" ? row.metadata.reason : "";
    const actorEmail =
      typeof row.metadata.actorEmail === "string" && row.metadata.actorEmail.trim()
        ? row.metadata.actorEmail.trim()
        : undefined;
    const updatedAt =
      typeof row.metadata.updatedAt === "string" && row.metadata.updatedAt.trim()
        ? row.metadata.updatedAt.trim()
        : row.created_at;

    const record: FailureClassificationOverrideRecord = {
      effectiveCategory,
      originalCategory,
      source: action === "reset" ? "auto_deterministic" : "manual_override",
      reason,
      actorId: row.actor_id ?? "",
      ...(actorEmail ? { actorEmail } : {}),
      updatedAt,
      action,
    };

    if (!classificationHistory[caseId]) {
      classificationHistory[caseId] = [];
    }
    classificationHistory[caseId].push(record);

    // Rows are ordered newest-first, so the first seen entry per caseId is latest.
    if (!classificationOverrides[caseId]) {
      classificationOverrides[caseId] = record;
    }
  }

  return { classificationOverrides, classificationHistory };
}

function findResultCaseAutoClassification(
  result: unknown,
  caseId: string,
): { found: boolean; autoCategory: FailureCategory | typeof UNCLASSIFIED_CATEGORY | null } {
  if (!isRecord(result) || !Array.isArray(result.cases)) {
    return { found: false, autoCategory: null };
  }
  for (const entry of result.cases) {
    if (!isRecord(entry) || entry.caseId !== caseId) continue;
    const auto = isRecord(entry.autoFailureClassification)
      ? (entry.autoFailureClassification as unknown as AutoFailureClassification)
      : null;
    if (!auto) return { found: true, autoCategory: null };
    return {
      found: true,
      autoCategory: normalizeFailureCategory(auto.category) ?? UNCLASSIFIED_CATEGORY,
    };
  }
  return { found: false, autoCategory: null };
}

async function isRunCertified(
  supabase: Awaited<ReturnType<typeof requireApiUser>> extends infer R
    ? R extends { ok: true; supabase: infer S }
      ? S
      : never
    : never,
  rootRunId: string,
): Promise<{ certified: boolean; error: boolean }> {
  const { data, error } = await supabase
    .from("qa_reviews")
    .select("id")
    .eq("root_run_id", rootRunId)
    .in("status", ["certified", "certified_with_exceptions"])
    .limit(1);
  if (error) return { certified: false, error: true };
  return { certified: (data ?? []).length > 0, error: false };
}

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
  const [suite, reviewsRes, rootRunRes, chainJobsRes, comparisonRes, auditRes] = await Promise.all([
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
    (async () => {
      try {
        const res = await createSupabaseAdminClient()
          .from("audit_logs")
          .select("actor_id,action,metadata,created_at")
          .eq("target_id", runId)
          .in("action", [...CLASSIFICATION_AUDIT_ACTIONS])
          .order("created_at", { ascending: false })
          .limit(200);
        return res.error ? [] : ((res.data ?? []) as RawAuditLogRow[]);
      } catch {
        return [] as RawAuditLogRow[];
      }
    })(),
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
  const manualClassifications = Object.fromEntries(
    (classifications.data ?? []).map((row) => [row.case_id, row.category]),
  );
  const resultCases = Array.isArray(result?.cases)
    ? (result.cases as ClassifiableCaseLike[])
    : [];
  const effectiveClassifications = buildEffectiveClassificationMap(
    resultCases,
    manualClassifications,
  );
  const { classificationOverrides, classificationHistory } =
    parseClassificationAuditRows(auditRes);

  return Response.json({ runId, rootRunId: root_run_id, parentRunId: parent_run_id, selection, result, progress, error,
    challenge: run.data.user_id === auth.user.id && challenge && Date.parse(challenge.expiresAt) > Date.now() ? challenge : null,
    status: run.data.status, userId: run.data.user_id,
    rootRunUserId: rootRunRes.data?.user_id ?? run.data.user_id,
    hasActiveRerun: (activeChainRes.data ?? []).length > 0,
    startedAt: run.data.started_at, completedAt: run.data.completed_at, createdAt: run.data.created_at,
    classifications: manualClassifications,
    effectiveClassifications,
    classificationOverrides,
    classificationHistory,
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
    if (typeof body.caseId !== "string" || !isValidUuid(body.caseId) || !failureCategories.some(category => category === body.category)) {
      return fail("Select a valid failure category.", 400);
    }
    const targetCategory = body.category as FailureCategory;
    const rawReason = typeof body.reason === "string" ? body.reason.trim() : "";
    if (rawReason.length > MAX_REASON_LENGTH) {
      return fail("Classification reason must be 500 characters or fewer.", 400);
    }

    const [jobRes, existingRes] = await Promise.all([
      auth.supabase.from("qa_jobs").select("root_run_id,result").eq("run_id", runId).maybeSingle(),
      auth.supabase
        .from("qa_failure_classifications")
        .select("category")
        .eq("run_id", runId)
        .eq("case_id", body.caseId)
        .maybeSingle(),
    ]);
    if (jobRes.error || existingRes.error) return fail("Unable to classify this failure.", 500);
    if (!jobRes.data) return fail("Run not found.", 404);

    const certCheck = await isRunCertified(auth.supabase, jobRes.data.root_run_id);
    if (certCheck.error) return fail("Unable to verify run certification status.", 500);
    if (certCheck.certified) {
      return fail("Certified run classifications are locked and cannot be modified.", 409);
    }

    const { autoCategory } = findResultCaseAutoClassification(jobRes.data.result, body.caseId);
    const existingManualCategory = normalizeFailureCategory(existingRes.data?.category);
    const currentEffective =
      existingManualCategory ??
      (autoCategory && autoCategory !== UNCLASSIFIED_CATEGORY ? autoCategory : null);

    if (currentEffective !== targetCategory && rawReason.length < MIN_REASON_LENGTH) {
      return fail("Provide a brief reason when changing a failure category.", 400);
    }

    const { error } = await auth.supabase.rpc("qa_classify_failure", {
      job: runId,
      target: body.caseId,
      classification: targetCategory,
    });
    if (error) return fail("Unable to classify this failure.", error.code === "42501" ? 403 : 500);

    const updatedAt = new Date().toISOString();
    try {
      await createSupabaseAdminClient().from("audit_logs").insert({
        actor_id: auth.user.id,
        action: "qa.failure_classification_overridden",
        target_type: "qa_run",
        target_id: runId,
        metadata: {
          caseId: body.caseId,
          originalCategory: autoCategory ?? UNCLASSIFIED_CATEGORY,
          previousCategory: currentEffective ?? UNCLASSIFIED_CATEGORY,
          effectiveCategory: targetCategory,
          reason: rawReason || "Manual classification applied.",
          actorEmail: auth.user.email ?? null,
          updatedAt,
        },
      });
    } catch {
      // Non-fatal: classification commit already succeeded
    }

    return Response.json(
      {
        ok: true,
        effectiveCategory: targetCategory,
        originalCategory: autoCategory,
        updatedAt,
      },
      { headers },
    );
  } else if (body.action === "bulk_classify") {
    if (
      !Array.isArray(body.caseIds)
      || body.caseIds.length < 1
      || body.caseIds.length > 200
      || !body.caseIds.every((id) => typeof id === "string" && isValidUuid(id))
      || !failureCategories.some((category) => category === body.category)
    ) {
      return fail("Select between 1 and 200 valid failed cases and a valid failure category.", 400);
    }
    const targetCaseIds = [...new Set(body.caseIds as string[])];
    const targetCategory = body.category as FailureCategory;
    const rawReason = typeof body.reason === "string" ? body.reason.trim() : "";
    if (rawReason.length < MIN_REASON_LENGTH || rawReason.length > MAX_REASON_LENGTH) {
      return fail("Provide a brief shared reason (3–500 characters) when bulk classifying failures.", 400);
    }

    const [jobRes, existingRes] = await Promise.all([
      auth.supabase.from("qa_jobs").select("root_run_id,result").eq("run_id", runId).maybeSingle(),
      auth.supabase
        .from("qa_failure_classifications")
        .select("case_id,category")
        .eq("run_id", runId)
        .in("case_id", targetCaseIds),
    ]);
    if (jobRes.error || existingRes.error) return fail("Unable to classify selected failures.", 500);
    if (!jobRes.data) return fail("Run not found.", 404);

    const certCheck = await isRunCertified(auth.supabase, jobRes.data.root_run_id);
    if (certCheck.error) return fail("Unable to verify run certification status.", 500);
    if (certCheck.certified) {
      return fail("Certified run classifications are locked and cannot be modified.", 409);
    }

    const existingByCaseId = new Map<string, FailureCategory | null>(
      (existingRes.data ?? []).map((row) => [
        String(row.case_id),
        normalizeFailureCategory(row.category),
      ]),
    );

    const updatedAt = new Date().toISOString();
    const auditRows: Array<Record<string, unknown>> = [];
    const originalCategories: Record<string, FailureCategory | typeof UNCLASSIFIED_CATEGORY> = {};
    let updatedCount = 0;

    for (const caseId of targetCaseIds) {
      const { found, autoCategory } = findResultCaseAutoClassification(jobRes.data.result, caseId);
      if (!found) continue;
      const { error } = await auth.supabase.rpc("qa_classify_failure", {
        job: runId,
        target: caseId,
        classification: targetCategory,
      });
      if (error) {
        return fail("Unable to classify one or more selected failures.", error.code === "42501" ? 403 : 500);
      }
      updatedCount += 1;
      const orig = autoCategory ?? UNCLASSIFIED_CATEGORY;
      const prev =
        existingByCaseId.get(caseId)
        ?? (autoCategory && autoCategory !== UNCLASSIFIED_CATEGORY ? autoCategory : UNCLASSIFIED_CATEGORY);
      originalCategories[caseId] = orig;
      auditRows.push({
        actor_id: auth.user.id,
        action: "qa.failure_classification_overridden",
        target_type: "qa_run",
        target_id: runId,
        metadata: {
          caseId,
          originalCategory: orig,
          previousCategory: prev,
          effectiveCategory: targetCategory,
          reason: rawReason,
          bulk: true,
          bulkCount: targetCaseIds.length,
          actorEmail: auth.user.email ?? null,
          updatedAt,
        },
      });
    }

    if (auditRows.length > 0) {
      try {
        await createSupabaseAdminClient().from("audit_logs").insert(auditRows);
      } catch {
        // Non-fatal: classifications already succeeded
      }
    }

    return Response.json(
      {
        ok: true,
        updatedCount,
        effectiveCategory: targetCategory,
        originalCategories,
        updatedAt,
      },
      { headers },
    );
  } else if (body.action === "reset_classification") {
    if (typeof body.caseId !== "string" || !isValidUuid(body.caseId)) {
      return fail("Select a valid test case.", 400);
    }
    const rawReason = typeof body.reason === "string" ? body.reason.trim() : "";
    if (rawReason.length < MIN_REASON_LENGTH || rawReason.length > MAX_REASON_LENGTH) {
      return fail("Provide a brief reason when resetting a failure classification.", 400);
    }

    const [runRes, jobRes, existingRes] = await Promise.all([
      auth.supabase.from("execution_runs").select("id,project_id").eq("id", runId).maybeSingle(),
      auth.supabase.from("qa_jobs").select("root_run_id,result").eq("run_id", runId).maybeSingle(),
      auth.supabase
        .from("qa_failure_classifications")
        .select("category")
        .eq("run_id", runId)
        .eq("case_id", body.caseId)
        .maybeSingle(),
    ]);
    if (runRes.error || jobRes.error || existingRes.error) {
      return fail("Unable to reset this failure classification.", 500);
    }
    if (!runRes.data || !jobRes.data) return fail("Run not found.", 404);

    const certCheck = await isRunCertified(auth.supabase, jobRes.data.root_run_id);
    if (certCheck.error) return fail("Unable to verify run certification status.", 500);
    if (certCheck.certified) {
      return fail("Certified run classifications are locked and cannot be modified.", 409);
    }

    const { found, autoCategory } = findResultCaseAutoClassification(jobRes.data.result, body.caseId);
    if (!found) return fail("Test case not found in this run.", 404);

    const restoredCategory = autoCategory ?? UNCLASSIFIED_CATEGORY;
    const previousCategory = normalizeFailureCategory(existingRes.data?.category) ?? restoredCategory;
    const admin = createSupabaseAdminClient();
    const { error: deleteError } = await admin
      .from("qa_failure_classifications")
      .delete()
      .eq("run_id", runId)
      .eq("case_id", body.caseId);
    if (deleteError) return fail("Unable to reset this failure classification.", 500);

    const updatedAt = new Date().toISOString();
    try {
      await admin.from("audit_logs").insert({
        actor_id: auth.user.id,
        action: "qa.failure_classification_reset",
        target_type: "qa_run",
        target_id: runId,
        metadata: {
          caseId: body.caseId,
          originalCategory: restoredCategory,
          previousCategory,
          effectiveCategory: restoredCategory,
          reason: rawReason,
          actorEmail: auth.user.email ?? null,
          updatedAt,
        },
      });
    } catch {
      // Non-fatal: reset already succeeded
    }

    return Response.json(
      {
        ok: true,
        effectiveCategory: restoredCategory,
        originalCategory: autoCategory,
        updatedAt,
      },
      { headers },
    );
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
