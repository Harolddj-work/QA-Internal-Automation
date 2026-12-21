import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ensureExpectedOutcomeCoverage, normalizePlannerOutput, PlannerOutputError } from "../ai/planner.js";
import { convertPipelineData } from "../processors/conversion.processor.js";
import { mapTestCaseDeterministically } from "../utils/deterministic.mapper.js";
import { writeConversionOutputs } from "../outputs/instruction.compiler.js";

const baseCase = {
  sourceSheet: "Regression",
  sourceRow: 2,
  testCaseId: "TC-SECTION2-001",
  channel: "Email",
  actorRole: "Agent",
  testScenario: "Submit a login form",
  preCondition: "The login page is available",
  testData: "Email: qa@example.test",
  testSteps: [
    "1. Navigate to https://example.test/login",
    "2. Enter \"qa@example.test\" into \"Email\" field",
    "3. Click the \"Login\" button",
  ].join("\n"),
  expectedOutput: "The confirmation message \"Welcome\" is displayed.",
  classification: "READY_FOR_PLANNING" as const,
};

function inputFor(testCase: typeof baseCase | Record<string, unknown>) {
  return { inputFile: "section2-regression.pipeline.json", cases: [testCase] };
}

const plannerFields = {
  verificationRequirements: [],
  unmappableSteps: [],
  clarificationQuestions: [],
  notes: [],
};

test("a read-only ticket view does not require evidence of ticket creation", () => {
  const manualQuestion = "What evidence shows that no ticket was modified?";
  const result: Record<string, unknown> = { clarificationQuestions: [manualQuestion] };
  const readOnlyOutcome = "The selected view heading and ticket list are displayed. No ticket is opened, created, modified or submitted.";

  ensureExpectedOutcomeCoverage(readOnlyOutcome, result);

  assert.deepEqual(result.verificationRequirements, []);
  assert.deepEqual(result.clarificationQuestions, [manualQuestion]);

  const creationResult: Record<string, unknown> = {};
  ensureExpectedOutcomeCoverage(`${readOnlyOutcome} An assistance ticket is created for a separate interaction.`, creationResult);
  assert.deepEqual(
    (creationResult.verificationRequirements as Array<{ capability: string }>).map(requirement => requirement.capability),
    ["ticket_exists"],
  );
});

test("all deterministic outputs carry deterministic provenance and complete source traceability", async () => {
  const previousMode = process.env.CONVERSION_AI_MODE;
  process.env.CONVERSION_AI_MODE = "assisted";
  try {
    const result = await convertPipelineData(inputFor(baseCase));
    const item = result.instructions[0]!;
    assert.equal(item.status, "READY");
    assert.ok(item.actions.every((action) => action.mappingSource === "DETERMINISTIC"));
    assert.ok(item.actions.every((action) => Boolean(action.sourceStep)));
    assert.ok(item.assertions.every((assertion) => assertion.mappingSource === "DETERMINISTIC"));
    assert.equal(result.report.aiUsage.aiPlannerInvocations, 0);
    assert.equal(result.report.aiUsage.aiGeneratedActions, 0);
    assert.equal(result.report.aiUsage.aiGeneratedAssertions, 0);
  } finally {
    if (previousMode === undefined) delete process.env.CONVERSION_AI_MODE;
    else process.env.CONVERSION_AI_MODE = previousMode;
  }
});

