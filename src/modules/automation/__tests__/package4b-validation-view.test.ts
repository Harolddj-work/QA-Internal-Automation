import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type {
  ConversationExecutionTrace,
  ConversationTurnResult,
} from "../../../../apps/worker/src/execution/results.ts";
import {
  buildTurnValidationSummary,
  summarizeAttemptValidationCategories,
} from "../services/turn-validation-view.ts";

describe("turn-validation-view (Package 4B)", () => {
  it("1. maps a modern turn with all 5 categories populated cleanly", () => {
    const turn: ConversationTurnResult = {
      turnId: "turn_claim_status",
      number: 2,
      input: "Check status for policy POL-12345",
      expected: ["Your policy POL-12345 is currently active."],
      actual: "Your policy POL-12345 is currently active.",
      matchedAnswer: "Your policy POL-12345 is currently active.",
      method: "semantic",
      status: "PASS",
      score: 95,
      explanation: "Semantic match passed (95%).",
      intentAlignment: {
        expectedIntent: "check_policy_status",
        intentSource: "explicit_config",
        score: 92,
        decision: "aligned",
        explanation: "Reply directly answered the policy status inquiry.",
        evidenceSource: "reused_semantic",
        evaluatorVersion: "aiv06-v1",
        available: true,
        reusedSemanticEvaluation: true,
        thresholdPolicy: "approved_thresholds_enforced",
        controlsVerdict: false,
      },
      nluValidation: {
        status: "PASS",
        metadataPolicy: "required",
        metadataAvailable: true,
        hardFailure: false,
        requiresReview: false,
        source: "dialogflow",
        observedIntent: "policy_status",
        observedConfidence: 0.88,
        checks: [
          {
            field: "intent",
            status: "PASS",
            expected: "policy_status",
            observed: "policy_status",
            reason: "Observed intent matched expected intent.",
          },
          {
            field: "entity",
            entityName: "policy_number",
            status: "PASS",
            expected: "POL-12345",
            observed: "POL-12345",
            reason: "Entity matched.",
          },
        ],
        summary: "NLU checks passed.",
      },
      contextValidation: {
        status: "PASS",
        policy: "required",
        hardFailure: false,
        requiresReview: false,
        activeSlots: [
          {
            slot: "policy_number",
            suppliedAtTurn: 1,
            sensitive: false,
            displayValue: "POL-12345",
          },
        ],
        findings: [],
        recallChecks: [
          {
            slot: "policy_number",
            sourceTurnIndex: 1,
            status: "PASS",
            policy: "required",
            sensitive: false,
            expectedDisplay: "POL-12345",
            reason: "Bot recalled policy_number accurately.",
          },
        ],
        summary: "Context recall passed with no repeated requests.",
      },
      behaviorValidation: {
        status: "PASS",
        hardFailure: false,
        requiresReview: false,
        checks: [
          {
            id: "tone_1",
            type: "tone",
            policy: "optional",
            method: "deterministic",
            expected: "Professional tone",
            observed: "Professional tone",
            evidenceAvailable: true,
            status: "PASS",
            hardFailure: false,
            requiresReview: false,
            reason: "No prohibited tone patterns detected.",
          },
        ],
        summary: "All behavior checks passed.",
      },
      branchDecision: {
        matchedRuleId: "rule_active_policy",
        destinationTurnId: "turn_wrap_up",
        terminated: false,
        usedDefault: false,
        ambiguous: false,
        reason: "Matched active policy transition rule.",
      },
    };

    const summary = buildTurnValidationSummary(turn);

    assert.equal(summary.authoritativeStatus, "PASS");
    assert.equal(summary.response.status, "Passed");
    assert.equal(summary.response.matchScoreLabel, "95%");
    assert.equal(summary.intent.status, "Passed");
    assert.equal(summary.intent.intentScoreLabel, "92%");
    assert.equal(summary.intent.nativeNluConfidenceLabel, "88%");
    assert.equal(summary.intent.nluStatus, "Passed");
    assert.equal(summary.intent.reusedSemantic, true);
    assert.equal(summary.intent.reportingOnly, false);
    assert.equal(summary.context.status, "Passed");
    assert.match(summary.context.recallSummary ?? "", /1\/1 recall checks passed/);
    assert.equal(summary.context.repeatSummary, "No prohibited repeated requests");
    assert.equal(summary.behavior.status, "Passed");
    assert.equal(summary.behavior.checks.length, 1);
    assert.equal(summary.flow.status, "Passed");
    assert.equal(summary.flow.matchedRuleId, "rule_active_policy");
    assert.equal(summary.flow.destinationTurnId, "turn_wrap_up");

    const attemptSummary = summarizeAttemptValidationCategories([turn]);
    assert.deepEqual(
      attemptSummary.map((entry) => [entry.key, entry.status]),
      [
        ["response", "Passed"],
        ["intent", "Passed"],
        ["context", "Passed"],
        ["behavior", "Passed"],
        ["flow", "Passed"],
      ],
    );
  });

  it("2. preserves authoritative FAIL on failed initial greeting despite 100% Match Score", () => {
    const turn: ConversationTurnResult = {
      number: 1,
      input: "Hello",
      expected: ["Hi! How can I help you today?"],
      actual: "Hi! How can I help you today?",
      matchedAnswer: "Hi! How can I help you today?",
      method: "exact",
      status: "FAIL",
      score: 100,
      explanation: "Initial greeting validation failed.",
    };

    const trace: ConversationExecutionTrace = {
      executedTurnIds: ["turn_1"],
      executedTurnCount: 1,
      maxExecutedTurns: 10,
      terminatedReason: "completed",
      activeSlots: [],
      initialGreetingValidation: {
        status: "FAIL",
        hardFailure: true,
        requiresReview: false,
        checks: [
          {
            id: "greeting_required",
            type: "greeting",
            policy: "required",
            method: "contains",
            expected: "Welcome to Acme Support",
            observed: "Hello",
            evidenceAvailable: true,
            status: "FAIL",
            hardFailure: true,
            requiresReview: false,
            reason: "Initial greeting did not contain required brand welcome.",
          },
        ],
        summary: "Initial greeting failed.",
      },
    };

    const summary = buildTurnValidationSummary(turn, trace);

    assert.equal(summary.authoritativeStatus, "FAIL");
    assert.equal(summary.authoritativeStatusLabel, "Failed");
    assert.equal(summary.response.status, "Passed");
    assert.equal(summary.response.matchScoreLabel, "100%");
    assert.equal(summary.behavior.status, "Failed");
    assert.equal(summary.behavior.checks.length, 1);
    assert.equal(summary.behavior.checks[0]?.stage, "initial_greeting");

    const attemptSummary = summarizeAttemptValidationCategories([turn], trace);
    const behaviorCategory = attemptSummary.find((c) => c.key === "behavior");
    assert.equal(behaviorCategory?.status, "Failed");
  });

  it("3. marks setup turns as Not applicable for intent alignment and never fabricates 100%", () => {
    const setupTurn: ConversationTurnResult = {
      number: 1,
      input: "Start chat",
      expected: ["Any non-empty reply"],
      actual: "Welcome!",
      method: "contains",
      status: "PASS",
      explanation: "Setup turn received a non-empty reply.",
      intentAlignment: {
        expectedIntent: null,
        decision: "not_applicable",
        explanation: "Setup turn is excluded from customer intent alignment.",
        evidenceSource: "deterministic_rule",
        evaluatorVersion: "aiv06-v1",
        available: false,
        reusedSemanticEvaluation: false,
        thresholdPolicy: "reporting_only_pending_aiv06_calibration",
        controlsVerdict: false,
      },
    };

    const summary = buildTurnValidationSummary(setupTurn);

    assert.equal(summary.intent.status, "Not applicable");
    assert.equal(summary.intent.intentScoreLabel, "Not applicable");
    assert.notEqual(summary.intent.intentScoreLabel, "100%");
    assert.equal(summary.response.matchScoreLabel, "Not recorded");
  });

  it("4. reports Unavailable when native NLU metadata is missing", () => {
    const turn: ConversationTurnResult = {
      number: 1,
      input: "Cancel my order",
      expected: ["I can help cancel your order."],
      actual: "I can help cancel your order.",
      method: "contains",
      status: "PASS",
      score: 100,
      explanation: "Reply matched expected answer.",
      nluValidation: {
        status: "UNAVAILABLE",
        metadataPolicy: "optional",
        metadataAvailable: false,
        hardFailure: false,
        requiresReview: false,
        observedIntent: null,
        observedConfidence: null,
        checks: [],
        summary: "Platform NLU metadata was not captured for this turn.",
      },
    };

    const summary = buildTurnValidationSummary(turn);

    assert.equal(summary.intent.nluStatus, "Unavailable");
    assert.equal(summary.intent.nativeNluConfidenceLabel, "Unavailable");
  });

  it("5. renders legacy historical turns as Not recorded and never fabricates 0% or 100%", () => {
    const legacyTurn: ConversationTurnResult = {
      number: 1,
      input: "What are your hours?",
      expected: ["9am to 5pm"],
      actual: "We are open 9am to 5pm.",
      method: "contains",
      status: "PASS",
      explanation: "Matched expected substring.",
    };

    const summary = buildTurnValidationSummary(legacyTurn);

    assert.equal(summary.response.status, "Passed");
    assert.equal(summary.response.matchScoreLabel, "Not recorded");
    assert.notEqual(summary.response.matchScoreLabel, "0%");
    assert.notEqual(summary.response.matchScoreLabel, "100%");

    assert.equal(summary.intent.status, "Not recorded");
    assert.equal(summary.intent.intentScoreLabel, "Not recorded");
    assert.equal(summary.intent.nativeNluConfidenceLabel, "Not recorded");
    assert.equal(summary.intent.nluStatus, "Not recorded");

    assert.equal(summary.context.status, "Not recorded");
    assert.equal(summary.behavior.status, "Not recorded");
    assert.equal(summary.flow.status, "Not recorded");
  });

  it("6. accurately reflects reportingOnly for reporting_only_pending_aiv06_calibration", () => {
    const reportingTurn: ConversationTurnResult = {
      number: 1,
      input: "Reset my password",
      expected: ["Use the reset link sent to your email."],
      actual: "Use the reset link sent to your email.",
      method: "semantic",
      status: "PASS",
      score: 96,
      explanation: "Matched semantically.",
      intentAlignment: {
        expectedIntent: "password_reset",
        score: 89,
        decision: "aligned",
        explanation: "Aligned with password reset intent.",
        evidenceSource: "ai_intent_evaluator",
        evaluatorVersion: "aiv06-v1",
        available: true,
        reusedSemanticEvaluation: false,
        thresholdPolicy: "reporting_only_pending_aiv06_calibration",
        controlsVerdict: false,
      },
    };

    const enforcedTurn: ConversationTurnResult = {
      ...reportingTurn,
      intentAlignment: {
        ...reportingTurn.intentAlignment!,
        thresholdPolicy: "approved_thresholds_enforced",
      },
    };

    assert.equal(buildTurnValidationSummary(reportingTurn).intent.reportingOnly, true);
    assert.equal(buildTurnValidationSummary(enforcedTurn).intent.reportingOnly, false);
  });
});
