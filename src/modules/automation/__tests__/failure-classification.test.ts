import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import ExcelJS from "exceljs";
import {
  extractFrozenSnapshotClassifications,
  filterCasesByFailureCategory,
  hasFrozenSnapshotClassifications,
  isClassifiableFailureStatus,
  summarizeFailureClassifications,
  UNCLASSIFIED_CATEGORY,
} from "../services/failure-classification.ts";
import {
  DETAILED_FAILURE_CLASSIFICATION_HEADERS,
  enrichWorkbookWithClassifications,
  FAILURE_CLASSIFICATION_SHEET_NAME,
  type ExportableRunCase,
} from "../services/qa-workbook-export.ts";

const EXISTING_13_HEADERS = [
  "Test Case ID",
  "Test Scenario",
  "Pre-Condition",
  "Test Data",
  "Test Steps",
  "Expected Output",
  "Actual Result",
  "Status",
  "Remarks",
  "Case Version",
  "Channel",
  "Actor/Role",
  "Screenshots",
] as const;

// Minimal valid 1x1 PNG for embedded screenshot preservation test
const TINY_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII=";

async function buildSynthetic13ColWorkbook(
  rows: Array<{
    key: string;
    scenario: string;
    actual: string;
    status: string;
    remarks: string;
    version: number;
    channel: string;
    actor: string;
    embedScreenshot?: boolean;
  }>,
): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  const sheet = wb.addWorksheet("Test Cases");
  sheet.addRow([...EXISTING_13_HEADERS]);
  sheet.getRow(1).font = { bold: true };
  const imageId = wb.addImage({
    base64: TINY_PNG_BASE64,
    extension: "png",
  });

  rows.forEach((row, index) => {
    sheet.addRow([
      row.key,
      row.scenario,
      "Precondition",
      "Test data",
      "Step 1",
      "Expected",
      row.actual,
      row.status,
      row.remarks,
      row.version,
      row.channel,
      row.actor,
      "",
    ]);
    if (row.embedScreenshot) {
      sheet.addImage(imageId, {
        tl: { col: 12, row: index + 1 },
        ext: { width: 20, height: 20 },
      });
    }
  });

  const buffer = await wb.xlsx.writeBuffer();
  return new Uint8Array(buffer);
}

test("summarizeFailureClassifications handles zero-failure runs cleanly", () => {
  const cases = [
    { caseId: "c1", status: "PASS" },
    { caseId: "c2", status: "SKIPPED" },
    { caseId: "c3", status: "NOT_RUN" },
  ];
  const summary = summarizeFailureClassifications(cases, { c1: "Product" });
  assert.equal(summary.totalFailures, 0);
  assert.equal(summary.classifiedCount, 0);
  assert.equal(summary.unclassifiedCount, 0);
  assert.equal(summary.percentClassified, 0);
  assert.equal(summary.categories.length, 6);
  assert.ok(summary.categories.every((entry) => entry.count === 0));
});

test("summarizeFailureClassifications counts all 6 categories, unclassified failures, and progress across full dataset", () => {
  const cases = [
    { caseId: "c1", status: "FAIL" },
    { caseId: "c2", status: "ERROR" },
    { caseId: "c3", status: "FLAKY" },
    { caseId: "c4", status: "BLOCKED" },
    { caseId: "c5", status: "FAIL" },
    { caseId: "c6", status: "FAIL" },
    { caseId: "c7", status: "FAIL" }, // unclassified
    { caseId: "c8", status: "ERROR" }, // invalid category -> unclassified
    { caseId: "c9", status: "PASS" },
  ];

  const classifications: Record<string, string> = {
    c1: "Product",
    c2: "Test",
    c3: "Automation",
    c4: "Environment",
    c5: "Data",
    c6: "AI Variance",
    c8: "UnknownCategory",
  };

  const summary = summarizeFailureClassifications(cases, classifications);
  assert.equal(summary.totalFailures, 8);
  assert.equal(summary.classifiedCount, 6);
  assert.equal(summary.unclassifiedCount, 2);
  assert.equal(summary.percentClassified, 75);
  assert.deepEqual(
    summary.categories.map((entry) => [entry.category, entry.count]),
    [
      ["Product", 1],
      ["Test", 1],
      ["Automation", 1],
      ["Environment", 1],
      ["Data", 1],
      ["AI Variance", 1],
    ],
  );

  // Reclassifying c7 updates classified & unclassified counts immediately
  const updated = summarizeFailureClassifications(cases, {
    ...classifications,
    c7: "Product",
  });
  assert.equal(updated.classifiedCount, 7);
  assert.equal(updated.unclassifiedCount, 1);
  assert.equal(
    updated.categories.find((entry) => entry.category === "Product")?.count,
    2,
  );
});

