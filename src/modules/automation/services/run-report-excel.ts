import ExcelJS from "exceljs";
import {
  conversationTurnLabels,
  outcomeLabels,
  outcomeStatuses,
} from "../../../../apps/worker/src/qa/contracts.ts";
import { emptyComparisonMessage } from "./run-comparison.ts";
import {
  formatReportDuration,
  formatReportTimestampUtc,
  RUN_REPORT_SHEET_NAMES,
  wrapExcelCellText,
  type RunReportModel,
} from "./run-report.ts";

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

const ZEBRA_FILL: ExcelJS.FillPattern = {
  type: "pattern",
  pattern: "solid",
  fgColor: { argb: "FFF8FAFC" },
};

const CELL_BORDER: Partial<ExcelJS.Borders> = {
  top: { style: "thin", color: { argb: "FFCBD5E1" } },
  left: { style: "thin", color: { argb: "FFCBD5E1" } },
  bottom: { style: "thin", color: { argb: "FFCBD5E1" } },
  right: { style: "thin", color: { argb: "FFCBD5E1" } },
};

const MAX_EXCEL_ROW_HEIGHT = 409;

function formatShare(count: number, total: number): string {
  if (total <= 0) return "0.0%";
  return `${((count / total) * 100).toFixed(1)}%`;
}

function estimateRowHeight(
  values: ReadonlyArray<string | number>,
  columnWidths: readonly number[],
  minHeight = 20,
): number {
  let maxLines = 1;
  for (let i = 0; i < values.length; i += 1) {
    const raw = values[i];
    if (typeof raw !== "string" || !raw) continue;
    const width = Math.max(8, (columnWidths[i] ?? 20) - 2);
    let lines = 0;
    for (const segment of raw.split("\n")) {
      lines += Math.max(1, Math.ceil(segment.length / width));
    }
    if (lines > maxLines) {
      maxLines = lines;
    }
  }
  return Math.min(MAX_EXCEL_ROW_HEIGHT, Math.max(minHeight, maxLines * 15 + 8));
}

function addWrappedRow(
  sheet: ExcelJS.Worksheet,
  rawValues: ReadonlyArray<string | number>,
  columnWidths: readonly number[],
  options?: {
    bold?: boolean;
    fill?: ExcelJS.FillPattern;
    fontColor?: string;
    minHeight?: number;
    border?: boolean;
    preserveSingleLine?: boolean;
  },
): ExcelJS.Row {
  const formatted = rawValues.map((value, index) => {
    if (typeof value !== "string") return value;
    if (options?.preserveSingleLine) return value;
    // Leave 2 characters of inner cell padding so text breaks cleanly inside the cell
    const wrapLimit = Math.max(10, (columnWidths[index] ?? 24) - 2);
    return wrapExcelCellText(value, wrapLimit);
  });

  const row = sheet.addRow(formatted);
  row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
    const value = formatted[colNumber - 1];
    cell.alignment = {
      wrapText: true,
      vertical: "top",
      horizontal: typeof value === "number" ? "right" : "left",
    };
    cell.font = {
      name: "Calibri",
      size: 10,
      bold: options?.bold ?? false,
      color: options?.fontColor ? { argb: options.fontColor } : { argb: "FF0F172A" },
    };
    if (options?.fill) {
      cell.fill = options.fill;
    }
    if (options?.border !== false) {
      cell.border = CELL_BORDER;
    }
  });

  row.height = estimateRowHeight(formatted, columnWidths, options?.minHeight ?? 20);
  return row;
}

function applyOutcomeBadgeStyle(cell: ExcelJS.Cell, status: string): void {
  if (status === "PASS") {
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFECFDF3" } };
    cell.font = { name: "Calibri", size: 10, bold: true, color: { argb: "FF166534" } };
  } else if (status === "FAIL" || status === "ERROR") {
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFEF2F2" } };
    cell.font = { name: "Calibri", size: 10, bold: true, color: { argb: "FF991B1B" } };
  } else if (status === "FLAKY" || status === "BLOCKED" || status === "NEEDS_REVIEW") {
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFFFBEB" } };
    cell.font = { name: "Calibri", size: 10, bold: true, color: { argb: "FF92400E" } };
  }
}

