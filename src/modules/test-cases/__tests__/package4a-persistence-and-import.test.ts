import assert from "node:assert/strict";
import test from "node:test";
import { parseCaseContent, type LibraryCase, type QaCaseContent } from "../../reviews/services/qa-workflow.ts";
import { resolveExcelImportConflicts, type PreparedImportCase } from "../services/qa-case-import.ts";
import { prepareLibraryCases } from "../services/qa-preparation.ts";
import {
  buildMaskedEditorState,
  buildOutgoingCaseContent,
  createDefaultConversationFromContent,
  findTurnBranchReferences,
  generateNextTurnId,
  reorderConversationTurns,
  reviewConversationConfiguration,
  summarizeConversationValidations,
  validateConversationDraft,
} from "../services/case-editor-state.ts";
import type { RunEnvironment } from "../../../../apps/worker/src/qa/project-environment.ts";
import { formatVaultPlaceholder } from "../../../infrastructure/security/qa-credentials.ts";

const envFixture: RunEnvironment = {
  id: "env-4a",
  name: "Staging",
  base_url: "https://chat.example.test",
  sourceBaseUrl: "https://chat.example.test",
  auth_mode: "none",
  ticket_forms: {},
};

function makeStructuredCaseContent(): QaCaseContent {
  return parseCaseContent({
    title: "Structured Haraya Bank chat",
    precondition: "Open the chat widget.",
    testData: "Account ref: synthetic-100",
    steps: "",
    expected: "",
    method: "exact",
    assertionMethods: {},
    sourceFile: "Haraya_Bank.xlsx",
    sourceSheet: "Test Cases",
    draft: false,
    conversation: {
      url: "{{BASE_URL}}/chat",
      inputSelector: "#message",
      sendSelector: "#send",
      replySelector: ".bot-reply",
      startTurnId: "turn_1",
      maxExecutedTurns: 8,
      multiBubbleSettleMs: 120,
      contextSlots: [
        { name: "order_id", aliases: ["order number"], sensitive: false },
        { name: "otp", aliases: ["one-time code"], sensitive: true, allowReverification: true },
      ],
      contextValidation: { detectRepeatedRequests: true, policy: "required" },
      behaviorChecks: [
        {
          id: "init_greeting",
          type: "greeting",
          stage: "initial_greeting",
          policy: "required",
          approvedAnswers: ["Welcome to Haraya Bank!"],
          answerMatchMethod: "contains",
        },
        { id: "no_empty", type: "empty_response", policy: "required" },
      ],
      turns: [
        {
          id: "turn_1",
          input: "My order number is ORD-100",
          method: "contains",
          answers: ["order"],
          nlu: {
            intent: "order_status",
            minConfidence: 0.8,
            metadataPolicy: "required",
            entities: { order_id: ["ORD-100"], otp: { presenceOnly: true, sensitive: true } },
          },
          suppliesContext: [{ slot: "order_id", value: "ORD-100" }],
          branches: [
            { id: "b_order", when: { nluIntent: "order_status" }, nextTurnId: "turn_2", priority: 1 },
          ],
          defaultNextTurnId: "__END__",
          branchAmbiguityPolicy: "priority",
          behaviorChecks: [
            { id: "lang_en", type: "language", expectedLanguages: ["en"], policy: "required" },
          ],
        },
        {
          id: "turn_2",
          input: "Please connect me to an agent",
          method: "contains",
          answers: ["agent"],
          behaviorChecks: [
            { id: "handover_offer", type: "handover", handoverMode: "offer", policy: "required" },
            {
              id: "hours_check",
              type: "business_hours",
              schedule: {
                timezone: "Asia/Manila",
                windows: [{ days: ["mon", "tue", "wed", "thu", "fri"], start: "09:00", end: "18:00" }],
              },
              openExpectedAnswers: ["available"],
              closedExpectedAnswers: ["closed"],
            },
          ],
          defaultNextTurnId: "__END__",
        },
      ],
    },
  });
}

