import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DEMO_EXECUTION_HISTORY_RUNS } from "../mocks/demo-history.ts";
import type { ExecutionHistoryRun } from "../../../shared/types/history.ts";
import {
  parseWorkbookBuffer,
  processParsedWorksheet,
} from "../../workbooks/services/workbook-parser.ts";
import {
  computeHistorySummaryMetrics,
  DEFAULT_HISTORY_FILTERS,
  deriveRunOutcomeSummary,
  filterHistoryRuns,
  formatHistoryDuration,
  formatHistoryTimestamp,
  sortHistoryRuns,
} from "../services/history-helpers.ts";
import {
  createHistoryRepository,
  DEMO_HISTORY_STORAGE_KEY,
  type StorageLike,
} from "../services/history-repository.ts";

function createMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem(key) {
      return map.get(key) ?? null;
    },
    setItem(key, value) {
      map.set(key, value);
    },
    removeItem(key) {
      map.delete(key);
    },
  };
}

describe("Execution History Logic & Repository (Task 4)", () => {
  it("1. starts with an empty history state by default", () => {
    const repo = createHistoryRepository({ storage: createMemoryStorage() });
    assert.deepEqual(repo.listRuns(), []);
    assert.equal(repo.hasDemoHistory(), false);
  });

  it("2. loads demo history explicitly when requested", () => {
    const storage = createMemoryStorage();
    const repo = createHistoryRepository({ storage });

    const loaded = repo.loadDemoHistory();
    assert.equal(loaded.length, DEMO_EXECUTION_HISTORY_RUNS.length);
    assert.equal(repo.listRuns().length, DEMO_EXECUTION_HISTORY_RUNS.length);
    assert.equal(repo.hasDemoHistory(), true);
    assert.ok(storage.getItem(DEMO_HISTORY_STORAGE_KEY) !== null);
  });

  it("3. clears demo history and returns to empty state", () => {
    const storage = createMemoryStorage();
    const repo = createHistoryRepository({ storage });

    repo.loadDemoHistory();
    assert.ok(repo.listRuns().length > 0);

    repo.clearDemoHistory();
    assert.deepEqual(repo.listRuns(), []);
    assert.equal(repo.hasDemoHistory(), false);
    assert.equal(storage.getItem(DEMO_HISTORY_STORAGE_KEY), null);
  });

  it("4. searches runs by run ID case-insensitively", () => {
    const matches = filterHistoryRuns(DEMO_EXECUTION_HISTORY_RUNS, {
      ...DEFAULT_HISTORY_FILTERS,
      searchQuery: "run-sim-103",
    });

    assert.equal(matches.length, 1);
    assert.equal(matches[0]?.runId, "RUN-SIM-103");
  });

  it("5. searches runs by source filename", () => {
    const matches = filterHistoryRuns(DEMO_EXECUTION_HISTORY_RUNS, {
      ...DEFAULT_HISTORY_FILTERS,
      searchQuery: "ticket-macros.csv",
    });

    assert.equal(matches.length, 1);
    assert.equal(matches[0]?.runId, "RUN-SIM-103");
  });

  it("6. filters runs by run status", () => {
    const completed = filterHistoryRuns(DEMO_EXECUTION_HISTORY_RUNS, {
      ...DEFAULT_HISTORY_FILTERS,
      runStatus: "COMPLETED",
    });
    assert.equal(completed.length, 2);
    assert.ok(completed.every((r) => r.runStatus === "COMPLETED"));

    const failed = filterHistoryRuns(DEMO_EXECUTION_HISTORY_RUNS, {
      ...DEFAULT_HISTORY_FILTERS,
      runStatus: "FAILED",
    });
    assert.equal(failed.length, 1);
    assert.equal(failed[0]?.runId, "RUN-SIM-102");
  });

  it("7. filters runs by execution mode", () => {
    const mixedRuns: ExecutionHistoryRun[] = [
      ...DEMO_EXECUTION_HISTORY_RUNS,
      {
        runId: "RUN-REAL-900",
        runStatus: "COMPLETED",
        executionMode: "REAL",
        totalTests: 1,
        passedCount: 1,
        failedCount: 0,
        flakyCount: 0,
        cannotRunCount: 0,
      },
    ];

    const realOnly = filterHistoryRuns(mixedRuns, {
      ...DEFAULT_HISTORY_FILTERS,
      executionMode: "REAL",
    });
    assert.equal(realOnly.length, 1);
    assert.equal(realOnly[0]?.runId, "RUN-REAL-900");

    const simOnly = filterHistoryRuns(mixedRuns, {
      ...DEFAULT_HISTORY_FILTERS,
      executionMode: "SIMULATED",
    });
    assert.equal(simOnly.length, DEMO_EXECUTION_HISTORY_RUNS.length);
  });

  it("8. combines search, status, execution mode, and date range filters", () => {
    const matches = filterHistoryRuns(DEMO_EXECUTION_HISTORY_RUNS, {
      searchQuery: "sample",
      runStatus: "COMPLETED",
      executionMode: "SIMULATED",
      dateFrom: "2026-12-01",
      dateTo: "2026-12-02",
    });

    assert.equal(matches.length, 1);
    assert.equal(matches[0]?.runId, "RUN-SIM-104");
  });

  it("9. sorts runs by start time, run ID, duration, and total tests", () => {
    const byStartDesc = sortHistoryRuns(DEMO_EXECUTION_HISTORY_RUNS, {
      field: "startedAt",
      direction: "desc",
    });
    assert.equal(byStartDesc[0]?.runId, "RUN-SIM-104");

    const byRunIdAsc = sortHistoryRuns(DEMO_EXECUTION_HISTORY_RUNS, {
      field: "runId",
      direction: "asc",
    });
    assert.equal(byRunIdAsc[0]?.runId, "RUN-SIM-101");
    assert.equal(byRunIdAsc[byRunIdAsc.length - 1]?.runId, "RUN-SIM-104");

    const byDurationDesc = sortHistoryRuns(DEMO_EXECUTION_HISTORY_RUNS, {
      field: "durationMs",
      direction: "desc",
    });
    assert.equal(byDurationDesc[0]?.runId, "RUN-SIM-104");
    // Run with undefined duration stays last
    assert.equal(byDurationDesc[byDurationDesc.length - 1]?.runId, "RUN-SIM-101");
  });

  it("10. calculates summary metrics accurately without double counting", () => {
    const summary = computeHistorySummaryMetrics([
      ...DEMO_EXECUTION_HISTORY_RUNS,
      DEMO_EXECUTION_HISTORY_RUNS[0]!, // duplicate runId should not double count
    ]);

    assert.equal(summary.totalRuns, 4);
    assert.equal(summary.completedRuns, 2);
    assert.equal(summary.failedRuns, 1);
    assert.equal(summary.activeOrQueuedRuns, 1);
    assert.equal(summary.totalTestCases, 12);
    assert.equal(summary.simulatedRunsCount, 4);
    assert.equal(summary.realRunsCount, 0);
  });

  it("counts cancelled runs in history without treating them as active or failed", () => {
    const run = { ...DEMO_EXECUTION_HISTORY_RUNS[0]!, runStatus: "CANCELLED" as const };
    const summary = computeHistorySummaryMetrics([run]);
    assert.equal(summary.totalRuns, 1);
    assert.equal(summary.activeOrQueuedRuns, 0);
    assert.equal(summary.failedRuns, 0);
  });

  it("11. handles missing optional metadata safely", () => {
    assert.equal(formatHistoryTimestamp(undefined), "—");
    assert.equal(formatHistoryTimestamp("not-a-date"), "—");
    assert.equal(formatHistoryDuration(undefined), "—");
    assert.equal(formatHistoryDuration(-10), "—");
    assert.equal(formatHistoryDuration(450), "450 ms");
    assert.equal(formatHistoryDuration(72000), "1m 12s");

    const sparseRun: ExecutionHistoryRun = {
      runId: "RUN-SPARSE-1",
      runStatus: "QUEUED",
      executionMode: "SIMULATED",
      totalTests: 5,
      passedCount: 0,
      failedCount: 0,
      flakyCount: 0,
      cannotRunCount: 0,
    };

    const derived = deriveRunOutcomeSummary(sparseRun);
    assert.equal(derived.source, "stored_summary");
    assert.equal(derived.totalTests, 5);

    const filtered = filterHistoryRuns([sparseRun], {
      ...DEFAULT_HISTORY_FILTERS,
      searchQuery: "sparse",
    });
    assert.equal(filtered.length, 1);
  });

  it("12. opens a valid run detail from the repository", () => {
    const repo = createHistoryRepository({ storage: createMemoryStorage() });
    repo.loadDemoHistory();

    const detail = repo.getRunById("RUN-SIM-104");
    assert.ok(detail !== null);
    assert.equal(detail.runId, "RUN-SIM-104");
    assert.equal(detail.testResults?.length, 4);
  });

  it("13. returns null for unknown run IDs and after demo history is cleared", () => {
    const repo = createHistoryRepository({ storage: createMemoryStorage() });
    assert.equal(repo.getRunById("RUN-DOES-NOT-EXIST"), null);

    repo.loadDemoHistory();
    assert.ok(repo.getRunById("RUN-SIM-104") !== null);
    assert.equal(repo.getRunById("RUN-DOES-NOT-EXIST"), null);

    repo.clearDemoHistory();
    assert.equal(repo.getRunById("RUN-SIM-104"), null);
  });

  it("14. ensures all demo runs are explicitly marked SIMULATED", () => {
    assert.ok(DEMO_EXECUTION_HISTORY_RUNS.length > 0);
    for (const run of DEMO_EXECUTION_HISTORY_RUNS) {
      assert.equal(run.executionMode, "SIMULATED");
    }
  });

  it("15. ensures demo run summary counts agree with testResults rows", () => {
    for (const run of DEMO_EXECUTION_HISTORY_RUNS) {
      if (run.testResults && run.testResults.length > 0) {
        const derived = deriveRunOutcomeSummary(run);
        assert.equal(derived.source, "test_results");
        assert.equal(derived.totalTests, run.totalTests);
        assert.equal(derived.passedCount, run.passedCount);
        assert.equal(derived.failedCount, run.failedCount);
        assert.equal(derived.flakyCount, run.flakyCount);
        assert.equal(derived.cannotRunCount, run.cannotRunCount);
      }
    }
  });

  it("16. ensures uploading and parsing a workbook does not create execution history", () => {
    const repo = createHistoryRepository({ storage: createMemoryStorage() });
    const csv = new TextEncoder().encode(
      "Test Case ID,Test Case Title,Test Steps,Expected Result\nTC-1,Login check,Open page,Form renders\n",
    );

    const parsed = parseWorkbookBuffer(csv, "upload-only.csv", csv.byteLength);
    const processed = processParsedWorksheet(parsed);

    assert.equal(processed.summary.totalDataRecords, 1);
    assert.deepEqual(repo.listRuns(), []);
  });
});
