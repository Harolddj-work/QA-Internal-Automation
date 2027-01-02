import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import ExcelJS from "exceljs";
import * as XLSX from "xlsx";
import { compareRunResults } from "../services/run-comparison.ts";
import {
  buildPlainLanguageCaseSummary,
  buildRunReportModel,
  computeFailureCategoryBreakdown,
  computeRunReportTotals,
  formatReportDuration,
  formatRunReportFileName,
  RUN_REPORT_SHEET_NAMES,
  wrapExcelCellText,
} from "../services/run-report.ts";
import { buildRunReportExcelBuffer } from "../services/run-report-excel.ts";
import type { QaCaseSnapshot } from "@qa/backend/contracts/qa/contracts";
import type { QaResultCase } from "../../reviews/services/qa-workflow.ts";

function buildSampleFixtures() {
  const selection: QaCaseSnapshot[] = [
    {
      caseId: "case-1",
      key: "TC-001",
      version: 2,
      content: {
        title: "Agent login and ticket routing",
        precondition: "Sandbox available",
        testData: "password: superSecretValue123\nqueue: Billing",
        steps: "1. Sign in\n2. Create ticket",
        expected: "Ticket routes to Billing queue",
        method: "contains",
        assertionMethods: {},
        channel: "Zendesk",
        actorRole: "Agent",
        draft: false,
      },
    },
    {
      caseId: "case-2",
      key: "TC-002",
      version: 1,
      content: {
        title: "Fallback message on unknown intent",
        precondition: "Bot active",
        testData: "input: xyzzy",
        steps: "1. Send gibberish",
        expected:
          "Bot responds with a polite fallback prompt explaining the supported topics and offering a live agent handoff option.",
        method: "semantic",
        assertionMethods: {},
        channel: "Cognigy",
        actorRole: "Customer",
        draft: false,
      },
    },
    {
      caseId: "case-3",
      key: "TC-003",
      version: 1,
      content: {
        title: "SLA reminder trigger",
        precondition: "SLA rule active",
        testData: "priority: urgent",
        steps: "1. Trigger SLA",
        expected: "Reminder sent",
        method: "exact",
        assertionMethods: {},
        draft: false,
      },
    },
    {
      caseId: "case-4",
      key: "TC-004",
      version: 3,
      content: {
        title: "Out of hours routing",
        precondition: "After hours",
        testData: "",
        steps: "1. Contact support",
        expected: "Out of hours notice shown",
        method: "keyword",
        assertionMethods: {},
        skipReason: "Business hours override unavailable",
        draft: false,
      },
    },
    {
      caseId: "case-5",
      key: "TC-005",
      version: 1,
      content: {
        title: "Webhook timeout handling",
        precondition: "Webhook enabled",
        testData: "timeout: 5s",
        steps: "1. Send request",
        expected: "Graceful retry banner",
        method: "contains",
        assertionMethods: {},
        draft: false,
      },
    },
  ];

  const cases: QaResultCase[] = [
    {
      caseId: "case-1",
      key: "TC-001",
      title: "Agent login and ticket routing",
      version: 2,
      testCaseId: "TC-001",
      sourceSheet: "Test Cases",
      sourceRow: 2,
      status: "PASS",
      disposition: "EXECUTED",
      actualResult: "Routed to Billing queue",
      remarks: "Passed on first attempt",
      screenshots: [
        { attempt: 1, status: "PASS", filename: "tc-001-a1.png", sha256: "a".repeat(64) },
      ],
      attempts: [
        {
          attempt: 1,
          testCaseId: "TC-001",
          sourceSheet: "Test Cases",
          sourceRow: 2,
          startedAt: "2026-12-15T05:00:00.000Z",
          finishedAt: "2026-12-15T05:00:10.000Z",
          status: "PASS",
          actions: [{ index: 1, status: "PASS", detail: "Opened Zendesk ticket form" }],
          assertions: [
            {
              index: 1,
              status: "PASS",
              detail: "Verified queue badge",
              validation: {
                method: "contains",
                expected: "Billing",
                observed: "Billing queue",
                explanation: "Expected substring found",
              },
            },
          ],
          errors: [],
          runtime: {},
        },
      ],
    },
    {
      caseId: "case-2",
      key: "TC-002",
      title: "Fallback message on unknown intent",
      version: 1,
      testCaseId: "TC-002",
      sourceSheet: "Test Cases",
      sourceRow: 3,
      status: "FAIL",
      disposition: "EXECUTED",
      actualResult: "Bot returned unrelated FAQ",
      remarks: "Semantic score below threshold",
      screenshots: [
        { attempt: 1, status: "FAIL", filename: "tc-002-a1.png", sha256: "b".repeat(64) },
        { attempt: 2, status: "FAIL", filename: "tc-002-a2.png", sha256: "c".repeat(64) },
      ],
      attempts: [
        {
          attempt: 1,
          testCaseId: "TC-002",
          sourceSheet: "Test Cases",
          sourceRow: 3,
          startedAt: "2026-12-15T05:00:15.000Z",
          finishedAt: "2026-12-15T05:00:30.000Z",
          status: "FAIL",
          actions: [{ index: 1, status: "PASS", detail: "Sent 'xyzzy' to chat widget" }],
          assertions: [
            {
              index: 1,
              status: "FAIL",
              detail: "Checked fallback response",
              validation: {
                method: "semantic",
                expected:
                  "Bot responds with a polite fallback prompt explaining the supported topics and offering a live agent handoff option.",
                observed: "Here is our pricing FAQ",
                explanation: "Semantic similarity below threshold",
              },
            },
          ],
          errors: ["Fallback assertion failed (attempt 1)"],
          runtime: {},
        },
        {
          attempt: 2,
          testCaseId: "TC-002",
          sourceSheet: "Test Cases",
          sourceRow: 3,
          startedAt: "2026-12-15T05:00:31.000Z",
          finishedAt: "2026-12-15T05:00:45.000Z",
          status: "FAIL",
          actions: [{ index: 1, status: "PASS", detail: "Retried 'xyzzy' in chat widget" }],
          assertions: [],
          errors: ["Fallback assertion failed (attempt 2)"],
          runtime: {},
        },
      ],
    },
    {
      caseId: "case-3",
      key: "TC-003",
      title: "SLA reminder trigger",
      version: 1,
      testCaseId: "TC-003",
      sourceSheet: "Test Cases",
      sourceRow: 4,
      status: "FLAKY",
      disposition: "EXECUTED",
      actualResult: "Passed after retry",
      remarks: "Intermittent delay in SLA notification",
      screenshots: [],
      attempts: [
        {
          attempt: 1,
          testCaseId: "TC-003",
          sourceSheet: "Test Cases",
          sourceRow: 4,
          startedAt: "2026-12-15T05:01:00.000Z",
          finishedAt: "2026-12-15T05:01:15.000Z",
          status: "FAIL",
          actions: [],
          assertions: [],
          errors: ["Timeout waiting for banner"],
          runtime: {},
        },
        {
          attempt: 2,
          testCaseId: "TC-003",
          sourceSheet: "Test Cases",
          sourceRow: 4,
          startedAt: "2026-12-15T05:01:16.000Z",
          finishedAt: "2026-12-15T05:01:28.000Z",
          status: "PASS",
          actions: [],
          assertions: [],
          errors: [],
          runtime: {},
        },
      ],
    },
    {
      caseId: "case-4",
      key: "TC-004",
      title: "Out of hours routing",
      version: 3,
      testCaseId: "TC-004",
      sourceSheet: "Test Cases",
      sourceRow: 5,
      status: "SKIPPED",
      disposition: "NOT_SELECTED",
      actualResult: "",
      remarks: "Skipped: Business hours override unavailable",
      screenshots: [],
      attempts: [],
    },
    {
      caseId: "case-5",
      key: "TC-005",
      title: "Webhook timeout handling",
      version: 1,
      testCaseId: "TC-005",
      sourceSheet: "Test Cases",
      sourceRow: 6,
      status: "ERROR",
      disposition: "EXECUTED",
      actualResult: "",
      remarks: "Sandbox returned 502",
      screenshots: [],
      attempts: [
        {
          attempt: 1,
          testCaseId: "TC-005",
          sourceSheet: "Test Cases",
          sourceRow: 6,
          startedAt: "2026-12-15T05:01:30.000Z",
          finishedAt: "2026-12-15T05:01:40.000Z",
          status: "ERROR",
          actions: [],
          assertions: [],
          errors: ["HTTP 502 Bad Gateway"],
          runtime: {},
        },
      ],
    },
  ];

  const classifications: Record<string, string> = {
    "case-2": "Product",
    "case-5": "Environment",
  };

  return { selection, cases, classifications };
}

