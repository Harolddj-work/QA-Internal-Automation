import assert from "node:assert/strict";
import test from "node:test";
import type {
  AutomationReadinessStatus,
  BrowserConversation,
  CaseAnalysisRequirement,
  ConfigProvenanceSource,
} from "../../../../apps/worker/src/qa/contracts.ts";
import type { CasePreparation, LibraryCase } from "../../reviews/services/qa-workflow.ts";
import {
  classifyExceptionRequirement,
  getProvenanceLabel,
  hasManualConversationOverrides,
  partitionSelectionForExecution,
  PROVENANCE_DISPLAY_LABELS,
  READINESS_DISPLAY_LABELS,
  resetConversationOverridesToAuto,
} from "../services/case-editor-state.ts";

function makeCase(overrides: Partial<LibraryCase> & { id: string; case_key: string }): LibraryCase {
  return {
    id: overrides.id,
    case_key: overrides.case_key,
    current_version: overrides.current_version ?? 1,
    retired: overrides.retired ?? false,
    content: {
      title: `Case ${overrides.case_key}`,
      precondition: "Open chat",
      testData: "",
      steps: "Send message",
      expected: "Bot responds",
      method: "contains",
      assertionMethods: {},
      draft: false,
      ...overrides.content,
    },
  };
}

test("READINESS_DISPLAY_LABELS maps every automation readiness status concisely", () => {
  const expected: Record<AutomationReadinessStatus, string> = {
    auto_ready: "Ready",
    auto_ready_with_warnings: "Warning",
    needs_human_input: "Review",
    unsupported_or_unavailable: "Unsupported",
    invalid: "Invalid",
  };
  assert.deepEqual(READINESS_DISPLAY_LABELS, expected);
});

test("PROVENANCE_DISPLAY_LABELS and getProvenanceLabel cover all 6 provenance sources and explicitDisabled", () => {
  const expectedLabels: Record<ConfigProvenanceSource, string> = {
    auto_derived: "Auto",
    ai_assisted: "Auto",
    system_safeguard: "Auto",
    explicit_workbook: "Workbook",
    project_policy: "Policy",
    manual_override: "Custom",
  };
  assert.deepEqual(PROVENANCE_DISPLAY_LABELS, expectedLabels);

  for (const [source, label] of Object.entries(expectedLabels) as Array<[ConfigProvenanceSource, string]>) {
    assert.equal(getProvenanceLabel({ source }), label);
    assert.equal(getProvenanceLabel({ source, explicitDisabled: false }), label);
  }

  assert.equal(
    getProvenanceLabel({ source: "manual_override", explicitDisabled: true }),
    "Disabled",
  );
  // Non-manual_override sources ignore explicitDisabled
  assert.equal(
    getProvenanceLabel({ source: "auto_derived", explicitDisabled: true }),
    "Auto",
  );
});

