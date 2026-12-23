import test from "node:test";
import assert from "node:assert/strict";
import { mapStrictBrowserCase } from "../../conversion/utils/strict-browser.registry.ts";
import { mapTestCaseDeterministically } from "../../conversion/utils/deterministic.mapper.ts";
import { normalizePlannerOutput } from "../../conversion/ai/planner.ts";
import {
  evaluateEmailReplyAssertion,
  isEmailRecipientAllowed,
  normalizeSubjectForMatch,
  readEmailConfigFromEnv,
} from "../email.ts";
import { preflight, type InstructionCase, type RunnerOptions } from "../runner.ts";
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