test("AI-generated outputs retain AI provenance and cannot reference already-mapped source steps", async () => {
  const previousMode = process.env.CONVERSION_AI_MODE;
  process.env.CONVERSION_AI_MODE = "assisted";
  const testCase = {
    ...baseCase,
    channel: "WebRTC",
    testSteps: "1. Click the \"Continue\" button\n2. Ask the bot to check the account status",
    expectedOutput: "The bot confirms that the account is active.",
  };
  try {
    const result = await convertPipelineData(inputFor(testCase), undefined, undefined, async () => normalizePlannerOutput({
      ...plannerFields,
      actions: [{
        type: "sendMessage",
        message: "Please check my account status.",
        transport: "webrtc",
        description: "Ask the bot to check the account status.",
        sourceStep: "2. Ask the bot to check the account status",
      }],
      assertions: [{
        type: "conversationBehavior",
        expectedBehavior: "The bot confirms that the account is active.",
        evaluator: "semantic",
        evidence: "conversation_transcript",
        passCriteria: ["The bot confirms that the account is active."],
        failCriteria: ["The bot does not confirm that the account is active."],
      }],
    }, "WebRTC"));

    const item = result.instructions[0]!;
    assert.equal(item.status, "READY");
    assert.equal(item.actions.length, 2);
    assert.equal(item.actions[0]?.mappingSource, "DETERMINISTIC");
    assert.equal(item.actions[1]?.mappingSource, "AI");
    assert.equal(item.assertions[0]?.mappingSource, "AI");
    assert.equal(result.report.aiUsage.aiPlannerInvocations, 1);
    assert.equal(result.report.aiUsage.aiGeneratedActions, 1);
    assert.equal(result.report.aiUsage.aiGeneratedAssertions, 1);
    assert.ok(!item.notes.some((note) => /generated 0 actions from 2 source steps/i.test(note)));
  } finally {
    if (previousMode === undefined) delete process.env.CONVERSION_AI_MODE;
    else process.env.CONVERSION_AI_MODE = previousMode;
  }
});

test("an AI action missing a required locator becomes NEEDS_CLARIFICATION, not INVALID", async () => {
  const previousMode = process.env.CONVERSION_AI_MODE;
  process.env.CONVERSION_AI_MODE = "assisted";
  const testCase = {
    ...baseCase,
    channel: "WebRTC",
    testSteps: "1. Click the account status control",
    expectedOutput: "The bot confirms that the account is active.",
  };
  try {
    const result = await convertPipelineData(inputFor(testCase), undefined, undefined, async () => normalizePlannerOutput({
      ...plannerFields,
      actions: [{ type: "click", description: "Click the account status control.", sourceStep: "1. Click the account status control" }],
      assertions: [{
        type: "conversationBehavior",
        expectedBehavior: "The bot confirms that the account is active.",
        evaluator: "semantic",
        evidence: "conversation_transcript",
        passCriteria: ["The bot confirms that the account is active."],
        failCriteria: ["The bot does not confirm that the account is active."],
      }],
    }, "WebRTC"));

    assert.equal(result.instructions[0]?.status, "NEEDS_CLARIFICATION");
    assert.equal(result.instructions[0]?.actions.length, 0);
    assert.equal(result.report.invalid, 0);
    assert.ok(result.instructions[0]?.clarificationQuestions.some((question) => /locator/i.test(question)));
  } finally {
    if (previousMode === undefined) delete process.env.CONVERSION_AI_MODE;
    else process.env.CONVERSION_AI_MODE = previousMode;
  }
});

test("an AI fill action without a source value becomes NEEDS_CLARIFICATION", async () => {
  const previousMode = process.env.CONVERSION_AI_MODE;
  process.env.CONVERSION_AI_MODE = "assisted";
  const testCase = {
    ...baseCase,
    channel: "WebRTC",
    testSteps: "1. Fill the account reference field",
    expectedOutput: "The bot confirms that the account is active.",
  };
  try {
    const result = await convertPipelineData(inputFor(testCase), undefined, undefined, async () => normalizePlannerOutput({
      ...plannerFields,
      actions: [{
        type: "fill",
        locator: { strategy: "label", value: "Account reference", exact: true },
        description: "Fill the account reference field.",
        sourceStep: "1. Fill the account reference field",
      }],
      assertions: [],
    }, "WebRTC"));
    assert.equal(result.instructions[0]?.status, "NEEDS_CLARIFICATION");
    assert.equal(result.instructions[0]?.actions.length, 0);
    assert.ok(result.instructions[0]?.clarificationQuestions.some((question) => /value from the source test data or step/i.test(question)));
    assert.equal(result.report.invalid, 0);
  } finally {
    if (previousMode === undefined) delete process.env.CONVERSION_AI_MODE;
    else process.env.CONVERSION_AI_MODE = previousMode;
  }
});

