import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import ExcelJS from "exceljs";
import type { Page } from "playwright";
import { convertPipelineData } from "../../../../apps/worker/src/conversion/processors/conversion.processor.ts";
import { browserAccountForAuthoringSource, resolveBrowserAuthoring, savedBrowserAuthoringDestination, writeBrowserAuthoringAnswer } from "../../../../apps/worker/src/conversion/utils/browser-authoring.ts";
import { runWorkflow } from "../../../../apps/worker/src/workflow/workflow.ts";
import { observe } from "../../../../apps/worker/src/execution/browser.ts";
import { facebookMessengerThreadId } from "../../../../apps/worker/src/execution/browser-account-session.ts";
import { resolveBrowserConversation } from "../../../../apps/worker/src/qa/conversation-fields.ts";
import { prepareCaseWorkbookFromExcel } from "../services/qa-case-import.ts";
import { prepareLibraryCases } from "../services/qa-preparation.ts";
import { applySocialSetup, buildSocialUpdates, socialPlan } from "../../../../apps/worker/src/qa/social-setup.ts";
import { parseCaseContent } from "../../reviews/services/qa-workflow.ts";

test("an imported SMTP and IMAP case can be ready without a browser URL", async () => {
  const workbook = new ExcelJS.Workbook();
  const worksheet = workbook.addWorksheet("Cases");
  worksheet.addRow(["Test Case ID", "Test Scenario", "Channel", "Test Data", "Test Steps", "Expected Result"]);
  worksheet.addRow([
    "EMAIL-001", "Check the acknowledgement email", "Email",
    "TO: recipient@example.test\nSUBJECT: Regression {{QA_RUN_ID}}\nBODY: Sandbox test",
    "1. Send email using Test Data\n2. Wait for email reply",
    'Email reply contains "Thank you"',
  ]);
  const file = Buffer.from(await workbook.xlsx.writeBuffer());
  const { cases: [item] } = await prepareCaseWorkbookFromExcel(file, "demo.xlsx", file.length);
  assert.ok(item);
  const [prepared] = await prepareLibraryCases([
    { id: "email", case_key: item.key, current_version: 1, retired: false, content: item.content },
  ], undefined, undefined, { deterministicOnly: true });
  assert.equal(prepared?.status, "READY", JSON.stringify(prepared));
  assert.equal(prepared.browserQuestions, undefined);
});

test("regression email setup asks for specific inputs and preserves the original send and inbox steps", () => {
  const testSteps = "1. Customer sends a new email inquiry\n2. Customer opens their email inbox.";
  const expectedOutput = "Customer receives an acknowledgement.";
  const initial = resolveBrowserAuthoring({ testSteps, expectedOutput });
  assert.deepEqual(initial.questions.map(question => question.field), ["URL", "Recipient", "Email subject", "Email body"]);
  let testData = "";
  for (const [field, answer] of Object.entries({
    URL: "https://mail.google.com/mail/u/0/", Recipient: "support@example.test", "Email subject": "UAT inquiry", "Email body": "Test message",
  }) as [typeof initial.questions[number]["field"], string][]) {
    testData = writeBrowserAuthoringAnswer(testData, field, answer);
  }
  const source = { testSteps, testData, expectedOutput };
  const configured = resolveBrowserAuthoring(source);
  assert.deepEqual(configured.questions, []);
  assert.match(configured.testSteps, /Navigate to the URL in Test Data[\s\S]+Customer sends a new email inquiry[\s\S]+Customer opens their email inbox/);
  assert.equal(browserAccountForAuthoringSource(source), "gmail");
});

test("a regression case using a previous ticket asks for its URL and retains the verification step", () => {
  const testSteps = "1. Open the same ticket.\n2. Click Refresh.";
  const expectedOutput = 'The text "Up to date" is visible';
  const prompt = resolveBrowserAuthoring({ testSteps, expectedOutput });
  assert.match(prompt.questions[0]?.prompt ?? "", /existing Zendesk ticket/);
  const answered = resolveBrowserAuthoring({ testSteps, expectedOutput, testData: "URL: https://support-demo.zendesk.com/agent/tickets/123" });
  assert.deepEqual(answered.questions, []);
  assert.match(answered.testSteps, /Navigate to the URL in Test Data\n2. Click "Refresh"/);
});

