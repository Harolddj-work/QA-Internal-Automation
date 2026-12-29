import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { chromium, type Browser } from "playwright";
import { mapStrictBrowserCase } from "../../conversion/utils/strict-browser.registry.ts";
import { convertPipelineData } from "../../conversion/processors/conversion.processor.ts";
import { browserAccountForAuthoringSource, resolveBrowserAuthoring } from "../../conversion/utils/browser-authoring.ts";
import { requiresBrowserAccountSignIn } from "../browser-account-session.ts";
import { shouldRetryAttempt } from "../attempt-policy.ts";
import type { PlannedAction } from "../../conversion/types/conversion.types.ts";
import { locateInstagramTicketMessage, openMatchingInstagramDm } from "../zendesk-dm-view.ts";
import { captureCheckedValues } from "../screenshots.ts";
import { verifyTicketCreatedSince } from "../zendesk-ticket-check.ts";
import { executeAttempt, optionsFromEnv, runBrowserCases } from "../runner.ts";
import { sourceKey, summarize } from "../results.ts";
import { classifyCaseFailureDeterministically } from "../../qa/failure-classifier.ts";
import { bindLinkedInstagramComment, substituteRuntimeTokensInCase } from "../ticket-chaining.ts";
import { runAction, runAssertion } from "../browser.ts";

test("the strict registry maps the Instagram view check using the shared message", () => {
    const message = "BIMB {{QA_RUN_ID}} - Test DM";
    const plan = mapStrictBrowserCase({
        testData: `URL: https://fixture.zendesk.com/agent\nMessage text: ${message}\nInstagram send case: UAT-IGM-01`,
        testSteps: "1. Navigate to the URL in Test Data\n2. Open matching Instagram DM ticket in Zendesk Views using Message text from Test Data",
        expectedOutput: `The text "${message}" is visible`,
    });
    assert.deepEqual(plan.clarificationQuestions, []);
    assert.match(JSON.stringify(plan.actions[1]), /openInstagramDmInZendesk/);
    assert.match(JSON.stringify(plan.actions[1]), /QA_RUN_ID/);
    assert.match(JSON.stringify(plan.actions[1]), /UAT-IGM-01/);
});

test("the Instagram post sender and Zendesk comment check use strict browser syntax", () => {
    const message = "BIMB UAT-IG-01 {{QA_RUN_ID}} - Hello, this is a test comment.";
    const composer = 'textarea:is([aria-label="Add a comment…"],[placeholder="Add a comment…"],[aria-label="Add a comment..."],[placeholder="Add a comment..."]):visible';
    const sender = mapStrictBrowserCase({
        testData: `URL: https://www.instagram.com/p/TestPost/\nMessage text: ${message}`,
        testSteps: `1. Navigate to the URL in Test Data\n2. Wait for ${composer} to be visible\n3. Fill ${composer} with Message text from Test Data\n4. Click button "Post"`,
        expectedOutput: `The text "${message}" is visible`,
    });
    assert.deepEqual(sender.clarificationQuestions, []);
    assert.equal(requiresBrowserAccountSignIn("instagram", sender.actions as PlannedAction[]), true);
    const check = mapStrictBrowserCase({
        testData: `URL: https://fixture.zendesk.com/agent/\nMessage text: ${message}\nInstagram send case: UAT-IG-01`,
        testSteps: "1. Navigate to the URL in Test Data\n2. Open matching Instagram post comment ticket in Zendesk Views using Message text from Test Data",
        expectedOutput: `URL contains https://fixture.zendesk.com/agent/tickets/\nThe text "${message}" is visible`,
    });
    assert.deepEqual(check.clarificationQuestions, []);
    assert.equal(check.actions[1]?.interaction, "comment");
    assert.equal(shouldRetryAttempt({ status: "ERROR", transientError: true, runtime: { instagramCommentAttempted: true } }, 1), false);
});

