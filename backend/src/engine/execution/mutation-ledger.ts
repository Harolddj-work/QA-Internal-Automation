export interface MutationScope {
  projectId: string;
  environmentId: string | null;
  runId: string;
  runToken: string;
}

export interface OwnedFixtureRecord {
  fixtureId: string;
  fixtureName: string;
  resourceType: string;
  producerCaseKey: string;
  parentId?: string;
  status?: string;
  projectId: string;
  environmentId: string | null;
  runId: string;
  createdAt: string;
  receipt: {
    operation: "create" | "reconciled";
    correlationToken: string;
  };
}

export type CleanupStatus =
  | "CLEANED"
  | "RESTORED"
  | "FAILED"
  | "UNVERIFIED"
  | "SKIPPED_UNOWNED";

export interface CleanupRecord {
  id: string;
  producerCaseKey: string;
  actionLabel: string;
  fixtureId?: string;
  status: CleanupStatus;
  reason: "dependents_completed" | "run_complete" | "run_failed" | "run_cancelled" | "explicit_restore";
  detail: string;
  completedAt: string;
}

export class UnownedRecordMutationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnownedRecordMutationError";
  }
}

export class DuplicateFixtureCreationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DuplicateFixtureCreationError";
  }
}

export type ReconcileProbeResult =
  | { status: "found_owned"; fixtureId: string; fixtureName: string; parentId?: string; recordStatus?: string }
  | { status: "not_found" }
  | { status: "ambiguous"; reason: string };

export type ReconcileOutcome =
  | { outcome: "reconciled_existing"; record: OwnedFixtureRecord }
  | { outcome: "not_created" }
  | { outcome: "ambiguous_stop"; reason: string };

interface DeferredCleanupTask {
  id: string;
  producerCaseKey: string;
  dependentCaseKeys: Set<string>;
  fixtureId?: string;
  actionLabel: string;
  executeFn: () => Promise<{ ok: boolean; detail: string; status?: CleanupStatus }>;
  executed: boolean;
}

const normalizeKey = (value: string) => value.trim().toLowerCase();

/**
 * Run-scoped ownership, duplicate-prevention, uncertain-mutation reconciliation,
 * configuration snapshot restoration, and deferred cleanup ledger.
 */
