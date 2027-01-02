import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import ExcelJS from "exceljs";
import { processWorkbook } from "../../../../apps/worker/src/pipeline/processWorkbook.ts";
import { prepareWorkbook } from "../../../../apps/worker/src/excel-update/update.ts";
import { prepareCaseWorkbook, prepareCaseWorkbookFromExcel, resolveExcelImportConflicts } from "../../test-cases/services/qa-case-import.ts";
import { prepareLibraryCases } from "../../test-cases/services/qa-preparation.ts";
import { preparedBulkSelection } from "../../test-cases/services/case-editor-state.ts";
import { parseWorkbookBuffer, processParsedWorksheet, validateWorkbookSelection } from "../services/workbook-parser.ts";
import { detectWorkbookAuthRequirements, detectWorkbookConnections } from "../services/auth-requirements.ts";

const headers = ["Test Case ID", "Channel", "Actor/Role", "Test Scenario", "Pre-Condition", "Test Data", "Test Steps", "Expected Output", "Actual Result", "Status", "Remarks"];
const file = "fixture.xlsx";
const row = (id: string) => [id, "Web", "Visitor", "Open directory", "Browser ready",
  "URL: https://directory.example.invalid\nRequester: sample@gmail.com",
  "1. Navigate to the URL in Test Data", 'The text "Hours" is visible'];
const mail = ["MAIL", "Email", "Sender", "Notify", "Connected", "Subject: Test",
  "1. Send email using Test Data", 'Email reply contains "OK"'];
const bytesOf = async (book: ExcelJS.Workbook) => Buffer.from(await book.xlsx.writeBuffer());
const fallback = async () => { throw new Error("Forced fallback"); };
const parse = (bytes: Buffer) => parseWorkbookBuffer(bytes, file, bytes.length);
const load = (bytes: Buffer, sheetName?: string, force = false) =>
  prepareCaseWorkbookFromExcel(bytes, file, bytes.length, { sheetName, ...(force ? { readWorkbookFn: fallback } : {}) });

function template() {
  const book = new ExcelJS.Workbook();
  book.addWorksheet("Examples").addRows([["REFERENCE ONLY"], headers, mail, row("0001")]);
  book.addWorksheet("Guide").addRow(["https://demo.zendesk.com/agent/home/tickets"]);
  book.addWorksheet("Terms Registry").addRow(["https://demo.zendesk.com/api/v2/tickets"]);
  book.addWorksheet("Test Cases").addRow(headers);
  return book;
}

