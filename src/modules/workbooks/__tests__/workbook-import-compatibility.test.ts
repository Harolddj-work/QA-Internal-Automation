import assert from "node:assert/strict";
import { describe, it } from "node:test";
import ExcelJS from "exceljs";
import JSZip from "jszip";
import { readWorkbook } from "../../../../apps/worker/src/pipeline/readWorkbook.ts";
import {
  prepareCaseWorkbookFromExcel,
  resolveExcelImportConflicts,
} from "../../test-cases/services/qa-case-import.ts";
import {
  createInitialImportLifecycleState,
  resolveImportLifecycleSubtitle,
  resolveImportStatusDisplay,
  transitionImportLifecycle,
} from "../services/import-lifecycle.ts";
import { parseWorkbookBuffer } from "../services/workbook-parser.ts";
import { detectWorkbookConnections } from "../services/auth-requirements.ts";
import type { LibraryCase } from "../../reviews/services/qa-workflow.ts";

const GOLDEN_HEADERS = [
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

async function buildWorkbookBuffer(
  sheets: Array<{ name: string; rows: Array<Array<string | number>>; noteCell?: { ref: string; note: string } }>,
): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  for (const sheetDef of sheets) {
    const ws = wb.addWorksheet(sheetDef.name);
    for (const row of sheetDef.rows) {
      ws.addRow(row);
    }
    if (sheetDef.noteCell) {
      ws.getCell(sheetDef.noteCell.ref).note = sheetDef.noteCell.note;
    }
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

async function applySpreadsheetMlPrefix(buffer: Buffer, prefix: string): Promise<Buffer> {
  const zip = await JSZip.loadAsync(buffer);
  const ns = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
  for (const entry of Object.values(zip.files)) {
    if (entry.dir) continue;
    if (!/^xl\/(?:workbook|worksheets\/sheet\d+|sharedStrings|styles)\.xml$/i.test(entry.name)) continue;
    const xml = await entry.async("string");
    if (!xml.includes(`xmlns="${ns}"`)) continue;
    const withPrefixedDecl = xml.replace(`xmlns="${ns}"`, `xmlns:${prefix}="${ns}"`);
    const prefixed = withPrefixedDecl.replace(/<!\[CDATA\[[\s\S]*?\]\]>|<!--[\s\S]*?-->|<\/?[^>]+>/g, (token) => {
      if (token.startsWith("<![CDATA[") || token.startsWith("<!--") || token.startsWith("<?")) return token;
      return token.replace(/^<(\/?)([A-Za-z_][\w.-]*)(?=[\s/>])/, `<$1${prefix}:$2`);
    });
    zip.file(entry.name, prefixed);
  }
  return zip.generateAsync({ type: "nodebuffer" });
}

describe("Package 1D — Workbook Import Compatibility, Safe Fallback, and Import Lifecycle", () => {
  it("1. loads a standard unprefixed Excel workbook without unnecessary normalization", async () => {
    const buf = await buildWorkbookBuffer([
      {
        name: "Test Cases",
        rows: [
          GOLDEN_HEADERS,
          [
            "TC-001",
            "Web",
            "Agent",
            "Verify ticket list",
            "Signed in",
            "URL: https://example.zendesk.com/agent/tickets/1",
            "1. Navigate to the URL in Test Data",
            'The text "Ticket #1" is displayed',
            "",
            "",
            "",
          ],
        ],
      },
    ]);

    const wb = await readWorkbook(buf);
    assert.equal(wb.worksheets.length, 1);
    const imported = await prepareCaseWorkbookFromExcel(buf, "standard.xlsx", buf.byteLength);
    assert.equal(imported.cases.length, 1);
    assert.equal(imported.cases[0]?.key, "TC-001");
    assert.equal(imported.cases[0]?.content.channel, "Web");
    assert.equal(imported.cases[0]?.content.actorRole, "Agent");
  });

  it("2. supports namespace-prefixed x:workbook without mutating original bytes", async () => {
    const base = await buildWorkbookBuffer([
      {
        name: "Test Cases",
        rows: [
          GOLDEN_HEADERS,
          [
            "REG-001",
            "Web",
            "Agent",
            "Namespace x:workbook test",
            "Precond",
            "URL: https://example.zendesk.com/agent/tickets/402\nRequester Email: user@gmail.com",
            '1. Navigate to the URL in Test Data\n2. Wait for [data-test-id="via"] to be visible',
            '[data-test-id="via"] displays "Via email"',
            "",
            "",
            "",
          ],
        ],
      },
    ]);
    const prefixed = await applySpreadsheetMlPrefix(base, "x");
    const originalCopy = Buffer.from(prefixed);

    const imported = await prepareCaseWorkbookFromExcel(prefixed, "prefixed-x.xlsx", prefixed.byteLength);
    assert.equal(imported.cases.length, 1);
    assert.equal(imported.cases[0]?.key, "REG-001");
    assert.equal(imported.cases[0]?.content.channel, "Web");
    assert.equal(imported.cases[0]?.content.actorRole, "Agent");
    assert.match(imported.cases[0]?.content.steps ?? "", /\n2\. Wait for/);
    // Original buffer bytes must remain completely untouched
    assert.equal(Buffer.compare(prefixed, originalCopy), 0);

    // Package 1A reverification on imported content with @gmail.com requester
    const conn = detectWorkbookConnections([imported.cases[0]!.content]);
    assert.equal(conn.zendesk_account.detected, true);
    assert.equal(conn.gmail.detected, false);
  });

  it("3. supports namespace-prefixed ns0:workbook", async () => {
    const base = await buildWorkbookBuffer([
      {
        name: "Test Cases",
        rows: [
          GOLDEN_HEADERS,
          [
            "REG-NS0-1",
            "Web",
            "Agent",
            "Namespace ns0:workbook test",
            "Precond",
            "URL: https://example.com",
            "1. Navigate to the URL in Test Data",
            'The text "OK" is displayed',
            "",
            "",
            "",
          ],
        ],
      },
    ]);
    const prefixed = await applySpreadsheetMlPrefix(base, "ns0");

    const wb = await readWorkbook(prefixed);
    assert.equal(wb.worksheets[0]?.name, "Test Cases");
    const imported = await prepareCaseWorkbookFromExcel(prefixed, "prefixed-ns0.xlsx", prefixed.byteLength);
    assert.equal(imported.cases.length, 1);
    assert.equal(imported.cases[0]?.key, "REG-NS0-1");
  });

  it("4. preserves mixed XML namespaces, r:id relationships, and workbook metadata", async () => {
    const base = await buildWorkbookBuffer([
      {
        name: "Sheet Alpha",
        rows: [
          GOLDEN_HEADERS,
          [
            "MIX-01",
            "Web",
            "Agent",
            "Preserve r:id and x:tags",
            "Precond",
            "URL: https://example.com\nLiteral: <x:keep> stays intact",
            "1. Navigate to the URL in Test Data",
            'The text "OK" is displayed',
            "",
            "",
            "",
          ],
        ],
      },
    ]);
    const prefixed = await applySpreadsheetMlPrefix(base, "x");
    const wb = await readWorkbook(prefixed);
    assert.equal(wb.worksheets[0]?.name, "Sheet Alpha");
    const imported = await prepareCaseWorkbookFromExcel(prefixed, "mixed-ns.xlsx", prefixed.byteLength);
    assert.equal(imported.cases.length, 1);
    assert.equal(imported.cases[0]?.content.sourceSheet, "Sheet Alpha");
    assert.match(imported.cases[0]?.content.testData ?? "", /<x:keep>/);
  });

  it("5. preserves existing comment relationship normalization alongside namespace normalization", async () => {
    const base = await buildWorkbookBuffer([
      {
        name: "Test Cases",
        rows: [
          GOLDEN_HEADERS,
          [
            "NOTE-01",
            "Web",
            "Agent",
            "Comment recovery test",
            "Precond",
            "URL: https://example.com",
            "1. Navigate to the URL in Test Data",
            'The text "Done" is displayed',
            "",
            "",
            "",
          ],
        ],
        noteCell: { ref: "A2", note: "Important QA note" },
      },
    ]);
    const zip = await JSZip.loadAsync(base);
    const rels = zip.file("xl/worksheets/_rels/sheet1.xml.rels");
    if (rels) {
      const relXml = await rels.async("string");
      zip.file("xl/worksheets/_rels/sheet1.xml.rels", relXml.replace(/\.\.\/comments1\.xml/g, "/xl/comments1.xml"));
    }
    const mutated = await zip.generateAsync({ type: "nodebuffer" });
    const prefixedAndMutated = await applySpreadsheetMlPrefix(mutated, "x");

    const wb = await readWorkbook(prefixedAndMutated);
    assert.equal(wb.worksheets.length, 1);
    const imported = await prepareCaseWorkbookFromExcel(prefixedAndMutated, "comments-and-ns.xlsx", prefixedAndMutated.byteLength);
    assert.equal(imported.cases.length, 1);
    assert.equal(imported.cases[0]?.key, "NOTE-01");
  });

  it("6. falls back safely to SheetJS when ExcelJS throws a recoverable compatibility error", async () => {
    const buf = await buildWorkbookBuffer([
      {
        name: "Regression Suite",
        rows: [
          GOLDEN_HEADERS,
          [
            "FB-001",
            "Web",
            "Agent",
            "Fallback verification",
            "Precond",
            "URL: https://example.com\nKey: Val",
            "1. Navigate to the URL in Test Data\n2. Wait for #app to be visible",
            '#app displays "Ready"',
            "",
            "",
            "",
          ],
        ],
      },
    ]);

    const imported = await prepareCaseWorkbookFromExcel(buf, "fallback.xlsx", buf.byteLength, {
      readWorkbookFn: async () => {
        throw new TypeError("Cannot read properties of undefined (reading 'sheets')");
      },
    });

    assert.equal(imported.cases.length, 1);
    assert.equal(imported.cases[0]?.key, "FB-001");
    assert.equal(imported.cases[0]?.content.channel, "Web");
    assert.equal(imported.cases[0]?.content.actorRole, "Agent");
    assert.equal(imported.cases[0]?.content.sourceFile, "fallback.xlsx");
    assert.equal(imported.cases[0]?.content.sourceSheet, "Regression Suite");
    assert.match(imported.cases[0]?.content.steps ?? "", /\n2\. Wait for #app/);
    assert.deepEqual(imported.sheetsProcessed, ["Regression Suite"]);
  });

  it("7 & 8. throws a clear actionable error when both parsers fail or workbook is corrupted", async () => {
    const corrupt = Buffer.from("not-a-valid-zip-or-xlsx-file", "utf8");
    await assert.rejects(
      () => prepareCaseWorkbookFromExcel(corrupt, "corrupt.xlsx", corrupt.byteLength),
      (err: unknown) => {
        assert.ok(err instanceof Error);
        assert.doesNotMatch(err.message, /reading 'sheets'/);
        assert.match(err.message, /valid \.xlsx|valid Excel workbook/i);
        return true;
      },
    );
  });

  it("9 & 10. handles empty and header-only workbooks safely without uncaught TypeErrors", async () => {
    const emptyBuf = await buildWorkbookBuffer([{ name: "Empty", rows: [] }]);
    await assert.rejects(
      () => prepareCaseWorkbookFromExcel(emptyBuf, "empty.xlsx", emptyBuf.byteLength),
      (err: unknown) => {
        assert.ok(err instanceof Error);
        assert.doesNotMatch(err.message, /reading 'sheets'/);
        return true;
      },
    );

    const headerOnlyBuf = await buildWorkbookBuffer([
      { name: "Test Cases", rows: [GOLDEN_HEADERS] },
    ]);
    const headerOnly = await prepareCaseWorkbookFromExcel(headerOnlyBuf, "header-only.xlsx", headerOnlyBuf.byteLength);
    assert.equal(headerOnly.cases.length, 0);
  });

  it("11, 12 & 13. supports multi-worksheet imports, excludes Terms Registry/FAQs, and filters by selected sheet", async () => {
    const buf = await buildWorkbookBuffer([
      {
        name: "Suite A",
        rows: [
          GOLDEN_HEADERS,
          ["A-1", "Web", "Agent", "Case A", "Pre", "URL: https://a.test", "1. Navigate to the URL in Test Data", 'The text "A" is displayed'],
        ],
      },
      {
        name: "Suite B",
        rows: [
          GOLDEN_HEADERS,
          ["B-1", "Web", "Agent", "Case B", "Pre", "URL: https://b.test", "1. Navigate to the URL in Test Data", 'The text "B" is displayed'],
        ],
      },
      {
        name: "Terms Registry",
        rows: [
          GOLDEN_HEADERS,
          ["REF-1", "Web", "Agent", "Reference", "Pre", "URL: https://ref.test", "1. Navigate to the URL in Test Data", 'The text "R" is displayed'],
        ],
      },
      {
        name: "FAQs",
        rows: [
          GOLDEN_HEADERS,
          ["FAQ-1", "Web", "Agent", "FAQ", "Pre", "URL: https://faq.test", "1. Navigate to the URL in Test Data", 'The text "F" is displayed'],
        ],
      },
    ]);

    const all = await prepareCaseWorkbookFromExcel(buf, "multi.xlsx", buf.byteLength);
    assert.deepEqual(all.availableSheets, ["Suite A", "Suite B"]);
    assert.deepEqual(all.sheetsProcessed, ["Suite A", "Suite B"]);
    assert.deepEqual(all.cases.map((c) => c.key), ["A-1", "B-1"]);

    const filtered = await prepareCaseWorkbookFromExcel(buf, "multi.xlsx", buf.byteLength, { sheetName: "Suite B" });
    assert.deepEqual(filtered.sheetsProcessed, ["Suite B"]);
    assert.deepEqual(filtered.cases.map((c) => c.key), ["B-1"]);

    await assert.rejects(
      () => prepareCaseWorkbookFromExcel(buf, "multi.xlsx", buf.byteLength, { sheetName: "Missing Sheet" }),
      /Worksheet "Missing Sheet" was not found/,
    );
  });

  it("14. preserves multiline Test Data, Test Steps, and Expected Output across x:workbook and SheetJS preview", async () => {
    const multilineData = "URL: https://example.zendesk.com/agent/tickets/402\nRequester Name: Kalix Cenex\nRequester Email: cenexkalix@gmail.com";
    const multilineSteps = '1. Navigate to the URL in Test Data\n2. Wait for [data-test-id="a"] to be visible\n3. Wait for [data-test-id="b"] to be visible';
    const multilineExpected = '[data-test-id="a"] displays "Kalix Cenex"\n[data-test-id="b"] displays "cenexkalix@gmail.com"';

    const base = await buildWorkbookBuffer([
      {
        name: "Test Cases",
        rows: [
          GOLDEN_HEADERS,
          ["ML-01", "Web", "Agent", "Multiline test", "Pre", multilineData, multilineSteps, multilineExpected],
        ],
      },
    ]);
    const prefixed = await applySpreadsheetMlPrefix(base, "x");
    const preview = parseWorkbookBuffer(prefixed, "multiline.xlsx", prefixed.byteLength);
    assert.equal(preview.sheetNames.length, 1);

    const imported = await prepareCaseWorkbookFromExcel(prefixed, "multiline.xlsx", prefixed.byteLength);
    assert.equal(imported.cases[0]?.content.testData, multilineData);
    assert.equal(imported.cases[0]?.content.steps, multilineSteps);
    assert.equal(imported.cases[0]?.content.expected, multilineExpected);
  });

  it("15 & 16. preserves structured conversation config on re-import and separates colliding IDs across files", () => {
    const existing: Pick<LibraryCase, "case_key" | "content">[] = [
      {
        case_key: "CHAT-1",
        content: {
          title: "Chat flow",
          precondition: "",
          testData: "",
          steps: "Navigate to https://chat.example.com",
          expected: "Each bot reply matches its configured expectation.",
          method: "exact",
          assertionMethods: {},
          draft: false,
          sourceFile: "same.xlsx",
          sourceSheet: "Chat",
          conversation: {
            url: "https://chat.example.com",
            inputSelector: "#chat-input",
            sendSelector: "#chat-send",
            replySelector: ".bot-reply",
            turns: [{ input: "Hi", answers: ["Hello"], method: "contains" }],
          },
        },
      },
    ];

    const sameFileReimport = resolveExcelImportConflicts(
      [{
        key: "CHAT-1",
        needsCredentialReview: false,
        content: {
          title: "Chat flow",
          precondition: "",
          testData: "",
          steps: "1. Open chat",
          expected: "Bot responds",
          method: "exact",
          assertionMethods: {},
          draft: false,
          sourceFile: "same.xlsx",
          sourceSheet: "Chat",
        },
      }],
      existing,
      "same.xlsx",
    );
    assert.equal(sameFileReimport.separatedCount, 0);
    assert.equal(sameFileReimport.cases[0]?.key, "CHAT-1");
    assert.equal(sameFileReimport.cases[0]?.content.conversation?.url, "https://chat.example.com");

    const differentFileConflict = resolveExcelImportConflicts(
      [{
        key: "CHAT-1",
        needsCredentialReview: false,
        content: {
          title: "Different file case",
          precondition: "",
          testData: "",
          steps: "1. Navigate to https://other.test",
          expected: 'The text "Other" is displayed',
          method: "exact",
          assertionMethods: {},
          draft: false,
          sourceFile: "other.xlsx",
          sourceSheet: "Test Cases",
        },
      }],
      existing,
      "other.xlsx",
    );
    assert.equal(differentFileConflict.separatedCount, 1);
    assert.notEqual(differentFileConflict.cases[0]?.key, "CHAT-1");
  });

  it("17, 18, 19, 20, 21 & 22. enforces accurate frontend import lifecycle transitions, failure states, preview cancel, zero-case rejection, and stale upload guards", () => {
    // Full happy path: idle -> uploaded -> parsing -> parsed -> saving -> imported
    let state = createInitialImportLifecycleState();
    assert.equal(state.status, "idle");

    state = transitionImportLifecycle(state, { type: "FILE_SELECTED", uploadSeq: 1 });
    assert.equal(state.status, "uploaded");
    assert.equal(resolveImportStatusDisplay(state.status, { errorCount: 0, warningCount: 0 }).label, "Uploaded");

    state = transitionImportLifecycle(state, { type: "PARSE_STARTED", uploadSeq: 1 });
    assert.equal(state.status, "parsing");
    assert.equal(resolveImportStatusDisplay(state.status, { errorCount: 0, warningCount: 0 }).label, "Parsing");

    state = transitionImportLifecycle(state, { type: "PARSE_SUCCEEDED", uploadSeq: 1 });
    assert.equal(state.status, "parsed");
    assert.equal(resolveImportStatusDisplay(state.status, { errorCount: 0, warningCount: 0 }).label, "Parsed");
    const parsedSub = resolveImportLifecycleSubtitle(state, { isXlsxFile: true, sheetCount: 1 }) ?? "";
    assert.doesNotMatch(parsedSub, /Workbook cases saved into this project/i);
    assert.match(parsedSub, /not yet saved/i);

    state = transitionImportLifecycle(state, { type: "SAVE_STARTED", uploadSeq: 1 });
    assert.equal(state.status, "saving");
    assert.equal(resolveImportStatusDisplay(state.status, { errorCount: 0, warningCount: 0 }).label, "Saving");

    // Preview-only & cancelled workflow stays in "parsed" (never claims "Imported")
    state = transitionImportLifecycle(state, { type: "PREVIEW_PENDING", uploadSeq: 1 });
    assert.equal(state.status, "parsed");
    state = transitionImportLifecycle(state, { type: "PREVIEW_CANCELLED", uploadSeq: 1 });
    assert.equal(state.status, "parsed");

    // Successful persistence of 5 cases
    state = transitionImportLifecycle(state, { type: "SAVE_STARTED", uploadSeq: 1 });
    state = transitionImportLifecycle(state, {
      type: "SAVE_SUCCEEDED",
      uploadSeq: 1,
      importedCount: 5,
      sheetsProcessed: ["Test Cases"],
    });
    assert.equal(state.status, "imported");
    assert.equal(state.importedCount, 5);
    assert.equal(resolveImportStatusDisplay(state.status, { errorCount: 0, warningCount: 0 }).label, "Imported");
    assert.match(resolveImportLifecycleSubtitle(state, { isXlsxFile: true, sheetCount: 1 }) ?? "", /5 cases imported/);

    // HTTP 400 / HTTP 500 replacement failure transitions to "failed" (never shows "Imported" or "saved")
    let failed400 = transitionImportLifecycle(state, { type: "FILE_SELECTED", uploadSeq: 2 });
    failed400 = transitionImportLifecycle(failed400, { type: "PARSE_SUCCEEDED", uploadSeq: 2 });
    failed400 = transitionImportLifecycle(failed400, { type: "SAVE_STARTED", uploadSeq: 2 });
    failed400 = transitionImportLifecycle(failed400, {
      type: "SAVE_FAILED",
      uploadSeq: 2,
      error: "HTTP 400: Unable to read workbook.",
    });
    assert.equal(failed400.status, "failed");
    assert.equal(resolveImportStatusDisplay(failed400.status, { errorCount: 0, warningCount: 0 }).label, "Failed");
    assert.doesNotMatch(resolveImportLifecycleSubtitle(failed400, { isXlsxFile: true, sheetCount: 1 }) ?? "", /imported|saved into this project/i);

    const failed500 = transitionImportLifecycle(
      transitionImportLifecycle(failed400, { type: "SAVE_STARTED", uploadSeq: 2 }),
      { type: "SAVE_FAILED", uploadSeq: 2, error: "HTTP 500: Internal server error." },
    );
    assert.equal(failed500.status, "failed");

    // Zero-case import response (0 imported, 0 skipped unchanged) must NOT report Imported
    let zeroCase = transitionImportLifecycle(createInitialImportLifecycleState(), { type: "FILE_SELECTED", uploadSeq: 3 });
    zeroCase = transitionImportLifecycle(zeroCase, { type: "SAVE_STARTED", uploadSeq: 3 });
    zeroCase = transitionImportLifecycle(zeroCase, { type: "SAVE_SUCCEEDED", uploadSeq: 3, importedCount: 0, skippedUnchangedCount: 0 });
    assert.equal(zeroCase.status, "failed");
    assert.equal(zeroCase.importedCount, 0);

    // Stale upload guard: uploadSeq 2 finishing after uploadSeq 4 started must be ignored
    let newer = transitionImportLifecycle(failed500, { type: "FILE_SELECTED", uploadSeq: 4 });
    newer = transitionImportLifecycle(newer, { type: "PARSE_SUCCEEDED", uploadSeq: 4 });
    const afterStaleSuccess = transitionImportLifecycle(newer, {
      type: "SAVE_SUCCEEDED",
      uploadSeq: 2,
      importedCount: 99,
    });
    assert.equal(afterStaleSuccess.status, "parsed");
    assert.equal(afterStaleSuccess.uploadSeq, 4);
    assert.equal(afterStaleSuccess.importedCount, null);
  });
});
