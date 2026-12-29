import assert from "node:assert/strict";
import test from "node:test";
import { chromium, type Browser, type Page } from "playwright";
import { convertPipelineData } from "../../conversion/processors/conversion.processor.ts";
import { browserAccountForAuthoringSource, resolveBrowserAuthoring } from "../../conversion/utils/browser-authoring.ts";
import { applySocialSetup, buildSocialUpdates, socialPlan } from "../../qa/social-setup.ts";
import type { QaCaseContent } from "../../qa/contracts.ts";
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
    const { instructions } = await convertPipelineData({
        cases: [{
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
        }]
    }, undefined, undefined, undefined, { deterministicOnly: true });
    const instruction = instructions[0]!;
    assert.equal(instruction.status, "READY");
    assert.equal(preflight(instruction, options), null);
    return substituteRuntimeTokensInCase(instruction, { runId: "QA-123ABC" });
}

test("a Zendesk-first Facebook check asks for the customer session when it reads the social profile", async () => {
    const instruction = await plan();
    const navigation = instruction.actions[0]!;
    const lookup = instruction.actions[1]!;
    assert.equal(navigation.type, "navigate");
    assert.equal(lookup.type, "socialTicket");
    navigation.url = origin + "/agent/";
    lookup.data.url = navigation.url;
    lookup.operation = "Find social ticket";
    instruction.assertions = [{ type: "socialCheck", check: "Requester", expected: "Test customer", description: "Verify the Zendesk requester", mappingSource: "DETERMINISTIC" }];
    const source = {
        channel: "Web",
        testSteps: "1. Navigate to the URL in Test Data\n2. Zendesk social: Find social ticket",
        testData: `URL: ${navigation.url}\nPlatform: Facebook Messenger\nMessage text: ${lookup.message}\nZendesk search: ${lookup.searchUrl}`,
        expectedOutput: "Zendesk social check: Requester = Test customer",
    };
    assert.equal(browserAccountForAuthoringSource(source), "facebook");
    assert.match(preflight(instruction, { ...options, browserAccountStorageStates: {} }) ?? "", /Sign in to Facebook/);
    assert.equal(preflight(instruction, options), null);
    assert.equal(browserAccountForAuthoringSource({ ...source, testData: source.testData + "\nRequester ID: 123" }), undefined);
});