test("prepares an imported plain-language case after the tester supplies its URL and message", async () => {
  const workbook = new ExcelJS.Workbook();
  const worksheet = workbook.addWorksheet("Cases");
  worksheet.addRow(["Test Case ID", "Test Scenario", "Channel", "Pre-Condition", "Test Data", "Test Steps", "Expected Result"]);
  const steps = '1. Open the test Instagram profile.\n2. Click Message.\n3. Type the test message in the "Message" field.\n4. Click Send.';
  worksheet.addRow(["DM-001", "Send a test message", "Web Browser", "Signed in as the test user.", "", steps, "The sent message is visible."]);
  const file = Buffer.from(await workbook.xlsx.writeBuffer());
  const imported = await prepareCaseWorkbookFromExcel(file, "demo.xlsx", file.length);
  const [item] = imported.cases;
  assert.ok(item);
  const initial = { id: "case-1", case_key: item.key, current_version: 1, retired: false, content: item.content };
  const [blocked] = await prepareLibraryCases([initial], undefined, undefined, { enableAiAnalysis: false });
  assert.equal(blocked?.status, "NEEDS_CLARIFICATION");
  assert.deepEqual(blocked?.browserQuestions?.map(question => question.field), ["URL", "Message text"]);
  assert.equal(blocked?.browserQuestions?.[0]?.sharedKey, "test instagram profile");

  const withUrl = writeBrowserAuthoringAnswer(item.content.testData, "URL", "https://example.test/profile");
  const content = { ...item.content, testData: writeBrowserAuthoringAnswer(withUrl, "Message text", "BIMB test message") };
  assert.deepEqual(savedBrowserAuthoringDestination({ channel: content.channel, testData: content.testData, testSteps: content.steps }), {
    key: "test instagram profile", url: "https://example.test/profile",
  });
  const [prepared] = await prepareLibraryCases([{ ...initial, current_version: 2, content }], undefined, undefined, { enableAiAnalysis: false });
  assert.equal(prepared?.status, "READY", JSON.stringify(prepared));
  assert.equal(content.steps, steps);
  assert.equal(content.expected, "The sent message is visible.");

  const { instructions } = await convertPipelineData({ cases: [{
    sourceSheet: "Cases", sourceRow: 2, testCaseId: item.key, channel: content.channel,
    actorRole: null, testScenario: content.title, preCondition: content.precondition,
    testSteps: content.steps, expectedOutput: content.expected, testData: content.testData,
    classification: "READY_FOR_PLANNING",
  }] }, undefined, undefined, undefined, { deterministicOnly: true });
  const [instruction] = instructions;
  assert.equal(instruction?.status, "READY");
  assert.deepEqual(instruction.actions.map(action => action.type), ["navigate", "click", "fill", "click"]);
  assert.ok(instruction.actions.some(action => action.type === "fill" && action.value === "BIMB test message"));
  assert.ok(instruction.assertions.some(assertion => assertion.type === "visible" && assertion.locator.value === "BIMB test message"));
});

test("supports a missing visible outcome and leaves explicit and external workflows intact", () => {
  const source = { channel: "Web", testSteps: '1. Navigate to https://example.test/\n2. Click button "Save"' };
  const missing = resolveBrowserAuthoring(source);
  assert.deepEqual(missing.questions.map(question => question.field), ["Expected text"]);
  assert.equal(missing.testSteps, source.testSteps);
  assert.equal(resolveBrowserAuthoring({ ...source, testData: "Expected text: Saved" }).expectedOutput, 'The text "Saved" is visible');
  const voice = resolveBrowserAuthoring({ channel: "Voice / IVR", testSteps: "1. Open the support account\n2. Call the test line" });
  assert.equal(voice.questions.length, 0);
  assert.throws(() => writeBrowserAuthoringAnswer("", "URL", "https://user:secret@example.test/"), /without credentials/);
  assert.throws(() => writeBrowserAuthoringAnswer("", "Message text", "value\nURL: https://example.test"), /one value/);
});