test("filterCasesByFailureCategory filters by specific category, Unclassified, and ALL", () => {
  const cases = [
    { caseId: "c1", status: "PASS" },
    { caseId: "c2", status: "FAIL" },
    { caseId: "c3", status: "ERROR" },
    { caseId: "c4", status: "FLAKY" },
  ];
  const classifications = {
    c2: "Product",
    c3: "AI Variance",
  };

  assert.equal(
    filterCasesByFailureCategory(cases, classifications, "ALL").length,
    4,
  );
  assert.deepEqual(
    filterCasesByFailureCategory(cases, classifications, "Product").map(
      (item) => item.caseId,
    ),
    ["c2"],
  );
  assert.deepEqual(
    filterCasesByFailureCategory(cases, classifications, "AI Variance").map(
      (item) => item.caseId,
    ),
    ["c3"],
  );
  assert.deepEqual(
    filterCasesByFailureCategory(
      cases,
      classifications,
      UNCLASSIFIED_CATEGORY,
    ).map((item) => item.caseId),
    ["c4"],
  );
});

test("summarizeFailureClassifications supports runAndCase key mode for review snapshots", () => {
  assert.equal(isClassifiableFailureStatus("FAIL"), true);
  assert.equal(isClassifiableFailureStatus("PASS"), false);
  assert.equal(isClassifiableFailureStatus("SKIPPED"), false);
  assert.equal(isClassifiableFailureStatus("NOT_RUN"), false);

  const snapshot = [
    { caseId: "c1", runId: "run-1", status: "FAIL" },
    { caseId: "c2", runId: "run-2", status: "FLAKY" },
    { caseId: "c3", runId: null, status: "NOT_RUN" },
  ];
  const classifications = {
    "run-1:c1": "Environment",
  };

  const summary = summarizeFailureClassifications(
    snapshot,
    classifications,
    "runAndCase",
  );
  assert.equal(summary.totalFailures, 2);
  assert.equal(summary.classifiedCount, 1);
  assert.equal(summary.unclassifiedCount, 1);
  assert.equal(
    summary.categories.find((entry) => entry.category === "Environment")?.count,
    1,
  );
});

