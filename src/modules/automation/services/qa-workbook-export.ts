import type ExcelJS from "exceljs";
import {
  AI_VALIDATION_SHEET_NAME,
  sanitizeExcelCellText,
  writeConversationTurnLogSheet,
  type ConversationTurnLogEntry,
} from "../../../../apps/worker/src/excel-update/conversation-log.ts";
import type { AttemptResult } from "../../../../apps/worker/src/execution/results.ts";
import { readWorkbook } from "../../../../apps/worker/src/pipeline/readWorkbook.ts";
import type {
  AutoFailureClassification,
  FailureClassificationOverrideRecord,
} from "../../../../apps/worker/src/qa/contracts.ts";
import {
  buildEffectiveClassificationMap,
  isClassifiableFailureStatus,
  normalizeFailureCategory,
  resolveCaseFailureClassification,
  summarizeFailureClassifications,
  UNCLASSIFIED_CATEGORY,
  type ClassifiableCaseLike,
  type ResolvedFailureClassification,
} from "./failure-classification.ts";
import {
  formatMissingEvidenceField,
  summarizeRunEvidenceCoverage,
  type FailureEvidence,
} from "./failure-evidence.ts";

export interface ExportableRunCase extends ClassifiableCaseLike {
  key: string;
  failureEvidence?: FailureEvidence | undefined;
  attempts?: readonly AttemptResult[] | undefined;
  autoFailureClassification?: AutoFailureClassification | null | undefined;
  overrideRecord?: FailureClassificationOverrideRecord | null | undefined;
}

const CLASSIFICATION_COLUMN_HEADER = "Failure Category";
const LEGACY_TURN_LOG_SHEET_NAME = "Conversation Turn Log";
export const FAILURE_CLASSIFICATION_SHEET_NAME = "Failure Classification";
const LEGACY_SUMMARY_SHEET_NAME = "Failure Classification Summary";
const EVIDENCE_SHEET_NAME = "Failure Evidence";

export const DETAILED_FAILURE_CLASSIFICATION_HEADERS = [
  "Test Case ID",
  "Attempt",
  "Execution Verdict",
  "Failed Step / Validation",
  "Effective Category",
  "Original Auto Category",
  "Classification Source",
  "System Reason",
  "Supporting Evidence",
  "QA Correction Reason",
  "Override Actor & Timestamp",
] as const;

const HEADER_FILL: ExcelJS.FillPattern = {
  type: "pattern",
  pattern: "solid",
  fgColor: { argb: "FF003D5B" },
};

const SECTION_FILL: ExcelJS.FillPattern = {
  type: "pattern",
  pattern: "solid",
  fgColor: { argb: "FFE8F1F5" },
};

const CELL_BORDER: Partial<ExcelJS.Borders> = {
  top: { style: "thin", color: { argb: "FFCBD5E1" } },
  left: { style: "thin", color: { argb: "FFCBD5E1" } },
  bottom: { style: "thin", color: { argb: "FFCBD5E1" } },
  right: { style: "thin", color: { argb: "FFCBD5E1" } },
};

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

function styleHeaderRow(row: ExcelJS.Row): void {
  row.height = 24;
  row.eachCell({ includeEmpty: true }, (cell) => {
    cell.fill = HEADER_FILL;
    cell.font = { name: "Calibri", size: 10, bold: true, color: { argb: "FFFFFFFF" } };
    cell.alignment = { wrapText: true, vertical: "middle", horizontal: "left" };
    cell.border = CELL_BORDER;
  });
}

function styleDataRow(row: ExcelJS.Row, colWidths: readonly number[]): void {
  let maxLines = 1;
  row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
    const value = cell.value;
    const isNumeric = typeof value === "number";
    cell.font = { name: "Calibri", size: 10, color: { argb: "FF0F172A" } };
    cell.alignment = {
      wrapText: true,
      vertical: "top",
      horizontal: isNumeric ? "right" : "left",
    };
    cell.border = CELL_BORDER;

    if (typeof value === "string" && value) {
      const width = Math.max(10, (colWidths[colNumber - 1] ?? 24) - 2);
      let lines = 0;
      for (const segment of value.split("\n")) {
        lines += Math.max(1, Math.ceil(segment.length / width));
      }
      if (lines > maxLines) maxLines = lines;
    }
  });
  row.height = Math.min(409, Math.max(20, maxLines * 15 + 8));
}