test("regression: buildMaskedEditorState + buildOutgoingCaseContent preserve structured AIV-03/04/05 conversation", async () => {
  const initial = makeStructuredCaseContent();
  const editorState = buildMaskedEditorState(initial);

  // Must NEVER strip content.conversation (original bug called `delete next.conversation`).
  assert.ok(editorState.maskedContent.conversation, "conversation must survive buildMaskedEditorState");
  assert.deepEqual(editorState.maskedContent.conversation, initial.conversation);

  const outgoing = buildOutgoingCaseContent({
    content: editorState.maskedContent,
    overrides: Object.entries(editorState.maskedContent.assertionMethods),
    showCredentials: false,
    tokenMaps: editorState.tokenMaps,
  });
  const saved = parseCaseContent(outgoing);
  const retrieved = JSON.parse(JSON.stringify(saved)) as QaCaseContent;
  assert.deepEqual(retrieved.conversation, initial.conversation);

  // Second edit cycle (versioning round-trip) preserves everything identically.
  const secondEditor = buildMaskedEditorState(retrieved);
  assert.deepEqual(secondEditor.maskedContent.conversation, initial.conversation);

  const [prep] = await prepareLibraryCases(
    [{ id: "c1", case_key: "CHAT-001", current_version: 2, retired: false, content: retrieved } as LibraryCase],
    undefined,
    envFixture,
    { projectPolicy: { availableNluSources: ["test-nlu-source"] } },
  );
  assert.equal(prep?.status, "READY");
  assert.match(prep?.assertions?.[0] ?? "", /NLU validation/);
  assert.match(prep?.assertions?.[0] ?? "", /branching/);
  assert.match(prep?.assertions?.[0] ?? "", /context check/);
  assert.match(prep?.assertions?.[0] ?? "", /behavior check/);
});

test("vault tokens stay masked in editor and restore placeholders on save alongside conversation", () => {
  const token = "abcdef123456789012345678";
  const placeholder = formatVaultPlaceholder(token);
  const initial = makeStructuredCaseContent();
  initial.testData = `Admin Password: ${placeholder}\nRegion: PH`;

  const { maskedContent, tokenMaps } = buildMaskedEditorState(initial);
  assert.equal(maskedContent.testData.includes(placeholder), false);
  assert.equal(maskedContent.testData.includes("••••••••"), true);
  assert.deepEqual(maskedContent.conversation, initial.conversation);

  const outgoing = buildOutgoingCaseContent({
    content: maskedContent,
    overrides: [],
    showCredentials: false,
    tokenMaps,
  });
  assert.equal(outgoing.testData.includes(placeholder), true);
  assert.equal(outgoing.testData.includes("••••••••"), false);
  assert.deepEqual(outgoing.conversation, initial.conversation);
});

