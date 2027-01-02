import type { StatusBadgeProps } from "@/shared/components/ui/badge";
import type { OutcomeStatus } from "@qa/backend/contracts/qa/contracts";

export type StatusFilterValue = "ALL" | "ISSUES" | OutcomeStatus;

export const ISSUE_STATUSES = new Set<OutcomeStatus>([
  "FAIL",
  "ERROR",
  "NEEDS_REVIEW",
  "BLOCKED",
]);

export function outcomeToBadgeStatus(status: OutcomeStatus): StatusBadgeProps["status"] {
  if (status === "ERROR") return "EXECUTION_ERROR";
  return status;
}

export function runStatusToBadge(status: string): StatusBadgeProps["status"] {
  if (status === "QUEUED") return "QUEUED";
  if (status === "RUNNING") return "RUNNING";
  if (status === "COMPLETED") return "COMPLETED";
  if (status === "CANCELLED") return "CANCELLED";
  return "FAILED";
}

export function outcomeCardAccent(status: OutcomeStatus, count: number): string {
  if (count === 0) {
    return "border-[var(--border-subtle)] bg-[var(--surface-primary)]";
  }
  switch (status) {
    case "PASS":
      return "border-[var(--status-pass-border)] bg-[var(--status-pass-bg)]";
    case "FAIL":
    case "ERROR":
      return "border-[var(--status-fail-border)] bg-[var(--status-fail-bg)]";
    case "FLAKY":
    case "NEEDS_REVIEW":
      return "border-[var(--status-flaky-border)] bg-[var(--status-flaky-bg)]";
    case "BLOCKED":
      return "border-[var(--status-blocked-border)] bg-[var(--status-blocked-bg)]";
    case "SKIPPED":
      return "border-[var(--status-skipped-border)] bg-[var(--status-skipped-bg)]";
  }
}

export function outcomeRowBorder(status: OutcomeStatus): string {
  switch (status) {
    case "PASS":
      return "border-l-[var(--status-pass-fg)]";
    case "FAIL":
    case "ERROR":
      return "border-l-[var(--status-fail-fg)]";
    case "FLAKY":
    case "NEEDS_REVIEW":
      return "border-l-[var(--status-flaky-fg)]";
    case "BLOCKED":
      return "border-l-[var(--status-blocked-fg)]";
    case "SKIPPED":
      return "border-l-[var(--status-skipped-border)]";
  }
}

