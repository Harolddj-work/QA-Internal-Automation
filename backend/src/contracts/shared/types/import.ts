/**
 * Canonical types for local CSV/Excel workbook import, header detection,
 * flexible column mapping, normalization, and validation.
 *
 * Readiness classifications describe uploaded test-case completeness only;
 * they are never execution outcomes.
 */

export type SupportedImportFormat = "csv" | "xlsx" | "xls";

export type CanonicalImportField =
  | "testCaseId"
  | "title"
  | "preconditions"
  | "steps"
  | "expectedResult"
  | "testData"
  | "priority"
  | "tags";

export type ImportReadiness = "READY_FOR_REVIEW" | "INCOMPLETE" | "INVALID";

export type ValidationSeverity = "error" | "warning" | "info";

export interface ImportValidationIssue {
  id: string;
  scope: "file" | "row";
  severity: ValidationSeverity;
  code: string;
  message: string;
  remediation?: string;
  rowNumber?: number;
  recordId?: string;
  column?: string;
  field?: CanonicalImportField;
}

export interface NormalizedTestStep {
  id: string;
  order: number;
  text: string;
}

export type ColumnMapping = Record<CanonicalImportField, string | null>;

export interface HeaderRowCandidate {
  rowIndex: number;
  rowNumber: number;
  headers: string[];
  score: number;
  matchedCanonicalFields: CanonicalImportField[];
}

export interface HeaderDetectionResult {
  selectedRowIndex: number;
  selectedRowNumber: number;
  confidence: "high" | "medium" | "low";
  isUncertain: boolean;
  isDefectTrackerLike: boolean;
  reason: string;
  candidates: HeaderRowCandidate[];
}

export interface ImportedTestCase {
  /** Stable local identifier for the imported record */
  id: string;
  /** 1-based row number from the source spreadsheet */
  sourceRowNumber: number;
  testCaseId?: string;
  title: string;
  preconditions?: string;
  steps: NormalizedTestStep[];
  /** Preserved original cell text for test steps, including line breaks */
  stepsOriginal: string;
  expectedResult: string;
  testData?: string;
  priority?: string;
  tags: string[];
  tagsOriginal?: string;
  /** Original source values keyed by original column header name */
  sourceValues: Record<string, string>;
  validationIssues: ImportValidationIssue[];
  readiness: ImportReadiness;
}

export interface ParsedWorksheetData {
  name: string;
  totalRawRows: number;
  rows: string[][];
  plausibleDataRows: number;
  headerDetection: HeaderDetectionResult;
}

export interface ParsedWorkbookResult {
  fileName: string;
  fileSizeBytes: number;
  format: SupportedImportFormat;
  sheetNames: string[];
  selectedSheetName: string;
  worksheets: Record<string, ParsedWorksheetData>;
  fileIssues: ImportValidationIssue[];
}

export interface ImportSummaryStats {
  totalDataRecords: number;
  readyForReviewCount: number;
  incompleteCount: number;
  invalidCount: number;
  skippedEmptyRowCount: number;
  errorCount: number;
  warningCount: number;
  infoCount: number;
}

export interface ImportProcessingResult {
  sheetName: string;
  headerRowNumber: number;
  headerRowIndex: number;
  originalHeaders: string[];
  mapping: ColumnMapping;
  needsMappingConfirmation: boolean;
  mappingConfidence: "high" | "medium" | "low";
  ambiguousFields: Partial<Record<CanonicalImportField, string[]>>;
  missingRequiredFields: CanonicalImportField[];
  isDefectTrackerLike: boolean;
  records: ImportedTestCase[];
  fileIssues: ImportValidationIssue[];
  rowIssues: ImportValidationIssue[];
  allIssues: ImportValidationIssue[];
  summary: ImportSummaryStats;
}
