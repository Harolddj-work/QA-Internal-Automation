import assert from "node:assert/strict";
import test from "node:test";
import { parseAsyncVerificationConfig } from "../../qa/async-verification.ts";
import {
  createAsyncAdapterRegistry,
  runAsyncVerification,
  type AsyncVerificationAdapter,
} from "../async-verification-runner.ts";
import { createMutationLedger } from "../mutation-ledger.ts";
import { createDependencyRun, dependencyScope } from "../dependency-run.ts";
import type { QaCaseContent } from "../../qa/contracts.ts";
import type { InstructionCase } from "../runner.ts";
import type { CaseResult } from "../results.ts";

const noOpSleep = async (ms: number, signal?: AbortSignal) => {
  if (signal?.aborted) throw new Error("Aborted");
  void ms;
};

test("G6: parseAsyncVerificationConfig validates bounds and forbids credential identifiers", () => {
  const valid = parseAsyncVerificationConfig({
    source: "zendesk_classification",
    target: "ticket_topic",
    expectedField: "assigned_topic",
    expectedState: "REG Card Replacement Request",
    pollIntervalMs: 500,
    maxWaitMs: 5000,
    maxAttempts: 5,
    pendingStates: ["pending", "classifying"],
    terminalFailureStates: ["unclassified", "error"],
  });
  assert.equal(valid.source, "zendesk_classification");
  assert.equal(valid.maxAttempts, 5);

  assert.throws(
    () =>
      parseAsyncVerificationConfig({
        source: "zendesk_ticket",
        target: "ticket",
        expectedField: "status",
        expectedState: "open",
        pollIntervalMs: 10_000,
        maxWaitMs: 5_000,
      }),
    /pollIntervalMs cannot exceed maxWaitMs/i,
  );

  assert.throws(
    () =>
      parseAsyncVerificationConfig({
        source: "zendesk_ticket",
        target: "secret_token_target",
        expectedField: "status",
        expectedState: "open",
      }),
    /credentials or secrets/i,
  );
});

test("G6: immediate success, delayed success, and pending-to-terminal transition", async () => {
  const immediateAdapter: AsyncVerificationAdapter = {
    source: "zendesk_ticket",
    readOnly: true,
    probe: async (ctx) => ({
      kind: "observed",
      recordId: ctx.correlationId,
      value: "solved",
      state: "solved",
      projectId: ctx.projectId,
      environmentId: ctx.environmentId,
    }),
  };

  const immediate = await runAsyncVerification({
    config: parseAsyncVerificationConfig({
      source: "zendesk_ticket",
      target: "ticket_402",
      expectedField: "status",
      expectedState: "solved",
      pollIntervalMs: 100,
      maxWaitMs: 1000,
      maxAttempts: 3,
    }),
    registry: createAsyncAdapterRegistry([immediateAdapter]),
    projectId: "proj-1",
    environmentId: "env-1",
    runId: "run-1",
    correlationId: "402",
    sleepFn: noOpSleep,
  });
  assert.equal(immediate.passed, true);
  assert.equal(immediate.classification, "confirmed_expected");
  assert.equal(immediate.evidence.attempts, 1);

  let calls = 0;
  const delayedAdapter: AsyncVerificationAdapter = {
    source: "zendesk_classification",
    readOnly: true,
    probe: async (ctx) => {
      calls += 1;
      if (calls < 3) {
        return { kind: "observed", recordId: ctx.correlationId, value: "classifying", state: "classifying" };
      }
      return { kind: "observed", recordId: ctx.correlationId, value: "REG Card Replacement Request", state: "classified" };
    },
  };

  const delayed = await runAsyncVerification({
    config: parseAsyncVerificationConfig({
      source: "zendesk_classification",
      target: "ticket_topic",
      expectedField: "assigned_topic",
      expectedState: "REG Card Replacement Request",
      pendingStates: ["classifying"],
      pollIntervalMs: 100,
      maxWaitMs: 2000,
      maxAttempts: 5,
    }),
    registry: createAsyncAdapterRegistry([delayedAdapter]),
    projectId: "proj-1",
    environmentId: null,
    runId: "run-1",
    correlationId: "ticket_99",
    sleepFn: noOpSleep,
  });
  assert.equal(delayed.passed, true);
  assert.equal(delayed.classification, "confirmed_expected");
  assert.equal(delayed.evidence.attempts, 3);
  assert.equal(delayed.evidence.observations.length, 3);
});