test("enrichWorkbookWithClassifications preserves 13 columns, screenshots, appends column N Failure Category, builds summary, and reflects reclassification", async () => {
  const baseBuffer = await buildSynthetic13ColWorkbook([
    { key: "TC-001", scenario: "Login", actual: "Logged in", status: "Passed", remarks: "OK", version: 1, channel: "Web", actor: "Agent", embedScreenshot: true },
    { key: "TC-002", scenario: "Checkout", actual: "500 error", status: "Failed", remarks: "Bug", version: 2, channel: "Web", actor: "Customer", embedScreenshot: true },
    { key: "TC-003", scenario: "Stale spec", actual: "Assertion mismatch", status: "Failed", remarks: "Spec drift", version: 1, channel: "Web", actor: "Agent" },
    { key: "TC-004", scenario: "Flaky locator", actual: "Button timeout", status: "Flaky", remarks: "Retry", version: 3, channel: "Web", actor: "Agent" },
    { key: "TC-005", scenario: "Staging down", actual: "502 Bad Gateway", status: "Did not Run", remarks: "Env outage", version: 1, channel: "Web", actor: "Admin" },
    { key: "TC-006", scenario: "Missing seed", actual: "No test user", status: "Failed", remarks: "Seed issue", version: 1, channel: "API", actor: "System" },
    { key: "TC-007", scenario: "Bot phrasing", actual: "Variant reply", status: "Flaky", remarks: "LLM", version: 2, channel: "Chat", actor: "Customer" },
    { key: "TC-008", scenario: "Unclassified fail", actual: "Unexpected state", status: "Failed", remarks: "Pending triage", version: 1, channel: "Web", actor: "Agent" },
    { key: "TC-009", scenario: "Skipped case", actual: "", status: "Did not Run", remarks: "Skipped", version: 1, channel: "Web", actor: "Agent" },
  ]);

  const cases = [
    { caseId: "id-1", key: "TC-001", status: "PASS" },
    { caseId: "id-2", key: "TC-002", status: "FAIL" },
    { caseId: "id-3", key: "TC-003", status: "FAIL" },
    { caseId: "id-4", key: "TC-004", status: "FLAKY" },
    { caseId: "id-5", key: "TC-005", status: "BLOCKED" },
    { caseId: "id-6", key: "TC-006", status: "ERROR" },
    { caseId: "id-7", key: "TC-007", status: "FLAKY" },
    { caseId: "id-8", key: "TC-008", status: "FAIL" },
    { caseId: "id-9", key: "TC-009", status: "SKIPPED" },
  ];

  const firstBytes = await enrichWorkbookWithClassifications(baseBuffer, cases, {
    "id-2": "Product",
    "id-3": "Test",
    "id-4": "Automation",
    "id-5": "Environment",
    "id-6": "Data",
    "id-7": "AI Variance",
  });
  const parsedFirst = new ExcelJS.Workbook();
  await parsedFirst.xlsx.load(Buffer.from(firstBytes) as never);

  const resultsSheet = parsedFirst.getWorksheet("Test Cases");
  assert.ok(resultsSheet);

  // Verify existing 13 headers (A-M) untouched and column N is Failure Category
  for (let i = 0; i < EXISTING_13_HEADERS.length; i += 1) {
    assert.equal(resultsSheet.getRow(1).getCell(i + 1).value, EXISTING_13_HEADERS[i]);
  }
  assert.equal(resultsSheet.getRow(1).getCell(14).value, "Failure Category");

  // Verify Failure Category values for non-applicable, all 6 categories, and Unclassified
  assert.equal(resultsSheet.getRow(2).getCell(14).value, ""); // PASS blank
  assert.equal(resultsSheet.getRow(3).getCell(14).value, "Product");
  assert.equal(resultsSheet.getRow(4).getCell(14).value, "Test");
  assert.equal(resultsSheet.getRow(5).getCell(14).value, "Automation");
  assert.equal(resultsSheet.getRow(6).getCell(14).value, "Environment");
  assert.equal(resultsSheet.getRow(7).getCell(14).value, "Data");
  assert.equal(resultsSheet.getRow(8).getCell(14).value, "AI Variance");
  assert.equal(resultsSheet.getRow(9).getCell(14).value, "Unclassified");
  assert.equal(resultsSheet.getRow(10).getCell(14).value, ""); // SKIPPED blank

  // Verify execution evidence and embedded screenshots preserved
  assert.equal(resultsSheet.getRow(3).getCell(7).value, "500 error");
  assert.equal(resultsSheet.getRow(3).getCell(9).value, "Bug");
  assert.equal(resultsSheet.getRow(3).getCell(10).value, 2);
  assert.equal(resultsSheet.getImages().length, 2);

  // Verify Failure Classification metrics and breakdown (renamed from Failure Classification Summary)
  const summarySheet = parsedFirst.getWorksheet(FAILURE_CLASSIFICATION_SHEET_NAME);
  assert.ok(summarySheet);
  assert.equal(parsedFirst.getWorksheet("Failure Classification Summary"), undefined);
  assert.equal(summarySheet.getRow(2).getCell(1).value, "Total Classification-Eligible Failures");
  assert.equal(summarySheet.getRow(2).getCell(2).value, 7);
  assert.equal(summarySheet.getRow(3).getCell(1).value, "Total Classified");
  assert.equal(summarySheet.getRow(3).getCell(2).value, 6);
  assert.equal(summarySheet.getRow(4).getCell(1).value, "Total Unclassified");
  assert.equal(summarySheet.getRow(4).getCell(2).value, 1);
  assert.equal(summarySheet.getRow(5).getCell(1).value, "Classification Progress");
  assert.equal(summarySheet.getRow(5).getCell(2).value, "86%");

  assert.equal(summarySheet.getRow(7).getCell(1).value, "Category");
  assert.equal(summarySheet.getRow(8).getCell(1).value, "Product");
  assert.equal(summarySheet.getRow(8).getCell(2).value, 1);
  assert.equal(summarySheet.getRow(8).getCell(3).value, "14%");
  assert.equal(summarySheet.getRow(13).getCell(1).value, "AI Variance");
  assert.equal(summarySheet.getRow(13).getCell(2).value, 1);
  assert.equal(summarySheet.getRow(14).getCell(1).value, "Unclassified");
  assert.equal(summarySheet.getRow(14).getCell(2).value, 1);

  // Re-export from the same untouched source buffer after reclassifying TC-008 -> Product
  const updatedBytes = await enrichWorkbookWithClassifications(baseBuffer, cases, {
    "id-2": "Product",
    "id-3": "Test",
    "id-4": "Automation",
    "id-5": "Environment",
    "id-6": "Data",
    "id-7": "AI Variance",
    "id-8": "Product",
  });
  const parsedUpdated = new ExcelJS.Workbook();
  await parsedUpdated.xlsx.load(Buffer.from(updatedBytes) as never);
  assert.equal(parsedUpdated.getWorksheet("Test Cases")?.getRow(9).getCell(14).value, "Product");
  const updatedSummary = parsedUpdated.getWorksheet(FAILURE_CLASSIFICATION_SHEET_NAME);
  assert.equal(updatedSummary?.getRow(3).getCell(2).value, 7); // Total Classified
  assert.equal(updatedSummary?.getRow(4).getCell(2).value, 0); // Total Unclassified
  assert.equal(updatedSummary?.getRow(5).getCell(2).value, "100%"); // Progress
  assert.equal(updatedSummary?.getRow(8).getCell(2).value, 2); // Product count
  assert.equal(updatedSummary?.getRow(8).getCell(3).value, "29%"); // 2/7 rounded
});

