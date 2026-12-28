import assert from "node:assert/strict";
import test from "node:test";
import { chromium, type Browser, type Page } from "playwright";
import { convertPipelineData } from "../../conversion/processors/conversion.processor.ts";
import { executeAttempt, optionsFromEnv, preflight, runBrowserCases } from "../runner.js";
import { runSocialTicket } from "../social-ticket.js";
import { bindSocialTicket, orderCasesBySubmissionDependency, substituteRuntimeTokensInCase } from "../ticket-chaining.js";

const origin = "https://test-account.zendesk.com";
const thread = "https://www.messenger.com/t/123";
const options = {
    ...optionsFromEnv({ QA_ALLOW_REPEAT: "1" }),
    origins: new Set([origin, new URL(thread).origin]),
    browserAccountStorageStates: { facebook: "session.json" },
    zendeskOAuthToken: "test-only",
};

async function plan() {
    const { instructions } = await convertPipelineData({ cases: [{
        testCaseId: "FBM-01", sourceSheet: "Facebook", sourceRow: 2,
        testScenario: "Create a ticket", preCondition: "Fresh conversation",
        channel: "Browser", classification: "READY_FOR_PLANNING",
        testData: [
            "URL: " + thread,
            "Platform: Facebook Messenger",
            "Message text: Hello, reference FBM01{{QA_RUN_ID}}.",
            "Zendesk search: " + origin + "/api/v2/search.json?query=type%3Aticket%20comment%3A%22FBM01{{QA_RUN_ID}}%22",
        ].join("\n"),
        testSteps: "1. Navigate to the URL in Test Data\n2. Zendesk social: Send Messenger message",
        expectedOutput: "Zendesk social check: New ticket = 1\nZendesk social check: Channel = Facebook Messenger",
    }] }, undefined, undefined, undefined, { deterministicOnly: true });
    const instruction = instructions[0]!;
    assert.equal(instruction.status, "READY");
    assert.equal(preflight(instruction, options), null);
    return substituteRuntimeTokensInCase(instruction, { runId: "QA-123ABC" });
}

test("a Messenger case correlates the exact message and checks the ticket before accepting a result", async () => {
    const item = await plan();
    const action = item.actions[1]!;
    assert.equal(action.type, "socialTicket");
    assert.ok(action.searchUrl.includes("FBM01QA-123ABC"));
    const checks = item.assertions.filter(c => c.type === "socialCheck");
    let sends = 0;
    let duplicate = false;
    const page = {
        url: () => thread,
        locator: () => ({
            fill: (text: string) => assert.equal(text, "Hello, reference FBM01QA-123ABC."),
            press: () => { sends++; },
        }),
        getByText: () => ({ filter: () => ({ and: () => ({ waitFor: () => {} }) }) }),
        request: {
            get: async (url: string) => {
                const target = new URL(url);
                assert.equal(target.origin, origin);
                const body = target.pathname.endsWith("me.json") ? { user: { role: "agent" } }
                    : target.pathname.endsWith("search.json") ? { count: sends ? (duplicate ? 2 : 1) : 0, results: sends ? [{ id: 13 }] : [] }
                    : target.pathname.endsWith("comments.json") ? { comments: [{ author_id: 19, body: action.message }] }
                    : { ticket: { id: 13, requester_id: 19, via: { channel: "sunshine_conversations_facebook_messenger" } } };
                return { ok: () => true, status: () => 200, json: () => body, dispose: () => {} };
            },
        },
    } as unknown as Page;
    const result = await runSocialTicket(page, action, checks, options);
    assert.equal(result.id, 13);
    assert.ok(result.outcomes.every(o => o.passed));
    await assert.rejects(runSocialTicket(page, action, checks, options), /already exists/);
    assert.equal(sends, 1);
    duplicate = true;
    await assert.rejects(runSocialTicket(page, { ...action, operation: "Find social ticket", data: {
        ...action.data, url: origin + "/api/v2/users/me.json",
    } }, checks, options), /duplicate/);
});