test("classifyExceptionRequirement distinguishes QA-actionable, platform limitations, and structural errors", () => {
  const reqNluUnavailable: CaseAnalysisRequirement = {
    code: "REQUIRED_NLU_METADATA_UNAVAILABLE",
    field: "turns[0].nlu",
    message: "Native NLU metadata source is not configured.",
    severity: "blocking",
    requiredEvidence: true,
  };
  assert.deepEqual(classifyExceptionRequirement(reqNluUnavailable), {
    kind: "platform_limitation",
    targetTab: "validation",
    targetSection: "intent",
  });

  const reqHandoverUnavailable: CaseAnalysisRequirement = {
    code: "REQUIRED_HANDOVER_EVIDENCE_UNAVAILABLE",
    field: "behaviorChecks[handover]",
    message: "Confirmed transfer evidence is unavailable.",
    severity: "blocking",
    requiredEvidence: true,
  };
  assert.deepEqual(classifyExceptionRequirement(reqHandoverUnavailable), {
    kind: "platform_limitation",
    targetTab: "validation",
    targetSection: "behavior",
  });

  const reqGenericEvidence: CaseAnalysisRequirement = {
    code: "CUSTOM_REQUIRED_EVIDENCE",
    field: "behaviorChecks",
    message: "Platform evidence required.",
    severity: "blocking",
    requiredEvidence: true,
  };
  assert.deepEqual(classifyExceptionRequirement(reqGenericEvidence), {
    kind: "platform_limitation",
    targetTab: "validation",
    targetSection: "behavior",
  });

  assert.deepEqual(
    classifyExceptionRequirement({
      code: "CREDENTIAL_REVIEW_REQUIRED",
      field: "testData",
      message: "Review credential marker.",
      severity: "blocking",
    }),
    { kind: "structural_error", targetTab: "review" },
  );

  assert.deepEqual(
    classifyExceptionRequirement({
      code: "INVALID_CONVERSATION_GRAPH",
      field: "turns",
      message: "Unreachable cycle detected.",
      severity: "blocking",
    }),
    { kind: "structural_error", targetTab: "review" },
  );

  assert.deepEqual(
    classifyExceptionRequirement({
      code: "MISSING_BUSINESS_HOURS_SCHEDULE",
      field: "behaviorChecks.business_hours",
      message: "Add operating hours schedule.",
      severity: "blocking",
    }),
    { kind: "qa_actionable", targetTab: "validation", targetSection: "behavior" },
  );

  assert.deepEqual(
    classifyExceptionRequirement({
      code: "AMBIGUOUS_CONDITIONAL_BRANCH",
      field: "turns[1].branches",
      message: "Clarify branch condition.",
      severity: "blocking",
    }),
    { kind: "qa_actionable", targetTab: "validation", targetSection: "flow" },
  );

  assert.deepEqual(
    classifyExceptionRequirement({
      code: "MISSING_NLU_EXPECTATION",
      field: "turns[0].nlu",
      message: "Specify expected intent.",
      severity: "blocking",
    }),
    { kind: "qa_actionable", targetTab: "validation", targetSection: "intent" },
  );

  assert.deepEqual(
    classifyExceptionRequirement({
      code: "UNKNOWN_GAP",
      field: "steps",
      message: "Clarify ambiguous step.",
      severity: "blocking",
    }),
    { kind: "qa_actionable", targetTab: "review" },
  );
});

