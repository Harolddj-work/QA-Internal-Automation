import {
  CANONICAL_FIELD_DEFINITIONS,
  REQUIRED_CANONICAL_FIELDS,
} from "../../../shared/constants/import-constants.ts";
import type {
  CanonicalImportField,
  ColumnMapping,
  HeaderDetectionResult,
  ImportedTestCase,
  ImportReadiness,
  ImportSummaryStats,
  ImportValidationIssue,
} from "../../../shared/types/import.ts";
import {
  findDuplicateColumnAssignments,
  type HeaderAnalysis,
} from "./column-mapping.ts";

function fieldLabel(field: CanonicalImportField): string {
  return (
    CANONICAL_FIELD_DEFINITIONS.find((def) => def.field === field)?.label ??
    field
  );
}

/**
 * Evaluates file-level structural, header, and column-mapping issues.
 */
export function validateImportFileStructure(params: {
  sheetName: string;
  headerAnalysis: HeaderAnalysis;
  headerDetection: HeaderDetectionResult;
  mapping: ColumnMapping;
  ambiguousFields: Partial<Record<CanonicalImportField, string[]>>;
  missingRequiredFields: CanonicalImportField[];
  totalDataRecords: number;
}): ImportValidationIssue[] {
  const {
    headerAnalysis,
    headerDetection,
    mapping,
    ambiguousFields,
    missingRequiredFields,
    totalDataRecords,
  } = params;

  const issues: ImportValidationIssue[] = [];

  if (headerAnalysis.descriptors.length === 0) {
    issues.push({
      id: "file-no-headers",
      scope: "file",
      severity: "error",
      code: "NO_HEADERS",
      message: "No usable header columns were detected in the selected row.",
      remediation:
        "Select a different header row or upload a file containing column headings.",
    });
    return issues;
  }

  if (headerDetection.isUncertain) {
    issues.push({
      id: "file-uncertain-header-row",
      scope: "file",
      severity: "warning",
      code: "UNCERTAIN_HEADER_ROW",
      message: headerDetection.reason,
      remediation:
        "Review the detected header row selector and choose the row containing your column names.",
      rowNumber: headerDetection.selectedRowNumber,
    });
  }

  if (headerDetection.isDefectTrackerLike) {
    issues.push({
      id: "file-defect-tracker-schema",
      scope: "file",
      severity: "warning",
      code: "DEFECT_TRACKER_DETECTED",
      message:
        "This file resembles a defect tracker rather than a conventional test-case sheet. Original defect columns are preserved, and defect descriptions were not automatically converted into test steps.",
      remediation:
        "Map the appropriate columns to Test Case Title, Test Steps, and Expected Result, or upload a workbook with executable test-case columns.",
    });
  }

  if (headerAnalysis.blankColumnNumbers.length > 0) {
    issues.push({
      id: "file-blank-headers",
      scope: "file",
      severity: "warning",
      code: "BLANK_HEADERS",
      message: `Blank column header${headerAnalysis.blankColumnNumbers.length === 1 ? "" : "s"} detected at column position ${headerAnalysis.blankColumnNumbers.join(", ")}.`,
      remediation:
        "Add descriptive column names in the source workbook; values are preserved under temporary blank-column labels.",
    });
  }

  if (headerAnalysis.duplicateHeaderNames.length > 0) {
    issues.push({
      id: "file-duplicate-headers",
      scope: "file",
      severity: "error",
      code: "DUPLICATE_HEADERS",
      message: `Duplicate column header${headerAnalysis.duplicateHeaderNames.length === 1 ? "" : "s"} detected: ${headerAnalysis.duplicateHeaderNames.join(", ")}.`,
      remediation:
        "Rename duplicate column headers in the source workbook so each column has a unique name.",
    });
  }

  const assignmentConflicts = findDuplicateColumnAssignments(mapping);
  for (const conflict of assignmentConflicts) {
    issues.push({
      id: `file-mapping-conflict-${conflict.column}`,
      scope: "file",
      severity: "error",
      code: "DUPLICATE_COLUMN_MAPPING",
      column: conflict.column,
      message: `Source column "${conflict.column}" is mapped to multiple canonical fields (${conflict.fields.map(fieldLabel).join(", ")}).`,
      remediation:
        "Assign each source column to at most one canonical test-case field.",
    });
  }

  if (missingRequiredFields.length > 0) {
    issues.push({
      id: "file-missing-required-fields",
      scope: "file",
      severity: "warning",
      code: "MISSING_REQUIRED_MAPPING",
      message: `Required test-case mapping${missingRequiredFields.length === 1 ? " is" : "s are"} missing: ${missingRequiredFields.map(fieldLabel).join(", ")}.`,
      remediation:
        "Use the Column Mapping panel to select matching source columns or add these columns to your workbook.",
    });
  }

  for (const [field, candidates] of Object.entries(ambiguousFields) as Array<
    [CanonicalImportField, string[]]
  >) {
    if (candidates.length === 0) {
      continue;
    }
    issues.push({
      id: `file-ambiguous-${field}`,
      scope: "file",
      severity: "warning",
      code: "AMBIGUOUS_COLUMN_MAPPING",
      field,
      message: `Column mapping for ${fieldLabel(field)} is ambiguous (candidate${candidates.length === 1 ? "" : "s"}: ${candidates.join(", ")}).`,
      remediation: `Confirm or update the ${fieldLabel(field)} mapping in the Column Mapping panel.`,
    });
  }

  if (totalDataRecords === 0) {
    issues.push({
      id: "file-no-data-rows",
      scope: "file",
      severity: "error",
      code: "NO_DATA_ROWS",
      message: "The selected worksheet contains headers but no non-empty data rows.",
      remediation:
        "Verify the selected header row or upload a workbook containing at least one test-case row.",
    });
  }

  return issues;
}