test("REG-S5-008 matches only the exact topic leaf on the submitted ticket", async () => {
  const expectedState = "QA Regression Custom Topic QA6230EC";
  for (const [leaf, passed] of [[expectedState, true], [expectedState + "1", false], ["Other topic", false]] as const) {
    const outcome = await runAsyncVerification({
      config: parseAsyncVerificationConfig({
        source: "zendesk_classification", target: "assigned_topic", expectedField: "assigned_topic",
        expectedState, match: "exact", maxAttempts: 1,
      }),
      registry: createAsyncAdapterRegistry([{
        source: "zendesk_classification", readOnly: true,
        probe: async ctx => ({
          kind: "observed", recordId: ctx.correlationId, value: "Account::Account activation::" + leaf, state: "classified",
        }),
      }]),
      matchTopicLeaf: true, projectId: "sandbox", environmentId: null, runId: "run", correlationId: "402",
    });
    assert.equal(outcome.passed, passed);
  }
});

test("G6: incorrect terminal state, pending timeout, cancellation, rate limiting, auth failure, malformed response, and missing capability", async () => {
  // 1. Incorrect terminal state -> FAIL (not reviewRequired)
  const wrongTerminal = await runAsyncVerification({
    config: parseAsyncVerificationConfig({
      source: "zendesk_classification",
      target: "ticket_topic",
      expectedField: "assigned_topic",
      expectedState: "FCR - Credit Card",
      pendingStates: ["pending"],
      terminalFailureStates: ["FCR - General"],
      pollIntervalMs: 100,
      maxWaitMs: 1000,
      maxAttempts: 3,
    }),
    registry: createAsyncAdapterRegistry([
      {
        source: "zendesk_classification",
        readOnly: true,
        probe: async (ctx) => ({ kind: "observed", recordId: ctx.correlationId, value: "FCR - General", state: "FCR - General" }),
      },
    ]),
    projectId: "proj-1",
    environmentId: null,
    runId: "run-1",
    correlationId: "t1",
    sleepFn: noOpSleep,
  });
  assert.equal(wrongTerminal.passed, false);
  assert.equal(wrongTerminal.classification, "confirmed_unexpected_terminal");
  assert.equal(wrongTerminal.reviewRequired, undefined);

  // 2. Pending timeout -> reviewRequired (NOT automatic product defect)
  const timedOut = await runAsyncVerification({
    config: parseAsyncVerificationConfig({
      source: "zendesk_classification",
      target: "ticket_topic",
      expectedField: "assigned_topic",
      expectedState: "FCR - Credit Card",
      pendingStates: ["classifying"],
      pollIntervalMs: 100,
      maxWaitMs: 1000,
      maxAttempts: 3,
    }),
    registry: createAsyncAdapterRegistry([
      {
        source: "zendesk_classification",
        readOnly: true,
        probe: async (ctx) => ({ kind: "observed", recordId: ctx.correlationId, value: "classifying", state: "classifying" }),
      },
    ]),
    projectId: "proj-1",
    environmentId: null,
    runId: "run-1",
    correlationId: "t2",
    sleepFn: noOpSleep,
  });
  assert.equal(timedOut.classification, "pending_timeout");
  assert.equal(timedOut.reviewRequired, true);
  assert.equal(timedOut.evidence.attempts, 3);

  // 3. Cancellation via AbortSignal
  const controller = new AbortController();
  controller.abort();
  const cancelled = await runAsyncVerification({
    config: parseAsyncVerificationConfig({
      source: "zendesk_ticket",
      target: "t3",
      expectedField: "status",
      expectedState: "open",
    }),
    registry: createAsyncAdapterRegistry([]),
    projectId: "proj-1",
    environmentId: null,
    runId: "run-1",
    signal: controller.signal,
    sleepFn: noOpSleep,
  });
  assert.equal(cancelled.classification, "cancelled");

  // 4. Rate limiting with Retry-After respected then recovered
  let rateAttempts = 0;
  let waitedMs = 0;
  const rateRecovered = await runAsyncVerification({
    config: parseAsyncVerificationConfig({
      source: "zendesk_ticket",
      target: "t4",
      expectedField: "status",
      expectedState: "open",
      pollIntervalMs: 100,
      maxWaitMs: 5000,
      maxAttempts: 3,
    }),
    registry: createAsyncAdapterRegistry([
      {
        source: "zendesk_ticket",
        readOnly: true,
        probe: async (ctx) => {
          rateAttempts += 1;
          if (rateAttempts === 1) return { kind: "rate_limited", retryAfterMs: 450, detail: "HTTP 429" };
          return { kind: "observed", recordId: ctx.correlationId, value: "open", state: "open" };
        },
      },
    ]),
    projectId: "proj-1",
    environmentId: null,
    runId: "run-1",
    correlationId: "t4",
    sleepFn: async (ms) => {
      waitedMs = ms;
    },
  });
  assert.equal(rateRecovered.passed, true);
  assert.equal(waitedMs, 450);

  // 5. Auth failure -> authFailure = true, stops immediately after 1 attempt
  const authFailed = await runAsyncVerification({
    config: parseAsyncVerificationConfig({
      source: "zendesk_ticket",
      target: "t5",
      expectedField: "status",
      expectedState: "open",
      maxAttempts: 5,
    }),
    registry: createAsyncAdapterRegistry([
      {
        source: "zendesk_ticket",
        readOnly: true,
        probe: async () => ({ kind: "auth_failed", httpStatus: 401, detail: "Session expired" }),
      },
    ]),
    projectId: "proj-1",
    environmentId: null,
    runId: "run-1",
    sleepFn: noOpSleep,
  });
  assert.equal(authFailed.classification, "auth_failed");
  assert.equal(authFailed.authFailure, true);
  assert.equal(authFailed.evidence.attempts, 1);

  // 6. Malformed response -> environment_error + reviewRequired
  const malformed = await runAsyncVerification({
    config: parseAsyncVerificationConfig({
      source: "zendesk_ticket",
      target: "t6",
      expectedField: "status",
      expectedState: "open",
    }),
    registry: createAsyncAdapterRegistry([
      {
        source: "zendesk_ticket",
        readOnly: true,
        probe: async () => ({ kind: "malformed", detail: "Invalid JSON schema" }),
      },
    ]),
    projectId: "proj-1",
    environmentId: null,
    runId: "run-1",
    sleepFn: noOpSleep,
  });
  assert.equal(malformed.classification, "environment_error");
  assert.equal(malformed.reviewRequired, true);

  // 7. Missing capability (unregistered source) -> missing_capability + reviewRequired
  const missingCap = await runAsyncVerification({
    config: parseAsyncVerificationConfig({
      source: "zendesk_classification",
      target: "t7",
      expectedField: "assigned_topic",
      expectedState: "Topic A",
    }),
    registry: createAsyncAdapterRegistry([]),
    projectId: "proj-1",
    environmentId: null,
    runId: "run-1",
    sleepFn: noOpSleep,
  });
  assert.equal(missingCap.classification, "missing_capability");
  assert.equal(missingCap.reviewRequired, true);
});

