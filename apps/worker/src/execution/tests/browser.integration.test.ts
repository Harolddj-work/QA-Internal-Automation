import fs from "node:fs/promises";
import { once } from "node:events";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import { capturePage, readScreenshot, ScreenshotWithheld } from "../screenshots.js";
import test from "node:test";
import assert from "node:assert/strict";
import { chromium, type Browser } from "playwright";
import type { PlannedAction, PlannedAssertion } from "../../conversion/types/conversion.types.js";
import { executeAttempt, runBrowserCases, type InstructionCase, type RunnerOptions } from "../runner.js";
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

test("the runner stops after a pass and caps a persistent failure at three attempts", async () => {
    const visits = new Map<string, number>();
    const fixture = createServer((request, response) => {
        const route = request.url ?? "";
        if (!/^\/(first-pass|recovered|persistent|error)$/.test(route)) {
            response.writeHead(404).end();
            return;
        }
        const attempt = (visits.get(route) ?? 0) + 1;
        visits.set(route, attempt);
        const text = route === "/first-pass" || (route === "/recovered" && attempt === 3) ? "Ready" : "Waiting";
        const duplicateControls = route === "/error" ? '<button class="duplicate">First</button><button class="duplicate">Second</button>' : "";
        response.writeHead(200, { "Content-Type": "text/html" }).end(`<p id="outcome">${text}</p>${duplicateControls}`);
    });
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), "qa-retry-evidence-"));
    const listening = once(fixture, "listening");
    fixture.listen(0, "127.0.0.1");
    try {
        await listening;
        const address = fixture.address();
        assert.ok(address && typeof address === "object");
        const origin = `http://127.0.0.1:${address.port}`;
        const items: InstructionCase[] = ["first-pass", "recovered", "persistent", "error"].map((route, index) => ({
            testCaseId: route, sourceSheet: "QA", sourceRow: index + 2, channel: "Web", actorRole: null,
            scenario: route, preCondition: null, sourceTestSteps: "Visit the fixture", executionProfile: { mode: "browser", conversationTransport: null },
            status: "READY", actions: [
                { ...actionMeta, type: "navigate", url: `${origin}/${route}` },
                ...(route === "error" ? [{ ...actionMeta, type: "click" as const, locator: loc(".duplicate") }] : []),
            ],
            assertions: [{ ...assertionMeta, type: "text", expected: "Ready", match: "exact", locator: loc("#outcome") }],
            verificationRequirements: [], unmappableSteps: [], clarificationQuestions: [], notes: [],
            defaultAssertionApplied: false, requiredAdapters: ["playwright"],
        }));

        const results = await runBrowserCases(items, {
            origins: new Set([origin]), timeout: 10000, assertionTimeout: 500, headless: true,
            allowRepeat: true, captureText: false, screenshotDirectory: directory,
        });

        assert.deepEqual(results.map(({ status, attempts }) => [status, attempts.length]), [
            ["PASS", 1], ["FLAKY", 3], ["FAIL", 3], ["CANNOT RUN", 1],
        ], JSON.stringify(results.map(({ testCaseId, status, remarks, attempts }) => ({ testCaseId, status, remarks, attempts: attempts.map(({ status, errors }) => ({ status, errors })) }))));
        assert.deepEqual(results[0]?.screenshots?.map(({ attempt }) => attempt), [1]);
        assert.deepEqual(results[1]?.screenshots?.map(({ attempt }) => attempt), [1, 2, 3]);
        assert.deepEqual(results[2]?.screenshots?.map(({ attempt }) => attempt), [3]);
    } finally {
        await new Promise<void>((resolve) => fixture.close(() => resolve()));
        await fs.rm(directory, { recursive: true, force: true });
    }
});

test("masks visible credential values in the final image while leaving a blank login form visible", async () => {
    const browser = await chromium.launch({ headless: true });
    try {
        const page = await browser.newPage({ viewport: { width: 480, height: 300 } });
        await page.setContent('<input type="email"><input type="password">');
        assert.deepEqual((await capturePage(page, 10000)).maskedCategories, []);

        const password = "fixture-screenshot-secret";
        await page.setContent('<input id="password" type="password" style="position:absolute;left:20px;top:20px;width:100px;height:24px">' +
            '<p id="echo" style="position:absolute;left:20px;top:70px;width:300px;height:24px"><span>fixture-screenshot-</span><span>secret</span></p>');
        await page.locator("#password").fill(password);
        const evidence = await capturePage(page, 10000, [password]);
        assert.deepEqual(new Set(evidence.maskedCategories), new Set(["Password", "Credential"]));
        const pixels = await page.evaluate(
            "new Promise(resolve => {const img = new Image(); img.onload = () => {" +
            "const canvas = document.createElement('canvas'); canvas.width = img.width; canvas.height = img.height;" +
            "const ctx = canvas.getContext('2d'); ctx.drawImage(img, 0, 0);" +
            "resolve(['#password','#echo'].map(selector => { const r = document.querySelector(selector).getBoundingClientRect();" +
            "return Array.from(ctx.getImageData(Math.floor(r.left + 5), Math.floor(r.top + 5), 1, 1).data); }));" +
            "}; img.src = 'data:image/png;base64," + evidence.bytes.toString("base64") + "';})",
        );
        assert.deepEqual(pixels, [[255, 0, 255, 255], [255, 0, 255, 255]]);
        await page.setContent("<h1>Signed in</h1>");
        assert.deepEqual((await capturePage(page, 10000, [password])).maskedCategories, []);
        await page.setContent('<canvas width="100" height="100"></canvas>');
        await assert.rejects(capturePage(page, 10000, [password]), ScreenshotWithheld);
    } finally {
        await browser.close();
    }
});

test("heading-only screenshots exclude ticket content and withhold an unverified heading", async () => {
    const browser = await chromium.launch({ headless: true });
    try {
        const page = await browser.newPage({ viewport: { width: 480, height: 300 } });
        await page.setContent('<h1 style="width:250px;height:56px">Haraya view</h1>' +
            '<section style="position:absolute;top:5px;left:5px;width:400px;height:280px;background:red">Private ticket preview</section>' +
            '<table><tbody><tr><td>Private ticket subject</td></tr></tbody></table>');
        const evidence = await capturePage(page, 10000, [], "Haraya view");
        assert.deepEqual(evidence.maskedCategories, ["Sensitive area"]);
        const image = await page.evaluate(async (png) => {
            const image = new Image();
            image.src = `data:image/png;base64,${png}`;
            await image.decode();
            const canvas = document.createElement("canvas");
            canvas.width = image.width;
            canvas.height = image.height;
            const context = canvas.getContext("2d")!;
            context.drawImage(image, 0, 0);
            return { width: image.width, height: image.height, pixel: Array.from(context.getImageData(2, 2, 1, 1).data) };
        }, evidence.bytes.toString("base64"));
        assert.deepEqual(image, { width: 250, height: 56, pixel: [255, 255, 255, 255] });
        await assert.rejects(capturePage(page, 250, [], "Unexpected view"), ScreenshotWithheld);
    } finally {
        await browser.close();
    }
});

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
