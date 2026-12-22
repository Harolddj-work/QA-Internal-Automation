import assert from "node:assert/strict";
import test from "node:test";
import { parseCaseContent, type LibraryCase } from "../../reviews/services/qa-workflow.ts";
import {
  hasStructuredConversationMetadata,
  parseEditableChatDraft,
  reconcileStructuredConversationTurns,
  resolveBrowserConversation,
  serializeEditableChatDraft,
} from "../../../../apps/worker/src/qa/conversation-fields.ts";
import { applyProjectEnvironment, type RunEnvironment } from "../../../../apps/worker/src/qa/project-environment.ts";
import { prepareLibraryCases } from "../services/qa-preparation.ts";
import {
  scrubConversationTraceForPersistence,
  scrubTurnForPersistence,
  type ConversationExecutionTrace,
  type ConversationTurnResult,
} from "../../../../apps/worker/src/execution/results.ts";

const envFixture: RunEnvironment = {
  id: "env-aiv04",
  name: "Staging",
  base_url: "https://chat.example.test",
  sourceBaseUrl: "https://chat.example.test",
  auth_mode: "none",
  ticket_forms: {},
};

test("structured AIV-04 + AIV-03 conversation round-trips through parse, JSONB, environment, resolve, and preparation", async () => {
  const input = {
    title: "Multi-turn balance branch with context ledger",
    precondition: "",
    testData: "",
    steps: "",
    expected: "",
    method: "exact",
    assertionMethods: {},
    draft: false,
    conversation: {
      url: "{{BASE_URL}}/chat",
      inputSelector: "#message",
      sendSelector: "#send",
      replySelector: ".bot-reply",
      startTurnId: "t1",
      maxExecutedTurns: 6,
      multiBubbleSettleMs: 150,
      contextSlots: [
        { name: "order_id", aliases: ["order number", "reference number"], requestPatterns: ["what is your order"] },
        { name: "otp", aliases: ["one-time code"], sensitive: true, allowReverification: true },
      ],
      contextValidation: {
        detectRepeatedRequests: true,
        policy: "required",
        useSemanticForAmbiguous: false,
      },
      turns: [
        {
          id: "t1",
          input: "My order number is ORD-100",
          method: "contains",
          answers: ["order"],
          nlu: { intent: "order_status", minConfidence: 0.75, metadataPolicy: "optional" },
          suppliesContext: [{ slot: "order_id", value: "ORD-100" }],
          branches: [
            { id: "b_intent", when: { nluIntent: "order_status" }, nextTurnId: "t2", priority: 1 },
          ],
          defaultNextTurnId: "__END__",
          branchAmbiguityPolicy: "priority",
        },
        {
          id: "t2",
          input: "Check shipping status",
          method: "contains",
          answers: ["shipped"],
          defaultNextTurnId: "__END__",
        },
      ],
    },
  };

  const parsed = parseCaseContent(input);
  assert.equal(hasStructuredConversationMetadata(parsed.conversation), true);

  const persisted = JSON.parse(JSON.stringify(parsed)) as typeof parsed;
  assert.equal(persisted.conversation?.startTurnId, "t1");
  assert.equal(persisted.conversation?.maxExecutedTurns, 6);
  assert.equal(persisted.conversation?.multiBubbleSettleMs, 150);
  assert.equal(persisted.conversation?.contextSlots?.length, 2);
  assert.equal(persisted.conversation?.turns[0]?.id, "t1");
  assert.deepEqual(persisted.conversation?.turns[0]?.suppliesContext, [{ slot: "order_id", value: "ORD-100" }]);

  const envApplied = applyProjectEnvironment(persisted, envFixture);
  const resolved = resolveBrowserConversation(envApplied);
  assert.deepEqual(resolved?.turns[0]?.branches, persisted.conversation?.turns[0]?.branches);
  assert.deepEqual(resolved?.contextSlots, persisted.conversation?.contextSlots);

  const [prep] = await prepareLibraryCases(
    [{ id: "c-1", case_key: "AIV04-001", current_version: 1, retired: false, content: persisted } as LibraryCase],
    undefined,
    envFixture,
  );
  assert.equal(prep?.status, "READY");
  assert.match(prep?.assertions?.[0] ?? "", /NLU validation/);
  assert.match(prep?.assertions?.[0] ?? "", /branching/);
  assert.match(prep?.assertions?.[0] ?? "", /context check/);
});