test("partitionSelectionForExecution separates runnable Ready/Warning cases from excluded cases transparently", () => {
  const cUnprepared = makeCase({ id: "c-unprep", case_key: "TC-01" });
  const cReady = makeCase({ id: "c-ready", case_key: "TC-02" });
  const cWarning = makeCase({ id: "c-warn", case_key: "TC-03" });
  const cReview = makeCase({ id: "c-review", case_key: "TC-04" });
  const cUnsupported = makeCase({ id: "c-unsup", case_key: "TC-05" });
  const cInvalid = makeCase({ id: "c-inv", case_key: "TC-06" });
  const cSkipped = makeCase({ id: "c-skip", case_key: "TC-07" });
  const cCredReview = makeCase({ id: "c-cred", case_key: "TC-08" });

  const businessHoursReq: CaseAnalysisRequirement = {
    code: "MISSING_BUSINESS_HOURS_SCHEDULE",
    field: "behaviorChecks.business_hours",
    message: "Business hours schedule is required.",
    severity: "blocking",
  };
  const nluUnavailableReq: CaseAnalysisRequirement = {
    code: "REQUIRED_NLU_METADATA_UNAVAILABLE",
    field: "turns[0].nlu",
    message: "Required NLU metadata is unavailable.",
    severity: "blocking",
    requiredEvidence: true,
  };

  const preparedMap = new Map<string, CasePreparation>([
    [
      "c-ready",
      { id: "c-ready", version: 1, status: "READY", readiness: "auto_ready", reasons: [] },
    ],
    [
      "c-warn",
      {
        id: "c-warn",
        version: 1,
        status: "READY",
        readiness: "auto_ready_with_warnings",
        reasons: ["Optional NLU check unavailable."],
      },
    ],
    [
      "c-review",
      {
        id: "c-review",
        version: 1,
        status: "NEEDS_CLARIFICATION",
        readiness: "needs_human_input",
        reasons: ["Business hours schedule is required."],
        analysis: {
          analyzerVersion: "auto-1a.v1",
          mode: "deterministic",
          readiness: "needs_human_input",
          provenance: [],
          extractedCustomerDetails: [],
          derivedRecallAssertions: [],
          derivedBehaviorCheckTypes: [],
          warnings: [],
          missingRequirements: [businessHoursReq],
          requiredUnavailableChecks: [],
          optionalUnavailableChecks: [],
          manualOverridePreserved: false,
        },
      },
    ],
    [
      "c-unsup",
      {
        id: "c-unsup",
        version: 1,
        status: "UNSUPPORTED",
        readiness: "unsupported_or_unavailable",
        reasons: ["Required NLU metadata is unavailable."],
        analysis: {
          analyzerVersion: "auto-1a.v1",
          mode: "deterministic",
          readiness: "unsupported_or_unavailable",
          provenance: [],
          extractedCustomerDetails: [],
          derivedRecallAssertions: [],
          derivedBehaviorCheckTypes: [],
          warnings: [],
          missingRequirements: [nluUnavailableReq],
          requiredUnavailableChecks: ["nlu"],
          optionalUnavailableChecks: [],
          manualOverridePreserved: false,
        },
      },
    ],
    [
      "c-inv",
      {
        id: "c-inv",
        version: 1,
        status: "INVALID",
        readiness: "invalid",
        reasons: ["Conversation graph has a self-loop."],
      },
    ],
    [
      "c-skip",
      {
        id: "c-skip",
        version: 1,
        status: "SKIPPED",
        reasons: ["Skipped by QA for sprint 12."],
      },
    ],
    [
      "c-cred",
      {
        id: "c-cred",
        version: 1,
        status: "CREDENTIAL_REVIEW",
        reasons: ["Credential review marker found."],
      },
    ],
  ]);

  const allCases = [
    cUnprepared,
    cReady,
    cWarning,
    cReview,
    cUnsupported,
    cInvalid,
    cSkipped,
    cCredReview,
  ];
  const result = partitionSelectionForExecution(allCases, preparedMap);

  assert.deepEqual(
    result.runnable.map((c) => c.case_key),
    ["TC-02", "TC-03"],
  );
  assert.deepEqual(result.unprepared, [cUnprepared]);
  assert.equal(result.runnable.length + result.unprepared.length + result.excluded.length, allCases.length);

  const byKey = new Map(result.excluded.map((e) => [e.item.case_key, e]));
  assert.equal(byKey.get("TC-04")?.readinessLabel, "Review");
  assert.equal(byKey.get("TC-04")?.kind, "qa_actionable");
  assert.equal(byKey.get("TC-04")?.reason, "Business hours schedule is required.");
  assert.deepEqual(byKey.get("TC-04")?.requirement, businessHoursReq);

  assert.equal(byKey.get("TC-05")?.readinessLabel, "Unsupported");
  assert.equal(byKey.get("TC-05")?.kind, "platform_limitation");
  assert.equal(byKey.get("TC-05")?.reason, "Required NLU metadata is unavailable.");

  assert.equal(byKey.get("TC-06")?.readinessLabel, "Invalid");
  assert.equal(byKey.get("TC-06")?.kind, "structural_error");
  assert.equal(byKey.get("TC-06")?.reason, "Conversation graph has a self-loop.");

  assert.equal(byKey.get("TC-07")?.readinessLabel, "Skipped");
  assert.equal(byKey.get("TC-07")?.kind, "skipped");
  assert.equal(byKey.get("TC-07")?.reason, "Skipped by QA for sprint 12.");

  assert.equal(byKey.get("TC-08")?.readinessLabel, "Review");
  assert.equal(byKey.get("TC-08")?.kind, "structural_error");
  assert.equal(byKey.get("TC-08")?.reason, "Credential review marker found.");
});

