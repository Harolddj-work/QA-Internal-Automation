import { requireApiUser } from "@/infrastructure/supabase/require-api-user";
import { isValidUuid } from "@/infrastructure/supabase/api-auth-core";
import { loadRunComparison } from "@/modules/automation/services/previous-qa-run";
import {
  buildRunReportModel,
  formatRunReportFileName,
} from "@/modules/automation/services/run-report";
import { buildRunReportExcelBuffer } from "@/modules/automation/services/run-report-excel";
import type { QaCaseSnapshot, QaThresholdConfig, QaVerdictOverride } from "../../../../../../../apps/worker/src/qa/contracts";
import type { QaResultCase, QaRun } from "@/modules/reviews/services/qa-workflow";
import {
  summarizeRunCertifications,
  type RawRunReviewRow,
} from "@/modules/reviews/services/run-certification";

export const runtime = "nodejs";

const headers = { "Cache-Control": "private, no-store" };
const EXCEL_MIME =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

function fail(error: string, status: number): Response {
  return Response.json({ error }, { status, headers });
}

interface RouteContext {
  params: Promise<{ runId: string }>;
}

export async function GET(
  request: Request,
  { params }: RouteContext,
): Promise<Response> {
  const auth = await requireApiUser();
  if (!auth.ok) return auth.response;

  const { runId } = await params;
  if (!isValidUuid(runId)) return fail("Run not found.", 404);

  const url = new URL(request.url);
  const format = (url.searchParams.get("format") ?? "xlsx").toLowerCase();
  if (format !== "xlsx") {
    return fail("Unsupported export format. Use format=xlsx.", 400);
  }

  const [runRes, jobRes, classificationsRes, overridesRes] = await Promise.all([
    auth.supabase
      .from("execution_runs")
      .select("id,project_id,status,started_at,completed_at,created_at")
      .eq("id", runId)
      .maybeSingle(),
    auth.supabase
      .from("qa_jobs")
      .select("root_run_id,parent_run_id,selection,result")
      .eq("run_id", runId)
      .maybeSingle(),
    auth.supabase
      .from("qa_failure_classifications")
      .select("case_id,category")
      .eq("run_id", runId),
    auth.supabase
      .from("qa_verdict_overrides")
      .select("case_id,original_status,override_status,reason,actor_id,actor_name,updated_at")
      .eq("run_id", runId),
  ]);

  if (runRes.error || jobRes.error || classificationsRes.error) {
    return fail("Unable to load run report data.", 500);
  }
  if (overridesRes.error && overridesRes.error.code !== "42P01" && overridesRes.error.code !== "PGRST205") {
    return fail("Unable to load verdict overrides for report.", 500);
  }
  if (!runRes.data || !jobRes.data) {
    return fail("Run not found.", 404);
  }

  const rawResult = jobRes.data.result as {
    cases?: QaResultCase[];
    generatedAt?: string;
    thresholds?: QaThresholdConfig;
  } | null;

  if (!rawResult || !Array.isArray(rawResult.cases)) {
    return fail(
      "Run report is not available until execution completes with results.",
      409,
    );
  }

  const [projectRes, suiteRes, reviewsRes, comparisonRes] = await Promise.all([
    runRes.data.project_id
      ? auth.supabase
          .from("projects")
          .select("name")
          .eq("id", runRes.data.project_id)
          .maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    runRes.data.status === "COMPLETED"
      ? auth.supabase.rpc("qa_run_rollup", { root: jobRes.data.root_run_id })
      : Promise.resolve({ data: [], error: null }),
    auth.supabase
      .from("qa_reviews")
      .select(
        "id,root_run_id,status,submitted_by,manager_name,submitted_at,reviewed_at,certified_at,submission_note,review_note,decision_note,exceptions",
      )
      .eq("root_run_id", jobRes.data.root_run_id)
      .order("submitted_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(20),
    loadRunComparison(auth.supabase, {
      id: runId,
      projectId: runRes.data.project_id,
      parentRunId: jobRes.data.parent_run_id,
      startedAt: runRes.data.started_at ?? runRes.data.created_at,
      status: runRes.data.status,
    }, rawResult.cases),
  ]);

  if (projectRes.error || suiteRes.error || reviewsRes.error || comparisonRes.error) {
    return fail("Unable to assemble run report metadata.", 500);
  }

  const projectName = projectRes.data?.name ?? "QA Project";
  const classifications = Object.fromEntries(
    (classificationsRes.data ?? []).map((row) => [row.case_id, row.category]),
  );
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
  const certification = summarizeRunCertifications(
    (reviewsRes.data ?? []) as RawRunReviewRow[],
  );

  const report = buildRunReportModel({
    runId,
    rootRunId: jobRes.data.root_run_id,
    parentRunId: jobRes.data.parent_run_id,
    projectName,
    runStatus: runRes.data.status,
    startedAt: runRes.data.started_at,
    completedAt: runRes.data.completed_at,
    createdAt: runRes.data.created_at,
    generatedAt: rawResult.generatedAt ?? null,
    selection: Array.isArray(jobRes.data.selection)
      ? (jobRes.data.selection as QaCaseSnapshot[])
      : [],
    cases: rawResult.cases,
    classifications,
    overrides,
    thresholds: rawResult.thresholds ?? null,
    suite: Array.isArray(suiteRes.data)
      ? (suiteRes.data as QaRun["suite"])
      : [],
    certification: certification.latest,
    comparison: comparisonRes.comparison,
  });

  const buffer = await buildRunReportExcelBuffer(report);
  const fileName = formatRunReportFileName(runId, projectName, "xlsx");
  const encodedFileName = encodeURIComponent(fileName).replace(
    /['()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16)}`,
  );

  return new Response(new Uint8Array(buffer), {
    headers: {
      ...headers,
      "Content-Type": EXCEL_MIME,
      "Content-Disposition": `attachment; filename="${fileName}"; filename*=UTF-8''${encodedFileName}`,
    },
  });
}
