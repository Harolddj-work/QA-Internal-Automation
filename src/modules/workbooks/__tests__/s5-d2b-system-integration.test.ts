import assert from "node:assert/strict";
import test from "node:test";
import ExcelJS from "exceljs";
import { parseAsyncVerificationConfig } from "../../../../apps/worker/src/qa/async-verification.ts";
import {
  diffExcelImportAgainstExisting,
  prepareCaseWorkbookFromExcel,
} from "../../test-cases/services/qa-case-import.ts";
import { prepareLibraryCases } from "../../test-cases/services/qa-preparation.ts";
import type { LibraryCase } from "../../reviews/services/qa-workflow.ts";
import { resolveBrowserAuthoring } from "../../../../apps/worker/src/conversion/utils/browser-authoring.ts";
import { WorkbookMetadataError } from "../../../../apps/worker/src/pipeline/workbook-metadata.ts";

test("REG-S5-008 prepares the public ticket and only accepts correlation for the recognized plan", async () => {
  const row: LibraryCase = {
    id: "topic-ticket", case_key: "REG-S5-008", current_version: 1, retired: false,
    content: {
      title: "New Topic is detected on a new ticket", channel: "Web",
      precondition: "Zendesk Agent account connected. Preceding case REG-S5-007 completed. Intelligent Triage enabled on sandbox.",
      testData: [
        "URL: https://bankislamsupport1796967976.zendesk.com/agent/home/tickets",
        "Subject: Need to replace my debit card",
        "Description: My debit card chip is damaged and the ATM can't read it. How do I get a new one?",
      ].join("\n"),
      steps: [
        "1. Navigate to the URL in Test Data",
        "2. Click Add (top left) and choose Ticket.",
        "3. Fill in a Subject and Description that clearly match the new topic. Set the description as a public reply.",
        "4. Set the action next to Submit to 'Stay on ticket', then click 'Submit as New'.",
        "5. Wait a moment and check the Topic shown under the ticket title.",
      ].join("\n"),
      expected: "The Topic under the ticket title matches the new topic.",
      method: "exact", assertionMethods: {}, draft: false,
      asyncVerification: parseAsyncVerificationConfig({
        source: "zendesk_classification", target: "assigned_topic", expectedField: "assigned_topic",
        expectedState: "REG Card Replacement Request",
      }),
    },
  };
  const prepare = async () => (await prepareLibraryCases([row], undefined, undefined, { deterministicOnly: true }))[0]!;
  const ready = await prepare();
  assert.equal(ready.status, "READY", ready.reasons.join("\n"));
  assert.ok(ready.assertions?.some(a => a.includes("assigned_topic")));
  row.content.steps += "\n6. Do something else";
  assert.ok((await prepare()).reasons.some(r => r.includes("numeric ticket target")));
});

const HEADERS = [
  "Test Case ID",
  "Channel",
  "Actor/Role",
  "Test Scenario",
  "Pre-Condition",
  "Test Data",
  "Test Steps",
  "Expected Output",
  "Actual Result",
  "Status",
  "Remarks",
];

const META_HEADERS = [
  "Schema Version",
  "Test Case ID",
  "Case Version",
  "Requires (JSON)",
  "Outputs (JSON)",
  "Primary Identity",
  "Observer Identity",
  "Observer Domain",
  "Observer Check (JSON)",
  "Mutation Mode",
  "Resource Type",
  "Unique Name Prefix",
  "Cleanup Policy",
  "Async Verification (JSON)",
  "Semantic Evaluation (JSON)",
];

async function toBuffer(wb: ExcelJS.Workbook): Promise<ArrayBuffer> {
  const buf = await wb.xlsx.writeBuffer();
  const u8 = new Uint8Array(buf as ArrayBuffer);
  return u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);
}

