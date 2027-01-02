import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { chromium } from "playwright";
import { readWorkbook } from "../../pipeline/readWorkbook.ts";
import { convertPipelineData } from "../../conversion/processors/conversion.processor.ts";
import { errorKind, preflight } from "../runner.ts";
import { substituteRuntimeTokensInCase } from "../ticket-chaining.ts";
import { extractSafeBrowserValue, runAction, runAssertion } from "../browser.ts";

const workbook = new URL("../../../../../BIMB_Sprint5_Regression_Final_v5.xlsx", import.meta.url);
test("v5 paired root cause is applied, verified after reopening, then discarded without publishing", {
  skip: !existsSync(workbook),
}, async () => {
  const sheet = (await readWorkbook(readFileSync(workbook))).worksheets[0]!;
  const cases = [3, 4].map(n => {
    const testCaseId = "REG-S5-00" + n;
    const row = sheet.getRows(1, sheet.rowCount)!.find(r => r.getCell(1).text === testCaseId)!;
    return { sourceSheet: sheet.name, sourceRow: row.number, testCaseId, channel: "Web",
      testScenario: row.getCell(4).text, testData: row.getCell(6).text, testSteps: row.getCell(7).text,
      expectedOutput: row.getCell(8).text, classification: "READY_FOR_PLANNING" };
  });
  const caseValidation = new Map([["REG-S5-004", { dependencies: { requires: [{ caseKey: "REG-S5-003" }] } }]]);
  const convert = (rows: typeof cases) => convertPipelineData({ cases: rows }, undefined, undefined, undefined,
    { deterministicOnly: true, browserMode: "strict", caseValidation });
  const standalone = await convert(cases.slice(0, 1));
  assert.match(JSON.stringify(standalone.instructions), /add-root-cause-cancel-btn/);
  const edited = await convert([cases[0]!, { ...cases[1]!, testSteps: "1. Open a different scorecard" }]);
  assert.match(JSON.stringify(edited.instructions[0]), /add-root-cause-cancel-btn/);
  assert.notEqual(edited.instructions[1]?.status, "READY");
  const { instructions } = await convert(cases);
  assert.equal(instructions.length, 2);
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ offline: true });
    const page = await context.newPage();
    const origin = "https://bankislamsupport1796967976.zendesk.com";
    const origins = new Set([origin]);
    const tier = "QA Auto Tier QA-112233";
    const sub = "QA Auto Sub-tier QA-112233";
    const cause = "QA Auto Root Cause QA-112233";
    const full = "Root cause: " + [tier, sub, cause].join("/");
    let loads = 0;
    await context.route("**/*", route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin || route.request().method() !== "GET") return route.abort();
      let body = "";
      if (url.pathname.endsWith("/root-causes")) body = ++loads === 1 ? `
        <button data-testid="add-tier-btn">Add</button><input data-testid="add-tier-input">
        <button data-testid="add-tier-save-btn" onclick="this.previousElementSibling.remove()">Save</button>
        <li data-testid="tier-old">Old<button data-testid="menu-button-trigger">...</button></li>
        <li data-testid="tier-new">${tier}<button data-testid="menu-button-trigger">...</button></li>
        <button>Add sub-tier</button><input data-testid="add-sub-tier-input">
        <button data-testid="add-sub-tier-save-btn" onclick="this.previousElementSibling.remove()">Save</button>
        <button data-testid="add-root-cause-btn">Add</button><input data-testid="add-root-cause-input" id="cause">
        <button data-testid="multilevel-select-trigger">Select</button>
        <button role="menuitem">${tier}</button><button role="menuitem">${sub}</button>
        <button data-testid="add-root-cause-save-btn" onclick="document.getElementById('cause').remove()">Save</button>
      ` : `<button>${tier}</button><button>${sub}</button><span>${cause}</span>`;
      else if (url.pathname.endsWith("/scorecards/18733812284047")) body = `
        <div data-testid="scorecard-editor">
          <input data-testid="scorecard-name" value="Default QA Framework">
          <button onclick="document.querySelector('section').hidden=false; if(document.querySelector('input[type=checkbox]').checked) document.querySelector('#selected').textContent='${full}'">VOICE - Greetings</button>
          <section hidden>
            <button data-testid="tiered-root-cause-trigger">Tier: Greetings</button>
            <button data-testid="tiered-root-cause-trigger"><span id="selected">Select from the list or create a new root cause</span></button>
            <input data-testid="tiered-root-cause-search-input">
            <label><input type="checkbox" onchange="document.querySelector('#selected').textContent='Tier: ${tier}'"><span>${cause}</span></label><span>Weight</span>
            <button data-testid="apply-btn" onclick="this.parentElement.hidden=true">Apply</button>
          </section>
          <button onclick="localStorage.published='true'">Publish</button>
          <a href="#" onclick="document.querySelector('dialog').showModal()">Cancel</a>
          <dialog><button onclick="location.href='/scorecards'">Leave page</button></dialog>
        </div>`;
      else if (url.pathname === "/scorecards") body = "<p>Default QA Framework</p>";
      else return route.abort();
      return route.fulfill({ contentType: "text/html", body });
    });
    for (const plan of instructions) {
      assert.equal(plan.status, "READY", plan.clarificationQuestions.join(" | "));
      assert.equal(preflight(plan, { origins, allowRepeat: true, timeout: 3000, assertionTimeout: 3000, headless: true, captureText: false }), null);
      const item = substituteRuntimeTokensInCase(plan, { runId: "QA-112233" });
      for (const action of item.actions) {
        if (action.type === "click" && action.locator.value === cause) {
          const checks = item.actions.filter(a => a.type === "waitFor" &&
            (a.locator.value === cause || a.locator.value.includes("tiered-root-cause-trigger")));
          assert.equal(checks.length, 3);
          for (const check of checks.slice(0, 2)) {
            await assert.rejects(runAction(page, check, origins, 150), /Timeout/);
          }
        }
        if (action.type === "extract") assert.equal(await extractSafeBrowserValue(page, action, 3000), tier);
        else await runAction(page, action, origins, 3000);
      }
      for (const assertion of item.assertions) assert.ok((await runAssertion(page, assertion, 3000)).passed);
    }
    assert.equal(await page.evaluate(() => localStorage.getItem("published")), null);
    await page.setContent(`<input data-testid="add-tier-input"><button data-testid="add-tier-save-btn"
      onclick="document.querySelector('p').hidden=false">Save</button><p hidden>max allowed tiers/subtiers is 20</p>`);
    await assert.rejects(runAction(page, instructions[0]!.actions[6]!, origins, 1500),
      error => errorKind(error).includes("limit of 20"));
  } finally {
    await browser.close();
  }
});
