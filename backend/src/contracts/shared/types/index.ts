export type {
  AuthErrorCode,
  AuthIdentifierMode,
  AuthProfile,
  AuthService,
  AuthSessionState,
  AuthUser,
  SignInCredentials,
  SignInResult,
  SignOutResult,
  UserRole,
} from "./auth.ts";

export type {
  AutomationRun,
  ExecutionMode,
  OutcomeCounts,
  RunStatus,
  TargetAuthStrategy,
  TestCase,
  TestCaseResult,
  TestOutcome,
  TestStep,
  WorkbookSummary,
  WorkbookValidationIssue,
} from "./automation.ts";

export type {
  CanonicalImportField,
  ColumnMapping,
  HeaderDetectionResult,
  HeaderRowCandidate,
  ImportedTestCase,
  ImportProcessingResult,
  ImportReadiness,
  ImportSummaryStats,
  ImportValidationIssue,
  NormalizedTestStep,
  ParsedWorkbookResult,
  ParsedWorksheetData,
  SupportedImportFormat,
  ValidationSeverity,
} from "./import.ts";

export type {
  DerivedOutcomeSummary,
  ExecutionHistoryRun,
  HistoryExecutionMode,
  HistoryFilterOptions,
  HistorySortConfig,
  HistorySortDirection,
  HistorySortField,
  HistorySummaryMetrics,
  HistoryTestResult,
} from "./history.ts";

export {
  formatExportWorkbookFileName,
  PLANNED_EXPORT_SHEET_NAMES,
} from "./report.ts";

export type {
  ExecutionDetailsSheetRow,
  PlannedExportWorkbookContract,
  RunSummarySheetRow,
  TestResultSheetRow,
} from "./report.ts";