test("Package A: SMTP instructions never ask for a webmail URL and hybrid Channel=Email + Web compiles READY", async () => {
  // 1. Prose email with connected SMTP/IMAP does not demand webmail URL
  const authored = resolveBrowserAuthoring(
    {
      channel: "Email",
      testData: "TO: support@example.test\nSUBJECT: Card issue\nBODY: Charged twice",
      testSteps: "1. Customer sends an email to support@example.test",
      expectedOutput: "Topic matches",
    },
    { hasSmtpConnection: true },
  );
  assert.equal(authored.questions.some((q) => /webmail URL/i.test(q.prompt)), false);

  // 2. Hybrid Email + Web case with strict syntax compiles READY deterministically
  const hybridCase: LibraryCase = {
    id: "hybrid-1",
    case_key: "HYB-001",
    current_version: 1,
    retired: false,
    content: {
      title: "Send email via SMTP then verify ticket in Support UI",
      precondition: "SMTP and Zendesk connected",
      channel: "Email",
      actorRole: "Customer / Agent",
      testData: [
        "TO: support@example.test",
        "SUBJECT: Credit Card Duplicate Charge",
        "BODY: I was charged twice on my card.",
        "URL: https://example.zendesk.com/agent/tickets/402",
      ].join("\n"),
      steps: [
        "1. Send email using Test Data",
        "2. Navigate to the URL in Test Data",
        '3. Wait for heading "Ticket #402" to be visible',
      ].join("\n"),
      expected: 'The "Ticket #402" heading is visible',
      method: "exact",
      assertionMethods: {},
      draft: false,
    },
  };

  const withSmtp = await prepareLibraryCases([hybridCase], undefined, undefined, {
    deterministicOnly: true,
    hasEmailConnection: true,
  });
  assert.equal(withSmtp[0]?.status, "READY");
  assert.equal(withSmtp[0]?.reasons.length, 0);

  // 3. Missing SMTP connection produces clear connection requirement
  const withoutSmtp = await prepareLibraryCases([hybridCase], undefined, undefined, {
    deterministicOnly: true,
    hasEmailConnection: false,
  });
  assert.ok(withoutSmtp[0]?.reasons.some((r) => /Connect an Email \(SMTP \/ IMAP\) mailbox/i.test(r)));
});

test("Package B: diffExcelImportAgainstExisting detects metadata-only changes and SheetJS fallback matches ExcelJS QA Metadata validation", async () => {
  const wb1 = new ExcelJS.Workbook();
  const tc1 = wb1.addWorksheet("Test Cases");
  tc1.addRow(HEADERS);
  tc1.addRow([
    "META-001",
    "Web",
    "Admin",
    "Create private filter",
    "Authenticated",
    "URL: https://example.test/filters",
    "1. Navigate to the URL in Test Data",
    'The "Filters" heading is visible',
    "",
    "",
    "",
  ]);
  const meta1 = wb1.addWorksheet("QA Metadata");
  meta1.addRow(META_HEADERS);
  meta1.addRow(["1.0", "META-001", "1", "", "", "admin", "agent", "", "", "create", "private_filter", "QA_FLT", "defer_until_dependents_complete", "", ""]);

  const buf1 = await toBuffer(wb1);
  const excelImport = await prepareCaseWorkbookFromExcel(buf1, "meta.xlsx", buf1.byteLength);
  assert.equal(excelImport.cases.length, 1);
  assert.equal(excelImport.cases[0]?.content.identity?.primary, "admin");
  assert.equal(excelImport.cases[0]?.content.mutation?.mode, "create");

  // SheetJS fallback produces identical parsed metadata
  const sheetJsImport = await prepareCaseWorkbookFromExcel(buf1, "meta.xlsx", buf1.byteLength, {
    readWorkbookFn: async () => {
      throw new Error("Simulated ExcelJS failure");
    },
  });
  assert.equal(sheetJsImport.cases.length, 1);
  assert.equal(sheetJsImport.cases[0]?.content.identity?.primary, "admin");
  assert.equal(sheetJsImport.cases[0]?.content.mutation?.mode, "create");

  // Semantically identical metadata -> unchangedCount = 1 (no unnecessary version increment)
  const existingLib: LibraryCase[] = [
    {
      id: "id-1",
      case_key: "META-001",
      current_version: 1,
      retired: false,
      content: excelImport.cases[0]!.content,
    },
  ];
  const sameDiff = diffExcelImportAgainstExisting(sheetJsImport.cases, existingLib);
  assert.equal(sameDiff.unchangedCount, 1);
  assert.equal(sameDiff.modifiedCount, 0);

  // Metadata-only change (mutation mode updated from create -> update) -> detected as modified!
  const wb2 = new ExcelJS.Workbook();
  const tc2 = wb2.addWorksheet("Test Cases");
  tc2.addRow(HEADERS);
  tc2.addRow([
    "META-001",
    "Web",
    "Admin",
    "Create private filter",
    "Authenticated",
    "URL: https://example.test/filters",
    "1. Navigate to the URL in Test Data",
    'The "Filters" heading is visible',
    "",
    "",
    "",
  ]);
  const meta2 = wb2.addWorksheet("QA Metadata");
  meta2.addRow(META_HEADERS);
  meta2.addRow(["1.0", "META-001", "1", "", "", "admin", "agent", "", "", "update", "private_filter", "QA_FLT", "defer_until_dependents_complete", "", ""]);
  const buf2 = await toBuffer(wb2);
  const imp2 = await prepareCaseWorkbookFromExcel(buf2, "meta.xlsx", buf2.byteLength);
  const changedDiff = diffExcelImportAgainstExisting(imp2.cases, existingLib);
  assert.equal(changedDiff.modifiedCount, 1);
  assert.equal(changedDiff.unchangedCount, 0);

  // Invalid metadata in SheetJS fallback throws WorkbookMetadataError (never silently discarded)
  const badWb = new ExcelJS.Workbook();
  const badTc = badWb.addWorksheet("Test Cases");
  badTc.addRow(HEADERS);
  badTc.addRow(["META-001", "Web", "Admin", "Case", "Pre", "URL: https://example.test", "1. Navigate to the URL in Test Data", "#ok is visible", "", "", ""]);
  const badMeta = badWb.addWorksheet("QA Metadata");
  badMeta.addRow(META_HEADERS);
  badMeta.addRow(["9.9", "META-001"]);
  const badBuf = await toBuffer(badWb);
  await assert.rejects(
    () =>
      prepareCaseWorkbookFromExcel(badBuf, "bad.xlsx", badBuf.byteLength, {
        readWorkbookFn: async () => {
          throw new Error("Simulated ExcelJS failure");
        },
      }),
    WorkbookMetadataError,
  );
});