describe("RPT-01 Run Report Model & Excel Export", () => {
  it("exports conversational evidence with the attempt, turn, method, score, and failure reason", async () => {
    const { selection, cases } = buildSampleFixtures();
    const item = cases[1]!;
    item.attempts[0]!.turns = [{
      number: 1, input: "What is the return period?", expected: ["14 days", "Two weeks"],
      actual: "30 days", method: "semantic", score: 28, status: "FAIL", explanation: "The reply gave the wrong return period.",
    }];
    const report = buildRunReportModel({
      runId: "chat-run", rootRunId: "chat-run", parentRunId: null, projectName: "Test Project",
      runStatus: "COMPLETED", selection, cases: [item], classifications: {},
    });
    assert.match(report.cases[0]!.plainLanguageSummary, /Turn 1 failed \[semantic \(28%\)\]: The reply gave the wrong return period\./);
    assert.match(
      buildPlainLanguageCaseSummary({
        status: "PASS",
        attempts: [{ turns: [{ number: 1, input: "Hi", expected: ["Hi"], actual: "Hi", method: "exact", status: "PASS", explanation: "Exact match passed." }] }],
      }),
      /All 1 conversation turn passed\./,
    );
    const workbook = XLSX.read(await buildRunReportExcelBuffer(report), { type: "buffer" });
    assert.equal(RUN_REPORT_SHEET_NAMES.turns, "AI Validation");
    const rows = XLSX.utils.sheet_to_json<Array<string | number>>(workbook.Sheets[RUN_REPORT_SHEET_NAMES.turns]!, { header: 1 });
    assert.equal(rows[0]?.length, 10);
    assert.equal(rows[0]?.[7], "Match Score");
    assert.equal(rows[0]?.[8], "Check result");
    assert.equal(rows[0]?.[9], "Details");
    assert.deepEqual(rows[1]?.slice(0, 9), [
      item.key, 1, 1, "What is the return period?", "14 days\nTwo weeks", "30 days", "semantic", 0.28, "Failed",
    ]);
    assert.match(String(rows[1]?.[9]), /The reply gave the wrong return period\./);
  });

  it("reports AIV-06 QA verdict overrides in summary totals, Test Results, and the QA Verdict Overrides Excel sheet", async () => {
    const { selection, cases, classifications } = buildSampleFixtures();
    const needsReviewCase = {
      ...cases[1]!,
      status: "NEEDS_REVIEW" as const,
    };
    const report = buildRunReportModel({
      runId: "aiv06-override-run",
      rootRunId: "aiv06-override-run",
      parentRunId: null,
      projectName: "Haraya Bank AI QA",
      runStatus: "COMPLETED",
      selection,
      cases: [cases[0]!, needsReviewCase],
      classifications,
      thresholds: { passThreshold: 85, failThreshold: 55 },
      overrides: {
        [needsReviewCase.caseId]: {
          caseId: needsReviewCase.caseId,
          originalStatus: "NEEDS_REVIEW",
          overrideStatus: "PASS",
          reason: "Confirmed reply phrasing satisfies compliance team guidelines.",
          actorId: "qa-user-1",
          actorName: "Harold QA",
          updatedAt: "2026-12-22T02:30:00.000Z",
        },
      },
    });

    // Effective totals reflect the QA override (both cases PASS, 0 NEEDS_REVIEW)
    assert.equal(report.totals.counts.PASS, 2);
    assert.equal(report.totals.counts.NEEDS_REVIEW, 0);
    assert.equal(report.overrideCount, 1);
    assert.equal(report.overrides[0]!.originalStatus, "NEEDS_REVIEW");
    assert.equal(report.overrides[0]!.overrideStatus, "PASS");
    assert.ok(report.cases.every((row) => row.verdictReason.trim().length > 0));

    const buffer = await buildRunReportExcelBuffer(report);
    const parsed = XLSX.read(buffer, { type: "buffer" });
    assert.ok(parsed.SheetNames.includes(RUN_REPORT_SHEET_NAMES.overrides));

    const overrideSheetRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(
      parsed.Sheets[RUN_REPORT_SHEET_NAMES.overrides]!,
    );
    assert.equal(overrideSheetRows.length, 1);
    assert.equal(overrideSheetRows[0]!["Test Case ID"], needsReviewCase.key);
    assert.equal(overrideSheetRows[0]!["Original Verdict"], "Needs Review");
    assert.equal(overrideSheetRows[0]!["QA Override"], "Passed");
    assert.match(String(overrideSheetRows[0]!["Override Reason"]), /compliance\s+team guidelines/);
    assert.equal(overrideSheetRows[0]!["Overridden By"], "Harold QA");
  });

  it("1. computes exact totals and pass rate matching case results", () => {
    const { cases } = buildSampleFixtures();
    const totals = computeRunReportTotals(cases);

    assert.equal(totals.totalCases, 5);
    assert.equal(totals.executedCases, 4); // 5 total - 1 SKIPPED
    assert.equal(totals.counts.PASS, 1);
    assert.equal(totals.counts.FAIL, 1);
    assert.equal(totals.counts.FLAKY, 1);
    assert.equal(totals.counts.ERROR, 1);
    assert.equal(totals.counts.SKIPPED, 1);
    assert.equal(totals.counts.BLOCKED, 0);
    assert.equal(totals.passRatePercent, 25);

    const emptyTotals = computeRunReportTotals([]);
    assert.equal(emptyTotals.totalCases, 0);
    assert.equal(emptyTotals.executedCases, 0);
    assert.equal(emptyTotals.passRatePercent, 0);
  });

  it("2. computes failure classification breakdown including Unclassified", () => {
    const { cases, classifications } = buildSampleFixtures();
    const breakdown = computeFailureCategoryBreakdown(cases, classifications);

    assert.deepEqual(breakdown, [
      { category: "Product", count: 1 },
      { category: "Environment", count: 1 },
      { category: "Unclassified", count: 1 }, // case-3 (FLAKY) has no classification
    ]);
  });

  it("3. masks credential tokens/secrets in run report model and Excel export", () => {
    const { selection, cases, classifications } = buildSampleFixtures();
    const report = buildRunReportModel({
      runId: "12345678-1234-4234-8234-123456789abc",
      rootRunId: "12345678-1234-4234-8234-123456789abc",
      parentRunId: null,
      projectName: "Haraya Bank UAT",
      runStatus: "COMPLETED",
      startedAt: "2026-12-15T05:00:00.000Z",
      completedAt: "2026-12-15T05:02:15.000Z",
      selection,
      cases,
      classifications,
      certification: {
        reviewId: "rev-cert-1",
        rootRunId: "12345678-1234-4234-8234-123456789abc",
        status: "certified_with_exceptions",
        decisionLabel: "Certified with exceptions",
        submittedBy: "qa-1",
        submittedAt: "2026-12-15T05:05:00.000Z",
        reviewedAt: "2026-12-15T05:10:00.000Z",
        certifiedByName: "Uzziel Terrenal",
        certifiedAt: "2026-12-15T05:15:00.000Z",
        submissionNote: "Ready for review",
        reviewNote: "Verified",
        decisionNote: "Approved with known sandbox timeout exception.",
        exceptionCount: 1,
      },
    });

    assert.equal(report.durationMs, 135_000);
    assert.equal(formatReportDuration(report.durationMs), "2m 15s");

    const tc1 = report.cases.find((item) => item.key === "TC-001");
    assert.ok(tc1);
    assert.equal(tc1.testData.includes("superSecretValue123"), false);
  });

  it("4. generates a 3-sheet Excel workbook whose totals and rows exactly match run results", async () => {
    const { selection, cases, classifications } = buildSampleFixtures();
    const report = buildRunReportModel({
      runId: "12345678-1234-4234-8234-123456789abc",
      rootRunId: "12345678-1234-4234-8234-123456789abc",
      parentRunId: null,
      projectName: "Haraya Bank UAT",
      runStatus: "COMPLETED",
      startedAt: "2026-12-15T05:00:00.000Z",
      completedAt: "2026-12-15T05:02:15.000Z",
      selection,
      cases,
      classifications,
      certification: {
        reviewId: "rev-cert-1",
        rootRunId: "12345678-1234-4234-8234-123456789abc",
        status: "certified_with_exceptions",
        decisionLabel: "Certified with exceptions",
        submittedBy: "qa-1",
        submittedAt: "2026-12-15T05:05:00.000Z",
        reviewedAt: "2026-12-15T05:10:00.000Z",
        certifiedByName: "Uzziel Terrenal",
        certifiedAt: "2026-12-15T05:15:00.000Z",
        submissionNote: "Ready for review",
        reviewNote: "Verified",
        decisionNote: "Approved with known sandbox timeout exception.",
        exceptionCount: 1,
      },
    });

    const buffer = await buildRunReportExcelBuffer(report);
    assert.ok(buffer.length > 0);

    const parsed = XLSX.read(buffer, { type: "buffer" });
    assert.deepEqual(parsed.SheetNames, [
      RUN_REPORT_SHEET_NAMES.summary,
      RUN_REPORT_SHEET_NAMES.results,
      RUN_REPORT_SHEET_NAMES.details,
    ]);

    // Verify Run Summary totals match report totals 1:1
    const summaryRows = XLSX.utils.sheet_to_json<Array<string | number>>(
      parsed.Sheets[RUN_REPORT_SHEET_NAMES.summary]!,
      { header: 1 },
    );
    const summaryLookup = new Map<string, string | number>();
    for (const row of summaryRows) {
      if (typeof row[0] === "string" && row[1] !== undefined) {
        summaryLookup.set(row[0], row[1]);
      }
    }

    assert.equal(summaryLookup.get("Project Name"), "Haraya Bank UAT");
    assert.equal(summaryLookup.get("Total Test Cases"), 5);
    assert.equal(summaryLookup.get("Passed"), 1);
    assert.equal(summaryLookup.get("Failed"), 1);
    assert.equal(summaryLookup.get("Flaky"), 1);
    assert.equal(summaryLookup.get("Execution error"), 1);
    assert.equal(summaryLookup.get("Skipped"), 1);
    assert.equal(summaryLookup.get("Blocked"), 0);
    assert.equal(summaryLookup.get("Executed Cases (Excl. Skipped)"), 4);
    assert.equal(summaryLookup.get("Pass Rate (Passed / Executed)"), "25.0%");
    assert.equal(summaryLookup.get("Product"), 1);
    assert.equal(summaryLookup.get("Environment"), 1);
    assert.equal(summaryLookup.get("Unclassified"), 1);
    assert.equal(summaryLookup.get("Certification Decision"), "Certified with exceptions");
    assert.equal(summaryLookup.get("Certified By"), "Uzziel Terrenal");
    assert.equal(summaryLookup.get("Certification Date"), "2026-12-15 05:15 UTC");

    // Verify Test Results sheet row count, statuses, and classifications match 1:1
    const resultRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(
      parsed.Sheets[RUN_REPORT_SHEET_NAMES.results]!,
    );
    assert.equal(resultRows.length, cases.length);
    const tc2 = resultRows.find((row) => row["Test Case ID"] === "TC-002");
    assert.equal(tc2?.["Status Code"], "FAIL");
    assert.equal(tc2?.["Failure Classification"], "Product");
    assert.equal(tc2?.["Attempts"], 2);
    assert.equal(tc2?.["Screenshots"], 2);

    const tc1 = resultRows.find((row) => row["Test Case ID"] === "TC-001");
    assert.equal(String(tc1?.["Test Input"]).includes("superSecretValue123"), false);

    // Verify Execution Details sheet has all attempt drill-down rows
    // case-1 (1) + case-2 (2) + case-3 (2) + case-4 (1 no-attempt row) + case-5 (1) = 7
    const detailRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(
      parsed.Sheets[RUN_REPORT_SHEET_NAMES.details]!,
    );
    assert.equal(detailRows.length, 7);
    assert.ok(
      detailRows.some(
        (row) =>
          row["Test Case ID"] === "TC-002" &&
          row["Attempt #"] === 1 &&
          String(row["Assertions & Checks"]).includes("Method: semantic"),
      ),
    );

    // Verify Alt+Enter (\n) line wrapping + Excel native wrapText + auto row height
    const excelWorkbook = new ExcelJS.Workbook();
    await excelWorkbook.xlsx.load(buffer as unknown as ArrayBuffer);
    const resultsSheet = excelWorkbook.getWorksheet(RUN_REPORT_SHEET_NAMES.results)!;
    const tc2Row = resultsSheet.getRow(3); // Row 1 = header, Row 2 = TC-001, Row 3 = TC-002
    const expectedCell = tc2Row.getCell(13); // Expected Result column
    const expectedValue = String(expectedCell.value ?? "");
    assert.ok(expectedValue.includes("\n"), "Long cell value should wrap with \\n inside the same cell");
    assert.equal(expectedCell.alignment?.wrapText, true);
    assert.equal(expectedCell.alignment?.vertical, "top");
    assert.ok((tc2Row.height ?? 0) > 30, "Wrapped multi-line row should expand row height");
  });

  it("5. wraps long cell text using \\n inside one cell without spilling across cells", () => {
    const wrapped = wrapExcelCellText(
      "The chatbot should reply with a clear greeting and route billing inquiries to the Billing Support team.",
      30,
    );
    const lines = wrapped.split("\n");
    assert.ok(lines.length >= 3);
    assert.ok(lines.every((line) => line.length <= 30));

    // Preserves explicit manual line breaks
    const multiline = wrapExcelCellText("Line one\nLine two", 40);
    assert.equal(multiline, "Line one\nLine two");

    // Breaks overlong unbroken strings cleanly
    const longToken = wrapExcelCellText("https://example.com/very/long/path/without/spaces", 20);
    assert.ok(longToken.split("\n").every((line) => line.length <= 20));
  });

  it("6. builds clean download filenames", () => {
    assert.equal(
      formatRunReportFileName(
        "12345678-aaaa-bbbb-cccc-1234567890ab",
        "Haraya Bank / Zendesk UAT",
        "xlsx",
      ),
      "QA_Run_Report_Haraya_Bank_Zendesk_UAT_12345678.xlsx",
    );
  });

  it("7. wires PDF and Excel export actions and authenticated export route", () => {
    const detailsSource = readFileSync(
      path.resolve("../frontend/src/modules/automation/components/qa-run-details.tsx"),
      "utf8",
    );
    assert.ok(detailsSource.includes("data-qa-print-report"));
    assert.ok(detailsSource.includes("QaRunPrintReport"));
    assert.ok(detailsSource.includes("Export PDF"));
    assert.ok(detailsSource.includes("Export Excel"));
    assert.ok(detailsSource.includes("/api/qa/runs/${runId}/export?format=xlsx"));

    const routeSource = readFileSync(
      path.resolve("src/modules/automation/routes/qa-run-export.ts"),
      "utf8",
    );
    assert.ok(routeSource.includes("requireApiUser"));
    assert.ok(routeSource.includes("isValidUuid"));
    assert.ok(routeSource.includes("buildRunReportExcelBuffer"));
  });
});

