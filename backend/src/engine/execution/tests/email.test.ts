import test from "node:test";
import assert from "node:assert/strict";
import nodemailer from "nodemailer";
import { mapStrictBrowserCase } from "../../conversion/utils/strict-browser.registry.ts";
import { mapTestCaseDeterministically } from "../../conversion/utils/deterministic.mapper.ts";
import { normalizePlannerOutput } from "../../conversion/ai/planner.ts";
import {
  buildReplyReferences,
  buildReplySubject,
  EmailRecipientBlockedError,
  evaluateEmailReplyAssertion,
  isEmailRecipientAllowed,
  matchesRecentEmailCriteria,
  normalizeSubjectForMatch,
  readEmailConfigFromEnv,
  replyToEmailViaSmtp,
} from "../email.ts";
import { preflight, runBrowserCases, type InstructionCase, type RunnerOptions } from "../runner.ts";
import { substituteRuntimeTokensInCase } from "../ticket-chaining.ts";
import { convertPipelineData } from "../../conversion/processors/conversion.processor.ts";
import { parseAsyncVerificationConfig, resolveEmailTopicCheck } from "../../qa/async-verification.ts";
import { createAsyncAdapterRegistry } from "../async-verification-runner.ts";

test("REG-S5-010 through 012 require correlated Zendesk topic evidence before passing", async t => {
  const topics = ["Credit Card", "Financing", "Mobile"];
  const cases = topics.map((topic, i) => ({
    sourceSheet: "QA", sourceRow: i + 2, testCaseId: "REG-S5-01" + i, channel: "Web",
    actorRole: "Customer / Agent", testScenario: topic, preCondition: null,
    testData: "TO: support@example.test\nSUBJECT: QA " + topic + "\nBODY: Test question",
    testSteps: "1. Send email using Test Data", classification: "READY_FOR_PLANNING",
    expectedOutput: "Ticket is created from email and classified under Topic containing " + topic + ".",
  }));
  const caseValidation = new Map(cases.map(row => [row.testCaseId, {
    title: row.testScenario, steps: row.testSteps, expected: row.expectedOutput, testData: row.testData,
    method: "exact" as const, assertionMethods: {}, draft: false, precondition: "",
    asyncVerification: parseAsyncVerificationConfig({
      source: "zendesk_classification", target: "ticket_topic", expectedField: "assigned_topic",
      expectedState: "FCR - " + (row.testScenario === "Mobile" ? "BIMB Mobile" : row.testScenario),
      match: "contains", pendingStates: ["pending", "classifying"], maxAttempts: 1, maxWaitMs: 1000, pollIntervalMs: 100,
    }),
  }]));
  const convert = (input: typeof cases) => convertPipelineData({ cases: input }, undefined, undefined, undefined,
    { browserMode: "strict", deterministicOnly: true, caseValidation });
  const { instructions } = await convert(cases);
  assert.equal(instructions.length, 3);
  for (const item of instructions) assert.equal(item.status, "READY", JSON.stringify(item));
  const mismatch = await convert([{ ...cases[0]!, expectedOutput: cases[1]!.expectedOutput }]);
  assert.equal(mismatch.instructions[0]?.status, "NEEDS_CLARIFICATION");
  const subjects: string[] = [];
  t.mock.method(nodemailer, "createTransport", () => ({
    async sendMail(mail: { subject: string }) { subjects.push(mail.subject); return { messageId: "local" }; },
    close() {},
  }));
  const emailConfig = readEmailConfigFromEnv({ QA_EMAIL_USER: "sender@example.test", QA_EMAIL_PASS: "fixture" });
  assert.ok(emailConfig);
  const options: RunnerOptions = { origins: new Set(), timeout: 1000, assertionTimeout: 1000, headless: true,
    captureText: false, allowRepeat: true, emailConfig, allowedEmailRecipients: "@example.test", caseValidation };
  assert.match(preflight(instructions[0]!, options) ?? "", /Connect Zendesk/);
  const results = await runBrowserCases(instructions, { ...options, asyncAdapters: createAsyncAdapterRegistry([{
    source: "zendesk_classification", readOnly: true,
    async probe(ctx) {
      assert.ok(ctx.correlationId && subjects.at(-1)?.includes(ctx.correlationId));
      const value = [
        "FCR::Credit Card ::Credit card fees and charges",
        "FCR::Financing::Apply for financing",
        "FCR::ASNB::ASNB funds on BIMB Web and Mobile",
      ][subjects.length - 1]!;
      return { kind: "observed", recordId: ctx.correlationId, value, state: value };
    },
  }]) });
  assert.equal(subjects.length, 3, results.map(r => r.remarks).join(" "));
  for (const result of results) assert.equal(result.status, "PASS", result.remarks);
  const mobile = caseValidation.get("REG-S5-012")!;
  assert.equal(mobile.asyncVerification.expectedState, "FCR - BIMB Mobile");
  assert.equal(resolveEmailTopicCheck(mobile.expected, { ...mobile.asyncVerification, match: "exact" })?.expectedState, "FCR - BIMB Mobile");
  const [wrong] = await runBrowserCases([instructions[2]!], { ...options, asyncAdapters: createAsyncAdapterRegistry([{
    source: "zendesk_classification", readOnly: true,
    async probe(ctx) {
      return { kind: "observed", recordId: ctx.correlationId, value: "FCR::ASNB::ASNB funds on BIMB Web" };
    },
  }]) });
  assert.equal(wrong?.status, "FAIL", wrong?.remarks);
});

