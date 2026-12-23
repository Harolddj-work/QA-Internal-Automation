import test from "node:test";
import assert from "node:assert/strict";
import nodemailer from "nodemailer";
import { mapStrictBrowserCase } from "../../conversion/utils/strict-browser.registry.ts";
import { mapTestCaseDeterministically } from "../../conversion/utils/deterministic.mapper.ts";
import { normalizePlannerOutput } from "../../conversion/ai/planner.ts";
import {
  evaluateEmailReplyAssertion,
  isEmailRecipientAllowed,
  normalizeSubjectForMatch,
  readEmailConfigFromEnv,
} from "../email.ts";
import { preflight, runBrowserCases, type InstructionCase, type RunnerOptions } from "../runner.ts";
import { substituteRuntimeTokensInCase } from "../ticket-chaining.ts";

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
