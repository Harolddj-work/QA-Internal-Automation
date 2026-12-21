import type { RunStatus } from "../../../shared/types/automation.ts";
import type {
  DerivedOutcomeSummary,
  ExecutionHistoryRun,
  HistoryFilterOptions,
  HistorySortConfig,
  HistorySummaryMetrics,
} from "../../../shared/types/history.ts";

const RUN_STATUS_SORT_ORDER: Record<RunStatus, number> = {
  RUNNING: 0,
  QUEUED: 1,
  COMPLETED: 2,
  FAILED: 3,
  CANCELLED: 4,
};

export const DEFAULT_HISTORY_FILTERS: HistoryFilterOptions = {
  searchQuery: "",
  runStatus: "ALL",
  executionMode: "ALL",
  dateFrom: "",
  dateTo: "",
};

export const DEFAULT_HISTORY_SORT: HistorySortConfig = {
  field: "startedAt",
  direction: "desc",
};

/**
 * Formats an ISO 8601 timestamp into a concise UTC date-time string
 * for consistent cross-environment display. Returns "—" when unavailable.
 */
export function formatHistoryTimestamp(iso?: string): string {
  if (!iso || !iso.trim()) {
    return "—";
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return "—";
  }
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  const hours = String(date.getUTCHours()).padStart(2, "0");
  const minutes = String(date.getUTCMinutes()).padStart(2, "0");
  return `${year}-${month}-${day} ${hours}:${minutes} UTC`;
}

/**
 * Formats an integer millisecond duration consistently. Returns "—" when unavailable.
 */
export function formatHistoryDuration(durationMs?: number): string {
  if (
    durationMs === undefined ||
    durationMs === null ||
    !Number.isFinite(durationMs) ||
    durationMs < 0
  ) {
    return "—";
  }
  if (durationMs < 1000) {
    return `${Math.round(durationMs)} ms`;
  }
  const totalSeconds = Math.round(durationMs / 1000);
  if (totalSeconds < 60) {
    return `${(durationMs / 1000).toFixed(1)} s`;
  }
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return seconds > 0 ? `${minutes}m ${seconds}s` : `${minutes}m`;
}

/**
 * Computes test-outcome counts from individual testResults when present,
 * falling back cleanly to stored run summary counts when detailed rows do not exist.
 */
export function deriveRunOutcomeSummary(
  run: ExecutionHistoryRun,
): DerivedOutcomeSummary {
  if (run.testResults && run.testResults.length > 0) {
    let passedCount = 0;
    let failedCount = 0;
    let flakyCount = 0;
    let cannotRunCount = 0;

    for (const result of run.testResults) {
      if (result.status === "PASS") {
        passedCount += 1;
      } else if (result.status === "FAIL") {
        failedCount += 1;
      } else if (result.status === "FLAKY") {
        flakyCount += 1;
      } else if (result.status === "CANNOT_RUN") {
        cannotRunCount += 1;
      }
    }

    return {
      totalTests: run.testResults.length,
      passedCount,
      failedCount,
      flakyCount,
      cannotRunCount,
      source: "test_results",
    };
  }

  return {
    totalTests: run.totalTests,
    passedCount: run.passedCount,
    failedCount: run.failedCount,
    flakyCount: run.flakyCount,
    cannotRunCount: run.cannotRunCount,
    source: "stored_summary",
  };
}

/**
 * Computes aggregate summary cards from the provided run list without
 * fabricating pass rates or counting runs twice.
 */
export function computeHistorySummaryMetrics(
  runs: readonly ExecutionHistoryRun[],
): HistorySummaryMetrics {
  const seenRunIds = new Set<string>();
  let totalRuns = 0;
  let completedRuns = 0;
  let failedRuns = 0;
  let activeOrQueuedRuns = 0;
  let totalTestCases = 0;
  let simulatedRunsCount = 0;
  let realRunsCount = 0;

  for (const run of runs) {
    if (seenRunIds.has(run.runId)) {
      continue;
    }
    seenRunIds.add(run.runId);
    totalRuns += 1;

    if (run.runStatus === "COMPLETED") {
      completedRuns += 1;
    } else if (run.runStatus === "FAILED") {
      failedRuns += 1;
    } else if (run.runStatus === "QUEUED" || run.runStatus === "RUNNING") {
      activeOrQueuedRuns += 1;
    }

    if (run.executionMode === "SIMULATED") {
      simulatedRunsCount += 1;
    } else {
      realRunsCount += 1;
    }

    totalTestCases += deriveRunOutcomeSummary(run).totalTests;
  }

  return {
    totalRuns,
    completedRuns,
    failedRuns,
    activeOrQueuedRuns,
    totalTestCases,
    simulatedRunsCount,
    realRunsCount,
  };
}