test("a Messenger case correlates the exact message and checks the ticket before accepting a result", async () => {
    const item = await plan();
    const action = item.actions[1]!;
    assert.equal(action.type, "socialTicket");
    assert.ok(action.searchUrl.includes("FBM01QA-123ABC"));
    const checks = item.assertions.filter(c => c.type === "socialCheck");
    let sends = 0;
    let candidates = [13];
    let count = 1;
    let exactDuplicate = false;
    const page = {
        url: () => thread,
        locator: () => ({
            fill: (text: string) => assert.equal(text, "Hello, reference FBM01QA-123ABC."),
            press: () => { sends++; },
        }),
        getByText: () => ({ filter: () => ({ and: () => ({ waitFor: () => { } }) }) }),
        request: {
            get: async (url: string) => {
                const target = new URL(url);
                assert.equal(target.origin, origin);
                const id = Number(target.pathname.match(/tickets\/(\d+)/)?.[1]);
                const body = target.pathname.endsWith("me.json") ? { user: { role: "agent" } }
                    : target.pathname.endsWith("search.json") ? { count: sends ? count : 0, results: sends ? candidates.map(id => ({ id })) : [] }
                        : target.pathname.endsWith("comments.json") ? { comments: [{ author_id: 19, body: id === 13 || exactDuplicate ? action.message : "Other message" }] }
                            : { ticket: { id, requester_id: 19, via: { channel: "sunshine_conversations_facebook_messenger" } } };
                return { ok: () => true, status: () => 200, json: () => body, dispose: () => { } };
            },
        },
    } as unknown as Page;
    const result = await runSocialTicket(page, action, checks, options);
    assert.equal(result.id, 13);
    assert.ok(result.outcomes.every(o => o.passed));
    await assert.rejects(runSocialTicket(page, action, checks, options), /already exists/);
    assert.equal(sends, 1);
    const lookup = () => runSocialTicket(page, {
        ...action, operation: "Find social ticket", data: {
            ...action.data, url: origin + "/api/v2/users/me.json",
        }
    }, checks, options);
    count = 2;
    await assert.rejects(lookup(), /reported 2 results.*returned 1/);
    candidates = [14, 13];
    assert.equal((await lookup()).id, 13);
    exactDuplicate = true;
    await assert.rejects(lookup(), /duplicate matches.*#14, #13/);
    assert.equal(sends, 1);
});


test("Facebook post cases generate test messages without asking for text and keep separate ticket references", () => {
    const url = "https://www.facebook.com/123/posts/pfbid123";
    const source = {
        channel: "Facebook Post", testSteps: "1. Send a message on the post.",
        expectedOutput: "A new Zendesk ticket is created.", testData: "URL: " + url + "\nZendesk URL: test-account",
    };
    const generated = resolveBrowserAuthoring(source);
    assert.deepEqual(generated.questions, []);
    assert.match(generated.testData!, /message text: test FBPOST\{\{QA_RUN_ID\}\}/);
    const explicit = resolveBrowserAuthoring({ ...source, testData: source.testData + "\nMessage text: Hello there" });
    assert.match(explicit.testData!, /message text: Hello there Reference FBPOST/);
    const command = resolveBrowserAuthoring({
        ...source, testSteps: generated.testSteps, expectedOutput: generated.expectedOutput,
        testData: generated.testData!.replace(/^message text: .*$/m, ""),
    });
    assert.match(command.testData!, /Message text: test FBPOST\{\{QA_RUN_ID\}\}/);

    const content: QaCaseContent = {
        title: "Post", channel: source.channel, steps: source.testSteps, expected: source.expectedOutput,
        testData: "", precondition: "", draft: false, method: "exact", assertionMethods: {},
    };
    const cases = ["1", "2"].map(id => ({ id, case_key: "FB-" + id, content }));
    const input = { postUrl: url, messengerUrl: "", zendeskUrl: "test-account", messages: {}, overrides: {}, sources: {} };
    const updates = buildSocialUpdates(cases, input);
    const plans = cases.map(item => socialPlan(updates.get(item.id)!));
    assert.equal(new Set(plans.map(plan => plan?.data.get("zendesk search"))).size, 2);
    assert.ok(plans.every(plan => plan?.data.get("message text")?.startsWith("test ")));
});

test("Shared Facebook setup generates Messenger messages and post comments without QA input", async () => {
    const postUrl = "https://www.facebook.com/permalink.php?story_fbid=sample&id=123";
    const base: QaCaseContent = {
        title: "Create a ticket", channel: "Facebook Message", steps: "1. Go to the BIMB testing Facebook Page.\n2. Message via Facebook Messenger.",
        expected: "A new Zendesk ticket is created.", precondition: "", testData: "", draft: false, method: "exact", assertionMethods: {},
    };
    const cases = [
        { id: "1", case_key: "REG-S1-3-035", content: { ...base, channel: "Facebook Post", steps: "Customer leaves a comment on the Facebook page post." } },
        { id: "2", case_key: "REG-S1-3-047", content: base },
        { id: "3", case_key: "FBM-02", content: base },
    ];
    const setup = { postUrl, messengerUrl: thread, zendeskUrl: origin, messages: {}, overrides: {}, sources: {} };
    const updates = buildSocialUpdates(cases, setup);
    const pageUrl = "https://www.facebook.com/profile.php?id=123";
    assert.throws(() => buildSocialUpdates(cases, { ...setup, postUrl: pageUrl }), /permalink/);
    const legacy = { ...cases[0]!, content: { ...cases[0]!.content, testData: "URL: " + pageUrl } };
    assert.equal(socialPlan(legacy.content)?.questions[0]?.field, "URL");
    const updated = buildSocialUpdates([legacy], setup).get(legacy.id)!;
    assert.equal(socialPlan(updated)?.data.get("url"), postUrl);
    assert.deepEqual(socialPlan(updated)?.questions, []);
    const plans = cases.map(item => socialPlan(updates.get(item.id)!));
    assert.deepEqual(plans.map(plan => plan?.questions), [[], [], []]);
    assert.equal(new Set(plans.map(plan => plan?.data.get("zendesk search"))).size, 3);
    assert.deepEqual(plans.map(plan => plan?.data.get("message text")), [
        "test FBPOST{{QA_RUN_ID}}", "test FBMSG{{QA_RUN_ID}}", "test FBMSG3{{QA_RUN_ID}}",
    ]);
    const { instructions } = await convertPipelineData({
        cases: cases.map((item, index) => {
            const effective = applySocialSetup(updates.get(item.id)!);
            return {
                sourceSheet: "Facebook", sourceRow: index + 2, testCaseId: item.case_key, channel: item.content.channel,
                classification: "READY_FOR_PLANNING" as const, testSteps: item.content.steps, expectedOutput: item.content.expected,
                testData: effective.testData,
            };
        })
    }, undefined, undefined, undefined, { deterministicOnly: true });
    const action = substituteRuntimeTokensInCase(instructions[1]!, { runId: "QA-123ABC" }).actions[1]!;
    assert.equal(action.type, "socialTicket");
    assert.equal(action.message, "test FBMSGQA-123ABC");
    assert.ok(action.searchUrl.includes("FBMSGQA-123ABC"));
});

test("requester checks need no manual ID and preserve an existing explicit ID", () => {
    const content: QaCaseContent = {
        title: "New ticket", channel: "Facebook Post", steps: "Customer leaves a comment on the Facebook page post.",
        expected: "Ticket is automatically created with correct requester/Facebook profile, correct source/channel, and unique Ticket ID.",
        precondition: "", testData: "", draft: false, method: "exact", assertionMethods: {},
    };
    const cases = [
        { id: "1", case_key: "FB-01", content },
        { id: "2", case_key: "FB-02", content: { ...content, steps: "Agent reviews requester details.", expected: "Requester name should reflect correctly." } },
    ];
    const setup = {
        postUrl: "https://www.facebook.com/123/posts/pfbid123", messengerUrl: "", zendeskUrl: origin,
        messages: {}, overrides: {}, sources: { "2": "FB-01" },
    };
    const updates = buildSocialUpdates(cases, setup);
    const pinned = buildSocialUpdates([{ ...cases[0]!, content: { ...content, testData: "Requester ID: 19" } }, cases[1]!], setup);
    for (const item of cases) {
        const plan = socialPlan(updates.get(item.id)!);
        assert.deepEqual(plan?.questions, []);
        assert.equal(plan?.data.get("requester id"), undefined);
        assert.equal(socialPlan(pinned.get(item.id)!)?.data.get("requester id"), "19");
    }
});

test("a Facebook comment requires a permalink and refuses to post on a different destination", async t => {
    const url = "https://www.facebook.com/123/posts/pfbid123";
    const { instructions } = await convertPipelineData({
        cases: [{
            testCaseId: "FB-01", sourceSheet: "Facebook", sourceRow: 2, channel: "Facebook Post",
            classification: "READY_FOR_PLANNING", testSteps: "1. Customer leaves a comment on the Facebook page post.",
            expectedOutput: "A new Zendesk ticket is created.", testData: "URL: " + url + "\nZendesk URL: test-account",
        }]
    }, undefined, undefined, undefined, { deterministicOnly: true });
    const item = substituteRuntimeTokensInCase(instructions[0]!, { runId: "QA-123ABC" });
    const action = item.actions[1]!;
    assert.equal(action.type, "socialTicket");
    assert.equal(action.message, "test FBPOSTQA-123ABC");
    const postOptions = { ...options, origins: new Set([origin, new URL(url).origin]), timeout: 2000 };
    assert.equal(preflight(item, postOptions), null);
    const checks = item.assertions.filter(c => c.type === "socialCheck");
    const browser = await chromium.launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true });
    const profile = "https://www.facebook.com/profile.php?id=123";
    const opened: string[] = [];
    await page.route("**/*", route => {
        opened.push(route.request().url());
        return route.fulfill({
            contentType: "text/html", body: `
            <a href="/123/posts/other">Other post</a>
            <div role="textbox" aria-label="Write a comment" contenteditable="true"></div>` });
    });
    await page.goto(profile);
    const pageAction = { ...action, data: { ...action.data, url: profile } };
    await assert.rejects(runSocialTicket(page, pageAction, checks, postOptions), /direct Facebook post permalink/);
    assert.deepEqual(opened, [profile]);
    await page.goto("https://www.facebook.com/123/posts/other");
    await assert.rejects(runSocialTicket(page, action, checks, postOptions), /supplied permalink/);
    assert.equal(await page.getByRole("textbox").innerText(), "");
});