test("reconcileStructuredConversationTurns preserves NLU and branching strictly by stable turn.id when reordered", () => {
  const existing = [
    {
      id: "turn_a",
      input: "Check balance",
      method: "contains" as const,
      answers: ["balance"],
      nlu: { intent: "check_balance", minConfidence: 0.8 },
      suppliesContext: [{ slot: "account_type", value: "savings" }],
    },
    {
      id: "turn_b",
      input: "Close chat",
      method: "exact" as const,
      answers: ["Goodbye"],
      defaultNextTurnId: "__END__",
    },
  ];
  const reordered = [
    { id: "turn_b", input: "Close chat", method: "exact" as const, answers: ["Goodbye"] },
    { id: "turn_a", input: "Check balance", method: "contains" as const, answers: ["balance"] },
  ];

  const reconciled = reconcileStructuredConversationTurns(existing, reordered);
  assert.equal(reconciled[0]?.id, "turn_b");
  assert.equal(reconciled[0]?.nlu, undefined);
  assert.equal(reconciled[0]?.defaultNextTurnId, "__END__");
  assert.equal(reconciled[1]?.id, "turn_a");
  assert.deepEqual(reconciled[1]?.nlu, { intent: "check_balance", minConfidence: 0.8 });
  assert.deepEqual(reconciled[1]?.suppliesContext, [{ slot: "account_type", value: "savings" }]);

  assert.throws(
    () => reconcileStructuredConversationTurns(
      [{ input: "One", method: "exact", answers: ["A"], nlu: { intent: "first" } }, { input: "Two", method: "exact", answers: ["B"] }],
      [{ input: "Two", method: "exact", answers: ["B"] }, { input: "One", method: "exact", answers: ["A"] }],
    ),
    /stable turn IDs/i,
  );
});

test("resolveBrowserConversation follows pure input reordering without positional remapping and rejects ambiguous edits", () => {
  const structured = {
    url: "https://chat.example.test/chat",
    inputSelector: "#message",
    sendSelector: "#send",
    replySelector: ".bot-reply",
    startTurnId: "t1",
    turns: [
      { id: "t1", input: "Hello", method: "exact" as const, answers: ["Hi"], nlu: { intent: "greet" } },
      { id: "t2", input: "Order status", method: "contains" as const, answers: ["order"], nlu: { intent: "order_status" } },
    ],
  };

  const reordered = resolveBrowserConversation({
    method: "exact",
    assertionMethods: {},
    testData: "Chat URL: https://chat.example.test/chat",
    steps: "Send chat message: Order status\nSend chat message: Hello",
    expected: "Chat reply 1 [contains]: order\nChat reply 2 [exact]: Hi",
    conversation: structured,
  });
  assert.equal(reordered?.turns[0]?.id, "t2");
  assert.deepEqual(reordered?.turns[0]?.nlu, { intent: "order_status" });
  assert.equal(reordered?.turns[1]?.id, "t1");
  assert.deepEqual(reordered?.turns[1]?.nlu, { intent: "greet" });

  assert.throws(
    () => resolveBrowserConversation({
      method: "exact",
      assertionMethods: {},
      testData: "Chat URL: https://chat.example.test/chat",
      steps: "Send chat message: Changed text\nSend chat message: Hello",
      expected: "Chat reply 1 [contains]: order\nChat reply 2 [exact]: Hi",
      conversation: structured,
    }),
    /editing turn messages/i,
  );

  const draft = parseEditableChatDraft({
    ...serializeEditableChatDraft({
      chatUrl: "https://chat.example.test/chat",
      otherTestData: "",
      turns: [structured.turns[1]!, structured.turns[0]!],
    }),
    method: "exact",
    assertionMethods: {},
    conversation: structured,
  });
  assert.equal(draft?.turns[0]?.id, "t2");
  assert.deepEqual(draft?.turns[0]?.nlu, { intent: "order_status" });
});

