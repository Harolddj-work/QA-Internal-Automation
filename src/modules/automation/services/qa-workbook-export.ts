import ExcelJS from "exceljs";
import {
  isClassifiableFailureStatus,
  normalizeFailureCategory,
  summarizeFailureClassifications,
  UNCLASSIFIED_CATEGORY,
  type ClassifiableCaseLike,
} from "./failure-classification.ts";
import {
  formatMissingEvidenceField,
  summarizeRunEvidenceCoverage,
  type FailureEvidence,
} from "./failure-evidence.ts";

export interface ExportableRunCase extends ClassifiableCaseLike {
  key: string;
  failureEvidence?: FailureEvidence | undefined;
}

const CLASSIFICATION_COLUMN_HEADER = "Failure Category";
const SUMMARY_SHEET_NAME = "Failure Classification Summary";
const EVIDENCE_SHEET_NAME = "Failure Evidence";

function normalizeHeaderCell(value: ExcelJS.CellValue): string {
  if (typeof value === "string") return value.trim().toLowerCase();
  if (value && typeof value === "object" && "text" in value && typeof value.text === "string") {
    return value.text.trim().toLowerCase();
  }
  return String(value ?? "").trim().toLowerCase();
}

function readCellText(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (typeof value === "object" && "text" in value && typeof value.text === "string") {
    return value.text.trim();
  }
  if (typeof value === "object" && "richText" in value && Array.isArray(value.richText)) {
    return value.richText.map((part) => part.text ?? "").join("").trim();
  }
  return String(value).trim();
}

/**
 * Enriches an existing execution results .xlsx workbook with:
 * 1. A "Failure Classification" column populated from current authorized classifications.
 * 2. A "Failure Classification Summary" sheet listing all 6 categories + Unclassified with counts & percentages.
 * Preserves all original worksheets, rows, columns, and execution results intact.
 */