test("maps Send email using Test Data + Wait for email reply + Email reply contains deterministically", () => {
  const testData = [
    "TO: support-staging@bankislam.com.my",
    "SUBJECT: Pertanyaan Akaun Simpanan {{QA_RUN_ID}}",
    "BODY: Selamat sejahtera, saya ingin membuat pertanyaan mengenai status akaun simpanan Bank Islam saya.",
  ].join("\n");
  const testSteps = [
    "1. Send email using Test Data",
    "2. Wait for email reply",
  ].join("\n");
  const expectedOutput = 'Email reply contains "Terima kasih"';

  const strict = mapStrictBrowserCase({ testData, testSteps, expectedOutput });
  assert.equal(strict.clarificationQuestions.length, 0);
  assert.equal(strict.actions.length, 2);
  assert.equal(strict.actions[0]?.type, "sendEmail");
  assert.equal(strict.actions[1]?.type, "waitForEmailReply");
  assert.equal(strict.assertions.length, 1);
  assert.equal(strict.assertions[0]?.type, "emailReply");

  const det = mapTestCaseDeterministically({
    sourceSheet: "Regression Scripts",
    sourceRow: 4,
    testCaseId: "REG-S1-3-001",
    channel: "Email",
    actorRole: "Customer",
    testScenario: "Bilingual auto-acknowledgement",
    preCondition: "language set as Malay",
    testData,
    testSteps,
    expectedOutput,
    classification: "READY_FOR_PLANNING",
  });
  assert.equal(det.unresolvedSteps.length, 0);
  assert.equal(det.clarificationQuestions.length, 0);
  const normalized = normalizePlannerOutput(
    {
      actions: det.actions,
      assertions: det.assertions,
      verificationRequirements: [],
      unmappableSteps: [],
      clarificationQuestions: [],
      notes: [],
    },
    "Email",
  );
  assert.deepEqual(
    normalized.actions.map((a) => a.type),
    ["sendEmail", "waitForEmailReply"],
  );
  assert.equal(normalized.assertions[0]?.type, "emailReply");

  // Verify preflight requires Email connection and succeeds when configured
  const plan: InstructionCase = {
    testCaseId: "REG-S1-3-001",
    sourceSheet: "Regression Scripts",
    sourceRow: 4,
    channel: "Email",
    actorRole: "Customer",
    scenario: "Bilingual auto-acknowledgement",
    preCondition: "language set as Malay",
    sourceTestSteps: testSteps,
    executionProfile: { mode: "browser", conversationTransport: null },
    status: "READY",
    actions: normalized.actions,
    assertions: normalized.assertions,
    verificationRequirements: [],
    unmappableSteps: [],
    clarificationQuestions: [],
    notes: [],
    defaultAssertionApplied: false,
    requiredAdapters: ["playwright"],
  };

  const baseOptions: RunnerOptions = {
    origins: new Set(),
    timeout: 5000,
    assertionTimeout: 5000,
    headless: true,
    captureText: false,
    allowRepeat: true,
  };
  assert.match(preflight(plan, baseOptions) ?? "", /Connections → Email/);

  const emailConfig = readEmailConfigFromEnv({
    QA_EMAIL_USER: "qa.tester@gmail.com",
    QA_EMAIL_PASS: "abcd efgh ijkl mnop",
  });
  assert.ok(emailConfig);
  assert.equal(emailConfig.smtpHost, "smtp.gmail.com");
  assert.equal(emailConfig.imapHost, "imap.gmail.com");
  assert.equal(preflight(plan, { ...baseOptions, emailConfig }), null);

  // Verify QA_RUN_ID runtime token substitution on sendEmail & waitForEmailReply
  const substituted = substituteRuntimeTokensInCase(plan, { runId: "QA-9F8E7D" });
  assert.equal(
    (substituted.actions[0] as { subject?: string }).subject,
    "Pertanyaan Akaun Simpanan QA-9F8E7D",
  );
  assert.equal(
    (substituted.actions[1] as { subject?: string }).subject,
    "Pertanyaan Akaun Simpanan QA-9F8E7D",
  );
});