test("parseCaseContent rejects invalid AIV-04 graph, loop, regex, limits, and credential supplies", () => {
  const base = {
    title: "Branching validation",
    precondition: "",
    testData: "",
    steps: "",
    expected: "",
    method: "exact",
    assertionMethods: {},
    draft: false,
    conversation: {
      url: "https://chat.example.test/chat",
      inputSelector: "#message",
      sendSelector: "#send",
      replySelector: ".bot-reply",
      turns: [{ id: "t1", input: "Hi", method: "exact", answers: ["Hello"] }],
    },
  };

  // Duplicate turn id
  assert.throws(
    () => parseCaseContent({
      ...base,
      conversation: {
        ...base.conversation,
        turns: [
          { id: "dup", input: "Hi", method: "exact", answers: ["Hello"] },
          { id: "dup", input: "Bye", method: "exact", answers: ["Goodbye"] },
        ],
      },
    }),
    /Duplicate conversation turn id/i,
  );

  // Missing startTurnId
  assert.throws(
    () => parseCaseContent({ ...base, conversation: { ...base.conversation, startTurnId: "missing" } }),
    /startTurnId/i,
  );

  // Invalid nextTurnId
  assert.throws(
    () => parseCaseContent({
      ...base,
      conversation: {
        ...base.conversation,
        turns: [{
          ...base.conversation.turns[0],
          branches: [{ when: { replyMatch: { method: "contains", expected: "hi" } }, nextTurnId: "nowhere" }],
        }],
      },
    }),
    /does not match any conversation turn id/i,
  );

  // Empty branch.when
  assert.throws(
    () => parseCaseContent({
      ...base,
      conversation: {
        ...base.conversation,
        turns: [{ ...base.conversation.turns[0], branches: [{ when: {}, nextTurnId: "__END__" }] }],
      },
    }),
    /replyMatch and\/or nluIntent/i,
  );

  // Invalid regex in replyMatch and requestPatterns
  assert.throws(
    () => parseCaseContent({
      ...base,
      conversation: {
        ...base.conversation,
        turns: [{
          ...base.conversation.turns[0],
          branches: [{ when: { replyMatch: { method: "regex", expected: "[" } }, nextTurnId: "__END__" }],
        }],
      },
    }),
    /invalid regular expression/i,
  );
  assert.throws(
    () => parseCaseContent({
      ...base,
      conversation: {
        ...base.conversation,
        contextSlots: [{ name: "order_id", requestPatterns: ["["] }],
      },
    }),
    /invalid regular expression/i,
  );

  // Invalid maxExecutedTurns
  assert.throws(
    () => parseCaseContent({ ...base, conversation: { ...base.conversation, maxExecutedTurns: 99 } }),
    /maxExecutedTurns/i,
  );

  // Unconditional self-loop
  assert.throws(
    () => parseCaseContent({
      ...base,
      conversation: {
        ...base.conversation,
        turns: [{ ...base.conversation.turns[0], defaultNextTurnId: "t1" }],
      },
    }),
    /self-loop/i,
  );

  // Inline credentials in suppliesContext
  assert.throws(
    () => parseCaseContent({
      ...base,
      conversation: {
        ...base.conversation,
        turns: [{
          ...base.conversation.turns[0],
          suppliesContext: [{ slot: "auth", value: "password=SuperSecret123" }],
        }],
      },
    }),
    /credentials/i,
  );
});

