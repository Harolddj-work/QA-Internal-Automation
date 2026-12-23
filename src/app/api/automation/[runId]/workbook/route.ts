import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { requireApiUser } from "@/infrastructure/supabase/require-api-user";
import { isValidAutomationRunId } from "@/modules/automation/services/automation-artifacts";
import { findWorkflowRunDirectory } from "@/modules/automation/services/workflow-artifacts";
import { downloadQaWorkbookBuffer, loadQaJobCases, redirectToQaArtifact } from "@/modules/automation/services/qa-artifacts";
import {
  enrichWorkbookWithClassifications,
  type ExportableRunCase,
} from "@/modules/automation/services/qa-workbook-export";
import {
  normalizeFailureCategory,
  UNCLASSIFIED_CATEGORY,
  type FailureCategory,
} from "@/modules/automation/services/failure-classification";
import { createSupabaseAdminClient } from "@/infrastructure/supabase/admin";
import type { QaVerdictOverride } from "@/modules/reviews/services/qa-workflow";
import type { AttemptResult } from "../../../../../../apps/worker/src/execution/results";
import type {
  AutoFailureClassification,
  FailureClassificationOverrideRecord,
} from "../../../../../../apps/worker/src/qa/contracts";

export const runtime = "nodejs";

const IS_VERCEL = process.env.VERCEL === "1";
const ARTIFACT_BUCKET = "automation-artifacts";

const CLASSIFICATION_AUDIT_ACTIONS = [
  "qa.failure_classification_overridden",
  "qa.failure_classification_reset",
] as const;

interface RouteContext {
  params: Promise<{
    runId: string;
  }>;
}