function formatClassificationSourceLabel(
  source: ResolvedFailureClassification["source"],
): string {
  switch (source) {
    case "auto_deterministic":
      return "Auto";
    case "auto_ai_assisted":
      return "AI";
    case "manual_override":
      return "Overridden";
    case "historical":
      return "Historical";
    case "unclassified":
      return "Unclassified";
  }
}

function resolveAttemptLabel(item: ExportableRunCase): string {
  if (item.failureEvidence) {
    return item.failureEvidence.attempt !== null
      ? `Attempt ${item.failureEvidence.attempt}`
      : "Preflight / Blocked";
  }
  const attempts = item.attempts ?? [];
  if (attempts.length > 0) {
    const failingAttempt =
      [...attempts].reverse().find((attempt) => attempt.status !== "PASS") ??
      attempts[attempts.length - 1];
    if (failingAttempt) {
      return `Attempt ${failingAttempt.attempt}`;
    }
  }
  return "Not recorded";
}

function resolveFailedStepLabel(item: ExportableRunCase): string {
  if (item.failureEvidence?.failedStep) {
    const step = item.failureEvidence.failedStep;
    const stepIndex = step.index !== null ? ` #${step.index + 1}` : "";
    return sanitizeExcelCellText(`${step.phase}${stepIndex}: ${step.description}`);
  }
  const attempts = item.attempts ?? [];
  const failingAttempt =
    [...attempts].reverse().find((attempt) => attempt.status !== "PASS") ??
    attempts[attempts.length - 1];
  if (failingAttempt) {
    const badTurn = failingAttempt.turns?.find(
      (turn) => turn.status === "FAIL" || turn.status === "ERROR" || turn.status === "REVIEW",
    );
    if (badTurn) {
      return sanitizeExcelCellText(`Turn ${badTurn.number} (${badTurn.method}): ${badTurn.explanation}`);
    }
    const badAssertion = failingAttempt.assertions?.find((a) => a.status !== "PASS");
    if (badAssertion) {
      return sanitizeExcelCellText(`Assertion #${badAssertion.index}: ${badAssertion.detail}`);
    }
    if (failingAttempt.failureReason) {
      return sanitizeExcelCellText(failingAttempt.failureReason);
    }
    if (failingAttempt.errors?.length) {
      return sanitizeExcelCellText(failingAttempt.errors[0]!);
    }
  }
  return "Not recorded";
}

function formatOverrideActorAndTimestamp(
  resolved: ResolvedFailureClassification,
): string {
  if (!resolved.isOverridden) return "Not applicable";
  const actor = resolved.overrideActorEmail || resolved.overrideActorId || "Unknown actor";
  if (resolved.overriddenAt) {
    return sanitizeExcelCellText(`${actor} (${resolved.overriddenAt})`);
  }
  return sanitizeExcelCellText(actor);
}

/**
 * Enriches an existing execution results .xlsx workbook with:
 * 1. A "Failure Category" column on the primary Test Cases worksheet populated from effective classifications.
 * 2. An "AI Validation" 19-column worksheet (only when conversational turns exist; removes empty/legacy sheets otherwise).
 * 3. A "Failure Classification" worksheet containing both summary statistics and detailed per-case classification records.
 * 4. A "Failure Evidence" worksheet preserving structured DEF-01 evidence.
 * Enforces exact worksheet order: Test Cases -> AI Validation (if chat) -> Failure Classification -> Failure Evidence.
 */
