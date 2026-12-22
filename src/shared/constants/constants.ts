import type { RunStatus, TestOutcome } from "@/shared/types";

export const APP_ROUTES = {
  root: "/",
  dashboard: "/dashboard",
  upload: "/upload",
  history: "/history",
  projects: "/projects",
  oauthLibrary: "/oauth-library",
  myTemplates: "/my-templates",
  certified: "/certified",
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
  CANCELLED: {
    label: "Cancelled",
    description: "Run stopped at the submitter’s request.",
    className: "border-[var(--border-subtle)] bg-[var(--surface-secondary)] text-[var(--text-secondary)]",
  },
};

export type QaWorkflowStatus =
  | "EXECUTION_ERROR"
  | "NEEDS_REVIEW"
  | "BLOCKED"
  | "SKIPPED"
  | "AWAITING_REVIEW"
  | "IN_REVIEW"
  | "CERTIFIED"
  | "RETURNED";

export const QA_WORKFLOW_STATUS_META: Record<QaWorkflowStatus, StatusTokenMeta> = {
  EXECUTION_ERROR: {
    label: "Execution Error",
    description: "Automation failed to execute due to a runtime or browser error.",
    className:
      "bg-[var(--status-fail-bg)] text-[var(--status-fail-fg)] border-[var(--status-fail-border)]",
  },
  NEEDS_REVIEW: {
    label: "Needs Review",
    description: "AI similarity score landed in the Needs Review threshold band; QA decision required.",
    className:
      "bg-[var(--status-flaky-bg)] text-[var(--status-flaky-fg)] border-[var(--status-flaky-border)]",
  },
  BLOCKED: {
    label: "Blocked",
    description: "Test case could not proceed because a prerequisite or dependency failed.",
    className:
      "bg-[var(--status-blocked-bg)] text-[var(--status-blocked-fg)] border-[var(--status-blocked-border)]",
  },
  SKIPPED: {
    label: "Skipped",
    description: "Test case was intentionally skipped for this run.",
    className:
      "bg-[var(--status-skipped-bg)] text-[var(--status-skipped-fg)] border-[var(--status-skipped-border)]",
  },
  AWAITING_REVIEW: {
    label: "Awaiting Review",
    description: "Submitted and waiting for a QA reviewer to claim.",
    className:
      "bg-[var(--status-review-bg)] text-[var(--status-review-fg)] border-[var(--status-review-border)]",
  },
  IN_REVIEW: {
    label: "In Review",
    description: "Currently claimed and under active QA review.",
    className:
      "bg-[var(--status-in-review-bg)] text-[var(--status-in-review-fg)] border-[var(--status-in-review-border)]",
  },
  CERTIFIED: {
    label: "Certified",
    description: "Approved by QA Senior and certified by QA Manager.",
    className:
      "bg-[var(--status-certified-bg)] text-[var(--status-certified-fg)] border-[var(--status-certified-border)]",
  },
  RETURNED: {
    label: "Returned to QA",
    description: "Returned during review with requested revisions.",
    className:
      "bg-[var(--status-fail-bg)] text-[var(--status-fail-fg)] border-[var(--status-fail-border)]",
  },
};
