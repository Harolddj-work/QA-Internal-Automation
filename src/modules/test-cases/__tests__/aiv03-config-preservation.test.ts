import assert from "node:assert/strict";
import test from "node:test";
import { parseCaseContent, type LibraryCase } from "../../reviews/services/qa-workflow.ts";
import {
  hasStructuredTurnNlu,
  parseEditableChatDraft,
  resolveBrowserConversation,
  serializeEditableChatDraft,
} from "../../../../apps/worker/src/qa/conversation-fields.ts";
import { applyProjectEnvironment, type RunEnvironment } from "../../../../apps/worker/src/qa/project-environment.ts";
import { prepareLibraryCases } from "../services/qa-preparation.ts";
import { scrubTurnForPersistence, type ConversationTurnResult } from "../../../../apps/worker/src/execution/results.ts";

const envFixture: RunEnvironment = {
  id: "env-1",
  name: "Staging",
  base_url: "https://chat.example.test",
  sourceBaseUrl: "https://chat.example.test",
  auth_mode: "none",
  ticket_forms: {},
};

test("structured turn.nlu survives parseCaseContent -> JSONB -> applyProjectEnvironment -> resolveBrowserConversation -> prepareLibraryCases", async () => {
  const input = {
    title: "Check account balance intent",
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
      turns: [
        {
          input: "Check my balance for savings",
          method: "contains",
          answers: ["balance"],
          nlu: {
            intent: "check_balance",
            minConfidence: 0.8,
            metadataPolicy: "required",
            entities: {
              account_type: "savings",
              channel: ["web", "mobile"],
              otp: { presenceOnly: true, sensitive: true },
            },
          },
        },
        {
          input: "Thanks",
          method: "exact",
          answers: ["You are welcome!"],
        },
      ],
    },
  };

  const parsed = parseCaseContent(input);
  assert.equal(hasStructuredTurnNlu(parsed.conversation?.turns), true);

  // Simulate JSONB persistence & retrieval
  const persisted = JSON.parse(JSON.stringify(parsed)) as typeof parsed;
  assert.deepEqual(persisted.conversation?.turns[0]?.nlu, {
    intent: "check_balance",
    minConfidence: 0.8,
    metadataPolicy: "required",
    entities: {
      account_type: "savings",
      channel: ["web", "mobile"],
      otp: { presenceOnly: true, sensitive: true },
    },
  });
  assert.equal(persisted.conversation?.turns[1]?.nlu, undefined);

  const envApplied = applyProjectEnvironment(persisted, envFixture);
  assert.deepEqual(envApplied.conversation?.turns[0]?.nlu, persisted.conversation?.turns[0]?.nlu);

  const resolved = resolveBrowserConversation(envApplied);
  assert.deepEqual(resolved?.turns[0]?.nlu, persisted.conversation?.turns[0]?.nlu);

  const libraryCase: LibraryCase = {
    id: "case-nlu-1",
    case_key: "AIV03-001",
    current_version: 2,
    retired: false,
    content: persisted,
  };
  const [prep] = await prepareLibraryCases([libraryCase], undefined, envFixture, {
    projectPolicy: { availableNluSources: ["test-nlu-source"] },
  });
  assert.equal(prep?.status, "READY");
  assert.match(prep?.assertions?.[0] ?? "", /\(\+ NLU validation\)$/);
  assert.doesNotMatch(prep?.assertions?.[1] ?? "", /NLU validation/);
});

test("parseCaseContent rejects invalid NLU configuration and inline secrets", () => {
  const base = {
    title: "NLU validation errors",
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
      turns: [{ input: "Hi", method: "exact", answers: ["Hello"] }],
    },
  };

  assert.throws(
    () => parseCaseContent({ ...base, conversation: { ...base.conversation, turns: [{ ...base.conversation.turns[0], nlu: { minConfidence: 85 } }] } }),
    /normalized 0\.\.1 scale/i,
  );
  assert.throws(
    () => parseCaseContent({ ...base, conversation: { ...base.conversation, turns: [{ ...base.conversation.turns[0], nlu: { intent: "greet", metadataPolicy: "strict" } }] } }),
    /"optional" or "required"/i,
  );
  assert.throws(
    () => parseCaseContent({ ...base, conversation: { ...base.conversation, turns: [{ ...base.conversation.turns[0], nlu: { entities: { account: { values: [] } } } }] } }),
    /presenceOnly/i,
  );
  assert.throws(
    () => parseCaseContent({ ...base, conversation: { ...base.conversation, turns: [{ ...base.conversation.turns[0], nlu: { entities: { secret: "password=SuperSecret123" } } }] } }),
    /credentials/i,
  );
});

