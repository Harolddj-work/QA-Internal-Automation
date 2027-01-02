import test from "node:test";
import assert from "node:assert/strict";
import { normalizePlannerOutput } from "../ai/planner.ts";
import { mapTestCaseDeterministically } from "../utils/deterministic.mapper.ts";
import { validatePlan } from "../validators/instruction.validator.ts";
import { InstructionCaseSchema } from "../schemas/instruction.schema.js";
import { convertPipelineData } from "../processors/conversion.processor.js";

const emptyPlannerFields = {
  verificationRequirements: [],
  unmappableSteps: [],
  clarificationQuestions: [],
  notes: [],
};

test("normalizes action sourceStep metadata and supplies a safe description", () => {
  const sourceSteps = Array.from({ length: 10 }, (_, index) => `Click button ${index + 1}`);
  const plan = normalizePlannerOutput({
    ...emptyPlannerFields,
    actions: sourceSteps.map((sourceStep) => ({
      type: "click",
      locator: { strategy: "role", value: "button", name: "Submit" },
      sourceStep,
    })),
    assertions: [],
  }, "Email");

  assert.equal(plan.actions.length, 10);
  assert.equal(plan.actions[0]?.sourceStep, "Click button 1");
  assert.equal(plan.actions[0]?.description, "Perform the source step: Click button 1");
});

test("normalizes assertion sourceStep metadata and supplies a safe description", () => {
  const sourceSteps = Array.from({ length: 13 }, (_, index) => `Verify expected result ${index + 1}`);
  const plan = normalizePlannerOutput({
    ...emptyPlannerFields,
    actions: [],
    assertions: sourceSteps.map((sourceStep) => ({
      type: "visible",
      locator: { strategy: "text", value: "Confirmation" },
      sourceStep,
    })),
  }, "Email");

  assert.equal(plan.assertions.length, 13);
  assert.equal(plan.assertions[0]?.sourceStep, "Verify expected result 1");
  assert.equal(
    plan.assertions[0]?.description,
    "Verify the expected result for the source step: Verify expected result 1",
  );
});

test("fills missing descriptions without removing strict validation", () => {
  const plan = normalizePlannerOutput({
    ...emptyPlannerFields,
    actions: [{
      type: "fill",
      locator: { strategy: "label", value: "Email address" },
      value: "qa@example.com",
      description: "   ",
      sourceStep: "   ",
    }],
    assertions: [{
      type: "url",
      expected: "/confirmation",
      match: "contains",
    }],
  }, "Email");

  assert.equal(plan.actions[0]?.description, "Fill the specified field with the supplied value.");
  assert.equal(plan.actions[0]?.sourceStep, undefined);
  assert.equal(plan.assertions[0]?.description, "Verify the current URL against the expected URL.");
  assert.throws(() => normalizePlannerOutput({
    ...emptyPlannerFields,
    actions: [{ type: "click", locator: { strategy: "text", value: "Submit" }, unexpected: true }],
    assertions: [],
  }, "Email"));
});

test("supports WebRTC source cases with both conversation and Playwright adapters", () => {
  const plan = normalizePlannerOutput({
    ...emptyPlannerFields,
    actions: [{ type: "sendMessage", message: "I need help", transport: "text" }],
    assertions: [{
      type: "conversationBehavior",
      expectedBehavior: "The bot acknowledges the request.",
      evaluator: "semantic",
      evidence: "conversation_transcript",
      passCriteria: ["The bot acknowledges the request."],
      failCriteria: ["The bot does not acknowledge the request."],
    }],
  }, "WebRTC");

  const validation = validatePlan(plan, "The bot acknowledges the request.", "WebRTC");
  assert.deepEqual(validation.requiredAdapters, ["playwright", "conversation", "semantic_evaluator"]);
  assert.equal(plan.actions[0]?.type === "sendMessage" ? plan.actions[0].transport : null, "webrtc");
});

