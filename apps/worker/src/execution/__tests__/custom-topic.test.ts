import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { chromium } from "playwright";
import { readWorkbook } from "../../pipeline/readWorkbook.ts";
import { convertPipelineData } from "../../conversion/processors/conversion.processor.ts";
import { substituteRuntimeTokensInCase } from "../ticket-chaining.ts";
import { runAction, runAssertion } from "../browser.ts";

const workbook = new URL("../../../../../BIMB_Sprint5_Regression_Final_v5.xlsx", import.meta.url);
test("REG-S5-007 requires a saved row for this run after submitting outside the frame", { skip: !existsSync(workbook) }, async () => {
  const sheet = (await readWorkbook(readFileSync(workbook))).worksheets[0]!;
  const row = sheet.getRows(1, sheet.rowCount)!.find(r => r.getCell(1).text === "REG-S5-007")!;
  const cases = [{ testCaseId: row.getCell(1).text, sourceSheet: sheet.name, sourceRow: row.number,
    channel: "Web", testScenario: row.getCell(4).text, testData: row.getCell(6).text,
    testSteps: row.getCell(7).text, expectedOutput: row.getCell(8).text, classification: "READY_FOR_PLANNING" }];
  const { instructions } = await convertPipelineData({ cases }, undefined, undefined, undefined, { deterministicOnly: true, browserMode: "strict" });
  const plan = substituteRuntimeTokensInCase(instructions[0]!, { runId: "QA-6230EC" });
  const name = "QA Regression Custom Topic QA6230EC";
  assert.deepEqual(plan.actions.flatMap(a => a.type === "fill" && a.value.startsWith("QA Regression") ? [a.value] : []), [name, name]);
  assert.equal(plan.status, "READY", plan.clarificationQuestions.join(" | "));
  const submit = plan.actions.findIndex(a => a.type === "click" && a.locator.name === "Create custom topic" && !a.locator.frames);
  assert.ok(submit > 0);
  const lookup = plan.actions[submit + 1];
  assert.ok(lookup?.type === "navigate" && lookup.url.endsWith("/intelligent-triage/intent"));
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const origin = "https://sandbox.zendesk.com";
    await page.route(origin + "/**", route => route.fulfill({ contentType: "text/html",
      body: '<button onclick="this.dataset.clicks = Number(this.dataset.clicks || 0) + 1">Create custom topic</button>' }));
    await page.goto(origin + "/admin/ai/intelligent-triage/intent/add_custom_topic");
    await page.evaluate(() => document.body.appendChild(document.createElement("iframe")).dataset.testid = "mountpoint-iframe");
    const editor = page.frames()[1]!;
    await editor.setContent('<input data-testid="input_ticket_example_input_name" value="QA-112233">');
    const click = () => runAction(page, plan.actions[submit]!, new Set([origin]), 500);
    await assert.rejects(click(), /No topic submission request/);
    assert.equal(await page.locator("button").getAttribute("data-clicks"), "1");
    await page.route(origin + "/api/graphql", route => route.fulfill({status: 422}));
    await page.locator("button").evaluate(button => button.onclick = () => {
      void fetch("/api/graphql", { method: "POST", body: "QA-112233" });
    });
    await assert.rejects(click(), /HTTP 422/);
    await page.locator("button").evaluate(button => button.onclick = () => {
      document.querySelector("iframe")!.contentDocument!.body.innerHTML = '<button data-testid="button-create-topic-menu">Create</button>';
    });
    await click();
    await page.setContent('<iframe data-testid="mountpoint-iframe"></iframe>');
    const frame = page.frames()[1]!;
    await frame.setContent(`<p>${name}</p><input value="${name}"><table><tr data-garden-id="tables.row"><td><a>QA Regression Custom Topic QA-OLD</a></td></tr></table>`);
    const assertion = plan.assertions[0]!;
    assert.equal((await runAssertion(page, assertion, 300)).passed, false);
    await frame.locator("a").evaluate((node, text) => { node.textContent = text; }, name);
    assert.equal((await runAssertion(page, assertion, 1000)).passed, true);
  } finally {
    await browser.close();
  }
});
