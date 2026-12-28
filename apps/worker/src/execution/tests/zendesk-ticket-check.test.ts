import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";
import { convertPipelineData } from "../../conversion/processors/conversion.processor.ts";
import { resolveBrowserAuthoring, writeBrowserAuthoringAnswer } from "../../conversion/utils/browser-authoring.ts";
import { optionsFromEnv, preflight, runBrowserCases } from "../runner.ts";
import { orderCasesBySubmissionDependency } from "../ticket-chaining.ts";
import { isTicketCheckAssertion, resolveViewId, runTicketCheck, ticketInView } from "../zendesk-ticket-check.ts";

const origin = "https://example.zendesk.com";
const options = optionsFromEnv({ QA_ALLOWED_ORIGINS: origin, QA_ALLOW_REPEAT: "1", QA_ZENDESK_OAUTH_TOKEN: "fixture" });
const view = {
  testSteps: "1. Login as agent\n2. Agent opens Customer Care view",
  expectedOutput: "Ticket should be in this Customer Care view",
  testData: "URL: https://www.facebook.com/\nZendesk URL: example",
};

async function plan(testData: string, steps = view.testSteps, expected = view.expectedOutput) {
  const { instructions } = await convertPipelineData({ cases: [{
    testCaseId: "CHECK", sourceSheet: "Cases", sourceRow: 2, classification: "READY_FOR_PLANNING",
    channel: "Email", testSteps: steps, expectedOutput: expected, testData,
  }] }, undefined, undefined, undefined, { deterministicOnly: true });
  const item = instructions[0]!;
  assert.equal(item.status, "READY", JSON.stringify(item.clarificationQuestions));
  return item;
}

test("a view case asks for a ticket or its source and uses the Zendesk account instead of the customer URL", async () => {
  assert.deepEqual(resolveBrowserAuthoring(view).questions.map(q => q.field), ["Ticket reference"]);
  const data = writeBrowserAuthoringAnswer(view.testData, "Ticket reference", "case:CREATE");
  const item = await plan(data);
  assert.equal(item.sourceTestSteps, view.testSteps);
  const nav = item.actions[0]!;
  assert.equal(nav.type, "navigate");
  assert.equal(nav.url, origin + "/agent/");
  assert.match(preflight(item, options)!, /Zendesk agent account/);
  const withSession = { ...options, storageState: "fixture.json" };
  assert.equal(preflight(item, withSession), null);
  const creator = { ...item, testCaseId: "CREATE" };
  assert.deepEqual(orderCasesBySubmissionDependency([item, creator]), [creator, item]);
  const [blocked] = await runBrowserCases([item], withSession);
  assert.match(blocked!.remarks, /Select the ticket creation case CREATE/);
  assert.equal(resolveBrowserAuthoring({ ...view, testSteps: view.testSteps + "\n3. Delete the ticket" }).expectedOutput, view.expectedOutput);
  assert.equal(resolveBrowserAuthoring({ ...view, expectedOutput: "Ticket should be in this Other view" }).expectedOutput, "Ticket should be in this Other view");
});

test("views and their tickets are paged, and duplicate titles require an explicit view ID", async () => {
  const get = async (path: string) => path.includes("active")
    ? { views: [{ title: "Customer Care", id: 5 }], next_page: "/api/v2/next" }
    : { views: [{ title: "Customer Care", id: 6 }] };
  await assert.rejects(resolveViewId(get, "Customer Care"), /View ID/);
  assert.equal(await resolveViewId(async () => ({ view: { title: "Customer Care", id: 5 } }), "Customer Care", "5"), 5);
  await assert.rejects(ticketInView(async () => ({ tickets: [], meta: { has_more: true } }), 5, 17), /next page/);
  assert.equal(await ticketInView(async () => ({ tickets: [{ id: 18 }] }), 5, 17), false);
});

test("a standalone view check opens Views and verifies the ticket on the second page", async t => {
  const dir = await mkdtemp(join(tmpdir(), "qa-views-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const storageState = join(dir, "session.json");
  await writeFile(storageState, JSON.stringify({ cookies: [{ domain: "example.zendesk.com", name: "test", value: "fixture" }] }));
  const browser = await chromium.launch({ headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ offline: true });
  await page.route("**/*", route => route.fulfill({ contentType: "text/html", body: [
    '<button onclick="document.querySelector(\'a\').hidden=false">Views</button>',
    '<a hidden href="/agent/filters/5">Customer Care</a>',
  ].join("") }));
  await page.goto(origin + "/agent/");
  Object.defineProperty(page, "request", { value: { get: async (url: string, request: { headers: Record<string, string> }) => {
    assert.equal(request.headers.Cookie, "test=fixture");
    assert.equal(request.headers.Authorization, undefined);
    const target = new URL(url);
    assert.equal(target.origin, origin);
    const body = target.pathname.endsWith("active.json") ? { views: [{ id: 5, title: "Customer Care" }] }
      : target.searchParams.has("page[after]") ? { tickets: [{ id: 17 }], meta: { has_more: false } }
      : { tickets: [{ id: 1 }], meta: { has_more: true }, links: { next: origin + "/api/v2/views/5/tickets.json?page[after]=one" } };
    return { ok: () => true, json: () => body, dispose: () => {} };
  } } });
  const item = await plan(view.testData + "\nTicket ID: 17");
  const check = item.assertions[0]!;
  assert.ok(isTicketCheckAssertion(check));
  const result = await runTicketCheck(page, check, { ...options, storageState, assertionTimeout: 3000 }, item.actions);
  assert.equal(result.passed, true);
  assert.equal(page.url(), origin + "/agent/filters/5");
  assert.match(result.detail, /#17/);
});

test("ticket fields use the exact ticket and the referenced Zendesk record", async () => {
  const item = await plan("Zendesk URL: example\nTicket ID: 17", "1. Agent opens ticket\n2. Agent checks left panel fields", "Brand should be Bank Islam");
  const check = item.assertions[0]!;
  assert.ok(isTicketCheckAssertion(check));
  const calls: string[] = [];
  const page = { url: () => origin + "/api/v2/users/me.json", request: { get: async (url: string) => {
    calls.push(new URL(url).pathname);
    const body = url.includes("/tickets/") ? { ticket: { id: 17, brand_id: 7 } } : { brand: { id: 7, name: "Bank Islam" } };
    return { ok: () => true, json: () => body, dispose: () => {} };
  } } } as unknown as import("playwright").Page;
  assert.equal((await runTicketCheck(page, check, options, item.actions)).passed, true);
  assert.deepEqual(calls, ["/api/v2/tickets/17.json", "/api/v2/brands/7.json"]);
  await assert.rejects(runTicketCheck(page, check, options, [{ ...item.actions[0]!, type: "navigate", url: "https://other.zendesk.com/" }]), /selected Zendesk account/);
  assert.equal((await runTicketCheck(page, { ...check, expected: "Other" }, options, item.actions)).passed, false);
});