test("enrichWorkbookWithClassifications enforces 4-sheet conversational order, 3-sheet non-chat order, and detailed Failure Classification provenance", async () => {
  // 1. Conversational workbook (including stale legacy Conversation Turn Log & Failure Classification Summary)
  const chatBaseWb = new ExcelJS.Workbook();
  const chatCasesSheet = chatBaseWb.addWorksheet("Test Cases");
  chatCasesSheet.addRow([...EXISTING_13_HEADERS]);
  chatCasesSheet.addRow(["TC-CHAT-01", "FAQ pass", "Pre", "Data", "Step 1", "Expected", "Passed", "Passed", "", 1, "Chat", "Customer", ""]);
  chatCasesSheet.addRow(["TC-CHAT-02", "Bot wrong refund window", "Pre", "Data", "Step 1", "Expected", "30 days", "Failed", "Mismatch", 1, "Chat", "Customer", ""]);
  chatCasesSheet.addRow(["TC-CHAT-03", "Overridden auto classification", "Pre", "Data", "Step 1", "Expected", "Timeout", "Failed", "Overridden", 1, "Chat", "Customer", ""]);
  chatCasesSheet.addRow(["TC-CHAT-04", "Historical manual classification", "Pre", "Data", "Step 1", "Expected", "Old fail", "Failed", "Legacy", 1, "Chat", "Customer", ""]);
  chatCasesSheet.addRow(["TC-CHAT-05", "Unclassified failure", "Pre", "Data", "Step 1", "Expected", "Unknown", "Failed", "Pending", 1, "Chat", "Customer", ""]);
  const staleTurnSheet = chatBaseWb.addWorksheet("Conversation Turn Log");
  staleTurnSheet.addRow(["Test Case ID", "Old Column"]);
  const staleSummarySheet = chatBaseWb.addWorksheet("Failure Classification Summary");
  staleSummarySheet.addRow(["Metric", "Value"]);
  const chatBaseBuffer = new Uint8Array(await chatBaseWb.xlsx.writeBuffer());

  const chatCases: ExportableRunCase[] = [
    {
      caseId: "chat-1",
      key: "TC-CHAT-01",
      status: "PASS",
      attempts: [
        {
          testCaseId: "TC-CHAT-01",
          sourceSheet: "Test Cases",
          sourceRow: 2,
          attempt: 1,
          startedAt: "2026-12-22T09:00:00.000Z",
          finishedAt: "2026-12-22T09:00:05.000Z",
          status: "PASS",
          actions: [],
          assertions: [],
          runtime: {},
          errors: [],
          turns: [
            {
              number: 1,
              input: "What are your support hours?",
              expected: ["Monday to Friday, 9 AM to 6 PM"],
              actual: "Our support hours are Monday to Friday, 9 AM to 6 PM.",
              method: "contains",
              status: "PASS",
              score: 100,
              explanation: "Matched approved support hours.",
              intentAlignment: {
                expectedIntent: "support_hours",
                intentSource: "explicit_config",
                score: 97,
                decision: "aligned",
                explanation: "Reply directly answered support hours.",
                evidenceSource: "ai_intent_evaluator",
                evaluatorVersion: "1.0.0",
                available: true,
                reusedSemanticEvaluation: false,
                thresholdPolicy: "reporting_only_pending_aiv06_calibration",
                controlsVerdict: false,
              },
            },
          ],
        },
      ],
    },
    {
      caseId: "chat-2",
      key: "TC-CHAT-02",
      status: "FAIL",
      autoFailureClassification: {
        category: "Product",
        source: "auto_deterministic",
        reason: "Bot returned 30 days instead of 14 days.",
        evidenceRefs: ["Turn 1 semantic mismatch (28%)"],
        classifierVersion: "1.0.0",
        classifiedAt: "2026-12-22T09:01:06.000Z",
      },
      attempts: [
        {
          testCaseId: "TC-CHAT-02",
          sourceSheet: "Test Cases",
          sourceRow: 3,
          attempt: 1,
          startedAt: "2026-12-22T09:01:00.000Z",
          finishedAt: "2026-12-22T09:01:05.000Z",
          status: "FAIL",
          actions: [],
          assertions: [],
          runtime: {},
          errors: [],
          turns: [
            {
              number: 1,
              input: "What is the refund window?",
              expected: ["14 days"],
              actual: "30 days",
              method: "semantic",
              status: "FAIL",
              score: 28,
              explanation: "Stated 30 days instead of 14 days.",
            },
          ],
        },
      ],
    },
    {
      caseId: "chat-3",
      key: "TC-CHAT-03",
      status: "FAIL",
      autoFailureClassification: {
        category: "Environment",
        source: "auto_ai_assisted",
        reason: "Gateway timeout observed during checkout.",
        evidenceRefs: ["HTTP 504 on /checkout"],
        classifierVersion: "1.0.0",
        classifiedAt: "2026-12-22T09:02:00.000Z",
      },
      overrideRecord: {
        effectiveCategory: "Product",
        originalCategory: "Environment",
        source: "manual_override",
        reason: "=Confirmed backend regression in release 2.4",
        actorId: "qa-lead-1",
        actorEmail: "qa.lead@example.com",
        updatedAt: "2026-12-22T10:00:00.000Z",
        action: "override",
      },
    },
    {
      caseId: "chat-4",
      key: "TC-CHAT-04",
      status: "FAIL",
      // Historical run: no autoFailureClassification, manual classification only
    },
    {
      caseId: "chat-5",
      key: "TC-CHAT-05",
      status: "FAIL",
      // Unclassified
    },
  ];

  const chatEnriched = await enrichWorkbookWithClassifications(chatBaseBuffer, chatCases, {
    "chat-3": "Product",
    "chat-4": "Data",
  });

  if (process.env.STAGE2_CHAT_SAMPLE_XLSX_PATH) {
    await mkdir(path.dirname(process.env.STAGE2_CHAT_SAMPLE_XLSX_PATH), { recursive: true });
    await writeFile(process.env.STAGE2_CHAT_SAMPLE_XLSX_PATH, chatEnriched);
  }

  const parsedChat = new ExcelJS.Workbook();
  await parsedChat.xlsx.load(Buffer.from(chatEnriched) as never);

  // Exact 4-sheet order for conversational runs
  assert.deepEqual(
    parsedChat.worksheets.map((ws) => ws.name),
    ["Test Cases", "AI Validation", "Failure Classification", "Failure Evidence"],
  );

  // AI Validation rebuilt dynamically: only active pillars included (Intent on chat-1 -> 13 columns, no empty NLU/Context/Behavior/Flow)
  const aiSheet = parsedChat.getWorksheet("AI Validation")!;
  assert.equal(aiSheet.columnCount, 13);
  assert.equal(aiSheet.autoFilter, "A1:M1");
  assert.equal(aiSheet.getRow(1).getCell(10).value, "Expected Intent");
  assert.equal(aiSheet.getRow(1).getCell(11).value, "Intent Score");
  assert.equal(aiSheet.getRow(1).getCell(12).value, "Intent Result");
  assert.equal(aiSheet.getRow(1).getCell(13).value, "Details");
  assert.equal(aiSheet.getRow(2).getCell(10).value, "support_hours");
  assert.equal(aiSheet.getRow(2).getCell(11).value, 0.97);
  assert.equal(aiSheet.getRow(3).getCell(10).value, "Not recorded");
  assert.equal(aiSheet.getRow(3).getCell(11).value, "Not recorded");

  // Failure Classification sheet: summary counts reflect effective categories (Auto + Overridden + Historical)
  const fcSheet = parsedChat.getWorksheet("Failure Classification")!;
  assert.equal(fcSheet.getRow(2).getCell(2).value, 4); // Total failures
  assert.equal(fcSheet.getRow(3).getCell(2).value, 3); // Classified: chat-2 (Product), chat-3 (Product), chat-4 (Data)
  assert.equal(fcSheet.getRow(4).getCell(2).value, 1); // Unclassified: chat-5
  assert.equal(fcSheet.getRow(8).getCell(1).value, "Product");
  assert.equal(fcSheet.getRow(8).getCell(2).value, 2);

  // Detailed Failure Classifications table headers & rows
  assert.equal(fcSheet.getRow(16).getCell(1).value, "Detailed Failure Classifications");
  const detailHeaders = DETAILED_FAILURE_CLASSIFICATION_HEADERS.map((_, idx) =>
    fcSheet.getRow(17).getCell(idx + 1).value,
  );
  assert.deepEqual(detailHeaders, [...DETAILED_FAILURE_CLASSIFICATION_HEADERS]);

  // Row 18: chat-2 (Auto)
  assert.equal(fcSheet.getRow(18).getCell(1).value, "TC-CHAT-02");
  assert.equal(fcSheet.getRow(18).getCell(5).value, "Product");
  assert.equal(fcSheet.getRow(18).getCell(6).value, "Product");
  assert.equal(fcSheet.getRow(18).getCell(7).value, "Auto");
  assert.equal(fcSheet.getRow(18).getCell(10).value, "Not applicable");
  assert.equal(fcSheet.getRow(18).getCell(11).value, "Not applicable");

  // Row 19: chat-3 (Overridden — preserves Original Auto Category + escaped QA Correction Reason + Actor/Timestamp)
  assert.equal(fcSheet.getRow(19).getCell(1).value, "TC-CHAT-03");
  assert.equal(fcSheet.getRow(19).getCell(5).value, "Product");
  assert.equal(fcSheet.getRow(19).getCell(6).value, "Environment");
  assert.equal(fcSheet.getRow(19).getCell(7).value, "Overridden");
  assert.equal(fcSheet.getRow(19).getCell(10).value, "'=Confirmed backend regression in release 2.4");
  assert.equal(fcSheet.getRow(19).getCell(11).value, "qa.lead@example.com (2026-12-22T10:00:00.000Z)");

  // Row 20: chat-4 (Historical — does NOT fabricate Original Auto Category)
  assert.equal(fcSheet.getRow(20).getCell(1).value, "TC-CHAT-04");
  assert.equal(fcSheet.getRow(20).getCell(5).value, "Data");
  assert.equal(fcSheet.getRow(20).getCell(6).value, "Not recorded (historical)");
  assert.equal(fcSheet.getRow(20).getCell(7).value, "Historical");

  // Row 21: chat-5 (Unclassified)
  assert.equal(fcSheet.getRow(21).getCell(1).value, "TC-CHAT-05");
  assert.equal(fcSheet.getRow(21).getCell(5).value, "Unclassified");
  assert.equal(fcSheet.getRow(21).getCell(7).value, "Unclassified");

  // 2. Non-conversational workbook (with stale empty Conversation Turn Log removed) -> 3 sheets ONLY
  const nonChatBaseWb = new ExcelJS.Workbook();
  const nonChatSheet = nonChatBaseWb.addWorksheet("Test Cases");
  nonChatSheet.addRow([...EXISTING_13_HEADERS]);
  nonChatSheet.addRow(["TC-WEB-01", "Login form", "Pre", "Data", "Step 1", "Expected", "Failed", "Failed", "Err", 1, "Web", "Agent", ""]);
  const emptyLegacyTurnSheet = nonChatBaseWb.addWorksheet("Conversation Turn Log");
  emptyLegacyTurnSheet.addRow(["Test Case ID"]);
  const nonChatBaseBuffer = new Uint8Array(await nonChatBaseWb.xlsx.writeBuffer());

  const nonChatEnriched = await enrichWorkbookWithClassifications(
    nonChatBaseBuffer,
    [
      {
        caseId: "web-1",
        key: "TC-WEB-01",
        status: "FAIL",
        attempts: [
          {
            testCaseId: "TC-WEB-01",
            sourceSheet: "Test Cases",
            sourceRow: 2,
            attempt: 1,
            startedAt: "2026-12-22T09:00:00.000Z",
            finishedAt: "2026-12-22T09:00:05.000Z",
            status: "FAIL",
            actions: [],
            assertions: [],
            runtime: {},
            errors: ["Button not visible"],
          },
        ],
      },
    ],
    { "web-1": "Automation" },
  );

  if (process.env.STAGE2_NONCHAT_SAMPLE_XLSX_PATH) {
    await mkdir(path.dirname(process.env.STAGE2_NONCHAT_SAMPLE_XLSX_PATH), { recursive: true });
    await writeFile(process.env.STAGE2_NONCHAT_SAMPLE_XLSX_PATH, nonChatEnriched);
  }

  const parsedNonChat = new ExcelJS.Workbook();
  await parsedNonChat.xlsx.load(Buffer.from(nonChatEnriched) as never);
  assert.deepEqual(
    parsedNonChat.worksheets.map((ws) => ws.name),
    ["Test Cases", "Failure Classification", "Failure Evidence"],
  );
  assert.equal(parsedNonChat.getWorksheet("AI Validation"), undefined);
  assert.equal(parsedNonChat.getWorksheet("Conversation Turn Log"), undefined);
});

