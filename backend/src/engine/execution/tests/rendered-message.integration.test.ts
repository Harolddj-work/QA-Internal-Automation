import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { runAssertion } from '../browser.js';
import type { PlannedAssertion } from '../../conversion/types/conversion.types.js';
const expected = 'Your request was successfully submitted';
// Same assertion shape as UAT-FM-001, with no customer data or live requests.
const assertion: PlannedAssertion = { description: 'Verify that the explicitly quoted text is visible.', mappingSource: 'DETERMINISTIC', type: 'visible', locator: { strategy: 'text', value: expected, exact: true } };
test('rendered message assertion against real Chromium', async t => {
    const browser = await chromium.launch({ headless: true, ...(process.env.QA_TEST_CHROMIUM_EXECUTABLE ? { executablePath: process.env.QA_TEST_CHROMIUM_EXECUTABLE } : {}) });
    try {
        const page = await browser.newPage();
        const fixtures: [string,string,boolean][] = [
            ['trailing punctuation', `<div role="alert">${expected}.</div>`, true],
            ['hidden DOM suffix', `<div role="alert">${expected}.<span hidden>Dismiss</span></div>`, true],
            ['split block nodes', '<div role="status"><div>Your request was</div><div>successfully submitted.</div></div>', true],
            ['zero-width characters', '<div role="alert">Your request was success\u200bfully submitted.</div>', true],
            ['dismiss glyph', `<div role="alert">${expected}. <button>×</button></div>`, true],
            ['controlled paraphrase', '<div role="status">Request submitted successfully!</div>', true],
            ['hidden notification', `<div hidden role="alert">${expected}.</div>`, false],
            ['transparent notification', `<div style="opacity:0"><div>${expected}.</div></div>`, false],
            ['hidden success text alongside error', `<div role="alert"><span hidden>${expected}.</span>Request failed.</div>`, false],
            ['negative result', '<div role="alert">Your request was not successfully submitted.</div>', false],
            ['contradictory suffix', `<div role="alert">${expected} but failed.</div>`, false],
            ['contradictory nested message', `<div role="alert"><span>${expected}</span> but failed.</div>`, false],
            ['dismiss button text', `<div role="alert"><span>${expected}.</span> <button>Dismiss</button></div>`, true],
            ['different subject', '<div role="alert">Your payment was successfully submitted.</div>', false],
        ];
        for (const [name, html, passed] of fixtures) await t.test(name, async () => {
            await page.setContent(html);
            const result = await runAssertion(page, assertion, 250, true);
            assert.equal(result.passed, passed, result.detail);
            assert.match(result.detail,/Rendered UI message v3/);
        });
        await t.test('browser callback does not depend on TSX/esbuild module helpers', async () => {
            await page.setContent(`<div role="alert">${expected}.<span hidden>Dismiss</span></div>`);
            assert.equal(await page.evaluate(() => typeof (globalThis as Record<string,unknown>).__name), 'undefined');
            // Simulate the helper injected by keepNames in the old nested callback.
            const oldStyle = new Function('elements', 'args', 'const clean = __name((text) => text.trim(), "clean"); return clean(elements[0].innerText);') as (elements: HTMLElement[], args: object) => string;
            await assert.rejects(page.locator('[role="alert"]').evaluateAll(oldStyle, {}), /__name is not defined/);
            assert.equal((await runAssertion(page, assertion, 500)).passed, true);
        });
        await t.test('previous locator misses hidden DOM suffix', async () => {
            await page.setContent(`<div role="alert">${expected}.<span hidden>Dismiss</span></div>`);
            assert.equal(await page.getByText(/^Your request was successfully submitted[.!]?$/i).count(),0);
            assert.equal((await runAssertion(page,assertion,250)).passed,true);
        });
        await t.test('delayed toast', async () => {
            await page.setContent(`<div id="toast"></div><script>setTimeout(()=>document.querySelector('#toast').textContent=${JSON.stringify(expected+'.')},400)</script>`);
            assert.equal((await runAssertion(page,assertion,1500)).passed,true);
        });
        await t.test('duplicate visible messages remain ambiguous', async () => {
            await page.setContent(`<div>${expected}.</div><div>${expected}.</div>`);
            await assert.rejects(runAssertion(page,assertion,250), /more than one/);
        });
        await t.test('existing XPath alert assertion is unchanged', async () => {
            await page.setContent('<div role="alert">Invalid card digits</div>');
            const result = await runAssertion(page,{...assertion,locator:{strategy:'xpath',value:'//*[@role="alert"]'}},250);
            assert.equal(result.passed,true); assert.equal(result.detail,'Element visible: true.');
        });
        await t.test('diagnostics redact by default', async () => {
            await page.setContent('<div role="alert">private account detail</div>');
            assert.doesNotMatch((await runAssertion(page,assertion,100)).detail,/private account detail/);
            assert.match((await runAssertion(page,assertion,100,true)).detail,/private account detail/);
        });
    } finally { await browser.close(); }
});