test("plain Instagram post commands preserve the comment, shared run reference and account setup", async () => {
    const message = 'BIMB {{QA_RUN_ID}} - Here is a "test" comment.';
    const testData = `URL: https://www.instagram.com/p/TestPost/\nMessage text: ${message}`;
    const expectedOutput = `The text ${JSON.stringify(message)} is visible`;
    const simpleSteps = `1. Go to post URL.\n2. Leave a comment ${JSON.stringify(message)}`;
    assert.equal(browserAccountForAuthoringSource({ testData, testSteps: simpleSteps }), "instagram");
    assert.deepEqual(resolveBrowserAuthoring({
        testSteps: "1. Go to post URL.\n2. Leave a comment using Message text from Test Data",
    }).questions.map(question => question.field), ["URL", "Message text"]);
    for (const browserMode of ["legacy", "strict"]) {
        for (const testSteps of [simpleSteps, "1. Go to post URL.\n2. Leave a comment using Message text from Test Data"]) {
            const converted = await convertPipelineData({
                cases: [{ sourceSheet: "Test Cases", sourceRow: 2, testCaseId: "UAT-IG-01", channel: "Web",
                    testData, testSteps, expectedOutput: testSteps === simpleSteps ? expectedOutput : "The posted comment is visible", classification: "READY_FOR_PLANNING" }],
            }, undefined, undefined, undefined, { deterministicOnly: true, browserMode });
            const plan = converted.instructions[0];
            assert.equal(plan?.status, "READY", JSON.stringify(plan?.clarificationQuestions));
            assert.deepEqual(plan?.actions.map(action => action.type), ["navigate", "waitFor", "fill", "click"]);
            const fill = plan?.actions[2];
            assert.equal(fill?.type === "fill" ? fill.value : undefined, message);
            const visible = plan?.assertions[0];
            assert.equal(visible?.type === "visible" ? visible.locator.value : undefined, message);
            assert.equal(plan?.sourceTestSteps, testSteps);
        }
    }
});

test("a reversed selection processes the Instagram comment sender before Zendesk and blocks stale verification plans", async () => {
    const message = "BIMB UAT-IG-01 {{QA_RUN_ID}} - Test comment";
    const agentId = "REG-S1-3-066-02-AGENT";
    const sendId = "REG-S1-3-066";
    const expected = `The text "${message}" is visible`;
    const { instructions } = await convertPipelineData({
        cases: [{
            testCaseId: agentId, sourceSheet: "Cases", sourceRow: 2, channel: "Web", classification: "READY_FOR_PLANNING",
            testData: `URL: https://fixture.zendesk.com/agent/\nMessage text: ${message}\nInstagram send case: ${sendId}`,
            testSteps: "1. Navigate to the URL in Test Data\n2. Open matching Instagram post comment ticket in Zendesk Views using Message text from Test Data",
            expectedOutput: expected,
        }, {
            testCaseId: sendId, sourceSheet: "Cases", sourceRow: 3, channel: "Web", classification: "READY_FOR_PLANNING",
            testData: `URL: https://www.instagram.com/p/TestPost/\nMessage text: ${message}`,
            testSteps: "1. Go to post URL.\n2. Leave a comment using Message text from Test Data",
            expectedOutput: expected,
        }],
    }, undefined, undefined, undefined, { browserMode: "strict", deterministicOnly: true });
    const agent = instructions.find(item => item.testCaseId === agentId);
    const sender = instructions.find(item => item.testCaseId === sendId);
    assert.ok(agent && sender);
    assert.equal(agent.status, "READY");
    assert.equal(sender.status, "READY");
    const options = {
        ...optionsFromEnv({ QA_ALLOWED_ORIGINS: "https://www.instagram.com,https://fixture.zendesk.com" }),
        storageState: "fixture-zendesk-session.json",
        allowRepeat: true,
        instagramSendCases: new Map([[sourceKey(agent), sendId.toLowerCase()]]),
    };
    // Without an Instagram session, both cases must finish preflight without starting Chromium.
    for (const agentPlan of [agent, { ...agent, actions: agent.actions.slice(0, 1) }]) {
        const results = await runBrowserCases([agentPlan, sender], options);
        assert.deepEqual(results.map(result => result.testCaseId), [sendId, agentId]);
        assert.ok(results.every(result => result.disposition === "PREFLIGHT_BLOCKED" && result.attempts.length === 0));
        assert.match(results[1]?.remarks ?? "", agentPlan === agent ? /must pass with one comment containing/ : /Prepare the Zendesk verification case again/);
    }
    const [agentOnly] = await runBrowserCases([agent], options);
    assert.match(agentOnly?.remarks ?? "", /Select exactly one Instagram post comment sender.*REG-S1-3-066/);
    assert.equal(agentOnly?.disposition, "PREFLIGHT_BLOCKED");
    assert.deepEqual(agentOnly?.attempts, []);
});

