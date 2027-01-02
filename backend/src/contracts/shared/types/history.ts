import type { RunStatus, TestOutcome } from "./automation.ts";

export type HistoryExecutionMode = "REAL" | "SIMULATED";

export interface HistoryTestResult {
  id: string;
  testCaseId: string;
  testCaseTitle: string;
  expectedResult: string;
  actualObservation?: string;
  status: TestOutcome;
  durationMs?: number;
  errorDetails?: string;
  executedAt?: string;
}

export interface ExecutionHistoryRun {
  runId: string;
  runName?: string;
  sourceFileName?: string;
  startedAt?: string;
  completedAt?: string;
  durationMs?: number;
  runStatus: RunStatus;
  executionMode: HistoryExecutionMode;
  targetApplication?: string;
  targetEnvironment?: string;
  browserName?: string;
  totalTests: number;
  passedCount: number;
  failedCount: number;
  flakyCount: number;
  cannotRunCount: number;
  runNotes?: string;
  testResults?: HistoryTestResult[];
  createdAt?: string;
}

export interface HistoryFilterOptions {
  searchQuery: string;
  runStatus: "ALL" | RunStatus;
  executionMode: "ALL" | HistoryExecutionMode;
  dateFrom?: string;
  dateTo?: string;
}

export type HistorySortField =
  | "startedAt"
  | "runId"
  | "runStatus"
  | "totalTests"
  | "durationMs";

export type HistorySortDirection = "asc" | "desc";

export interface HistorySortConfig {
  field: HistorySortField;
  direction: HistorySortDirection;
}

export interface HistorySummaryMetrics {
  totalRuns: number;
  completedRuns: number;
  failedRuns: number;
  activeOrQueuedRuns: number;
  totalTestCases: number;
  simulatedRunsCount: number;
  realRunsCount: number;
}

export interface DerivedOutcomeSummary {
  totalTests: number;
  passedCount: number;
  failedCount: number;
  flakyCount: number;
  cannotRunCount: number;
  source: "test_results" | "stored_summary";
}
