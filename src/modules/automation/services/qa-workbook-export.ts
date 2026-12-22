import type ExcelJS from "exceljs";
import { outcomeLabels, type QaVerdictOverride } from "../../../../apps/worker/src/qa/contracts.ts";
import { readWorkbook } from "../../../../apps/worker/src/pipeline/readWorkbook.ts";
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
const OVERRIDES_SHEET_NAME = "QA Verdict Overrides";
const SKIPPED_WORKSHEET_NAMES = new Set([
  SUMMARY_SHEET_NAME.toLowerCase(),
  EVIDENCE_SHEET_NAME.toLowerCase(),
  OVERRIDES_SHEET_NAME.toLowerCase(),
  "conversation turn log",
  "faqs",
  "terms registry",
]);
const CASE_ID_HEADERS = new Set([
  "test case id",
  "testcase id",
  "test case",
  "test id",
  "case id",
  "id",
]);
const STATUS_HEADERS = new Set([
  "status",
  "test status",
  "test result",
  "result",
  "outcome",
]);
const REMARKS_HEADERS = new Set([
  "remarks",
  "notes",
  "comments",
  "qa remarks",
]);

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
  overrides: Readonly<Record<string, QaVerdictOverride>> = {},
): Promise<Uint8Array> {
  const inputBytes =
    sourceBuffer instanceof Uint8Array
      ? Buffer.from(sourceBuffer.buffer, sourceBuffer.byteOffset, sourceBuffer.byteLength)
      : Buffer.from(sourceBuffer);
  const workbook = await readWorkbook(inputBytes);

  const effectiveCases: ExportableRunCase[] = cases.map((item) => {
    const override = overrides[item.caseId];
    return override ? { ...item, status: override.overrideStatus } : item;
  });

  const summary = summarizeFailureClassifications(effectiveCases, classifications, "caseId");

  const effectiveStatusByCaseKey = new Map<string, string>();
  const labelByCaseKey = new Map<string, string>();
  const overrideByCaseKey = new Map<string, { caseKey: string; override: QaVerdictOverride }>();
  for (const item of effectiveCases) {
    const keyLower = item.key.trim().toLowerCase();
    effectiveStatusByCaseKey.set(keyLower, item.status);
    const override = overrides[item.caseId];
    if (override) {
      overrideByCaseKey.set(keyLower, { caseKey: item.key, override });
    }
    if (!isClassifiableFailureStatus(item.status)) {
      labelByCaseKey.set(keyLower, "");
      continue;
    }
    const category = normalizeFailureCategory(classifications[item.caseId]);
    labelByCaseKey.set(keyLower, category ?? UNCLASSIFIED_CATEGORY);
  }

  // Enrich every test-case results worksheet (skipping summary/evidence/overrides/log/reference sheets).
  const candidateSheets = workbook.worksheets.filter(
    (ws) => !SKIPPED_WORKSHEET_NAMES.has(ws.name.trim().toLowerCase()),
  );

  for (const resultsSheet of candidateSheets) {
    if (resultsSheet.rowCount < 1) continue;

    let headerRowNumber = 1;
    let caseIdCol = -1;
    let statusCol = -1;
    let remarksCol = -1;
    let classCol = -1;
    let lastNonEmptyCol = 0;

    const maxHeaderScan = Math.min(5, resultsSheet.rowCount);
    for (let r = 1; r <= maxHeaderScan; r += 1) {
      const probeRow = resultsSheet.getRow(r);
      let foundCaseId = -1;
      let foundStatus = -1;
      let foundRemarks = -1;
      let foundClass = -1;
      let probeLastCol = 0;
      probeRow.eachCell({ includeEmpty: false }, (cell, colNumber) => {
        const normalized = normalizeHeaderCell(cell.value);
        if (colNumber > probeLastCol) probeLastCol = colNumber;
        if (foundCaseId === -1 && CASE_ID_HEADERS.has(normalized)) {
          foundCaseId = colNumber;
        }
        if (foundStatus === -1 && STATUS_HEADERS.has(normalized)) {
          foundStatus = colNumber;
        }
        if (foundRemarks === -1 && REMARKS_HEADERS.has(normalized)) {
          foundRemarks = colNumber;
        }
        if (foundClass === -1 && normalized === CLASSIFICATION_COLUMN_HEADER.toLowerCase()) {
          foundClass = colNumber;
        }
      });
      if (foundCaseId !== -1) {
        headerRowNumber = r;
        caseIdCol = foundCaseId;
        statusCol = foundStatus;
        remarksCol = foundRemarks;
        classCol = foundClass;
        lastNonEmptyCol = probeLastCol;
        break;
      }
    }

    if (caseIdCol === -1) {
      if (resultsSheet !== candidateSheets[0]) continue;
      caseIdCol = 1;
      const fallbackHeader = resultsSheet.getRow(1);
      fallbackHeader.eachCell({ includeEmpty: false }, (cell, colNumber) => {
        const normalized = normalizeHeaderCell(cell.value);
        if (colNumber > lastNonEmptyCol) lastNonEmptyCol = colNumber;
        if (statusCol === -1 && STATUS_HEADERS.has(normalized)) statusCol = colNumber;
        if (remarksCol === -1 && REMARKS_HEADERS.has(normalized)) remarksCol = colNumber;
        if (classCol === -1 && normalized === CLASSIFICATION_COLUMN_HEADER.toLowerCase()) classCol = colNumber;
      });
    }

    const headerRow = resultsSheet.getRow(headerRowNumber);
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

    for (let rowNumber = headerRowNumber + 1; rowNumber <= resultsSheet.rowCount; rowNumber += 1) {
      const row = resultsSheet.getRow(rowNumber);
      const caseKey = readCellText(row.getCell(caseIdCol).value).toLowerCase();
      if (!caseKey) continue;
      if (labelByCaseKey.has(caseKey)) {
        row.getCell(classCol).value = labelByCaseKey.get(caseKey) ?? "";
      }
      const overrideEntry = overrideByCaseKey.get(caseKey);
      if (overrideEntry) {
        const { override } = overrideEntry;
        const origLabel = outcomeLabels[override.originalStatus] ?? override.originalStatus;
        const nextLabel = outcomeLabels[override.overrideStatus] ?? override.overrideStatus;
        if (statusCol !== -1) {
          row.getCell(statusCol).value = `${nextLabel} (QA Override)`;
        }
        if (remarksCol !== -1) {
          const existingRemarks = readCellText(row.getCell(remarksCol).value);
          const overrideNote = `QA Override (${origLabel} → ${nextLabel}) by ${override.actorName}: ${override.reason}`;
          row.getCell(remarksCol).value = existingRemarks
            ? `${overrideNote}\n${existingRemarks}`
            : overrideNote;
        }
      } else if (
        statusCol !== -1
        && effectiveStatusByCaseKey.get(caseKey) === "NEEDS_REVIEW"
        && readCellText(row.getCell(statusCol).value).toLowerCase() === "did not run"
      ) {
        row.getCell(statusCol).value = "Needs Review";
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
  const evidenceCoverage = summarizeRunEvidenceCoverage(effectiveCases);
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

  const failureCases = effectiveCases.filter((item) => isClassifiableFailureStatus(item.status));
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

  // Replace or create the AIV-06 QA Verdict Overrides sheet when overrides exist.
  const existingOverrides = workbook.getWorksheet(OVERRIDES_SHEET_NAME);
  if (existingOverrides) {
    workbook.removeWorksheet(existingOverrides.id);
  }
  if (overrideByCaseKey.size > 0) {
    const overrideSheet = workbook.addWorksheet(OVERRIDES_SHEET_NAME);
    const ovHeader = overrideSheet.addRow([
      "Test Case ID",
      "Original Verdict",
      "QA Override",
      "Override Reason",
      "Overridden By",
      "Overridden At (UTC)",
    ]);
    ovHeader.font = { bold: true };
    for (const { caseKey, override } of overrideByCaseKey.values()) {
      const added = overrideSheet.addRow([
        caseKey,
        outcomeLabels[override.originalStatus] ?? override.originalStatus,
        outcomeLabels[override.overrideStatus] ?? override.overrideStatus,
        override.reason,
        override.actorName,
        override.updatedAt,
      ]);
      added.eachCell((cell) => {
        cell.alignment = { wrapText: true, vertical: "top" };
      });
    }
    overrideSheet.views = [{ state: "frozen", ySplit: 1 }];
    [18, 18, 16, 48, 24, 26].forEach((width, idx) => {
      overrideSheet.getColumn(idx + 1).width = width;
    });
  }

  const outBuffer = await workbook.xlsx.writeBuffer();
  return new Uint8Array(outBuffer);
}