/**
 * Generates a formatted, multi-sheet Excel workbook (.xlsx) from the canonical RunReportModel.
 * Every text cell embeds `\n` (Alt+Enter) line breaks at its column width and enables Excel's
 * native `wrapText: true` alignment with auto-calculated row heights so long values stay inside
 * their own cell and never overflow across neighboring columns.
 */
export async function buildRunReportExcelBuffer(
  report: RunReportModel,
): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "QA Automation Workbench";
  workbook.created = new Date();

  // =========================================================================
  // Sheet 1: Run Summary
  // =========================================================================
  const summaryWidths = [34, 48, 18];
  const summarySheet = workbook.addWorksheet(RUN_REPORT_SHEET_NAMES.summary);
  summarySheet.columns = summaryWidths.map((width) => ({ width }));

  const titleRow = addWrappedRow(
    summarySheet,
    ["QA Test Execution Run Report", "", ""],
    summaryWidths,
    {
      bold: true,
      fill: HEADER_FILL,
      fontColor: "FFFFFFFF",
      minHeight: 28,
      preserveSingleLine: true,
    },
  );
  titleRow.getCell(1).font = {
    name: "Calibri",
    size: 13,
    bold: true,
    color: { argb: "FFFFFFFF" },
  };
  summarySheet.mergeCells(1, 1, 1, 3);

  summarySheet.addRow([]);

  addWrappedRow(summarySheet, ["Run Information", "Value", ""], summaryWidths, {
    bold: true,
    fill: SECTION_FILL,
    fontColor: "FF003D5B",
    minHeight: 22,
    preserveSingleLine: true,
  });

  const infoRows: Array<[string, string, string]> = [
    ["Project Name", report.projectName, ""],
    ["Run ID", report.runId, ""],
    ["Root Run ID", report.rootRunId, ""],
    ["Previous Run ID", report.parentRunId ?? "None (Initial Run)", ""],
    ["Run Status", report.runStatus, ""],
    ["Started At", formatReportTimestampUtc(report.startedAt), ""],
    ["Completed At", formatReportTimestampUtc(report.completedAt), ""],
    ["Duration", formatReportDuration(report.durationMs), ""],
    [
      "Report Generated",
      formatReportTimestampUtc(report.generatedAt ?? report.completedAt),
      "",
    ],
    ...(report.thresholds
      ? [
          [
            "AI Score Thresholds",
            `Fail < ${report.thresholds.failThreshold}%, Needs Review ${report.thresholds.failThreshold}–${report.thresholds.passThreshold - 1}%, Pass ≥ ${report.thresholds.passThreshold}%`,
            "",
          ] as [string, string, string],
        ]
      : []),
    ["QA Verdict Overrides", String(report.overrideCount), ""],
  ];
  for (const row of infoRows) {
    addWrappedRow(summarySheet, row, summaryWidths);
  }

  summarySheet.addRow([]);

  addWrappedRow(
    summarySheet,
    ["Outcome Summary", "Count", "Share of Total"],
    summaryWidths,
    {
      bold: true,
      fill: SECTION_FILL,
      fontColor: "FF003D5B",
      minHeight: 22,
      preserveSingleLine: true,
    },
  );
  addWrappedRow(
    summarySheet,
    ["Total Test Cases", report.totals.totalCases, "100.0%"],
    summaryWidths,
    { bold: true },
  );
  for (const status of outcomeStatuses) {
    const row = addWrappedRow(
      summarySheet,
      [
        outcomeLabels[status],
        report.totals.counts[status],
        formatShare(report.totals.counts[status], report.totals.totalCases),
      ],
      summaryWidths,
    );
    applyOutcomeBadgeStyle(row.getCell(1), status);
  }
  addWrappedRow(
    summarySheet,
    [
      "Executed Cases (Excl. Skipped)",
      report.totals.executedCases,
      formatShare(report.totals.executedCases, report.totals.totalCases),
    ],
    summaryWidths,
  );
  addWrappedRow(
    summarySheet,
    [
      "Pass Rate (Passed / Executed)",
      `${report.totals.passRatePercent.toFixed(1)}%`,
      "",
    ],
    summaryWidths,
    { bold: true },
  );

  if (report.failureBreakdown.length > 0) {
    summarySheet.addRow([]);
    addWrappedRow(
      summarySheet,
      ["Failure Classification Breakdown", "Count", ""],
      summaryWidths,
      {
        bold: true,
        fill: SECTION_FILL,
        fontColor: "FF003D5B",
        minHeight: 22,
        preserveSingleLine: true,
      },
    );
    for (const item of report.failureBreakdown) {
      addWrappedRow(summarySheet, [item.category, item.count, ""], summaryWidths);
    }
  }

  summarySheet.addRow([]);
  addWrappedRow(summarySheet, ["QA Certification", "Value", ""], summaryWidths, {
    bold: true,
    fill: SECTION_FILL,
    fontColor: "FF003D5B",
    minHeight: 22,
    preserveSingleLine: true,
  });
  if (report.certification) {
    const cert = report.certification;
    const certRows: Array<[string, string, string]> = [
      ["Certification Decision", cert.decisionLabel, ""],
      ["Certified By", cert.certifiedByName ?? "Pending QA Manager decision", ""],
      [
        "Certification Date",
        cert.certifiedAt ? formatReportTimestampUtc(cert.certifiedAt) : "Pending",
        "",
      ],
      ["Review Reference", cert.reviewId, ""],
      ["Submitted At", formatReportTimestampUtc(cert.submittedAt), ""],
      ...(cert.exceptionCount > 0
        ? [
            [
              "Exceptions Recorded",
              String(cert.exceptionCount),
              "",
            ] as [string, string, string],
          ]
        : []),
      ...(cert.decisionNote
        ? [["Decision Notes", cert.decisionNote, ""] as [string, string, string]]
        : []),
    ];
    for (const row of certRows) {
      addWrappedRow(summarySheet, row, summaryWidths);
    }
  } else {
    addWrappedRow(
      summarySheet,
      ["Certification Decision", "Not Certified", ""],
      summaryWidths,
    );
  }

  // =========================================================================
  // Sheet 2: Test Results
  // =========================================================================
  const resultsHeader = [
    "Test Case ID",
    "Test Case Title",
    "Version",
    "Outcome",
    "Status Code",
    "Failure Classification",
    "Attempts",
    "Screenshots",
    "Matching Method",
    "Channel",
    "Actor / Role",
    "Test Input",
    "Expected Result",
    "Actual Result",
    "Remarks",
    "Verdict Score",
    "Verdict Reason",
    ...(report.overrideCount > 0
      ? ["Original Outcome", "QA Override", "Override Reason", "Overridden By"]
      : []),
  ];
  const resultsWidths = [
    16, 36, 10, 16, 14, 24, 11, 14, 18, 16, 16, 36, 42, 42, 38, 14, 46,
    ...(report.overrideCount > 0 ? [18, 16, 42, 24] : []),
  ];
  const resultsSheet = workbook.addWorksheet(RUN_REPORT_SHEET_NAMES.results);
  resultsSheet.columns = resultsWidths.map((width) => ({ width }));
  resultsSheet.views = [{ state: "frozen", ySplit: 1 }];

  addWrappedRow(resultsSheet, resultsHeader, resultsWidths, {
    bold: true,
    fill: HEADER_FILL,
    fontColor: "FFFFFFFF",
    minHeight: 24,
    preserveSingleLine: true,
  });

  report.cases.forEach((item, idx) => {
    const row = addWrappedRow(
      resultsSheet,
      [
        item.key,
        item.title,
        `v${item.version}`,
        item.statusLabel,
        item.status,
        item.classification ||
          (item.status === "PASS" || item.status === "SKIPPED"
            ? "—"
            : "Unclassified"),
        item.attemptCount,
        item.screenshotCount,
        item.matchingMethod || "—",
        item.channel || "—",
        item.actorRole || "—",
        item.testData || "—",
        item.expected || "—",
        item.actualResult || "—",
        item.remarks || "—",
        item.verdictScore !== null ? `${item.verdictScore}%` : "—",
        item.verdictReason,
        ...(report.overrideCount > 0
          ? [
              item.override ? item.originalStatusLabel : "—",
              item.override ? outcomeLabels[item.override.overrideStatus] : "—",
              item.override ? item.override.reason : "—",
              item.override ? item.override.actorName : "—",
            ]
          : []),
      ],
      resultsWidths,
      idx % 2 === 1 ? { fill: ZEBRA_FILL } : undefined,
    );
    applyOutcomeBadgeStyle(row.getCell(4), item.status);
  });

  // =========================================================================
  // Sheet 3: Execution Details (attempt-level drill-down)
  // =========================================================================
  const detailsHeader = [
    "Test Case ID",
    "Test Case Title",
    "Case Outcome",
    "Attempt #",
    "Attempt Status",
    "Actions",
    "Assertions & Checks",
    "Errors",
    "Screenshots",
  ];
  const detailsWidths = [16, 34, 16, 12, 16, 44, 52, 44, 14];
  const detailsSheet = workbook.addWorksheet(RUN_REPORT_SHEET_NAMES.details);
  detailsSheet.columns = detailsWidths.map((width) => ({ width }));
  detailsSheet.views = [{ state: "frozen", ySplit: 1 }];

  addWrappedRow(detailsSheet, detailsHeader, detailsWidths, {
    bold: true,
    fill: HEADER_FILL,
    fontColor: "FFFFFFFF",
    minHeight: 24,
    preserveSingleLine: true,
  });

  let detailIndex = 0;
  for (const item of report.cases) {
    if (item.attempts.length === 0) {
      addWrappedRow(
        detailsSheet,
        [
          item.key,
          item.title,
          item.statusLabel,
          0,
          "NO_ATTEMPT",
          "—",
          "—",
          item.remarks || "No browser attempt was made.",
          0,
        ],
        detailsWidths,
        detailIndex % 2 === 1 ? { fill: ZEBRA_FILL } : undefined,
      );
      detailIndex += 1;
      continue;
    }

    for (const attempt of item.attempts) {
      const assertionsText = attempt.assertions
        .map((assertion) => {
          const lines = [assertion.detail];
          if (assertion.method) {
            lines.push(
              assertion.score !== undefined
                ? `Method: ${assertion.method} (${assertion.score}%)`
                : `Method: ${assertion.method}`,
            );
            lines.push(`Expected: ${assertion.expected || "—"}`);
            lines.push(`Observed: ${assertion.observed || "No observation"}`);
            if (assertion.explanation && assertion.explanation !== assertion.detail) {
              lines.push(`Reason: ${assertion.explanation}`);
            }
          }
          return lines.join("\n");
        })
        .join("\n\n");

      const row = addWrappedRow(
        detailsSheet,
        [
          item.key,
          item.title,
          item.statusLabel,
          attempt.attempt,
          attempt.status,
          attempt.actions.join("\n") || "—",
          assertionsText || "—",
          attempt.errors.join("\n") || "—",
          attempt.screenshotCount,
        ],
        detailsWidths,
        detailIndex % 2 === 1 ? { fill: ZEBRA_FILL } : undefined,
      );
      applyOutcomeBadgeStyle(row.getCell(5), attempt.status);
      detailIndex += 1;
    }
  }

  if (report.cases.some((item) => item.attempts.some((attempt) => attempt.turns?.length))) {
    const sheet = workbook.addWorksheet(RUN_REPORT_SHEET_NAMES.turns);
    const widths = [18, 10, 8, 32, 38, 38, 14, 10, 23, 52];
    sheet.columns = widths.map((width) => ({ width }));
    sheet.views = [{ state: "frozen", ySplit: 1 }];
    addWrappedRow(sheet, ["Test Case ID", "Attempt", "Turn", "Input", "Expected", "Actual", "Method", "Score", "Check result", "Explanation"], widths, {
      bold: true, fill: HEADER_FILL, fontColor: "FFFFFFFF",
    });
    for (const item of report.cases) {
      for (const attempt of item.attempts) {
        for (const turn of attempt.turns ?? []) {
          addWrappedRow(sheet, [
            item.key,
            attempt.attempt,
            turn.number,
            turn.input,
            turn.expected.join("\n"),
            turn.actual ?? "No reply captured",
            turn.method,
            turn.score !== undefined ? `${turn.score}%` : "—",
            conversationTurnLabels[turn.status],
            turn.explanation,
          ], widths);
        }
      }
    }
  }

  if (report.overrides.length > 0) {
    const overrideSheet = workbook.addWorksheet(RUN_REPORT_SHEET_NAMES.overrides);
    const widths = [16, 34, 18, 16, 12, 48, 24, 22];
    overrideSheet.columns = widths.map((width) => ({ width }));
    overrideSheet.views = [{ state: "frozen", ySplit: 1 }];
    addWrappedRow(
      overrideSheet,
      ["Test Case ID", "Test Case Title", "Original Verdict", "QA Override", "Score", "Override Reason", "Overridden By", "Overridden At (UTC)"],
      widths,
      { bold: true, fill: HEADER_FILL, fontColor: "FFFFFFFF", minHeight: 24, preserveSingleLine: true },
    );
    report.overrides.forEach((entry, idx) => {
      const row = addWrappedRow(
        overrideSheet,
        [
          entry.key,
          entry.title,
          entry.originalStatusLabel,
          entry.overrideStatusLabel,
          entry.verdictScore !== null ? `${entry.verdictScore}%` : "—",
          entry.reason,
          entry.actorName,
          formatReportTimestampUtc(entry.updatedAt),
        ],
        widths,
        idx % 2 === 1 ? { fill: ZEBRA_FILL } : undefined,
      );
      applyOutcomeBadgeStyle(row.getCell(4), entry.overrideStatus);
    });
  }

  if (report.comparison) {
    const comparison = report.comparison;
    const sheet = workbook.addWorksheet(RUN_REPORT_SHEET_NAMES.comparison);
    const widths = [22, 42, 20, 20, 20];
    sheet.columns = widths.map((width) => ({ width }));
    addWrappedRow(sheet, ["Previous Run ID", comparison.previousRunId], widths);
    addWrappedRow(sheet, ["Shared Cases", comparison.comparedCases], widths);
    sheet.addRow([]);
    if (comparison.rows.length > 0) {
      addWrappedRow(sheet, ["Test Case ID", "Title", "Previous", "Current", "Category"], widths, {
        bold: true,
        fill: HEADER_FILL,
        fontColor: "FFFFFFFF",
      });
      for (const row of comparison.rows) {
        addWrappedRow(sheet, [row.key, row.title, outcomeLabels[row.previousStatus], outcomeLabels[row.status], row.category], widths);
      }
    } else {
      addWrappedRow(sheet, ["Result", emptyComparisonMessage(comparison)], widths);
    }
  }

  const output = await workbook.xlsx.writeBuffer();
  return Buffer.isBuffer(output) ? output : Buffer.from(output);
}