test("resetConversationOverridesToAuto clears optional overrides, preserves explicit flow/turns, and never mutates input", () => {
  const original: BrowserConversation = {
    url: "{{BASE_URL}}/chat",
    launcherFrameSelector: "iframe#launcher",
    launcherSelector: "button.open-chat",
    frameSelector: "iframe#chat",
    inputSelector: "#chat-input",
    sendSelector: "#chat-send",
    replySelector: ".bot-msg",
    submitKey: "Enter",
    startTurnId: "t1",
    maxExecutedTurns: 8,
    multiBubbleSettleMs: 1200,
    contextSlots: [{ name: "order_id", aliases: ["order number"], sensitive: false }],
    contextValidation: { detectRepeatedRequests: true, policy: "required" },
    disabledAutoBehaviorChecks: ["greeting"],
    behaviorChecks: [{ type: "tone", rubric: "Polite and concise" }],
    turns: [
      {
        id: "t1",
        input: "Hello, check order 12345",
        method: "contains",
        answers: ["Order 12345 is shipped"],
        setupTurn: true,
        nlu: { intent: "order_status", minConfidence: 0.8, metadataPolicy: "required" },
        suppliesContext: [{ slot: "order_id", value: "12345" }],
        contextValidation: { detectRepeatedRequests: true },
        recallExpectations: [{ slot: "order_id", sourceTurnIndex: 0 }],
        behaviorChecks: [{ type: "language", expectedLanguages: ["en"] }],
        branches: [
          {
            when: { replyMatch: { method: "contains", expected: "shipped" } },
            nextTurnId: "t2",
            priority: 1,
          },
        ],
        defaultNextTurnId: "__END__",
        branchAmbiguityPolicy: "priority",
      },
      {
        id: "t2",
        input: "Thanks!",
        method: "exact",
        answers: ["You're welcome!"],
      },
    ],
  };

  const snapshotBefore = JSON.stringify(original);
  assert.equal(hasManualConversationOverrides(original), true);

  const reset = resetConversationOverridesToAuto(original);

  // Input must never be mutated
  assert.equal(JSON.stringify(original), snapshotBefore);
  assert.equal(hasManualConversationOverrides(reset), false);

  // Cleared optional overrides
  assert.equal(reset.contextSlots, undefined);
  assert.equal(reset.contextValidation, undefined);
  assert.equal(reset.disabledAutoBehaviorChecks, undefined);
  assert.equal(reset.behaviorChecks, undefined);
  assert.equal(reset.maxExecutedTurns, undefined);
  assert.equal(reset.multiBubbleSettleMs, undefined);

  assert.equal(reset.turns[0]?.nlu, undefined);
  assert.equal(reset.turns[0]?.suppliesContext, undefined);
  assert.equal(reset.turns[0]?.contextValidation, undefined);
  assert.equal(reset.turns[0]?.behaviorChecks, undefined);
  assert.equal(reset.turns[0]?.recallExpectations, undefined);

  // Strictly preserved fields
  assert.equal(reset.url, "{{BASE_URL}}/chat");
  assert.equal(reset.launcherFrameSelector, "iframe#launcher");
  assert.equal(reset.launcherSelector, "button.open-chat");
  assert.equal(reset.frameSelector, "iframe#chat");
  assert.equal(reset.inputSelector, "#chat-input");
  assert.equal(reset.sendSelector, "#chat-send");
  assert.equal(reset.replySelector, ".bot-msg");
  assert.equal(reset.submitKey, "Enter");
  assert.equal(reset.startTurnId, "t1");

  assert.equal(reset.turns.length, 2);
  assert.equal(reset.turns[0]?.id, "t1");
  assert.equal(reset.turns[0]?.input, "Hello, check order 12345");
  assert.equal(reset.turns[0]?.method, "contains");
  assert.deepEqual(reset.turns[0]?.answers, ["Order 12345 is shipped"]);
  assert.equal(reset.turns[0]?.setupTurn, true);
  assert.deepEqual(reset.turns[0]?.branches, original.turns[0]?.branches);
  assert.equal(reset.turns[0]?.defaultNextTurnId, "__END__");
  assert.equal(reset.turns[0]?.branchAmbiguityPolicy, "priority");

  assert.equal(reset.turns[1]?.id, "t2");
  assert.equal(reset.turns[1]?.input, "Thanks!");
  assert.equal(reset.turns[1]?.method, "exact");
  assert.deepEqual(reset.turns[1]?.answers, ["You're welcome!"]);
});