test("does not infer WebRTC from generic voice or phone channel labels", () => {
  const plan = normalizePlannerOutput({
    ...emptyPlannerFields,
    actions: [{ type: "sendMessage", message: "I need help", transport: "webrtc" }],
    assertions: [],
  }, "Voice");

  assert.equal(plan.actions[0]?.type === "sendMessage" ? plan.actions[0].transport : null, "unknown");
  const validation = validatePlan(plan, "The request is received.", "Voice");
  assert.deepEqual(validation.requiredAdapters, ["conversation"]);
  assert.equal(validation.status, "NEEDS_CLARIFICATION");
});

test("keeps Email browser workflows on the Playwright adapter", () => {
  const plan = normalizePlannerOutput({
    ...emptyPlannerFields,
    actions: [{
      type: "click",
      locator: { strategy: "role", value: "button", name: "Submit" },
    }],
    assertions: [{
      type: "visible",
      locator: { strategy: "text", value: "Confirmation" },
    }],
  }, "Email");

  const validation = validatePlan(plan, "The confirmation is displayed.", "Email");
  assert.deepEqual(validation.requiredAdapters, ["playwright"]);
  assert.equal(validation.status, "READY");
});

test("normalizes AI assertion operator alias and primitive/object external fields without failing strict schema", () => {
  const plan = normalizePlannerOutput({
    ...emptyPlannerFields,
    actions: [{
      type: "navigate",
      url: "https://con-blinkcx1.zendesk.com/agent/tickets/1072639",
      sourceStep: "1. Navigate to ticket",
    }],
    assertions: [
      {
        type: "url",
        expected: "con-blinkcx1.zendesk.com/agent/tickets/1072639",
        operator: "contains",
        description: "URL contains ticket path",
      },
      {
        type: "visible",
        locator: { strategy: "text", value: "Haraya_Route_T1_Retail_Default" },
        operator: "visible",
        description: "Trigger name is visible",
      },
      {
        type: "external",
        target: "zendesk_api",
        resource: "https://con-blinkcx1.zendesk.com/api/v2/triggers/18627468438031.json",
        operator: "equals",
        field: "active",
        expected: true,
        correlation: { ticketId: "1072639" },
        description: "Trigger is active",
      },
    ],
  }, "Web");

  assert.equal(plan.assertions.length, 3);
  assert.equal(plan.assertions[0]?.type === "url" ? plan.assertions[0].match : null, "contains");
  assert.equal(plan.assertions[1]?.type, "visible");
  assert.equal(plan.assertions[2]?.type === "external" ? plan.assertions[2].operation : null, "equals");
  assert.equal(plan.assertions[2]?.type === "external" ? plan.assertions[2].expected : null, "true");
  assert.equal(plan.assertions[2]?.type === "external" ? plan.assertions[2].correlation : null, '{"ticketId":"1072639"}');
});

test("maps UAT-EV-001 Zendesk Agent UI login + quoted URL contains + text visibility deterministically with zero AI fallback", () => {
  const mapped = mapTestCaseDeterministically({
    sourceSheet: "Event Logs & SLA",
    sourceRow: 3,
    testCaseId: "UAT-EV-001",
    channel: "Web",
    actorRole: "Agent",
    testScenario: "Agent opens ticket 1072639 and verifies Event logs",
    preCondition: "Agent account has access to con-blinkcx1.zendesk.com",
    testData: [
      "LOGIN_URL: https://con-blinkcx1.zendesk.com/access/normal",
      "TICKET_UI_URL: https://con-blinkcx1.zendesk.com/agent/tickets/1072639",
    ].join("\n"),
    testSteps: [
      "1. Navigate to https://con-blinkcx1.zendesk.com/access/normal",
      '2. Enter "agent@example.com" into "Email" field',
      '3. Enter "secret" into "Password" field',
      '4. Click button "Sign in"',
      "5. Navigate to https://con-blinkcx1.zendesk.com/agent/tickets/1072639",
      '6. Click button "Events"',
    ].join("\n"),
    expectedOutput: [
      'URL contains "con-blinkcx1.zendesk.com/agent/tickets/1072639"',
      '"Haraya_Route_T1_Retail_Default" is visible',
      '"HarayaBank_T1RetailSupport" is visible',
    ].join("\n"),
    originalStatus: "Not yet Started",
    classification: "READY_FOR_PLANNING",
    issues: [],
  });

  assert.equal(mapped.actions.length, 6);
  assert.equal(mapped.assertions.length, 3);
  assert.equal(mapped.unresolvedSteps.length, 0);
  assert.equal(mapped.expectedOutputMapped, true);
  assert.equal(mapped.clarificationQuestions.length, 0);
  assert.equal((mapped.assertions[0] as { type: string; match: string; expected: string }).type, "url");
  assert.equal((mapped.assertions[0] as { type: string; match: string; expected: string }).match, "contains");
  assert.equal(
    (mapped.assertions[0] as { type: string; match: string; expected: string }).expected,
    "con-blinkcx1.zendesk.com/agent/tickets/1072639",
  );
});

