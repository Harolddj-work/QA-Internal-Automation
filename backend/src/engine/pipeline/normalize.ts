import type { Cell, Row, Worksheet } from "exceljs";
import type { NormalizedTestCase, PipelineIssue } from "./types.js";
import {
  isWorkbookCaseRow,
  normalizeWorkbookHeader as normalizeHeader,
  WORKBOOK_HEADER_ALIASES as HEADER_ALIASES,
} from "@qa/backend/contracts/pipeline/normalize";

export { isWorkbookCaseRow };

export interface HeaderMap {
  headerRow: number;
  columns: Partial<Record<keyof typeof HEADER_ALIASES, number>>;
  moduleColumn?: number;
}

export function cellText(cell: Cell | undefined): string | null {
  if (!cell || cell.value === null || cell.value === undefined) return null;
  const value = cell.value;
  if (typeof value === "string") return value.trim() || null;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "object" && "text" in value) {
    const text = String((value as { text?: unknown }).text ?? "").trim();
    return text || null;
  }
  if (typeof value === "object" && "result" in value) {
    const result = (value as { result?: unknown }).result;
    return result === null || result === undefined ? null : String(result).trim() || null;
  }
  if ("richText" in value && Array.isArray(value.richText)) {
    const text = value.richText.map((part) => part.text).join("").trim();
    return text || null;
  }
  return String(value).trim() || null;
}

export function findHeaderMap(worksheet: Worksheet, allowMissingIdentity = false): HeaderMap | null {
  const scanLimit = Math.min(worksheet.rowCount, 30);
  for (let rowNumber = 1; rowNumber <= scanLimit; rowNumber += 1) {
    const row = worksheet.getRow(rowNumber);
    const found: Partial<Record<keyof typeof HEADER_ALIASES, number>> = {};
    let regressionId: number | undefined;
    let moduleColumn: number | undefined;
    row.eachCell({ includeEmpty: false }, (cell, columnNumber) => {
      if (cell.isMerged && cell.master !== cell) return;
      const header = normalizeHeader(cellText(cell));
      if (header === "module") moduleColumn = columnNumber;
      if (header === "regression id") {
        regressionId = columnNumber;
        return;
      }
      for (const [field, aliases] of Object.entries(HEADER_ALIASES)) {
        if (aliases.includes(header)) {
          found[field as keyof typeof HEADER_ALIASES] = columnNumber;
        }
      }
    });
    if (!found.testCaseId && regressionId !== undefined) found.testCaseId = regressionId;
    if (found.testSteps && found.expectedOutput && (
      (found.testCaseId && found.testScenario) || (allowMissingIdentity &&
        (found.testCaseId || found.testScenario || normalizeHeader(getValue(row, found.testSteps)) === "test steps"))
    )) {
      return { headerRow: rowNumber, columns: found, ...(moduleColumn ? { moduleColumn } : {}) };
    }
  }
  return null;
}

function getValue(row: Row, column: number | undefined): string | null {
  if (!column) return null;
  const cell = row.getCell(column);
  // A heading merged across many columns must not act as data in each column.
  return cell.isMerged && cell.master.fullAddress.col !== column ? null : cellText(cell);
}

function isPassed(status: string | null): boolean {
  return (status ?? "").trim().toLowerCase() === "passed";
}

export function extractWorksheetCases(
  worksheet: Worksheet,
  headerMap: HeaderMap,
  allowMissingIdentity = false,
): NormalizedTestCase[] {
  const columns = headerMap.columns;
  const cases: NormalizedTestCase[] = [];

  for (let rowNumber = headerMap.headerRow + 1; rowNumber <= worksheet.rowCount; rowNumber += 1) {
    const row = worksheet.getRow(rowNumber);
    const testCaseId = getValue(row, columns.testCaseId) ?? "";
    const testScenario = getValue(row, columns.testScenario);
    const testSteps = getValue(row, columns.testSteps);
    const expectedOutput = getValue(row, columns.expectedOutput);
    if ((!testCaseId && !allowMissingIdentity) || !isWorkbookCaseRow(testCaseId, testScenario ?? "", testSteps ?? "", expectedOutput ?? "")) continue;

    const originalStatus = getValue(row, columns.status);
    const issues: PipelineIssue[] = [];
    const fields: Array<[string, string | null]> = [
      ["Test Case ID", testCaseId],
      ["Test Scenario", testScenario],
      ["Test Steps", testSteps],
      ["Expected Output", expectedOutput],
    ];

    for (const [field, value] of fields) {
      if (!value) {
        issues.push({
          code: "MISSING_REQUIRED_FIELD",
          field,
          message: `Missing required field: ${field}`,
        });
      }
    }

    const module = getValue(row, headerMap.moduleColumn);
    const inferredModuleChannel = /^(?:Facebook Post|Facebook Message|Facebook Messenger|Instagram|Instagram DM|Instagram Comment|Instagram Post|Email|Web Form|Web Chat|Live Chat|Messaging|Social Media)$/i.test(module ?? "") ? module : null;
    const sourceCaseId = getValue(row, columns.sourceCaseId);
    cases.push({
      sourceSheet: worksheet.name,
      sourceRow: rowNumber,
      testCaseId,
      ...(sourceCaseId ? { sourceCaseId } : {}),
      channel: getValue(row, columns.channel) ?? inferredModuleChannel,
      actorRole: getValue(row, columns.actorRole),
      testScenario,
      preCondition: getValue(row, columns.preCondition),
      testData: getValue(row, columns.testData),
      testSteps,
      expectedOutput,
      actualResult: getValue(row, columns.actualResult),
      originalStatus,
      remarks: getValue(row, columns.remarks),
      classification: isPassed(originalStatus)
        ? "SKIPPED_ALREADY_PASSED"
        : issues.length > 0
          ? "NEEDS_MANUAL_REVIEW"
          : "READY_FOR_PLANNING",
      issues,
    });
  }

  return cases;
}

export function flagWorksheetDuplicates(cases: NormalizedTestCase[]): number {
  const grouped = new Map<string, NormalizedTestCase[]>();
  for (const testCase of cases) {
    const key = testCase.testCaseId.trim().toLocaleLowerCase();
    const group = grouped.get(key) ?? [];
    group.push(testCase);
    grouped.set(key, group);
  }

  let duplicateCount = 0;
  for (const group of grouped.values()) {
    if (group.length < 2) continue;
    duplicateCount += group.length;
    for (const testCase of group) {
      testCase.issues.push({
        code: "DUPLICATE_TEST_CASE_ID",
        field: "Test Case ID",
        message: `Test Case ID '${testCase.testCaseId}' appears more than once in worksheet '${testCase.sourceSheet}'.`,
      });
      if (testCase.classification !== "SKIPPED_ALREADY_PASSED") {
        testCase.classification = "NEEDS_MANUAL_REVIEW";
      }
    }
  }
  return duplicateCount;
}