test("linked comment checks use the sender's current text and replace legacy copied expectations", async () => {
    const original = "BIMB {{QA_RUN_ID}} - Old comment.";
    const updated = "BIMB {{QA_RUN_ID}} - Different comment.";
    const url = "https://fixture.zendesk.com/agent/";
    for (const browserMode of ["legacy", "strict"]) {
        for (const linked of [true, false]) {
            const { instructions: [agent] } = await convertPipelineData({
                cases: [{
                    sourceSheet: "Cases", sourceRow: 2, testCaseId: "AGENT", channel: "Web", classification: "READY_FOR_PLANNING",
                    testData: `URL: ${url}\nInstagram send case: SENDER${linked ? "" : `\nMessage text: ${original}`}`,
                    testSteps: `1. Navigate to the URL in Test Data\n2. Open matching Instagram post comment ticket in Zendesk Views using ${linked ? "the linked sender" : "Message text from Test Data"}`,
                    expectedOutput: `URL contains ${url}tickets/${linked ? "" : `\nThe text "${original}" is visible`}`,
                }],
            }, undefined, undefined, undefined, { browserMode, deterministicOnly: true });
            assert.ok(agent);
            assert.equal(agent.status, "READY", JSON.stringify(agent.clarificationQuestions));
            const bound = substituteRuntimeTokensInCase(bindLinkedInstagramComment(agent, updated), { runId: "QA-ABC123" });
            const check = bound.actions[1];
            assert.equal(check?.type === "openInstagramDmInZendesk" && check.message, "BIMB QA-ABC123 - Different comment.");
            assert.deepEqual(bound.assertions.map(assertion => assertion.type), ["url"]);
        }
    }
});

test("a linked Instagram DM run blocks both cases when their saved sign-ins are missing", async () => {
    const message = "BIMB UAT-IGM-01 {{QA_RUN_ID}} - Hello, this is a test message.";
    const origin = "https://fixture.zendesk.com";
    const { instructions } = await convertPipelineData({
        cases: [{
            testCaseId: "DM-CHECK", sourceSheet: "Cases", sourceRow: 2, channel: "Web", classification: "READY_FOR_PLANNING",
            testData: `URL: ${origin}/agent/\nInstagram send case: DM-SEND\nMessage text: ${message}`,
            testSteps: "1. Navigate to the URL in Test Data\n2. Open matching Instagram DM ticket in Zendesk Views using Message text from Test Data",
            expectedOutput: `URL contains ${origin}/agent/tickets/`,
        }, {
            testCaseId: "DM-SEND", sourceSheet: "Cases", sourceRow: 3, channel: "Web", classification: "READY_FOR_PLANNING",
            testData: `URL: https://www.instagram.com/demo.hub.page/\nMessage text: ${message}`,
            testSteps: "1. Navigate to the URL in Test Data\n2. Send an Instagram DM",
            expectedOutput: "The sent message is visible",
        }],
    }, undefined, undefined, undefined, { browserMode: "strict", deterministicOnly: true });
    assert.ok(instructions.every(plan => plan.status === "READY"));
    const results = await runBrowserCases(instructions, {
        ...optionsFromEnv({ QA_ALLOWED_ORIGINS: `https://www.instagram.com,${origin}` }),
        allowRepeat: true,
    });
    assert.deepEqual(results.map(result => result.testCaseId), ["DM-SEND", "DM-CHECK"]);
    assert.ok(results.every(result => result.disposition === "PREFLIGHT_BLOCKED" && result.attempts.length === 0));
    assert.match(results[0]?.remarks ?? "", /Instagram.*sign.?in|sign.?in.*Instagram/i);
    assert.match(results[1]?.remarks ?? "", /Zendesk Account Sign-In/i);
});