test("turn add, reorder, branch reference guard, validation, and summary helpers work accurately", () => {
  const conv = makeStructuredCaseContent().conversation!;
  assert.equal(generateNextTurnId(conv.turns), "turn_3");

  const reordered = reorderConversationTurns(conv.turns, 0, 1);
  assert.equal(reordered[0]?.id, "turn_2");
  assert.equal(reordered[1]?.id, "turn_1");
  assert.deepEqual(reordered[1]?.nlu, conv.turns[0]?.nlu);
  assert.deepEqual(reordered[0]?.behaviorChecks, conv.turns[1]?.behaviorChecks);

  const startRefs = findTurnBranchReferences(conv, "turn_1");
  assert.ok(startRefs.some((r) => r.includes("Starting message")));
  const branchRefs = findTurnBranchReferences(conv, "turn_2");
  assert.ok(branchRefs.some((r) => r.includes("Flow rule 1")));

  assert.deepEqual(validateConversationDraft(conv), []);

  const invalid = {
    ...conv,
    turns: [
      { ...conv.turns[0]!, id: "dup", nlu: { minConfidence: 1.5 }, branches: [{ when: { nluIntent: "x" }, nextTurnId: "missing" }] },
      { ...conv.turns[1]!, id: "dup", behaviorChecks: [{ type: "business_hours" as const }, { type: "language" as const }, { type: "tone" as const }] },
    ],
  };
  const errors = validateConversationDraft(invalid);
  assert.ok(errors.some((e) => /Duplicate turn ID/i.test(e)));
  assert.ok(errors.some((e) => /0\.00 and 1\.00/.test(e)));
  assert.ok(errors.some((e) => /missing turn/i.test(e)));
  assert.ok(errors.some((e) => /requires a schedule/i.test(e)));
  assert.ok(errors.some((e) => /expected language/i.test(e)));
  assert.ok(errors.some((e) => /prohibited patterns/i.test(e)));

  const summary = summarizeConversationValidations(conv);
  assert.equal(summary?.turnCount, 2);
  assert.equal(summary?.hasStableIds, true);
  assert.equal(summary?.intentTurnCount, 1);
  assert.equal(summary?.branchTurnCount, 2);
  assert.equal(summary?.contextSlotCount, 2);
  assert.equal(summary?.hasRepeatedRequestCheck, true);
  assert.equal(summary?.hasInitialGreeting, true);
  assert.ok(summary?.behaviorTypes.includes("handover"));
});

test("resolveExcelImportConflicts preserves conversation on same-file re-import and flags changed inputs", () => {
  const existingContent = makeStructuredCaseContent();
  const existing: Pick<LibraryCase, "case_key" | "content">[] = [
    { case_key: "CHAT-001", content: existingContent },
  ];

  // 1. Non-chat re-import keeps structured conversation intact with zero conflicts.
  const sameNonChat: PreparedImportCase = {
    key: "CHAT-001",
    needsCredentialReview: false,
    content: {
      ...existingContent,
      conversation: undefined as unknown as NonNullable<QaCaseContent["conversation"]>,
      steps: "Open chat and verify",
      expected: "Bot responds correctly",
      testData: "Region: PH",
    },
  };
  delete (sameNonChat.content as { conversation?: unknown }).conversation;

  const nonChatResult = resolveExcelImportConflicts([sameNonChat], existing, "Haraya_Bank.xlsx");
  assert.equal(nonChatResult.conversationConflicts.length, 0);
  assert.deepEqual(nonChatResult.cases[0]?.content.conversation, existingContent.conversation);

  // 2. Same-file chat re-import with exact matching inputs preserves structured config.
  const exactChat: PreparedImportCase = {
    key: "CHAT-001",
    needsCredentialReview: false,
    content: {
      title: existingContent.title,
      precondition: existingContent.precondition,
      testData: "Chat URL: {{BASE_URL}}/chat",
      steps: "Send chat message: My order number is ORD-100\nSend chat message: Please connect me to an agent",
      expected: "Chat reply 1 [contains]: order\nChat reply 2 [contains]: agent",
      method: "contains",
      assertionMethods: {},
      sourceFile: "Haraya_Bank.xlsx",
      sourceSheet: "Test Cases",
      draft: false,
    },
  };
  const exactResult = resolveExcelImportConflicts([exactChat], existing, "Haraya_Bank.xlsx");
  assert.equal(exactResult.conversationConflicts.length, 0);
  assert.deepEqual(exactResult.cases[0]?.content.conversation?.turns[0]?.nlu, existingContent.conversation?.turns[0]?.nlu);

  // 3. Changed turn inputs MUST NOT silently remap or discard structured config.
  const changedChat: PreparedImportCase = {
    ...exactChat,
    content: {
      ...exactChat.content,
      steps: "Send chat message: Completely different message\nSend chat message: Another changed message",
    },
  };
  const conflictResult = resolveExcelImportConflicts([changedChat], existing, "Haraya_Bank.xlsx");
  assert.equal(conflictResult.conversationConflicts.length, 1);
  assert.equal(conflictResult.conversationConflicts[0]?.resolution, "conflict_kept_existing");
  assert.deepEqual(conflictResult.cases[0]?.content.conversation, existingContent.conversation);
});

