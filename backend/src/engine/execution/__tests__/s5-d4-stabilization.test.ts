import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";
import { chromium } from "playwright";
import { mapStrictBrowserCase } from "../../conversion/utils/strict-browser.registry.ts";
import { resolveProcedureAction, restoreProcedureName, runAction } from "../browser.ts";
import { substituteRuntimeTokensInCase } from "../ticket-chaining.ts";
import { errorKind } from "../runner.ts";
import { createAsyncAdapterRegistry, runAsyncVerification } from "../async-verification-runner.ts";
import { createZendeskAsyncAdapters } from "../zendesk-async-adapter.ts";
import { parseAsyncVerificationConfig } from "../../qa/async-verification.ts";
import { ActionSchema, type PlannedAction } from "../../conversion/types/conversion.types.ts";

test("Stage C & E: Strict Browser Registry parses resource-scoped row clicks and Ensure visible actions", () => {
  const mapped = mapStrictBrowserCase({
    testData: "URL: https://example.zendesk.com/qa/conversations",
    testSteps: [
      "1. Navigate to the URL in Test Data",
      '2. Click button[data-garden-id="buttons.icon_button"] in row [data-testid^="filter-"] matching "REG Private Filter" in [data-testid="private-filters"]',
      '3. Ensure [data-test-id="omni-header-ticket-pinned-summary-text-content"] is visible using [data-test-id="omni-header-ticket-pinned-summary-generate-button"]',
    ].join("\n"),
    expectedOutput: '[data-testid="private-filters"] is visible',
  });

  assert.equal(mapped.clarificationQuestions.length, 0);
  const rowClick = mapped.actions[1] as { locator?: { scope?: string; rowSelector?: string; rowText?: string } };
  assert.equal(rowClick.locator?.scope, '[data-testid="private-filters"]');
  assert.equal(rowClick.locator?.rowSelector, '[data-testid^="filter-"]');
  assert.equal(rowClick.locator?.rowText, "REG Private Filter");

  const ensureAct = mapped.actions[2] as { type?: string; locator?: { value?: string }; trigger?: { value?: string } };
  assert.equal(ensureAct.type, "ensureVisible");
  assert.equal(ensureAct.locator?.value, '[data-test-id="omni-header-ticket-pinned-summary-text-content"]');
  assert.equal(ensureAct.trigger?.value, '[data-test-id="omni-header-ticket-pinned-summary-generate-button"]');
});