function parseIsoTime(raw?: string): number | null {
  if (!raw) {
    return null;
  }
  const time = new Date(raw).getTime();
  return Number.isNaN(time) ? null : time;
}

function getFilterTimestamp(run: ExecutionHistoryRun): number | null {
  return parseIsoTime(run.startedAt ?? run.createdAt);
}

/**
 * Filters runs by search query, run status, execution mode, and optional date bounds.
 */
export function filterHistoryRuns(
  runs: readonly ExecutionHistoryRun[],
  filters: HistoryFilterOptions,
): ExecutionHistoryRun[] {
  const query = filters.searchQuery.trim().toLowerCase();
  const hasFrom = Boolean(filters.dateFrom && filters.dateFrom.trim().length > 0);
  const hasTo = Boolean(filters.dateTo && filters.dateTo.trim().length > 0);
  const fromMs = hasFrom
    ? new Date(`${filters.dateFrom!.trim()}T00:00:00.000Z`).getTime()
    : null;
  const toMs = hasTo
    ? new Date(`${filters.dateTo!.trim()}T23:59:59.999Z`).getTime()
    : null;

  return runs.filter((run) => {
    if (filters.runStatus !== "ALL" && run.runStatus !== filters.runStatus) {
      return false;
    }

    if (
      filters.executionMode !== "ALL" &&
      run.executionMode !== filters.executionMode
    ) {
      return false;
    }

    if (query.length > 0) {
      const searchable = [
        run.runId,
        run.runName ?? "",
        run.sourceFileName ?? "",
        run.targetEnvironment ?? "",
        run.targetApplication ?? "",
      ]
        .join(" ")
        .toLowerCase();

      if (!searchable.includes(query)) {
        return false;
      }
    }

    if (fromMs !== null || toMs !== null) {
      const ts = getFilterTimestamp(run);
      if (ts === null) {
        return false;
      }
      if (fromMs !== null && !Number.isNaN(fromMs) && ts < fromMs) {
        return false;
      }
      if (toMs !== null && !Number.isNaN(toMs) && ts > toMs) {
        return false;
      }
    }

    return true;
  });
}

/**
 * Sorts runs deterministically while placing missing optional timestamps or durations last.
 */
export function sortHistoryRuns(
  runs: readonly ExecutionHistoryRun[],
  sort: HistorySortConfig,
): ExecutionHistoryRun[] {
  const factor = sort.direction === "asc" ? 1 : -1;

  return [...runs].sort((a, b) => {
    let cmp = 0;

    switch (sort.field) {
      case "startedAt": {
        const aTime = parseIsoTime(a.startedAt);
        const bTime = parseIsoTime(b.startedAt);
        if (aTime === null && bTime === null) {
          cmp = 0;
        } else if (aTime === null) {
          return 1;
        } else if (bTime === null) {
          return -1;
        } else {
          cmp = (aTime - bTime) * factor;
        }
        break;
      }
      case "durationMs": {
        const aDur = a.durationMs;
        const bDur = b.durationMs;
        if (aDur === undefined && bDur === undefined) {
          cmp = 0;
        } else if (aDur === undefined) {
          return 1;
        } else if (bDur === undefined) {
          return -1;
        } else {
          cmp = (aDur - bDur) * factor;
        }
        break;
      }
      case "totalTests": {
        cmp = (a.totalTests - b.totalTests) * factor;
        break;
      }
      case "runStatus": {
        cmp =
          (RUN_STATUS_SORT_ORDER[a.runStatus] -
            RUN_STATUS_SORT_ORDER[b.runStatus]) *
          factor;
        break;
      }
      case "runId":
      default: {
        cmp = a.runId.localeCompare(b.runId) * factor;
        break;
      }
    }

    if (cmp !== 0) {
      return cmp;
    }
    return a.runId.localeCompare(b.runId);
  });
}