describe("RPT-02 Previous Run Comparison", () => {
  it("lists seeded regressions in the report and Excel and excludes inconclusive transitions", async () => {
    const { cases, selection, classifications } = buildSampleFixtures();
    const testCase = (caseId: string, status: QaResultCase["status"]): QaResultCase => ({
      ...cases[0]!, caseId, key: caseId, status,
    });
    const current = [
      testCase("TC-NEW-1", "FAIL"),
      testCase("TC-NEW-2", "FAIL"),
      testCase("TC-FIXED", "PASS"),
      testCase("TC-UNRESOLVED", "FAIL"),
      testCase("TC-FLAKY", "FLAKY"),
      testCase("TC-ERROR", "ERROR"),
      testCase("TC-FROM-SKIP", "FAIL"),
      testCase("TC-PASS", "PASS"),
      testCase("TC-CURRENT-ONLY", "FAIL"),
    ];
    const previous = {
      runId: "previous-run",
      cases: [
        { caseId: "TC-NEW-1", status: "PASS" },
        { caseId: "TC-NEW-2", status: "PASS" },
        { caseId: "TC-FIXED", status: "FAIL" },
        { caseId: "TC-UNRESOLVED", status: "FAIL" },
        { caseId: "TC-FLAKY", status: "PASS" },
        { caseId: "TC-ERROR", status: "PASS" },
        { caseId: "TC-FROM-SKIP", status: "SKIPPED" },
        { caseId: "TC-PASS", status: "PASS" },
        { caseId: "TC-PREVIOUS-ONLY", status: "FAIL" },
      ] as const,
    };
    const report = buildRunReportModel({
      runId: "current-run",
      rootRunId: "current-run",
      parentRunId: null,
      projectName: "Reporting QA",
      runStatus: "COMPLETED",
      selection,
      cases: current,
      classifications,
      comparison: compareRunResults(current, previous),
    });

    const expected = [
      ["TC-NEW-1", "New"],
      ["TC-NEW-2", "New"],
      ["TC-FIXED", "Fixed"],
      ["TC-UNRESOLVED", "Still failing"],
      ["TC-FLAKY", "Flaky"],
    ];
    assert.equal(report.comparison?.previousRunId, "previous-run");
    assert.equal(report.comparison?.comparedCases, 8);
    assert.deepEqual(report.comparison?.rows.map(({ key, category }) => [key, category]), expected);

    const buffer = await buildRunReportExcelBuffer(report);
    const workbook = XLSX.read(buffer, { type: "buffer" });
    const rows = XLSX.utils.sheet_to_json<{ "Test Case ID": string; Category: string }>(
      workbook.Sheets[RUN_REPORT_SHEET_NAMES.comparison]!, { range: 3 },
    );
    assert.deepEqual(rows.map((row) => [row["Test Case ID"], row.Category]), expected);
  });
});
