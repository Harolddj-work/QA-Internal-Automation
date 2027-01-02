import test from "node:test";
import assert from "node:assert/strict";
import { convertPipelineData } from "../processors/conversion.processor.js";
import { normalizePlannerOutput } from "../ai/planner.js";
import { parseSelector } from "../utils/explicit.grammar.js";

const SAUCE_LOGIN = [
  "1. Navigate to https://www.saucedemo.com/.",
  "2. Fill #user-name with standard_user.",
  "3. Fill #password with secret_sauce.",
  "4. Click #login-button.",
];

const SAUCE_DATA = [
  "URL: https://www.saucedemo.com/",
  "Username: standard_user",
  "Password: secret_sauce",
  "Username selector: #user-name",
  "Password selector: #password",
  "Login button selector: #login-button",
];

let row = 1;
function webCase(id: string, over: Record<string, unknown>) {
  row += 1;
  return {
    sourceSheet: "UI Test Cases", sourceRow: row, testCaseId: id, channel: "Web", actorRole: null,
    testScenario: id, preCondition: null, testData: SAUCE_DATA.join("\n"),
    testSteps: SAUCE_LOGIN.join("\n"), expectedOutput: null,
    classification: "READY_FOR_PLANNING" as const, ...over,
  };
}

async function convertWithoutAi(cases: ReturnType<typeof webCase>[]) {
  const previous = process.env.CONVERSION_AI_MODE;
  process.env.CONVERSION_AI_MODE = "disabled";
  try {
    return await convertPipelineData({ inputFile: "explicit.pipeline.json", cases });
  } finally {
    if (previous === undefined) delete process.env.CONVERSION_AI_MODE;
    else process.env.CONVERSION_AI_MODE = previous;
  }
}

test("selector parser accepts real selectors and rejects prose", () => {
  assert.deepEqual(parseSelector("#login-button."), { strategy: "css", value: "#login-button" });
  assert.deepEqual(parseSelector("[data-test='product-sort-container']"), { strategy: "css", value: "[data-test='product-sort-container']" });
  assert.deepEqual(parseSelector(".inventory_item:first-child .inventory_item_name"), { strategy: "css", value: ".inventory_item:first-child .inventory_item_name" });
  assert.deepEqual(parseSelector("//button[@id='go']"), { strategy: "xpath", value: "//button[@id='go']" });
  assert.equal(parseSelector("the Login button"), null);
  assert.equal(parseSelector("account reference field"), null);
  assert.equal(parseSelector("button"), null);
  assert.deepEqual(parseSelector("#start button"), { strategy: "css", value: "#start button" });
  assert.deepEqual(parseSelector(".example > h3"), { strategy: "css", value: ".example > h3" });
  assert.equal(parseSelector("#start button text"), null);
});

test("legacy conversion keeps a CSS descendant click instead of interpreting it as a button name", async () => {
  const result = await convertPipelineData({
    cases: [webCase("DESCENDANT-CLICK", {
      testData: "",
      testSteps: ["1. Navigate to https://example.test/loading", "2. Click #start button"].join("\n"),
      expectedOutput: "#finish is visible",
    })],
  }, undefined, undefined, undefined, { deterministicOnly: true, browserMode: "legacy" });
  const plan = result.instructions[0];
  assert.equal(plan?.status, "READY");
  const click = plan?.actions[1];
  assert.ok(click?.type === "click");
  assert.deepEqual(click.locator, { strategy: "css", value: "#start button" });
});

test("explicit-selector browser cases are READY with zero AI calls", async () => {
  const result = await convertWithoutAi([
    // Mirrors the controlled SauceDemo fixture (WEB-001..WEB-005 shapes).
    webCase("READY-1-login", {
      expectedOutput: "The browser navigates to https://www.saucedemo.com/inventory.html and the Products heading is visible.",
    }),
    webCase("READY-2-negative", {
      testSteps: ["1. Navigate to https://www.saucedemo.com/.", "2. Fill #user-name with standard_user.", "3. Fill #password with wrong_password.", "4. Click #login-button."].join("\n"),
      testData: [...SAUCE_DATA, "Error selector: [data-test='error']"].join("\n"),
      expectedOutput: "The browser remains on the login page and the element [data-test='error'] is visible with an authentication error message.",
    }),
    webCase("READY-3-select", {
      testSteps: [...SAUCE_LOGIN, "5. Select the option with value lohi in [data-test='product-sort-container']."].join("\n"),
      testData: [...SAUCE_DATA, "First product name selector: .inventory_item:first-child .inventory_item_name", "First product price selector: .inventory_item:first-child .inventory_item_price"].join("\n"),
      expectedOutput: "The product list is sorted by price from low to high. The first product displayed is Sauce Labs Onesie and its price is $7.99.",
    }),
    webCase("READY-4-testdata-url", {
      testSteps: ["1. Navigate to the URL in Test Data.", ...SAUCE_LOGIN.slice(1)].join("\n"),
      expectedOutput: "The text \"Products\" is displayed.",
    }),
    webCase("READY-5-hidden", {
      testSteps: [...SAUCE_LOGIN, "5. Click [data-test='add-to-cart-sauce-labs-backpack'].", "6. Click [data-test='remove-sauce-labs-backpack']."].join("\n"),
      testData: [...SAUCE_DATA, "Cart badge selector: .shopping_cart_badge"].join("\n"),
      expectedOutput: "The cart badge is not visible.",
    }),
  ]);

  assert.deepEqual(result.instructions.map((item) => item.status), ["READY", "READY", "READY", "READY", "READY"]);
  assert.equal(result.report.aiUsage.aiCalls, 0);
  assert.equal(result.report.aiUsage.unresolvedSteps, 0);

  const sort = result.instructions[2];
  assert.ok(sort?.assertions.some((a) => a.type === "text" && a.expected === "$7.99" && a.locator.value.endsWith(".inventory_item_price")));
  assert.ok(sort?.actions.some((a) => a.type === "select" && a.value === "lohi"));
  // Every action carries traceability and provenance.
  for (const item of result.instructions) {
    for (const action of item.actions) {
      assert.ok(action.sourceStep, `${item.testCaseId} action lacks sourceStep`);
      assert.equal(action.mappingSource, "DETERMINISTIC");
    }
  }
  // The descriptive qualifier is recorded, not silently dropped.
  assert.ok(result.instructions[1]?.notes.some((note) => /authentication error message/.test(note)));
});

