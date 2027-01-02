import test from "node:test";
import assert from "node:assert/strict";
import { mapTestCaseDeterministically } from "../utils/deterministic.mapper.js";
import { convertPipelineData } from "../processors/conversion.processor.js";
import { normalizePlannerOutput } from "../ai/planner.js";

const baseCase = {
  sourceSheet: "Regression",
  sourceRow: 2,
  testCaseId: "TC-HYBRID-001",
  channel: "Email",
  actorRole: "Agent",
  testScenario: "Submit a login form",
  preCondition: "The login page is available",
  testData: "Email: qa@example.com; Password: Pass123!",
  testSteps: [
    "1. Navigate to https://example.test/login",
    "2. Enter qa@example.com into Email field",
    "3. Click the \"Login\" button",
  ].join("\n"),
  expectedOutput: "The confirmation message \"Welcome\" is displayed.",
  classification: "READY_FOR_PLANNING" as const,
};

function pipelineInput(testCase: typeof baseCase) {
  return { inputFile: "regression.pipeline.json", cases: [testCase] };
}

test("maps a fully recognized browser case without invoking AI", async () => {
  const previousMode = process.env.CONVERSION_AI_MODE;
  process.env.CONVERSION_AI_MODE = "assisted";
  let aiCalls = 0;
  try {
    const result = await convertPipelineData(
      pipelineInput(baseCase),
      undefined,
      undefined,
      async () => {
        aiCalls += 1;
        throw new Error("AI should not be called for a fully deterministic case.");
      },
    );

    assert.equal(aiCalls, 0);
    assert.equal(result.instructions[0]?.status, "READY");
    assert.equal(result.report.aiUsage.aiCalls, 0);
    assert.equal(result.report.aiUsage.deterministicCases, 1);
    assert.equal(result.report.aiUsage.aiAssistedCases, 0);
    assert.equal(result.instructions[0]?.actions.length, 3);
    assert.equal(result.instructions[0]?.assertions.length, 1);
  } finally {
    if (previousMode === undefined) delete process.env.CONVERSION_AI_MODE;
    else process.env.CONVERSION_AI_MODE = previousMode;
  }
});

test("sends only unresolved steps to AI and retains deterministic actions", async () => {
  const previousMode = process.env.CONVERSION_AI_MODE;
  process.env.CONVERSION_AI_MODE = "assisted";
  const mixedCase = {
    ...baseCase,
    channel: "WebRTC",
    expectedOutput: "The bot confirms the account activation after the check.",
    testSteps: [
      "1. Click the \"Continue\" button",
      "2. Verify the account is activated in the customer system",
    ].join("\n"),
  };
  let capturedInput: Record<string, unknown> | undefined;
  try {
    const result = await convertPipelineData(
      pipelineInput(mixedCase),
      undefined,
      undefined,
      async (input) => {
        capturedInput = input as unknown as Record<string, unknown>;
        return normalizePlannerOutput({
          actions: [{
            type: "waitFor",
            locator: { strategy: "text", value: "Account activated", exact: true },
            state: "visible",
            description: "Wait for the account activation indicator.",
            sourceStep: "2. Verify the account is activated in the customer system",
          }],
          assertions: [],
          verificationRequirements: [],
          unmappableSteps: [],
          clarificationQuestions: [],
          notes: [],
        }, "Email");
      },
    );

    if (!capturedInput) assert.fail("AI fallback was not invoked.");
    assert.equal(capturedInput.testSteps, "2. Verify the account is activated in the customer system");
    assert.equal(capturedInput.expectedOutput, "The bot confirms the account activation after the check.");
    assert.equal(result.report.aiUsage.aiCalls, 1);
    assert.equal(result.report.aiUsage.aiAssistedSteps, 1);
    assert.equal(result.report.aiUsage.aiAssistedExpectedOutputs, 1);
    assert.equal(result.instructions[0]?.actions.length, 2);
    assert.equal(result.instructions[0]?.actions[0]?.type, "click");
    assert.equal(result.instructions[0]?.actions[1]?.type, "waitFor");
  } finally {
    if (previousMode === undefined) delete process.env.CONVERSION_AI_MODE;
    else process.env.CONVERSION_AI_MODE = previousMode;
  }
});

