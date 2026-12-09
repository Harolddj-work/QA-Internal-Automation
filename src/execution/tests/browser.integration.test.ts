import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { readScreenshot } from "../screenshots.js";
import test from "node:test";
import assert from "node:assert/strict";
import { chromium, type Browser } from "playwright";
import type { PlannedAction, PlannedAssertion } from "../../conversion/types/conversion.types.js";
import { executeAttempt, type InstructionCase, type RunnerOptions } from "../runner.js";
import { classify } from "../results.js";
const html = `<!doctype html><html><body>
<label for="name">Name</label><input id="name" placeholder="Your name" onkeydown="if(event.key==='Enter')document.getElementById('message').textContent=this.value">
<select id="options"><option value="a">Alpha</option><option value="b">Beta</option></select>
<input id="flag" type="checkbox"><button id="toggle" onclick="document.getElementById('result').hidden=false">Show</button>
<button id="hover" onmouseover="document.getElementById('hover-result').textContent='Hovered'">Hover</button>
<div id="message"></div><div id="hover-result"></div><div id="result" hidden data-testid="result">Success [literal]</div><button disabled id="disabled">Disabled</button>
<div id="toast">Your request was successfully submitted.</div><div hidden>Your request was not submitted.</div><span class="duplicate">A</span><span class="duplicate">B</span></body></html>`;
const loc = (value: string) => ({ strategy: "css" as const, value });
const actionMeta = { description: "Fixture action", sourceStep: "Fixture source", mappingSource: "DETERMINISTIC" as const };
const assertionMeta = { description: "Fixture assertion", mappingSource: "DETERMINISTIC" as const };
test("real Chromium executes all nine v4 actions and seven browser assertions; errors and mismatches stay distinct", async () => {
    let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
    try {
        // All fixture requests are fulfilled in memory, with no network access.
        const origin = "https://qa-fixture.invalid";
        const url = `${origin}/?q=[literal]`;
        browser = await chromium.launch({ headless: true, ...(process.env.QA_TEST_CHROMIUM_EXECUTABLE ? { executablePath: process.env.QA_TEST_CHROMIUM_EXECUTABLE } : {}) });
        const fixtureBrowser = { newContext: async (...args: Parameters<Browser["newContext"]>) => { const context = await browser!.newContext(...args); await context.route(`${origin}/**`, route => route.fulfill({ status: 200, contentType: "text/html", body: html })); return context; } } as Browser;
        const options: RunnerOptions = { origins: new Set([origin]), timeout: 1500, assertionTimeout: 300, headless: true, allowRepeat: true, captureText: false };
        const actions: PlannedAction[] = [
            { ...actionMeta, type: "navigate", url },
            { ...actionMeta, type: "fill", locator: { strategy: "label", value: "Name", exact: true }, value: "Sample" },
            { ...actionMeta, type: "select", locator: loc("#options"), value: "b" },
            { ...actionMeta, type: "check", locator: loc("#flag") },
            { ...actionMeta, type: "uncheck", locator: loc("#flag") },
            { ...actionMeta, type: "press", locator: { strategy: "placeholder", value: "Your name" }, key: "Enter" },
            { ...actionMeta, type: "hover", locator: loc("#hover") },
            { ...actionMeta, type: "click", locator: { strategy: "role", value: "button", name: "Show", exact: true } },
            { ...actionMeta, type: "waitFor", locator: { strategy: "testId", value: "result" }, state: "visible" },
        ];
        const assertions: PlannedAssertion[] = [
            { ...assertionMeta, type: "url", expected: "?q=[literal]", match: "contains" },
            { ...assertionMeta, type: "visible", locator: { strategy: "text", value: "Success [literal]", exact: true } },
            { ...assertionMeta, type: "hidden", locator: loc("#absent") },
            { ...assertionMeta, type: "text", locator: loc("#message"), expected: "Sample", match: "exact" },
            { ...assertionMeta, type: "text", locator: { strategy: "xpath", value: "//*[@id='hover-result']" }, expected: "Hover", match: "contains" },
            { ...assertionMeta, type: "enabled", locator: loc("#toggle") },
            { ...assertionMeta, type: "disabled", locator: loc("#disabled") },
            { ...assertionMeta, type: "value", locator: loc("#options"), expected: "b" },
        ];
        const item: InstructionCase = { testCaseId: "LOCAL-001", sourceRow: 2, sourceSheet: "QA", channel: "Web", actorRole: null, scenario: "Fixture", preCondition: "Local test page", sourceTestSteps: "Fixture source", executionProfile: { mode: "browser", conversationTransport: null }, status: "READY", actions, assertions, verificationRequirements: [], unmappableSteps: [], clarificationQuestions: [], notes: [], defaultAssertionApplied: false, requiredAdapters: ["playwright"] };
        const results = [];
        for (const n of [1, 2, 3] as const) {
            const result = await executeAttempt(fixtureBrowser, item, n, options);
            assert.equal(result.status, "PASS", JSON.stringify(result));
            assert.equal(result.actions.length, 9);
            assert.equal(result.assertions.length, 8);
            results.push(result);
        }
        assert.equal(classify(results), "PASS");
        const mismatch = await executeAttempt(fixtureBrowser, { ...item, assertions: [{ ...assertionMeta, type: "text", locator: loc("#message"), expected: "Wrong", match: "exact" }] }, 1, options);
        assert.equal(mismatch.status, "FAIL", JSON.stringify(mismatch));
        assert.match(mismatch.assertions[0]!.detail, /did not match/);
        const ambiguous = await executeAttempt(fixtureBrowser, { ...item, assertions: [{ ...assertionMeta, type: "visible", locator: loc(".duplicate") }] }, 1, options);
        assert.equal(ambiguous.status, "ERROR");
        assert.match(ambiguous.assertions[0]!.detail, /Ambiguous locator/);
        const actionError = await executeAttempt(fixtureBrowser, { ...item, actions: [actions[0]!, { ...actionMeta, type: "click", locator: loc("#missing") }] }, 1, { ...options, timeout: 300 });
        assert.equal(actionError.status, "ERROR");
        assert.match(actionError.actions[1]!.detail, /timed out/);
        const expected = "Your request was successfully submitted";
        const toast = { strategy: "text" as const, value: expected, exact: true };
        const message = await executeAttempt(fixtureBrowser, { ...item, assertions: [
            { ...assertionMeta, type: "visible", locator: toast },
            { ...assertionMeta, type: "text", locator: toast, expected, match: "exact" },
        ] }, 1, options);
        assert.equal(message.status, "PASS", JSON.stringify(message));
        const hidden = await executeAttempt(fixtureBrowser, { ...item, assertions: [
            { ...assertionMeta, type: "visible", locator: { ...toast, value: "Your request was not submitted" } },
        ] }, 1, options);
        assert.equal(hidden.status, "FAIL", JSON.stringify(hidden));
        const dir = await fs.mkdtemp(path.join(os.tmpdir(), "qa-browser-shot-"));
        try {
            const evidence = await executeAttempt(fixtureBrowser, item, 1, {...options, screenshotDirectory: dir});
            assert.equal(evidence.status, "PASS");
            assert.ok(evidence.screenshot, evidence.screenshotIssue);
            assert.ok((await readScreenshot(dir,item,evidence.screenshot!)).length > 100);
        } finally { await fs.rm(dir,{recursive:true,force:true}); }
        assert.equal(browser.contexts().length, 0);
    }
    finally {
        if (browser)
            await browser.close();
    }
});
