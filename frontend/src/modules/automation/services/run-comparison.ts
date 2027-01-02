import type { OutcomeStatus } from "@qa/backend/contracts/qa/contracts";
import type { QaResultCase } from "@/shared/qa/qa-workflow";
import type { ComparisonCategory, RunComparison } from "@/shared/qa/run-comparison-types";

export type { ComparisonCategory, RunComparison } from "@/shared/qa/run-comparison-types";

type CaseOutcome = Pick<QaResultCase, "caseId" | "status">;
type ComparisonCase = Pick<QaResultCase, "caseId" | "key" | "title" | "status">;

export function compareRunResults(
  current: readonly ComparisonCase[],
  previous: { runId: string; cases: readonly CaseOutcome[] },
): RunComparison {
  const previousStatuses = new Map(previous.cases.map((item) => [item.caseId, item.status]));
  const rows: RunComparison["rows"] = [];
  let comparedCases = 0;

  for (const { caseId, key, title, status } of current) {
    const previousStatus = previousStatuses.get(caseId);
    if (!previousStatus) continue;
    comparedCases += 1;

    let category: ComparisonCategory;
    if (status === "FLAKY") category = "Flaky";
    else if (previousStatus === "FAIL" && status === "PASS") category = "Fixed";
    else if (previousStatus === "FAIL" && status === "FAIL") category = "Still failing";
    else if (previousStatus === "PASS" && status === "FAIL") category = "New";
    else continue;

    rows.push({ caseId, key, title, status, previousStatus, category });
  }

  return { previousRunId: previous.runId, comparedCases, rows };
}

export function emptyComparisonMessage(comparison: RunComparison): string {
  return comparison.comparedCases > 0
    ? "No new, fixed, still failing, or flaky cases."
    : "These runs have no test cases in common.";
}
