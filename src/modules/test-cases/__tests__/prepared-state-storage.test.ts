import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import {
  clearPreparedSnapshotCacheForTests,
  filterPreparedForActiveCases,
  mergeStoredPreparedCases,
  readStoredPreparedCases,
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

  it("persists prepared cases scoped by project and environment and prunes stale versions", () => {
    const storage = createMemoryStorage();
    const now = 1_700_000_000_000;
    const entries: CasePreparation[] = [
      { id: "case-1", version: 2, status: "READY", reasons: [], verificationSource: "deterministic" },
      { id: "case-2", version: 1, status: "READY", reasons: [], verificationSource: "cached" },
      { id: "case-3", version: 1, status: "NEEDS_CLARIFICATION", reasons: ["Missing URL"], verificationSource: "ai" },
    ];

    mergeStoredPreparedCases("proj-1", "env-a", entries, { storage, nowMs: now });

    // Environment isolation
    assert.deepEqual(readStoredPreparedCases("proj-1", "env-b", storage, now), {});

    // Simulates page reload (cache cleared, read back from sessionStorage)
    clearPreparedSnapshotCacheForTests();
    const restored = readStoredPreparedCases("proj-1", "env-a", storage, now + 5_000);
    assert.equal(Object.keys(restored).length, 3);
    assert.equal(restored["case-2"]?.verificationSource, "cached");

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

  it("respects onlyIfNewerVersion and expires entries past TTL", () => {
    const storage = createMemoryStorage();
    const t0 = 1_700_000_000_000;

    mergeStoredPreparedCases(
      "proj-2",
      "",
      [{ id: "case-a", version: 3, status: "READY", reasons: [], verificationSource: "ai" }],
      { storage, nowMs: t0 },
    );

    // Older or same version should not overwrite when onlyIfNewerVersion is true
    mergeStoredPreparedCases(
      "proj-2",
      "",
      [{ id: "case-a", version: 3, status: "NEEDS_CLARIFICATION", reasons: ["older"], verificationSource: "deterministic" }],
      { storage, nowMs: t0 + 1000, onlyIfNewerVersion: true },
    );
    assert.equal(readStoredPreparedCases("proj-2", "", storage, t0 + 1000)["case-a"]?.status, "READY");

    // Expires after 12 hours
    clearPreparedSnapshotCacheForTests();
    const expired = readStoredPreparedCases("proj-2", "", storage, t0 + 13 * 60 * 60 * 1000);
    assert.deepEqual(expired, {});
  });
});