test("evaluates email reply assertions, subject normalization, and recipient allowlist", () => {
  assert.equal(normalizeSubjectForMatch("Re: Fwd: Pertanyaan Akaun"), "pertanyaan akaun");
  assert.equal(isEmailRecipientAllowed("support@bankislam.com.my", "@bankislam.com.my"), true);
  assert.equal(isEmailRecipientAllowed("other@example.com", "@bankislam.com.my"), false);

  const pass = evaluateEmailReplyAssertion(
    {
      from: "contactcenter@bankislam.com.my",
      subject: "Re: Pertanyaan Akaun Simpanan QA-9F8E7D",
      text: "Terima kasih kerana menghubungi Bank Islam Malaysia Berhad.",
      receivedAt: new Date().toISOString(),
    },
    {
      type: "emailReply",
      expected: "Terima kasih",
      match: "contains",
      description: 'Verify email reply contains "Terima kasih".',
    },
  );
  assert.equal(pass.passed, true);

  const fail = evaluateEmailReplyAssertion(
    {
      from: "contactcenter@bankislam.com.my",
      subject: "Re: Pertanyaan Akaun",
      text: "Thank you for contacting us.",
      receivedAt: new Date().toISOString(),
    },
    {
      type: "emailReply",
      expected: "Terima kasih",
      match: "contains",
      description: 'Verify email reply contains "Terima kasih".',
    },
  );
  assert.equal(fail.passed, false);
});

test("email-only execution stops after one SMTP attempt when the check fails or delivery is uncertain", async t => {
  let sends = 0;
  let disconnect = false;
  t.mock.method(nodemailer, "createTransport", () => ({
    async sendMail() {
      sends += 1;
      if (disconnect) throw new Error("SMTP connection timed out");
      return { messageId: "local-fixture" };
    },
    close() {},
  }));
  const plan: InstructionCase = {
    testCaseId: "EMAIL-ONLY-RETRY", sourceSheet: "QA", sourceRow: 2, channel: "Email", actorRole: "Customer",
    scenario: "Send an email and check its reply", preCondition: null, sourceTestSteps: "Send email using Test Data",
    executionProfile: { mode: "browser", conversationTransport: null }, status: "READY",
    actions: [{
      type: "sendEmail", to: "recipient@example.test", subject: "Fixture subject", body: "Fixture body",
      description: "Send email", sourceStep: "Send email using Test Data", mappingSource: "DETERMINISTIC",
    }],
    assertions: [{
      type: "emailReply", expected: "Thank you", match: "contains", description: "Verify reply", mappingSource: "DETERMINISTIC",
    }],
    verificationRequirements: [], unmappableSteps: [], clarificationQuestions: [], notes: [],
    defaultAssertionApplied: false, requiredAdapters: ["playwright"],
  };
  const emailConfig = readEmailConfigFromEnv({ QA_EMAIL_USER: "sender@example.test", QA_EMAIL_PASS: "fixture" });
  assert.ok(emailConfig);
  const options: RunnerOptions = {
    origins: new Set(), timeout: 1000, assertionTimeout: 1000, headless: true, captureText: false,
    allowRepeat: true, emailConfig, allowedEmailRecipients: "@example.test",
  };
  const [failed] = await runBrowserCases([plan], options);
  assert.equal(sends, 1, failed?.remarks);
  assert.equal(failed?.status, "FAIL");
  assert.equal(failed?.attempts.length, 1);
  assert.match(failed?.remarks ?? "", /Check whether the message was delivered before rerunning/);

  disconnect = true;
  const [interrupted] = await runBrowserCases([plan], options);
  assert.equal(sends, 2);
  assert.equal(interrupted?.status, "CANNOT RUN");
  assert.equal(interrupted?.attempts.length, 1);
  assert.equal(interrupted?.attempts[0]?.transientError, true);
  assert.match(interrupted?.remarks ?? "", /Automatic retry stopped/);
});