export async function enrichWorkbookWithClassifications(
  sourceBuffer: ArrayBuffer | Uint8Array | Buffer,
  cases: readonly ExportableRunCase[],
  classifications: Readonly<Record<string, string>>,
): Promise<Uint8Array> {
  const inputBytes =
    sourceBuffer instanceof Uint8Array
      ? Buffer.from(sourceBuffer.buffer, sourceBuffer.byteOffset, sourceBuffer.byteLength)
      : Buffer.from(sourceBuffer);
  const workbook = await readWorkbook(inputBytes);

  const effectiveClassifications = buildEffectiveClassificationMap(
    cases,
    classifications,
    "caseId",
  );
  const summary = summarizeFailureClassifications(
    cases,
    effectiveClassifications,
    "caseId",
  );

  const labelByCaseKey = new Map<string, string>();
  for (const item of cases) {
    if (!isClassifiableFailureStatus(item.status)) {
      labelByCaseKey.set(item.key.trim().toLowerCase(), "");
      continue;
    }
    const category = normalizeFailureCategory(effectiveClassifications[item.caseId]);
    labelByCaseKey.set(
      item.key.trim().toLowerCase(),
      category ?? UNCLASSIFIED_CATEGORY,
    );
  }

  const managedSheetNames = new Set<string>([
    AI_VALIDATION_SHEET_NAME,
    LEGACY_TURN_LOG_SHEET_NAME,
    FAILURE_CLASSIFICATION_SHEET_NAME,
    LEGACY_SUMMARY_SHEET_NAME,
    EVIDENCE_SHEET_NAME,
  ]);

  // Locate primary results worksheet (first non-managed sheet).
  const resultsSheet = workbook.worksheets.find(
    (ws) => !managedSheetNames.has(ws.name),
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

  // Rebuild "AI Validation" (19 columns) when conversational turns exist; remove stale/empty sheets otherwise.
  const turnEntries: ConversationTurnLogEntry[] = [];
  for (const item of cases) {
    for (const attempt of item.attempts ?? []) {
      for (const turn of attempt.turns ?? []) {
        turnEntries.push({
          testCaseId: item.key,
          attempt: attempt.attempt,
          turn,
          trace: attempt.conversationTrace,
        });
      }
    }
  }

  const existingLegacyTurnSheet = workbook.getWorksheet(LEGACY_TURN_LOG_SHEET_NAME);
  const existingAiValidationSheet = workbook.getWorksheet(AI_VALIDATION_SHEET_NAME);

  if (turnEntries.length > 0) {
    if (existingLegacyTurnSheet) {
      workbook.removeWorksheet(existingLegacyTurnSheet.id);
    }
    if (existingAiValidationSheet) {
      workbook.removeWorksheet(existingAiValidationSheet.id);
    }
    writeConversationTurnLogSheet(workbook, AI_VALIDATION_SHEET_NAME, turnEntries);
  } else {
    const attemptsProvided = cases.some((item) => item.attempts !== undefined);
    if (existingLegacyTurnSheet && (attemptsProvided || existingLegacyTurnSheet.rowCount <= 1)) {
      workbook.removeWorksheet(existingLegacyTurnSheet.id);
    }
    if (existingAiValidationSheet && (attemptsProvided || existingAiValidationSheet.rowCount <= 1)) {
      workbook.removeWorksheet(existingAiValidationSheet.id);
    }
  }

  // Replace or create the "Failure Classification" sheet (removing any legacy "Failure Classification Summary").
  const existingLegacySummary = workbook.getWorksheet(LEGACY_SUMMARY_SHEET_NAME);
  if (existingLegacySummary) {
    workbook.removeWorksheet(existingLegacySummary.id);
  }
  const existingClassification = workbook.getWorksheet(FAILURE_CLASSIFICATION_SHEET_NAME);
  if (existingClassification) {
    workbook.removeWorksheet(existingClassification.id);
  }

  const classificationSheet = workbook.addWorksheet(FAILURE_CLASSIFICATION_SHEET_NAME);
  const classificationColWidths = [36, 16, 18, 34, 22, 24, 20, 40, 34, 34, 32];
  classificationColWidths.forEach((width, idx) => {
    classificationSheet.getColumn(idx + 1).width = width;
  });

  const formatPct = (count: number) =>
    summary.totalFailures > 0
      ? `${Math.round((count / summary.totalFailures) * 100)}%`
      : "0%";

  const metricHeaderRow = classificationSheet.addRow(["Metric", "Value"]);
  styleHeaderRow(metricHeaderRow);
  styleDataRow(
    classificationSheet.addRow(["Total Classification-Eligible Failures", summary.totalFailures]),
    classificationColWidths,
  );
  styleDataRow(
    classificationSheet.addRow(["Total Classified", summary.classifiedCount]),
    classificationColWidths,
  );
  styleDataRow(
    classificationSheet.addRow(["Total Unclassified", summary.unclassifiedCount]),
    classificationColWidths,
  );
  styleDataRow(
    classificationSheet.addRow(["Classification Progress", `${summary.percentClassified}%`]),
    classificationColWidths,
  );
  classificationSheet.addRow([]);

  const tableHeaderRow = classificationSheet.addRow(["Category", "Count", "Percentage"]);
  styleHeaderRow(tableHeaderRow);

  for (const { category, count } of summary.categories) {
    styleDataRow(
      classificationSheet.addRow([category, count, formatPct(count)]),
      classificationColWidths,
    );
  }
  styleDataRow(
    classificationSheet.addRow([
      UNCLASSIFIED_CATEGORY,
      summary.unclassifiedCount,
      formatPct(summary.unclassifiedCount),
    ]),
    classificationColWidths,
  );

  // Detailed Failure Classifications table below the summary table
  classificationSheet.addRow([]);
  const detailSectionRow = classificationSheet.addRow(["Detailed Failure Classifications"]);
  detailSectionRow.height = 22;
  const sectionCell = detailSectionRow.getCell(1);
  sectionCell.fill = SECTION_FILL;
  sectionCell.font = { name: "Calibri", size: 11, bold: true, color: { argb: "FF003D5B" } };
  sectionCell.alignment = { vertical: "middle", horizontal: "left" };

  const detailHeaderRow = classificationSheet.addRow([...DETAILED_FAILURE_CLASSIFICATION_HEADERS]);
  styleHeaderRow(detailHeaderRow);

  const failureCases = cases.filter((item) => isClassifiableFailureStatus(item.status));
  if (failureCases.length === 0) {
    styleDataRow(
      classificationSheet.addRow(["No eligible failures recorded in this run."]),
      classificationColWidths,
    );
  } else {
    for (const item of failureCases) {
      const resolved = resolveCaseFailureClassification(
        item,
        classifications[item.caseId],
        item.overrideRecord,
      );
      const originalAutoLabel =
        resolved.originalCategory ??
        (resolved.source === "historical"
          ? "Not recorded (historical)"
          : "Not recorded");
      const systemReasonLabel = resolved.systemReason
        ? sanitizeExcelCellText(resolved.systemReason)
        : resolved.source === "historical"
          ? "Not recorded (historical)"
          : "Not recorded";
      const evidenceLabel =
        resolved.evidenceRefs.length > 0
          ? sanitizeExcelCellText(resolved.evidenceRefs.join("; "))
          : resolved.source === "historical"
            ? "Not recorded (historical)"
            : "Not recorded";
      const qaCorrectionReasonLabel = resolved.isOverridden
        ? resolved.overrideReason
          ? sanitizeExcelCellText(resolved.overrideReason)
          : "Not recorded"
        : "Not applicable";

      const detailRow = classificationSheet.addRow([
        sanitizeExcelCellText(item.key),
        resolveAttemptLabel(item),
        item.status,
        resolveFailedStepLabel(item),
        resolved.effectiveCategory,
        originalAutoLabel,
        formatClassificationSourceLabel(resolved.source),
        systemReasonLabel,
        evidenceLabel,
        qaCorrectionReasonLabel,
        formatOverrideActorAndTimestamp(resolved),
      ]);
      styleDataRow(detailRow, classificationColWidths);
    }
  }

  classificationSheet.views = [{ state: "frozen", ySplit: 1 }];

  // Replace or create the DEF-01B Failure Evidence worksheet.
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

  // Enforce exact approved worksheet order (Section 6.1):
  // 1. Test Cases (original primary sheets) -> 2. AI Validation (if chat turns exist) -> 3. Failure Classification -> 4. Failure Evidence
  const primarySheets = workbook.worksheets.filter(
    (ws) =>
      ws.name !== AI_VALIDATION_SHEET_NAME &&
      ws.name !== FAILURE_CLASSIFICATION_SHEET_NAME &&
      ws.name !== EVIDENCE_SHEET_NAME,
  );
  const orderedSheets: ExcelJS.Worksheet[] = [...primarySheets];
  const aiValidationSheet = workbook.getWorksheet(AI_VALIDATION_SHEET_NAME);
  if (aiValidationSheet) {
    orderedSheets.push(aiValidationSheet);
  }
  orderedSheets.push(classificationSheet, evidenceSheet);
  orderedSheets.forEach((ws, index) => {
    (ws as ExcelJS.Worksheet & { orderNo: number }).orderNo = index;
  });

  const outBuffer = await workbook.xlsx.writeBuffer();
  return new Uint8Array(outBuffer);
}