test("prepares the known Instagram send flow from a destination and a plain-language DM", async () => {
  const source = {
    sourceSheet: "Unfiltered", sourceRow: 2, testCaseId: "REG-DM-001", channel: "Instagram Direct Message",
    actorRole: "Customer", testScenario: "Send a test DM", preCondition: "Signed in as a test customer",
    testSteps: "1. Send a test DM to the BIMB Instagram account.",
    expectedOutput: "The sent message is visible.", testData: "", classification: "READY_FOR_PLANNING" as const,
  };
  assert.deepEqual(resolveBrowserAuthoring(source).questions.map(q => q.field), ["URL", "Message text"]);
  const unsafe = resolveBrowserAuthoring({ ...source, testData: "URL: https://instagram.com.example.test/receiver\nMessage text: Test message" });
  assert.deepEqual(unsafe.questions.map(q => q.field), ["URL"]);

  const { instructions } = await convertPipelineData({ cases: [{
    ...source, testData: 'URL: https://www.instagram.com/demo.hub.page/\nMessage text: QA test {{QA_RUN_ID}}',
  }] }, undefined, undefined, undefined, { deterministicOnly: true, browserMode: "legacy" });
  const [instruction] = instructions;
  assert.equal(instruction?.status, "READY", JSON.stringify(instruction?.clarificationQuestions));
  assert.equal(instruction.channel, source.channel);
  assert.equal(instruction.sourceTestSteps, source.testSteps);
  assert.equal(instruction.executionProfile.mode, "browser");
  assert.deepEqual(instruction.actions.map(action => action.type), ["navigate", "click", "waitFor", "fill", "press"]);
  assert.ok(instruction.assertions.some(assertion => assertion.type === "visible"
    && assertion.locator.strategy === "xpath" && assertion.locator.value.includes('not(ancestor-or-self::*[@contenteditable="true"])')));
});

test("an uploaded plain-language Instagram case passes the workflow handoff with its original source context", async t => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "qa-plain-language-workflow-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const original = path.join(directory, "instagram.xlsx");
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Test Cases");
  sheet.addRow(["Regression ID", "Test Scenario", "Channel", "Actor", "Pre-Condition", "Test Data", "Test Steps", "Expected Result", "Actual Result", "Status", "Remarks"]);
  const testData = "URL: https://www.instagram.com/demo.hub.page/\nMessage text: Plain-language test message";
  const testSteps = "1. Send a test DM to the BIMB Instagram account.";
  sheet.addRow(["REG-DM-001", "Send a test DM", "Instagram Direct Message", "Customer", "Signed in as a test customer", testData, testSteps, "The sent message is visible."]);
  sheet.addRow(["REG-DM-002", "Send a test DM", "", "Customer", "Signed in as a test customer", testData, testSteps, "The sent message is visible."]);
  await workbook.xlsx.writeFile(original);

  // Exercise the real workflow through conversion and handoff. The unrelated
  // approved origin intentionally stops both cases before Chromium opens.
  const result = await runWorkflow({
    original,
    outputDir: directory,
    env: { ...process.env, QA_ALLOWED_ORIGINS: "https://example.test", QA_ALLOW_REPEAT: "1" },
  });
  const execution = JSON.parse(await readFile(result.executionResults, "utf8")) as {
    cases: Array<{ disposition: string; remarks: string }>;
  };
  assert.equal(execution.cases.length, 2);
  for (const item of execution.cases) {
    assert.equal(item.disposition, "PREFLIGHT_BLOCKED");
    assert.match(item.remarks, /Invalid or unapproved navigation URL/);
  }
});

test("uses the Instagram step from the supplied regression worksheet layout", async () => {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Unfiltered");
  sheet.addRow(["Priority", "Regression ID", "Sprint", "Module", "Source Test Case ID", "Test Scenario", "Actor", "Pre-Condition", "Test Data", "Test Steps", "Expected Result", "Status", "Actual Result", "Tested By", "Date Tested", "Remarks", "Issue Severity", "Screenshot"]);
  const steps = "1. Send a test DM to the BIMB Instagram account.";
  const message = "BIMB UAT - Testing plain-language Instagram instructions.";
  const testData = `URL: https://www.instagram.com/demo.hub.page/\nMessage text: ${message}`;
  sheet.addRow(["Medium", "REG-S1-3-078-PLAIN", "Sprint 1-3", "Instagram Direct Message", "UAT-IGM-01", "Send an Instagram DM", "Customer", "Signed in as the test customer.", testData, steps, "The sent message is visible.", "Not yet Started"]);
  const bytes = Buffer.from(await workbook.xlsx.writeBuffer());
  const { cases: [item] } = await prepareCaseWorkbookFromExcel(bytes, "BIMB.xlsx", bytes.length);
  assert.ok(item);
  assert.equal(item.content.steps, steps);
  const [prepared] = await prepareLibraryCases([{ id: "case-1", case_key: item.key, current_version: 1, retired: false, content: item.content }], undefined, undefined, { deterministicOnly: true });
  assert.equal(prepared?.status, "READY", JSON.stringify(prepared));
  assert.equal(prepared.actions?.length, 5);
  assert.equal(browserAccountForAuthoringSource({ testSteps: steps, testData, expectedOutput: item.content.expected }), "instagram");
  assert.equal(browserAccountForAuthoringSource({ channel: "Instagram Direct Message", testSteps: "1. Navigate to https://example.zendesk.com/agent/filters" }), undefined);
  assert.equal(browserAccountForAuthoringSource({ testSteps: "1. Navigate to https://www.instagram.com/accounts/login/" }), undefined);
  assert.equal(browserAccountForAuthoringSource({ testSteps: "1. Navigate to the URL in Test Data", testData: "URL: https://www.messenger.com/t/1234" }), "facebook");
  assert.equal(browserAccountForAuthoringSource({ testSteps: "1. Navigate to https://www.tiktok.com/messages" }), "tiktok");
});

