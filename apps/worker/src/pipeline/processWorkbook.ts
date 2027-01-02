import { assertUniqueCaseIds, executableWorksheets } from "./workbook-integrity.ts";
import ExcelJS from "exceljs";
import path from "node:path";
import fs from "node:fs/promises";
import { readWorkbook } from "./readWorkbook.ts";
import { findHeaderMap, extractWorksheetCases } from "./normalize.ts";
import type { NormalizedTestCase, PipelineSummary } from "./types.js";

export const EXCLUDED_SHEET_NAMES = new Set(["faqs", "terms registry"]);
function addTitle(sheet: ExcelJS.Worksheet, title: string): void {
  sheet.mergeCells("A1:H1");
  const cell = sheet.getCell("A1");
  cell.value = title;
  cell.font = { bold: true, size: 16, color: { argb: "FFFFFFFF" } };
  cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1F4E78" } };
  cell.alignment = { vertical: "middle" };
  sheet.getRow(1).height = 26;
}

function styleHeader(row: ExcelJS.Row): void {
  row.font = { bold: true, color: { argb: "FFFFFFFF" } };
  row.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF4472C4" } };
  row.alignment = { vertical: "middle", wrapText: true };
}

function addSummarySheet(workbook: ExcelJS.Workbook, summary: PipelineSummary): void {
  const sheet = workbook.addWorksheet("Pipeline Summary");
  addTitle(sheet, "QA Automation - Data Pipeline Summary");
  const rows: Array<[string, string | number]> = [
    ["Source workbook", path.basename(summary.inputFile)],
    ["Processed at", summary.processedAt],
    ["Worksheets scanned", summary.worksheetsScanned],
    ["Worksheets excluded", summary.worksheetsExcluded.join(", ") || "None"],
    ["Worksheets containing test cases", summary.worksheetsWithTestCases.join(", ")],
    ["Total test cases", summary.totalTestCases],
    ["Skipped - already passed", summary.skippedAlreadyPassed],
    ["Ready for AI planning", summary.readyForPlanning],
    ["Needs manual review", summary.needsManualReview],
    ["Duplicate ID occurrences", summary.duplicateTestCaseIds],
  ];
  sheet.addRow([]);
  for (const row of rows) sheet.addRow(row);
  sheet.getColumn(1).width = 34;
  sheet.getColumn(2).width = 90;
  sheet.getColumn(2).alignment = { wrapText: true, vertical: "top" };
}

function addCasesSheet(workbook: ExcelJS.Workbook, cases: NormalizedTestCase[]): void {
  const sheet = workbook.addWorksheet("Processed Test Cases");
  addTitle(sheet, "Processed Test Cases (FAQs excluded)");
  const headers = [
    "Source Worksheet", "Source Row", "Test Case ID", "Channel", "Actor/Role",
    "Test Scenario", "Pre-Condition", "Test Data", "Test Steps", "Expected Output",
    "Actual Result", "Original Status", "Remarks", "Pipeline Classification", "Validation Issues",
  ];
  const header = sheet.addRow([]);
  header.values = headers;
  styleHeader(header);

  for (const item of cases) {
    sheet.addRow([
      item.sourceSheet, item.sourceRow, item.testCaseId, item.channel, item.actorRole,
      item.testScenario, item.preCondition, item.testData, item.testSteps, item.expectedOutput,
      item.actualResult, item.originalStatus, item.remarks, item.classification,
      item.issues.map((issue) => issue.message).join(" | ") || null,
    ]);
  }

  const widths = [24, 12, 20, 16, 18, 42, 42, 42, 60, 60, 45, 20, 35, 30, 65];
  widths.forEach((width, index) => { sheet.getColumn(index + 1).width = width; });
  sheet.views = [{ state: "frozen", ySplit: 2 }];
  sheet.autoFilter = { from: "A2", to: `O${Math.max(2, cases.length + 2)}` };
  sheet.eachRow((row, rowNumber) => {
    if (rowNumber <= 2) return;
    row.alignment = { vertical: "top", wrapText: true };
  });
}

function addManualReviewSheet(workbook: ExcelJS.Workbook, cases: NormalizedTestCase[]): void {
  const flagged = cases.filter((item) => item.classification === "NEEDS_MANUAL_REVIEW");
  const sheet = workbook.addWorksheet("Manual Review");
  addTitle(sheet, "Cases Requiring QA Review");
  const header = sheet.addRow([]);
  header.values = ["Source Worksheet", "Source Row", "Test Case ID", "Original Status", "Reason"];
  styleHeader(header);
  for (const item of flagged) {
    sheet.addRow([
      item.sourceSheet,
      item.sourceRow,
      item.testCaseId,
      item.originalStatus,
      item.issues.map((issue) => issue.message).join(" | "),
    ]);
  }
  [24, 12, 20, 20, 65].forEach((width, index) => { sheet.getColumn(index + 1).width = width; });
  sheet.views = [{ state: "frozen", ySplit: 2 }];
  sheet.eachRow((row, rowNumber) => {
    if (rowNumber > 2) row.alignment = { vertical: "top", wrapText: true };
  });
}

export async function processWorkbook(inputPath: string, outputPath: string): Promise<PipelineSummary> {
  const sourceWorkbook = await readWorkbook(await fs.readFile(inputPath));

  const allCases: NormalizedTestCase[] = [];
  const excludedSheets: string[] = [];
  const eligibleSheets: string[] = [];
  let worksheetsWithTestCases = 0;

  const eligible = new Set(executableWorksheets(sourceWorkbook));
  for (const worksheet of sourceWorkbook.worksheets) {
    if (!eligible.has(worksheet)) {
      excludedSheets.push(worksheet.name);
      continue;
    }

    const headerMap = findHeaderMap(worksheet);
    if (!headerMap) continue;

    eligibleSheets.push(worksheet.name);
    const cases = extractWorksheetCases(worksheet, headerMap);
    if (cases.length > 0) worksheetsWithTestCases += 1;
    allCases.push(...cases);
  }

  assertUniqueCaseIds(allCases);
  const summary: PipelineSummary = {
    inputFile: path.resolve(inputPath),
    processedAt: new Date().toISOString(),
    worksheetsScanned: sourceWorkbook.worksheets.length,
    worksheetsExcluded: excludedSheets,
    worksheetsWithTestCases: eligibleSheets.filter((name) =>
      allCases.some((testCase) => testCase.sourceSheet === name),
    ),
    totalTestCases: allCases.length,
    skippedAlreadyPassed: allCases.filter((item) => item.classification === "SKIPPED_ALREADY_PASSED").length,
    readyForPlanning: allCases.filter((item) => item.classification === "READY_FOR_PLANNING").length,
    needsManualReview: allCases.filter((item) => item.classification === "NEEDS_MANUAL_REVIEW").length,
    duplicateTestCaseIds: allCases.filter((item) => item.issues.some((issue) => issue.code === "DUPLICATE_TEST_CASE_ID")).length,
    cases: allCases,
  };

  const outputWorkbook = new ExcelJS.Workbook();
  outputWorkbook.creator = "QA Automation Workbench";
  outputWorkbook.subject = "Data Pipeline processing output";
  outputWorkbook.created = new Date();
  addSummarySheet(outputWorkbook, summary);
  addCasesSheet(outputWorkbook, allCases);
  addManualReviewSheet(outputWorkbook, allCases);
  await outputWorkbook.xlsx.writeFile(outputPath);

  return summary;
}