test("Package C & D4: deduplicates strict step errors and allows G7 semanticEvaluation / G6 asyncVerification to satisfy Expected Output", async () => {
  // 1. Duplicate validation error fix: each unmappable strict step appears ONCE
  const badStepCase: LibraryCase = {
    id: "dedup-1",
    case_key: "DEDUP-001",
    current_version: 1,
    retired: false,
    content: {
      title: "Unmapped prose step",
      precondition: "Signed in",
      channel: "Web",
      testData: "",
      steps: "1. Log in to Zendesk\n2. Use the menu",
      expected: "Something happens",
      method: "exact",
      assertionMethods: {},
      draft: false,
    },
  };
  const dedupRes = await prepareLibraryCases([badStepCase], undefined, undefined, { deterministicOnly: true });
  assert.equal(dedupRes[0]?.status, "NEEDS_CLARIFICATION");
  const logMentions = (dedupRes[0]?.reasons ?? []).filter((r) => r.includes("Log in to Zendesk"));
  assert.equal(logMentions.length, 1, `Expected 1 mention of step 1, got ${logMentions.length}: ${JSON.stringify(logMentions)}`);

  // 2. G7 semanticEvaluation satisfies Expected Output without requiring redundant deterministic assertion
  const g7Case: LibraryCase = {
    id: "g7-1",
    case_key: "G7-PREP-001",
    current_version: 1,
    retired: false,
    content: {
      title: "Copilot Expand semantic check",
      precondition: "Agent signed in",
      channel: "Web",
      testData: "URL: https://example.zendesk.com/agent/tickets/402",
      steps: [
        "1. Navigate to the URL in Test Data",
        '2. Click button "Expand"',
      ].join("\n"),
      expected: "The reply is rewritten into a fuller version keeping the same meaning.",
      method: "exact",
      assertionMethods: {},
      draft: false,
      semanticEvaluation: {
        enabled: true,
        locator: { strategy: "css", value: "#reply-box" },
        method: "hybrid",
        referenceAnswer: "Your card has been blocked; please visit a branch for a replacement.",
        requiredFacts: ["blocked", "branch"],
        maxCaptureChars: 2000,
        thresholds: { passMin: 85, reviewMin: 65, calibrated: false },
      },
    },
  };
  const g7Prep = await prepareLibraryCases([g7Case], undefined, undefined, { deterministicOnly: true });
  assert.equal(g7Prep[0]?.status, "READY");
  assert.ok(g7Prep[0]?.assertions?.some((a) => /Semantic evaluation \(hybrid\)/i.test(a)));
});