test("Prepare and Run use a saved session for leading login instructions and preserve the raw steps", async () => {
  const examples = [
    ["Facebook Messenger", "1. Login to Facebook.\n2. Message via Facebook Messenger.", "https://www.messenger.com/t/123", "facebook"],
    ["Instagram Direct Message", "1. Customer logs in to Instagram.\n2. Send a test DM to the test profile.", "https://www.instagram.com/demo.hub.page/", "instagram"],
    ["TikTok", "1. Sign in to TikTok.\n2. Click the Inbox button.", "https://www.tiktok.com/messages", "tiktok"],
    ["Gmail", "1. Log into Gmail.\n2. Click the Inbox link.", "https://mail.google.com/mail/u/0/", "gmail"],
    ["Zendesk", "1. Log in to Zendesk as an agent.\n2. Click the Views button.", "https://example.zendesk.com/agent/", "zendesk"],
    ["Facebook", "1. Go to https://www.facebook.com/login/\n2. Sign in to Facebook\n3. Message via Facebook Messenger.", "https://www.messenger.com/t/123", "facebook"],
  ] as const;
  const cases = examples.map(([channel, steps, url, provider], index) => {
    const expected = index === 0 ? "A new Zendesk ticket is created." :
      index === 1 || index === 5 ? "The sent message is visible." : 'The text "Inbox" is visible';
    const testData = "URL: " + url + "\nMessage text: Test message\nZendesk URL: example";
    const source = { channel, testSteps: steps, testData, expectedOutput: expected };
    const authored = resolveBrowserAuthoring(source);
    assert.equal(authored.sessionProvider, provider);
    assert.equal(browserAccountForAuthoringSource(source), provider === "zendesk" ? undefined : provider);
    assert.deepEqual(authored.questions, []);
    assert.match(authored.testSteps, /^1\. Navigate to /);
    assert.doesNotMatch(authored.testSteps, /sign in|log ?in/i);
    return { id: String(index), case_key: "CASE-" + index, current_version: 1, retired: false,
      content: { title: "Test", channel, steps, expected, testData, precondition: "", draft: false, method: "exact" as const, assertionMethods: {} } };
  });
  const results = await prepareLibraryCases(cases, undefined, undefined, { deterministicOnly: true });
  assert.deepEqual(results.map(result => result.status), examples.map(() => "READY"));
  const { instructions } = await convertPipelineData({ cases: cases.map(({ content, case_key }, index) => ({
    sourceSheet: "Accounts", sourceRow: index + 2, testCaseId: case_key, classification: "READY_FOR_PLANNING" as const,
    channel: content.channel, testSteps: content.steps, testData: content.testData, expectedOutput: content.expected,
  })) }, undefined, undefined, undefined, { deterministicOnly: true });
  assert.deepEqual(instructions.map(plan => plan.sourceTestSteps), examples.map(row => row[1]));
  assert.ok(instructions.every(plan => plan.actions[0]?.type === "navigate" && plan.assertions.length > 0));
});

