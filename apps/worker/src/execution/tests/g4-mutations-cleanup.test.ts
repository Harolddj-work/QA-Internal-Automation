import assert from "node:assert/strict";
import test from "node:test";
import { parseMutationConfig, isMutatingMode } from "../../qa/mutations.ts";
import {
  createMutationLedger,
  DuplicateFixtureCreationError,
  UnownedRecordMutationError,
} from "../mutation-ledger.ts";
import { shouldRetryAttempt } from "../attempt-policy.ts";
import { createDependencyRun, dependencyScope } from "../dependency-run.ts";
import type { QaCaseContent } from "../../qa/contracts.ts";
import type { InstructionCase } from "../runner.ts";
import type { CaseResult } from "../results.ts";

function makeInstruction(testCaseId: string, expected = "fixtureName"): InstructionCase {
  return {
    testCaseId,
    sourceSheet: "Sheet1",
    sourceRow: 2,
    status: "READY",
    defaultAssertionApplied: false,
    verificationRequirements: [],
    unmappableSteps: [],
    clarificationQuestions: [],
    requiredAdapters: ["playwright"],
    executionProfile: { mode: "browser", conversationTransport: null },
    actions: [{ type: "navigate", url: "https://example.test/admin", sourceStep: "Nav", mappingSource: "deterministic" }],
    assertions: [
      {
        type: "text",
        locator: { strategy: "css", value: "#item" },
        expected,
        match: "exact",
        mappingSource: "deterministic",
      },
    ],
  } as unknown as InstructionCase;
}

test("G4: parseMutationConfig validates modes, resourceType, and restoration verification", () => {
  const valid = parseMutationConfig({
    mode: "create",
    resourceType: "private_filter",
    uniqueNamePrefix: "QA_FILTER",
    requiresOwnershipVerification: true,
    reconcileOnUncertainOutcome: true,
    cleanup: { policy: "defer_until_dependents_complete" },
  });
  assert.equal(valid.mode, "create");
  assert.equal(isMutatingMode(valid.mode), true);
  assert.equal(isMutatingMode("read_only"), false);

  // Mutating mode without resourceType must fail
  assert.throws(() => parseMutationConfig({ mode: "create" }), /resourceType/i);
  // Configure + restore_original with verifyRestoration: false must fail
  assert.throws(
    () =>
      parseMutationConfig({
        mode: "configure",
        resourceType: "scorecard",
        cleanup: { policy: "restore_original", verifyRestoration: false },
      }),
    /verify the restored state/i,
  );
  // Forbidden secret words rejected
  assert.throws(
    () => parseMutationConfig({ mode: "create", resourceType: "secret_token" }),
    /forbidden term/i,
  );
});

test("G4: unique fixture creation, ownership validation, duplicate prevention, and refusal to modify unrelated records", () => {
  const ledger = createMutationLedger({
    projectId: "proj-1",
    environmentId: "env-1",
    runId: "run-100",
    runToken: "QA-ABCDEF",
  });

  const name1 = ledger.generateUniqueFixtureName("FILTER", "REG-S5-005");
  const name2 = ledger.generateUniqueFixtureName("FILTER", "REG-S5-005");
  assert.notEqual(name1, name2);
  assert.ok(name1.includes("QA-ABCDEF"));

  const owned = ledger.registerCreated({
    fixtureId: "flt_1001",
    fixtureName: name1,
    resourceType: "private_filter",
    producerCaseKey: "REG-S5-005",
  });
  assert.equal(owned.projectId, "proj-1");
  assert.equal(owned.runId, "run-100");

  // Duplicate creation of same producer + resourceType + fixtureName with different ID is blocked
  assert.throws(
    () =>
      ledger.registerCreated({
        fixtureId: "flt_9999",
        fixtureName: name1,
        resourceType: "private_filter",
        producerCaseKey: "REG-S5-005",
      }),
    DuplicateFixtureCreationError,
  );

  // Owned record passes verification and safe mutation check
  const safe = ledger.assertSafeToMutate("flt_1001", "update", "private_filter");
  assert.equal(safe.fixtureId, "flt_1001");

  // Unowned record (even if it existed in the app) is strictly refused
  assert.throws(() => ledger.assertSafeToMutate("flt_existing_prod", "delete"), UnownedRecordMutationError);

  // Cross-project / cross-run ownership check fails closed
  const crossProject = ledger.verifyOwnership("flt_1001", { projectId: "proj-2" });
  assert.equal(crossProject.owned, false);
  const crossRun = ledger.verifyOwnership("flt_1001", { runId: "run-999" });
  assert.equal(crossRun.owned, false);
});