test("enrichWorkbookWithClassifications handles zero-failure runs without division errors", async () => {
  const baseBuffer = await buildSynthetic13ColWorkbook([
    { key: "TC-101", scenario: "Smoke pass", actual: "OK", status: "Passed", remarks: "", version: 1, channel: "Web", actor: "User" },
    { key: "TC-102", scenario: "Skipped", actual: "", status: "Did not Run", remarks: "", version: 1, channel: "Web", actor: "User" },
  ]);

  const enriched = await enrichWorkbookWithClassifications(
    baseBuffer,
    [
      { caseId: "c1", key: "TC-101", status: "PASS" },
      { caseId: "c2", key: "TC-102", status: "SKIPPED" },
    ],
    {},
  );
  const parsed = new ExcelJS.Workbook();
  await parsed.xlsx.load(Buffer.from(enriched) as never);

  const resultsSheet = parsed.getWorksheet("Test Cases");
  assert.equal(resultsSheet?.getRow(1).getCell(14).value, "Failure Category");
  assert.equal(resultsSheet?.getRow(2).getCell(14).value, "");
  assert.equal(resultsSheet?.getRow(3).getCell(14).value, "");

  const summary = parsed.getWorksheet(FAILURE_CLASSIFICATION_SHEET_NAME);
  assert.ok(summary);
  assert.equal(summary.getRow(2).getCell(2).value, 0);
  assert.equal(summary.getRow(3).getCell(2).value, 0);
  assert.equal(summary.getRow(4).getCell(2).value, 0);
  assert.equal(summary.getRow(5).getCell(2).value, "0%");
  for (let row = 8; row <= 14; row += 1) {
    assert.equal(summary.getRow(row).getCell(2).value, 0);
    assert.equal(summary.getRow(row).getCell(3).value, "0%");
  }
});