test("G6: enforces record correlation, cross-project isolation, cross-environment isolation, and secret redaction", async () => {
  // Wrong record correlation
  const wrongRecord = await runAsyncVerification({
    config: parseAsyncVerificationConfig({
      source: "zendesk_ticket",
      target: "ticket",
      expectedField: "status",
      expectedState: "open",
    }),
    registry: createAsyncAdapterRegistry([
      {
        source: "zendesk_ticket",
        readOnly: true,
        probe: async () => ({ kind: "observed", recordId: "OTHER_999", value: "open" }),
      },
    ]),
    projectId: "proj-1",
    environmentId: "env-1",
    runId: "run-1",
    correlationId: "OWNED_402",
    sleepFn: noOpSleep,
  });
  assert.equal(wrongRecord.classification, "invalid_config");
  assert.match(wrongRecord.evidence.detail, /correlation mismatch/i);

  // Cross-project isolation
  const crossProject = await runAsyncVerification({
    config: parseAsyncVerificationConfig({
      source: "zendesk_ticket",
      target: "ticket",
      expectedField: "status",
      expectedState: "open",
    }),
    registry: createAsyncAdapterRegistry([
      {
        source: "zendesk_ticket",
        readOnly: true,
        probe: async () => ({ kind: "observed", recordId: "402", value: "open", projectId: "proj-OTHER" }),
      },
    ]),
    projectId: "proj-1",
    environmentId: "env-1",
    runId: "run-1",
    correlationId: "402",
    sleepFn: noOpSleep,
  });
  assert.equal(crossProject.classification, "invalid_config");
  assert.match(crossProject.evidence.detail, /cross-project/i);

  // Cross-environment isolation
  const crossEnv = await runAsyncVerification({
    config: parseAsyncVerificationConfig({
      source: "zendesk_ticket",
      target: "ticket",
      expectedField: "status",
      expectedState: "open",
    }),
    registry: createAsyncAdapterRegistry([
      {
        source: "zendesk_ticket",
        readOnly: true,
        probe: async () => ({ kind: "observed", recordId: "402", value: "open", projectId: "proj-1", environmentId: "env-PROD" }),
      },
    ]),
    projectId: "proj-1",
    environmentId: "env-SANDBOX",
    runId: "run-1",
    correlationId: "402",
    sleepFn: noOpSleep,
  });
  assert.equal(crossEnv.classification, "invalid_config");
  assert.match(crossEnv.evidence.detail, /cross-environment/i);

  // Secret redaction in polling evidence
  const redacted = await runAsyncVerification({
    config: parseAsyncVerificationConfig({
      source: "zendesk_ticket",
      target: "ticket",
      expectedField: "status",
      expectedState: "open",
    }),
    registry: createAsyncAdapterRegistry([
      {
        source: "zendesk_ticket",
        readOnly: true,
        probe: async () => ({ kind: "transient_error", detail: "Bearer superSecretJwt123 failed" }),
      },
    ]),
    projectId: "proj-1",
    environmentId: null,
    runId: "run-1",
    sensitiveValues: ["superSecretJwt123"],
    sleepFn: noOpSleep,
  });
  assert.ok(!redacted.evidence.detail.includes("superSecretJwt123"));
  assert.ok(redacted.evidence.detail.includes("[redacted]"));
});