test("G4: uncertain mutation outcome reconciliation reuses confirmed owned record and rejects unrelated records", async () => {
  const ledger = createMutationLedger({
    projectId: "proj-1",
    environmentId: null,
    runId: "run-200",
    runToken: "QA-112233",
  });

  // Confirmed owned record carrying run correlation token is reconciled and registered
  const reconciled = await ledger.reconcileUncertainCreate({
    producerCaseKey: "REG-S5-007",
    resourceType: "topic",
    expectedName: "TOPIC-QA-112233-1",
    probeFn: async () => ({
      status: "found_owned",
      fixtureId: "topic_77",
      fixtureName: "TOPIC-QA-112233-1",
      recordStatus: "active",
    }),
  });
  assert.equal(reconciled.outcome, "reconciled_existing");
  if (reconciled.outcome === "reconciled_existing") {
    assert.equal(reconciled.record.fixtureId, "topic_77");
    assert.equal(reconciled.record.receipt.operation, "reconciled");
  }

  // Record without current run correlation token is rejected (never adopt unrelated record by name alone)
  const rejected = await ledger.reconcileUncertainCreate({
    producerCaseKey: "REG-S5-008",
    resourceType: "topic",
    expectedName: "Existing Topic",
    probeFn: async () => ({
      status: "found_owned",
      fixtureId: "topic_prod_1",
      fixtureName: "Existing Topic",
    }),
  });
  assert.equal(rejected.outcome, "ambiguous_stop");
});

test("G4: deferred cleanup waits for final dependent, runs on failure/cancellation, and reports cleanup failures separately", async () => {
  const events: string[] = [];
  const ledger = createMutationLedger({
    projectId: "proj-1",
    environmentId: null,
    runId: "run-300",
    runToken: "QA-334455",
  });

  ledger.registerCreated({
    fixtureId: "hier_1",
    fixtureName: "HIER-QA-334455-1",
    resourceType: "hierarchy",
    producerCaseKey: "REG-S5-003",
  });

  ledger.scheduleDeferredCleanup({
    id: "cleanup-hier-1",
    producerCaseKey: "REG-S5-003",
    dependentCaseKeys: ["REG-S5-004"],
    fixtureId: "hier_1",
    actionLabel: "Delete owned hierarchy",
    executeFn: async () => {
      events.push("deleted:hier_1");
      return { ok: true, detail: "Deleted hier_1" };
    },
  });

  // Producer completes -> dependent has NOT completed yet -> cleanup must remain deferred
  const afterProducer = await ledger.markCaseCompleted("REG-S5-003");
  assert.equal(afterProducer.length, 0);
  assert.deepEqual(events, []);

  // Final dependent completes -> cleanup executes immediately
  const afterDependent = await ledger.markCaseCompleted("REG-S5-004");
  assert.equal(afterDependent.length, 1);
  assert.equal(afterDependent[0]?.status, "CLEANED");
  assert.deepEqual(events, ["deleted:hier_1"]);

  // Schedule a failing cleanup + an unowned cleanup and trigger cancellation flush
  ledger.registerCreated({
    fixtureId: "proc_2",
    fixtureName: "PROC-QA-334455-2",
    resourceType: "procedure",
    producerCaseKey: "REG-S5-009",
  });
  ledger.scheduleDeferredCleanup({
    id: "cleanup-fail",
    producerCaseKey: "REG-S5-009",
    dependentCaseKeys: [],
    fixtureId: "proc_2",
    actionLabel: "Unpublish procedure",
    executeFn: async () => {
      throw new Error("Upstream 500 during cleanup");
    },
  });
  ledger.scheduleDeferredCleanup({
    id: "cleanup-unowned",
    producerCaseKey: "REG-S5-009",
    dependentCaseKeys: [],
    fixtureId: "prod_unrelated_id",
    actionLabel: "Refused unowned delete",
    executeFn: async () => ({ ok: true, detail: "Should never run" }),
  });

  const flushed = await ledger.flushPendingCleanups("run_cancelled");
  assert.equal(flushed.length, 2);
  assert.equal(flushed.find((r) => r.id === "cleanup-fail")?.status, "FAILED");
  assert.equal(flushed.find((r) => r.id === "cleanup-unowned")?.status, "SKIPPED_UNOWNED");
  assert.equal(ledger.getSummary().hasCleanupFailures, true);
});