test("a Facebook permalink uses the open post composer and waits for the overlay without clicking the post's Close button", async () => {
    const browser = await chromium.launch({ headless: true });
    try {
        const context = await browser.newContext({ offline: true });
        const page = await context.newPage();
        const url = "https://www.facebook.com/permalink.php?story_fbid=sample&id=123";
        const item = await plan();
        const action = item.actions[1]!;
        assert.equal(action.type, "socialTicket");
        action.operation = "Post Facebook comment";
        action.data.url = url;
        action.data.platform = "Facebook Post";
        const postOptions = { ...options, origins: new Set([origin, new URL(url).origin]), timeout: 5000 };
        const overlay = `<div style="position:fixed;inset:0;background:#ffffffcc">
            <button onclick="this.parentElement.remove()">Close</button>
        </div>`;
        await page.route("**/*", route => route.fulfill({
            contentType: "text/html", body: `
            <aside><a href="/profile.php?id=999">Other account</a></aside>
            <div role="dialog">
                <h2>Test Page's Post</h2>
                <button onclick="this.parentElement.remove()">Close</button>
                <button onclick="this.parentElement.remove()">Comment</button>
                <div contenteditable="true" role="textbox" aria-label="Write a reply"></div>
                <div contenteditable="true" role="textbox" aria-placeholder="Write a comment?"
                    onkeydown="if(event.key==='Enter'){event.preventDefault();document.querySelector('output').textContent=this.innerText;this.textContent=''}"></div>
                <output></output>
            </div>
            ${overlay}`
        }));
        await page.goto(url);
        const checks = item.assertions.filter(c => c.type === "socialCheck");
        checks[1]!.expected = "Facebook Post";
        checks.push({ ...checks[1]!, check: "Requester", expected: "Test customer" });
        let profileName = "Sign in";
        let requesterName = "Test Customer";
        let profileVisits = 0;
        await page.context().route("**/me", route => {
            profileVisits++;
            return route.fulfill({
                contentType: "text/html", body: `
                <h1>Facebook</h1>
                <h1 hidden>${profileName}</h1>
                <div style="position:fixed;inset:0;background:#ffffffcc">
                    <button onclick="document.querySelectorAll('h1')[1].hidden=false;this.parentElement.remove()">Close</button>
                </div>` });
        });
        await assert.rejects(runSocialTicket(page, action, checks, { ...postOptions, timeout: 1000 }), /signed-in Facebook profile name/);
        assert.equal(await page.locator("output").textContent(), "");
        assert.equal(await page.getByRole("button", { name: "Close" }).count(), 1);
        await page.reload();
        Object.defineProperty(page, "request", {
            value: {
                get: async (path: string) => {
                    const published = await page.locator("output").textContent();
                    const body = path.endsWith("me.json") ? { user: { role: "agent" } }
                        : path.endsWith("/users/19.json") ? { user: { id: 19, role: "end-user", name: requesterName } }
                            : path.endsWith("/users/20.json") ? { user: { id: 20, role: "agent" } }
                                : path.includes("search.json") ? { count: 0, results: [] }
                                    : path.includes("tickets.json") ? { tickets: [{ id: 20, description: published }] }
                                        : path.endsWith("comments.json") ? { comments: [{ author_id: 19, body: published, via: { channel: "facebook" } }] }
                                            : { ticket: { id: 20, requester_id: 19, via: { channel: "facebook" } } };
                    return { ok: () => true, status: () => 200, json: () => body, dispose: () => { } };
                },
            }
        });
        action.data["requester id"] = "20";
        await assert.rejects(runSocialTicket(page, action, checks, postOptions), /active test customer/);
        assert.equal(await page.locator("output").textContent(), "");
        delete action.data["requester id"];
        profileName = "  TEST   Customer ";
        const progress: string[] = [];
        const result = await runSocialTicket(page, action, checks, postOptions, async message => { progress.push(message); });
        assert.ok(progress.some(message => message.includes("recent tickets")));
        assert.ok(progress.some(message => message.includes("ticket #20")));
        assert.ok(result.outcomes.every(o => o.passed));
        assert.equal(result.id, 20);
        assert.equal(await page.locator("output").textContent(), action.message);
        assert.equal(await page.getByRole("textbox", { name: "Write a reply" }).innerText(), "");
        assert.equal(page.context().pages().length, 1);
        requesterName = "Different Customer";
        await context.addCookies([{ name: "c_user", value: "123", url: "https://www.facebook.com/" }]);
        await page.locator("aside").evaluate(aside => {
            aside.insertAdjacentHTML("beforeend", '<a href="/profile.php?id=123">Test Customer</a>');
        });
        const visitsBeforeLookup = profileVisits;
        const lookup = await runSocialTicket(page, {
            ...action, operation: "Find social ticket", data: {
                ...action.data, "ticket id": "20", url: origin + "/api/v2/users/me.json",
            }
        }, checks, postOptions);
        assert.equal(lookup.outcomes.find(outcome => outcome.detail.includes("Requester"))?.passed, false);
        assert.equal(profileVisits, visitsBeforeLookup);
    } finally {
        await browser.close();
    }
});