test("workbook download route preserves authentication and user-scoped RLS project authorization", async () => {
  const routePath = path.join(
    process.cwd(),
    "src",
    "app",
    "api",
    "automation",
    "[runId]",
    "workbook",
    "route.ts",
  );
  const source = await readFile(routePath, "utf8");
  const authIdx = source.indexOf("requireApiUser()");
  const runCheckIdx = source.indexOf('auth.supabase.from("execution_runs")');
  const downloadIdx = source.indexOf("downloadQaWorkbookBuffer(runId)");
  const classQueryIdx = source.indexOf('from("qa_failure_classifications")');

  assert.ok(authIdx > 0, "Route must call requireApiUser()");
  assert.ok(runCheckIdx > authIdx, "Route must verify project access via user-scoped execution_runs after auth");
  assert.ok(downloadIdx > runCheckIdx, "Route must only download managed workbook after execution_runs access check");
  assert.ok(classQueryIdx > downloadIdx, "Route must load classifications via user-scoped auth.supabase");
  assert.ok(source.includes('"Cache-Control": "private, no-store"'), "Route must prevent caching of enriched exports");
});

test("frozen certified snapshots remain immutable and legacy snapshots remain backward compatible", () => {
  const legacySnapshot = [
    { caseId: "c1", status: "FLAKY", runId: "r1" },
    { caseId: "c2", status: "PASS", runId: "r1" },
  ];
  assert.equal(hasFrozenSnapshotClassifications(legacySnapshot), false);

  const frozenSnapshot = [
    { caseId: "c1", status: "FLAKY", runId: "r1", failureCategory: "AI Variance" },
    { caseId: "c2", status: "FAIL", runId: "r1", failureCategory: null },
    { caseId: "c3", status: "PASS", runId: "r1", failureCategory: null },
  ];
  assert.equal(hasFrozenSnapshotClassifications(frozenSnapshot), true);

  const frozenMap = extractFrozenSnapshotClassifications(frozenSnapshot);
  const summary = summarizeFailureClassifications(frozenSnapshot, frozenMap, "caseId");
  assert.equal(summary.totalFailures, 2);
  assert.equal(summary.classifiedCount, 1);
  assert.equal(summary.unclassifiedCount, 1);
  assert.equal(
    summary.categories.find((entry) => entry.category === "AI Variance")?.count,
    1,
  );
});

