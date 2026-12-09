import test from 'node:test';
import assert from 'node:assert/strict';
import { messagePattern } from '../message-match.js';
import { observe, runAction, matches, renderedScanErrorKind, runAssertion } from '../browser.js';
import type { Page } from 'playwright';
import { errorKind } from '../runner.js';
const expected = 'Your request was successfully submitted';
const meta = { description: 'Expected message', mappingSource: 'DETERMINISTIC' as const };
const locator = { strategy: 'text' as const, value: expected, exact: true };
for (const actual of [expected, expected+'.', expected+'!', 'YOUR REQUEST WAS SUCCESSFULLY SUBMITTED.', 'Your  request\nwas successfully submitted.', 'Your request has been submitted successfully.', 'Request submitted successfully!']) {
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
    const page = { locator: () => ({ evaluateAll: async (_callback: unknown, args: { source: string; flags: string; captureText: boolean }) => ({ count: countOverride ?? Number(visible && new RegExp(args.source,args.flags).test(actual)), observed: args.captureText ? actual : undefined, notifications: [] }) }), getByText: (value: string | RegExp) => { query = value; return {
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

test('scanner exceptions retain ERROR semantics and redact raw data', async () => {
    const page = { locator: () => ({ evaluateAll: async () => { throw new Error('locator.evaluateAll: ReferenceError: __name is not defined; private fixture data'); } }) } as unknown as Page;
    await assert.rejects(runAssertion(page, {...meta,type:'visible',locator},100), (e: unknown) => {
        assert.ok(e instanceof Error); assert.match(e.message,/Rendered UI message v3: browser callback serialization\/helper failure/); assert.doesNotMatch(e.message,/private fixture data/); assert.equal(errorKind(e),e.message); return true;
    });
    assert.equal(renderedScanErrorKind(new Error('TypeError: private data')), 'browser callback type error');
});
test('transient document replacement retries and then succeeds', async () => {
    let calls=0;
    const page = { isClosed: () => false, locator: () => ({ evaluateAll: async () => { if (++calls === 1) throw new Error('Unable to adopt element handle from a different document'); return { count:1, notifications:[] }; } }) } as unknown as Page;
    assert.equal((await runAssertion(page,{...meta,type:'visible',locator},500)).passed,true);
    assert.equal(calls,2);
});