test("vague, placeholder and unverifiable outcomes stay NEEDS_CLARIFICATION without AI", async () => {
  const result = await convertWithoutAi([
    webCase("CLARIFY-1-subjective", { expectedOutput: "The system responds correctly and shows an appropriate message." }),
    webCase("CLARIFY-2-placeholder-step", {
      testSteps: ["1. Navigate to https://www.saucedemo.com/.", "2. Fill #user-name with <valid username>.", "3. Click #login-button."].join("\n"),
      expectedOutput: "The browser navigates to https://www.saucedemo.com/inventory.html.",
    }),
    webCase("CLARIFY-3-page-only", { expectedOutput: "The inventory page is displayed." }),
    webCase("CLARIFY-4-tbd-expected", { expectedOutput: "The banner shows TBD." }),
  ]);
  assert.deepEqual(result.instructions.map((item) => item.status), ["NEEDS_CLARIFICATION", "NEEDS_CLARIFICATION", "NEEDS_CLARIFICATION", "NEEDS_CLARIFICATION"]);
  assert.equal(result.report.aiUsage.aiCalls, 0);
  for (const item of result.instructions) assert.ok(item.clarificationQuestions.length > 0, item.testCaseId);
});

test("CONVERSION_STRICT_QUALIFIERS makes qualifiers and page-identity statements blocking", async () => {
  const previous = process.env.CONVERSION_STRICT_QUALIFIERS;
  process.env.CONVERSION_STRICT_QUALIFIERS = "true";
  try {
    const result = await convertWithoutAi([
      webCase("STRICT-1", {
        testData: [...SAUCE_DATA, "Error selector: [data-test='error']"].join("\n"),
        expectedOutput: "The element [data-test='error'] is visible with an authentication error message.",
      }),
    ]);
    assert.equal(result.instructions[0]?.status, "NEEDS_CLARIFICATION");
  } finally {
    if (previous === undefined) delete process.env.CONVERSION_STRICT_QUALIFIERS;
    else process.env.CONVERSION_STRICT_QUALIFIERS = previous;
  }
});

test("AI receives mapped steps as context and a Pre-condition mismatch does not block a self-contained case", async () => {
  const previous = process.env.CONVERSION_AI_MODE;
  process.env.CONVERSION_AI_MODE = "assisted";
  let captured: Record<string, unknown> | undefined;
  try {
    const result = await convertPipelineData({
      inputFile: "advisory.pipeline.json",
      cases: [webCase("ADVISORY-1", {
        preCondition: "The user is already logged in and the inventory page is displayed.",
        testSteps: ["1. Navigate to https://www.saucedemo.com/.", "2. Authenticate with the standard account."].join("\n"),
        expectedOutput: "The browser navigates to https://www.saucedemo.com/inventory.html.",
      })],
    }, undefined, undefined, async (input) => {
      captured = input as unknown as Record<string, unknown>;
      return normalizePlannerOutput({
        actions: [{ type: "click", description: "Click login.", sourceStep: "2. Authenticate with the standard account.", locator: { strategy: "css", value: "#login-button" } }],
        assertions: [],
        verificationRequirements: [],
        unmappableSteps: [],
        clarificationQuestions: ["The precondition says the user is already logged in, but the steps log in. Should execution begin logged out?"],
        notes: [],
      }, "Web");
    });
    assert.deepEqual(captured?.alreadyMappedSteps, ["1. Navigate to https://www.saucedemo.com/."]);
    assert.equal(captured?.testSteps, "2. Authenticate with the standard account.");
    assert.equal(result.instructions[0]?.status, "READY");
    assert.ok(result.instructions[0]?.notes.some((note) => /^Advisory \(non-blocking/.test(note)));
  } finally {
    if (previous === undefined) delete process.env.CONVERSION_AI_MODE;
    else process.env.CONVERSION_AI_MODE = previous;
  }
});

test("a genuine missing-locator question from AI still blocks", async () => {
  const previous = process.env.CONVERSION_AI_MODE;
  process.env.CONVERSION_AI_MODE = "assisted";
  try {
    const result = await convertPipelineData({
      inputFile: "blocking.pipeline.json",
      cases: [webCase("BLOCK-1", {
        testSteps: ["1. Navigate to https://www.saucedemo.com/.", "2. Open the settings drawer."].join("\n"),
        expectedOutput: "The browser navigates to https://www.saucedemo.com/inventory.html.",
      })],
    }, undefined, undefined, async () => normalizePlannerOutput({
      actions: [],
      assertions: [],
      verificationRequirements: [],
      unmappableSteps: [{ step: "2. Open the settings drawer.", reason: "No locator supplied." }],
      clarificationQuestions: ["What locator opens the settings drawer?"],
      notes: [],
    }, "Web"));
    assert.equal(result.instructions[0]?.status, "NEEDS_CLARIFICATION");
  } finally {
    if (previous === undefined) delete process.env.CONVERSION_AI_MODE;
    else process.env.CONVERSION_AI_MODE = previous;
  }
});
