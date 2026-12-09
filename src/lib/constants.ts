import type { RunStatus, TestOutcome } from "@/types";

export const APP_ROUTES = {
  root: "/",
  dashboard: "/dashboard",
  upload: "/upload",
  history: "/history",
  projects: "/projects",
  settings: "/settings",
  admin: "/admin",
  login: "/login",
  authConfirm: "/auth/confirm",
  setPassword: "/set-password",
} as const;

export interface StatusTokenMeta {
  label: string;
  description: string;
  className: string;
}

export const TEST_OUTCOME_META: Record<TestOutcome, StatusTokenMeta> = {
  PASS: {
    label: "Passed",
    description: "Expected browser UI result verified.",
    className:
      "bg-[var(--status-pass-bg)] text-[var(--status-pass-fg)] border-[var(--status-pass-border)]",
  },
  FAIL: {
    label: "Failed",
    description: "Actual browser behavior did not match expected result.",
    className:
      "bg-[var(--status-fail-bg)] text-[var(--status-fail-fg)] border-[var(--status-fail-border)]",
  },
  FLAKY: {
    label: "Inconsistent Result",
    description: "Test outcome varied across attempts.",
    className:
      "bg-[var(--status-flaky-bg)] text-[var(--status-flaky-fg)] border-[var(--status-flaky-border)]",
  },
  CANNOT_RUN: {
    label: "Unable to Run",
    description: "Blocked by missing precondition, selector, or configuration.",
    className:
      "bg-[var(--status-cannot-run-bg)] text-[var(--status-cannot-run-fg)] border-[var(--status-cannot-run-border)]",
  },
};

export const RUN_STATUS_META: Record<RunStatus, StatusTokenMeta> = {
  QUEUED: {
    label: "Queued",
    description: "Run scheduled and awaiting worker capacity.",
    className:
      "bg-[var(--status-queued-bg)] text-[var(--status-queued-fg)] border-[var(--status-queued-border)]",
  },
  RUNNING: {
    label: "Running",
    description: "Browser automation steps currently in progress.",
    className:
      "bg-[var(--status-running-bg)] text-[var(--status-running-fg)] border-[var(--status-running-border)]",
  },
  COMPLETED: {
    label: "Completed",
    description: "All selected test cases finished executing.",
    className:
      "bg-[var(--status-completed-bg)] text-[var(--status-completed-fg)] border-[var(--status-completed-border)]",
  },
  FAILED: {
    label: "Failed",
    description: "Run terminated due to an execution or target error.",
    className:
      "bg-[var(--status-failed-bg)] text-[var(--status-failed-fg)] border-[var(--status-failed-border)]",
  },
};