test("G6: integrates with G2 dependency outputs and G4 deferred cleanup", async () => {
  const ledger = createMutationLedger({
    projectId: "proj-1",
    environmentId: null,
    runId: "run-g6",
    runToken: "QA-G60001",
  });
  ledger.registerCreated({
    fixtureId: "topic_88",
    fixtureName: "TOPIC-QA-G60001-1",
    resourceType: "topic",
    producerCaseKey: "REG-S5-007",
  });

  let cleanedUp = false;
  ledger.scheduleDeferredCleanup({
    id: "cleanup-topic-88",
    producerCaseKey: "REG-S5-007",
    dependentCaseKeys: ["REG-S5-008"],
    fixtureId: "topic_88",
    actionLabel: "Delete synthetic topic",
    executeFn: async () => {
      cleanedUp = true;
      return { ok: true, detail: "Deleted topic_88" };
    },
  });

  const makeCase = (id: string, expected: string): InstructionCase =>
    ({
      testCaseId: id,
      sourceSheet: "Sprint5",
      sourceRow: 2,
      status: "READY",
      defaultAssertionApplied: false,
      verificationRequirements: [],
      unmappableSteps: [],
      clarificationQuestions: [],
      requiredAdapters: ["playwright"],
      executionProfile: { mode: "browser", conversationTransport: null },
      actions: [{ type: "navigate", url: "https://example.test", sourceStep: "Nav", mappingSource: "deterministic" }],
      assertions: [{ type: "text", locator: { strategy: "css", value: "#topic" }, expected, match: "exact", mappingSource: "deterministic" }],
    }) as unknown as InstructionCase;

  const c7 = makeCase("REG-S5-007", "ok");
  const c8 = makeCase("REG-S5-008", "detectedTopic");

  const contents = new Map<string, QaCaseContent>([
    [
      "REG-S5-007",
      {
        title: "Create topic",
        precondition: "Admin",
        testData: "",
        steps: "Create",
        expected: "ok",
        method: "exact",
        assertionMethods: {},
        draft: false,
        dependencies: { outputs: [{ name: "detectedTopic", type: "string", source: "asyncObservedState" }] },
      },
    ],
    [
      "REG-S5-008",
      {
        title: "Verify topic",
        precondition: "REG-S5-007",
        testData: "",
        steps: "Verify",
        expected: "detectedTopic",
        method: "exact",
        assertionMethods: {},
        draft: false,
        dependencies: {
          requires: [{ caseKey: "REG-S5-007", version: 1, inputs: [{ output: "detectedTopic", type: "string", assertion: 1 }] }],
        },
      },
    ],
  ]);

  const depRun = createDependencyRun(
    [c8, c7],
    contents,
    dependencyScope("proj-1", null, "run-g6", [
      { key: "REG-S5-007", version: 1, caseId: "c7" },
      { key: "REG-S5-008", version: 1, caseId: "c8" },
    ]),
    "QA-G60001",
    new Set(["https://example.test"]),
  );

  depRun.commit(
    c7,
    {
      testCaseId: "REG-S5-007",
      sourceSheet: "Sprint5",
      sourceRow: 2,
      disposition: "EXECUTED",
      status: "PASS",
      attempts: [
        {
          testCaseId: "REG-S5-007",
          sourceSheet: "Sprint5",
          sourceRow: 2,
          attempt: 1,
          startedAt: new Date().toISOString(),
          finishedAt: new Date().toISOString(),
          status: "PASS",
          actions: [],
          assertions: [],
          runtime: { asyncObservedState: "TOPIC-QA-G60001-1" },
          errors: [],
        },
      ],
    } as unknown as CaseResult,
    null,
  );

  const resolved = depRun.resolve(c8);
  assert.ok("values" in resolved);
  assert.equal(resolved.values.get(1), "TOPIC-QA-G60001-1");

  await ledger.markCaseCompleted("REG-S5-007");
  assert.equal(cleanedUp, false);
  await ledger.markCaseCompleted("REG-S5-008");
  assert.equal(cleanedUp, true);
});