test("only input rows influence preview, both readers, authentication, planning and execution", async t => {
  const book = template();
  const dir = await mkdtemp(join(tmpdir(), "g1-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const input = join(dir, file);
  for (const count of [0, 1, 2]) {
    if (count) book.getWorksheet("Test Cases")!.addRow(count === 1 ? row("0001") : mail);
    const bytes = await bytesOf(book);
    const front = parse(bytes);
    assert.deepEqual(front.sheetNames, ["Test Cases"]);
    assert.equal(front.selectedSheetName, "Test Cases");
    assert.equal(front.worksheets["Test Cases"]!.plausibleDataRows, count);
    assert.equal(detectWorkbookAuthRequirements(front).requiresZendeskAccountLogin, false);
    assert.equal(detectWorkbookAuthRequirements(front).requiresZendeskOAuth, false);
    for (const force of [false, true]) {
      const result = await load(bytes, undefined, force);
      assert.deepEqual(result.cases.map(c => c.key), ["0001", "MAIL"].slice(0, count));
      assert.deepEqual(result.availableSheets, ["Test Cases"]);
      const requirements = detectWorkbookConnections(result.cases.map(c => c.content));
      assert.equal(requirements.gmail.caseCount, 0);
      assert.equal(requirements.email_smtp.caseCount, count === 2 ? 1 : 0);
    }
    await writeFile(input, bytes);
    assert.equal((await processWorkbook(input, join(dir, "out.xlsx"))).totalTestCases, count);
    if (count) assert.equal((await prepareWorkbook(input)).cases.length, count);
    else await assert.rejects(prepareWorkbook(input), /No test-case rows/);
  }
});

test("reference selection and damaged templates fail closed", async () => {
  const book = template();
  const bytes = await bytesOf(book);
  for (const name of ["Examples", "Guide", "Terms Registry"]) {
    assert.throws(() => processParsedWorksheet(parse(bytes), { sheetName: name }), /ineligible/);
    assert.throws(() => prepareCaseWorkbook(bytes, file, bytes.length, { sheetName: name }), /eligible for import/);
    for (const force of [false, true]) await assert.rejects(load(bytes, name, force), /eligible for import/);
  }
  book.getWorksheet("Test Cases")!.getCell("A1").value = "wrong";
  await assert.rejects(load(await bytesOf(book)), /Golden Input/);
  book.removeWorksheet(book.getWorksheet("Test Cases")!.id);
  const bytesOfMissing = await bytesOf(book);
  assert.throws(() => parseWorkbookBuffer(bytesOfMissing, file, bytesOfMissing.length), /Golden Input/);
});

test("case IDs are unique per selected import, including a legitimate Examples tab", async () => {
  for (const same of [true, false]) {
    const book = new ExcelJS.Workbook();
    const first = book.addWorksheet("Forms");
    first.addRows([headers, row("Ab-001")]);
    const second = same ? first : book.addWorksheet("Examples");
    if (!same) second.addRow(headers);
    second.addRow(row("  aB-001  "));
    const bytes = await bytesOf(book);
    const error = same ? /aB-001.*Forms.*row 3.*Forms.*row 2/ : /aB-001.*Examples.*row 2.*Forms.*row 2/;
    assert.throws(() => validateWorkbookSelection(parse(bytes)), error);
    for (const force of [false, true]) await assert.rejects(load(bytes, undefined, force), error);
    if (!same) {
      assert.equal((await load(bytes, "Examples")).cases.length, 1);
      second.getCell("A2").value = "Ab 001";
      const { cases } = await load(await bytesOf(book));
      assert.deepEqual(cases.map(c => c.key), ["Ab-001", "Ab 001"]);
      const existing = cases.map(c => ({ case_key: c.key, content: c.content }));
      for (const project of [existing, []]) {
        assert.deepEqual(resolveExcelImportConflicts(cases, project, file).cases.map(c => c.key), ["Ab-001", "Ab 001"]);
      }
    }
  }
});

const root = "apps/worker/";
const draft = root + "BIMB_Sprint5_Regression_Draft.xlsx";
const batch = root + "BIMB_Sprint5_Batch1.xlsx";
test("local Sprint 5 artifacts preserve the passing pair and block the manual requirements",
  { skip: !existsSync(draft) || !existsSync(batch) }, async () => {
    const bytes = await readFile(draft);
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(bytes as unknown as Parameters<typeof book.xlsx.load>[0]);
    const sheet = book.worksheets[0]!;
    assert.equal(book.worksheets.length, 1);
    assert.equal(sheet.columnCount, 11);
    headers.forEach((header, i) => assert.equal(sheet.getCell(1, i + 1).text, header));
    const original = new ExcelJS.Workbook();
    await original.xlsx.readFile(batch);
    for (let r = 2; r <= 17; r++) {
      for (let c = 9; c <= 11; c++) assert.equal(sheet.getCell(r, c).text, "");
      if (r <= 3) for (let c = 1; c <= 8; c++) assert.equal(sheet.getCell(r, c).text, original.worksheets[0]!.getCell(r, c).text);
    }
    validateWorkbookSelection(parse(bytes));
    assert.equal(parse(bytes).worksheets["Test Cases"]!.plausibleDataRows, 16);
    const { cases } = await load(bytes);
    assert.deepEqual(cases.map(c => c.key), Array.from({ length: 16 }, (_, i) => "REG-S5-" + String(i + 1).padStart(3, "0")));
    const library = cases.map(c => ({ id: c.key, case_key: c.key, current_version: 1, retired: false, content: c.content }));
    const prepared = await prepareLibraryCases(library, undefined, undefined, { deterministicOnly: true, enableAiAnalysis: false });
    assert.deepEqual(prepared.map(p => p.status), library.map((_, i) => i < 2 ? "READY" : i === 4 ? "UNSUPPORTED" : "NEEDS_CLARIFICATION"));
    const byId = Object.fromEntries(prepared.map(p => [p.id, p]));
    const ids = library.map(item => item.id);
    const partition = preparedBulkSelection(library, byId, ids);
    assert.deepEqual(partition.selected, ["REG-S5-001", "REG-S5-002"]);
    assert.equal(partition.excluded.length, 14);
    assert.deepEqual(preparedBulkSelection(library, {}, ids).selected, []);
    const stale = library.map(c => ({ ...c, current_version: 2 }));
    assert.deepEqual(preparedBulkSelection(stale, byId, ids).selected, []);
  });