export function createMutationLedger(scope: MutationScope) {
  const ownedById = new Map<string, OwnedFixtureRecord>();
  const creationKeys = new Map<string, string>(); // `${producer}::${resourceType}::${name}` -> fixtureId
  const originalSnapshots = new Map<string, Readonly<Record<string, string | number | boolean | null>>>();
  const deferredTasks: DeferredCleanupTask[] = [];
  const completedCases = new Set<string>();
  const cleanupRecords: CleanupRecord[] = [];
  let nameSequence = 0;

  function generateUniqueFixtureName(prefix: string, producerCaseKey: string): string {
    nameSequence += 1;
    const cleanPrefix = prefix.trim().replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 32) || "QA";
    const cleanCase = producerCaseKey.trim().replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 24) || "CASE";
    return `${cleanPrefix}-${scope.runToken}-${cleanCase}-${nameSequence}`;
  }

  function registerCreated(input: {
    fixtureId: string;
    fixtureName: string;
    resourceType: string;
    producerCaseKey: string;
    parentId?: string;
    status?: string;
    reconciled?: boolean;
  }): OwnedFixtureRecord {
    const id = input.fixtureId.trim();
    const name = input.fixtureName.trim();
    if (!id || !name) {
      throw new Error("Owned fixture registration requires a non-empty fixtureId and fixtureName.");
    }
    const dedupeKey = `${normalizeKey(input.producerCaseKey)}::${normalizeKey(input.resourceType)}::${normalizeKey(name)}`;
    const existingId = creationKeys.get(dedupeKey);
    if (existingId && existingId !== id) {
      throw new DuplicateFixtureCreationError(
        `Duplicate creation prevented: ${input.producerCaseKey} already created ${input.resourceType} "${name}" (id: ${existingId}) in this run.`,
      );
    }
    const existingById = ownedById.get(id);
    if (existingById) {
      return existingById;
    }

    const record: OwnedFixtureRecord = Object.freeze({
      fixtureId: id,
      fixtureName: name,
      resourceType: input.resourceType,
      producerCaseKey: input.producerCaseKey,
      ...(input.parentId ? { parentId: input.parentId } : {}),
      ...(input.status ? { status: input.status } : {}),
      projectId: scope.projectId,
      environmentId: scope.environmentId,
      runId: scope.runId,
      createdAt: new Date().toISOString(),
      receipt: Object.freeze({
        operation: input.reconciled ? "reconciled" : "create",
        correlationToken: scope.runToken,
      }),
    });
    ownedById.set(id, record);
    creationKeys.set(dedupeKey, id);
    return record;
  }

  function verifyOwnership(
    fixtureId: string,
    expected?: {
      projectId?: string;
      environmentId?: string | null;
      runId?: string;
      resourceType?: string;
    },
  ): { owned: true; record: OwnedFixtureRecord } | { owned: false; reason: string } {
    const id = fixtureId.trim();
    const record = ownedById.get(id);
    if (!record) {
      return {
        owned: false,
        reason: `Refused operation on unowned record "${id}": record was not created and registered in this run.`,
      };
    }
    if (expected?.projectId !== undefined && record.projectId !== expected.projectId) {
      return { owned: false, reason: `Record "${id}" belongs to a different project.` };
    }
    if (expected?.environmentId !== undefined && record.environmentId !== expected.environmentId) {
      return { owned: false, reason: `Record "${id}" belongs to a different environment.` };
    }
    if (expected?.runId !== undefined && record.runId !== expected.runId) {
      return { owned: false, reason: `Record "${id}" belongs to a different run.` };
    }
    if (expected?.resourceType !== undefined && record.resourceType !== expected.resourceType) {
      return {
        owned: false,
        reason: `Record "${id}" has type "${record.resourceType}", expected "${expected.resourceType}".`,
      };
    }
    return { owned: true, record };
  }

  function assertSafeToMutate(
    fixtureId: string,
    operation: "update" | "delete" | "publish",
    resourceType?: string,
  ): OwnedFixtureRecord {
    const check = verifyOwnership(fixtureId, {
      projectId: scope.projectId,
      environmentId: scope.environmentId,
      runId: scope.runId,
      ...(resourceType ? { resourceType } : {}),
    });
    if (!check.owned) {
      throw new UnownedRecordMutationError(`Cannot ${operation} record: ${check.reason}`);
    }
    return check.record;
  }

  async function reconcileUncertainCreate(params: {
    producerCaseKey: string;
    resourceType: string;
    expectedName: string;
    probeFn: () => Promise<ReconcileProbeResult>;
  }): Promise<ReconcileOutcome> {
    const dedupeKey = `${normalizeKey(params.producerCaseKey)}::${normalizeKey(params.resourceType)}::${normalizeKey(params.expectedName)}`;
    const existingId = creationKeys.get(dedupeKey);
    if (existingId) {
      const existing = ownedById.get(existingId);
      if (existing) {
        return { outcome: "reconciled_existing", record: existing };
      }
    }

    const probe = await params.probeFn();
    if (probe.status === "not_found") {
      return { outcome: "not_created" };
    }
    if (probe.status === "ambiguous") {
      return { outcome: "ambiguous_stop", reason: probe.reason };
    }

    // Require that the reconciled name contains this run's correlation token so
    // we never adopt an unrelated pre-existing record solely by partial name match.
    if (!probe.fixtureName.includes(scope.runToken)) {
      return {
        outcome: "ambiguous_stop",
        reason: `Reconciliation rejected "${probe.fixtureName}": record does not carry current run correlation token (${scope.runToken}).`,
      };
    }

    const record = registerCreated({
      fixtureId: probe.fixtureId,
      fixtureName: probe.fixtureName,
      resourceType: params.resourceType,
      producerCaseKey: params.producerCaseKey,
      ...(probe.parentId ? { parentId: probe.parentId } : {}),
      ...(probe.recordStatus ? { status: probe.recordStatus } : {}),
      reconciled: true,
    });
    return { outcome: "reconciled_existing", record };
  }

  function recordOriginalSnapshot(
    targetKey: string,
    values: Record<string, string | number | boolean | null>,
  ): void {
    const key = normalizeKey(targetKey);
    if (!originalSnapshots.has(key)) {
      originalSnapshots.set(key, Object.freeze({ ...values }));
    }
  }

  function getOriginalSnapshot(targetKey: string) {
    return originalSnapshots.get(normalizeKey(targetKey));
  }

  async function restoreConfiguration(params: {
    targetKey: string;
    producerCaseKey: string;
    actionLabel: string;
    restoreFn: (original: Readonly<Record<string, string | number | boolean | null>>) => Promise<void>;
    verifyFn: (original: Readonly<Record<string, string | number | boolean | null>>) => Promise<boolean>;
  }): Promise<CleanupRecord> {
    const snapshot = getOriginalSnapshot(params.targetKey);
    if (!snapshot) {
      const record: CleanupRecord = {
        id: `restore:${params.targetKey}`,
        producerCaseKey: params.producerCaseKey,
        actionLabel: params.actionLabel,
        status: "UNVERIFIED",
        reason: "explicit_restore",
        detail: `No verified original snapshot recorded for "${params.targetKey}"; restoration cannot be confirmed.`,
        completedAt: new Date().toISOString(),
      };
      cleanupRecords.push(record);
      return record;
    }

    try {
      await params.restoreFn(snapshot);
      const verified = await params.verifyFn(snapshot);
      const record: CleanupRecord = {
        id: `restore:${params.targetKey}`,
        producerCaseKey: params.producerCaseKey,
        actionLabel: params.actionLabel,
        status: verified ? "RESTORED" : "UNVERIFIED",
        reason: "explicit_restore",
        detail: verified
          ? `Configuration "${params.targetKey}" restored to verified original values.`
          : `Configuration "${params.targetKey}" restoration could not be verified after restore attempt.`,
        completedAt: new Date().toISOString(),
      };
      cleanupRecords.push(record);
      return record;
    } catch (error) {
      const record: CleanupRecord = {
        id: `restore:${params.targetKey}`,
        producerCaseKey: params.producerCaseKey,
        actionLabel: params.actionLabel,
        status: "FAILED",
        reason: "explicit_restore",
        detail: `Configuration restoration failed: ${error instanceof Error ? error.message : String(error)}`,
        completedAt: new Date().toISOString(),
      };
      cleanupRecords.push(record);
      return record;
    }
  }

  function scheduleDeferredCleanup(task: {
    id: string;
    producerCaseKey: string;
    dependentCaseKeys: readonly string[];
    fixtureId?: string;
    actionLabel: string;
    executeFn: () => Promise<{ ok: boolean; detail: string; status?: CleanupStatus }>;
  }): void {
    const deps = new Set<string>([
      normalizeKey(task.producerCaseKey),
      ...task.dependentCaseKeys.map(normalizeKey),
    ]);
    deferredTasks.push({
      id: task.id,
      producerCaseKey: task.producerCaseKey,
      dependentCaseKeys: deps,
      ...(task.fixtureId ? { fixtureId: task.fixtureId } : {}),
      actionLabel: task.actionLabel,
      executeFn: task.executeFn,
      executed: false,
    });
  }

  async function runTask(
    task: DeferredCleanupTask,
    reason: CleanupRecord["reason"],
  ): Promise<CleanupRecord> {
    task.executed = true;
    if (task.fixtureId) {
      const check = verifyOwnership(task.fixtureId, {
        projectId: scope.projectId,
        environmentId: scope.environmentId,
        runId: scope.runId,
      });
      if (!check.owned) {
        const skipped: CleanupRecord = {
          id: task.id,
          producerCaseKey: task.producerCaseKey,
          actionLabel: task.actionLabel,
          fixtureId: task.fixtureId,
          status: "SKIPPED_UNOWNED",
          reason,
          detail: check.reason,
          completedAt: new Date().toISOString(),
        };
        cleanupRecords.push(skipped);
        return skipped;
      }
    }

    try {
      const outcome = await task.executeFn();
      const record: CleanupRecord = {
        id: task.id,
        producerCaseKey: task.producerCaseKey,
        actionLabel: task.actionLabel,
        ...(task.fixtureId ? { fixtureId: task.fixtureId } : {}),
        status: outcome.status ?? (outcome.ok ? "CLEANED" : "FAILED"),
        reason,
        detail: outcome.detail,
        completedAt: new Date().toISOString(),
      };
      cleanupRecords.push(record);
      return record;
    } catch (error) {
      const record: CleanupRecord = {
        id: task.id,
        producerCaseKey: task.producerCaseKey,
        actionLabel: task.actionLabel,
        ...(task.fixtureId ? { fixtureId: task.fixtureId } : {}),
        status: "FAILED",
        reason,
        detail: error instanceof Error ? error.message : String(error),
        completedAt: new Date().toISOString(),
      };
      cleanupRecords.push(record);
      return record;
    }
  }

  async function markCaseCompleted(caseKey: string): Promise<CleanupRecord[]> {
    completedCases.add(normalizeKey(caseKey));
    const executedNow: CleanupRecord[] = [];
    for (const task of deferredTasks) {
      if (task.executed) continue;
      const allDone = [...task.dependentCaseKeys].every((dep) => completedCases.has(dep));
      if (allDone) {
        executedNow.push(await runTask(task, "dependents_completed"));
      }
    }
    return executedNow;
  }

  async function flushPendingCleanups(
    reason: "run_complete" | "run_failed" | "run_cancelled",
  ): Promise<CleanupRecord[]> {
    const executedNow: CleanupRecord[] = [];
    // Execute in reverse registration order (LIFO) so child records clean up before parents.
    for (const task of [...deferredTasks].reverse()) {
      if (task.executed) continue;
      executedNow.push(await runTask(task, reason));
    }
    return executedNow;
  }

  function getSummary() {
    const hasCleanupFailures = cleanupRecords.some(
      (r) => r.status === "FAILED" || r.status === "UNVERIFIED" || r.status === "SKIPPED_UNOWNED",
    );
    return {
      ownedFixtures: [...ownedById.values()],
      cleanupRecords: [...cleanupRecords],
      hasCleanupFailures,
    };
  }

  return {
    scope,
    generateUniqueFixtureName,
    registerCreated,
    verifyOwnership,
    assertSafeToMutate,
    reconcileUncertainCreate,
    recordOriginalSnapshot,
    getOriginalSnapshot,
    restoreConfiguration,
    scheduleDeferredCleanup,
    markCaseCompleted,
    flushPendingCleanups,
    getSummary,
  };
}

export type MutationLedger = ReturnType<typeof createMutationLedger>;
