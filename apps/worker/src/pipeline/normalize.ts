import type { Cell, Row, Worksheet } from "exceljs";
import type { NormalizedTestCase, PipelineIssue } from "./types.js";

const HEADER_ALIASES: Record<string, string[]> = {
  testCaseId: ["test case id", "testcase id", "test case", "test id"],
  testScenario: ["test scenario", "scenario", "test case scenario"],
  preCondition: ["pre-condition", "pre condition", "precondition"],
  testData: ["test data", "data"],
  testSteps: ["test steps", "steps", "step"],
  expectedOutput: ["expected output", "expected result", "expected results"],
  actualResult: ["actual result", "actual results"],
  status: ["status", "test status", "test result"],
  remarks: ["remarks", "comments", "qa remarks"],
  channel: ["channel"],
  actorRole: ["actor/role", "actor / role", "actor", "role"],
};

export interface HeaderMap {
  headerRow: number;
  columns: Partial<Record<keyof typeof HEADER_ALIASES, number>>;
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

function normalizeHeader(value: string | null): string {
  return (value ?? "").toLowerCase().replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
}

export function findHeaderMap(worksheet: Worksheet): HeaderMap | null {
  const scanLimit = Math.min(worksheet.rowCount, 30);
  for (let rowNumber = 1; rowNumber <= scanLimit; rowNumber += 1) {
    const row = worksheet.getRow(rowNumber);
    const found: Partial<Record<keyof typeof HEADER_ALIASES, number>> = {};
    row.eachCell({ includeEmpty: false }, (cell, columnNumber) => {
      const header = normalizeHeader(cellText(cell));
      for (const [field, aliases] of Object.entries(HEADER_ALIASES)) {
        if (aliases.includes(header)) {
          found[field as keyof typeof HEADER_ALIASES] = columnNumber;
        }
      }
    });
    // These fields identify a real test-case table. Test Data is optional.
    if (found.testCaseId && found.testScenario && found.testSteps && found.expectedOutput) {
      return { headerRow: rowNumber, columns: found };
    }
  }
  return null;
}

function getValue(row: Row, column: number | undefined): string | null {
  return column ? cellText(row.getCell(column)) : null;
}

function isPassed(status: string | null): boolean {
  return (status ?? "").trim().toLowerCase() === "passed";
}

export function extractWorksheetCases(
  worksheet: Worksheet,
  headerMap: HeaderMap,
): NormalizedTestCase[] {
  const columns = headerMap.columns;
  const cases: NormalizedTestCase[] = [];

  for (let rowNumber = headerMap.headerRow + 1; rowNumber <= worksheet.rowCount; rowNumber += 1) {
    const row = worksheet.getRow(rowNumber);
    const testCaseId = getValue(row, columns.testCaseId);
    if (!testCaseId) continue;
    // Some Excel workbooks contain repeated header rows inside merged/hidden regions.
    if (HEADER_ALIASES.testCaseId?.includes(normalizeHeader(testCaseId)) ?? false) continue;

    const originalStatus = getValue(row, columns.status);
    const issues: PipelineIssue[] = [];
    const fields: Array<[string, string | null]> = [
      ["Test Scenario", getValue(row, columns.testScenario)],
      ["Pre-Condition", getValue(row, columns.preCondition)],
      ["Test Steps", getValue(row, columns.testSteps)],
      ["Expected Output", getValue(row, columns.expectedOutput)],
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

    cases.push({
      sourceSheet: worksheet.name,
      sourceRow: rowNumber,
      testCaseId,
      channel: getValue(row, columns.channel),
      actorRole: getValue(row, columns.actorRole),
      testScenario: getValue(row, columns.testScenario),
      preCondition: getValue(row, columns.preCondition),
      testData: getValue(row, columns.testData),
      testSteps: getValue(row, columns.testSteps),
      expectedOutput: getValue(row, columns.expectedOutput),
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