test("an AI assertion missing its locator becomes NEEDS_CLARIFICATION", async () => {
  const previousMode = process.env.CONVERSION_AI_MODE;
  process.env.CONVERSION_AI_MODE = "assisted";
  const testCase = {
    ...baseCase,
    channel: "WebRTC",
    testSteps: "1. Ask the bot to check the account status",
    expectedOutput: "The account status is displayed.",
  };
  try {
    const result = await convertPipelineData(inputFor(testCase), undefined, undefined, async () => normalizePlannerOutput({
      ...plannerFields,
      actions: [{
        type: "sendMessage", message: "Please check my account status.", transport: "webrtc",
        description: "Ask the bot to check the account status.", sourceStep: "1. Ask the bot to check the account status",
      }],
      assertions: [{ type: "visible", description: "Verify the account status is visible." }],
    }, "WebRTC"));
    assert.equal(result.instructions[0]?.status, "NEEDS_CLARIFICATION");
    assert.equal(result.instructions[0]?.assertions.length, 0);
    assert.ok(result.instructions[0]?.clarificationQuestions.some((question) => /complete locator/i.test(question)));
  } finally {
    if (previousMode === undefined) delete process.env.CONVERSION_AI_MODE;
    else process.env.CONVERSION_AI_MODE = previousMode;
  }
});

test("AI service failures are CONVERSION_ERROR and retain deterministic mappings", async () => {
  const previousMode = process.env.CONVERSION_AI_MODE;
  process.env.CONVERSION_AI_MODE = "assisted";
  const testCase = {
    ...baseCase,
    channel: "WebRTC",
    testSteps: "1. Click the \"Continue\" button\n2. Ask the bot to check the account status",
    expectedOutput: "The bot confirms that the account is active.",
  };
  try {
    const result = await convertPipelineData(inputFor(testCase), undefined, undefined, async () => {
      throw new Error("503 Service Unavailable");
    });
    assert.equal(result.instructions[0]?.status, "CONVERSION_ERROR");
    assert.equal(result.report.conversionErrors, 1);
    assert.equal(result.report.invalid, 0);
    assert.equal(result.instructions[0]?.actions[0]?.mappingSource, "DETERMINISTIC");
    assert.equal(result.report.aiUsage.aiPlannerInvocations, 1);
  } finally {
    if (previousMode === undefined) delete process.env.CONVERSION_AI_MODE;
    else process.env.CONVERSION_AI_MODE = previousMode;
  }
});

test("an AI action with an unprovided or already-mapped source step is rejected as invalid planner output", async () => {
  const previousMode = process.env.CONVERSION_AI_MODE;
  process.env.CONVERSION_AI_MODE = "assisted";
  const testCase = {
    ...baseCase,
    channel: "WebRTC",
    testSteps: "1. Click the \"Continue\" button\n2. Ask the bot to check the account status",
    expectedOutput: "The bot confirms that the account is active.",
  };
  try {
    const result = await convertPipelineData(inputFor(testCase), undefined, undefined, async () => normalizePlannerOutput({
      ...plannerFields,
      actions: [{
        type: "click",
        locator: { strategy: "text", value: "Continue", exact: true },
        description: "Click Continue.",
        sourceStep: "1. Click the \"Continue\" button",
      }],
      assertions: [],
    }, "WebRTC"));

    assert.equal(result.instructions[0]?.status, "INVALID");
    assert.equal(result.report.invalid, 1);
    assert.equal(result.report.conversionErrors, 0);
  } finally {
    if (previousMode === undefined) delete process.env.CONVERSION_AI_MODE;
    else process.env.CONVERSION_AI_MODE = previousMode;
  }
});

test("duplicate test case IDs within a worksheet are rejected, while IDs in separate worksheets are allowed", async () => {
  const duplicate = { ...baseCase, sourceRow: 3 };
  await assert.rejects(
    convertPipelineData({ cases: [baseCase, duplicate] }),
    /Duplicate testCaseId.*worksheet 'Regression'/,
  );

  const sameIdDifferentSheet = { ...baseCase, sourceSheet: "Another Sheet", sourceRow: 3 };
  const previousMode = process.env.CONVERSION_AI_MODE;
  process.env.CONVERSION_AI_MODE = "assisted";
  try {
    const result = await convertPipelineData({ cases: [baseCase, sameIdDifferentSheet] });
    assert.equal(result.instructions.length, 2);
  } finally {
    if (previousMode === undefined) delete process.env.CONVERSION_AI_MODE;
    else process.env.CONVERSION_AI_MODE = previousMode;
  }
});

