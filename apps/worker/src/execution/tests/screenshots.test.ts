import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { RECORDED_ATTEMPT_NUMBERS } from "../attempt-policy.js";
import { summarize, type AttemptResult, type StepStatus } from "../results.js";
import { saveScreenshot, retainScreenshots, readScreenshot, screenshotFilename } from "../screenshots.js";
const id = { testCaseId: "TC/001", sourceSheet: "QA", sourceRow: 2 };
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAACAAAAASCAIAAAC1qksFAAAAIUlEQVR4nGN0rN3CQEvARFPTRy0YtWDUglELRi0YtQAKAFpZAZZV1WSJAAAAAElFTkSuQmCC", "base64");
for (const [statuses, expected] of [[['PASS'], [1]], [['FAIL','FAIL','FAIL'], [3]], [['FAIL','FAIL','FAIL','FAIL'], [4]], [['FAIL','PASS'], [1,2]], [['FAIL','FAIL','FAIL','PASS'], [1,2,3,4]], [['FAIL','ERROR'], [2]], [['ERROR'], [1]]] as [StepStatus[], number[]][]) {
    test(`retain screenshots for ${statuses.join(',')}`, async () => {
        const dir = await fs.mkdtemp(path.join(os.tmpdir(), "qa-shot-"));
        try {
            const attempts: AttemptResult[] = [];
            for (const [i, status] of statuses.entries()) {
                const a: AttemptResult = { ...id, attempt: RECORDED_ATTEMPT_NUMBERS[i]!, status, startedAt: "", finishedAt: "", actions: [], assertions: [], errors: [], runtime: {} };
                a.screenshot = await saveScreenshot(dir, a, png);
                attempts.push(a);
            }
            const result = summarize(id, attempts);
            await retainScreenshots(dir, result);
            assert.deepEqual(result.screenshots!.map(i => i.attempt), expected);
            assert.equal((await fs.readdir(dir)).length, expected.length);
            assert.deepEqual(attempts.filter(a => a.screenshot).map(a => a.attempt), expected);
            for (const image of result.screenshots!) assert.deepEqual(await readScreenshot(dir, id, image), png);
            const first = result.screenshots![0]!;
            await assert.rejects(readScreenshot(dir, id, {...first, filename: "../secret.png"}), /identity mismatch/);
            await fs.writeFile(path.join(dir, first.filename), Buffer.from("changed"));
            await assert.rejects(readScreenshot(dir, id, first), /hash mismatch/);
        } finally { await fs.rm(dir, {recursive:true, force:true}); }
    });
}
test("missing error screenshot retains explicitly labeled prior evidence", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "qa-shot-"));
    try {
        const a: AttemptResult = { ...id, attempt: 1, status: "PASS", startedAt: "", finishedAt: "", actions: [], assertions: [], errors: [], runtime: {} };
        a.screenshot = await saveScreenshot(dir, a, png);
        const b: AttemptResult = {...id, attempt: 2, status: "ERROR", startedAt: "", finishedAt: "", actions: [], assertions: [], errors: [], runtime: {}, screenshotIssue: "Page closed."};
        const result = summarize(id, [a,b]);
        await retainScreenshots(dir, result);
        assert.equal(result.screenshots![0]!.status, "PASS");
        assert.match(result.remarks, /Error screenshot unavailable/);
    } finally { await fs.rm(dir, {recursive:true, force:true}); }
});
test("same case ID in different rows or sheets has distinct safe filenames", () => {
    const a = screenshotFilename(id, 1, "PASS");
    assert.notEqual(a, screenshotFilename({...id, sourceSheet: "Other"}, 1, "PASS"));
    assert.notEqual(a, screenshotFilename({...id, sourceRow: 3}, 1, "PASS"));
    assert.match(a, /^[a-zA-Z0-9_-]+\.png$/);
});