test("a Facebook page selects its first visible post and sends one generated comment, or reports an empty page to QA", async t => {
    const url = "https://www.facebook.com/profile.php?id=123#";
    const { instructions } = await convertPipelineData({ cases: [{
        testCaseId: "FB-01", sourceSheet: "Facebook", sourceRow: 2, channel: "Facebook Post",
        classification: "READY_FOR_PLANNING", testSteps: "1. Customer leaves a comment on the Facebook page post.",
        expectedOutput: "A new Zendesk ticket is created.", testData: "URL: " + url + "\nZendesk URL: test-account",
    }] }, undefined, undefined, undefined, { deterministicOnly: true });
    const item = substituteRuntimeTokensInCase(instructions[0]!, { runId: "QA-123ABC" });
    const action = item.actions[1]!;
    assert.equal(action.type, "socialTicket");
    assert.match(action.message, /automated QA test comment.*FBPOSTQA-123ABC/);
    const postOptions = { ...options, origins: new Set([origin, new URL(url).origin]), timeout: 2000 };
    assert.equal(preflight(item, postOptions), null);
    const checks = item.assertions.filter(c => c.type === "socialCheck");
    const browser = await chromium.launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true });
    const opened: string[] = [];
    let feed = '<div role="feed"><article><a href="/permalink.php?story_fbid=other&id=999">Other page</a></article>'
        + '<article><a hidden href="/123/posts/hidden">Hidden post</a><a href="/permalink.php?story_fbid=first&id=123">First post</a></article>'
        + '<article><a href="/123/posts/later">Later post</a></article></div>';
    await page.route("**/*", route => {
        const target = new URL(route.request().url());
        if (target.pathname === "/profile.php") return route.fulfill({ contentType: "text/html", body: feed });
        opened.push(target.searchParams.get("story_fbid") || target.pathname);
        return route.fulfill({ contentType: "text/html", body: '<div role="dialog"><h2>Test Page post</h2>'
            + '<div contenteditable="true" role="textbox" aria-label="Write a comment" onkeydown="if(event.key===\'Enter\'){event.preventDefault();document.querySelector(\'output\').textContent+=this.innerText;this.textContent=\'\'}"></div><output></output></div>' });
    });
    Object.defineProperty(page, "request", { value: {
        get: async (path: string) => {
            const body = path.endsWith("me.json") ? { user: { role: "agent" } }
                : path.includes("search.json") ? { count: 0, results: [] }
                : path.includes("tickets.json") ? { tickets: [{ id: 20, description: action.message }] }
                : path.endsWith("comments.json") ? { comments: [{ author_id: 19, body: action.message, via: { channel: "facebook" } }] }
                : { ticket: { id: 20, requester_id: 19, via: { channel: "facebook" } } };
            return { ok: () => true, status: () => 200, json: () => body, dispose: () => {} };
        },
    } });
    await page.goto(url);
    const result = await runSocialTicket(page, action, checks, postOptions);
    assert.equal(result.id, 20);
    assert.deepEqual(opened, ["first"]);
    assert.equal(await page.locator("output").textContent(), action.message);
    assert.equal(action.data.url, url);

    feed = '<div role="feed"><a href="/999/posts/wrong">Other page</a><p>No posts yet</p></div>';
    await page.goto(url);
    const progress: string[] = [];
    await assert.rejects(runSocialTicket(page, action, checks, postOptions, async text => { progress.push(text); }), /No visible posts.*No comment was sent/);
    assert.ok(progress.some(text => text.includes("QA should publish a test post")));
    assert.deepEqual(opened, ["first"]);
});

test("a Facebook permalink uses the open post composer and waits for the overlay without clicking the post's Close button", async () => {
    const browser = await chromium.launch({ headless: true });
    try {
        const page = await browser.newPage({ offline: true });
        const url = "https://www.facebook.com/permalink.php?story_fbid=sample&id=123";
        const item = await plan();
        const action = item.actions[1]!;
        assert.equal(action.type, "socialTicket");
        action.operation = "Post Facebook comment";
        action.data.url = url;
        action.data.platform = "Facebook Post";
        const postOptions = { ...options, origins: new Set([origin, new URL(url).origin]), timeout: 5000 };
        await page.route("**/*", route => route.fulfill({ contentType: "text/html", body: `
            <div role="dialog">
                <h2>Test Page's Post</h2>
                <button onclick="this.parentElement.remove()">Close</button>
                <button onclick="this.parentElement.remove()">Comment</button>
                <div contenteditable="true" role="textbox" aria-label="Write a reply"></div>
                <div contenteditable="true" role="textbox" aria-placeholder="Write a comment?"
                    onkeydown="if(event.key==='Enter'){event.preventDefault();document.querySelector('output').textContent=this.innerText;this.textContent=''}"></div>
                <output></output>
            </div>
            <div style="position:fixed;inset:0;background:#ffffffcc">
                <button autofocus onclick="this.parentElement.remove()">Close</button>
            </div>` }));
        await page.goto(url);
        Object.defineProperty(page, "request", { value: {
            get: async (path: string) => {
                const published = await page.locator("output").textContent();
                const body = path.endsWith("me.json") ? { user: { role: "agent" } }
                    : path.includes("search.json") ? { count: 0, results: [] }
                    : path.includes("tickets.json") ? { tickets: [{ id: 20, description: published }] }
                    : path.endsWith("comments.json") ? { comments: [{ author_id: 19, body: published, via: { channel: "facebook" } }] }
                    : { ticket: { id: 20, requester_id: 19, via: { channel: "facebook" } } };
                return { ok: () => true, status: () => 200, json: () => body, dispose: () => {} };
            },
        } });
        const checks = item.assertions.filter(c => c.type === "socialCheck");
        checks[1]!.expected = "Facebook Post";
        const progress: string[] = [];
        const result = await runSocialTicket(page, action, checks, postOptions, async message => { progress.push(message); });
        assert.ok(progress.some(message => message.includes("recent tickets")));
        assert.ok(progress.some(message => message.includes("ticket #20")));
        assert.ok(result.outcomes.every(o => o.passed));
        assert.equal(result.id, 20);
        assert.equal(await page.locator("output").textContent(), action.message);
        assert.equal(await page.getByRole("textbox", { name: "Write a reply" }).innerText(), "");
    } finally {
        await browser.close();
    }
});