test("maps UAT-INT02-002-SUBMIT and linked UAT-INT02-002-AGENT with QA_RUN_ID/QA_TICKET_ID/QA_TICKET_SUBJECT deterministically", () => {
  const submitMapped = mapTestCaseDeterministically({
    sourceSheet: "INT-02 CRM Workflows",
    sourceRow: 3,
    testCaseId: "UAT-INT02-002-SUBMIT",
    channel: "Web Form",
    actorRole: "Requester",
    testScenario: "Submit a Retail Banking ticket from the Haraya Help Center",
    preCondition: "The Haraya Retail Banking request form is available",
    testData: [
      "URL: https://harayabank.zendesk.com/hc/en-us/requests/new",
      "EMAIL: juan.delacruz.testmail@example.com",
      "SUBJECT: INT02 Retail Default Routing Check",
    ].join("\n"),
    testSteps: [
      "1. Navigate to the URL in Test Data",
      '2. Click //*[@aria-labelledby="id:0--label"]',
      '3. Click "Personal Banking Support"',
      '4. Enter "juan.delacruz.testmail@example.com" into "Your email address*" field',
      '5. Enter "INT02 Retail Default Routing Check {{QA_RUN_ID}}" into "Subject*" field',
      '6. Fill //*[@aria-label="Description. Press Alt+0 for help."] with "Good day, inquiry."',
      '7. Click button "Submit"',
      '8. Wait for (//*[contains(normalize-space(.),"Your request was successfully submitted")])[last()] to be visible',
    ].join("\n"),
    expectedOutput: 'The text "Your request was successfully submitted" is visible',
    originalStatus: "Not yet Started",
    classification: "READY_FOR_PLANNING",
    issues: [],
  });

  assert.equal(submitMapped.actions.length, 8);
  assert.equal(submitMapped.assertions.length, 1);
  assert.equal(submitMapped.unresolvedSteps.length, 0);
  assert.equal(submitMapped.clarificationQuestions.length, 0);
  assert.equal(submitMapped.expectedOutputMapped, true);

  const agentMapped = mapTestCaseDeterministically({
    sourceSheet: "INT-02 CRM Workflows",
    sourceRow: 4,
    testCaseId: "UAT-INT02-002-AGENT",
    channel: "Web Form",
    actorRole: "Zendesk Agent",
    testScenario: "Verify the routing and UI of the exact ticket submitted by the linked case.",
    preCondition: "Select UAT-INT02-002-SUBMIT in the same run.",
    testData: "Submission case: UAT-INT02-002-SUBMIT",
    testSteps: "1. Navigate to https://con-blinkcx1.zendesk.com/agent/tickets/{{QA_TICKET_ID}}",
    expectedOutput: [
      'Zendesk submitted ticket field "brand_id" equals "18624861136399"',
      'Zendesk submitted ticket field "group_id" equals "18625003071759"',
      'Zendesk submitted ticket field "priority" equals "normal"',
      'Zendesk submitted ticket field "tags" contains "auto_route"',
      "URL is https://con-blinkcx1.zendesk.com/agent/tickets/{{QA_TICKET_ID}}",
      'The text "{{QA_TICKET_SUBJECT}}" is visible',
    ].join("\n"),
    originalStatus: "Not yet Started",
    classification: "READY_FOR_PLANNING",
    issues: [],
  });

  assert.equal(agentMapped.actions.length, 1);
  assert.equal(agentMapped.assertions.length, 6);
  assert.equal(agentMapped.unresolvedSteps.length, 0);
  assert.equal(agentMapped.clarificationQuestions.length, 0);
  assert.equal(agentMapped.expectedOutputMapped, true);
  assert.equal((agentMapped.assertions[0] as { type: string; resource: string; correlation: string }).type, "external");
  assert.equal((agentMapped.assertions[0] as { resource: string }).resource, "submitted_ticket");
  assert.equal((agentMapped.assertions[0] as { correlation: string }).correlation, "UAT-INT02-002-SUBMIT");
});

