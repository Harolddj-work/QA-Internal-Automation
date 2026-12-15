import type { ExecutionHistoryRun } from "../../../shared/types/history.ts";

/**
 * Explicitly simulated demo execution history records.
 *
 * Loaded ONLY when the user clicks "Load Demo History".
 * These illustrative records are never produced by real Playwright execution
 * or live Zendesk interaction.
 */
export const DEMO_EXECUTION_HISTORY_RUNS: readonly ExecutionHistoryRun[] = [
  {
    runId: "RUN-SIM-104",
    runName: "Sample Ticket Workflow Smoke",
    sourceFileName: "sample-zendesk-smoke.xlsx",
    startedAt: "2026-12-01T09:15:00.000Z",
    completedAt: "2026-12-01T09:16:12.000Z",
    durationMs: 72000,
    runStatus: "COMPLETED",
    executionMode: "SIMULATED",
    targetApplication: "Zendesk (Simulated Demo Target)",
    targetEnvironment: "Staging Placeholder",
    browserName: "Chromium (Simulated)",
    totalTests: 4,
    passedCount: 3,
    failedCount: 1,
    flakyCount: 0,
    cannotRunCount: 0,
    runNotes:
      "Simulated UI demonstration record showing a completed run with mixed pass and fail test outcomes.",
    createdAt: "2026-12-01T09:15:00.000Z",
    testResults: [
      {
        id: "res-sim-104-1",
        testCaseId: "TC-DEMO-001",
        testCaseTitle: "Open ticket queue view",
        expectedResult: "Ticket list renders active queue items",
        actualObservation:
          "Simulated observation: queue table rendered sample items as expected.",
        status: "PASS",
        durationMs: 14200,
        executedAt: "2026-12-01T09:15:14.000Z",
      },
      {
        id: "res-sim-104-2",
        testCaseId: "TC-DEMO-002",
        testCaseTitle: "Filter tickets by priority",
        expectedResult: "Only high-priority items remain visible",
        actualObservation:
          "Simulated observation: priority filter narrowed list to matching items.",
        status: "PASS",
        durationMs: 16800,
        executedAt: "2026-12-01T09:15:31.000Z",
      },
      {
        id: "res-sim-104-3",
        testCaseId: "TC-DEMO-003",
        testCaseTitle: "Apply canned macro reply",
        expectedResult: "Macro response text populates composer",
        actualObservation:
          "Simulated observation: expected macro confirmation banner did not appear within timeout.",
        status: "FAIL",
        durationMs: 25400,
        errorDetails:
          "Simulated assertion mismatch: expected confirmation banner text was not observed.",
        executedAt: "2026-12-01T09:15:56.000Z",
      },
      {
        id: "res-sim-104-4",
        testCaseId: "TC-DEMO-004",
        testCaseTitle: "Add internal agent note",
        expectedResult: "Internal note badge is visible in conversation timeline",
        actualObservation:
          "Simulated observation: internal note indicator appeared in timeline.",
        status: "PASS",
        durationMs: 15600,
        executedAt: "2026-12-01T09:16:12.000Z",
      },
    ],
  },
  {
    runId: "RUN-SIM-103",
    runName: "Sample Macro & Tagging Regression",
    sourceFileName: "sample-ticket-macros.csv",
    startedAt: "2026-11-29T14:30:00.000Z",
    completedAt: "2026-11-29T14:31:05.000Z",
    durationMs: 65000,
    runStatus: "COMPLETED",
    executionMode: "SIMULATED",
    targetApplication: "Zendesk (Simulated Demo Target)",
    targetEnvironment: "QA Sandbox Placeholder",
    browserName: "Chromium (Simulated)",
    totalTests: 3,
    passedCount: 1,
    failedCount: 0,
    flakyCount: 1,
    cannotRunCount: 1,
    runNotes:
      "Simulated run demonstrating a completed execution containing flaky and blocked test-case outcomes.",
    createdAt: "2026-11-29T14:30:00.000Z",
    testResults: [
      {
        id: "res-sim-103-1",
        testCaseId: "TC-DEMO-011",
        testCaseTitle: "Search ticket by reference ID",
        expectedResult: "Matching ticket opens from search results",
        actualObservation:
          "Simulated observation: search panel returned matching reference.",
        status: "PASS",
        durationMs: 18500,
        executedAt: "2026-11-29T14:30:18.000Z",
      },
      {
        id: "res-sim-103-2",
        testCaseId: "TC-DEMO-012",
        testCaseTitle: "Update ticket tag list",
        expectedResult: "Selected tag persists after saving ticket",
        actualObservation:
          "Simulated observation: succeeded on retry after initial UI state delay.",
        status: "FLAKY",
        durationMs: 39200,
        errorDetails:
          "Simulated transient delay on first attempt; passed on retry #1.",
        executedAt: "2026-11-29T14:30:57.000Z",
      },
      {
        id: "res-sim-103-3",
        testCaseId: "TC-DEMO-013",
        testCaseTitle: "Assign ticket to escalated tier",
        expectedResult: "Assignee updates to Tier 2 group",
        actualObservation:
          "Simulated observation: test skipped because required step precondition was missing.",
        status: "CANNOT_RUN",
        durationMs: 7300,
        errorDetails:
          "Simulated precondition gap: target escalation group not specified in sample row.",
        executedAt: "2026-11-29T14:31:05.000Z",
      },
    ],
  },
  {
    runId: "RUN-SIM-102",
    runName: "Sample Agent Workspace Check",
    sourceFileName: "sample-agent-workspace.xlsx",
    startedAt: "2026-11-26T11:00:00.000Z",
    completedAt: "2026-11-26T11:00:34.000Z",
    durationMs: 34000,
    runStatus: "FAILED",
    executionMode: "SIMULATED",
    targetApplication: "Zendesk (Simulated Demo Target)",
    targetEnvironment: "UAT Placeholder",
    browserName: "Chromium (Simulated)",
    totalTests: 3,
    passedCount: 1,
    failedCount: 0,
    flakyCount: 0,
    cannotRunCount: 2,
    runNotes:
      "Simulated demonstration of a FAILED run process where execution halted early before remaining tests could run.",
    createdAt: "2026-11-26T11:00:00.000Z",
    testResults: [
      {
        id: "res-sim-102-1",
        testCaseId: "TC-DEMO-021",
        testCaseTitle: "Verify workspace navigation bar",
        expectedResult: "Primary views panel is visible",
        actualObservation:
          "Simulated observation: navigation landmarks verified before runner interruption.",
        status: "PASS",
        durationMs: 11200,
        executedAt: "2026-11-26T11:00:11.000Z",
      },
      {
        id: "res-sim-102-2",
        testCaseId: "TC-DEMO-022",
        testCaseTitle: "Open SLA breach view",
        expectedResult: "SLA view displays overdue items",
        actualObservation:
          "Simulated observation: not executed because simulated run process terminated.",
        status: "CANNOT_RUN",
        durationMs: 0,
        errorDetails: "Aborted due to simulated runner session interruption.",
        executedAt: "2026-11-26T11:00:34.000Z",
      },
      {
        id: "res-sim-102-3",
        testCaseId: "TC-DEMO-023",
        testCaseTitle: "Submit ticket status change",
        expectedResult: "Ticket status updates to Pending",
        actualObservation:
          "Simulated observation: not executed because simulated run process terminated.",
        status: "CANNOT_RUN",
        durationMs: 0,
        errorDetails: "Aborted due to simulated runner session interruption.",
        executedAt: "2026-11-26T11:00:34.000Z",
      },
    ],
  },
  {
    runId: "RUN-SIM-101",
    runName: "Sample Queued SLA Suite",
    sourceFileName: "sample-sla-rules.xlsx",
    runStatus: "QUEUED",
    executionMode: "SIMULATED",
    targetApplication: "Zendesk (Simulated Demo Target)",
    targetEnvironment: "Staging Placeholder",
    totalTests: 2,
    passedCount: 0,
    failedCount: 0,
    flakyCount: 0,
    cannotRunCount: 0,
    runNotes:
      "Simulated queued run with no start timestamp, duration, or individual test results yet.",
    createdAt: "2026-12-02T08:00:00.000Z",
  },
] as const;
