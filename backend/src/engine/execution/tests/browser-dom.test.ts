import test from "node:test";
import assert from "node:assert/strict";
import { chromium, type Page } from "playwright";
import { runAction, runAssertion } from "../browser.js";
import type { PlannedAction, PlannedAssertion } from "../../conversion/types/conversion.types.js";
const meta = { description: "Fixture" };
const loc = (value: string) => ({ strategy: "css" as const, value });
test("navigation calls native goto with the exact approved URL and rejects unapproved origins", async () => {
    const calls: unknown[][] = [];
    const page = { goto: async (...args: unknown[]) => { calls.push(args); } } as unknown as Page;
    const origins = new Set(["https://example.test"]);
    await runAction(page, { ...meta, type: "navigate", url: "https://example.test/path" }, origins, 1000);
    assert.deepEqual(calls, [["https://example.test/path", { waitUntil: "domcontentloaded", timeout: 1000 }]]);
    await assert.rejects(() => runAction(page, { ...meta, type: "navigate", url: "https://outside.test" }, origins, 1000), /approved origins/);
    assert.equal(calls.length, 1);
});
test("real Chromium executes eight non-navigation actions and six locator assertion types on loaded HTML", async () => {
    const browser = await chromium.launch({ headless: true, ...(process.env.QA_TEST_CHROMIUM_EXECUTABLE ? { executablePath: process.env.QA_TEST_CHROMIUM_EXECUTABLE } : {}) });
    try {
        const page = await browser.newPage();
        await page.setContent(`<label for="name">Name</label><input id="name" placeholder="Name here" onkeydown="if(event.key==='Enter')document.getElementById('out').textContent=this.value"><select id="opt"><option value="a">A</option><option value="b">B</option></select><input id="flag" type="checkbox"><button id="show" onclick="document.getElementById('out').hidden=false">Show</button><button id="hover" onmouseover="this.textContent='Hovered'">Hover</button><div id="out" hidden data-testid="out"></div><button disabled id="disabled">Disabled</button><span class="dup">A</span><span class="dup">B</span>`);
        const actions: PlannedAction[] = [{ ...meta, type: "fill", locator: { strategy: "label", value: "Name", exact: true }, value: "Test value" }, { ...meta, type: "select", locator: loc("#opt"), value: "b" }, { ...meta, type: "check", locator: loc("#flag") }, { ...meta, type: "uncheck", locator: loc("#flag") }, { ...meta, type: "press", locator: { strategy: "placeholder", value: "Name here" }, key: "Enter" }, { ...meta, type: "hover", locator: loc("#hover") }, { ...meta, type: "click", locator: { strategy: "role", value: "button", name: "Show", exact: true } }, { ...meta, type: "waitFor", locator: { strategy: "testId", value: "out" }, state: "visible" }];
        for (const a of actions)
            await runAction(page, a, new Set(), 2000);
        const assertions: PlannedAssertion[] = [{ ...meta, type: "visible", locator: { strategy: "text", value: "Test value", exact: true } }, { ...meta, type: "hidden", locator: loc("#not-there") }, { ...meta, type: "text", locator: loc("#out"), expected: "Test value", match: "exact" }, { ...meta, type: "text", locator: { strategy: "xpath", value: "//*[@id='hover']" }, expected: "Hover", match: "contains" }, { ...meta, type: "enabled", locator: loc("#show") }, { ...meta, type: "disabled", locator: loc("#disabled") }, { ...meta, type: "value", locator: loc("#opt"), expected: "b" }];
        for (const a of assertions)
            assert.equal((await runAssertion(page, a, 500)).passed, true, a.type);
        assert.equal(await page.locator("#flag").isChecked(), false);
        assert.equal((await runAssertion(page, { ...meta, type: "text", locator: loc("#out"), expected: "Wrong", match: "exact" }, 150)).passed, false);
        await assert.rejects(() => runAssertion(page, { ...meta, type: "visible", locator: loc(".dup") }, 500), /more than one/);
    }
    finally {
        await browser.close();
    }
});
