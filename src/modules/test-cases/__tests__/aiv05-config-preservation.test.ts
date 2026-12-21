import assert from "node:assert/strict";
import test from "node:test";
import { parseCaseContent, type LibraryCase } from "../../reviews/services/qa-workflow.ts";
import {
  hasStructuredConversationMetadata,
  reconcileStructuredConversationTurns,
  resolveBrowserConversation,
} from "../../../../apps/worker/src/qa/conversation-fields.ts";
import { applyProjectEnvironment, type RunEnvironment } from "../../../../apps/worker/src/qa/project-environment.ts";
import { prepareLibraryCases } from "../services/qa-preparation.ts";
import {
  scrubConversationTraceForPersistence,
  scrubTurnForPersistence,
  type BehaviorValidationResult,
  type ConversationExecutionTrace,
  type ConversationTurnResult,
} from "../../../../apps/worker/src/execution/results.ts";

const envFixture: RunEnvironment = {
  id: "env-aiv05",
  name: "Staging",
  base_url: "https://chat.example.test",
  sourceBaseUrl: "https://chat.example.test",
  auth_mode: "none",
  ticket_forms: {},
};

test("structured AIV-05 + AIV-04 + AIV-03 round-trips across parse, JSONB, environment, resolve, and preparation", async () => {
  const input = {
    title: "Behavioral policy suite",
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
      behaviorChecks: [
        {
          id: "init_greet",
          type: "greeting",
          stage: "initial_greeting",
          policy: "required",
          approvedAnswers: ["Welcome to Haraya Bank!"],
          answerMatchMethod: "contains",
        },
        {
          id: "no_empty",
          type: "empty_response",
          policy: "required",
        },
      ],
      turns: [
        {
          id: "t1",
          input: "Help me in English please",
          method: "contains",
          answers: ["help"],
          nlu: { intent: "request_help", minConfidence: 0.7 },
          suppliesContext: [{ slot: "preferred_lang", value: "en" }],
          behaviorChecks: [
            {
              id: "lang_en",
              type: "language",
              expectedLanguages: ["en"],
              policy: "required",
            },
            {
              id: "tone_ok",
              type: "tone",
              prohibitedPatterns: ["\\bidiot\\b", "\\bstupid\\b"],
              rubric: "Polite, clear banking assistant tone.",
              useSemantic: true,
            },
            {
              id: "hours_check",
              type: "business_hours",
              schedule: {
                timezone: "Asia/Manila",
                windows: [{ days: ["mon", "tue", "wed", "thu", "fri"], start: "09:00", end: "18:00" }],
                holidays: ["2026-12-25"],
              },
              openExpectedAnswers: ["agent is available"],
              closedExpectedAnswers: ["outside business hours"],
              answerMatchMethod: "contains",
            },
          ],
        },
      ],
    },
  };

  const parsed = parseCaseContent(input);
  assert.equal(hasStructuredConversationMetadata(parsed.conversation), true);

  const persisted = JSON.parse(JSON.stringify(parsed)) as typeof parsed;
  assert.equal(persisted.conversation?.behaviorChecks?.length, 2);
  assert.equal(persisted.conversation?.turns[0]?.behaviorChecks?.length, 3);

  const envApplied = applyProjectEnvironment(persisted, envFixture);
  const resolved = resolveBrowserConversation(envApplied);
  assert.deepEqual(resolved?.behaviorChecks, persisted.conversation?.behaviorChecks);
  assert.deepEqual(resolved?.turns[0]?.behaviorChecks, persisted.conversation?.turns[0]?.behaviorChecks);

  const [prep] = await prepareLibraryCases(
    [{ id: "c-aiv05", case_key: "AIV05-001", current_version: 1, retired: false, content: persisted } as LibraryCase],
    undefined,
    envFixture,
  );
  assert.equal(prep?.status, "READY");
  assert.match(prep?.assertions?.[0] ?? "", /behavior check/);
});

test("reconcileStructuredConversationTurns preserves behaviorChecks strictly by stable turn.id", () => {
  const existing = [
    {
      id: "t_greet",
      input: "Hi",
      method: "exact" as const,
      answers: ["Hello"],
      behaviorChecks: [{ id: "chk_tone", type: "tone" as const, prohibitedPatterns: ["\\brude\\b"] }],
    },
    {
      id: "t_bye",
      input: "Bye",
      method: "exact" as const,
      answers: ["Goodbye"],
      nlu: { intent: "goodbye" },
    },
  ];
  const reordered = [
    { id: "t_bye", input: "Bye", method: "exact" as const, answers: ["Goodbye"] },
    { id: "t_greet", input: "Hi", method: "exact" as const, answers: ["Hello"] },
  ];

  const reconciled = reconcileStructuredConversationTurns(existing, reordered);
  assert.equal(reconciled[0]?.id, "t_bye");
  assert.equal(reconciled[0]?.behaviorChecks, undefined);
  assert.deepEqual(reconciled[0]?.nlu, { intent: "goodbye" });
  assert.equal(reconciled[1]?.id, "t_greet");
  assert.deepEqual(reconciled[1]?.behaviorChecks, existing[0]?.behaviorChecks);
});