test("maps Reply to email syntaxes deterministically and substitutes runtime tokens", () => {
  const testData = [
    "TICKET_ID: {{QA_TICKET_ID}}",
    "SUBJECT: Pending Ticket {{QA_RUN_ID}}",
    "BODY: Here are my last 4 digits: 4829",
    "URL: https://bankislamsupport1796967976.zendesk.com/agent/tickets/{{QA_TICKET_ID}}",
  ].join("\n");
  const testSteps = [
    "1. Reply to email using Test Data",
    "2. Navigate to the URL in Test Data",
  ].join("\n");
  const expectedOutput = 'The text "Open" is visible';

  const strict = mapStrictBrowserCase({ testData, testSteps, expectedOutput });
  assert.equal(strict.clarificationQuestions.length, 0);
  assert.equal(strict.actions.length, 2);
  assert.equal(strict.actions[0]?.type, "replyToEmail");
  assert.equal(strict.actions[0]?.ticketId, "{{QA_TICKET_ID}}");
  assert.equal(strict.actions[0]?.subject, "Pending Ticket {{QA_RUN_ID}}");
  assert.equal(strict.actions[0]?.body, "Here are my last 4 digits: 4829");

  const inlineTicket = mapStrictBrowserCase({
    testData: "",
    testSteps: '1. Reply to email for ticket "482" with body "Confirming last 4 digits: 4829"',
    expectedOutput: 'Email reply contains "received"',
  });
  assert.equal(inlineTicket.clarificationQuestions.length, 0);
  assert.equal(inlineTicket.actions[0]?.type, "replyToEmail");
  assert.equal(inlineTicket.actions[0]?.ticketId, "482");

  const det = mapTestCaseDeterministically({
    sourceSheet: "Customer Care",
    sourceRow: 8,
    testCaseId: "REG-CC-007",
    channel: "Email",
    actorRole: "Customer",
    testScenario: "Customer replies while Pending and agent picks ticket back up",
    preCondition: "Ticket status is Pending",
    testData,
    testSteps,
    expectedOutput,
    classification: "READY_FOR_PLANNING",
  });
  assert.equal(det.unresolvedSteps.length, 0);
  assert.equal(det.clarificationQuestions.length, 0);

  const normalized = normalizePlannerOutput(
    {
      actions: det.actions,
      assertions: det.assertions,
      verificationRequirements: [],
      unmappableSteps: [],
      clarificationQuestions: [],
      notes: [],
    },
    "Email",
  );
  assert.deepEqual(
    normalized.actions.map((a) => a.type),
    ["replyToEmail", "navigate"],
  );

  const plan: InstructionCase = {
    testCaseId: "REG-CC-007",
    sourceSheet: "Customer Care",
    sourceRow: 8,
    channel: "Email",
    actorRole: "Customer",
    scenario: "Customer replies while Pending",
    preCondition: "Ticket status is Pending",
    sourceTestSteps: testSteps,
    executionProfile: { mode: "browser", conversationTransport: null },
    status: "READY",
    actions: normalized.actions,
    assertions: normalized.assertions,
    verificationRequirements: [],
    unmappableSteps: [],
    clarificationQuestions: [],
    notes: [],
    defaultAssertionApplied: false,
    requiredAdapters: ["playwright"],
  };

  const substituted = substituteRuntimeTokensInCase(plan, {
    runId: "QA-112233",
    ticketId: "482",
    ticketSubject: "Pending Ticket QA-112233",
  });
  assert.equal((substituted.actions[0] as { ticketId?: string }).ticketId, "482");
  assert.equal((substituted.actions[0] as { subject?: string }).subject, "Pending Ticket QA-112233");
  assert.equal(
    (substituted.actions[1] as { url?: string }).url,
    "https://bankislamsupport1796967976.zendesk.com/agent/tickets/482",
  );
});

