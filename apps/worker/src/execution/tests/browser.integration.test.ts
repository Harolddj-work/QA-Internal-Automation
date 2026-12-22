import fs from "node:fs/promises";
import { once } from "node:events";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import { capturePage, captureWithScreenshotRetry, captureZendeskUatPage, readScreenshot, ScreenshotWithheld } from "../screenshots.js";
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

test("native ticket screenshot highlights the verified subject and leaves other ticket content visible", async () => {
    const browser = await chromium.launch({ headless: true });
    try {
        const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
        await page.setContent(`<nav style="position:absolute;inset:0 auto 0 0;width:90px;background:#214b72">
            <button style="position:absolute;left:10px;top:10px;width:65px;height:30px">Views</button>
            <span style="position:absolute;left:10px;top:45px;color:white">Matched QA ticket</span>
        </nav><main style="position:absolute;inset:0 0 0 90px;background:#ecf5ff">
            <h1 style="position:absolute;left:20px;top:24px;width:250px;height:40px;margin:0;background:#263139;color:#233448">Matched QA ticket</h1>
            <span style="position:absolute;left:280px;top:10px;width:110px;background:white">Ticket #85130</span>
            <span style="position:absolute;left:405px;top:10px;width:80px;background:white">Normal</span>
            <table style="position:absolute;top:90px;left:10px;width:250px;height:150px;background:red"><tr><td>Ticket history</td></tr></table>
            <div role="dialog" data-qa-sensitive style="position:absolute;top:40px;left:350px;width:180px;height:200px;background:red">Private preview</div>
        </main>`);
        const evidence = await capturePage(page, 10000, [], "Matched QA ticket", true, { id: 85130, priority: "normal" });
        assert.deepEqual(evidence.maskedCategories, ["Sensitive area"]);
        const pixels = await page.evaluate(async (png) => {
            const img = new Image();
            img.src = `data:image/png;base64,${png}`;
            await img.decode();
            const canvas = document.createElement("canvas");
            canvas.width = img.width;
            canvas.height = img.height;
            const context = canvas.getContext("2d")!;
            context.drawImage(img, 0, 0);
            return [[20, 100], [130, 280], [105, 44], [350, 50], [475, 12], [565, 12], [200, 150], [470, 130]].map(([x, y]) =>
                Array.from(context.getImageData(x!, y!, 1, 1).data));
        }, evidence.bytes.toString("base64"));
        assert.deepEqual(pixels, [
            [33, 75, 114, 255], [236, 245, 255, 255], [191, 87, 0, 255], [38, 49, 57, 255],
            [255, 255, 255, 255], [255, 255, 255, 255], [255, 0, 0, 255], [217, 224, 231, 255],
        ]);
        await assert.rejects(capturePage(page, 250, [], "Different ticket", true), ScreenshotWithheld);
        await page.setContent('<main><input value="Editable QA subject"></main>');
        const editable = await capturePage(page, 10000, [], "Editable QA subject", true);
        assert.equal(editable.bytes.readUInt32BE(16), 640);
        assert.deepEqual(editable.maskedCategories, []);
    } finally {
        await browser.close();
    }
});

test("Zendesk UAT retains the ticket viewport and boxes the exact ticket ID and requester", async () => {
    const browser = await chromium.launch({ headless: true });
    try {
        const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
        const url = "https://qa-zendesk-fixture.invalid/agent/tickets/85130";
        await page.route(url, route => route.fulfill({ contentType: "text/html", body: `
            <span style="position:absolute;left:40px;top:20px;width:180px;height:30px">Ticket #85130</span>
            <a href="/agent/users/96" style="position:absolute;left:40px;top:70px;width:160px;height:30px">QA Requester</a>
            <a href="/agent/users/97" style="position:absolute;left:40px;top:120px;width:160px;height:30px">Other user</a>
            <div style="position:absolute;left:300px;top:100px;width:180px;height:90px;background:red">Synthetic Zendesk content</div>
        ` }));
        await page.goto(url);
        const agent = await captureZendeskUatPage(page, 5000, { id: 85130, requesterId: 96 });
        const submission = await captureZendeskUatPage(page, 5000);
        assert.deepEqual(agent.missingHighlights, []);
        assert.deepEqual(agent.maskedCategories, ["Personal information"]);
        assert.deepEqual(submission.maskedCategories, ["Personal information"]);
        const pixels = async (bytes: Buffer) => page.evaluate(async (png) => {
            const img = new Image();
            img.src = `data:image/png;base64,${png}`;
            await img.decode();
            const canvas = document.createElement("canvas");
            canvas.width = img.width;
            canvas.height = img.height;
            const context = canvas.getContext("2d")!;
            context.drawImage(img, 0, 0);
            return [[35, 35], [35, 85], [35, 135], [320, 140]].map(([x, y]) => Array.from(context.getImageData(x!, y!, 1, 1).data));
        }, bytes.toString("base64"));
        assert.deepEqual(await pixels(agent.bytes), [[229, 96, 0, 255], [23, 108, 181, 255], [255, 255, 255, 255], [255, 0, 0, 255]]);
        assert.deepEqual(await pixels(submission.bytes), [[255, 255, 255, 255], [255, 255, 255, 255], [255, 255, 255, 255], [255, 0, 0, 255]]);
    } finally {
        await browser.close();
    }
});