test("the DM creation assertion distinguishes a fresh ticket from a pre-existing conversation", async () => {
    const send = Date.parse("2026-12-29T08:45:30.500Z");
    const reply = (created_at: string, id = 7) => async (url: string) => {
        assert.equal(url, "/api/v2/tickets/7.json");
        return { ticket: { id, created_at } };
    };
    const existing = await verifyTicketCreatedSince(reply("2026-12-23T02:54:51Z"), "7", send);
    assert.equal(existing.passed, false);
    assert.match(existing.detail, /existing ticket #7/);
    assert.equal((await verifyTicketCreatedSince(reply("2026-12-29T08:45:30Z"), "7", send)).passed, true);
    await assert.rejects(verifyTicketCreatedSince(reply("2026-12-29T08:45:31Z", 8), "7", send), /verified creation time/);
});

test("stops at the first confirmed Instagram DM and highlights the original message", async () => {
    const browser = await chromium.launch();
    try {
        const context = await browser.newContext();
        const page = await context.newPage();
        const origin = "https://fixture.zendesk.com";
        const message = "BIMB QA-ABC123 - Test DM";
        const paths: string[] = [];
        await page.context().route(`${origin}/**`, route => {
            const path = new URL(route.request().url()).pathname;
            paths.push(path);
            const channel = '<span data-test-id="omni-header-via-label">Via Instagram</span>';
            const documents: Record<string, string> = {
                "/agent": '<a href="/agent/filters">Views</a>',
                "/agent/filters": `
                    <button aria-expanded="false" onclick="this.setAttribute('aria-expanded', 'true'); nextElementSibling.hidden = false">Customer Care</button>
                    <section hidden>
                        <button aria-expanded="true">Contact Center</button>
                        <button aria-expanded="false" onclick="this.setAttribute('aria-expanded', 'true'); nextElementSibling.hidden = false">Social Media</button>
                        <a hidden href="/agent/filters/4">New (DM)</a>
                    </section>`,
                "/agent/filters/4": `<h1>New (DM)</h1><table id="views_views-ticket-table">
                    <tr aria-describedby="generic-table-row-7"><td>Ticket 7</td></tr>
                    <tr aria-describedby="generic-table-row-8"><td>Ticket 8</td></tr>
                    <tr aria-describedby="generic-table-row-9"><td>Ticket 9</td></tr>
                    </table>`,
                "/agent/tickets/7": `${channel}<aside>${message}</aside><div role="log">
                    <p data-message-direction="outgoing">${message}</p></div>`,
                "/agent/tickets/8": `<span data-test-id="omni-header-via-label">Via channel integration</span>
                    <div id="conversation" role="log" style="height:180px;overflow-y:auto">
                        <div style="height:440px"></div><p>Thanks for reaching out.</p>
                    </div>
                    <script>
                        const pane = document.getElementById('conversation');
                        pane.scrollTop = pane.scrollHeight;
                        pane.addEventListener('scroll', () => {
                            if (pane.scrollTop || pane.querySelector('[data-message-direction]')) return;
                            setTimeout(() => {
                                const message = document.createElement('p');
                                message.dataset.messageDirection = 'inbound';
                                message.textContent = ${JSON.stringify(message)};
                                pane.prepend(message);
                            }, 1400);
                        });
                    </script>`,
                "/agent/tickets/9": '<span data-test-id="omni-header-via-label">Via email</span>',
            };
            return route.fulfill({ contentType: "text/html", body: documents[path] ?? "" });
        });
        await page.goto(`${origin}/agent`);
        await openMatchingInstagramDm(page, message, new Set([origin]), 4000);
        assert.equal(page.url(), `${origin}/agent/tickets/8`);
        assert.deepEqual(paths.filter(path => path !== "/favicon.ico"), [
            "/agent", "/agent/filters", "/agent/filters/4", "/agent/tickets/7", "/agent/tickets/8",
        ]);
        assert.deepEqual(page.context().pages(), [page]);
        const locator = locateInstagramTicketMessage(page, message);
        const evidence = await captureCheckedValues(page, 4000, [], [{ locator, field: "matched DM", value: message, center: true }]);
        assert.deepEqual(evidence.missingHighlights, []);
        assert.ok(evidence.bytes.length);
    } finally {
        await browser.close();
    }
});

test("leaves the first exact DM ticket open without visiting later rows", async () => {
    const browser = await chromium.launch();
    try {
        const context = await browser.newContext();
        const page = await context.newPage();
        const origin = "https://fixture.zendesk.com";
        const viewUrl = `${origin}/agent/filters/4`;
        const message = "BIMB QA-ABC123 - Test DM";
        const visited: string[] = [];
        await page.context().route(`${origin}/**`, route => {
            visited.push(new URL(route.request().url()).pathname);
            return route.fulfill({
            contentType: "text/html",
            body: route.request().url() === viewUrl
                ? `<h1>New (DM)</h1><table id="views_views-ticket-table">
                    <tr aria-describedby="generic-table-row-7"><td>Ticket 7</td></tr>
                    <tr aria-describedby="generic-table-row-8"><td>Ticket 8</td></tr>
                   </table>`
                : `<span data-test-id="omni-header-via-label">Via Instagram Direct</span><div role="log"><p>${message}</p></div>`,
            });
        });
        await page.goto(viewUrl);
        await openMatchingInstagramDm(page, message, new Set([origin]), 3000);
        assert.equal(page.url(), `${origin}/agent/tickets/7`);
        assert.deepEqual(visited.filter(url => url.startsWith("/agent/tickets/")), ["/agent/tickets/7"]);
        assert.deepEqual(page.context().pages(), [page]);
    } finally {
        await browser.close();
    }
});

test("refreshes the comment view, prefers the exact run reference, and keeps failed evidence on the view", async () => {
    const browser = await chromium.launch();
    try {
        const page = await browser.newPage();
        const origin = "https://fixture.zendesk.com";
        const message = "BIMB UAT-IG-11 QA-ABC123 - Hello, this is a test comment.";
        let mode: "recent" | "outside-limit" | "delayed" = "recent";
        let views = 0;
        const visited: string[] = [];
        await page.route(`${origin}/**`, route => {
            const url = new URL(route.request().url());
            const channel = '<span data-test-id="omni-header-via-label" title="Via Instagram post">Via…</span>';
            const integration = '<span data-test-id="omni-header-via-label" title="Via channel integration">Via channel integration</span>';
            const table = (...ids: number[]) => `<h1>Customer Care::Social Media::New (Comment)</h1><table id="views_views-ticket-table">
                ${ids.map(id => `<tr aria-describedby="generic-table-row-${id}"><td title="${id === 14 && mode === "delayed" && views > 1 ? "BIMB UAT-IG-11 QA-AB..." : "BIMB UAT-IG-01 QA-ABC123"}">Ticket ${id}</td></tr>`).join("")}</table>`;
            if (url.pathname === "/agent/filters/5") views += 1;
            if (url.pathname.startsWith("/agent/filters/5") || url.pathname.startsWith("/agent/tickets/")) {
                visited.push(url.pathname + url.search);
            }
            const documents: Record<string, string> = {
                "/agent": '<button aria-label="Views">Views</button>',
                "/agent/filters": '<button aria-expanded="true">Customer Care</button><button aria-expanded="true">Social Media</button><a href="/agent/filters/5">New (Comment)</a>',
                "/agent/filters/5": table(11, 12, 13, 14) + '<a aria-label="Next page" href="?page=2">Next</a>',
                "/agent/tickets/11": '<span data-test-id="omni-header-via-label">Via Facebook</span>',
                "/agent/tickets/12": mode !== "recent"
                    ? `${channel}<aside>${message}</aside><section data-test-id="ticket-conversation"><div contenteditable="true">${message}</div></section>`
                    : `${mode === "recent" ? integration : ""}<section data-test-id="ticket-conversation"><p id="message"></p></section>
                       <script>setTimeout(() => document.getElementById("message").textContent = ${JSON.stringify(message.slice(0, -1))}, 1500)</script>`,
                "/agent/tickets/13": '<span data-test-id="omni-header-via-label">Via email</span>',
                "/agent/tickets/14": `${channel}<div role="log"><p>${message}</p></div>`,
            };
            return route.fulfill({ contentType: "text/html", body: documents[url.pathname] ?? "" });
        });
        await page.goto(`${origin}/agent`);
        await openMatchingInstagramDm(page, message, new Set([origin]), 3000, undefined, "comment");
        assert.equal(page.url(), `${origin}/agent/tickets/12`);
        assert.deepEqual(visited, ["/agent/filters/5", "/agent/tickets/11", "/agent/tickets/12"]);
        mode = "outside-limit";
        visited.length = 0;
        await page.goto(`${origin}/agent`);
        await assert.rejects(
            openMatchingInstagramDm(page, message, new Set([origin]), 3000, undefined, "comment"),
            /No ticket in New \(Comment\).*QA-ABC123/,
        );
        assert.equal(page.url(), `${origin}/agent/filters/5`);
        assert.ok(!visited.includes("/agent/tickets/14"));
        mode = "delayed";
        views = 0;
        visited.length = 0;
        await page.goto(`${origin}/agent`);
        await openMatchingInstagramDm(page, message, new Set([origin]), 6000, undefined, "comment");
        assert.equal(page.url(), `${origin}/agent/tickets/14`);
        assert.ok(views > 1);
        assert.deepEqual(visited.filter(url => url === "/agent/tickets/14"), ["/agent/tickets/14"]);
    } finally {
        await browser.close();
    }
});

test("the Instagram sender waits for publication and highlights the confirmed comment in its screenshot", async () => {
    const screenshotDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "qa-post-evidence-"));
    const browser = await chromium.launch();
    const origin = "https://www.instagram.com";
    const message = "BIMB QA-ABC123 - Test comment.";
    let openedContext: Awaited<ReturnType<Browser["newContext"]>> | undefined;
    const fixture = {
        newContext: async (...args: Parameters<Browser["newContext"]>) => {
            const context = await browser.newContext(...args);
            openedContext = context;
            await context.route(`${origin}/**`, route => route.fulfill({ contentType: "text/html", body: `
                <textarea placeholder="Add a comment..."></textarea>
                <button type="button" onclick="submitComment()">Post</button>
                <div id="comment" aria-busy="true"></div>
                <script>
                    function submitComment() {
                        const composer = document.querySelector("textarea");
                        const comment = document.getElementById("comment");
                        comment.textContent = composer.value;
                        setTimeout(() => {
                            composer.value = "";
                            comment.removeAttribute("aria-busy");
                        }, 1100);
                    }
                </script>
            ` }));
            return context;
        },
    } as Browser;
    try {
        const { instructions: [sender] } = await convertPipelineData({
            cases: [{
                sourceSheet: "Cases", sourceRow: 2, testCaseId: "SEND", channel: "Web", classification: "READY_FOR_PLANNING",
                testData: `URL: ${origin}/p/TestPost/\nMessage text: ${message}`,
                testSteps: "1. Go to post URL.\n2. Leave a comment using Message text from Test Data",
                expectedOutput: "The posted comment is visible",
            }],
        }, undefined, undefined, undefined, { browserMode: "strict", deterministicOnly: true });
        assert.ok(sender);
        const options = { ...optionsFromEnv({ QA_ALLOWED_ORIGINS: origin }), screenshotDirectory };
        const result = await executeAttempt(fixture, sender, 1, options);
        assert.equal(result.status, "PASS", JSON.stringify(result.errors));
        assert.equal(result.runtime.instagramCommentPublished, true);
        assert.ok(Date.parse(result.finishedAt) - Date.parse(result.startedAt) >= 1100);
        assert.equal(openedContext?.pages().length, 0);
        assert.ok(result.screenshot, result.screenshotIssue);
        assert.equal(result.screenshotIssue, undefined);
        const png = await fs.readFile(path.join(screenshotDirectory, result.screenshot.filename));
        const preview = await browser.newPage();
        const outline = await preview.evaluate(async png => {
            const img = new Image();
            img.src = `data:image/png;base64,${png}`;
            await img.decode();
            const canvas = document.createElement("canvas");
            canvas.width = img.width;
            canvas.height = img.height;
            const ctx = canvas.getContext("2d")!;
            ctx.drawImage(img, 0, 0);
            const { data } = ctx.getImageData(0, 0, 300, 180);
            return data.some((channel, index) => index % 4 === 0 && channel === 229 && data[index + 1] === 96 && data[index + 2] === 0);
        }, png.toString("base64"));
        assert.equal(outline, true);
    } finally {
        await browser.close();
        for (const name of await fs.readdir(screenshotDirectory)) await fs.unlink(path.join(screenshotDirectory, name));
        await fs.rmdir(screenshotDirectory);
    }
});