test("G4: configuration snapshot restoration verifies restored values and never silently claims success", async () => {
  const ledger = createMutationLedger({
    projectId: "proj-1",
    environmentId: null,
    runId: "run-400",
    runToken: "QA-556677",
  });

  let activeSetting = "Default Hierarchy";
  ledger.recordOriginalSnapshot("scorecard_1", { hierarchy: activeSetting });
  // Mutate setting
  activeSetting = "QA-556677 Hierarchy";
  // Attempting to overwrite original snapshot must preserve the original baseline
  ledger.recordOriginalSnapshot("scorecard_1", { hierarchy: activeSetting });
  assert.equal(ledger.getOriginalSnapshot("scorecard_1")?.hierarchy, "Default Hierarchy");

  // Verified restore
  const okRestore = await ledger.restoreConfiguration({
    targetKey: "scorecard_1",
    producerCaseKey: "REG-S5-004",
    actionLabel: "Restore scorecard hierarchy",
    restoreFn: async (orig) => {
      activeSetting = String(orig.hierarchy);
    },
    verifyFn: async (orig) => activeSetting === orig.hierarchy,
  });
  assert.equal(okRestore.status, "RESTORED");

  // Unverified restore must be reported as UNVERIFIED (not RESTORED)
  const unverified = await ledger.restoreConfiguration({
    targetKey: "scorecard_1",
    producerCaseKey: "REG-S5-004",
    actionLabel: "Restore scorecard hierarchy (verification fails)",
    restoreFn: async () => undefined,
    verifyFn: async () => false,
  });
  assert.equal(unverified.status, "UNVERIFIED");
});

test("G4: unsafe retry prevention blocks automatic retries after mutationAttempted while preserving read-only retries", () => {
  assert.equal(
    shouldRetryAttempt({ status: "ERROR", transientError: true, runtime: { mutationAttempted: true } }, 1),
    false,
  );
  assert.equal(
    shouldRetryAttempt({ status: "FAIL", runtime: { mutationAttempted: true } }, 1),
    false,
  );
  // Read-only cases still retry normally
  assert.equal(
    shouldRetryAttempt({ status: "ERROR", transientError: true, runtime: {} }, 1),
    true,
  );
  assert.equal(
    shouldRetryAttempt({ status: "FAIL", runtime: {} }, 1),
    true,
  );
});

test("G4: G2 dependency runtime commits validated mutation facts and extracted values only on passing attempts", () => {
  const producer = makeInstruction("REG-S5-003");
  const consumer = makeInstruction("REG-S5-004", "createdName");
  const contents = new Map<string, QaCaseContent>([
    [
      "REG-S5-003",
      {
        title: "Create hierarchy",
        precondition: "Admin",
        testData: "",
        steps: "Create",
        expected: "Created",
        method: "exact",
        assertionMethods: {},
        draft: false,
        dependencies: {
          outputs: [
            { name: "createdId", type: "identifier", source: "fixtureId" },
            { name: "createdName", type: "string", source: "fixtureName" },
            { name: "receipt", type: "json", source: "mutationReceipt" },
          ],
        },
      },
    ],
    [
      "REG-S5-004",
      {
        title: "Apply hierarchy",
        precondition: "Admin",
        testData: "",
        steps: "Apply",
        expected: "Applied",
        method: "exact",
        assertionMethods: {},
        draft: false,
        dependencies: {
          requires: [
            {
              caseKey: "REG-S5-003",
              version: 1,
              inputs: [{ output: "createdName", type: "string", assertion: 1 }],
            },
          ],
        },
      },
    ],
  ]);

  const scope = dependencyScope("proj-1", null, "run-g4", [
    { key: "REG-S5-003", version: 1, caseId: "c1" },
    { key: "REG-S5-004", version: 1, caseId: "c2" },
  ]);

  const depRun = createDependencyRun(
    [consumer, producer],
    contents,
    scope,
    "QA-998877",
    new Set(["https://example.test"]),
  );

  // Ordered producer before consumer
  assert.equal(depRun.ordered[0]?.testCaseId, "REG-S5-003");
  assert.equal(depRun.ordered[1]?.testCaseId, "REG-S5-004");

  const producerPass: CaseResult = {
    testCaseId: "REG-S5-003",
    sourceSheet: "Sheet1",
    sourceRow: 2,
    disposition: "EXECUTED",
    status: "PASS",
    attempts: [
      {
        testCaseId: "REG-S5-003",
        sourceSheet: "Sheet1",
        sourceRow: 2,
        attempt: 1,
        startedAt: new Date().toISOString(),
        finishedAt: new Date().toISOString(),
        status: "PASS",
        actions: [],
        assertions: [],
        runtime: {
          fixtureId: "hier_42",
          fixtureName: "HIER-QA-998877-1",
          mutationReceipt: { operation: "create", correlation: "QA-998877" },
        },
        errors: [],
      },
    ],
  } as unknown as CaseResult;

  depRun.commit(producer, producerPass, null);
  const resolved = depRun.resolve(consumer);
  assert.ok("values" in resolved);
  assert.equal(resolved.values.get(1), "HIER-QA-998877-1");
});