test("Facebook post comments retry dismissing late, pre-hydration, and dialog-wrapped overlays without clicking header or post Close buttons", async t => {
    const browser = await chromium.launch({ headless: true });
    t.after(() => browser.close());
    const context = await browser.newContext({ offline: true });
    const page = await context.newPage();
    const url = "https://www.facebook.com/permalink.php?story_fbid=sample&id=123";
    const item = await plan();
    const action = item.actions[1]!;
    assert.equal(action.type, "socialTicket");
    action.operation = "Post Facebook comment";
    action.data.url = url;
    action.data.platform = "Facebook Post";
    const postOptions = { ...options, origins: new Set([origin, new URL(url).origin]), timeout: 8000 };
    const checks = item.assertions.filter(c => c.type === "socialCheck");
    checks[1]!.expected = "Facebook Post";
    await page.route("**/*", route => route.fulfill({
        contentType: "text/html", body: `
        <header role="banner">
            <button id="header-close" aria-label="Close" style="position:fixed;left:16px;top:8px;width:40px;height:40px"
                onclick="window.__wrongClose=(window.__wrongClose||0)+1"></button>
        </header>
        <div role="dialog" style="margin:60px auto;width:500px">
            <h2>BIMB Test 2's Post</h2>
            <button id="post-close" onclick="window.__wrongClose=(window.__wrongClose||0)+1;this.parentElement.remove()">Close</button>
            <div contenteditable="true" role="textbox" aria-placeholder="Write a comment..."
                onkeydown="if(event.key==='Enter'){event.preventDefault();document.querySelector('output').textContent=this.innerText;this.textContent=''}"></div>
            <output></output>
        </div>
        <script>
            // Focus the header's icon-only Close button to verify it is never clicked or allowed to shadow the overlay Close button.
            document.getElementById("header-close").focus();
            // Mount the first overlay shortly after load; its first click is ignored (simulating pre-hydration),
            // and dismissing it mounts a second non-post dialog overlay with a centered Close button.
            setTimeout(() => {
                const first = document.createElement("div");
                first.id = "overlay-1";
                first.style.cssText = "position:fixed;inset:0;background:rgba(255,255,255,0.85)";
                const btn1 = document.createElement("button");
                btn1.textContent = "Close";
                btn1.style.cssText = "position:fixed;left:0;top:0";
                let clicks = 0;
                btn1.onclick = () => {
                    clicks++;
                    if (clicks < 2) return;
                    first.remove();
                    const second = document.createElement("div");
                    second.id = "overlay-2";
                    second.setAttribute("role", "dialog");
                    second.style.cssText = "position:fixed;inset:0;background:rgba(255,255,255,0.85);display:flex;align-items:center;justify-content:center";
                    const btn2 = document.createElement("button");
                    btn2.textContent = "Close";
                    btn2.onclick = () => second.remove();
                    second.appendChild(btn2);
                    document.body.appendChild(second);
                };
                first.appendChild(btn1);
                document.body.appendChild(first);
            }, 250);
        </script>` }));
    await page.goto(url);
    Object.defineProperty(page, "request", {
        value: {
            get: async (path: string) => {
                const published = await page.locator("output").textContent();
                const body = path.endsWith("me.json") ? { user: { role: "agent" } }
                    : path.includes("search.json") ? { count: published ? 1 : 0, results: published ? [{ id: 21 }] : [] }
                        : path.endsWith("comments.json") ? { comments: [{ author_id: 19, body: published, via: { channel: "facebook" } }] }
                            : { ticket: { id: 21, requester_id: 19, via: { channel: "facebook" } } };
                return { ok: () => true, status: () => 200, json: () => body, dispose: () => { } };
            },
        }
    });
    const result = await runSocialTicket(page, action, checks, postOptions);
    assert.equal(result.id, 21);
    assert.ok(result.outcomes.every(o => o.passed));
    assert.equal(await page.locator("output").textContent(), action.message);
    assert.equal(await page.evaluate(() => (window as unknown as { __wrongClose?: number }).__wrongClose ?? 0), 0);
});

