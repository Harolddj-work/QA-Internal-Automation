import assert from "node:assert/strict";
import { describe, it } from "node:test";
import * as XLSX from "xlsx";
import { MAX_WORKBOOK_FILE_BYTES } from "../../../shared/constants/import-constants.ts";
import { normalizeHeaderText } from "../services/header-detection.ts";
import { prepareCaseWorkbook } from "../../test-cases/services/qa-case-import.ts";
import { credentialReviewMarker } from "../../../infrastructure/security/qa-credentials.ts";
import { parseCaseContent } from "../../reviews/services/qa-workflow.ts";
import {
  parseWorkbookBuffer,
  processParsedWorksheet,
  validateImportFileMeta,
  WorkbookImportError,
} from "../services/workbook-parser.ts";

function csvBytes(content: string): Uint8Array {
  return new TextEncoder().encode(content);
}

function xlsxBytes(sheets: Record<string, string[][]>): Uint8Array {
  const wb = XLSX.utils.book_new();
  for (const [name, rows] of Object.entries(sheets)) {
    const ws = XLSX.utils.aoa_to_sheet(rows);
    XLSX.utils.book_append_sheet(wb, ws, name);
  }
  const out = XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer;
  return new Uint8Array(out);
}

it("imports clean Excel rows and redacts inline credentials into drafts without excluding the other cases", () => {
  const bytes = xlsxBytes({ Cases: [
    ["Test Case ID", "Test Case Title", "Preconditions", "Test Steps", "Expected Result", "Test Data"],
    ["QA-1", "Open the dashboard", "A test session is active", "Open the dashboard", "The dashboard is visible", ""],
    ["QA-2", "Sign in", "The login page is open", "1. Fill #password with \"sample-password-731\"\n2. Click #submit", "The dashboard is visible", "Password: duplicate-sample-password\nAccess token: Bearer sample-token-012345"],
    ["QA-3", "Verify login", "The verification screen is open", "1. Fill #otp with \"{{OTP_CODE}}\".\n2. Click #submit", "The dashboard is visible", 'OTP code: "{{OTP_CODE}}"'],
  ] });
  const cases = prepareCaseWorkbook(bytes, "credential-import.xlsx", bytes.byteLength);
  assert.deepEqual(cases.map(row => [row.key, row.content.draft, row.needsCredentialReview]), [
    ["QA-1", false, false], ["QA-2", true, true], ["QA-3", false, false],
  ]);
  const draft = cases[1]!.content;
  assert.equal(draft.steps, `1. Fill #password with "${credentialReviewMarker}"\n2. Click #submit`);
  assert.equal(draft.testData, `Password: ${credentialReviewMarker}\nAccess token: ${credentialReviewMarker}`);
  assert.doesNotMatch(JSON.stringify(cases), /sample-password|sample-token/);
  assert.equal(cases[2]!.content.testData, "OTP code: {{OTP_CODE}}");
  assert.throws(() => parseCaseContent({ ...draft, draft: false }), /Replace the marked credential fields/);
  assert.throws(() => parseCaseContent({ ...draft, testData: "Password: sample-password", draft: true }), /Remove inline credentials/);
});