test("linked ticket cases open Events, scroll to each field, and match its value", async () => {
    const origin = "https://fixture.zendesk.com";
    const ticket = `${origin}/agent/tickets/12`;
    const values = [["Brand", "Bank Islam"], ["Requester", "cnxdt.test"], ["Group", "Customer Care"], ["Form", "FCR"],
        ["Skills", "Social Media (SM) (Mandatory)"]] as const;
    const cases = values.map(([field, value], index) => ({
        sourceSheet: "Cases", sourceRow: index + 2, testCaseId: `EVENT-${field}`, channel: "Web", classification: "READY_FOR_PLANNING",
        testData: `URL: ${origin}/agent/\nInstagram send case: SENDER`,
        testSteps: `1. Navigate to the URL in Test Data\n2. Open matching Instagram post comment ticket in Zendesk Views using the linked sender\n3. Open ticket Events\n4. Scroll to "${field}" in ticket Events`,
        expectedOutput: `In ticket Events, "${field}" equals "${value}"`,
    }));
    const browser = await chromium.launch();
    try {
        const page = await browser.newPage();
        await page.route(ticket, route => route.fulfill({ contentType: "text/html", body: `
            <button type="button" aria-label="Events" onclick="this.setAttribute('aria-pressed','true'); history.pushState({}, '', '/agent/tickets/12/events'); document.getElementById('events').hidden = false">History</button>
            <aside>Other Brand</aside>
            <section id="events" hidden style="height: 200px; overflow-y: auto">
                <div style="height: 800px"></div>
                <div><b>Brand</b><span><s>Other Brand</s><span>Bank Islam</span></span></div>
                <div><div><b>Requester</b></div><div><a>cnxdt.test</a></div></div>
                <div><b>Group</b><span>Customer Care <a>Trigger Assign tickets</a></span></div>
                <div><b>Form</b>FCR</div>
                <div><b>Skills</b><span><a>Social Media (SM) (Mandatory)</a> <a>Trigger Add Social Media Skill to Tickets</a></span></div>
            </section>
        ` }));
        for (const browserMode of ["legacy", "strict"]) {
            const { instructions } = await convertPipelineData({ cases }, undefined, undefined, undefined, { browserMode, deterministicOnly: true });
            assert.equal(instructions.length, values.length);
            await page.goto(ticket);
            for (const plan of instructions) {
                assert.equal(plan.status, "READY", JSON.stringify(plan.clarificationQuestions));
                assert.deepEqual(plan.actions.map(action => action.type), ["navigate", "openInstagramDmInZendesk", "openZendeskTicketEvents", "scroll"]);
                const [check] = plan.assertions;
                assert.ok(check);
                for (const action of plan.actions.slice(2)) await runAction(page, action, new Set([origin]), 3000);
                assert.equal((await runAssertion(page, check, 3000)).passed, true, plan.testCaseId);
            }
            assert.ok(await page.locator("#events").evaluate(element => element.scrollTop > 0));
            assert.equal(page.url(), `${ticket}/events`);
            const wrong = mapStrictBrowserCase({ testData: "", testSteps: "", expectedOutput: 'In ticket Events, "Brand" equals "Other Brand"' });
            const eventAssertion = wrong.assertions[0];
            assert.ok(eventAssertion);
            assert.equal((await runAssertion(page, eventAssertion as Parameters<typeof runAssertion>[1], 300)).passed, false);
        }
    } finally {
        await browser.close();
    }
});

