import type {
  AutomationRun,
  ExecutionMode,
  TargetAuthStrategy,
  TestCase,
  WorkbookSummary,
} from "@/shared/types";

export interface StartRunRequest {
  workbookId: string;
  workbookName: string;
  targetUrl: string;
  testCases: TestCase[];
  authStrategy: TargetAuthStrategy;
}

export interface AuthConfiguration {
  strategy: TargetAuthStrategy;
  targetUrlPlaceholder: string;
  requiresInteractiveSetup: boolean;
  notes: string;
}

export interface ExecutionEnvironmentInfo {
  mode: ExecutionMode;
  isSimulated: boolean;
  workerConnected: boolean;
}

/**
 * Boundary for parsing uploaded Excel workbooks and exporting result workbooks.
 * SheetJS (`xlsx`) implementation will be wired in the upload/export tasks.
 */
export interface WorkbookService {
  parseWorkbook(file: File): Promise<WorkbookSummary>;
  exportResultsWorkbook(run: AutomationRun): Promise<Blob>;
}

/**
 * Boundary separating UI presentation from simulated or server-side Playwright execution.
 * Client components must never invoke Playwright directly in the browser.
 */
export interface ExecutionService {
  getEnvironmentInfo(): ExecutionEnvironmentInfo;
  startRun(request: StartRunRequest): Promise<AutomationRun>;
  getRunStatus(runId: string): Promise<AutomationRun | null>;
  cancelRun(runId: string): Promise<void>;
}

/**
 * Boundary for reading and filtering automation execution history.
 */
export interface RunHistoryService {
  listRuns(): Promise<AutomationRun[]>;
  getRunById(runId: string): Promise<AutomationRun | null>;
}

/**
 * Boundary for reading non-sensitive target-site authentication configuration.
 */
export interface AuthConfigService {
  getAuthConfiguration(): Promise<AuthConfiguration>;
}