test("login setup cannot replace a credential test, a different account or an unrelated website", () => {
  const source = { channel: "Facebook", testData: "URL: https://www.facebook.com/", expectedOutput: 'The text "Home" is visible' };
  for (const steps of [
    "1. Log in to Facebook.\n2. Enter the password.",
    "1. Sign in with another account.\n2. Click Home.",
    "1. Log into Facebook.\n2. Open https://www.instagram.com/",
    "1. Login to Facebook.\n2. Sign out.",
  ]) {
    assert.equal(resolveBrowserAuthoring({ ...source, testSteps: steps }).sessionProvider, undefined);
  }
  const missing = { testSteps: "1. Login to Facebook.\n2. Message via Facebook Messenger.", expectedOutput: "The sent message is visible." };
  assert.equal(browserAccountForAuthoringSource(missing), "facebook");
  assert.ok(resolveBrowserAuthoring(missing).questions.some(q => q.field === "URL"));
  const mismatch = resolveBrowserAuthoring({ ...source, testSteps: "Login to Facebook.\nClick Home.", testData: "URL: https://www.instagram.com/" });
  assert.ok(mismatch.questions.some(q => q.field === "URL"));
});

test("the Instagram sent-message check accepts visible duplicates while keeping ordinary checks strict", async () => {
  const message = "This is a test. #1";
  const { instructions } = await convertPipelineData({ cases: [{
    sourceSheet: "Unfiltered", sourceRow: 2, testCaseId: "REG-S1-3-078-PLAIN", channel: null,
    actorRole: "Customer", testScenario: "Send a test DM", preCondition: "Signed in as a test customer",
    testSteps: "1. Send a test DM to the BIMB Instagram account.", expectedOutput: "The sent message is visible.",
    testData: `URL: https://www.instagram.com/demo.hub.page/\nMessage text: ${message}`, classification: "READY_FOR_PLANNING",
  }] }, undefined, undefined, undefined, { deterministicOnly: true, browserMode: "legacy" });
  const [plan] = instructions;
  assert.equal(plan?.status, "READY", JSON.stringify(plan?.clarificationQuestions));
  const [assertion] = plan.assertions;
  assert.ok(assertion?.type === "visible" && assertion.anyMatch);
  const locator = assertion.locator;
  assert.ok(locator.value.includes(message));
  assert.ok(locator.value.includes('not(ancestor-or-self::*[@contenteditable="true"])'));
  assert.ok(locator.value.includes('not(//*[@contenteditable="true" and @role="textbox"'));
  function duplicatePage(visibleCount: number): Page {
    return {
      locator: (selector: string) => {
        assert.equal(selector, `xpath=${locator.value}`);
        return { count: async () => 2, filter: ({ visible }: { visible: boolean }) => {
          assert.equal(visible, true);
          return { count: async () => visibleCount };
        } };
      },
    } as unknown as Page;
  }
  assert.equal((await observe(duplicatePage(2), assertion, 100)).passed, true);
  assert.equal((await observe(duplicatePage(0), assertion, 100)).passed, false);
  const ordinary = { type: "visible" as const, description: "Unique expected content", locator };
  await assert.rejects(observe(duplicatePage(2), ordinary, 100), /more than one element/);
});

test("assertion-only AI fallback cannot report already converted steps as missing", async () => {
  const previous = process.env.CONVERSION_AI_MODE;
  process.env.CONVERSION_AI_MODE = "assisted";
  try {
    const { instructions } = await convertPipelineData({ cases: [{
      sourceSheet: "Browser", sourceRow: 2, testCaseId: "WEB-OUTCOME", channel: "Web Browser", actorRole: null,
      testScenario: "Check confirmation", preCondition: "QA site is accessible", testData: null,
      testSteps: "1. Navigate to https://example.test/", expectedOutput: "Confirmation modal has the copy Saved.",
      classification: "READY_FOR_PLANNING",
    }] }, undefined, undefined, async input => {
      assert.equal(input.testSteps, "");
      assert.equal(input.planningScope, "expectedOutputOnly");
      return {
        actions: [],
        assertions: [{ type: "visible", locator: { strategy: "text", value: "Saved", exact: true }, description: "Check the confirmation text", mappingSource: "AI" }],
        verificationRequirements: [],
        unmappableSteps: [{ step: "Unknown step", reason: "The Test Steps field is empty." }],
        clarificationQuestions: ["The Test Steps field is empty. What steps should the worker follow?"],
        notes: [],
      };
    }, { browserMode: "legacy" });
    const [instruction] = instructions;
    assert.equal(instruction?.status, "READY", JSON.stringify(instruction));
    assert.equal(instruction.actions.length, 1);
    assert.deepEqual(instruction.clarificationQuestions, []);
  } finally {
    if (previous === undefined) delete process.env.CONVERSION_AI_MODE;
    else process.env.CONVERSION_AI_MODE = previous;
  }
});

