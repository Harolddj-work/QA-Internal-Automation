import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import ExcelJS from "exceljs";
import { prepareWorkbook, applyResults, embedScreenshots, saveWorkbook } from "../update.js";
import { summarize, alreadyPassed, type AttemptResult, type StepStatus } from "../../execution/results.js";
import { saveScreenshot, retainScreenshots } from "../../execution/screenshots.js";
import { RECORDED_ATTEMPT_NUMBERS } from "../../execution/attempt-policy.js";
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAACAAAAASCAIAAAC1qksFAAAAIUlEQVR4nGN0rN3CQEvARFPTRy0YtWDUglELRi0YtQAKAFpZAZZV1WSJAAAAAElFTkSuQmCC", "base64");
test("embeds a first-pass screenshot and four screenshots from an older flaky run", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "qa-embed-"));
    try {
        const input = path.join(dir, "input.xlsx"), output = path.join(dir, "output.xlsx");
        const w = new ExcelJS.Workbook(), s = w.addWorksheet("QA");
        s.addRow(["Test Case ID", "Test Scenario", "Pre-Condition", "Test Steps", "Expected Output", "Actual Result", "Status", "Remarks"]);
        for (const [i,status] of ["Not Run", "Not Run", "Passed"].entries()) s.addRow([`TC-${i+1}`,"Scenario","Pre","Step","Expected","",status,""]);
        await w.xlsx.writeFile(input);
        const before = await fs.readFile(input);
        const prepared = await prepareWorkbook(input);
        const results = [];
        for (const [i, original] of prepared.cases.entries()) {
            if (i === 2) { results.push(alreadyPassed(original)); continue; }
            const statuses: StepStatus[] = i === 0 ? ["PASS"] : ["FAIL","FAIL","FAIL","PASS"];
            const attempts: AttemptResult[] = [];
            for (const [j,status] of statuses.entries()) {
                const a: AttemptResult = {...original, attempt:RECORDED_ATTEMPT_NUMBERS[j]!, status, startedAt:"",finishedAt:"",actions:[],assertions:[],runtime:{},errors:[]};
                a.screenshot = await saveScreenshot(dir,a,png); attempts.push(a);
            }
            const r = summarize(original,attempts); await retainScreenshots(dir,r); results.push(r);
        }
        applyResults(prepared,results); await embedScreenshots(prepared,results,dir); await saveWorkbook(prepared,output);
        const reopened = new ExcelJS.Workbook(); await reopened.xlsx.readFile(output);
        const sheet = reopened.getWorksheet("QA")!;
        assert.equal(sheet.getCell("I1").value,"Screenshots");
        assert.match(String(sheet.getCell("I2").value),/TC-1.*\nAttempt 1: PASS/);
        assert.match(String(sheet.getCell("I3").value),/Attempt 1: FAIL.*Attempt 2: FAIL.*Attempt 3: FAIL.*Attempt 4: PASS/);
        assert.equal(sheet.getCell("I4").value,null);
        assert.equal(sheet.getImages().length,5);
        assert.equal(sheet.getImages().filter(i=>i.range.tl.nativeRow===2).length,4);
        assert.ok((sheet.getRow(3).height ?? 0) <= 409);
        assert.ok(sheet.getImages().every(i=>i.range.tl.nativeCol===8));
        assert.deepEqual(await fs.readFile(input),before);
    } finally { await fs.rm(dir,{recursive:true,force:true}); }
});
