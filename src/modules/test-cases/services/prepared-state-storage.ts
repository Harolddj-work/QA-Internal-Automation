import type { CasePreparation, LibraryCase } from "../../reviews/services/qa-workflow.ts";

const STORAGE_PREFIX = "qa_prepared_cases_v1:";
const STORAGE_CHANGE_EVENT = "qa-prepared-cases-change";
const MAX_AGE_MS = 12 * 60 * 60 * 1000; // 12 hours

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

interface StoredEnvelope {
  savedAt: number;
  items: Record<string, CasePreparation>;
}

const EMPTY_PREPARED: Record<string, CasePreparation> = Object.freeze({});
const snapshotCache = new Map<string, { raw: string | null; value: Record<string, CasePreparation> }>();

export function buildPreparedStorageKey(projectId: string, environmentId: string): string {
  return `${STORAGE_PREFIX}${projectId}:${environmentId || "default"}`;
}

function getDefaultStorage(): StorageLike | null {
  if (typeof window === "undefined") return null;
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

function isValidPreparationEntry(value: unknown): value is CasePreparation {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.id === "string"
    && record.id.length > 0
    && typeof record.version === "number"
    && Number.isInteger(record.version)
    && typeof record.status === "string"
    && Array.isArray(record.reasons)
  );
}

/**
 * Reads persisted preparation entries for a (project, environment) pair.
 * Returns a referentially stable object when underlying storage has not changed
 * so it can be safely consumed by React `useSyncExternalStore`.
 */
export function readStoredPreparedCases(
  projectId: string,
  environmentId: string,
  storage: StorageLike | null = getDefaultStorage(),
  nowMs: number = Date.now(),
): Record<string, CasePreparation> {
  if (!storage || !projectId) return EMPTY_PREPARED;
  const key = buildPreparedStorageKey(projectId, environmentId);
  let raw: string | null = null;
  try {
    raw = storage.getItem(key);
  } catch {
    return EMPTY_PREPARED;
  }

  const cached = snapshotCache.get(key);
  if (cached && cached.raw === raw) {
    return cached.value;
  }

  if (!raw) {
    snapshotCache.set(key, { raw: null, value: EMPTY_PREPARED });
    return EMPTY_PREPARED;
  }

  try {
    const parsed = JSON.parse(raw) as Partial<StoredEnvelope>;
    if (
      !parsed
      || typeof parsed !== "object"
      || typeof parsed.savedAt !== "number"
      || !parsed.items
      || typeof parsed.items !== "object"
      || Array.isArray(parsed.items)
    ) {
      snapshotCache.set(key, { raw, value: EMPTY_PREPARED });
      return EMPTY_PREPARED;
    }
    if (nowMs - parsed.savedAt > MAX_AGE_MS) {
      try {
        storage.removeItem(key);
      } catch {
        // Ignore storage cleanup errors
      }
      snapshotCache.set(key, { raw: null, value: EMPTY_PREPARED });
      return EMPTY_PREPARED;
    }

    const sanitized: Record<string, CasePreparation> = {};
    let count = 0;
    for (const [id, entry] of Object.entries(parsed.items)) {
      if (isValidPreparationEntry(entry) && entry.id === id) {
        sanitized[id] = entry;
        count += 1;
      }
    }
    const result = count > 0 ? sanitized : EMPTY_PREPARED;
    snapshotCache.set(key, { raw, value: result });
    return result;
  } catch {
    snapshotCache.set(key, { raw, value: EMPTY_PREPARED });
    return EMPTY_PREPARED;
  }
}

export function getServerPreparedSnapshot(): Record<string, CasePreparation> {
  return EMPTY_PREPARED;
}

export function subscribePreparedCases(callback: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  window.addEventListener(STORAGE_CHANGE_EVENT, callback);
  return () => {
    window.removeEventListener(STORAGE_CHANGE_EVENT, callback);
  };
}

function notifyPreparedStoreChange(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(STORAGE_CHANGE_EVENT));
  }
}

export function writeStoredPreparedCases(
  projectId: string,
  environmentId: string,
  items: Record<string, CasePreparation>,
  storage: StorageLike | null = getDefaultStorage(),
  nowMs: number = Date.now(),
): void {
  if (!storage || !projectId) return;
  const key = buildPreparedStorageKey(projectId, environmentId);
  const keys = Object.keys(items);
  try {
    if (keys.length === 0) {
      storage.removeItem(key);
      snapshotCache.set(key, { raw: null, value: EMPTY_PREPARED });
    } else {
      const envelope: StoredEnvelope = { savedAt: nowMs, items };
      const serialized = JSON.stringify(envelope);
      storage.setItem(key, serialized);
      snapshotCache.set(key, { raw: serialized, value: items });
    }
  } catch {
    // Ignore storage quota or privacy-mode errors; keep in-memory cache fallback
    snapshotCache.set(key, { raw: "__memory__", value: keys.length > 0 ? items : EMPTY_PREPARED });
  }
  notifyPreparedStoreChange();
}

export function mergeStoredPreparedCases(
  projectId: string,
  environmentId: string,
  incoming: readonly CasePreparation[],
  options?: {
    onlyIfNewerVersion?: boolean;
    storage?: StorageLike | null;
    nowMs?: number;
  },
): Record<string, CasePreparation> {
  const storage = options?.storage !== undefined ? options.storage : getDefaultStorage();
  const nowMs = options?.nowMs ?? Date.now();
  const current = readStoredPreparedCases(projectId, environmentId, storage, nowMs);
  const next: Record<string, CasePreparation> = { ...current };
  let changed = false;

  for (const item of incoming) {
    if (options?.onlyIfNewerVersion && (current[item.id]?.version ?? 0) >= item.version) {
      continue;
    }
    next[item.id] = item;
    changed = true;
  }

  if (changed) {
    writeStoredPreparedCases(projectId, environmentId, next, storage, nowMs);
  }
  return changed ? next : current;
}

export function filterPreparedForActiveCases(
  prepared: Record<string, CasePreparation>,
  cases: readonly Pick<LibraryCase, "id" | "current_version" | "retired">[],
): Record<string, CasePreparation> {
  const validVersionById = new Map<string, number>();
  for (const item of cases) {
    if (!item.retired) {
      validVersionById.set(item.id, item.current_version);
    }
  }
  const filtered: Record<string, CasePreparation> = {};
  for (const [id, entry] of Object.entries(prepared)) {
    if (validVersionById.get(id) === entry.version) {
      filtered[id] = entry;
    }
  }
  return filtered;
}

export function summarizePreparedVerificationSources(
  prepared: Record<string, CasePreparation>,
): { deterministic: number; ai: number; cached: number } | null {
  const entries = Object.values(prepared);
  if (entries.length === 0) return null;
  let deterministic = 0;
  let ai = 0;
  let cached = 0;
  for (const entry of entries) {
    if (entry.verificationSource === "ai") ai += 1;
    else if (entry.verificationSource === "cached") cached += 1;
    else deterministic += 1;
  }
  return { deterministic, ai, cached };
}

export function clearPreparedSnapshotCacheForTests(): void {
  snapshotCache.clear();
}