test("scrubTurnForPersistence and scrubConversationTraceForPersistence retain structured metadata and scrub secrets", () => {
  const turn: ConversationTurnResult = {
    turnId: "t1",
    number: 1,
    input: "Ref secret-ref-777",
    expected: ["ok"],
    actual: "Reply",
    method: "exact",
    status: "FAIL",
    explanation: "Repeated request for secret-ref-777",
    branchDecision: {
      matchedRuleId: "b1",
      destinationTurnId: "t2",
      terminated: false,
      usedDefault: false,
      ambiguous: false,
      reason: "Matched branch b1 near secret-ref-777",
    },
    contextValidation: {
      status: "FAIL",
      policy: "required",
      hardFailure: true,
      requiresReview: false,
      activeSlots: [
        { slot: "otp", suppliedAtTurn: 1, suppliedAtTurnId: "t1", sensitive: true, displayValue: "secret-ref-777" },
        { slot: "order_id", suppliedAtTurn: 1, suppliedAtTurnId: "t1", sensitive: false, displayValue: "ORD-777" },
      ],
      findings: [
        {
          slot: "order_id",
          suppliedAtTurn: 1,
          suppliedAtTurnId: "t1",
          classification: "PROHIBITED_REPEAT",
          matchedCue: "please provide your order id secret-ref-777",
          reason: "Re-asked order_id with secret-ref-777",
        },
      ],
      summary: "Repeated request detected for order_id (secret-ref-777)",
    },
  };
  const trace: ConversationExecutionTrace = {
    executedTurnIds: ["t1", "t2"],
    executedTurnCount: 2,
    maxExecutedTurns: 6,
    terminatedReason: "explicit_end",
    activeSlots: turn.contextValidation!.activeSlots,
  };

  const scrub = (s: string) => s.replaceAll("secret-ref-777", "[redacted]");
  const scrubbedTurn = JSON.parse(JSON.stringify(scrubTurnForPersistence(turn, scrub))) as ConversationTurnResult;
  const scrubbedTrace = JSON.parse(JSON.stringify(scrubConversationTraceForPersistence(trace, scrub))) as ConversationExecutionTrace;
  const combined = JSON.stringify({ scrubbedTurn, scrubbedTrace });

  assert.equal(combined.includes("secret-ref-777"), false);
  assert.equal(scrubbedTurn.turnId, "t1");
  assert.equal(scrubbedTurn.branchDecision?.destinationTurnId, "t2");
  assert.equal(scrubbedTurn.contextValidation?.activeSlots[0]?.displayValue, "[redacted]");
  assert.equal(scrubbedTurn.contextValidation?.activeSlots[1]?.displayValue, "ORD-777");
  assert.equal(scrubbedTurn.contextValidation?.findings[0]?.classification, "PROHIBITED_REPEAT");
  assert.equal(scrubbedTrace.terminatedReason, "explicit_end");
  assert.equal(scrubbedTrace.activeSlots[0]?.displayValue, "[redacted]");
});

test("legacy linear AIV-01/AIV-02 conversations stay unchanged", async () => {
  const legacy = parseCaseContent({
    title: "Legacy linear chat",
    precondition: "",
    testData: "",
    steps: "",
    expected: "",
    method: "exact",
    assertionMethods: {},
    draft: false,
    conversation: {
      url: "{{BASE_URL}}/chat",
      inputSelector: "#message",
      sendSelector: "#send",
      replySelector: ".bot-reply",
      turns: [{ input: "Hello", method: "exact", answers: ["Hello!"] }],
    },
  });
  assert.equal(hasStructuredConversationMetadata(legacy.conversation), false);
  const [prep] = await prepareLibraryCases(
    [{ id: "leg-1", case_key: "AIV01-002", current_version: 1, retired: false, content: legacy } as LibraryCase],
    undefined,
    envFixture,
  );
  assert.equal(prep?.assertions?.[0], "Check turn 1 using exact matching");
});