test("enrichWorkbookWithClassifications reflects AIV-06 QA verdict overrides in Status, Remarks, Summary, and QA Verdict Overrides sheet", async () => {
  const baseBuffer = await buildSynthetic13ColWorkbook([
    { key: "AIV-06-001", scenario: "Needs review overridden to pass", actual: "Bot gave correct guidance", status: "Did not Run", remarks: "Semantic score 72%", version: 1, channel: "Chat", actor: "Customer" },
    { key: "AIV-06-002", scenario: "Pass overridden to fail", actual: "Missed compliance disclaimer", status: "Passed", remarks: "Semantic score 84%", version: 1, channel: "Chat", actor: "Customer" },
    { key: "AIV-06-003", scenario: "Unoverridden needs review", actual: "Ambiguous answer", status: "Did not Run", remarks: "Semantic score 65%", version: 1, channel: "Chat", actor: "Customer" },
  ]);

  const cases = [
    { caseId: "c-1", key: "AIV-06-001", status: "NEEDS_REVIEW" },
    { caseId: "c-2", key: "AIV-06-002", status: "PASS" },
    { caseId: "c-3", key: "AIV-06-003", status: "NEEDS_REVIEW" },
  ];

  // Without overrides: no QA Verdict Overrides sheet is added, and NEEDS_REVIEW shows Needs Review
  const noOverrideBytes = await enrichWorkbookWithClassifications(baseBuffer, cases, {}, {});
  const noOverrideWb = new ExcelJS.Workbook();
  await noOverrideWb.xlsx.load(Buffer.from(noOverrideBytes) as never);
  assert.equal(noOverrideWb.getWorksheet("QA Verdict Overrides"), undefined);
  assert.equal(noOverrideWb.getWorksheet("Test Cases")?.getRow(4).getCell(8).value, "Needs Review");

  // With overrides: Status, Remarks, Failure Classification Summary, and QA Verdict Overrides sheet reflect overrides
  const overriddenBytes = await enrichWorkbookWithClassifications(
    baseBuffer,
    cases,
    { "c-2": "AI Variance" },
    {
      "c-1": {
        caseId: "c-1",
        originalStatus: "NEEDS_REVIEW",
        overrideStatus: "PASS",
        reason: "Verified manually against banking FAQ; wording is accurate.",
        actorId: "qa-1",
        actorName: "Harold QA",
        updatedAt: "2026-12-22T06:45:00.000Z",
      },
      "c-2": {
        caseId: "c-2",
        originalStatus: "PASS",
        overrideStatus: "FAIL",
        reason: "Omitted mandatory security warning.",
        actorId: "qa-1",
        actorName: "Harold QA",
        updatedAt: "2026-12-22T06:46:00.000Z",
      },
    },
  );
  const parsed = new ExcelJS.Workbook();
  await parsed.xlsx.load(Buffer.from(overriddenBytes) as never);

  const sheet = parsed.getWorksheet("Test Cases");
  assert.ok(sheet);
  assert.equal(sheet.getRow(2).getCell(8).value, "Passed (QA Override)");
  assert.match(
    String(sheet.getRow(2).getCell(9).value),
    /^QA Override \(Needs Review → Passed\) by Harold QA: Verified manually against banking FAQ; wording is accurate\.\nSemantic score 72%$/,
  );
  assert.equal(sheet.getRow(2).getCell(14).value, ""); // Overridden to PASS -> not a failure

  assert.equal(sheet.getRow(3).getCell(8).value, "Failed (QA Override)");
  assert.match(
    String(sheet.getRow(3).getCell(9).value),
    /^QA Override \(Passed → Failed\) by Harold QA: Omitted mandatory security warning\.\nSemantic score 84%$/,
  );
  assert.equal(sheet.getRow(3).getCell(14).value, "AI Variance"); // Overridden to FAIL -> classified failure

  assert.equal(sheet.getRow(4).getCell(8).value, "Needs Review");

  const summary = parsed.getWorksheet("Failure Classification Summary");
  assert.ok(summary);
  assert.equal(summary.getRow(2).getCell(2).value, 1); // Only c-2 (overridden to FAIL) is a classifiable failure
  assert.equal(summary.getRow(3).getCell(2).value, 1); // Classified as AI Variance

  const overridesSheet = parsed.getWorksheet("QA Verdict Overrides");
  assert.ok(overridesSheet);
  assert.equal(overridesSheet.getRow(1).getCell(1).value, "Test Case ID");
  assert.equal(overridesSheet.getRow(2).getCell(1).value, "AIV-06-001");
  assert.equal(overridesSheet.getRow(2).getCell(2).value, "Needs Review");
  assert.equal(overridesSheet.getRow(2).getCell(3).value, "Passed");
  assert.equal(overridesSheet.getRow(2).getCell(4).value, "Verified manually against banking FAQ; wording is accurate.");
  assert.equal(overridesSheet.getRow(2).getCell(5).value, "Harold QA");
  assert.equal(overridesSheet.getRow(3).getCell(1).value, "AIV-06-002");
  assert.equal(overridesSheet.getRow(3).getCell(2).value, "Passed");
  assert.equal(overridesSheet.getRow(3).getCell(3).value, "Failed");
});