test("a plain send instruction chooses Facebook Messenger for a direct conversation URL", async () => {
  const source = {
    sourceSheet: "Cases", sourceRow: 2, testCaseId: "FB-DM-001", channel: "Facebook Messenger",
    actorRole: "Customer", testScenario: "Send a direct message", preCondition: "Signed in as a test customer",
    testSteps: "1. Send a test message on Facebook Messenger.", expectedOutput: "The sent message is visible.",
    testData: "", classification: "READY_FOR_PLANNING" as const,
  };
  assert.deepEqual(resolveBrowserAuthoring(source).questions.map(q => q.field), ["URL"]);
  assert.equal(resolveBrowserAuthoring(source).testData, "Message text: test");
  assert.deepEqual(resolveBrowserAuthoring({ ...source, channel: "Web Browser", testSteps: "Send a test DM." }).questions.map(q => q.field), ["URL", "Message text"]);
  const inbox = { ...source, testData: "URL: https://www.facebook.com/messages/\nMessage text: Hello, this is a test." };
  assert.deepEqual(resolveBrowserAuthoring(inbox).questions.map(q => q.field), ["URL"]);
  const thread = { ...source, testData: "URL: https://www.messenger.com/t/1245\nMessage text: Hello, this is a test." };
  assert.equal(browserAccountForAuthoringSource(thread), "facebook");
  assert.equal(facebookMessengerThreadId("https://www.facebook.com/messages/e2ee/t/1245"), "1245");
  assert.equal(facebookMessengerThreadId("https://www.facebook.com.example.test/messages/t/1245"), undefined);
  const { instructions: [plan] } = await convertPipelineData({ cases: [thread] }, undefined, undefined, undefined, { deterministicOnly: true, browserMode: "legacy" });
  assert.equal(plan?.status, "READY", JSON.stringify(plan?.clarificationQuestions));
  assert.deepEqual(plan.actions.map(action => action.type), ["navigate", "waitFor", "fill", "press"]);
  assert.ok(plan.actions.some(action => action.type === "fill" && action.value === "Hello, this is a test." && action.locator.value.endsWith(":visible")));
  assert.ok(plan.assertions.some(assertion => assertion.type === "visible" && assertion.anyMatch));
});

test("an imported chatbot widget case asks for URL, message and reply, then prepares a native chat turn", async () => {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Unfiltered");
  sheet.addRow(["Regression ID", "Test Scenario", "Module", "Actor", "Pre-Condition", "Test Data", "Test Steps", "Expected Result"]);
  const steps = "1. Open the chatbot widget.\n2. Send a test message to the chatbot widget.";
  sheet.addRow(["BOT-001", "Send one chatbot question", "Web chat", "Customer", "The widget is available.", "", steps, "The chatbot replies."]);
  const bytes = Buffer.from(await workbook.xlsx.writeBuffer());
  const { cases: [imported] } = await prepareCaseWorkbookFromExcel(bytes, "Chatbot.xlsx", bytes.length);
  assert.ok(imported);
  const item = { id: "widget-case", case_key: imported.key, current_version: 1, retired: false, content: imported.content };
  const [questions] = await prepareLibraryCases([item], undefined, undefined, { deterministicOnly: true });
  assert.deepEqual(questions?.browserQuestions?.map(question => question.field), ["URL", "Message text", "Expected reply"]);
  const content = { ...item.content, testData: "URL: https://example.zendesk.com/hc/en-us\nMessage text: Where is the nearest branch?\nExpected reply: Please share your location" };
  const [ready] = await prepareLibraryCases([{ ...item, current_version: 2, content }], undefined, undefined, { deterministicOnly: true });
  assert.equal(ready?.status, "READY", JSON.stringify(ready?.reasons));
  const conversation = resolveBrowserConversation(content);
  assert.equal(conversation?.url, "https://example.zendesk.com/hc/en-us");
  assert.ok(conversation.frameSelector?.includes("Messaging window"));
  assert.deepEqual(conversation.turns, [{ input: "Where is the nearest branch?", method: "contains", answers: ["Please share your location"] }]);
  assert.equal(content.steps, steps);
  assert.equal(browserAccountForAuthoringSource({ testSteps: content.steps, testData: content.testData }), undefined);
});