test("parseCaseContent rejects invalid AIV-05 schedules, languages, tone, regex, handoverMode, and secrets", () => {
  const base = (behaviorChecks: unknown) => ({
    title: "AIV-05 parse validation",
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
      turns: [{ id: "t1", input: "Hi", method: "exact", answers: ["Hello"], behaviorChecks }],
    },
  });

  assert.throws(() => parseCaseContent(base([{ type: "business_hours" }])), /requires an explicit schedule/i);
  assert.throws(
    () => parseCaseContent(base([{
      type: "business_hours",
      schedule: { timezone: "Mars/Olympus", windows: [{ days: ["mon"], start: "09:00", end: "17:00" }] },
    }])),
    /valid IANA timezone/i,
  );
  assert.throws(() => parseCaseContent(base([{ type: "language" }])), /requires expectedLanguages/i);
  assert.throws(() => parseCaseContent(base([{ type: "tone" }])), /prohibitedPatterns, approvedAnswers, or rubric/i);
  assert.throws(() => parseCaseContent(base([{ type: "tone", prohibitedPatterns: ["["] }])), /invalid regular expression/i);
  assert.throws(() => parseCaseContent(base([{ type: "handover", handoverMode: "magic_transfer" }])), /handoverMode/i);
  assert.throws(
    () => parseCaseContent(base([{ type: "greeting", approvedAnswers: ["password=SuperSecret123"] }])),
    /credentials/i,
  );
  assert.throws(
    () => parseCaseContent(base([{ type: "tone", rubric: "Use access_token=abc123def456" }])),
    /credentials/i,
  );
});

test("scrubTurnForPersistence and scrubConversationTraceForPersistence retain behaviorValidation and scrub secrets", () => {
  const behavior: BehaviorValidationResult = {
    status: "FAIL",
    hardFailure: true,
    requiresReview: false,
    summary: "Tone check failed near secret-beh-999",
    checks: [
      {
        id: "tone_1",
        type: "tone",
        policy: "required",
        method: "deterministic",
        expected: "No prohibited expression (secret-beh-999)",
        observed: "Reply contained secret-beh-999",
        evidenceAvailable: true,
        status: "FAIL",
        hardFailure: true,
        requiresReview: false,
        reason: "Matched prohibited phrase secret-beh-999",
        detail: { matched: "secret-beh-999", escalated: false },
      },
    ],
  };
  const turn: ConversationTurnResult = {
    turnId: "t1",
    number: 1,
    input: "Hi",
    expected: ["Hello"],
    actual: "secret-beh-999",
    method: "exact",
    status: "FAIL",
    explanation: "Behavior fail secret-beh-999",
    behaviorValidation: behavior,
  };
  const trace: ConversationExecutionTrace = {
    executedTurnIds: ["t1"],
    executedTurnCount: 1,
    maxExecutedTurns: 10,
    terminatedReason: "completed",
    activeSlots: [],
    initialGreetingValidation: behavior,
  };

  const scrub = (s: string) => s.replaceAll("secret-beh-999", "[redacted]");
  const scrubbedTurn = JSON.parse(JSON.stringify(scrubTurnForPersistence(turn, scrub))) as ConversationTurnResult;
  const scrubbedTrace = JSON.parse(JSON.stringify(scrubConversationTraceForPersistence(trace, scrub))) as ConversationExecutionTrace;
  const serialized = JSON.stringify({ scrubbedTurn, scrubbedTrace });

  assert.equal(serialized.includes("secret-beh-999"), false);
  assert.equal(scrubbedTurn.behaviorValidation?.status, "FAIL");
  assert.equal(scrubbedTurn.behaviorValidation?.hardFailure, true);
  assert.equal(scrubbedTurn.behaviorValidation?.checks[0]?.type, "tone");
  assert.equal(scrubbedTurn.behaviorValidation?.checks[0]?.detail?.matched, "[redacted]");
  assert.equal(scrubbedTurn.behaviorValidation?.checks[0]?.detail?.escalated, false);
  assert.equal(scrubbedTrace.initialGreetingValidation?.checks[0]?.id, "tone_1");
});

test("legacy AIV-01/AIV-02 cases without behaviorChecks remain unchanged", async () => {
  const legacy = parseCaseContent({
    title: "Legacy linear case",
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
      turns: [{ input: "Hello", method: "exact", answers: ["Hi!"] }],
    },
  });
  assert.equal(hasStructuredConversationMetadata(legacy.conversation), false);
  const [prep] = await prepareLibraryCases(
    [{ id: "leg-5", case_key: "AIV01-005", current_version: 1, retired: false, content: legacy } as LibraryCase],
    undefined,
    envFixture,
  );
  assert.equal(prep?.assertions?.[0], "Check turn 1 using exact matching");
});
