import type { ExecutionMode, RunStatus, TestOutcome } from "./automation.ts";

/**
 * Future output Excel workbook contract: `Playwright_Test_Results_<RunID>.xlsx`.
 *
 * Defined in Task 3 so import normalization preserves every field required
 * by future execution and Excel report generation tasks.
 * Never store passwords, cookies, or access tokens in exported details.
 */

export function formatExportWorkbookFileName(runId: string): string {
  const safeRunId = runId.trim().replace(/[^a-zA-Z0-9_-]+/g, "_") || "RUN";
  return `Playwright_Test_Results_${safeRunId}.xlsx`;
}

export const PLANNED_EXPORT_SHEET_NAMES = {
  runSummary: "Run Summary",
  testResults: "Test Results",
  executionDetails: "Execution Details",
} as const;

/** Sheet 1: Run Summary */
export interface RunSummarySheetRow {
  runId: string;
  runStatus: RunStatus;
  targetApplication: string;
  targetEnvironment: string;
  executionMode: ExecutionMode;
  totalTestCases: number;
  passedCount: number;
  failedCount: number;
  flakyCount: number;
  cannotRunCount: number;
  startTime: string;
  endTime: string;
  durationMs: number;
  runLevelNotes: string;
}

/** Sheet 2: Test Results (preserves all original input columns via sourceValues) */
export interface TestResultSheetRow {
  testCaseId: string;
  testCaseTitle: string;
  preconditions: string;
  testSteps: string;
  expectedResult: string;
  actualResultObservation: string;
  status: TestOutcome;
  errorDetails: string;
  durationMs: number;
  executedAt: string;
  evidenceArtifactReference: string;
  retryCount: number;
  remarks: string;
  /** Original unmapped & mapped source columns preserved for round-trip reporting */
  sourceValues: Record<string, string>;
}

/** Sheet 3: Execution Details (strictly non-sensitive configuration metadata) */
export interface ExecutionDetailsSheetRow {
  runId: string;
  executionMode: ExecutionMode;
  targetApplication: string;
  targetEnvironment: string;
  browserAndVersion?: string;
  authenticationConfigurationLabel: string;
  executionStartTime: string;
  executionEndTime: string;
  retryConfiguration: string;
  applicationVersion?: string;
  runLevelErrorsAndNotes: string;
}

export interface PlannedExportWorkbookContract {
  fileName: string;
  runSummary: RunSummarySheetRow[];
  testResults: TestResultSheetRow[];
  executionDetails: ExecutionDetailsSheetRow[];
}