test("AI-disabled mode never invokes the planner and leaves unresolved work for clarification", async () => {
  const previousMode = process.env.CONVERSION_AI_MODE;
  process.env.CONVERSION_AI_MODE = "disabled";
  let aiCalls = 0;
  const incompleteCase = {
    ...baseCase,
    testSteps: "1. Perform the account eligibility check",
    expectedOutput: "The account is eligible and no warning is displayed.",
  };
  try {
    const result = await convertPipelineData(
      pipelineInput(incompleteCase),
      undefined,
      undefined,
      async () => {
        aiCalls += 1;
        throw new Error("AI must remain disabled.");
      },
    );

    assert.equal(aiCalls, 0);
    assert.equal(result.report.aiUsage.aiMode, "DISABLED");
    assert.equal(result.report.aiUsage.aiCalls, 0);
    assert.equal(result.instructions[0]?.status, "NEEDS_CLARIFICATION");
    assert.equal(result.instructions[0]?.unmappableSteps.length, 1);
  } finally {
    if (previousMode === undefined) delete process.env.CONVERSION_AI_MODE;
    else process.env.CONVERSION_AI_MODE = previousMode;
  }
});

test("does not convert negative expected outcomes into positive deterministic assertions", () => {
  const result = mapTestCaseDeterministically({
    ...baseCase,
    expectedOutput: "The error message \"Invalid login\" should not be displayed.",
  });

  assert.equal(result.expectedOutputMapped, false);
  assert.equal(result.assertions.length, 0);
});

test("routes backend and compound expected outcomes away from simple deterministic assertions", () => {
  const backend = mapTestCaseDeterministically({
    ...baseCase,
    expectedOutput: "The bot replies with \"Your request is recorded\" and a Zendesk ticket is created.",
  });
  assert.equal(backend.expectedOutputMapped, false);
  assert.equal(backend.assertions.length, 0);
});

test("handles recognizable Zendesk Email workflows deterministically and records missing inputs", async () => {
  const previousMode = process.env.CONVERSION_AI_MODE;
  process.env.CONVERSION_AI_MODE = "assisted";
  const emailCase = {
    ...baseCase,
    testSteps: [
      "1. In Zendesk instance, go to Support in the upper-left corner.",
      "2. Click + sign to add a new ticket.",
      "3. Enter Subject",
      "4. Apply macro.",
      "5. Click on Selecting Case Type & SSC > Request.",
      "6. Select Account Deletion (Zuki) > 2W",
      "7. Review the fields displayed after selecting the Case Type and SSC.",
      "- Form: Copy of Case Type - Request",
      "- Tags: auto_in_work",
      "8. Complete any fields shown as required.",
      "9. Add an Internal Note.",
      "10. Submit the ticket as In work.",
      "11. Click take it.",
      "12. Click Event logs and review the ticket events.",
      "13. Check if the SLA is correct.",
    ].join("\n"),
    expectedOutput: "The 2W macro can be applied to the Email ticket. Case Type is saved as Request and SSC is saved as Account Deletion (Zuki). The ticket is taken/assigned to the agent, the Internal Note is retained, and the ticket is submitted in Inwork status. Any ticket form, field, tag, routing, notification, or other value populated by the macro must match the approved 2W configuration. Exact macro-populated values not stated in the SOW are To be confirmed.",
  };
  try {
    const result = await convertPipelineData(
      pipelineInput(emailCase),
      undefined,
      undefined,
      async () => {
        assert.fail("AI should not be needed for recognized Zendesk actions and explicit clarification items.");
      },
    );

    assert.equal(result.report.aiUsage.aiCalls, 0);
    assert.equal(result.report.aiUsage.deterministicReviewCases, 1);
    assert.equal(result.instructions[0]?.status, "NEEDS_CLARIFICATION");
    assert.ok(result.instructions[0]?.actions.some((action) => action.type === "click"));
    assert.ok(result.instructions[0]?.assertions.some((assertion) => assertion.type === "value" && assertion.expected === "Request"));
    assert.ok(result.instructions[0]?.clarificationQuestions.some((question) => question.includes("Subject")));
    assert.ok(result.instructions[0]?.clarificationQuestions.some((question) => question.includes("Internal Note")));
  } finally {
    if (previousMode === undefined) delete process.env.CONVERSION_AI_MODE;
    else process.env.CONVERSION_AI_MODE = previousMode;
  }
});

