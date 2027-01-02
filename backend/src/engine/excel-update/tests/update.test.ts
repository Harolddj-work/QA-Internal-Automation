import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import ExcelJS from "exceljs";
import { prepareWorkbook, applyResults, saveWorkbook } from "../update.js";
import { alreadyPassed, blocked, type CaseResult, type CaseStatus } from "../../execution/results.js";
const headers = ["Test Case ID", "Test Scenario", "Pre-Condition", "Test Steps", "Expected Output", "Actual Result", "Status", "Remarks"];
test("updates only mapped result columns, preserves skipped rows and reference sheet, never overwrites original", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "qa-xlsx-"));
    try {
        const input = path.join(dir, "input.xlsx"), output = path.join(dir, "result.xlsx");
        const w = new ExcelJS.Workbook();
        const a = w.addWorksheet("Cases A"), b = w.addWorksheet("Cases B"), ref = w.addWorksheet("Terms Registry");
        for (const s of [a, b]) {
            s.addRow(headers);
            s.getCell("B1").font = { bold: true };
            s.getColumn(2).width = 42;
        }
        const row = (id: string, status = "Not Run", actual = "", remarks = "") => [id, "Scenario", "Fresh context", "Navigate to https://example.test/", "URL is https://example.test/", actual, status, remarks];
        a.addRow(row("T-1"));
        a.addRow(row("T-2"));
        a.addRow(row("T-3"));
        a.addRow(row("T-4"));
        a.addRow(row("T-5", "Passed", "Historical result", "Manual note"));
        b.addRow(row("T-1"));
        ref.getCell("A1").value = "Keep this reference";
        await w.xlsx.writeFile(input);
        await assert.rejects(prepareWorkbook(input), /Duplicate Test Case ID.*Cases B.*row 2.*Cases A.*row 2/);
        b.getCell("A2").value = "T-6";
        await w.xlsx.writeFile(input);
        const before = await fs.readFile(input);
        const prepared = await prepareWorkbook(input);
        assert.equal(prepared.cases.length, 6);
        const statuses: CaseStatus[] = ["PASS", "FAIL", "FLAKY", "CANNOT RUN", "PASS", "CANNOT RUN"];
        const results: CaseResult[] = prepared.cases.map((c, i) => i === 4 ? alreadyPassed(c) : i === 5 ? blocked(c, "CONVERSION_BLOCKED", "Missing locator") : ({ ...c, status: statuses[i]!, attempts: [], disposition: "EXECUTED", actualResult: `Observed ${i}`, remarks: i === 0 ? "" : "Review result" }));
        assert.throws(() => applyResults(prepared, results.slice(0, 5)), /do not exactly match/);
        applyResults(prepared, [...results].reverse());
        await saveWorkbook(prepared, output);
        await assert.rejects(() => saveWorkbook(prepared, output));
        assert.deepEqual(await fs.readFile(input), before);
        const saved = new ExcelJS.Workbook();
        await saved.xlsx.readFile(output);
        const sa = saved.getWorksheet("Cases A")!, sb = saved.getWorksheet("Cases B")!;
        assert.deepEqual([2, 3, 4, 5, 6].map(n => sa.getCell(`G${n}`).value), ["Passed", "Failed", "Flaky", "Did not Run", "Passed"]);
        assert.equal(sa.getCell("F6").value, "Historical result");
        assert.equal(sa.getCell("H6").value, "Manual note");
        assert.equal(sa.getCell("B2").value, "Scenario");
        assert.equal(sa.getCell("B1").font.bold, true);
        assert.equal(sa.getColumn(2).width, 42);
        assert.equal(sb.getCell("G2").value, "Did not Run");
        assert.match(String(sb.getCell("H2").value), /Missing locator/);
        assert.equal(saved.getWorksheet("Terms Registry")!.getCell("A1").value, "Keep this reference");
    }
    finally {
        await fs.rm(dir, { recursive: true, force: true });
    }
});
test("refuses missing result column before browser execution", async () => { const dir = await fs.mkdtemp(path.join(os.tmpdir(), "qa-xlsx-")); try {
    const p = path.join(dir, "bad.xlsx"), w = new ExcelJS.Workbook(), s = w.addWorksheet("QA");
    s.addRow(headers.slice(0, -1));
    s.addRow(["T1", "Scenario", "Pre", "Step", "Expected", "", "Not Run"]);
    await w.xlsx.writeFile(p);
    await assert.rejects(() => prepareWorkbook(p), /remarks column/);
}
finally {
    await fs.rm(dir, { recursive: true, force: true });
} });
