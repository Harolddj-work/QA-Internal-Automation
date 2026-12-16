import test from "node:test";
import assert from "node:assert/strict";
import { ATTEMPT_NUMBERS, type AttemptNumber } from "../attempt-policy.js";
import { classify, sourceKey, indexBySource, summarize, type AttemptResult, type StepStatus } from "../results.js";
import { matches } from "../browser.js";
import { preflight, type InstructionCase, type RunnerOptions } from "../runner.js";
const id = { testCaseId: "T-1", sourceSheet: "QA", sourceRow: 4 };
function attempt(status: StepStatus, n: AttemptNumber): AttemptResult { return { ...id, attempt: n, status, startedAt: "", finishedAt: "", actions: [], assertions: [], runtime: {}, errors: [] }; }
for (const [statuses, expected] of [[['PASS'], 'PASS'], [['FAIL', 'FAIL', 'FAIL'], 'FAIL'], [['FAIL', 'FAIL'], 'CANNOT RUN'], [['FAIL', 'PASS'], 'FLAKY'], [['FAIL', 'FAIL', 'PASS'], 'FLAKY'], [['FAIL', 'ERROR'], 'CANNOT RUN'], [['ERROR'], 'CANNOT RUN'], [[], 'CANNOT RUN']] as [
    StepStatus[],
    string
][]) {
    test(`classify ${statuses.join(',')} as ${expected}`, () => assert.equal(classify(statuses.map((s, i) => attempt(s, ATTEMPT_NUMBERS[i]!))), expected));
}
test("source identity distinguishes duplicate case IDs across sheets", () => { assert.notEqual(sourceKey(id), sourceKey({ ...id, sourceSheet: "Other" })); assert.equal(indexBySource([id, { ...id, sourceSheet: "Other" }]).size, 2); assert.throws(() => indexBySource([id, { ...id, testCaseId: "T-2" }]), /Duplicate source row/); });
test("literal matching does not interpret regular expression metacharacters", () => { assert.equal(matches("abc", ".*", "contains"), false); assert.equal(matches("abc?x=1", "?x=1", "contains"), true); assert.equal(matches("abc/", "abc", "exact"), false); });
test("mixed attempt summary retains real observations", () => { const a = attempt("FAIL", 1); a.assertions = [{ index: 0, status: "FAIL", detail: "Element visible: false." }]; const r = summarize(id, [a, attempt("PASS", 2), attempt("PASS", 3)]); assert.equal(r.status, "FLAKY"); assert.match(r.actualResult, /Element visible: false/); assert.match(r.remarks, /Investigate timing/); });
const options: RunnerOptions = { origins: new Set(["https://example.test"]), timeout: 1000, assertionTimeout: 500, headless: true, allowRepeat: true, captureText: false };
const good: InstructionCase = { ...id, channel: "Web", actorRole: null, scenario: "Test", preCondition: "Fresh context", sourceTestSteps: "Navigate to https://example.test/", executionProfile: { mode: "browser", conversationTransport: null }, status: "READY", actions: [{ type: "navigate", url: "https://example.test/", description: "Navigate", sourceStep: "Navigate to https://example.test/", mappingSource: "DETERMINISTIC" }], assertions: [{ type: "url", expected: "https://example.test/", match: "exact", description: "URL", mappingSource: "DETERMINISTIC" }], verificationRequirements: [], unmappableSteps: [], clarificationQuestions: [], notes: [], defaultAssertionApplied: false, requiredAdapters: ["playwright"] };
test("preflight accepts grounded browser plan", () => assert.equal(preflight(good, options), null));
test("preflight rejects unavailable adapter, missing assertion, and unapproved URL", () => { assert.match(preflight({ ...good, requiredAdapters: ["playwright", "conversation"] }, options)!, /unavailable/); assert.match(preflight({ ...good, assertions: [] }, options)!, /Missing/); assert.match(preflight(good, { ...options, origins: new Set(["https://different.test"]) })!, /unapproved/); });
test("preflight refuses repeated side effects without explicit opt-in", () => assert.match(preflight(good, { ...options, allowRepeat: false })!, /QA_ALLOW_REPEAT/));
