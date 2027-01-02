import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import {
  clearPreparedSnapshotCacheForTests,
  filterPreparedForActiveCases,
  mergeStoredPreparedCases,
  readStoredPreparedCases,
  restoreTabPreparations,
  summarizePreparedVerificationSources,
  type StorageLike,
} from "../services/prepared-state-storage.ts";
import type { CasePreparation } from "../../reviews/services/qa-workflow.ts";

function createMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
    removeItem: (key) => {
      map.delete(key);
    },
  };
}

describe("prepared-state-storage", () => {
  beforeEach(() => {
    clearPreparedSnapshotCacheForTests();
  });

  const scope = { userId: "user-a", projectId: "proj-1", environmentId: "env-a" };

  it("carries forward only current cases from the importing tab", () => {
    const tab = createMemoryStorage();
    const browser = createMemoryStorage();
    const key = "qa_prepared_cases_v1:proj-1:env-a";
    tab.setItem(key, JSON.stringify({
      savedAt: Date.now(),
      items: {
        current: { id: "current", version: 1, status: "NEEDS_CLARIFICATION", reasons: ["Missing URL"] },
        stale: { id: "stale", version: 1, status: "READY", reasons: [] },
      },
    }));
    restoreTabPreparations(scope, [
      { id: "current", current_version: 1, retired: false },
      { id: "stale", current_version: 2, retired: false },
    ], tab, browser);
    clearPreparedSnapshotCacheForTests();
    const restored = readStoredPreparedCases(scope, browser);
    assert.equal(restored.current?.status, "NEEDS_CLARIFICATION");
    assert.equal(restored.stale, undefined);
    assert.equal(tab.getItem(key), null);
  });

  it("persists prepared cases scoped by project and environment and prunes stale versions", () => {
    const storage = createMemoryStorage();
    const entries: CasePreparation[] = [
      { id: "case-1", version: 2, status: "READY", reasons: [], verificationSource: "deterministic" },
      { id: "case-2", version: 1, status: "READY", reasons: [], verificationSource: "cached" },
      { id: "case-3", version: 1, status: "NEEDS_CLARIFICATION", reasons: ["Missing URL"], verificationSource: "ai",
        browserQuestions: [{ field: "URL", prompt: "Where should the test run?" }], actions: ["Generated action"] },
    ];

    mergeStoredPreparedCases(scope, entries, { storage });

    assert.deepEqual(readStoredPreparedCases({ ...scope, environmentId: "env-b" }, storage), {});
    assert.deepEqual(readStoredPreparedCases({ ...scope, userId: "user-b" }, storage), {});
    assert.deepEqual(readStoredPreparedCases({ ...scope, projectId: "proj-2" }, storage), {});

    // A fresh tab has no in-memory preparation details.
    clearPreparedSnapshotCacheForTests();
    const restored = readStoredPreparedCases(scope, storage);
    assert.equal(Object.keys(restored).length, 3);
    assert.equal(restored["case-2"]?.verificationSource, "cached");
    assert.equal(restored["case-3"]?.status, "NEEDS_CLARIFICATION");
    assert.deepEqual(restored["case-3"]?.browserQuestions, entries[2]?.browserQuestions);
    assert.equal(restored["case-3"]?.actions, undefined);

    // Version bump invalidates stale entry while keeping valid ones
    const activeValid = filterPreparedForActiveCases(restored, [
      { id: "case-1", current_version: 2, retired: false },
      { id: "case-2", current_version: 2, retired: false }, // bumped -> stale
      { id: "case-3", current_version: 1, retired: true }, // retired -> filtered out
    ]);
    assert.deepEqual(Object.keys(activeValid), ["case-1"]);

    const summary = summarizePreparedVerificationSources(restored);
    assert.deepEqual(summary, { deterministic: 1, ai: 1, cached: 1 });
  });

  it("preserves a reviewed version when automatic import preparation finishes late", () => {
    const storage = createMemoryStorage();

    mergeStoredPreparedCases(
      scope,
      [{ id: "case-a", version: 3, status: "READY", reasons: [], verificationSource: "ai" }],
      { storage },
    );

    // Older or same version should not overwrite when onlyIfNewerVersion is true
    mergeStoredPreparedCases(
      scope,
      [{ id: "case-a", version: 3, status: "NEEDS_CLARIFICATION", reasons: ["older"], verificationSource: "deterministic" }],
      { storage, onlyIfNewerVersion: true },
    );
    mergeStoredPreparedCases(scope, [{ id: "case-a", version: 2, status: "INVALID", reasons: [] }], { storage });
    clearPreparedSnapshotCacheForTests();
    assert.equal(readStoredPreparedCases(scope, storage)["case-a"]?.status, "READY");
  });
});