test("every deterministic source step receives an explicit disposition", () => {
  const testCase = {
    ...baseCase,
    channel: "Email",
    testSteps: [
      "1. In Zendesk instance, go to Support in the upper-left corner.",
      "2. Enter Subject",
      "- Contact Number / Mobile Number*",
      "3. Review the fields displayed after selecting Case Type and SSC:",
      "- Form: Copy of Case Type - Request",
    ].join("\n"),
  };
  const mapping = mapTestCaseDeterministically(testCase);
  assert.equal(mapping.stepDispositions.length, mapping.stepCount);
  assert.ok(mapping.stepDispositions.some((step) => step.disposition === "NEEDS_CLARIFICATION"));
  assert.ok(mapping.stepDispositions.some((step) => step.disposition === "COVERED_BY_CLARIFICATION"));
  assert.ok(mapping.stepDispositions.some((step) => step.disposition === "CONTEXT_FOR_ASSERTIONS"));
  assert.ok(mapping.assertions.some((assertion) => assertion.mappingSource === "DETERMINISTIC"));
});

test("menu paths are mapped as ordered parent and child clicks", () => {
  const mapping = mapTestCaseDeterministically({
    ...baseCase,
    testSteps: "1. Click on Selecting Case Type & SSC > Request",
  });
  assert.equal(mapping.actions.length, 2);
  assert.equal(mapping.actions[0]?.locator && (mapping.actions[0].locator as Record<string, unknown>).value, "Selecting Case Type & SSC");
  assert.equal(mapping.actions[1]?.locator && (mapping.actions[1].locator as Record<string, unknown>).value, "Request");
});

test("output compiler writes only READY cases and rejects report/status mismatches", async () => {
  const previousMode = process.env.CONVERSION_AI_MODE;
  process.env.CONVERSION_AI_MODE = "assisted";
  const temporaryDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "section2-output-"));
  try {
    const converted = await convertPipelineData(inputFor(baseCase));
    const files = await writeConversionOutputs(temporaryDirectory, "regression", converted.instructions, converted.report);
    const instructionPayload = JSON.parse(await fs.readFile(files.instructionFile, "utf8")) as { testCases: Array<{ status: string }> };
    const clarificationPayload = JSON.parse(await fs.readFile(files.clarificationFile, "utf8")) as { testCases: Array<{ status: string }> };
    assert.equal(instructionPayload.testCases.length, 1);
    assert.ok(instructionPayload.testCases.every((item) => item.status === "READY"));
    assert.equal(clarificationPayload.testCases.length, 0);

    const mismatchedReport = { ...converted.report, convertedReady: 0 };
    await assert.rejects(
      writeConversionOutputs(temporaryDirectory, "bad", converted.instructions, mismatchedReport),
      /does not match actual output count/,
    );
  } finally {
    await fs.rm(temporaryDirectory, { recursive: true, force: true });
    if (previousMode === undefined) delete process.env.CONVERSION_AI_MODE;
    else process.env.CONVERSION_AI_MODE = previousMode;
  }
});

test("planner output must contain every required array and valid verification targets", () => {
  assert.throws(
    () => normalizePlannerOutput({
      actions: [], assertions: [], unmappableSteps: [], clarificationQuestions: [], notes: [],
    }, "Email"),
    PlannerOutputError,
  );
  assert.throws(
    () => normalizePlannerOutput({
      ...plannerFields,
      actions: [], assertions: [],
      verificationRequirements: [{
        target: "unknown_system", capability: "ticket_exists", description: "Check ticket",
        expectedOutcome: "Ticket exists", evidenceNeeded: "Ticket record", status: "NEEDS_CLARIFICATION",
        clarificationQuestion: "Which ticket?", blocking: true,
      }],
    }, "Email"),
    PlannerOutputError,
  );
});

test("malformed planner structure remains INVALID rather than being silently repaired", () => {
  assert.throws(
    () => normalizePlannerOutput({
      ...plannerFields,
      actions: [{ type: "madeUpAction", description: "Unknown" }],
      assertions: [],
    }, "Email"),
    PlannerOutputError,
  );
});