/**
 * Evaluates row-level completeness, missing required values, and duplicate IDs.
 * Mutates a cloned list cleanly and returns row issues + aggregate summary counts.
 */
export function validateImportedRecords(params: {
  sheetName?: string;
  records: readonly ImportedTestCase[];
  mapping: ColumnMapping;
  fileIssues: readonly ImportValidationIssue[];
  skippedEmptyRowCount: number;
}): {
  records: ImportedTestCase[];
  rowIssues: ImportValidationIssue[];
  summary: ImportSummaryStats;
} {
  const { records, mapping, fileIssues, skippedEmptyRowCount } = params;
  const rowIssues: ImportValidationIssue[] = [];

  // Track duplicate non-empty Test Case IDs (case-insensitive)
  const idOccurrences = new Map<string, number[]>();
  for (const record of records) {
    if (record.testCaseId) {
      const key = record.testCaseId.trim().toLowerCase();
      const rows = idOccurrences.get(key) ?? [];
      rows.push(record.sourceRowNumber);
      idOccurrences.set(key, rows);
    }
  }

  const hasMappingConflict = fileIssues.some(
    (issue) => issue.code === "DUPLICATE_COLUMN_MAPPING",
  );

  const validatedRecords: ImportedTestCase[] = records.map((record) => {
    const issuesForRecord: ImportValidationIssue[] = [];
    const hasTitle = record.title.trim().length > 0;
    const hasSteps = record.steps.length > 0;
    const hasExpected = record.expectedResult.trim().length > 0;
    const hasTestCaseId = Boolean(record.testCaseId?.trim());

    if (!hasTestCaseId && mapping.testCaseId !== null) {
      issuesForRecord.push({
        id: `${record.id}-missing-id`,
        scope: "row",
        severity: "warning",
        code: "MISSING_TEST_CASE_ID",
        rowNumber: record.sourceRowNumber,
        recordId: record.id,
        field: "testCaseId",
        message: `Row ${record.sourceRowNumber}: Test Case ID is blank.`,
        remediation:
          "Add a unique Test Case ID so results can be tracked across runs.",
      });
    }

    if (!hasTitle) {
      issuesForRecord.push({
        id: `${record.id}-missing-title`,
        scope: "row",
        severity: "warning",
        code: "MISSING_TITLE",
        rowNumber: record.sourceRowNumber,
        recordId: record.id,
        field: "title",
        message: `Row ${record.sourceRowNumber}: Test Case Title is missing.`,
        remediation: "Provide a clear scenario or title for this record.",
      });
    }

    if (!hasSteps) {
      issuesForRecord.push({
        id: `${record.id}-missing-steps`,
        scope: "row",
        severity: "warning",
        code: "MISSING_STEPS",
        rowNumber: record.sourceRowNumber,
        recordId: record.id,
        field: "steps",
        message: `Row ${record.sourceRowNumber}: Test Steps are missing.`,
        remediation:
          "Add step-by-step browser instructions or verify the Test Steps column mapping.",
      });
    }

    if (!hasExpected) {
      issuesForRecord.push({
        id: `${record.id}-missing-expected`,
        scope: "row",
        severity: "warning",
        code: "MISSING_EXPECTED_RESULT",
        rowNumber: record.sourceRowNumber,
        recordId: record.id,
        field: "expectedResult",
        message: `Row ${record.sourceRowNumber}: Expected Result is missing.`,
        remediation:
          "Specify the expected browser outcome or verify the Expected Result column mapping.",
      });
    }

    if (record.testCaseId) {
      const key = record.testCaseId.trim().toLowerCase();
      const matchingRows = idOccurrences.get(key) ?? [];
      if (matchingRows.length > 1) {
        issuesForRecord.push({
          id: `${record.id}-duplicate-id`,
          scope: "row",
          severity: "error",
          code: "DUPLICATE_TEST_CASE_ID",
          rowNumber: record.sourceRowNumber,
          recordId: record.id,
          field: "testCaseId",
          message: `Row ${record.sourceRowNumber} in "${params.sheetName ?? "worksheet"}": Duplicate Test Case ID "${record.testCaseId}" (also found on row${matchingRows.length > 2 ? "s" : ""} ${matchingRows.filter((r) => r !== record.sourceRowNumber).join(", ")}).`,
          remediation:
            "Ensure each test case has a unique identifier; both records remain preserved for review.",
        });
      }
    }

    let readiness: ImportReadiness;
    if (hasMappingConflict || (!hasTitle && !hasSteps && !hasExpected)) {
      readiness = "INVALID";
      if (!hasTitle && !hasSteps && !hasExpected) {
        issuesForRecord.push({
          id: `${record.id}-invalid-unmapped`,
          scope: "row",
          severity: "error",
          code: "UNUSABLE_TEST_CASE_RECORD",
          rowNumber: record.sourceRowNumber,
          recordId: record.id,
          message: `Row ${record.sourceRowNumber}: None of the required test-case fields (Title, Test Steps, Expected Result) contain usable data.`,
          remediation:
            "Check the column mappings or add required test-case fields to this row.",
        });
      }
    } else if (!hasTitle || !hasSteps || !hasExpected) {
      readiness = "INCOMPLETE";
    } else {
      readiness = "READY_FOR_REVIEW";
    }

    rowIssues.push(...issuesForRecord);

    return {
      ...record,
      validationIssues: issuesForRecord,
      readiness,
    };
  });

  const allIssues = [...fileIssues, ...rowIssues];
  const readyForReviewCount = validatedRecords.filter(
    (r) => r.readiness === "READY_FOR_REVIEW",
  ).length;
  const incompleteCount = validatedRecords.filter(
    (r) => r.readiness === "INCOMPLETE",
  ).length;
  const invalidCount = validatedRecords.filter(
    (r) => r.readiness === "INVALID",
  ).length;

  return {
    records: validatedRecords,
    rowIssues,
    summary: {
      totalDataRecords: validatedRecords.length,
      readyForReviewCount,
      incompleteCount,
      invalidCount,
      skippedEmptyRowCount,
      errorCount: allIssues.filter((i) => i.severity === "error").length,
      warningCount: allIssues.filter((i) => i.severity === "warning").length,
      infoCount: allIssues.filter((i) => i.severity === "info").length,
    },
  };
}

export function getRequiredFieldsSummaryList(): string {
  return REQUIRED_CANONICAL_FIELDS.map(fieldLabel).join(", ");
}