interface RawAuditLogRow {
  actor_id: string | null;
  action: string;
  metadata: unknown;
  created_at: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function parseLatestClassificationOverrides(
  rows: readonly RawAuditLogRow[],
): Record<string, FailureClassificationOverrideRecord> {
  const overrides: Record<string, FailureClassificationOverrideRecord> = {};
  for (const row of rows) {
    if (!isRecord(row.metadata)) continue;
    const caseId = typeof row.metadata.caseId === "string" ? row.metadata.caseId : null;
    if (!caseId || overrides[caseId]) continue;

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

    const reason = typeof row.metadata.reason === "string" ? row.metadata.reason : "";
    const actorEmail =
      typeof row.metadata.actorEmail === "string" && row.metadata.actorEmail.trim()
        ? row.metadata.actorEmail.trim()
        : undefined;
    const updatedAt =
      typeof row.metadata.updatedAt === "string" && row.metadata.updatedAt.trim()
        ? row.metadata.updatedAt.trim()
        : row.created_at;

    overrides[caseId] = {
      effectiveCategory,
      originalCategory,
      source: action === "reset" ? "auto_deterministic" : "manual_override",
      reason,
      actorId: row.actor_id ?? "",
      ...(actorEmail ? { actorEmail } : {}),
      updatedAt,
      action,
    };
  }
  return overrides;
}

export async function GET(
  _request: Request,
  context: RouteContext
): Promise<Response> {
  const auth = await requireApiUser();

  if (!auth.ok) {
    return auth.response;
  }

  const { runId } = await context.params;

  if (!isValidAutomationRunId(runId)) {
    return Response.json(
      { error: "Workbook not found." },
      { status: 404 }
    );
  }

  const { data: run, error: runError } = await auth.supabase.from("execution_runs").select("user_id")
    .eq("id", runId).eq("status", "COMPLETED").maybeSingle();
  if (runError) return Response.json({ error: "Unable to verify workbook access." }, { status: 500 });
  if (!run) return Response.json({ error: "Workbook not found." }, { status: 404 });

  try {
    const managedDownload = await downloadQaWorkbookBuffer(runId);
    if (managedDownload) {
      const [classRes, jobRes, auditRows] = await Promise.all([
        auth.supabase
          .from("qa_failure_classifications")
          .select("case_id, category")
          .eq("run_id", runId),
        auth.supabase
          .from("qa_jobs")
          .select("result")
          .eq("run_id", runId)
          .maybeSingle(),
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

      const { data: classificationRows, error: classError } = classRes;
      if (classError && classError.code !== "PGRST205" && classError.code !== "42P01") {
        return Response.json(
          { error: "Unable to load failure classifications." },
          { status: 500 },
        );
      }

      const classifications: Record<string, string> = {};
      for (const row of classificationRows ?? []) {
        if (typeof row.case_id === "string" && typeof row.category === "string") {
          classifications[row.case_id] = row.category;
        }
      }

      const rawJobCases =
        !jobRes.error && isRecord(jobRes.data?.result) && Array.isArray(jobRes.data.result.cases)
          ? jobRes.data.result.cases
          : [];
      const jobCaseById = new Map<string, Record<string, unknown>>();
      for (const entry of rawJobCases) {
        if (isRecord(entry) && typeof entry.caseId === "string") {
          jobCaseById.set(entry.caseId, entry);
        }
      }

      const overrideRecords = parseLatestClassificationOverrides(auditRows);
      const exportableCases: ExportableRunCase[] = managedDownload.cases.map((item) => {
        const jobCase = jobCaseById.get(item.caseId);
        const attempts = Array.isArray(jobCase?.attempts)
          ? (jobCase.attempts as AttemptResult[])
          : undefined;
        const autoFailureClassification = isRecord(jobCase?.autoFailureClassification)
          ? (jobCase.autoFailureClassification as unknown as AutoFailureClassification)
          : undefined;
        const overrideRecord = overrideRecords[item.caseId];
        return {
          ...item,
          ...(attempts ? { attempts } : {}),
          ...(autoFailureClassification ? { autoFailureClassification } : {}),
          ...(overrideRecord ? { overrideRecord } : {}),
        };
      });

      const enriched = await enrichWorkbookWithClassifications(
        managedDownload.buffer,
        exportableCases,
        classifications,
      );
      return new Response(new Uint8Array(enriched), {
        headers: {
          "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "Content-Disposition": "attachment; filename=\"qa-results.xlsx\"",
          "Cache-Control": "private, no-store",
        },
      });
    }

    const managed = await redirectToQaArtifact(runId, "results.xlsx");
    if (managed) return managed;
    if (IS_VERCEL) {
      const storagePath = `${run.user_id}/${runId}/results.xlsx`;
      const { data, error } = await createSupabaseAdminClient().storage
        .from(ARTIFACT_BUCKET)
        .createSignedUrl(storagePath, 60, { download: true });

      if (error || !data) return Response.json({ error: "Workbook not found." }, { status: 404 });

      return new Response(null, {
        status: 302,
        headers: { Location: data.signedUrl, "Cache-Control": "private, no-store" },
      });
    }

    const runDirectory = await findWorkflowRunDirectory(run.user_id, runId);
    if (!runDirectory) {
      return Response.json({ error: "Workbook not found." }, { status: 404 });
    }

    const workbooks = (await readdir(runDirectory))
      .filter((name) => name.endsWith(".results.xlsx"));
    if (workbooks.length !== 1) {
      return Response.json(
        { error: "Workbook not found." },
        { status: 404 }
      );
    }

    const workbookName = workbooks[0]!;
    const rawContent = await readFile(path.join(/*turbopackIgnore: true*/ runDirectory, workbookName));
    const localCases = await loadQaJobCases(runId);
    let outputBytes: Uint8Array = new Uint8Array(rawContent);
    if (localCases.length > 0) {
      const enrichment = await loadWorkbookEnrichmentData(auth.supabase, runId);
      if (!enrichment.ok) return enrichment.response;
      outputBytes = await enrichWorkbookWithClassifications(
        rawContent,
        localCases,
        enrichment.classifications,
        enrichment.overrides,
      );
    }
    return new Response(new Uint8Array(outputBytes), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(workbookName).replace(/['()*]/g, (char) => `%${char.charCodeAt(0).toString(16)}`)}`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    if (
      (error as NodeJS.ErrnoException).code ===
      "ENOENT"
    ) {
      return Response.json(
        { error: "Workbook not found." },
        { status: 404 }
      );
    }

    throw error;
  }
}

async function loadWorkbookEnrichmentData(
  supabase: Extract<Awaited<ReturnType<typeof requireApiUser>>, { ok: true }>["supabase"],
  runId: string,
): Promise<
  | {
      ok: true;
      classifications: Record<string, string>;
      overrides: Record<string, QaVerdictOverride>;
    }
  | { ok: false; response: Response }
> {
  const [classRes, overridesRes] = await Promise.all([
    supabase
      .from("qa_failure_classifications")
      .select("case_id, category")
      .eq("run_id", runId),
    supabase
      .from("qa_verdict_overrides")
      .select("case_id, original_status, override_status, reason, actor_id, actor_name, updated_at")
      .eq("run_id", runId),
  ]);
  if (classRes.error && classRes.error.code !== "PGRST205" && classRes.error.code !== "42P01") {
    return {
      ok: false,
      response: Response.json(
        { error: "Unable to load failure classifications." },
        { status: 500 },
      ),
    };
  }
  if (overridesRes.error && overridesRes.error.code !== "PGRST205" && overridesRes.error.code !== "42P01") {
    return {
      ok: false,
      response: Response.json(
        { error: "Unable to load verdict overrides." },
        { status: 500 },
      ),
    };
  }
  const classifications: Record<string, string> = {};
  for (const row of classRes.data ?? []) {
    if (typeof row.case_id === "string" && typeof row.category === "string") {
      classifications[row.case_id] = row.category;
    }
  }
  const overrides: Record<string, QaVerdictOverride> = {};
  for (const row of overridesRes.data ?? []) {
    if (
      typeof row.case_id === "string"
      && (row.override_status === "PASS" || row.override_status === "FAIL")
    ) {
      overrides[row.case_id] = {
        caseId: row.case_id,
        originalStatus: row.original_status,
        overrideStatus: row.override_status,
        reason: row.reason,
        actorId: row.actor_id,
        actorName: row.actor_name,
        updatedAt: row.updated_at,
      };
    }
  }
  return { ok: true, classifications, overrides };
}