test("execution screenshots keep ticket evidence visible while masking credentials", async () => {
    const browser = await chromium.launch({ headless: true, ...(process.env.QA_TEST_CHROMIUM_EXECUTABLE ? { executablePath: process.env.QA_TEST_CHROMIUM_EXECUTABLE } : {}) });
    try {
        const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
        await page.setContent(`
            <style>
                input, p, table, [role="dialog"], iframe { position: absolute; left: 20px; width: 220px; height: 30px; border: 0; margin: 0; }
                input, p { background: #d00000; }
            </style>
            <table style="top:20px;background:#234567"><tr><td>Ticket #42 · Login assistance</td></tr></table>
            <div role="dialog" style="top:60px;background:#446688">Ticket submitted</div>
            <input style="top:100px;background:#336699" type="email" value="requester@example.test" aria-label="Requester">
            <input style="top:140px" type="text" value="Visible fixture password" aria-label="Password">
            <input style="top:180px" id="otp" value="001234">
            <p style="top:220px">Fixture credential: synthetic-secret-123</p>
            <iframe style="top:260px" srcdoc="<input style='margin:0;width:195px;background:#d00000' type=password value=sample>"></iframe>
        `);
        await page.frameLocator("iframe").locator("input").waitFor();
        const captures = [
            await capturePage(page, 5000, ["synthetic-secret-123"]),
            await captureZendeskUatPage(page, 5000, undefined, ["synthetic-secret-123"]),
        ];
        for (const evidence of captures) {
            assert.deepEqual(new Set(evidence.maskedCategories), new Set(["Password", "Verification code", "Credential"]));
            const pixels = await page.evaluate(async (png) => {
                const image = new Image();
                image.src = `data:image/png;base64,${png}`;
                await image.decode();
                const canvas = document.createElement("canvas");
                canvas.width = image.width;
                canvas.height = image.height;
                const ctx = canvas.getContext("2d")!;
                ctx.drawImage(image, 0, 0);
                return [[210, 25], [210, 65], [210, 105], [210, 145], [210, 185], [151, 229], [210, 271]].map(([x, y]) => [...ctx.getImageData(x!, y!, 1, 1).data]);
            }, evidence.bytes.toString("base64"));
            const mask = [217, 224, 231, 255];
            assert.deepEqual(pixels, [[35, 69, 103, 255], [68, 102, 136, 255], [51, 102, 153, 255], mask, mask, mask, mask]);
        }
        assert.equal(await page.locator("input[aria-label=Password]").inputValue(), "Visible fixture password");
    } finally {
        await browser.close();
    }
});

test("ticket screenshots redact specific sensitive values and retain nearby ticket content", async () => {
    const browser = await chromium.launch({ headless: true });
    try {
        const page = await browser.newPage({ viewport: { width: 800, height: 520 } });
        await page.setContent(`
            <style>
                body { margin: 0; font: 16px monospace; background: white; }
                main { padding: 24px; }
                section, label { display: block; margin-bottom: 12px; }
                input, [data-qa-attachment-preview] img { width: 180px; background: #55aacd; border: 0; padding: 0; }
            </style>
            <main>
                <section id="ticket">Ticket #85130 · QA request · Open · Normal</section>
                <section id="comment">Customer confirmed delivery. Contact: person@customer.invalidx</section>
                <section id="token">Verification link: https://support.example.com/signin?token=fixture-key</section>
                <label>Full name <input id="name" value="Example Person"></label>
                <label>Requester email <input id="synthetic" type="email" value="qa@example.test"></label>
                <label>Card number <input id="card" autocomplete="cc-number" value="4111 1111 1111 1111"></label>
                <section data-qa-attachment-preview><img id="preview" width="180" height="35" alt="Attachment preview" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'/%3E"></section>
                <section id="outcome">Your request was successfully submitted.</section>
            </main>
        `);
        const before = await page.screenshot();
        const evidence = await capturePage(page, 5000);
        assert.deepEqual(new Set(evidence.maskedCategories), new Set(["Personal information", "Financial or identity information", "Sensitive preview", "Credential"]));
        const sampled = await page.evaluate(async ({ before, after }) => {
            const points = ["#ticket", "#comment", "#token", "#name", "#synthetic", "#card", "#preview", "#outcome"].map(selector => {
                const node = document.querySelector(selector)!;
                if (selector === "#comment" || selector === "#token") {
                    const range = document.createRange();
                    const text = node.firstChild!;
                    const offset = text.textContent!.lastIndexOf(": ") + 3;
                    range.setStart(text, offset);
                    range.setEnd(text, offset + 1);
                    const redacted = range.getBoundingClientRect();
                    const original = node.getBoundingClientRect();
                    return [[redacted.left + 2, redacted.top + 2], [original.left + 2, original.top + 2]];
                }
                const rect = node.getBoundingClientRect();
                return [[rect.left + 3, rect.top + 3]];
            }).flat();
            return Promise.all([before, after].map(async png => {
                const image = new Image();
                image.src = `data:image/png;base64,${png}`;
                await image.decode();
                const canvas = document.createElement("canvas");
                canvas.width = image.width;
                canvas.height = image.height;
                const ctx = canvas.getContext("2d")!;
                ctx.drawImage(image, 0, 0);
                return points.map(([x, y]) => [...ctx.getImageData(x!, y!, 1, 1).data]);
            }));
        }, { before: before.toString("base64"), after: evidence.bytes.toString("base64") });
        const [original, masked] = sampled;
        for (const index of [1, 3, 5, 7, 8]) assert.deepEqual(masked?.[index], [217, 224, 231, 255]);
        for (const index of [0, 2, 4, 6, 9]) assert.deepEqual(masked?.[index], original?.[index]);
        assert.equal(await page.locator("#name").inputValue(), "Example Person");
        assert.equal(await page.locator("#comment").textContent(), "Customer confirmed delivery. Contact: person@customer.invalidx");
        assert.equal(await page.evaluate(() => [...document.querySelectorAll("*")].some(node =>
            node.getAttributeNames().some(attribute => attribute.startsWith("data-qa-credential-")))), false);
        assert.deepEqual(await page.screenshot(), before);
    } finally {
        await browser.close();
    }
});

