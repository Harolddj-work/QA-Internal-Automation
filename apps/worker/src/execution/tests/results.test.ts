import test from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright";
import { ATTEMPT_NUMBERS, type AttemptNumber } from "../attempt-policy.js";
import { classify, sourceKey, indexBySource, summarize, type AttemptResult, type StepStatus } from "../results.js";
import { matches } from "../browser.js";
import { optionsFromEnv, preflight, type InstructionCase, type RunnerOptions } from "../runner.js";
import {
    orderCasesBySubmissionDependency,
    substituteRuntimeTokensInCase,
} from "../ticket-chaining.js";
import {
    evaluateZendeskApiPayload,
    findSubmittedZendeskTicket,
    resolveZendeskExternalAssertionUrl,
    ZendeskApiAuthError,
    type ZendeskExternalAssertion,
} from "../zendesk-api.js";
const id = { testCaseId: "T-1", sourceSheet: "QA", sourceRow: 4 };
function attempt(status: StepStatus, n: AttemptNumber): AttemptResult { return { ...id, attempt: n, status, startedAt: "", finishedAt: "", actions: [], assertions: [], runtime: {}, errors: [] }; }
for (const [statuses, expected] of [[['PASS'], 'PASS'], [['FAIL', 'FAIL', 'FAIL'], 'FAIL'], [['FAIL', 'FAIL'], 'CANNOT RUN'], [['FAIL', 'PASS'], 'FLAKY'], [['FAIL', 'FAIL', 'PASS'], 'FLAKY'], [['FAIL', 'ERROR'], 'CANNOT RUN'], [['ERROR'], 'CANNOT RUN'], [[], 'CANNOT RUN']] as [
    StepStatus[],
    string
][]) {
    test(`classify ${statuses.join(',')} as ${expected}`, () => assert.equal(classify(statuses.map((s, i) => attempt(s, ATTEMPT_NUMBERS[i]!))), expected));
}
test("source identity distinguishes duplicate case IDs across sheets", () => { assert.notEqual(sourceKey(id), sourceKey({ ...id, sourceSheet: "Other" })); assert.equal(indexBySource([id, { ...id, sourceSheet: "Other" }]).size, 2); assert.throws(() => indexBySource([id, { ...id, testCaseId: "T-2" }]), /Duplicate source row/); });
test("literal matching does not interpret regular expression metacharacters", () => { assert.equal(matches("abc", ".*", "contains"), false); assert.equal(matches("abc?x=1", "?x=1", "contains"), true); assert.equal(matches("abc/", "abc", "exact"), false); });
test("mixed attempt summary retains real observations", () => { const a = attempt("FAIL", 1); a.assertions = [{ index: 0, status: "FAIL", detail: "Element visible: false." }]; const r = summarize(id, [a, attempt("PASS", 2), attempt("PASS", 3)]); assert.equal(r.status, "FLAKY"); assert.match(r.actualResult, /Element visible: false/); assert.match(r.remarks, /Investigate timing/); });
test("correlates the submitted ticket by exact subject and reports its ID", async () => {
    const origin = "https://qa-fixture.zendesk.com";
    const subject = "Retail Routing QA-fixture-token";
    const expected = { id: 1234, subject };
    const options = { origins: new Set([origin]), timeout: 1000 };
    const page = (tickets: object[]) => ({ request: { get: async (url: string, request: { maxRedirects: number }) => {
        assert.equal(new URL(url).origin, origin);
        assert.equal(request.maxRedirects, 0);
        return { status: () => 200, ok: () => true, json: async () => ({ tickets }), dispose: async () => undefined };
    } } }) as unknown as Page;
    const matched = await findSubmittedZendeskTicket(page([{ id: 1235, subject: `${subject} unrelated` }, expected]), origin, subject, options);
    assert.equal(matched.id, expected.id);
    await assert.rejects(findSubmittedZendeskTicket(page([expected, { id: 1235, subject }]), origin, subject, options), /More than one Zendesk ticket/);
    const result = attempt("PASS", 1);
    result.runtime.submittedTicketId = matched.id;
    assert.match(summarize(id, [result]).actualResult, /Zendesk ticket #1234/);
});
const options: RunnerOptions = { origins: new Set(["https://example.test"]), timeout: 1000, assertionTimeout: 500, headless: true, allowRepeat: true, captureText: false };
const good: InstructionCase = { ...id, channel: "Web", actorRole: null, scenario: "Test", preCondition: "Fresh context", sourceTestSteps: "Navigate to https://example.test/", executionProfile: { mode: "browser", conversationTransport: null }, status: "READY", actions: [{ type: "navigate", url: "https://example.test/", description: "Navigate", sourceStep: "Navigate to https://example.test/", mappingSource: "DETERMINISTIC" }], assertions: [{ type: "url", expected: "https://example.test/", match: "exact", description: "URL", mappingSource: "DETERMINISTIC" }], verificationRequirements: [], unmappableSteps: [], clarificationQuestions: [], notes: [], defaultAssertionApplied: false, requiredAdapters: ["playwright"] };
test("preflight accepts grounded browser plan", () => assert.equal(preflight(good, options), null));
test("Instagram messaging requires its own saved session and approved origin", () => {
    const origin = "https://www.instagram.com";
    const url = `${origin}/demo.hub.page/`;
    const dmCase: InstructionCase = {
        ...good,
        actions: [
            { type: "navigate", url, description: "Open the profile", sourceStep: `1. Navigate to ${url}`, mappingSource: "DETERMINISTIC" },
            { type: "click", locator: { strategy: "text", value: "Message", exact: true }, description: "Open the composer", sourceStep: '2. Click "Message"', mappingSource: "DETERMINISTIC" },
        ],
        assertions: [{ type: "url", expected: url, match: "exact", description: "Profile URL", mappingSource: "DETERMINISTIC" }],
    };
    const instagramOptions = { ...options, origins: new Set([origin]), storageState: "zendesk-state.json" };
    assert.match(preflight(dmCase, instagramOptions) ?? "", /Sign in to Instagram in Connections/);
    assert.equal(preflight(dmCase, { ...instagramOptions, browserAccountStorageStates: { instagram: "instagram-state.json" } }), null);
    assert.match(preflight(dmCase, { ...options, browserAccountStorageStates: { instagram: "instagram-state.json" } }) ?? "", /unapproved navigation/);
    assert.equal(preflight({ ...dmCase, actions: dmCase.actions.slice(0, 1) }, instagramOptions), null);
});
for (const [provider, label, url] of [
    ["gmail", "Gmail", "https://mail.google.com/mail/u/0/#inbox"],
    ["tiktok", "TikTok", "https://www.tiktok.com/messages"],
    ["facebook", "Facebook", "https://www.facebook.com/messages/t/123"],
    ["facebook", "Facebook", "https://www.messenger.com/t/123"],
] as const) {
    test(`${url} uses only its own browser account session`, () => {
        const origin = new URL(url).origin;
        const plan: InstructionCase = {
            ...good,
            actions: [{ type: "navigate", url, description: "Open inbox", sourceStep: `1. Navigate to ${url}`, mappingSource: "DETERMINISTIC" }],
            assertions: [{ type: "url", expected: url, match: "exact", description: "Inbox URL", mappingSource: "DETERMINISTIC" }],
        };
        const unrelated = optionsFromEnv({ QA_ALLOWED_ORIGINS: origin, QA_ALLOW_REPEAT: "1", QA_INSTAGRAM_STORAGE_STATE: "instagram.json" });
        assert.equal(preflight(plan, unrelated), `Sign in to ${label} in Connections before running this case.`);
        const connected = optionsFromEnv({ QA_ALLOWED_ORIGINS: origin, QA_ALLOW_REPEAT: "1", [`QA_${provider.toUpperCase()}_STORAGE_STATE`]: `${provider}.json` });
        assert.equal(preflight(plan, connected), null);
    });
}

test("Facebook and TikTok selector-based interactions require a saved social account", () => {
    for (const [provider, label, url] of [
        ["facebook", "Facebook", "https://www.facebook.com/permalink.php?story_fbid=1&id=2"],
        ["tiktok", "TikTok", "https://www.tiktok.com/@test-account/video/123"],
    ] as const) {
        const plan: InstructionCase = {
            ...good,
            actions: [
                { ...good.actions[0]!, type: "navigate", url },
                { type: "click", locator: { strategy: "css", value: "#comment" }, description: "Open comments", sourceStep: "2. Click #comment", mappingSource: "DETERMINISTIC" },
            ],
        };
        const config = { ...options, origins: new Set([new URL(url).origin]), storageState: "zendesk-state.json" };
        assert.match(preflight(plan, config) ?? "", new RegExp(`Sign in to ${label} in Connections`));
        assert.equal(preflight(plan, { ...config, browserAccountStorageStates: { [provider]: "saved-state.json" } }), null);
    }
});
test("preflight allows zendesk_api adapter and external zendesk_api assertions for UAT-INT02-005 style cases", () => {
    const zendeskApiPlan: InstructionCase = {
        ...good,
        requiredAdapters: ["playwright", "zendesk_api"],
        actions: [
            {
                type: "navigate",
                url: "https://con-blinkcx1.zendesk.com/api/v2/slas/policies/18625341456655.json",
                description: "Navigate to SLA policy API",
                sourceStep: "1. Navigate to https://con-blinkcx1.zendesk.com/api/v2/slas/policies/18625341456655.json",
                mappingSource: "DETERMINISTIC",
            },
            {
                type: "navigate",
                url: "https://con-blinkcx1.zendesk.com/api/v2/tickets.json?sort_by=id&sort_order=desc&per_page=1&include=slas",
                description: "Navigate to latest ticket SLA API",
                sourceStep: "3. Navigate to https://con-blinkcx1.zendesk.com/api/v2/tickets.json?sort_by=id&sort_order=desc&per_page=1&include=slas",
                mappingSource: "DETERMINISTIC",
            },
        ],
        assertions: [
            {
                type: "external",
                target: "zendesk_api",
                resource: "sla_policy",
                operation: "equals",
                field: "title",
                expected: "Haraya_SLA_Fraud_24x7",
                description: "Verify SLA policy title",
                sourceStep: "2. Verify policy title is \"Haraya_SLA_Fraud_24x7\" and filter matches group_id \"18624973870735\"",
                mappingSource: "AI",
            },
            {
                type: "external",
                target: "zendesk_api",
                resource: "https://con-blinkcx1.zendesk.com/api/v2/slas/policies/18625341456655.json",
                operation: "contains",
                field: "filter",
                expected: "18624973870735",
                description: "Verify SLA policy filter matches group_id",
                sourceStep: "2. Verify policy title is \"Haraya_SLA_Fraud_24x7\" and filter matches group_id \"18624973870735\"",
                mappingSource: "AI",
            },
            {
                type: "url",
                expected: "https://con-blinkcx1.zendesk.com/api/v2/tickets.json?sort_by=id&sort_order=desc&per_page=1&include=slas",
                match: "exact",
                description: "URL matches ticket SLA endpoint",
                mappingSource: "DETERMINISTIC",
            },
        ],
    };
    const zdOrigins = new Set(["https://con-blinkcx1.zendesk.com"]);
    assert.equal(preflight(zendeskApiPlan, { ...options, origins: zdOrigins }), null);

    // Symbolic resource "sla_policy" resolves to Action 1's SLA policy URL, not Action 2's tickets URL.
    const firstExternal = zendeskApiPlan.assertions[0] as ZendeskExternalAssertion;
    assert.equal(
        resolveZendeskExternalAssertionUrl(firstExternal, zendeskApiPlan.actions, zdOrigins),
        "https://con-blinkcx1.zendesk.com/api/v2/slas/policies/18625341456655.json",
    );

    // Unapproved external target origin is rejected.
    assert.match(
        preflight(
            {
                ...zendeskApiPlan,
                assertions: [
                    {
                        ...firstExternal,
                        resource: "https://other.zendesk.com/api/v2/slas/policies/18625341456655.json",
                    },
                ],
            },
            { ...options, origins: zdOrigins },
        )!,
        /unapproved Zendesk API assertion target/i,
    );
});
test("evaluateZendeskApiPayload verifies SLA policy title, nested condition group_id, and auth failures", () => {
    const payload = JSON.stringify({
        sla_policy: {
            id: 18625341456655,
            title: "Haraya_SLA_Fraud_24x7",
            filter: {
                all: [{ field: "group_id", operator: "is", value: "18624973870735" }],
                any: [],
            },
        },
    });
    const base: Omit<ZendeskExternalAssertion, "field" | "expected" | "operation"> = {
        type: "external",
        target: "zendesk_api",
        resource: "sla_policy",
        description: "SLA check",
        mappingSource: "AI",
    };

    assert.equal(
        evaluateZendeskApiPayload({ ...base, operation: "equals", field: "title", expected: "Haraya_SLA_Fraud_24x7" }, 200, payload).passed,
        true,
    );
    assert.equal(
        evaluateZendeskApiPayload({ ...base, operation: "equals", field: "title", expected: "Wrong_Policy" }, 200, payload).passed,
        false,
    );
    assert.equal(
        evaluateZendeskApiPayload({ ...base, operation: "contains", field: "filter", expected: "18624973870735" }, 200, payload).passed,
        true,
    );
    assert.equal(
        evaluateZendeskApiPayload({ ...base, operation: "equals", field: "group_id", expected: "18624973870735" }, 200, payload).passed,
        true,
    );
    assert.throws(
        () => evaluateZendeskApiPayload({ ...base, operation: "equals", field: "title", expected: "Haraya_SLA_Fraud_24x7" }, 401, '{"error":"Couldn\'t authenticate you"}'),
        ZendeskApiAuthError,
    );
    assert.throws(
        () => evaluateZendeskApiPayload({ ...base, operation: "equals", field: "title", expected: "Haraya_SLA_Fraud_24x7" }, 200, "<!DOCTYPE html><html><body>Sign in</body></html>"),
        ZendeskApiAuthError,
    );
});
test("preflight rejects unavailable adapter, missing assertion, and unapproved URL", () => { assert.match(preflight({ ...good, requiredAdapters: ["playwright", "conversation"] }, options)!, /unavailable/); assert.match(preflight({ ...good, assertions: [] }, options)!, /Missing/); assert.match(preflight(good, { ...options, origins: new Set(["https://different.test"]) })!, /unapproved/); });
test("preflight refuses repeated side effects without explicit opt-in", () => assert.match(preflight(good, { ...options, allowRepeat: false })!, /QA_ALLOW_REPEAT/));
test("orders linked Submission case before dependent Agent case and substitutes QA_RUN_ID/QA_TICKET_ID/QA_TICKET_SUBJECT", () => {
    const zdOrigins = new Set(["https://con-blinkcx1.zendesk.com"]);
    const agentCase: InstructionCase = {
        ...good,
        testCaseId: "UAT-INT02-002-AGENT",
        sourceRow: 4,
        requiredAdapters: ["playwright", "zendesk_api"],
        actions: [{
            type: "navigate",
            url: "https://con-blinkcx1.zendesk.com/agent/tickets/{{QA_TICKET_ID}}",
            description: "Open submitted ticket",
            sourceStep: "1. Navigate to https://con-blinkcx1.zendesk.com/agent/tickets/{{QA_TICKET_ID}}",
            mappingSource: "DETERMINISTIC",
        }],
        assertions: [
            {
                type: "external",
                target: "zendesk_api",
                resource: "submitted_ticket",
                correlation: "UAT-INT02-002-SUBMIT",
                operation: "equals",
                field: "brand_id",
                expected: "18624861136399",
                description: "Brand ID matches",
                mappingSource: "DETERMINISTIC",
            },
            {
                type: "url",
                expected: "https://con-blinkcx1.zendesk.com/agent/tickets/{{QA_TICKET_ID}}",
                match: "exact",
                description: "Ticket URL matches",
                mappingSource: "DETERMINISTIC",
            },
            {
                type: "visible",
                locator: { strategy: "text", value: "{{QA_TICKET_SUBJECT}}", exact: true },
                description: "Subject is visible",
                mappingSource: "DETERMINISTIC",
            },
        ],
    };
    const submitCase: InstructionCase = {
        ...good,
        testCaseId: "UAT-INT02-002-SUBMIT",
        sourceRow: 3,
    };

    assert.equal(preflight(agentCase, { ...options, origins: zdOrigins, storageState: "/tmp/zendesk-agent-session.json" }), null);

    // Even when AGENT comes first alphabetically, SUBMIT is ordered before AGENT
    const ordered = orderCasesBySubmissionDependency([agentCase, submitCase]);
    assert.deepEqual(ordered.map((c) => c.testCaseId), ["UAT-INT02-002-SUBMIT", "UAT-INT02-002-AGENT"]);

    const substituted = substituteRuntimeTokensInCase(agentCase, {
        runId: "QA-1A2B3C",
        ticketId: "1072655",
        ticketSubject: "INT02 Retail Default Routing Check QA-1A2B3C",
    });
    assert.equal(
        substituted.actions[0]?.type === "navigate" ? substituted.actions[0].url : "",
        "https://con-blinkcx1.zendesk.com/agent/tickets/1072655",
    );
    assert.equal(
        substituted.assertions[1]?.type === "url" ? substituted.assertions[1].expected : "",
        "https://con-blinkcx1.zendesk.com/agent/tickets/1072655",
    );
    assert.equal(
        substituted.assertions[2]?.type === "visible" ? substituted.assertions[2].locator.value : "",
        "INT02 Retail Default Routing Check QA-1A2B3C",
    );
});