test("Messenger waits for a transient sign-in screen and rejects a different thread before sending", async () => {
    const browser = await chromium.launch({ headless: true });
    try {
        const item = await plan();
        const facebook = "https://www.facebook.com";
        const direct = facebook + "/messages/t/123";
        const runtime = { ...options, origins: new Set([...options.origins, facebook]), timeout: 3000 };
        let wrongThread = false;
        let confirmation = false;
        let multiple = false;
        let requests = 0;
        const fixture = {
            async newContext() {
                const context = await browser.newContext({ offline: true });
                await context.route("**/*", route => {
                    assert.equal(route.request().url(), direct);
                    const id = wrongThread ? "999" : "123";
                    const prompt = confirmation ? '<button onclick="openThread()">Continue as Test Customer</button>' : "";
                    return route.fulfill({ contentType: "text/html", body: `
                        <input type="password">
                        ${prompt}
                        ${multiple ? '<button onclick="openThread()">Continue as Other Account</button>' : ""}
                        <button onclick="throw Error('Unexpected account switch')">Switch account</button>
                        <script>
                            function openThread() {
                                history.replaceState(null, "", "/messages/e2ee/t/${id}");
                                document.body.innerHTML = '<div contenteditable="true" role="textbox"></div>';
                            }
                            if (!${confirmation}) setTimeout(openThread, 300);
                        </script>` });
                });
                context.on("page", page => {
                    Object.defineProperty(page, "request", { value: {
                        get: async () => {
                            requests++;
                            return { ok: () => false, status: () => 403, dispose: () => {} };
                        },
                    } });
                });
                return context;
            },
        } as Browser;
        const result = await executeAttempt(fixture, item, 1, runtime);
        assert.equal(result.actions[0]?.status, "PASS");
        assert.match(result.actions[1]?.detail ?? "", /Zendesk returned HTTP 403/);
        assert.equal(requests, 1);
        confirmation = true;
        const confirmed = await executeAttempt(fixture, item, 1, runtime);
        assert.equal(confirmed.actions[0]?.status, "PASS");
        assert.equal(requests, 2);
        multiple = true;
        const ambiguous = await executeAttempt(fixture, item, 1, runtime);
        assert.match(ambiguous.actions[0]?.detail ?? "", /multiple accounts/);
        assert.equal(requests, 2);
        multiple = false;
        wrongThread = true;
        const mismatch = await executeAttempt(fixture, item, 1, runtime);
        assert.match(mismatch.actions[0]?.detail ?? "", /requested conversation/);
        assert.equal(requests, 2);
    } finally {
        await browser.close();
    }
});

test("linked ticket checks use the verified ID and stay blocked if the source cannot run", async () => {
    const producer = await plan();
    const action = producer.actions[1]!;
    assert.equal(action.type, "socialTicket");
    const check = structuredClone(producer);
    check.testCaseId = "FBM-05";
    check.sourceRow = 3;
    const navigation = check.actions[0]!;
    const lookup = check.actions[1]!;
    assert.equal(navigation.type, "navigate");
    assert.equal(lookup.type, "socialTicket");
    navigation.url = origin + "/api/v2/users/me.json";
    lookup.data.url = navigation.url;
    lookup.operation = "Find social ticket";
    lookup.data["social source case"] = producer.testCaseId;
    check.assertions = [{ type: "socialCheck", check: "Brand", expected: "Bank Islam", description: "Brand", mappingSource: "DETERMINISTIC" }];
    assert.deepEqual(orderCasesBySubmissionDependency([check, producer]), [producer, check]);
    const bound = bindSocialTicket(check, action, 101);
    assert.ok(bound);
    const boundAction = bound.actions[1]!;
    assert.equal(boundAction.type, "socialTicket");
    assert.equal(boundAction.data["ticket id"], "101");
    assert.equal(lookup.data["ticket id"], undefined);
    assert.equal(bindSocialTicket(check, { ...action, message: "Another message" }, 101), undefined);
    assert.equal(bindSocialTicket(check, { ...action, data: { ...action.data, platform: "Facebook Post" } }, 101), undefined);
    const results = await runBrowserCases([check, producer], { ...options, browserAccountStorageStates: {} });
    const blocked = results.find(row => row.testCaseId === check.testCaseId);
    assert.equal(blocked?.disposition, "PREFLIGHT_BLOCKED");
    assert.match(blocked.remarks, /FBM-01 did not pass/);
    const standalone = await runBrowserCases([check], options);
    assert.match(standalone[0]!.remarks, /Select the ticket creation case FBM-01/);
    lookup.operation = "Escalate ticket";
    assert.equal(bindSocialTicket(check, action, 101), undefined);
});

test("social preflight rejects an unrelated account and references that are missing from the message", async () => {
    const item = await plan();
    assert.match(preflight(item, { ...options, zendeskSubdomain: "other" })!, /same test account/);
    const action = item.actions[1]!;
    assert.equal(action.type, "socialTicket");
    action.message = "Different reference";
    assert.match(preflight(item, options)!, /same unique reference/);
});
