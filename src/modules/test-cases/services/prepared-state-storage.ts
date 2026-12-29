import type { CasePreparation, LibraryCase } from "../../reviews/services/qa-workflow.ts";

const STORAGE_PREFIX = "qa_prepared_cases_v2:";
const STORAGE_CHANGE_EVENT = "qa-prepared-cases-change";

export interface PreparationScope {
  userId: string;
  projectId: string;
  environmentId: string;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const EMPTY_PREPARED: Record<string, CasePreparation> = Object.freeze({});
const snapshotCache = new Map<string, { raw: string | null; value: Record<string, CasePreparation> }>();

export function buildPreparedStorageKey({ userId, projectId, environmentId }: PreparationScope): string {
  return `${STORAGE_PREFIX}${userId}:${projectId}:${environmentId || "default"}`;
}

function getDefaultStorage(kind: "localStorage" | "sessionStorage" = "localStorage"): StorageLike | null {
  if (typeof window === "undefined") return null;
  try {
    return window[kind];
  } catch {
    return null;
  }
}

export function readPreparationEnvironment(userId: string, projectId: string): string {
  try {
    return getDefaultStorage()?.getItem(`qa_preparation_environment:${userId}:${projectId}`) ?? "";
  } catch {
    return "";
  }
}

export function savePreparationEnvironment({ userId, projectId, environmentId }: PreparationScope): void {
  try {
    getDefaultStorage()?.setItem(`qa_preparation_environment:${userId}:${projectId}`, environmentId);
  } catch {
    // The current selection still works when browser storage is disabled.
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
 * Reads persisted preparation entries for a user, project and environment.
 * Returns a referentially stable object when underlying storage has not changed
 * so it can be safely consumed by React `useSyncExternalStore`.
 */
export function readStoredPreparedCases(
  scope: PreparationScope,
  storage: StorageLike | null = getDefaultStorage(),
): Record<string, CasePreparation> {
  if (!scope.userId || !scope.projectId) return EMPTY_PREPARED;
  const key = buildPreparedStorageKey(scope);
  const cached = snapshotCache.get(key);
  if (!storage) return cached?.value ?? EMPTY_PREPARED;
  let raw: string | null = null;
  try {
    raw = storage.getItem(key);
  } catch {
    return cached?.value ?? EMPTY_PREPARED;
  }

  if (cached && cached.raw === raw) {
    return cached.value;
  }

  if (!raw) {
    snapshotCache.set(key, { raw: null, value: EMPTY_PREPARED });
    return EMPTY_PREPARED;
  }

  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      snapshotCache.set(key, { raw, value: EMPTY_PREPARED });
      return EMPTY_PREPARED;
    }

    const sanitized: Record<string, CasePreparation> = {};
    let count = 0;
    for (const [id, entry] of Object.entries(parsed)) {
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

/** Carry forward results still present in the importing tab when upgrading from v1. */
export function restoreTabPreparations(
  scope: PreparationScope,
  cases: readonly Pick<LibraryCase, "id" | "current_version" | "retired">[],
  tabStorage: StorageLike | null = getDefaultStorage("sessionStorage"),
  storage: StorageLike | null = getDefaultStorage(),
): void {
  if (!tabStorage || !storage || !cases.length) return;
  const key = `qa_prepared_cases_v1:${scope.projectId}:${scope.environmentId || "default"}`;
  try {
    const raw = tabStorage.getItem(key);
    if (!raw) return;
    const legacy = JSON.parse(raw) as { savedAt: number; items: Record<string, unknown> };
    if (!Number.isFinite(legacy.savedAt) || Date.now() - legacy.savedAt > 12 * 60 * 60 * 1000) return;
    const entries = cases.flatMap(item => {
      const entry = legacy.items?.[item.id];
      return !item.retired && isValidPreparationEntry(entry) && entry.id === item.id && entry.version === item.current_version
        ? [entry] : [];
    });
    if (!entries.length) return;
    mergeStoredPreparedCases(scope, entries, { onlyIfNewerVersion: true, storage });
    const saved = JSON.parse(storage.getItem(buildPreparedStorageKey(scope)) ?? "{}") as Record<string, CasePreparation>;
    if (entries.every(entry => (saved[entry.id]?.version ?? 0) >= entry.version)) tabStorage.removeItem(key);
  } catch {
    // Ignore unavailable or malformed legacy tab data.
  }
}

export function subscribePreparedCases(callback: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key.startsWith(STORAGE_PREFIX)) callback();
  };
  window.addEventListener(STORAGE_CHANGE_EVENT, callback);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(STORAGE_CHANGE_EVENT, callback);
    window.removeEventListener("storage", onStorage);
  };
}

function notifyPreparedStoreChange(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(STORAGE_CHANGE_EVENT));
  }
}

export function writeStoredPreparedCases(
  scope: PreparationScope,
  items: Record<string, CasePreparation>,
  storage: StorageLike | null = getDefaultStorage(),
): void {
  if (!scope.userId || !scope.projectId) return;
  const key = buildPreparedStorageKey(scope);
  const keys = Object.keys(items);
  const previous = snapshotCache.get(key)?.raw ?? null;
  try {
    if (keys.length === 0) {
      storage?.removeItem(key);
      snapshotCache.set(key, { raw: null, value: EMPTY_PREPARED });
    } else {
      // Keep the review state, without persisting generated steps or extracted customer data.
      const summaries = Object.fromEntries(Object.values(items).map(entry => {
        const { id, version, status, reasons, readiness, verificationSource, rewritten, browserQuestions } = entry;
        return [id, { id, version, status, reasons, readiness, verificationSource, rewritten, browserQuestions }];
      }));
      const serialized = JSON.stringify(summaries);
      storage?.setItem(key, serialized);
      snapshotCache.set(key, { raw: storage ? serialized : null, value: items });
    }
  } catch {
    // Ignore storage quota or privacy-mode errors; keep in-memory cache fallback
    snapshotCache.set(key, { raw: previous, value: keys.length > 0 ? items : EMPTY_PREPARED });
  }
  notifyPreparedStoreChange();
}

export function mergeStoredPreparedCases(
  scope: PreparationScope,
  incoming: readonly CasePreparation[],
  options?: {
    onlyIfNewerVersion?: boolean;
    storage?: StorageLike | null;
  },
): Record<string, CasePreparation> {
  const storage = options?.storage !== undefined ? options.storage : getDefaultStorage();
  const current = readStoredPreparedCases(scope, storage);
  const next: Record<string, CasePreparation> = { ...current };
  let changed = false;

  for (const item of incoming) {
    const existing = next[item.id];
    if (existing && (existing.version > item.version || (options?.onlyIfNewerVersion && existing.version === item.version))) {
      continue;
    }
    next[item.id] = item;
    changed = true;
  }

  if (changed) {
    writeStoredPreparedCases(scope, next, storage);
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