for (const interaction of ["comment", "dm"]) test(`${interaction} channel and Events checks share the verified ticket and Events panel`, async () => {
    const screenshotDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "qa-events-evidence-"));
    const browser = await chromium.launch();
    const origin = "https://fixture.zendesk.com";
    const ticket = `${origin}/agent/tickets/12`;
    const events = `${ticket}/events`;
    const isDm = interaction === "dm";
    const actualChannel = isDm ? "Via Instagram Direct" : "Via channel integration";
    const message = "Fixture message {{QA_RUN_ID}}.";
    const visited: string[] = [];
    const fixture = {
        newContext: async (...args: Parameters<Browser["newContext"]>) => {
            const context = await browser.newContext(...args);
            await context.route(`${origin}/**`, route => {
                const pathname = new URL(route.request().url()).pathname;
                visited.push(pathname);
                const documents: Record<string, string> = {
                    "/agent/filters/5": `<h1>New (${isDm ? "DM" : "Comment"})</h1><table id="views_views-ticket-table"><tr aria-describedby="generic-table-row-12"><td>Ticket 12</td></tr></table>`,
                    "/agent/tickets/12": `<button aria-label="Events" onclick="this.dataset.clicks = String(Number(this.dataset.clicks || 0) + 1); history.pushState({}, '', '${events}'); document.getElementById('events').hidden = false">History</button>
                        <div data-test-id="omni-header-via-label">${actualChannel}</div>
                        <section role="log"><p>Fixture message QA-ABC123.</p></section>
                        <section hidden id="events"><div><b>Brand</b><span>Bank Islam</span></div><div><b>Form</b><span>FCR</span></div>
                            <input type="password" value="fixture-secret"></section>`,
                };
                return route.fulfill({ contentType: "text/html", body: documents[pathname] ?? "" });
            });
            return context;
        },
    } as Browser;
    try {
        const { instructions } = await convertPipelineData({
            cases: [["Channel", "Via Instagram"], ["Brand", "Bank Islam"], ["Form", "FCR"], ...(isDm ? [["Group", "Customer Care"]] : [])].map(([field, value], index) => ({
                sourceSheet: "Cases", sourceRow: index + 2, testCaseId: `EVENT-${field}`, channel: "Web", classification: "READY_FOR_PLANNING",
                testData: `URL: ${origin}/agent/filters/5\nInstagram send case: SENDER` + (isDm ? `\nMessage text: ${message}` : ""),
                testSteps: "1. Navigate to the URL in Test Data\n2. " + (isDm
                    ? "Open matching Instagram DM ticket in Zendesk Views using Message text from Test Data"
                    : "Open matching Instagram post comment ticket in Zendesk Views using the linked sender")
                    + (field === "Channel" ? "" : `\n3. Open ticket Events\n4. Scroll to "${field}" in ticket Events`),
                expectedOutput: field === "Channel" ? `Ticket channel equals "${value}"` : `In ticket Events, "${field}" equals "${value}"`,
            })),
        }, undefined, undefined, undefined, { browserMode: "strict", deterministicOnly: true });
        const instagramTicket = {};
        const options = { ...optionsFromEnv({ QA_ALLOWED_ORIGINS: origin, QA_ACTION_TIMEOUT_MS: "3000" }), screenshotDirectory };
        for (const plan of instructions) {
            const item = substituteRuntimeTokensInCase(isDm ? plan : bindLinkedInstagramComment(plan, message), { runId: "QA-ABC123" });
            const result = await executeAttempt(fixture, item, 1, options, undefined, { instagramTicket });
            const channelCase = plan.testCaseId === "EVENT-Channel";
            if (plan.testCaseId === "EVENT-Group") {
                assert.equal(result.status, "ERROR");
                assert.match(result.errors.join(" "), /Zendesk Events did not expose the "Group" field on verified ticket #12/);
                assert.equal(shouldRetryAttempt(result, 1), false);
                assert.equal(classifyCaseFailureDeterministically(summarize(item, [result]))?.category, "Environment");
                assert.ok(result.screenshot, result.screenshotIssue);
                continue;
            }
            assert.equal(result.status, channelCase ? "FAIL" : "PASS", JSON.stringify(result.errors));
            assert.ok(result.screenshot, result.screenshotIssue);
            assert.equal(result.screenshotIssue, undefined);
            if (!channelCase) assert.ok(result.screenshot.maskedCategories?.includes("Password"));
            const page = browser.contexts()[0]?.pages()[0];
            assert.ok(page);
            const png = await fs.readFile(path.join(screenshotDirectory, result.screenshot.filename));
            const outlined = await page.evaluate(async ({ png, value, selector }) => {
                const img = new Image();
                img.src = `data:image/png;base64,${png}`;
                await img.decode();
                const canvas = document.createElement("canvas");
                canvas.width = img.width;
                canvas.height = img.height;
                const ctx = canvas.getContext("2d")!;
                ctx.drawImage(img, 0, 0);
                const targets = Array.from(document.querySelectorAll(selector));
                return targets.length > 0 && targets.every(element => {
                    const range = document.createRange();
                    range.selectNodeContents(element);
                    const bounds = range.getBoundingClientRect();
                    const pixel = ctx.getImageData(Math.floor(bounds.left) - 4, Math.floor(bounds.top + bounds.height / 2), 1, 1).data;
                    return (pixel[0] === 229 && pixel[1] === 96 && pixel[2] === 0) === (element.textContent === value);
                });
            }, {
                png: png.toString("base64"),
                value: channelCase ? actualChannel : plan.testCaseId === "EVENT-Brand" ? "Bank Islam" : "FCR",
                selector: channelCase ? '[data-test-id="omni-header-via-label"]' : "#events span",
            });
            assert.equal(outlined, true, plan.testCaseId);
            assert.equal(await page.locator('[aria-hidden="true"]').count(), 0);
        }
        assert.equal(instructions.length, isDm ? 4 : 3);
        assert.equal(browser.contexts().length, 1);
        assert.equal(browser.contexts()[0]?.pages()[0]?.url(), events);
        assert.equal(await browser.contexts()[0]?.pages()[0]?.getByRole("button", { name: "Events" }).getAttribute("data-clicks"), "1");
        assert.deepEqual(visited, ["/agent/filters/5", "/agent/tickets/12"]);
    } finally {
        await browser.close();
        for (const name of await fs.readdir(screenshotDirectory)) await fs.unlink(path.join(screenshotDirectory, name));
        await fs.rmdir(screenshotDirectory);
    }
});