test("resolveBrowserConversation preserves turn.nlu on matching turn count and throws instead of silently dropping on mismatch", () => {
  const structuredNlu = { intent: "order_status", minConfidence: 0.75, metadataPolicy: "optional" as const };
  const baseConversation = {
    url: "https://chat.example.test/chat",
    inputSelector: "#message",
    sendSelector: "#send",
    replySelector: ".bot-reply",
    turns: [{ input: "Order status", method: "contains" as const, answers: ["order"], nlu: structuredNlu }],
  };

  const sameTurnInput = resolveBrowserConversation({
    method: "contains",
    assertionMethods: {},
    testData: "Chat URL: https://chat.example.test/chat",
    steps: "Send chat message: Order status",
    expected: "Chat reply 1 [contains]: order",
    conversation: baseConversation,
  });
  assert.deepEqual(sameTurnInput?.turns[0]?.nlu, structuredNlu);

  assert.throws(
    () => resolveBrowserConversation({
      method: "contains",
      assertionMethods: {},
      testData: "Chat URL: https://chat.example.test/chat",
      steps: "Send chat message: Order status updated",
      expected: "Chat reply 1 [contains]: order",
      conversation: baseConversation,
    }),
    /editing turn messages/i,
  );

  assert.throws(
    () => resolveBrowserConversation({
      method: "contains",
      assertionMethods: {},
      testData: "Chat URL: https://chat.example.test/chat",
      steps: "Send chat message: Turn 1\nSend chat message: Turn 2",
      expected: "Chat reply 1 [contains]: order\nChat reply 2 [contains]: done",
      conversation: baseConversation,
    }),
    /structured NLU expectations/i,
  );
});

test("parseEditableChatDraft preserves turn.nlu when conversation is provided", () => {
  const nlu = { intent: "check_balance", minConfidence: 0.9 };
  const draft = {
    chatUrl: "{{BASE_URL}}/chat",
    otherTestData: "",
    turns: [{ input: "Balance", method: "exact" as const, answers: ["Your balance is 100."], nlu }],
  };
  const serialized = serializeEditableChatDraft(draft);
  const parsed = parseEditableChatDraft({
    ...serialized,
    method: "exact",
    assertionMethods: {},
    conversation: {
      url: "{{BASE_URL}}/chat",
      inputSelector: "#message",
      sendSelector: "#send",
      replySelector: ".bot-reply",
      turns: draft.turns,
    },
  });
  assert.deepEqual(parsed?.turns[0]?.nlu, nlu);
});

test("legacy AIV-01/AIV-02 cases without nlu keep identical behavior", async () => {
  const legacy = parseCaseContent({
    title: "Legacy chat",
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
      turns: [{ input: "Hello", method: "semantic", answers: ["Hi there!", "Hello!"] }],
    },
  });
  assert.equal(hasStructuredTurnNlu(legacy.conversation?.turns), false);
  const [prep] = await prepareLibraryCases(
    [{ id: "legacy-1", case_key: "AIV01-001", current_version: 1, retired: false, content: legacy }],
    undefined,
    envFixture,
  );
  assert.equal(prep?.assertions?.[0], "Check turn 1 using semantic matching");
});

test("scrubTurnForPersistence keeps structured nluValidation across JSONB while scrubbing secrets", () => {
  const rawTurn: ConversationTurnResult = {
    number: 1,
    input: "My token is secret-tok-999",
    expected: ["ok"],
    actual: "Received secret-tok-999",
    method: "exact",
    status: "FAIL",
    explanation: "Failed with secret-tok-999",
    nluValidation: {
      status: "FAIL",
      metadataPolicy: "required",
      metadataAvailable: true,
      hardFailure: true,
      requiresReview: false,
      source: "fixture:secret-tok-999",
      observedIntent: "wrong_intent",
      observedConfidence: 0.42,
      checks: [
        {
          field: "intent",
          status: "FAIL",
          expected: "check_balance",
          observed: "wrong_intent",
          reason: "Mismatch near secret-tok-999",
        },
        {
          field: "entity",
          entityName: "account",
          status: "FAIL",
          expected: "savings",
          observed: "secret-tok-999",
          reason: "Unexpected secret-tok-999",
        },
      ],
      summary: "NLU FAIL with secret-tok-999",
    },
  };

  const scrubbed = scrubTurnForPersistence(rawTurn, (text) => text.replaceAll("secret-tok-999", "[redacted]"));
  const roundTripped = JSON.parse(JSON.stringify(scrubbed)) as ConversationTurnResult;
  const serialized = JSON.stringify(roundTripped);

  assert.equal(serialized.includes("secret-tok-999"), false);
  assert.equal(roundTripped.nluValidation?.status, "FAIL");
  assert.equal(roundTripped.nluValidation?.observedConfidence, 0.42);
  assert.equal(roundTripped.nluValidation?.hardFailure, true);
  assert.equal(roundTripped.nluValidation?.metadataPolicy, "required");
  assert.equal(roundTripped.nluValidation?.checks[0]?.field, "intent");
  assert.equal(roundTripped.nluValidation?.checks[1]?.entityName, "account");
  assert.equal(roundTripped.nluValidation?.checks[1]?.observed, "[redacted]");
});
