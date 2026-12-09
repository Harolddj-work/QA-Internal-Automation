import test from 'node:test';
import assert from 'node:assert/strict';
import { messagePattern } from '../message-match.js';
import { observe, runAction, matches } from '../browser.js';
import type { Page } from 'playwright';
const expected = 'Your request was successfully submitted';
const meta = { description: 'Expected message', mappingSource: 'DETERMINISTIC' as const };
const locator = { strategy: 'text' as const, value: expected, exact: true };
for (const actual of [expected, expected+'.', expected+'!', 'YOUR REQUEST WAS SUCCESSFULLY SUBMITTED.', 'Your  request\nwas successfully submitted.']) {
    test(`equivalent: ${actual}`, () => assert.ok(messagePattern(expected)!.test(actual)));
}
for (const actual of ['Your request was not successfully submitted.', 'Your request was unsuccessfully submitted.', 'Your request could not be submitted.', expected+' but failed.', expected+'?', 'Not '+expected, '']) {
    test(`reject: ${actual}`, () => assert.equal(messagePattern(expected)!.test(actual), false));
}
test('short labels, numeric values and identifiers retain literal matching', () => {
    for (const value of ['Submit', 'Account 123 is active', 'ABC-123', 'Success [literal]', 'Are you sure?']) assert.equal(messagePattern(value), undefined);
    assert.equal(matches('ABC','abc','exact'), false);
});
function fixture(actual: string, visible = true, countOverride?: number) {
    let query: string | RegExp | undefined;
    let clicked = false;
    const page = { getByText: (value: string | RegExp) => { query = value; return {
        count: async () => countOverride ?? Number(typeof value === 'string' ? value === actual : value.test(actual)),
        isVisible: async () => visible,
        innerText: async () => actual,
        textContent: async () => actual,
        click: async () => { clicked = true; }
    }; } } as unknown as Page;
    return {page, query: () => query, clicked: () => clicked};
}
test('both existing conversion assertion forms accept the screenshot message', async () => {
    const {page} = fixture(expected+'.');
    assert.equal((await observe(page, {...meta, type:'visible', locator}, 100)).passed,true);
    assert.equal((await observe(page, {...meta, type:'text', locator, expected, match:'exact'}, 100)).passed,true);
});
test('hidden or contradictory messages cannot pass', async () => {
    for (const f of [fixture(expected+'.',false), fixture('Your request was not successfully submitted.')]) {
        assert.equal((await observe(f.page,{...meta,type:'visible',locator},100)).passed,false);
        assert.equal((await observe(f.page,{...meta,type:'text',locator,expected,match:'exact'},100)).passed,false);
    }
});
test('ambiguity remains an error; actions and negative locators remain literal', async () => {
    await assert.rejects(observe(fixture(expected,true,2).page,{...meta,type:'visible',locator},100),/more than one/);
    const f=fixture(expected);
    await runAction(f.page,{...meta,sourceStep:'Click',type:'click',locator},new Set(),100);
    assert.equal(f.query(),expected); assert.ok(f.clicked());
    await observe(f.page,{...meta,type:'hidden',locator},100); assert.equal(f.query(),expected);
});