test("replyToEmailViaSmtp builds Re: subject, In-Reply-To, References, and enforces allowlist", async (t) => {
  assert.equal(buildReplySubject("Test Subject"), "Re: Test Subject");
  assert.equal(buildReplySubject("Re: Test Subject"), "Re: Test Subject");
  assert.deepEqual(
    buildReplyReferences(["<msg-1@example.test>", "<msg-2@example.test>"], "<msg-2@example.test>"),
    ["<msg-1@example.test>", "<msg-2@example.test>"],
  );
  assert.deepEqual(
    buildReplyReferences(["<msg-1@example.test>"], "<msg-2@example.test>"),
    ["<msg-1@example.test>", "<msg-2@example.test>"],
  );

  const sentPayloads: Array<Record<string, unknown>> = [];
  t.mock.method(nodemailer, "createTransport", () => ({
    async sendMail(mail: Record<string, unknown>) {
      sentPayloads.push(mail);
      return { messageId: "<reply-3@sender.test>" };
    },
    close() {},
  }));

  const emailConfig = readEmailConfigFromEnv({
    QA_EMAIL_USER: "customer@example.test",
    QA_EMAIL_PASS: "fixture-pass",
  });
  assert.ok(emailConfig);

  let sendAttempted = false;
  const record = await replyToEmailViaSmtp(emailConfig, {
    ticketId: "482",
    body: "My card last 4 digits are 4829.",
    previousReply: {
      from: "BankIslam-SandBox <support@bankislamsupport1796967976.zendesk.com>",
      replyTo: "support+id482@bankislamsupport1796967976.zendesk.com",
      subject: "Re: [BankIslam-SandBox] Test Subject #482",
      text: "Please provide the last 4 digits of your card.",
      receivedAt: new Date().toISOString(),
      messageId: "<zd-2@zendesk.com>",
      references: ["<cust-1@example.test>"],
    },
    allowedRecipientsCsv: "@bankislamsupport1796967976.zendesk.com",
    onSendAttempt: () => { sendAttempted = true; },
  });

  assert.equal(sendAttempted, true);
  assert.equal(record.to, "support+id482@bankislamsupport1796967976.zendesk.com");
  assert.equal(record.subject, "Re: [BankIslam-SandBox] Test Subject #482");
  assert.equal(record.inReplyTo, "<zd-2@zendesk.com>");
  assert.equal(sentPayloads.length, 1);
  assert.equal(sentPayloads[0]?.inReplyTo, "<zd-2@zendesk.com>");
  assert.deepEqual(sentPayloads[0]?.references, ["<cust-1@example.test>", "<zd-2@zendesk.com>"]);
  assert.equal(sentPayloads[0]?.to, "support+id482@bankislamsupport1796967976.zendesk.com");

  await assert.rejects(
    () => replyToEmailViaSmtp(emailConfig, {
      ticketId: "482",
      body: "Should be blocked",
      previousReply: {
        from: "other@blocked.test",
        replyTo: "support+id482@blocked.test",
        subject: "Test #482",
        text: "Hello",
        receivedAt: new Date().toISOString(),
        messageId: "<zd-9@blocked.test>",
      },
      allowedRecipientsCsv: "@bankislamsupport1796967976.zendesk.com",
    }),
    EmailRecipientBlockedError,
  );
});