test("continuous 1s overlay monitor clears an overlay that pops up during comment entry and hides the post dialog", async t => {
    const browser = await chromium.launch({ headless: true });
    t.after(() => browser.close());
    const context = await browser.newContext({ offline: true });
    const page = await context.newPage();
    const url = "https://www.facebook.com/permalink.php?story_fbid=sample&id=123";
    const item = await plan();
    const action = item.actions[1]!;
    assert.equal(action.type, "socialTicket");
    action.operation = "Post Facebook comment";
    action.data.url = url;
    action.data.platform = "Facebook Post";
    const postOptions = { ...options, origins: new Set([origin, new URL(url).origin]), timeout: 8000 };
    const checks = item.assertions.filter(c => c.type === "socialCheck");
    checks[1]!.expected = "Facebook Post";
    await page.route("**/*", route => route.fulfill({
        contentType: "text/html", body: `
        <div id="post-dialog" role="dialog" style="margin:60px auto;width:500px">
            <h2>BIMB Test 2's Post</h2>
            <button onclick="window.__wrongClose=(window.__wrongClose||0)+1;this.parentElement.remove()">Close</button>
            <div contenteditable="true" role="textbox" aria-placeholder="Write a comment..."
                oninput="if(!window.__spawned){window.__spawned=true;
                    const post=document.getElementById('post-dialog');
                    post.setAttribute('aria-hidden','true');
                    const ov=document.createElement('div');
                    ov.style.cssText='position:fixed;inset:0;background:rgba(255,255,255,0.85)';
                    const btn=document.createElement('button');
                    btn.textContent='Close';
                    btn.style.cssText='position:fixed;left:0;top:0';
                    btn.onclick=()=>{post.removeAttribute('aria-hidden');ov.remove();};
                    ov.appendChild(btn);
                    document.body.appendChild(ov);
                    btn.focus();
                }"
                onkeydown="if(event.key==='Enter'){event.preventDefault();document.querySelector('output').textContent=this.innerText;this.textContent=''}"></div>
            <output></output>
        </div>` }));
    await page.goto(url);
    Object.defineProperty(page, "request", {
        value: {
            get: async (path: string) => {
                const published = await page.locator("output").textContent();
                const body = path.endsWith("me.json") ? { user: { role: "agent" } }
                    : path.includes("search.json") ? { count: published ? 1 : 0, results: published ? [{ id: 22 }] : [] }
                        : path.endsWith("comments.json") ? { comments: [{ author_id: 19, body: published, via: { channel: "facebook" } }] }
                            : { ticket: { id: 22, requester_id: 19, via: { channel: "facebook" } } };
                return { ok: () => true, status: () => 200, json: () => body, dispose: () => { } };
            },
        }
    });
    const result = await runSocialTicket(page, action, checks, postOptions);
    assert.equal(result.id, 22);
    assert.ok(result.outcomes.every(o => o.passed));
    assert.equal(await page.locator("output").textContent(), action.message);
    assert.equal(await page.evaluate(() => (window as unknown as { __wrongClose?: number }).__wrongClose ?? 0), 0);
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
                    return route.fulfill({
                        contentType: "text/html", body: `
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
                    Object.defineProperty(page, "request", {
                        value: {
                            get: async () => {
                                requests++;
                                return { ok: () => false, status: () => 403, dispose: () => { } };
                            },
                        }
                    });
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
    const bound = bindSocialTicket(check, action, 101, "Kalix Cenex");
    assert.ok(bound);
    const boundAction = bound.actions[1]!;
    assert.equal(boundAction.type, "socialTicket");
    assert.equal(boundAction.data["ticket id"], "101");
    assert.equal(boundAction.data["requester name"], "Kalix Cenex");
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
