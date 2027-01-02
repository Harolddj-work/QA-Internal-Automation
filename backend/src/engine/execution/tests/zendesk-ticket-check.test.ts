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

test("a folder requires an explicit child view, while a unique nested view can be selected by name", async () => {
  const view = { title: "Customer Care::Social Media::New (Post)", id: 25, active: true };
  const get = async () => ({ views: [view], view });
  await assert.rejects(resolveViewId(get, "Customer Care"), /folder.*View ID.*New \(Post\).*#25/);
  assert.equal(await resolveViewId(get, "Customer Care", "25"), 25);
  assert.equal(await resolveViewId(get, "New (Post)"), 25);
  await assert.rejects(resolveViewId(get, "Other", "25"), /does not match/);
});

test("a standalone view check opens Views and verifies the ticket on the second page in Zendesk UI", async t => {
  const dir = await mkdtemp(join(tmpdir(), "qa-views-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const storageState = join(dir, "session.json");
  await writeFile(storageState, JSON.stringify({ cookies: [{ domain: "example.zendesk.com", name: "test", value: "fixture" }] }));
  const browser = await chromium.launch({ headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ offline: true });
  await page.route("**/*", route => {
    const reqUrl = new URL(route.request().url());
    if (reqUrl.pathname === "/agent/filters/5") {
      return route.fulfill({ contentType: "text/html", body: `
        <h1>Customer Care::New (Post)</h1>
        <table id="views_views-ticket-table">
          <tbody>
            <tr aria-describedby="generic-table-row-1"><td><a href="/agent/tickets/1">#1</a></td><td>Other ticket</td></tr>
          </tbody>
        </table>
        <button aria-label="Next page" onclick="
          document.querySelector('#views_views-ticket-table tbody').innerHTML =
            '<tr aria-describedby=\\'generic-table-row-17\\'><td><a href=\\'/agent/tickets/17\\'>#17</a></td><td>Matched ticket</td></tr>';
          this.disabled = true;
        ">Next</button>
      ` });
    }
    return route.fulfill({ contentType: "text/html", body: [
      '<button onclick="document.querySelector(\'[aria-expanded]\').hidden=false">Views</button>',
      '<button hidden aria-expanded="false" onclick="document.querySelector(\'a\').hidden=false">Customer Care</button>',
      '<a hidden href="/agent/filters/5">New (Post)</a>',
    ].join("") });
  });
  await page.goto(origin + "/agent/");
  Object.defineProperty(page, "request", { value: { get: async (url: string, request: { headers: Record<string, string> }) => {
    assert.equal(request.headers.Cookie, "test=fixture");
    assert.equal(request.headers.Authorization, undefined);
    const target = new URL(url);
    assert.equal(target.origin, origin);
    const body = target.pathname.endsWith("/views/5.json") ? { view: { id: 5, title: "Customer Care::New (Post)" } }
      : { tickets: [{ id: 17 }], meta: { has_more: false } };
    return { ok: () => true, json: () => body, dispose: () => {} };
  } } });
  const item = await plan(view.testData + "\nTicket ID: 17\nView ID: 5");
  const check = item.assertions[0]!;
  assert.ok(isTicketCheckAssertion(check));
  const result = await runTicketCheck(page, check, { ...options, storageState, assertionTimeout: 4000 }, item.actions);
  assert.equal(result.passed, true);
  assert.equal(page.url(), origin + "/agent/filters/5");
  assert.match(result.detail, /#17.*visible/i);
});

test("a Zendesk folder check opens the matching nested child view in Zendesk UI and requires the ticket to appear in the UI table", async t => {
  const dir = await mkdtemp(join(tmpdir(), "qa-views-folder-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const storageState = join(dir, "session.json");
  await writeFile(storageState, JSON.stringify({ cookies: [{ domain: "example.zendesk.com", name: "test", value: "fixture" }] }));
  const browser = await chromium.launch({ headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ offline: true });
  let renderTicketInUi = true;
  await page.route("**/*", route => {
    const reqUrl = new URL(route.request().url());
    if (reqUrl.pathname === "/agent/filters/18733939851023") {
      const row = renderTicketInUi
        ? '<tr aria-describedby="generic-table-row-472"><td><a href="/agent/tickets/472">#472</a></td><td>Facebook Post comment</td></tr>'
        : '<tr aria-describedby="generic-table-row-999"><td><a href="/agent/tickets/999">#999</a></td><td>Unrelated ticket</td></tr>';
      return route.fulfill({ contentType: "text/html", body: `
        <h1>New (Comment)</h1>
        <table id="views_views-ticket-table"><tbody>${row}</tbody></table>
      ` });
    }
    return route.fulfill({ contentType: "text/html", body: [
      '<button onclick="document.getElementById(\'f1\').hidden=false">Views</button>',
      '<button id="f1" hidden aria-expanded="false" onclick="this.setAttribute(\'aria-expanded\',\'true\');document.getElementById(\'f2\').hidden=false">Customer Care</button>',
      '<button id="f2" hidden aria-expanded="false" onclick="this.setAttribute(\'aria-expanded\',\'true\');document.getElementById(\'f3\').hidden=false">Contact Center</button>',
      '<button id="f3" hidden aria-expanded="false" onclick="this.setAttribute(\'aria-expanded\',\'true\');document.getElementById(\'v1\').hidden=false">Social Media</button>',
      '<a id="v1" hidden href="/agent/filters/18733939851023">New (Comment)</a>',
    ].join("") });
  });
  Object.defineProperty(page, "request", { value: { get: async (url: string) => {
    const target = new URL(url);
    const body = target.pathname.endsWith("/views/active.json") ? {
      views: [
        { id: 18733939851279, title: "Customer Care::Contact Center::Social Media::New (DM)", active: true },
        { id: 18733939851023, title: "Customer Care::Contact Center::Social Media::New (Comment)", active: true },
        { id: 18733953272335, title: "Customer Care::Contact Center::Social Media::Open (Comment)", active: true },
      ],
    } : target.pathname.endsWith("/tickets/472.json") ? {
      ticket: { id: 472, status: "new", via: { channel: "facebook" }, from_messaging_channel: false },
    } : target.pathname.endsWith("/views/18733939851023/tickets.json") ? {
      tickets: [{ id: 472 }], meta: { has_more: false },
    } : { tickets: [], meta: { has_more: false } };
    return { ok: () => true, json: () => body, dispose: () => {} };
  } } });
  const item = await plan(view.testData + "\nTicket ID: 472");
  const check = item.assertions[0]!;
  assert.ok(isTicketCheckAssertion(check));
  await page.goto(origin + "/agent/");
  const passed = await runTicketCheck(page, check, { ...options, storageState, assertionTimeout: 4000, timeout: 4000 }, item.actions);
  assert.equal(passed.passed, true);
  assert.equal(page.url(), origin + "/agent/filters/18733939851023");
  assert.match(passed.detail, /#472.*New \(Comment\).*18733939851023/);

  // Even if the JSON API lists #472, the check must fail if the Zendesk UI view table does not show #472.
  renderTicketInUi = false;
  await page.goto(origin + "/agent/");
  const missingInUi = await runTicketCheck(page, check, { ...options, storageState, assertionTimeout: 3000, timeout: 3000 }, item.actions);
  assert.equal(missingInUi.passed, false);
  assert.match(missingInUi.detail, /not visible/i);
});

test("ticket fields use the exact ticket and open the Zendesk ticket UI when an agent session is connected", async t => {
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

  const dir = await mkdtemp(join(tmpdir(), "qa-ticket-ui-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const storageState = join(dir, "session.json");
  await writeFile(storageState, JSON.stringify({ cookies: [{ domain: "example.zendesk.com", name: "test", value: "fixture" }] }));
  const browser = await chromium.launch({ headless: true });
  t.after(() => browser.close());
  const uiPage = await browser.newPage({ offline: true });
  await uiPage.route("**/*", route => route.fulfill({ contentType: "text/html", body: '<div data-test-id="ticket-pane-subject">Ticket #17</div>' }));
  await uiPage.goto(origin + "/api/v2/users/me.json");
  Object.defineProperty(uiPage, "request", { value: { get: async (url: string) => {
    const body = url.includes("/tickets/") ? { ticket: { id: 17, brand_id: 7 } } : { brand: { id: 7, name: "Bank Islam" } };
    return { ok: () => true, json: () => body, dispose: () => {} };
  } } });
  const uiResult = await runTicketCheck(uiPage, check, { ...options, storageState, timeout: 3000, assertionTimeout: 3000 }, item.actions);
  assert.equal(uiResult.passed, true);
  assert.equal(uiPage.url(), origin + "/agent/tickets/17");
});