test("accepts CONVERSION_ERROR as a non-executable conversion status", () => {
  const parsed = InstructionCaseSchema.parse({
    testCaseId: "TC-TEST-001",
    sourceSheet: "Test",
    sourceRow: 2,
    channel: "Email",
    actorRole: "Agent",
    scenario: "Test scenario",
    preCondition: null,
    sourceTestSteps: "Click Submit",
    executionProfile: { mode: "browser", conversationTransport: null },
    status: "CONVERSION_ERROR",
    actions: [],
    assertions: [],
    verificationRequirements: [],
    unmappableSteps: [],
    clarificationQuestions: ["Retry conversion after resolving the service issue."],
    notes: ["OpenAI service unavailable."],
    defaultAssertionApplied: false,
    requiredAdapters: [],
  });

  assert.equal(parsed.status, "CONVERSION_ERROR");
});


test("classifies missing AI configuration as CONVERSION_ERROR, not INVALID", async () => {
  const previousApiKey = process.env.OPENAI_API_KEY;
  const previousModel = process.env.OPENAI_MODEL;
  process.env.OPENAI_API_KEY = "";
  process.env.OPENAI_MODEL = "";

  try {
    const result = await convertPipelineData({
      inputFile: "regression.pipeline.json",
      cases: [{
        sourceSheet: "Regression",
        sourceRow: 2,
        testCaseId: "TC-CONVERSION-ERROR-001",
        channel: "Email",
        actorRole: "Agent",
        testSteps: "Open the application",
        expectedOutput: "The application is displayed",
        classification: "READY_FOR_PLANNING",
      }],
    });

    assert.equal(result.instructions[0]?.status, "CONVERSION_ERROR");
    assert.equal(result.report.conversionErrors, 1);
    assert.equal(result.report.invalid, 0);
    assert.equal(result.report.errors[0]?.status, "CONVERSION_ERROR");
  } finally {
    if (previousApiKey === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = previousApiKey;
    if (previousModel === undefined) delete process.env.OPENAI_MODEL;
    else process.env.OPENAI_MODEL = previousModel;
  }
});


test("does not require a separate waitFor when a destination assertion synchronizes page load", () => {
  const step = "5. Wait for the inventory page to load.";
  const plan = normalizePlannerOutput({
    ...emptyPlannerFields,
    actions: [{
      type: "waitFor",
      description: "Wait for the inventory page.",
      sourceStep: step,
      // Deliberately incomplete: a generic page-load wait has no unique locator.
    }],
    assertions: [{
      type: "url",
      expected: "https://www.saucedemo.com/inventory.html",
      match: "contains",
    }, {
      type: "visible",
      locator: { strategy: "css", value: "[data-test='title']" },
    }],
  }, "Web");

  assert.equal(plan.actions.length, 0);
  assert.equal(plan.unmappableSteps.length, 0);
  assert.equal(plan.clarificationQuestions.length, 0);
  assert.ok(plan.notes.some((note) => note.includes("provides the synchronization point")));
});

test("treats a locate step as context when a later action uses the same locator", () => {
  const locateStep = "1. Locate the product sort dropdown identified by [data-test='product-sort-container'].";
  const selectStep = "2. Select the option with value 'lohi'.";
  const plan = normalizePlannerOutput({
    ...emptyPlannerFields,
    actions: [{
      type: "waitFor",
      locator: { strategy: "css", value: "[data-test='product-sort-container']" },
      state: "visible",
      sourceStep: locateStep,
    }, {
      type: "select",
      locator: { strategy: "css", value: "[data-test='product-sort-container']" },
      value: "lohi",
      sourceStep: selectStep,
    }],
    assertions: [],
  }, "Web");

  assert.equal(plan.actions.length, 1);
  assert.equal(plan.actions[0]?.type, "select");
  assert.equal(plan.unmappableSteps.length, 0);
  assert.equal(plan.clarificationQuestions.length, 0);
  assert.ok(plan.notes.some((note) => note.includes("locator context")));
});

test("accepts assertion-only source-step mappings as traceable conversion coverage", async () => {
  const previousMode = process.env.CONVERSION_AI_MODE;
  process.env.CONVERSION_AI_MODE = "assisted";
  const sourceStep = "2. Read the cart badge identified by [data-test='shopping-cart-badge'].";
  try {
    const result = await convertPipelineData({
      cases: [{
        sourceSheet: "UI Test Cases",
        sourceRow: 2,
        testCaseId: "WEB-TRACE-ASSERTION",
        channel: "Web",
        testScenario: "Verify cart badge",
        testSteps: `1. Click the add button identified by [data-test='add-to-cart-sauce-labs-backpack'].\n${sourceStep}`,
        expectedOutput: "The cart badge displays 1.",
        classification: "READY_FOR_PLANNING",
      }],
    }, undefined, undefined, async () => normalizePlannerOutput({
      ...emptyPlannerFields,
      actions: [{
        type: "click",
        locator: { strategy: "css", value: "[data-test='add-to-cart-sauce-labs-backpack']" },
        sourceStep: "1. Click the add button identified by [data-test='add-to-cart-sauce-labs-backpack'].",
      }],
      assertions: [{
        type: "text",
        locator: { strategy: "css", value: "[data-test='shopping-cart-badge']" },
        expected: "1",
        match: "exact",
        sourceStep,
      }],
    }, "Web"));
    assert.equal(result.instructions[0]?.status, "READY");
    assert.equal(result.instructions[0]?.unmappableSteps.length, 0);
    assert.equal(result.instructions[0]?.clarificationQuestions.length, 0);
  } finally {
    if (previousMode === undefined) delete process.env.CONVERSION_AI_MODE;
    else process.env.CONVERSION_AI_MODE = previousMode;
  }
});

test("Section 1 mixed workbook retains the expected five READY and three clarification outcomes", async () => {
  const previousMode = process.env.CONVERSION_AI_MODE;
  process.env.CONVERSION_AI_MODE = "assisted";
  const steps = {
    "WEB-101": [
      "1. Navigate to https://www.saucedemo.com/.",
      "2. Enter standard_user in the username field identified by [data-test='username'].",
      "3. Enter secret_sauce in the password field identified by [data-test='password'].",
      "4. Click the Login button identified by [data-test='login-button'].",
      "5. Wait for the inventory page to load.",
    ],
    "WEB-102": [
      "1. Locate the product sort dropdown identified by [data-test='product-sort-container'].",
      "2. Select the option with value 'lohi'.",
      "3. Read the first product name from [data-test='inventory-item-name'].",
      "4. Read the first product price from [data-test='inventory-item-price'].",
    ],
    "WEB-103": [
      "1. Click the add button identified by [data-test='add-to-cart-sauce-labs-backpack'].",
      "2. Read the cart badge identified by [data-test='shopping-cart-badge'].",
      "3. Click the shopping cart link identified by [data-test='shopping-cart-link'].",
      "4. Read the cart item name identified by [data-test='inventory-item-name'].",
    ],
    "WEB-104": [
      "1. Click the remove button identified by [data-test='remove-sauce-labs-backpack'].",
      "2. Check whether the cart item identified by [data-test='inventory-item-name'] is present.",
      "3. Check whether the cart badge identified by [data-test='shopping-cart-badge'] is present.",
    ],
    "WEB-105": [
      "1. Click the product link identified by [data-test='item-4-title-link'].",
      "2. Read the product name identified by [data-test='inventory-item-name'].",
      "3. Read the product price identified by [data-test='inventory-item-price'].",
      "4. Read the product description identified by [data-test='inventory-item-desc'].",
    ],
    "WEB-106": [
      "1. Navigate to https://www.saucedemo.com/.",
      "2. Enter standard_user in the username field.",
      "3. Enter an invalid password in the password field.",
      "4. Click Login.",
    ],
    "WEB-107": [
      "1. Use the available controls on the inventory page to find the required product.",
      "2. Select the product when it is found.",
    ],
    "WEB-108": [
      "1. Open the shopping cart.",
      "2. Proceed to checkout.",
      "3. Enter valid customer information.",
      "4. Continue and complete the checkout process.",
    ],
  } as const;

  const expectedStatuses = {
    "WEB-101": "READY",
    "WEB-102": "READY",
    "WEB-103": "READY",
    "WEB-104": "READY",
    "WEB-105": "READY",
    "WEB-106": "NEEDS_CLARIFICATION",
    "WEB-107": "NEEDS_CLARIFICATION",
    "WEB-108": "NEEDS_CLARIFICATION",
  } as const;

  const sourceSteps = (id: keyof typeof steps) => steps[id];
  const action = (type: string, sourceStep: string, locator: string, value?: string) => ({
    type,
    sourceStep,
    locator: { strategy: "css", value: locator },
    ...(value === undefined ? {} : { value }),
  });
  const assertion = (type: string, sourceStep: string, locator: string, expected?: string) => ({
    type,
    sourceStep,
    locator: { strategy: "css", value: locator },
    ...(expected === undefined ? {} : { expected, match: "contains" }),
  });
  const empty = () => ({ ...emptyPlannerFields, actions: [], assertions: [] });

  const cases = Object.entries(steps).map(([testCaseId, lines], index) => ({
    sourceSheet: "UI Test Cases",
    sourceRow: index + 2,
    testCaseId,
    channel: "Web",
    testScenario: `Regression fixture ${testCaseId}`,
    testSteps: lines.join("\n"),
    expectedOutput: `The expected result for ${testCaseId} is verified.`,
    classification: "READY_FOR_PLANNING" as const,
  }));

  try {
    const result = await convertPipelineData({ cases }, undefined, undefined, async (input) => {
      const id = input.testCaseId;
      const line = (n: number) => sourceSteps(id as keyof typeof steps)[n - 1]!;
      const raw: Record<string, unknown> = empty();

      if (id === "WEB-101") {
        raw.actions = [
          action("fill", line(2), "[data-test='username']", "standard_user"),
          action("fill", line(3), "[data-test='password']", "secret_sauce"),
          action("click", line(4), "[data-test='login-button']"),
          { type: "waitFor", sourceStep: line(5) },
        ];
        raw.assertions = [
          { type: "url", expected: "https://www.saucedemo.com/inventory.html", match: "contains" },
          { type: "visible", locator: { strategy: "css", value: "[data-test='title']" } },
          { type: "text", locator: { strategy: "css", value: "[data-test='title']" }, expected: "Products", match: "contains" },
        ];
      } else if (id === "WEB-102") {
        raw.actions = [
          { type: "waitFor", sourceStep: line(1), locator: { strategy: "css", value: "[data-test='product-sort-container']" }, state: "visible" },
          action("select", line(2), "[data-test='product-sort-container']", "lohi"),
        ];
        raw.assertions = [
          assertion("text", line(3), "[data-test='inventory-item-name']", "Sauce Labs Onesie"),
          assertion("text", line(4), "[data-test='inventory-item-price']", "$7.99"),
        ];
      } else if (id === "WEB-103") {
        raw.actions = [
          action("click", line(1), "[data-test='add-to-cart-sauce-labs-backpack']"),
          action("click", line(3), "[data-test='shopping-cart-link']"),
        ];
        raw.assertions = [
          assertion("text", line(2), "[data-test='shopping-cart-badge']", "1"),
          { type: "url", sourceStep: line(3), expected: "https://www.saucedemo.com/cart.html", match: "contains" },
          assertion("text", line(4), "[data-test='inventory-item-name']", "Sauce Labs Backpack"),
        ];
      } else if (id === "WEB-104") {
        raw.actions = [action("click", line(1), "[data-test='remove-sauce-labs-backpack']")];
        raw.assertions = [
          assertion("hidden", line(2), "[data-test='inventory-item-name']"),
          assertion("hidden", line(3), "[data-test='shopping-cart-badge']"),
        ];
      } else if (id === "WEB-105") {
        raw.actions = [action("click", line(1), "[data-test='item-4-title-link']")];
        raw.assertions = [
          assertion("text", line(2), "[data-test='inventory-item-name']", "Sauce Labs Backpack"),
          assertion("text", line(3), "[data-test='inventory-item-price']", "$29.99"),
          assertion("text", line(4), "[data-test='inventory-item-desc']", "non-empty"),
        ];
      } else if (id === "WEB-106") {
        raw.actions = [
          { type: "fill", sourceStep: line(2), locator: { strategy: "label", value: "username" }, value: "standard_user" },
          { type: "click", sourceStep: line(4), locator: { strategy: "role", value: "button", name: "Login" } },
        ];
        raw.unmappableSteps = [{ step: line(3), reason: "The invalid password value is not supplied." }];
        raw.clarificationQuestions = ["What exact message or UI element should identify the expected login-failure message?"];
      } else if (id === "WEB-107") {
        raw.unmappableSteps = [
          { step: line(1), reason: "The product is not specified, and the controls or locators needed to find it are not provided." },
          { step: line(2), reason: "The product identity and selection control are not provided." },
        ];
        raw.clarificationQuestions = ["Which product should be found?", "What inventory-page controls or locators should be used?"];
      } else if (id === "WEB-108") {
        raw.unmappableSteps = sourceSteps("WEB-108").map((step) => ({ step, reason: "Required checkout details, field locators, or completion criteria are missing." }));
        raw.clarificationQuestions = ["What customer values, checkout controls, and completion indicator should be used?"];
      }

      return normalizePlannerOutput(raw, "Web");
    });

    for (const [testCaseId, expectedStatus] of Object.entries(expectedStatuses)) {
      const converted = result.instructions.find((item) => item.testCaseId === testCaseId);
      assert.ok(converted, `Missing conversion for ${testCaseId}`);
      assert.equal(converted.status, expectedStatus, `Unexpected status for ${testCaseId}`);
    }
    assert.equal(result.report.convertedReady, 5);
    assert.equal(result.report.needsClarification, 3);
  } finally {
    if (previousMode === undefined) delete process.env.CONVERSION_AI_MODE;
    else process.env.CONVERSION_AI_MODE = previousMode;
  }
});

test("maps plain-English Zendesk Event logs and scroll-until-visible steps deterministically to READY", () => {
  const source = {
    sourceSheet: "Test Cases",
    sourceRow: 2,
    testCaseId: "UAT-EV-SCROLL-001",
    channel: "Web",
    actorRole: "Agent",
    testScenario: "Open ticket Event logs and scroll until trigger and SLA are visible.",
    preCondition: "Zendesk Account Sign-In connected.",
    testData: "URL: https://con-blinkcx1.zendesk.com/agent/tickets/1072639",
    testSteps: [
      "1. Open the ticket URL in Test Data",
      "2. Open the Event logs",
      '3. Scroll the event logs until "Haraya_Route_Fraud_24x7" is visible',
      '4. Scroll the event logs until "Haraya_SLA_Fraud_24x7" is visible',
    ].join("\n"),
    expectedOutput: [
      'URL contains "con-blinkcx1.zendesk.com/agent/tickets/1072639"',
      '"Haraya_Route_Fraud_24x7" is visible',
      '"Haraya_SLA_Fraud_24x7" is visible',
    ].join("\n"),
    classification: "READY_FOR_PLANNING" as const,
  };

  const deterministic = mapTestCaseDeterministically(source);
  assert.equal(deterministic.unresolvedSteps.length, 0);
  const normalized = normalizePlannerOutput({
    actions: deterministic.actions,
    assertions: deterministic.assertions,
    ...emptyPlannerFields,
  }, "Web");

  assert.deepEqual(
    normalized.actions.map((a) => a.type),
    ["navigate", "waitFor", "click", "scroll", "scroll"],
  );
  assert.equal(normalized.assertions.length, 3);
  assert.equal(normalized.clarificationQuestions.length, 0);
});
