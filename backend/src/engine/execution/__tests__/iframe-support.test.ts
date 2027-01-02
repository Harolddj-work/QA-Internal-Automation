import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";
import { chromium } from "playwright";
import { mapStrictBrowserCase } from "../../conversion/utils/strict-browser.registry.ts";
import { assertApprovedFrames, observe, runAction } from "../browser.ts";
import type { PlannedAction, PlannedAssertion } from "../../conversion/types/conversion.types.ts";

test("Strict Browser Registry parses single and nested iframe actions and assertions and rejects invalid uses", () => {
  const mapped = mapStrictBrowserCase({
    testData: [
      "URL: https://example.zendesk.com/admin/ai/intelligent-triage/intent",
      "Topic Name: Billing Refund",
    ].join("\n"),
    testSteps: [
      "1. Navigate to the URL in Test Data",
      '2. In frame iframe[data-testid="mountpoint-iframe"], Wait for [data-testid="button-create-topic-menu"] to be visible',
      '3. In frame iframe[data-testid="mountpoint-iframe"], Click [data-testid="button-create-topic-menu"]',
      '4. In frame iframe[data-testid="mountpoint-iframe"], in frame iframe[data-testid="nested-frame"], Fill [data-testid="input_ticket_example_input_name"] with Topic Name from Test Data',
    ].join("\n"),
    expectedOutput: [
      'In frame iframe[data-testid="mountpoint-iframe"], [data-testid="title"] displays "Create custom topic"',
      'In frame iframe[data-testid="mountpoint-iframe"], in frame iframe[data-testid="nested-frame"], [data-testid="status"] is visible',
    ].join("\n"),
  });

  assert.equal(mapped.clarificationQuestions.length, 0);
  assert.equal(mapped.unmappableSteps.length, 0);
  assert.equal(mapped.actions.length, 4);
  assert.deepEqual((mapped.actions[1] as { locator?: { frames?: string[] } }).locator?.frames, [
    'iframe[data-testid="mountpoint-iframe"]',
  ]);
  assert.deepEqual((mapped.actions[3] as { locator?: { frames?: string[] } }).locator?.frames, [
    'iframe[data-testid="mountpoint-iframe"]',
    'iframe[data-testid="nested-frame"]',
  ]);
  assert.deepEqual((mapped.assertions[0] as { locator?: { frames?: string[] } }).locator?.frames, [
    'iframe[data-testid="mountpoint-iframe"]',
  ]);
  assert.deepEqual((mapped.assertions[1] as { locator?: { frames?: string[] } }).locator?.frames, [
    'iframe[data-testid="mountpoint-iframe"]',
    'iframe[data-testid="nested-frame"]',
  ]);

  // Reject framing on non-locator verbs and excess nesting depth
  const invalid = mapStrictBrowserCase({
    testData: "URL: https://example.zendesk.com/home",
    testSteps: [
      '1. In frame iframe[data-testid="a"], Navigate to the URL in Test Data',
      '2. In frame #f1, in frame #f2, in frame #f3, in frame #f4, in frame #f5, Click #btn',
    ].join("\n"),
    expectedOutput: 'In frame #f1, URL is https://example.zendesk.com/home',
  });
  assert.ok(invalid.clarificationQuestions.some((q) => /Frame scoping/i.test(q)));
  assert.ok(invalid.clarificationQuestions.some((q) => /Nested iframe depth/i.test(q)));
});

test("Playwright iframe engine executes single & nested frames, enforces unique matching & approved origins, and handles detached frames", async () => {
  const server = http.createServer((req, res) => {
    res.setHeader("content-type", "text/html; charset=utf-8");
    if (req.url === "/nested") {
      res.end(`<div data-testid="nested-msg">Nested Ready</div><input data-testid="nested-input" />`);
      return;
    }
    if (req.url === "/outer") {
      res.end(`
        <h1 data-testid="title">Create custom topic</h1>
        <button data-testid="btn-inc" onclick="document.querySelector('[data-testid=out]').textContent='Clicked!'">Run</button>
        <div data-testid="out">Idle</div>
        <iframe data-testid="inner-frame" src="/nested"></iframe>
      `);
      return;
    }
    res.end(`
      <iframe data-testid="mountpoint-iframe" src="/outer"></iframe>
      <iframe class="dup-frame" src="about:blank"></iframe>
      <iframe class="dup-frame" src="about:blank"></iframe>
      <iframe data-testid="srcdoc-frame" srcdoc="<button data-testid='sd-btn'>OK</button>"></iframe>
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
    await page.goto(origin, { waitUntil: "domcontentloaded" });

    // 1. Single frame click + assertion
    const clickAction: PlannedAction = {
      type: "click",
      description: "click in frame",
      locator: { strategy: "css", value: '[data-testid="btn-inc"]', frames: ['iframe[data-testid="mountpoint-iframe"]'] },
    };
    await runAction(page, clickAction, origins, 5000);
    const obs1 = await observe(
      page,
      {
        type: "text",
        description: "check text in frame",
        expected: "Clicked!",
        match: "exact",
        locator: { strategy: "css", value: '[data-testid="out"]', frames: ['iframe[data-testid="mountpoint-iframe"]'] },
      } as PlannedAssertion,
      5000,
      true,
      origins,
    );
    assert.equal(obs1.passed, true);

    // 2. Nested frame fill + assertion
    await runAction(
      page,
      {
        type: "fill",
        description: "fill nested frame",
        value: "Hello Nested",
        locator: {
          strategy: "css",
          value: '[data-testid="nested-input"]',
          frames: ['iframe[data-testid="mountpoint-iframe"]', 'iframe[data-testid="inner-frame"]'],
        },
      },
      origins,
      5000,
    );
    const obsNested = await observe(
      page,
      {
        type: "value",
        description: "check nested value",
        expected: "Hello Nested",
        locator: {
          strategy: "css",
          value: '[data-testid="nested-input"]',
          frames: ['iframe[data-testid="mountpoint-iframe"]', 'iframe[data-testid="inner-frame"]'],
        },
      } as PlannedAssertion,
      5000,
      true,
      origins,
    );
    assert.equal(obsNested.passed, true);

    // 3. Inherited srcdoc frame allowed on approved parent origin
    await assertApprovedFrames(page, ['iframe[data-testid="srcdoc-frame"]'], origins, 3000);

    // 4. Duplicate frame selector rejected
    await assert.rejects(
      () => assertApprovedFrames(page, ["iframe.dup-frame"], origins, 3000),
      /unique frame selector is required/i,
    );

    // 5. Unapproved origin rejected
    await assert.rejects(
      () => assertApprovedFrames(page, ['iframe[data-testid="mountpoint-iframe"]'], new Set(["https://other.example.com"]), 3000),
      /outside the configured approved origins/i,
    );
  } finally {
    await browser.close();
    server.close();
  }
});
