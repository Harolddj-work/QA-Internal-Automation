import type { OutcomeStatus } from "@qa/backend/contracts/qa/contracts";

export type ComparisonCategory = "New" | "Fixed" | "Still failing" | "Flaky";

export interface ComparisonCaseSummary {
  caseId: string;
  key: string;
  title: string;
  status: OutcomeStatus;
}

export interface RunComparison {
  previousRunId: string;
  comparedCases: number;
  rows: Array<
    ComparisonCaseSummary & {
      previousStatus: OutcomeStatus;
      category: ComparisonCategory;
    }
  >;
}