test("calls AI for an unresolved expected outcome without resending deterministically mapped steps", async () => {
  const previousMode = process.env.CONVERSION_AI_MODE;
  process.env.CONVERSION_AI_MODE = "assisted";
  const caseWithUnclearOutcome = {
    ...baseCase,
    expectedOutput: "The account is in good standing after the workflow completes.",
  };
  let capturedInput: Record<string, unknown> | undefined;
  try {
    const result = await convertPipelineData(
      pipelineInput(caseWithUnclearOutcome),
      undefined,
      undefined,
      async (input) => {
        capturedInput = input as unknown as Record<string, unknown>;
        return normalizePlannerOutput({
          actions: [],
          assertions: [],
          verificationRequirements: [],
          unmappableSteps: [],
          clarificationQuestions: ["Please specify the authoritative account status evidence."],
          notes: [],
        }, "Email");
      },
    );

    if (!capturedInput) assert.fail("AI fallback was not invoked for the unresolved expected outcome.");
    assert.equal(capturedInput.testSteps, "");
    assert.equal(capturedInput.expectedOutput, caseWithUnclearOutcome.expectedOutput);
    assert.equal(result.report.aiUsage.aiCalls, 1);
    assert.equal(result.report.aiUsage.aiAssistedSteps, 0);
    assert.equal(result.report.aiUsage.aiAssistedExpectedOutputs, 1);
  } finally {
    if (previousMode === undefined) delete process.env.CONVERSION_AI_MODE;
    else process.env.CONVERSION_AI_MODE = previousMode;
  }
});

test("blocks an unresolved step that the AI planner fails to map or classify", async () => {
  const previousMode = process.env.CONVERSION_AI_MODE;
  process.env.CONVERSION_AI_MODE = "assisted";
  const multiUnresolvedCase = {
    ...baseCase,
    channel: "WebRTC",
    expectedOutput: "The bot confirms the account activation after the check.",
    testSteps: [
      "1. Click the \"Continue\" button",
      "2. Verify the account is activated in the customer system",
      "3. Confirm the account is ready for use",
    ].join("\n"),
  };
  try {
    const result = await convertPipelineData(
      pipelineInput(multiUnresolvedCase),
      undefined,
      undefined,
      async () => normalizePlannerOutput({
        actions: [{
          type: "waitFor",
          locator: { strategy: "text", value: "Account activated", exact: true },
          state: "visible",
          description: "Wait for the account activation indicator.",
          sourceStep: "2. Verify the account is activated in the customer system",
        }],
        assertions: [],
        verificationRequirements: [],
        unmappableSteps: [],
        clarificationQuestions: [],
        notes: [],
      }, "WebRTC"),
    );

    assert.equal(result.instructions[0]?.status, "NEEDS_CLARIFICATION");
    assert.ok(result.instructions[0]?.unmappableSteps.some((item) => item.step.includes("Confirm the account is ready for use")));
    assert.ok(result.instructions[0]?.clarificationQuestions.some((question) => question.includes("Confirm the account is ready for use")));
  } finally {
    if (previousMode === undefined) delete process.env.CONVERSION_AI_MODE;
    else process.env.CONVERSION_AI_MODE = previousMode;
  }
});