test("maps Check recent email syntaxes deterministically, substitutes tokens, and matches CSAT emails", () => {
  const testData = [
    "TICKET_ID: {{QA_TICKET_ID}}",
    "LOOKBACK_MINUTES: 45",
  ].join("\n");
  const testSteps = "1. Check recent email using Test Data";
  const expectedOutput = 'Recent email contains "How would you rate"';

  const strict = mapStrictBrowserCase({ testData, testSteps, expectedOutput });
  assert.equal(strict.clarificationQuestions.length, 0);
  assert.equal(strict.actions.length, 1);
  assert.equal(strict.actions[0]?.type, "checkRecentEmail");
  assert.equal(strict.actions[0]?.ticketId, "{{QA_TICKET_ID}}");
  assert.equal(strict.actions[0]?.lookbackMinutes, 45);
  assert.equal(strict.assertions[0]?.type, "emailReply");

  const inlineTicket = mapStrictBrowserCase({
    testData: "",
    testSteps: '1. Check recent email for ticket "595" containing "satisfaction"',
    expectedOutput: 'Recent email contains "How would you rate"',
  });
  assert.equal(inlineTicket.clarificationQuestions.length, 0);
  assert.equal(inlineTicket.actions[0]?.type, "checkRecentEmail");
  assert.equal(inlineTicket.actions[0]?.ticketId, "595");
  assert.equal(inlineTicket.actions[0]?.contains, "satisfaction");

  const det = mapTestCaseDeterministically({
    sourceSheet: "Customer Care",
    sourceRow: 6,
    testCaseId: "REG-CC-005",
    channel: "Email",
    actorRole: "Customer",
    testScenario: "Verify CSAT survey email was sent for closed ticket",
    preCondition: "Ticket #595 was closed",
    testData,
    testSteps,
    expectedOutput,
    classification: "READY_FOR_PLANNING",
  });
  assert.equal(det.unresolvedSteps.length, 0);
  assert.equal(det.clarificationQuestions.length, 0);

  const normalized = normalizePlannerOutput(
    {
      actions: det.actions,
      assertions: det.assertions,
      verificationRequirements: [],
      unmappableSteps: [],
      clarificationQuestions: [],
      notes: [],
    },
    "Email",
  );
  assert.deepEqual(
    normalized.actions.map((a) => a.type),
    ["checkRecentEmail"],
  );

  const plan: InstructionCase = {
    testCaseId: "REG-CC-005",
    sourceSheet: "Customer Care",
    sourceRow: 6,
    channel: "Email",
    actorRole: "Customer",
    scenario: "Verify CSAT survey email",
    preCondition: "Ticket #595 was closed",
    sourceTestSteps: testSteps,
    executionProfile: { mode: "browser", conversationTransport: null },
    status: "READY",
    actions: normalized.actions,
    assertions: normalized.assertions,
    verificationRequirements: [],
    unmappableSteps: [],
    clarificationQuestions: [],
    notes: [],
    defaultAssertionApplied: false,
    requiredAdapters: ["playwright"],
  };

  const substituted = substituteRuntimeTokensInCase(plan, {
    runId: "QA-555555",
    ticketId: "595",
  });
  assert.equal((substituted.actions[0] as { ticketId?: string }).ticketId, "595");

  const emailConfig = readEmailConfigFromEnv({
    QA_EMAIL_USER: "customer@example.test",
    QA_EMAIL_PASS: "fixture-pass",
  });
  assert.ok(emailConfig);
  assert.equal(
    preflight(substituted, {
      origins: new Set(),
      timeout: 5000,
      assertionTimeout: 5000,
      headless: true,
      captureText: false,
      allowRepeat: true,
      emailConfig,
    }),
    null,
  );

  // Verify preferredContains distinguishes a CSAT email from an older auto-ack on the same ticket
  const autoAck = {
    from: "BankIslam-SandBox <support@bankislamsupport1796967976.zendesk.com>",
    replyTo: "support+id595@bankislamsupport1796967976.zendesk.com",
    subject: "Re: [BankIslam-SandBox] Credit Card Inquiry",
    text: "Thank you for contacting Bank Islam. Your request #595 has been received.",
  };
  const csatSurvey = {
    from: "BankIslam-SandBox <support@bankislamsupport1796967976.zendesk.com>",
    replyTo: "support+id595@bankislamsupport1796967976.zendesk.com",
    subject: "How would you rate the support you received?",
    text: "We would love your feedback on ticket #595. Good, I'm satisfied / Bad, I'm unsatisfied.",
  };

  assert.deepEqual(
    matchesRecentEmailCriteria(autoAck, {
      ticketId: "595",
      preferredContains: ["How would you rate"],
    }),
    { matched: true, preferredMatched: false },
  );
  assert.deepEqual(
    matchesRecentEmailCriteria(csatSurvey, {
      ticketId: "595",
      preferredContains: ["How would you rate"],
    }),
    { matched: true, preferredMatched: true },
  );
});