test("legacy AIV-01/02 text cases and non-conversation browser/API cases stay untouched", () => {
  const legacyTextChat: QaCaseContent = {
    title: "Legacy text chat",
    precondition: "Open chat",
    testData: "Chat URL: {{BASE_URL}}/chat",
    steps: "Send chat message: Hello",
    expected: "Chat reply 1 [exact]: Hi!",
    method: "exact",
    assertionMethods: {},
    draft: false,
  };
  const maskedLegacy = buildMaskedEditorState(legacyTextChat);
  assert.equal(maskedLegacy.maskedContent.conversation, undefined);

  const promoted = createDefaultConversationFromContent(legacyTextChat);
  assert.equal(promoted.turns[0]?.id, "turn_1");
  assert.equal(promoted.turns[0]?.input, "Hello");
  assert.equal(promoted.turns[0]?.answers[0], "Hi!");

  const browserApiCase: QaCaseContent = {
    title: "Zendesk ticket API check",
    precondition: "Logged in",
    testData: "Ticket subject: Smoke",
    steps: "Open ticket form",
    expected: "Ticket created",
    method: "contains",
    assertionMethods: {},
    apiValidation: { enabled: true, fields: [{ key: "status", expected: "open", match: "equals" }] },
    draft: false,
  };
  const maskedBrowser = buildMaskedEditorState(browserApiCase);
  const outgoingBrowser = buildOutgoingCaseContent({
    content: maskedBrowser.maskedContent,
    overrides: [],
    showCredentials: false,
    tokenMaps: maskedBrowser.tokenMaps,
  });
  assert.equal(outgoingBrowser.conversation, undefined);
  assert.deepEqual(outgoingBrowser.apiValidation, browserApiCase.apiValidation);
  assert.equal(outgoingBrowser.steps, "Open ticket form");
});

test("reviewConversationConfiguration separates blocking errors from informational warnings and detects unreachable messages", () => {
  const conv = makeStructuredCaseContent().conversation!;
  const review = reviewConversationConfiguration(conv);
  assert.equal(review.blockingErrors.length, 0);
  assert.equal(review.messageCount, 2);
  assert.equal(review.responseCheckCount, 2);
  assert.equal(review.intentCheckCount, 1);
  assert.equal(review.flowRuleCount, 1);
  assert.equal(review.memoryCheckEnabled, true);
  assert.ok(review.trackedDetails.includes("order_id"));
  assert.ok(review.trackedDetails.includes("otp"));
  assert.ok(review.warnings.some((w) => /NLU metadata/i.test(w)));
  assert.ok(review.warnings.some((w) => /BASE_URL/.test(w)));
  assert.equal(review.flowSummary.length, 2);

  // Add an unreachable third message and a confirmed_transfer + semantic check
  const withExtras = {
    ...conv,
    turns: [
      ...conv.turns,
      {
        id: "turn_3",
        input: "Orphan message",
        method: "semantic" as const,
        answers: ["Orphan reply"],
        behaviorChecks: [{ type: "handover" as const, handoverMode: "confirmed_transfer" as const }],
      },
    ],
  };
  const extraReview = reviewConversationConfiguration(withExtras);
  assert.equal(extraReview.blockingErrors.length, 0);
  assert.ok(extraReview.warnings.some((w) => /Unreachable.*Message 3/i.test(w)));
  assert.ok(extraReview.warnings.some((w) => /Confirmed agent transfer/i.test(w)));
  assert.ok(extraReview.warnings.some((w) => /AI-based meaning/i.test(w)));
});
