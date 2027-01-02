import { DEMO_EXECUTION_HISTORY_RUNS } from "../mocks/demo-history.ts";
import type {
  ExecutionHistoryRun,
  HistoryFilterOptions,
  HistorySortConfig,
} from "../../../shared/types/history.ts";
import { filterHistoryRuns, sortHistoryRuns } from "./history-helpers.ts";

/**
 * Dedicated localStorage key strictly isolated for explicitly loaded demo records.
 * Future real execution history will use a separate backend/repository store.
 */
export const DEMO_HISTORY_STORAGE_KEY = "paw-demo-execution-history-v1";
const DEMO_HISTORY_CHANGE_EVENT = "paw-demo-history-change";

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface HistoryRepository {
  listRuns(): ExecutionHistoryRun[];
  getRunById(runId: string): ExecutionHistoryRun | null;
  queryRuns(
    filters: HistoryFilterOptions,
    sort: HistorySortConfig,
  ): ExecutionHistoryRun[];
  loadDemoHistory(): ExecutionHistoryRun[];
  clearDemoHistory(): void;
  hasDemoHistory(): boolean;
  subscribe(listener: () => void): () => void;
  getSnapshot(): readonly ExecutionHistoryRun[];
  getServerSnapshot(): readonly ExecutionHistoryRun[];
}

const EMPTY_RUNS: readonly ExecutionHistoryRun[] = [];

function isValidHistoryRun(value: unknown): value is ExecutionHistoryRun {
  if (!value || typeof value !== "object") {
    return false;
  }
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.runId === "string" &&
    candidate.runId.length > 0 &&
    typeof candidate.runStatus === "string" &&
    (candidate.executionMode === "SIMULATED" ||
      candidate.executionMode === "REAL") &&
    typeof candidate.totalTests === "number"
  );
}

function parseStoredRuns(raw: string | null): readonly ExecutionHistoryRun[] {
  if (!raw) {
    return EMPTY_RUNS;
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return EMPTY_RUNS;
    }
    const valid = parsed.filter(isValidHistoryRun);
    return valid.length > 0 ? valid : EMPTY_RUNS;
  } catch {
    return EMPTY_RUNS;
  }
}

export function createHistoryRepository(options?: {
  storage?: StorageLike | null;
  getRealRuns?: () => readonly ExecutionHistoryRun[];
}): HistoryRepository {
  const customStorage = options?.storage;
  const getRealRuns = options?.getRealRuns ?? (() => EMPTY_RUNS);
  const listeners = new Set<() => void>();

  let cachedRaw: string | null | undefined = undefined;
  let cachedDemoRuns: readonly ExecutionHistoryRun[] = EMPTY_RUNS;
  let cachedCombined: readonly ExecutionHistoryRun[] = EMPTY_RUNS;

  const resolveStorage = (): StorageLike | null => {
    if (customStorage !== undefined) {
      return customStorage;
    }
    if (typeof window === "undefined") {
      return null;
    }
    try {
      return window.localStorage;
    } catch {
      return null;
    }
  };

  const readSnapshot = (): readonly ExecutionHistoryRun[] => {
    const storage = resolveStorage();
    const realRuns = getRealRuns();

    let raw: string | null = null;
    if (storage) {
      try {
        raw = storage.getItem(DEMO_HISTORY_STORAGE_KEY);
      } catch {
        raw = null;
      }
    }

    if (raw === cachedRaw && realRuns.length === 0) {
      return cachedCombined;
    }

    cachedRaw = raw;
    cachedDemoRuns = parseStoredRuns(raw);
    cachedCombined =
      realRuns.length === 0
        ? cachedDemoRuns
        : [...realRuns, ...cachedDemoRuns];

    return cachedCombined;
  };

  const notify = () => {
    cachedRaw = undefined;
    for (const listener of listeners) {
      listener();
    }
    if (typeof window !== "undefined") {
      window.dispatchEvent(new Event(DEMO_HISTORY_CHANGE_EVENT));
    }
  };

  return {
    listRuns(): ExecutionHistoryRun[] {
      return [...readSnapshot()];
    },

    getRunById(runId: string): ExecutionHistoryRun | null {
      const target = runId.trim();
      if (!target) {
        return null;
      }
      return readSnapshot().find((run) => run.runId === target) ?? null;
    },

    queryRuns(
      filters: HistoryFilterOptions,
      sort: HistorySortConfig,
    ): ExecutionHistoryRun[] {
      const filtered = filterHistoryRuns(readSnapshot(), filters);
      return sortHistoryRuns(filtered, sort);
    },

    loadDemoHistory(): ExecutionHistoryRun[] {
      const storage = resolveStorage();
      const cloned = DEMO_EXECUTION_HISTORY_RUNS.map((run) => ({
        ...run,
        executionMode: "SIMULATED" as const,
        testResults: run.testResults
          ? run.testResults.map((res) => ({ ...res }))
          : undefined,
      }));

      if (storage) {
        try {
          storage.setItem(DEMO_HISTORY_STORAGE_KEY, JSON.stringify(cloned));
        } catch {
          // Ignore storage quota errors cleanly
        }
      }
      cachedRaw = JSON.stringify(cloned);
      cachedDemoRuns = cloned;
      cachedCombined = [...getRealRuns(), ...cloned];
      notify();
      return cloned;
    },

    clearDemoHistory(): void {
      const storage = resolveStorage();
      if (storage) {
        try {
          storage.removeItem(DEMO_HISTORY_STORAGE_KEY);
        } catch {
          // Ignore storage errors
        }
      }
      cachedRaw = null;
      cachedDemoRuns = EMPTY_RUNS;
      cachedCombined = getRealRuns();
      notify();
    },

    hasDemoHistory(): boolean {
      return readSnapshot().some((run) => run.executionMode === "SIMULATED");
    },

    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      if (typeof window === "undefined") {
        return () => {
          listeners.delete(listener);
        };
      }
      const handleStorage = (event: StorageEvent) => {
        if (event.key === DEMO_HISTORY_STORAGE_KEY) {
          cachedRaw = undefined;
          listener();
        }
      };
      const handleCustom = () => {
        cachedRaw = undefined;
        listener();
      };
      window.addEventListener("storage", handleStorage);
      window.addEventListener(DEMO_HISTORY_CHANGE_EVENT, handleCustom);
      return () => {
        listeners.delete(listener);
        window.removeEventListener("storage", handleStorage);
        window.removeEventListener(DEMO_HISTORY_CHANGE_EVENT, handleCustom);
      };
    },

    getSnapshot(): readonly ExecutionHistoryRun[] {
      return readSnapshot();
    },

    getServerSnapshot(): readonly ExecutionHistoryRun[] {
      return EMPTY_RUNS;
    },
  };
}

/**
 * Shared client-side history repository instance consumed by both
 * /history and /history/[runId].
 */
export const historyRepository: HistoryRepository = createHistoryRepository();