test("a plain chatbot widget reaches the native runner from an Excel case", async t => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "qa-plain-widget-workflow-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const original = path.join(directory, "widget.xlsx");
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Test Cases");
  sheet.addRow(["Test Case ID", "Test Scenario", "Pre-Condition", "Test Data", "Test Steps", "Expected Result", "Actual Result", "Status", "Remarks"]);
  sheet.addRow(["BOT-002", "Verify a reply", "Widget is available", "URL: https://example.zendesk.com/hc/en-us\nMessage text: Where is the nearest branch?", "1. Send a test message to the chatbot widget.", 'The chatbot replies with "Please share your location".']);
  await workbook.xlsx.writeFile(original);
  const bytes = await readFile(original);
  const { cases: [item] } = await prepareCaseWorkbookFromExcel(bytes, "widget.xlsx", bytes.length);
  assert.ok(item);
  const result = await runWorkflow({
    original, outputDir: directory,
    validation: { caseValidation: new Map([[item.key, item.content]]) },
    env: { ...process.env, QA_ALLOWED_ORIGINS: "https://fixture.invalid", QA_ALLOW_REPEAT: "1" },
  });
  const execution = JSON.parse(await readFile(result.executionResults, "utf8")) as { cases: Array<{ disposition: string; remarks: string }> };
  assert.equal(execution.cases.length, 1);
  assert.equal(execution.cases[0]?.disposition, "PREFLIGHT_BLOCKED");
  assert.match(execution.cases[0]?.remarks ?? "", /Invalid or unapproved navigation URL/);
});
test("Prepare and Run derive the same social ticket workflow from the original Excel wording", async () => {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Facebook");
  sheet.addRow(["Regression ID", "Module", "Test Scenario", "Actor", "Pre-Condition", "Test Data", "Test Steps", "Expected Result"]);
  const steps = "1. Go to the BIMB testing Facebook Page.\n2. Message via Facebook Messenger.";
  const expected = "Ticket is automatically created with correct requester/Facebook profile, correct source/channel, and unique Ticket ID.";
  sheet.addRow(["FBM-01", "Facebook Message", "Create a ticket", "Customer", "Connected testing page", "", steps, expected]);
  const bytes = Buffer.from(await workbook.xlsx.writeBuffer());
  const { cases: [imported] } = await prepareCaseWorkbookFromExcel(bytes, "raw.xlsx", bytes.length);
  assert.ok(imported);
  const item = { id: "1", current_version: 1, case_key: imported.key, retired: false, content: imported.content };
  const prepare = () => prepareLibraryCases([item], undefined, undefined, { deterministicOnly: true });
  const [missing] = await prepare();
  assert.deepEqual(missing?.browserQuestions?.map(q => q.field), ["URL", "Zendesk URL"]);
  const environmentId = "11111111-1111-1111-1111-111111111111";
  const check = { ...item, id: "2", case_key: "FBM-02", content: {
    ...item.content, steps: "1. Agent opens ticket.\n2. Agent checks left panel fields.",
    expected: "Brand should be Bank Islam.",
  } };
  const input = {
    postUrl: "", messengerUrl: "https://www.messenger.com/t/123", zendeskUrl: "example",
    messages: { "1": "I need help." }, sources: { "2": item.case_key },
    overrides: { "1": { url: "https://www.messenger.com/t/456" } },
  };
  const updates = buildSocialUpdates([item, check], input, environmentId);
  const configured = [item, check].map(entry => ({ ...entry, content: parseCaseContent(updates.get(entry.id)) }));
  const [creator, linked] = configured;
  assert.ok(creator && linked);
  assert.equal(applySocialSetup(creator.content).testData, item.content.testData);
  assert.equal(socialPlan(creator.content, environmentId)?.data.get("url"), "https://www.facebook.com/messages/t/456");
  assert.equal(socialPlan(linked.content, environmentId)?.data.get("social source case"), item.case_key);
  assert.equal(buildSocialUpdates(configured, input, environmentId).size, 0);
  const results = await prepareLibraryCases(configured, undefined, undefined, { deterministicOnly: true, environmentId });
  assert.deepEqual(results.map(result => result.status), ["READY", "READY"]);
  assert.throws(() => buildSocialUpdates([item, { ...item, id: "3", case_key: "FBM-03" }], {
    ...input, messages: { ...input.messages, "3": "Another request." },
  }, environmentId), /shares a ticket reference/);

  let data = writeBrowserAuthoringAnswer("", "URL", "https://www.messenger.com/t/123");
  data = writeBrowserAuthoringAnswer(data, "Message text", "I need help.");
  item.content.testData = writeBrowserAuthoringAnswer(data, "Zendesk URL", "example");
  const [ready] = await prepare();
  assert.equal(ready?.status, "READY");
  assert.equal(ready.rewritten, true);
  assert.equal(item.content.steps, steps);
  assert.equal(item.content.expected, expected);
  const { instructions: [plan] } = await convertPipelineData({ cases: [{
    sourceSheet: "Facebook", sourceRow: 2, testCaseId: imported.key, classification: "READY_FOR_PLANNING",
    testSteps: item.content.steps, expectedOutput: item.content.expected, testData: item.content.testData,
    channel: item.content.channel ?? null,
  }] }, undefined, undefined, undefined, { deterministicOnly: true });
  assert.equal(plan?.sourceTestSteps, steps);
  const action = plan?.actions[1];
  assert.equal(action?.type, "socialTicket");
  assert.equal(action.operation, "Send Messenger message");
  assert.equal(action.data.url, "https://www.facebook.com/messages/t/123");
  assert.ok(ready.actions?.[1]?.includes(action.message));
  assert.ok(action.message.includes("{{QA_RUN_ID}}"));
  assert.ok(action.searchUrl.includes("example.zendesk.com"));
  assert.deepEqual(ready.assertions, ["New ticket = 1", "Requester = Test customer", "Channel = Facebook Messenger"]);
  item.content.testData = data;
  assert.equal((await prepare())[0]?.status, "NEEDS_CLARIFICATION");
});

