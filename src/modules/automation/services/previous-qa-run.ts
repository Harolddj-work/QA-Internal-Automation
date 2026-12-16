import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { outcomeStatuses, type OutcomeStatus } from "../../../../apps/worker/src/qa/contracts.ts";
import { isRecord, type QaResultCase } from "../../reviews/services/qa-workflow.ts";
import { compareRunResults } from "./run-comparison.ts";

export async function loadRunComparison(
  supabase: SupabaseClient,
  run: {
    id: string;
    projectId: string | null;
    parentRunId: string | null;
    startedAt: string;
    status: string;
  },
  currentCases: readonly QaResultCase[] | undefined,
) {
  if (!run.projectId || run.status !== "COMPLETED" || !currentCases?.length) {
    return { comparison: null, error: null };
  }

  const candidates = supabase
    .from("execution_runs")
    .select("id, qa_job:qa_jobs!qa_jobs_run_id_fkey!inner(result)")
    .eq("project_id", run.projectId)
    .eq("status", "COMPLETED")
    .neq("id", run.id)
    .not("qa_job.result", "is", null);

  const { data, error } = await (run.parentRunId
    ? candidates.eq("id", run.parentRunId)
    : candidates.lte("completed_at", run.startedAt)
        .order("completed_at", { ascending: false })
        .order("id", { ascending: false })
  ).limit(1).maybeSingle();

  if (error || !data) return { comparison: null, error };

  const job: unknown = Array.isArray(data.qa_job) ? data.qa_job[0] : data.qa_job;
  const result = isRecord(job) ? job.result : null;
  if (!isRecord(result) || !Array.isArray(result.cases)) return { comparison: null, error: null };

  const cases: Array<{ caseId: string; status: OutcomeStatus }> = [];
  for (const item of result.cases) {
    if (!isRecord(item) || typeof item.caseId !== "string") continue;
    const status = outcomeStatuses.find((outcome) => outcome === item.status);
    if (status) cases.push({ caseId: item.caseId, status });
  }

  return { comparison: compareRunResults(currentCases, { runId: data.id, cases }), error: null };
}