test("Stage C & E Playwright: resource-scoped row click targets exact filter and Ensure handles both generated and ungenerated summaries", async () => {
  const server = http.createServer((req, res) => {
    res.setHeader("content-type", "text/html; charset=utf-8");
    if (req.url === "/summary-existing") {
      res.end(`<div data-test-id="omni-header-ticket-pinned-summary"><div data-test-id="omni-header-ticket-pinned-summary-text-content">Already generated summary</div></div>`);
      return;
    }
    if (req.url === "/summary-generate") {
      res.end(`
        <div data-test-id="omni-header-ticket-pinned-summary">
          <button data-test-id="omni-header-ticket-pinned-summary-generate-button" onclick="this.remove(); const d=document.createElement('div'); d.setAttribute('data-test-id','omni-header-ticket-pinned-summary-text-content'); d.textContent='Fresh summary'; document.querySelector('[data-test-id=omni-header-ticket-pinned-summary]').appendChild(d);">View ticket summary</button>
        </div>
      `);
      return;
    }
    res.end(`
      <div data-testid="private-filters">
        <div data-testid="filter-1"><span>Assigned to me</span><button data-garden-id="buttons.icon_button" onclick="document.body.dataset.clicked='1'">...</button></div>
        <div data-testid="filter-old"><span>REG Private Filter QA-000000</span><button data-garden-id="buttons.icon_button">...</button></div>
        <div data-testid="filter-2"><span>REG Private Filter QA-ABC123</span><button data-garden-id="buttons.icon_button" onclick="document.body.dataset.clicked='2'">...</button></div>
        <div data-testid="filter-3"><span>Other Filter</span><button data-garden-id="buttons.icon_button" onclick="document.body.dataset.clicked='3'">...</button></div>
      </div>
    `);
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const addr = server.address();
  assert(addr && typeof addr !== "string");
  const origin = `http://127.0.0.1:${addr.port}`;
  const origins = new Set([origin]);

  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  try {
    // 1. Resource-scoped row click picks ONLY filter-2 even among 3 matching icon buttons
    await page.goto(origin, { waitUntil: "domcontentloaded" });
    const plan = substituteRuntimeTokensInCase({
      testCaseId: "REG-S5-006", sourceRow: 2, sourceSheet: "QA", channel: "Web", actorRole: "Admin",
      scenario: "Edit private filter", preCondition: null, sourceTestSteps: "Click filter menu",
      executionProfile: { mode: "browser", conversationTransport: null }, status: "READY",
      verificationRequirements: [], unmappableSteps: [], clarificationQuestions: [], notes: [],
      requiredAdapters: ["playwright"], defaultAssertionApplied: false,
      assertions: [],
      actions: [{
        type: "click",
        description: "click exact filter menu",
        locator: {
          strategy: "css",
          value: 'button[data-garden-id="buttons.icon_button"]',
          scope: '[data-testid="private-filters"]',
          rowSelector: '[data-testid^="filter-"]',
          rowText: "REG Private Filter {{QA_RUN_ID}}",
        },
      }],
    }, { runId: "QA-ABC123" });
    await runAction(
      page,
      plan.actions[0]!,
      origins,
      5000,
    );
    assert.equal(await page.evaluate(() => document.body.dataset.clicked), "2");

    // 2. Ensure visible succeeds immediately when summary is already generated (Ticket #402 scenario)
    await page.goto(`${origin}/summary-existing`, { waitUntil: "domcontentloaded" });
    const ensureAction: PlannedAction = {
      type: "ensureVisible",
      description: "ensure summary text visible",
      locator: { strategy: "css", value: '[data-test-id="omni-header-ticket-pinned-summary-text-content"]' },
      trigger: { strategy: "css", value: '[data-test-id="omni-header-ticket-pinned-summary-generate-button"]' },
    };
    await runAction(page, ensureAction, origins, 5000);
    assert.equal(await page.locator('[data-test-id="omni-header-ticket-pinned-summary-text-content"]').textContent(), "Already generated summary");

    // 3. Ensure visible clicks generate button when summary is not yet generated (Ticket #453 scenario)
    await page.goto(`${origin}/summary-generate`, { waitUntil: "domcontentloaded" });
    await runAction(page, ensureAction, origins, 5000);
    assert.equal(await page.locator('[data-test-id="omni-header-ticket-pinned-summary-text-content"]').textContent(), "Fresh summary");
  } finally {
    await browser.close();
    server.close();
  }
});

test("Stage D: Zendesk async adapter refuses ambiguous multi-ticket search matches", async () => {
  const fetchImpl: typeof fetch = async (input) => {
    const url = String(input);
    if (url.endsWith("/api/v2/ticket_fields.json")) {
      return new Response(JSON.stringify({ ticket_fields: [{ id: 10, type: "tagger", title: "Topic", active: true, custom_field_options: [] }] }), { status: 200 });
    }
    return new Response(
      JSON.stringify({
        results: [
          { id: 101, subject: "Enquiry [QA-DUP-1]", custom_fields: [{ id: 10, value: "topic__a" }] },
          { id: 102, subject: "Enquiry [QA-DUP-1]", custom_fields: [{ id: 10, value: "topic__b" }] },
        ],
      }),
      { status: 200 },
    );
  };
  const registry = createAsyncAdapterRegistry(
    createZendeskAsyncAdapters({ subdomain: "demo", projectId: "p1", environmentId: null, oauthToken: "tok", fetchImpl }),
  );
  const res = await runAsyncVerification({
    config: parseAsyncVerificationConfig({
      source: "zendesk_classification",
      target: "email_triage",
      expectedField: "topic",
      expectedState: "Credit Card",
      pollIntervalMs: 100,
      maxWaitMs: 1000,
      maxAttempts: 2,
    }),
    registry,
    projectId: "p1",
    environmentId: null,
    runId: "r1",
    correlationId: "QA-DUP-1",
  });
  assert.equal(res.passed, false);
  assert.match(res.evidence.detail, /ambiguous|malformed|Multiple/i);
});

test("REG-S5-009 fills When to use and leaves the editor below untouched", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.route("https://example.test/**", route => route.fulfill({ contentType: "text/html", body: `
      <label>Name<input value="QA Auto Assist Test Procedure"></label>
      <textarea aria-label="Other">Keep this</textarea>
      <div>When to use</div>
      <textarea placeholder="For example: Customer wants to cancel an online order before it has shipped."
        onblur="this.dataset.saved=this.value"></textarea>
      <div data-test-id="ckeditor-editor-root" contenteditable="true" onfocus="this.textContent='focused'"></div>
    ` }));
    await page.goto("https://example.test/editor/new");
    const body = "Step 1: Verify customer identity before assisting with card replacement.";
    const selector = '[data-test-id="ckeditor-editor-root"]';
    const plan = mapStrictBrowserCase({
      testData: "Procedure Body: " + body,
      testSteps: [
        `1. Wait for ${selector} to be visible`,
        `2. Click ${selector}`,
        `3. Fill ${selector} with Procedure Body from Test Data`,
      ].join("\n"),
      expectedOutput: '[data-test-id="save-state-indicator"] is visible',
    });
    assert.equal(plan.actions.length, 3);
    for (const mapped of plan.actions) {
      const action = ActionSchema.parse(mapped);
      assert.equal(resolveProcedureAction("OTHER", action), action);
      await runAction(page, resolveProcedureAction("REG-S5-009", action), new Set(), 3000);
    }
    const field = page.getByPlaceholder(/cancel an online order/);
    assert.equal(await field.inputValue(), body);
    assert.equal(await field.getAttribute("data-saved"), body);
    assert.equal(await page.getByLabel("Other").inputValue(), "Keep this");
    await field.evaluate(el => {
      el.removeAttribute("placeholder");
      el.setAttribute("aria-label", "When to use");
      (el as HTMLTextAreaElement).value = "";
    });
    await runAction(page, resolveProcedureAction("REG-S5-009", ActionSchema.parse(plan.actions[2])), new Set(), 3000);
    assert.equal(await page.getByLabel("When to use").inputValue(), body);
    await page.setContent(`
      <textarea aria-label="Other">Keep this</textarea>
      <section><div><span>When to use</span></div>
        <div><textarea></textarea><span>For example: Customer wants to cancel an online order</span></div>
      </section>
      <div data-test-id="ckeditor-editor-root" contenteditable="true"></div>
    `);
    for (const mapped of plan.actions) {
      await runAction(page, resolveProcedureAction("REG-S5-009", ActionSchema.parse(mapped)), new Set(), 3000);
    }
    assert.equal(await page.locator("section textarea").inputValue(), body);
    assert.equal(await page.getByLabel("Other").inputValue(), "Keep this");
    assert.equal(await page.locator(selector).innerText(), "");
    await page.setContent(`
      <section><span>When to use</span><div contenteditable="true"><p data-placeholder="For example: Customer wants to cancel an online order"><br></p></div></section>
      <div data-test-id="ckeditor-editor-root" contenteditable="true"></div>
    `);
    for (const mapped of plan.actions) {
      await runAction(page, resolveProcedureAction("REG-S5-009", ActionSchema.parse(mapped)), new Set(), 3000);
    }
    assert.equal(await page.locator("section div").innerText(), body);
    assert.equal(await page.locator(selector).innerText(), "");
    const wait = resolveProcedureAction("REG-S5-009", ActionSchema.parse(plan.actions[0]));
    await page.setContent(`
      <div data-test-id="ckeditor-editor-root" contenteditable="true">
        <div contenteditable="false">When to use</div>
        <div class="src-plugins-WhenToUsePlugin-styles---whenToUseField---k0E8A"><p class="ck-placeholder" data-placeholder="For example: Customer wants to cancel an online order before it has shipped."><br data-cke-filler="true"></p></div>
        <p id="body">Existing procedure body</p>
      </div>
      <button>Save</button>
    `);
    for (const mapped of plan.actions) {
      await runAction(page, resolveProcedureAction("REG-S5-009", ActionSchema.parse(mapped)), new Set(), 3000);
    }
    assert.equal(await page.locator('[class*="whenToUseField"] p').innerText(), body);
    assert.equal(await page.locator("#body").innerText(), "Existing procedure body");
    await page.setContent(`
      <div data-test-id="ckeditor-editor-root" contenteditable="true">
        <div class="src-plugins-WhenToUsePlugin-styles---whenToUseField---k0E8A"><p><br data-cke-filler="true"></p></div>
        <p id="body"><br data-cke-filler="true"></p>
      </div>
      <span data-test-id="save-state-indicator">Unsaved changes</span>
      <div data-test-id="status-indicator-text">New procedure</div>
      <button data-test-id="createButton">Save</button>
      <script>
        document.querySelector('[contenteditable]').onblur = () => {
          setTimeout(() => document.body.dataset.committed = 'yes', 450);
        };
        document.querySelector('button').onclick = () => {
          if (!document.body.dataset.committed || document.querySelector('#body').textContent.trim()) return;
          document.querySelector('span').textContent = 'Saved';
          document.querySelector('[data-test-id="status-indicator-text"]').textContent = 'Draft';
        };
      </script>
    `);
    const saveSteps = mapStrictBrowserCase({
      testData: "URL: https://example.test/knowledge/procedures/",
      testSteps: '1. Click [data-test-id="updateButton"]\n2. Wait for [data-test-id="save-state-indicator"] to be visible',
      expectedOutput: '[data-test-id="save-state-indicator"] is visible',
    });
    for (const mapped of [...plan.actions, ...saveSteps.actions]) {
      await runAction(page, resolveProcedureAction("REG-S5-009", ActionSchema.parse(mapped)), new Set(), 3000);
    }
    assert.equal(await page.locator('[class*="whenToUseField"] p').innerText(), body);
    assert.equal((await page.locator("#body").innerText()).trim(), "");
    assert.equal(await page.getByText(body, { exact: true }).count(), 1);
    assert.equal(await page.locator("span").innerText(), "Saved");
    assert.equal(await page.locator('[data-test-id="status-indicator-text"]').innerText(), "Draft");
    const nameAction = ActionSchema.parse({
      type: "fill", description: "Fill procedure name", value: "QA Auto Assist Test Procedure",
      locator: { strategy: "css", value: '[data-test-id="procedureEditorNameInput"]' },
    });
    await page.setContent(`
      <input data-test-id="procedureEditorNameInput">
      <div>When to use</div><div><textarea></textarea></div>
      <div data-test-id="ckeditor-editor-root" contenteditable="true">Keep this</div>
    `);
    await runAction(page, wait, new Set(), 1000);
    await restoreProcedureName(page, nameAction, wait, 1000);
    assert.equal(await page.locator("input").inputValue(), "QA Auto Assist Test Procedure");
    await runAction(page, resolveProcedureAction("REG-S5-009", ActionSchema.parse(plan.actions[2])), new Set(), 1000);
    assert.equal(await page.locator("textarea").inputValue(), body);
    assert.equal(await page.locator(selector).innerText(), "Keep this");
    await page.setContent('<span>When to use</span><div data-test-id="ckeditor-editor-root" contenteditable="true">private</div>');
    await assert.rejects(runAction(page, wait, new Set(), 200), error =>
      errorKind(error).startsWith('No visible editable field found for "When to use"'));
    await page.setContent('<textarea aria-label="When to use"></textarea>'.repeat(2));
    await assert.rejects(runAction(page, wait, new Set(), 500), error =>
      errorKind(error).startsWith('Found 2 visible fields for "When to use"'));
  } finally {
    await browser.close();
  }
});
test("REG-S5-009 clicks only Save and waits for confirmed Saved status", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const plan = mapStrictBrowserCase({
      testData: "URL: https://example.test/knowledge/procedures/",
      testSteps: '1. Click [data-test-id="updateButton"]\n2. Wait for [data-test-id="save-state-indicator"] to be visible',
      expectedOutput: '[data-test-id="save-state-indicator"] is visible',
    });
    const step = (index: number, timeout = 2000) => runAction(page,
      resolveProcedureAction("REG-S5-009", ActionSchema.parse(plan.actions[index])), new Set(), timeout);
    await page.setContent(`
      <span data-test-id="save-state-indicator">Unsaved changes</span>
      <button data-test-id="updateButton">Save</button>
      <button data-test-id="createButton" data-garden-id="buttons.button" data-garden-version="9.15.7" type="button" class="StyledButton-sc-qe3ace-0 jBevZd">Save</button>
      <button data-test-id="updateButton-otherOptionsButton" aria-label="Save">▼</button>
      <script>
        document.querySelector('[data-test-id="createButton"]').onclick = function () {
          this.disabled = true;
          setTimeout(() => document.querySelector('span').textContent = 'Saved', 100);
        };
      </script>
    `);
    await assert.rejects(step(1, 200), error => errorKind(error).includes("Unsaved changes"));
    await step(0);
    await step(1);
    assert.equal(await page.locator("span").innerText(), "Saved");
    await assert.rejects(step(0, 300), error => errorKind(error).includes("disabled"));
    await page.setContent('<button data-test-id="createButton">Save</button>'.repeat(2));
    await assert.rejects(step(0), error => errorKind(error).includes("Multiple Save"));
    await page.setContent('<button data-test-id="updateButton">Save</button>');
    await assert.rejects(step(0, 200), error => errorKind(error).includes("No visible Save"));
    await page.setContent('<span data-test-id="save-state-indicator">Saved<span hidden>Other text</span></span>');
    await step(1, 300);
    await page.setContent('<span data-test-id="save-state-indicator" aria-label="Saved"> </span>');
    await page.locator("span").evaluate(el => { el.style.display = "block"; el.style.height = "16px"; });
    await step(1, 300);
    await page.setContent('<span data-test-id="save-state-indicator" aria-label="Saved">Unsaved changes</span><input aria-invalid="true" value="private">');
    await assert.rejects(step(1, 100), error => errorKind(error).includes("marked invalid") && !errorKind(error).includes("private"));
    await page.setContent('<div role="dialog">Confirm</div>');
    await assert.rejects(step(1, 100), error => errorKind(error).includes("dialog"));
    await page.route("https://example.test/**", route => route.request().method() === "POST"
      ? route.fulfill({ status: 422, body: "private validation detail" })
      : route.fulfill({ contentType: "text/html", body: `
        <span data-test-id="save-state-indicator">Unsaved changes</span>
        <button data-test-id="createButton" onclick="fetch('/api/procedures', {method:'POST'})">Save</button>` }));
    await page.goto("https://example.test/editor");
    await step(0);
    await assert.rejects(step(1, 500), error => errorKind(error).includes("HTTP 422") && !errorKind(error).includes("private"));
    await assert.rejects(step(1, 100), error => errorKind(error).includes("Unsaved changes") && !errorKind(error).includes("422"));
    await page.locator("button").evaluate(el => el.removeAttribute("onclick"));
    await step(0);
    await assert.rejects(step(1, 200), error => errorKind(error).includes("No procedure"));
    await page.locator("button").evaluate(el => el.setAttribute("onclick", "fetch('/api/content', {method:'POST'})"));
    await step(0);
    await assert.rejects(step(1, 400), error => errorKind(error).includes("other fetch/XHR HTTP 422"));
    await page.setContent('<span data-test-id="save-state-indicator">Unsaved changes</span><div role="alert">Invalid</div>');
    await page.evaluate(() => { setTimeout(() => document.querySelector("div")?.remove(), 250); });
    await assert.rejects(step(1, 600), error => errorKind(error).includes("displayed an alert"));
  } finally {
    await browser.close();
  }
});