test("screenshot evidence retries a changing iframe with fresh masks, but stops on main-page navigation", async () => {
    const browser = await chromium.launch({ headless: true });
    try {
        const page = await browser.newPage();
        const origin = "https://qa-screenshot-fixture.invalid";
        await page.route(`${origin}/**`, route => route.fulfill({ contentType: "text/html", body: "<h1>Stable ticket details</h1>" }));
        await page.goto(`${origin}/agent/tickets/85130`);
        const screenshot = page.screenshot.bind(page);
        let captures = 0;
        page.screenshot = async (options) => {
            const bytes = await screenshot(options);
            if (++captures === 1) {
                await page.evaluate(() => {
                    const frame = document.createElement("iframe");
                    frame.srcdoc = '<input type="password" value="synthetic-password">';
                    document.body.append(frame);
                });
                await page.frameLocator("iframe").locator("input").waitFor();
            }
            return bytes;
        };
        const evidence = await captureWithScreenshotRetry(page, 5000, timeout => capturePage(page, timeout));
        assert.equal(captures, 2);
        assert.deepEqual(evidence.maskedCategories, ["Password"]);

        captures = 0;
        page.screenshot = async (options) => {
            captures += 1;
            const bytes = await screenshot(options);
            await page.goto(`${origin}/agent/tickets/85131`);
            return bytes;
        };
        await assert.rejects(captureWithScreenshotRetry(page, 5000, timeout => capturePage(page, timeout)), /main page changed/);
        assert.equal(captures, 1);
    } finally {
        await browser.close();
    }
});

test("linked Zendesk ticket checks wait for the workspace content to finish rendering", async () => {
    const browser = await chromium.launch({ headless: true });
    try {
        const origin = "https://qa-fixture.invalid";
        const url = `${origin}/agent/tickets/85130`;
        const subject = "Submitted QA ticket";
        const fixtureBrowser = {
            async newContext(...args: Parameters<Browser["newContext"]>) {
                const context = await browser.newContext(...args);
                await context.route(url, route => route.fulfill({ contentType: "text/html", body: `
                    <nav><button role="tab">Submitted QA ticket</button></nav>
                    <main aria-busy="true">
                        <input aria-label="Subject" value="Submitted QA ticket">
                        <span id="priority">Loading…</span>
                    </main>
                    <script>
                        setTimeout(() => {
                            document.querySelector('#priority').textContent = 'Normal';
                            document.querySelector('main').removeAttribute('aria-busy');
                        }, 600);
                    </script>
                ` }));
                return context;
            },
        } as Browser;
        const item: InstructionCase = {
            testCaseId: "LINKED-AGENT", sourceRow: 2, sourceSheet: "QA", channel: "Web", actorRole: "Agent",
            scenario: "Verify the submitted ticket", preCondition: null, sourceTestSteps: "Navigate to the linked ticket",
            executionProfile: { mode: "browser", conversationTransport: null }, status: "READY",
            actions: [{ ...actionMeta, type: "navigate", url }],
            assertions: [
                { ...assertionMeta, type: "text", locator: loc("#priority"), expected: "Normal", match: "exact" },
                { ...assertionMeta, type: "visible", locator: { strategy: "text", value: subject, exact: true } },
            ],
            verificationRequirements: [], unmappableSteps: [], clarificationQuestions: [], notes: [],
            defaultAssertionApplied: false, requiredAdapters: ["playwright"],
        };
        const options: RunnerOptions = { origins: new Set([origin]), timeout: 5000, assertionTimeout: 100, headless: true, allowRepeat: true, captureText: false };
        const result = await executeAttempt(fixtureBrowser, item, 1, options, undefined, { linkedAgentTicket: { url, subject } });
        assert.equal(result.status, "PASS", JSON.stringify(result.assertions));
        assert.match(result.assertions[1]?.detail ?? "", /displayed the exact subject/);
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
