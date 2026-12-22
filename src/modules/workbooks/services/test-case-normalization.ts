import type {
  ColumnMapping,
  ImportedTestCase,
  NormalizedTestStep,
} from "../../../shared/types/import.ts";
import type { ColumnDescriptor } from "./column-mapping.ts";
import { isWorkbookCaseRow } from "../../../../apps/worker/src/pipeline/normalize.ts";

const STEP_PREFIX_PATTERN = /^(?:step\s*\d+\s*[:.)\-]?|\d+\s*[.)\-:])\s*/i;

/**
 * Splits multiline or numbered step cells into normalized steps while preserving
 * exact wording and never inventing missing actions.
 */
export function parseTestStepsCell(
  stepsOriginal: string,
  recordId: string,
): NormalizedTestStep[] {
  const normalizedNewlines = stepsOriginal.replace(/\r\n?/g, "\n").trim();
  if (!normalizedNewlines) {
    return [];
  }

  const rawLines = normalizedNewlines
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  if (rawLines.length === 0) {
    return [];
  }

  return rawLines.map((line, index) => {
    const stripped = line.replace(STEP_PREFIX_PATTERN, "").trim();
    return {
      id: `${recordId}-step-${index + 1}`,
      order: index + 1,
      text: stripped.length > 0 ? stripped : line,
    };
  });
}

export function parseTagsCell(rawTags: string): string[] {
  if (!rawTags.trim()) {
    return [];
  }
  return rawTags
    .split(/[,;]+/)
    .map((tag) => tag.trim())
    .filter((tag) => tag.length > 0);
}

function sanitizeSheetKey(sheetName: string): string {
  return (
    sheetName
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "sheet"
  );
}

export function isRowCompletelyEmpty(row: readonly string[]): boolean {
  return row.every((cell) => cell.replace(/[\u00A0\u2007\u202F]/g, " ").trim().length === 0);
}

export interface NormalizationOutput {
  records: ImportedTestCase[];
  skippedEmptyRowCount: number;
}

/**
 * Normalizes data rows below the selected header row into canonical ImportedTestCase
 * objects while preserving every original source column value.
 */
export function normalizeImportedRecords(params: {
  sheetName: string;
  headerRowIndex: number;
  rows: readonly (readonly string[])[];
  descriptors: readonly ColumnDescriptor[];
  mapping: ColumnMapping;
  caseRowsOnly?: boolean;
}): NormalizationOutput {
  const { sheetName, headerRowIndex, rows, descriptors, mapping, caseRowsOnly } = params;
  const sheetSlug = sanitizeSheetKey(sheetName);
  const records: ImportedTestCase[] = [];
  let skippedEmptyRowCount = 0;

  const descriptorByKey = new Map<string, ColumnDescriptor>();
  for (const descriptor of descriptors) {
    descriptorByKey.set(descriptor.storageKey, descriptor);
  }

  const readMappedCell = (
    row: readonly string[],
    mappedKey: string | null,
  ): string => {
    if (!mappedKey) {
      return "";
    }
    const desc = descriptorByKey.get(mappedKey);
    if (!desc) {
      return "";
    }
    return (row[desc.index] ?? "").replace(/\r\n?/g, "\n");
  };

  for (let rowIndex = headerRowIndex + 1; rowIndex < rows.length; rowIndex += 1) {
    const row = rows[rowIndex] ?? [];
    if (isRowCompletelyEmpty(row)) {
      skippedEmptyRowCount += 1;
      continue;
    }

    const sourceRowNumber = rowIndex + 1;
    const id = `rec-${sheetSlug}-${sourceRowNumber}`;

    // Preserve every original column value, including unmapped and blank columns
    const sourceValues: Record<string, string> = {};
    for (const descriptor of descriptors) {
      sourceValues[descriptor.storageKey] = (row[descriptor.index] ?? "").replace(
        /\r\n?/g,
        "\n",
      );
    }

    const testCaseIdRaw = readMappedCell(row, mapping.testCaseId).trim();
    const titleRaw = readMappedCell(row, mapping.title).trim();
    const preconditionsRaw = readMappedCell(row, mapping.preconditions).trim();
    const stepsOriginal = readMappedCell(row, mapping.steps);
    const expectedResultRaw = readMappedCell(row, mapping.expectedResult).trim();
    if (caseRowsOnly && !isWorkbookCaseRow(testCaseIdRaw, titleRaw, stepsOriginal.trim(), expectedResultRaw)) continue;
    const testDataRaw = readMappedCell(row, mapping.testData).trim();
    const priorityRaw = readMappedCell(row, mapping.priority).trim();
    const tagsOriginalRaw = readMappedCell(row, mapping.tags).trim();

    records.push({
      id,
      sourceRowNumber,
      testCaseId: testCaseIdRaw.length > 0 ? testCaseIdRaw : undefined,
      title: titleRaw,
      preconditions: preconditionsRaw.length > 0 ? preconditionsRaw : undefined,
      steps: parseTestStepsCell(stepsOriginal, id),
      stepsOriginal,
      expectedResult: expectedResultRaw,
      testData: testDataRaw.length > 0 ? testDataRaw : undefined,
      priority: priorityRaw.length > 0 ? priorityRaw : undefined,
      tags: parseTagsCell(tagsOriginalRaw),
      tagsOriginal: tagsOriginalRaw.length > 0 ? tagsOriginalRaw : undefined,
      sourceValues,
      validationIssues: [],
      readiness: "READY_FOR_REVIEW",
    });
  }

  return { records, skippedEmptyRowCount };
}