describe("Workbook Import Pipeline (Task 3)", () => {
  it("1. parses a standard CSV with complete test-case records", () => {
    const csv = [
      "Test Case ID,Test Case Title,Preconditions,Test Steps,Expected Result,Test Data,Priority,Tags",
      'TC-001,Open a ticket,User is authenticated,"Navigate to ticket list and open TC-100",Ticket details are displayed,ticketId=100,High,"smoke, zendesk"',
      'TC-002,Search for a ticket,User is authenticated,"Enter ticket reference and submit",Matching ticket appears,query=100,Medium,search',
    ].join("\n");

    const bytes = csvBytes(csv);
    const parsed = parseWorkbookBuffer(bytes, "standard.csv", bytes.byteLength);
    assert.equal(parsed.format, "csv");
    assert.equal(parsed.sheetNames.length, 0);

    const result = processParsedWorksheet(parsed);
    assert.equal(result.needsMappingConfirmation, false);
    assert.equal(result.headerRowNumber, 1);
    assert.equal(result.summary.totalDataRecords, 2);
    assert.equal(result.summary.readyForReviewCount, 2);
    assert.equal(result.summary.incompleteCount, 0);
    assert.equal(result.summary.invalidCount, 0);
    assert.equal(result.records[0]?.testCaseId, "TC-001");
    assert.equal(result.records[0]?.readiness, "READY_FOR_REVIEW");
    assert.deepEqual(result.records[0]?.tags, ["smoke", "zendesk"]);
  });

  it("2. recognizes alternative test-case column aliases automatically", () => {
    const csv = [
      "TC ID,Test Scenario,Prerequisites,Steps to Reproduce,Expected Outcome,Input Data,Severity,Labels",
      "CASE-10,Update ticket assignee,Agent signed in,Select assignee dropdown and save,Assignee updates on ticket header,agent=Alex,P1,assignee",
    ].join("\n");

    const bytes = csvBytes(csv);
    const parsed = parseWorkbookBuffer(bytes, "aliases.csv", bytes.byteLength);
    const result = processParsedWorksheet(parsed);

    assert.equal(result.missingRequiredFields.length, 0);
    assert.equal(result.mapping.testCaseId, "TC ID");
    assert.equal(result.mapping.title, "Test Scenario");
    assert.equal(result.mapping.preconditions, "Prerequisites");
    assert.equal(result.mapping.steps, "Steps to Reproduce");
    assert.equal(result.mapping.expectedResult, "Expected Outcome");
    assert.equal(result.mapping.testData, "Input Data");
    assert.equal(result.mapping.priority, "Severity");
    assert.equal(result.mapping.tags, "Labels");
    assert.equal(result.records[0]?.readiness, "READY_FOR_REVIEW");
  });

  it("3. detects the header row even when preceded by a title row and blank rows", () => {
    const csv = [
      "Zendesk Agent Workspace Regression Suite - Q4,,,",
      ",,,",
      "Test Case ID,Test Case Title,Test Steps,Expected Result",
      "TC-101,Add internal note,Open ticket and submit internal note,Internal note is visible in timeline",
    ].join("\n");

    const bytes = csvBytes(csv);
    const parsed = parseWorkbookBuffer(bytes, "with-title-row.csv", bytes.byteLength);
    const result = processParsedWorksheet(parsed);

    assert.equal(result.headerRowNumber, 3);
    assert.equal(result.summary.totalDataRecords, 1);
    assert.equal(result.records[0]?.sourceRowNumber, 4);
    assert.equal(result.records[0]?.testCaseId, "TC-101");
    assert.equal(result.records[0]?.readiness, "READY_FOR_REVIEW");
  });

  it("4. normalizes headers containing whitespace, underscores, punctuation, and non-breaking spaces", () => {
    assert.equal(
      normalizeHeaderText("  \u00A0Test_Case\u00A0\u00A0ID:  "),
      "test case id",
    );

    const csv = [
      "  \u00A0Test_Case__ID\u00A0 ,  Test_Case_Title  ,  Test / Steps , Expected__Results ",
      "TC-55,Close solved ticket,Set status to Solved and submit,Ticket status updates to Solved",
    ].join("\n");

    const bytes = csvBytes(csv);
    const parsed = parseWorkbookBuffer(bytes, "messy-headers.csv", bytes.byteLength);
    const result = processParsedWorksheet(parsed);

    assert.equal(result.missingRequiredFields.length, 0);
    assert.equal(result.records[0]?.testCaseId, "TC-55");
    assert.equal(result.records[0]?.readiness, "READY_FOR_REVIEW");
  });

  it("5. parses an .xlsx Excel workbook with the recommended columns", () => {
    const bytes = xlsxBytes({
      "Test Cases": [
        ["Test Case ID", "Test Case Title", "Preconditions", "Test Steps", "Expected Result"],
        ["TC-201", "Create macro reply", "Macro exists", "Apply macro and submit", "Macro text populates reply editor"],
      ],
    });

    const parsed = parseWorkbookBuffer(bytes, "recommended.xlsx", bytes.byteLength);
    assert.equal(parsed.format, "xlsx");
    assert.deepEqual(parsed.sheetNames, ["Test Cases"]);

    const result = processParsedWorksheet(parsed);
    assert.equal(result.summary.readyForReviewCount, 1);
    assert.equal(result.records[0]?.title, "Create macro reply");
  });

  it("6. handles multi-sheet Excel workbooks and selects the most plausible sheet", () => {
    const bytes = xlsxBytes({
      Notes: [["Workbook Instructions"], ["Read before running"]],
      "Zendesk Cases": [
        ["Test Case ID", "Test Case Title", "Test Steps", "Expected Result"],
        ["TC-301", "Filter queue", "Click Open Tickets view", "Only open tickets are listed"],
        ["TC-302", "Sort by priority", "Click Priority column", "Urgent tickets appear first"],
      ],
      EmptyTab: [],
    });

    const parsed = parseWorkbookBuffer(bytes, "multi-sheet.xlsx", bytes.byteLength);
    assert.equal(parsed.sheetNames.length, 3);
    assert.equal(parsed.selectedSheetName, "Zendesk Cases");
    assert.ok(parsed.fileIssues.some((i) => i.code === "MULTIPLE_WORKSHEETS"));

    const defaultResult = processParsedWorksheet(parsed);
    assert.equal(defaultResult.summary.totalDataRecords, 2);

    const switchedResult = processParsedWorksheet(parsed, { sheetName: "Notes" });
    assert.equal(switchedResult.sheetName, "Notes");
    assert.ok(switchedResult.missingRequiredFields.length > 0);
  });

  it("7. handles empty files and header-only files safely", () => {
    assert.throws(
      () => validateImportFileMeta({ name: "empty.csv", size: 0 }),
      (err: unknown) =>
        err instanceof WorkbookImportError && err.code === "EMPTY_FILE",
    );

    const headerOnly = csvBytes("Test Case ID,Test Case Title,Test Steps,Expected Result\n");
    const parsed = parseWorkbookBuffer(headerOnly, "header-only.csv", headerOnly.byteLength);
    const result = processParsedWorksheet(parsed);
    assert.equal(result.summary.totalDataRecords, 0);
    assert.ok(result.fileIssues.some((i) => i.code === "NO_DATA_ROWS"));
  });

  it("8. detects missing required columns and flags mapping confirmation", () => {
    const csv = [
      "Test Case ID,Test Case Title,Priority",
      "TC-401,Verify ticket SLA badge,High",
    ].join("\n");

    const bytes = csvBytes(csv);
    const parsed = parseWorkbookBuffer(bytes, "missing-cols.csv", bytes.byteLength);
    const result = processParsedWorksheet(parsed);

    assert.equal(result.needsMappingConfirmation, true);
    assert.deepEqual(result.missingRequiredFields, ["steps", "expectedResult"]);
    assert.equal(result.records[0]?.readiness, "INCOMPLETE");
    assert.ok(result.fileIssues.some((i) => i.code === "MISSING_REQUIRED_MAPPING"));
  });

  it("9. detects duplicate and blank headers without losing column values", () => {
    const csv = [
      "Test Case ID,Test Case Title,,Test Steps,Expected Result,Priority,Priority",
      "TC-501,Verify tags,Extra Note,Open ticket,Tags visible,High,P1",
    ].join("\n");

    const bytes = csvBytes(csv);
    const parsed = parseWorkbookBuffer(bytes, "dup-blank-headers.csv", bytes.byteLength);
    const result = processParsedWorksheet(parsed);

    assert.ok(result.fileIssues.some((i) => i.code === "BLANK_HEADERS"));
    assert.ok(result.fileIssues.some((i) => i.code === "DUPLICATE_HEADERS"));
    assert.equal(result.records[0]?.sourceValues["(Blank Column 3)"], "Extra Note");
    assert.equal(result.records[0]?.sourceValues["Priority"], "High");
    assert.equal(result.records[0]?.sourceValues["Priority (2)"], "P1");
  });

  it("10. warns on duplicate test-case IDs while preserving both records", () => {
    const csv = [
      "Test Case ID,Test Case Title,Test Steps,Expected Result",
      "TC-DUP,First scenario,Step 1,Result 1",
      "TC-DUP,Second scenario,Step 2,Result 2",
    ].join("\n");

    const bytes = csvBytes(csv);
    const parsed = parseWorkbookBuffer(bytes, "duplicate-ids.csv", bytes.byteLength);
    const result = processParsedWorksheet(parsed);

    assert.equal(result.summary.totalDataRecords, 2);
    assert.ok(
      result.records[0]?.validationIssues.some((i) => i.code === "DUPLICATE_TEST_CASE_ID"),
    );
    assert.ok(
      result.records[1]?.validationIssues.some((i) => i.code === "DUPLICATE_TEST_CASE_ID"),
    );
  });

  it("11. skips empty and whitespace-only rows from usable test-case counts", () => {
    const csv = [
      "Test Case ID,Test Case Title,Test Steps,Expected Result",
      "TC-601,Valid row,Click button,Panel opens",
      "   ,  ,   ,  ",
      ",,,",
      "TC-602,Second valid row,Submit form,Toast appears",
    ].join("\n");

    const bytes = csvBytes(csv);
    const parsed = parseWorkbookBuffer(bytes, "whitespace-rows.csv", bytes.byteLength);
    const result = processParsedWorksheet(parsed);

    assert.equal(result.summary.totalDataRecords, 2);
    assert.equal(result.summary.skippedEmptyRowCount, 2);
  });

  it("12. preserves multiline test-step cells while normalizing ordered steps", () => {
    const csv = [
      "Test Case ID,Test Case Title,Test Steps,Expected Result",
      'TC-701,Multiline ticket flow,"1. Open Zendesk ticket\n2. Add public reply\n3. Click Submit as Pending",Status changes to Pending',
    ].join("\n");

    const bytes = csvBytes(csv);
    const parsed = parseWorkbookBuffer(bytes, "multiline.csv", bytes.byteLength);
    const result = processParsedWorksheet(parsed);

    const record = result.records[0]!;
    assert.equal(
      record.stepsOriginal,
      "1. Open Zendesk ticket\n2. Add public reply\n3. Click Submit as Pending",
    );
    assert.equal(record.steps.length, 3);
    assert.equal(record.steps[0]?.order, 1);
    assert.equal(record.steps[0]?.text, "Open Zendesk ticket");
    assert.equal(record.steps[2]?.text, "Click Submit as Pending");
  });

  it("13. marks records missing expected results or steps as INCOMPLETE", () => {
    const csv = [
      "Test Case ID,Test Case Title,Test Steps,Expected Result",
      "TC-801,Missing expected,Open ticket view,",
      "TC-802,Missing steps,,Ticket loads",
    ].join("\n");

    const bytes = csvBytes(csv);
    const parsed = parseWorkbookBuffer(bytes, "incomplete-rows.csv", bytes.byteLength);
    const result = processParsedWorksheet(parsed);

    assert.equal(result.summary.incompleteCount, 2);
    assert.equal(result.records[0]?.readiness, "INCOMPLETE");
    assert.equal(result.records[1]?.readiness, "INCOMPLETE");
    assert.ok(
      result.records[0]?.validationIssues.some((i) => i.code === "MISSING_EXPECTED_RESULT"),
    );
    assert.ok(
      result.records[1]?.validationIssues.some((i) => i.code === "MISSING_STEPS"),
    );
  });

  it("14. flags ambiguous column mappings and updates validation when user remaps", () => {
    const csv = [
      "Test Case ID,Description,Test Steps,Expected Result",
      "TC-901,Verify agent signature,Open reply box,Signature appears",
    ].join("\n");

    const bytes = csvBytes(csv);
    const parsed = parseWorkbookBuffer(bytes, "ambiguous.csv", bytes.byteLength);
    const initial = processParsedWorksheet(parsed);

    assert.equal(initial.needsMappingConfirmation, true);
    assert.deepEqual(initial.ambiguousFields.title, ["Description"]);

    // User confirms mapping explicitly
    const confirmed = processParsedWorksheet(parsed, {
      mappingOverride: {
        ...initial.mapping,
        title: "Description",
      },
    });
    assert.equal(confirmed.needsMappingConfirmation, false);
    assert.equal(confirmed.records[0]?.readiness, "READY_FOR_REVIEW");
  });

  it("15. rejects unsupported, disguised, malformed, and oversized files safely", () => {
    assert.throws(
      () => validateImportFileMeta({ name: "notes.txt", size: 100 }),
      (err: unknown) =>
        err instanceof WorkbookImportError && err.code === "UNSUPPORTED_EXTENSION",
    );

    assert.throws(
      () =>
        validateImportFileMeta({
          name: "huge.xlsx",
          size: MAX_WORKBOOK_FILE_BYTES + 1,
        }),
      (err: unknown) =>
        err instanceof WorkbookImportError && err.code === "FILE_TOO_LARGE",
    );

    const pngDisguisedAsCsv = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    assert.throws(
      () => parseWorkbookBuffer(pngDisguisedAsCsv, "fake.csv", pngDisguisedAsCsv.byteLength),
      (err: unknown) =>
        err instanceof WorkbookImportError && err.code === "BINARY_AS_CSV",
    );

    const textDisguisedAsXlsx = csvBytes("not really a zip workbook");
    assert.throws(
      () => parseWorkbookBuffer(textDisguisedAsXlsx, "fake.xlsx", textDisguisedAsXlsx.byteLength),
      (err: unknown) =>
        err instanceof WorkbookImportError && err.code === "MALFORMED_XLSX",
    );
  });

  it("16. preserves all original source columns and unmapped metadata", () => {
    const csv = [
      "Test Case ID,Test Case Title,Test Steps,Expected Result,Zendesk Area,Owner",
      "TC-1001,Verify macro,Apply macro,Text inserted,Ticketing,QA Team",
    ].join("\n");

    const bytes = csvBytes(csv);
    const parsed = parseWorkbookBuffer(bytes, "extra-metadata.csv", bytes.byteLength);
    const result = processParsedWorksheet(parsed);

    assert.deepEqual(result.records[0]?.sourceValues, {
      "Test Case ID": "TC-1001",
      "Test Case Title": "Verify macro",
      "Test Steps": "Apply macro",
      "Expected Result": "Text inserted",
      "Zendesk Area": "Ticketing",
      Owner: "QA Team",
    });
  });

  it("17. handles the Megaworld Cognigy UAT (Defect Tracker).csv reference format safely", () => {
    const defectTrackerCsv = [
      "Megaworld Cognigy UAT (Defect Tracker),,,,,,,,",
      ",,,,,,,,",
      "Defect ID,Module,Description,Actual Result,Expected Result,Severity,Status,Reported By,Remarks",
      "DEF-001,Chat Widget,Bot greeting fails to load on page refresh,Blank frame shown,Greeting card renders within 3s,High,Open,QA Lead,Needs retest",
      "DEF-002,Handover,Agent transfer button stays disabled,Button remains greyed out,Agent queue opens,Critical,In Progress,Tester 2,",
      ",,,,,,,,",
    ].join("\n");

    const bytes = csvBytes(defectTrackerCsv);
    const parsed = parseWorkbookBuffer(
      bytes,
      "Megaworld Cognigy UAT (Defect Tracker).csv",
      bytes.byteLength,
    );
    const result = processParsedWorksheet(parsed);

    // Detects row 3 header despite row 1 title row & row 2 spacer
    assert.equal(result.headerRowNumber, 3);
    assert.equal(result.isDefectTrackerLike, true);
    assert.equal(result.needsMappingConfirmation, true);

    // Ignores trailing empty row
    assert.equal(result.summary.totalDataRecords, 2);

    // Does NOT silently convert defect Description into executable Test Steps
    assert.equal(result.mapping.steps, null);
    assert.equal(result.records[0]?.steps.length, 0);
    assert.equal(result.records[0]?.stepsOriginal, "");

    // Preserves all original defect-tracker columns & values
    assert.equal(result.records[0]?.sourceValues["Defect ID"], "DEF-001");
    assert.equal(
      result.records[0]?.sourceValues["Actual Result"],
      "Blank frame shown",
    );
    assert.equal(result.records[0]?.sourceValues["Reported By"], "QA Lead");

    // Flags missing test-case information & defect-tracker schema warning
    assert.ok(result.fileIssues.some((i) => i.code === "DEFECT_TRACKER_DETECTED"));
    assert.ok(result.fileIssues.some((i) => i.code === "MISSING_REQUIRED_MAPPING"));

    // Never classifies records as executed PASS/FAIL
    assert.notEqual(result.records[0]?.readiness, "READY_FOR_REVIEW");
  });
});