export async function enrichWorkbookWithClassifications(
  sourceBuffer: ArrayBuffer | Uint8Array | Buffer,
  cases: readonly ExportableRunCase[],
  classifications: Readonly<Record<string, string>>,
): Promise<Uint8Array> {
  const workbook = new ExcelJS.Workbook();
  const inputBytes =
    sourceBuffer instanceof Uint8Array
      ? Buffer.from(sourceBuffer.buffer, sourceBuffer.byteOffset, sourceBuffer.byteLength)
      : Buffer.from(sourceBuffer);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await workbook.xlsx.load(inputBytes as any);

  const summary = summarizeFailureClassifications(cases, classifications, "caseId");

  const labelByCaseKey = new Map<string, string>();
  for (const item of cases) {
    if (!isClassifiableFailureStatus(item.status)) {
      labelByCaseKey.set(item.key.trim().toLowerCase(), "");
      continue;
    }
    const category = normalizeFailureCategory(classifications[item.caseId]);
    labelByCaseKey.set(
      item.key.trim().toLowerCase(),
      category ?? UNCLASSIFIED_CATEGORY,
    );
  }

  // Locate primary results worksheet (first non-summary/non-evidence sheet).
  const resultsSheet = workbook.worksheets.find(
    (ws) => ws.name !== SUMMARY_SHEET_NAME && ws.name !== EVIDENCE_SHEET_NAME,
  );

  if (resultsSheet && resultsSheet.rowCount >= 1) {
    const headerRow = resultsSheet.getRow(1);
    let caseIdCol = 1;
    let classCol = -1;
    let lastNonEmptyCol = 0;

    headerRow.eachCell({ includeEmpty: false }, (cell, colNumber) => {
      const normalized = normalizeHeaderCell(cell.value);
      if (colNumber > lastNonEmptyCol) lastNonEmptyCol = colNumber;
      if (normalized === "test case id" || normalized === "case id" || normalized === "id") {
        caseIdCol = colNumber;
      }
      if (normalized === CLASSIFICATION_COLUMN_HEADER.toLowerCase()) {
        classCol = colNumber;
      }
    });

    if (classCol === -1) {
      classCol = Math.max(1, lastNonEmptyCol + 1);
      const targetCell = headerRow.getCell(classCol);
      if (lastNonEmptyCol >= 1) {
        targetCell.style = { ...headerRow.getCell(lastNonEmptyCol).style };
      }
      targetCell.value = CLASSIFICATION_COLUMN_HEADER;
      if (!targetCell.font?.bold) {
        targetCell.font = { ...(targetCell.font ?? {}), bold: true };
      }
      const col = resultsSheet.getColumn(classCol);
      if (!col.width || col.width < 22) {
        col.width = 24;
      }
      col.hidden = false;
    }

    for (let rowNumber = 2; rowNumber <= resultsSheet.rowCount; rowNumber += 1) {
      const row = resultsSheet.getRow(rowNumber);
      const caseKey = readCellText(row.getCell(caseIdCol).value).toLowerCase();
      if (!caseKey) continue;
      if (labelByCaseKey.has(caseKey)) {
        row.getCell(classCol).value = labelByCaseKey.get(caseKey) ?? "";
      }
    }
  }

  // Replace or create the Failure Classification Summary sheet.
  const existingSummary = workbook.getWorksheet(SUMMARY_SHEET_NAME);
  if (existingSummary) {
    workbook.removeWorksheet(existingSummary.id);
  }
  const summarySheet = workbook.addWorksheet(SUMMARY_SHEET_NAME);
  const formatPct = (count: number) =>
    summary.totalFailures > 0
      ? `${Math.round((count / summary.totalFailures) * 100)}%`
      : "0%";

  summarySheet.addRow(["Metric", "Value"]);
  summarySheet.getRow(1).font = { bold: true };
  summarySheet.addRow(["Total Classification-Eligible Failures", summary.totalFailures]);
  summarySheet.addRow(["Total Classified", summary.classifiedCount]);
  summarySheet.addRow(["Total Unclassified", summary.unclassifiedCount]);
  summarySheet.addRow(["Classification Progress", `${summary.percentClassified}%`]);
  summarySheet.addRow([]);

  const tableHeaderRow = summarySheet.addRow(["Category", "Count", "Percentage"]);
  tableHeaderRow.font = { bold: true };

  for (const { category, count } of summary.categories) {
    summarySheet.addRow([category, count, formatPct(count)]);
  }
  summarySheet.addRow([
    UNCLASSIFIED_CATEGORY,
    summary.unclassifiedCount,
    formatPct(summary.unclassifiedCount),
  ]);

  summarySheet.views = [{ state: "frozen", ySplit: 1 }];
  summarySheet.getColumn(1).width = 36;
  summarySheet.getColumn(2).width = 14;
  summarySheet.getColumn(3).width = 16;

  // Replace or create the DEF-01B Failure Evidence worksheet (separate from A-N Test Cases & Classification Summary).
  const existingEvidence = workbook.getWorksheet(EVIDENCE_SHEET_NAME);
  if (existingEvidence) {
    workbook.removeWorksheet(existingEvidence.id);
  }
  const evidenceCoverage = summarizeRunEvidenceCoverage(cases);
  const evidenceSheet = workbook.addWorksheet(EVIDENCE_SHEET_NAME);
  evidenceSheet.addRow(["Metric", "Value"]);
  evidenceSheet.getRow(1).font = { bold: true };
  evidenceSheet.addRow(["Total Eligible Failures", evidenceCoverage.totalFailures]);
  evidenceSheet.addRow(["Failures with Complete Evidence", evidenceCoverage.completeEvidenceCount]);
  evidenceSheet.addRow(["Failures with Incomplete Evidence", evidenceCoverage.incompleteEvidenceCount]);
  evidenceSheet.addRow(["Evidence Coverage", `${evidenceCoverage.coveragePercent}%`]);
  evidenceSheet.addRow([]);

  const evHeader = evidenceSheet.addRow([
    "Test Case ID",
    "Status",
    "Attempt",
    "Evidence Status",
    "Failed Step",
    "Expected Result",
    "Actual Result",
    "Visual / Transcript",
    "Environment",
    "Application Build",
    "Missing Fields",
    "Capture Errors",
    "Execution Logs",
  ]);
  evHeader.font = { bold: true };

  const failureCases = cases.filter((item) => isClassifiableFailureStatus(item.status));
  if (failureCases.length === 0) {
    evidenceSheet.addRow(["No eligible failures recorded in this run."]);
  } else {
    for (const item of failureCases) {
      const ev = item.failureEvidence;
      if (!ev) {
        evidenceSheet.addRow([
          item.key,
          item.status,
          "",
          "Not recorded (historical)",
          "",
          "",
          "",
          "",
          "",
          "",
          "Structured evidence",
          "",
          "",
        ]);
        continue;
      }

      const visualSummary =
        ev.visualOrTranscript.screenshotFilenames.length > 0
          ? `Screenshots: ${ev.visualOrTranscript.screenshotFilenames.join(", ")}`
          : ev.visualOrTranscript.transcript
            ? `Transcript: ${ev.visualOrTranscript.transcript}`
            : ev.visualOrTranscript.fallbackSummary
              ? `Fallback: ${ev.visualOrTranscript.fallbackSummary}`
              : "Unavailable";

      const logLines = ev.logs
        .slice(0, 5)
        .map(
          (entry) =>
            `[${entry.level.toUpperCase()}][${entry.source}${entry.stepIndex !== undefined ? `:step ${entry.stepIndex + 1}` : ""}] ${entry.message}`,
        );
      if (ev.logs.length > 5 || ev.logsTruncated > 0) {
        const omitted = Math.max(0, ev.logs.length - 5) + ev.logsTruncated;
        logLines.push(`(+${omitted} more log entries)`);
      }

      evidenceSheet.addRow([
        item.key,
        item.status,
        ev.attempt !== null ? `Attempt ${ev.attempt}` : "Preflight / Blocked",
        ev.availability.complete ? "Complete" : "Incomplete",
        `${ev.failedStep.phase}${ev.failedStep.index !== null ? ` #${ev.failedStep.index + 1}` : ""}: ${ev.failedStep.description}`,
        ev.expectedResult ?? "",
        ev.actualResult ?? "",
        visualSummary,
        ev.environment ?? "Not configured",
        ev.applicationBuild ?? "Not configured",
        ev.availability.missingFields.map(formatMissingEvidenceField).join(", "),
        ev.availability.captureErrors.join(" | "),
        logLines.join("\n"),
      ]);
    }
  }

  evidenceSheet.views = [{ state: "frozen", ySplit: 7 }];
  const evWidths = [18, 12, 18, 22, 34, 28, 28, 32, 18, 20, 26, 28, 42];
  evWidths.forEach((width, idx) => {
    evidenceSheet.getColumn(idx + 1).width = width;
  });

  const outBuffer = await workbook.xlsx.writeBuffer();
  return new Uint8Array(outBuffer);
}
