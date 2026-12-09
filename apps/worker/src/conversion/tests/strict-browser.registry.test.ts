import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { mapStrictBrowserCase } from '../utils/strict-browser.registry.js';
import { validatePlan } from '../validators/instruction.validator.js';
import type { PlannerResult } from '../types/conversion.types.js';
const fixture = JSON.parse(readFileSync(new URL('./fixtures/golden-input-v1.pipeline.json', import.meta.url), 'utf8'));
const base = {testSteps:'1. Navigate to https://example.com/\n2. Click #login',expectedOutput:'#login is visible',testData:''};
function check(input: typeof base) {
  const result=mapStrictBrowserCase(input);
  const plan={...result,verificationRequirements:[]} as unknown as PlannerResult;
  return {result,status:validatePlan(plan,input.expectedOutput,'Web').status};
}
for (const input of fixture.cases) test(`${input.testCaseId}: golden is READY`,()=>{
  const {result,status}=check(input);
  assert.equal(status,'READY',result.clarificationQuestions.join('\n'));
  assert.equal(result.actions.length,result.stepCount);
  assert.equal(result.unresolvedSteps.length,0);
  assert.equal(result.expectedOutputRequiresAi,false);
  assert.deepEqual(mapStrictBrowserCase(input),result);
  assert.ok(result.assertions.every(a=>a.sourceStep && a.mappingSource==='DETERMINISTIC'));
});
const negative: Array<[string,Partial<typeof base>]> = [
 ['unknown action',{testSteps:'1. Navigate to https://example.com/\n2. Authenticate with valid credentials'}],
 ['missing target',{testSteps:'1. Navigate to https://example.com/\n2. Click'}],
 ['unquoted vague value',{testSteps:'1. Navigate to https://example.com/\n2. Fill #login with valid credentials'}],
 ['unresolved data key',{testSteps:'1. Navigate to https://example.com/\n2. Fill #login with Username from Test Data'}],
 ['duplicate data key',{testData:'Username: a\nusername: b'}],
 ['invalid URL',{testSteps:'1. Navigate to https://'}],
 ['non-http URL',{testSteps:'1. Navigate to javascript:alert(1)'}],
 ['credentials in URL',{testSteps:'1. Navigate to https://user:pass@example.com/'}],
 ['relative URL',{testSteps:'1. Navigate to /login'}],
 ['label vs value confusion',{testSteps:'1. Navigate to https://example.com/\n2. Select the option with label Blue in #color'}],
 ['compound action',{testSteps:'1. Navigate to https://example.com/\n2. Click #login and submit'}],
 ['fixed delay',{testSteps:'1. Navigate to https://example.com/\n2. Wait 5 seconds'}],
 ['generic page load wait',{testSteps:'1. Navigate to https://example.com/\n2. Wait for the page to load'}],
 ['unknown key',{testSteps:'1. Navigate to https://example.com/\n2. Press Whatever in #login'}],
 ['step numbering gap',{testSteps:'1. Navigate to https://example.com/\n3. Click #login'}],
 ['duplicate step number',{testSteps:'1. Navigate to https://example.com/\n1. Click #login'}],
 ['intermediate assertion',{testSteps:'1. Navigate to https://example.com/\n2. Assert #login is visible'}],
 ['missing setup',{testSteps:'1. Click #login'}],
 ['missing expected output',{expectedOutput:''}],
 ['partially mapped expected output',{expectedOutput:'#login is visible\nEverything works correctly'}],
 ['qualifier is not silently removed',{expectedOutput:'#login is visible with the correct message'}],
 ['placeholder expected',{expectedOutput:'#message displays "TBD"'}],
 ['placeholder data reference',{testSteps:'1. Navigate to https://example.com/\n2. Fill #login with User from Test Data',testData:'User: {{name}}'}],
 ['unsupported XPath',{testSteps:'1. Navigate to https://example.com/\n2. Click //button[@id="login"]'}],
 ['ambiguous natural language locator',{testSteps:'1. Navigate to https://example.com/\n2. Click login button'}],
 ['assertion invalid selector',{expectedOutput:'#login[ is visible'}],
 ['unknown data-bound subject',{expectedOutput:'First product displays "X"'}],
 ['compound expected output',{expectedOutput:'#login is visible and #message is hidden'}],
];
for(const [name,change] of negative) test(`reject ${name}`,()=>{
  const {result,status}=check({...base,...change});
  assert.equal(status,'NEEDS_CLARIFICATION');
  assert.ok(result.clarificationQuestions.length);
  assert.equal(result.unresolvedSteps.length,0);
  assert.equal(result.expectedOutputRequiresAi,false);
});
test('exact and contains semantics, preserved case and whitespace',()=>{
 const input={...base,testSteps:'1. Navigate to https://example.com/\n2. Fill #login with " AbC "\n3. Click #login\n4. Click #login',expectedOutput:'URL is https://example.com/\nURL contains https://example.com/\n#login displays "AbC"\n#login contains "Ab"\n#login has value " AbC "'};
 const {result,status}=check(input);
 assert.equal(status,'READY');
 assert.equal(result.actions[1]?.value,' AbC ');
 assert.deepEqual(result.actions.map(a=>a.type),['navigate','fill','click','click']);
 assert.deepEqual(result.assertions.map(a=>a.match),['exact','contains','exact','contains',undefined]);
 assert.equal(result.assertions[4]?.expected,' AbC ');
});