test("social authoring preserves additional actions and rejects conflicting destinations and search references", () => {
  const source = {
    testSteps: "1. Navigate to https://www.messenger.com/t/123\n2. Message via Facebook Messenger.",
    expectedOutput: "A new Zendesk ticket is created.",
    testData: "URL: https://www.messenger.com/t/456\nMessage text: Hello.\nZendesk URL: https://example.zendesk.com",
  };
  assert.deepEqual(resolveBrowserAuthoring(source).questions.map(q => q.field), ["URL"]);
  const search = "https://example.zendesk.com/api/v2/search.json?query=type%3Aticket%20comment%3A%22ABC123%22";
  const data = source.testData.replace("456", "123") + "\nZendesk search: " + search;
  assert.deepEqual(resolveBrowserAuthoring({ ...source, testData: data }).questions.map(q => q.field), ["Zendesk search"]);
  const extra = resolveBrowserAuthoring({ ...source, testSteps: source.testSteps + "\n3. Click the Save button." });
  assert.match(extra.testSteps, /Save/);
  assert.doesNotMatch(extra.testSteps, /Zendesk social:/);
  const read = resolveBrowserAuthoring({
    channel: "Facebook Message", testSteps: "1. Check the Brand field in the left panel.",
    expectedOutput: "Brand should be Bank Islam.",
    testData: "Message text: Hello ABC123\nZendesk search: " + search,
  });
  assert.deepEqual(read.questions, []);
  assert.match(read.testSteps, /Find social ticket/);
  assert.equal(read.expectedOutput, "Zendesk social check: Brand = Bank Islam");
});
test("plain browser actions with named controls compile in strict mode without AI", async () => {
  const steps = "1. Navigate to https://example.test/\n2. Click on the Save button.";
  const { instructions: [item] } = await convertPipelineData({ cases: [{
    sourceSheet: "Cases", sourceRow: 2, testCaseId: "SAVE", channel: "Browser",
    testScenario: "Save changes", preCondition: "A form is open", classification: "READY_FOR_PLANNING",
    testSteps: steps, expectedOutput: 'Verify that the text "Saved" is displayed.',
  }] }, undefined, undefined, undefined, { deterministicOnly: true, browserMode: "strict" });
  assert.equal(item?.status, "READY");
  assert.equal(item.sourceTestSteps, steps);
  const click = item.actions[1];
  assert.equal(click?.type, "click");
  assert.equal(click.locator.name, "Save");
  assert.equal(item.assertions[0]?.type, "visible");
});
