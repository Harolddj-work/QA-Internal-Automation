import type { OutcomeStatus } from "../../../../apps/worker/src/qa/contracts.ts";
import { reviewStatusLabels } from "./qa-workflow.ts";

export type RunCertificationStatus =
  | "submitted"
  | "in_review"
  | "approved"
  | "returned"
  | "certified"
  | "certified_with_exceptions";

export interface QaRunCertificationRecord {
  reviewId: string;
  rootRunId: string;
  status: RunCertificationStatus;
  decisionLabel: string;
  submittedBy: string | null;
  submittedAt: string;
  reviewedAt: string | null;
  certifiedByName: string | null;
  certifiedAt: string | null;
  submissionNote: string;
  reviewNote: string | null;
  decisionNote: string | null;
  exceptionCount: number;
}

export interface QaRunCertificationSummary {
  latest: QaRunCertificationRecord | null;
  history: QaRunCertificationRecord[];
}

export interface RawRunReviewRow {
  id: string;
  root_run_id: string | null;
  status: string;
  submitted_by: string | null;
  manager_name: string | null;
  submitted_at: string;
  reviewed_at: string | null;
  certified_at: string | null;
  submission_note: string | null;
  review_note: string | null;
  decision_note: string | null;
  exceptions: Record<string, string> | null;
}

export interface RunCertificationEligibility {
  canSubmit: boolean;
  isCertified: boolean;
  hasOpenReview: boolean;
  hasBlockingCases: boolean;
  blockingCount: number;
  requiresNote: boolean;
  exceptionalCount: number;
  reason: string | null;
}

const OPEN_STATUSES = new Set<string>(["submitted", "in_review", "approved"]);
const CERTIFIED_STATUSES = new Set<string>([
  "certified",
  "certified_with_exceptions",
]);
const BLOCKING_OUTCOMES = new Set<OutcomeStatus>(["FAIL", "ERROR", "BLOCKED"]);
const EXCEPTIONAL_OUTCOMES = new Set<OutcomeStatus>(["FLAKY", "SKIPPED"]);

export function isRunReviewCertified(status: string | null | undefined): boolean {
  return Boolean(status && CERTIFIED_STATUSES.has(status));
}

export function isRunReviewOpen(status: string | null | undefined): boolean {
  return Boolean(status && OPEN_STATUSES.has(status));
}

export function normalizeRunReviewRecord(
  row: RawRunReviewRow,
): QaRunCertificationRecord {
  const status = (row.status || "submitted") as RunCertificationStatus;
  const exceptions =
    row.exceptions && typeof row.exceptions === "object" ? row.exceptions : {};
  const certified = isRunReviewCertified(status);

  return {
    reviewId: row.id,
    rootRunId: row.root_run_id ?? "",
    status,
    decisionLabel: reviewStatusLabels[status] ?? status,
    submittedBy: row.submitted_by ?? null,
    submittedAt: row.submitted_at,
    reviewedAt: row.reviewed_at ?? null,
    certifiedByName: certified
      ? row.manager_name?.trim() || "QA Manager"
      : row.manager_name?.trim() || null,
    certifiedAt: certified ? row.certified_at ?? null : null,
    submissionNote: row.submission_note?.trim() ?? "",
    reviewNote: row.review_note?.trim() || null,
    decisionNote: row.decision_note?.trim() || null,
    exceptionCount: Object.keys(exceptions).length,
  };
}

export function summarizeRunCertifications(
  rows: readonly RawRunReviewRow[],
): QaRunCertificationSummary {
  const history = rows
    .filter((row) => Boolean(row.root_run_id))
    .map(normalizeRunReviewRecord);

  // Prefer an active/certified record if present, otherwise the most recent submission.
  const latest =
    history.find((item) => isRunReviewCertified(item.status)) ??
    history.find((item) => isRunReviewOpen(item.status)) ??
    history[0] ??
    null;

  return { latest, history };
}

/**
 * Evaluates whether the current viewer can submit a completed test run for
 * QA certification.
 */
export function evaluateRunCertificationEligibility(input: {
  runStatus: string;
  hasActiveRerun: boolean;
  canRun: boolean;
  viewerId: string;
  rootRunOwnerId: string;
  projectSeniorId: string | null;
  suite: ReadonlyArray<{ status: OutcomeStatus }>;
  certification: QaRunCertificationSummary | null | undefined;
}): RunCertificationEligibility {
  const latest = input.certification?.latest ?? null;
  const isCertified = isRunReviewCertified(latest?.status);
  const hasOpenReview = isRunReviewOpen(latest?.status);

  const blockingCount = input.suite.filter((item) =>
    BLOCKING_OUTCOMES.has(item.status),
  ).length;
  const exceptionalCount = input.suite.filter((item) =>
    EXCEPTIONAL_OUTCOMES.has(item.status),
  ).length;
  const hasBlockingCases = blockingCount > 0;
  const requiresNote = exceptionalCount > 0;

  if (isCertified) {
    return {
      canSubmit: false,
      isCertified: true,
      hasOpenReview: false,
      hasBlockingCases,
      blockingCount,
      requiresNote,
      exceptionalCount,
      reason: "This run has already been certified.",
    };
  }

  if (hasOpenReview) {
    return {
      canSubmit: false,
      isCertified: false,
      hasOpenReview: true,
      hasBlockingCases,
      blockingCount,
      requiresNote,
      exceptionalCount,
      reason: "This run already has a certification review in progress.",
    };
  }

  if (input.runStatus !== "COMPLETED" || input.hasActiveRerun) {
    return {
      canSubmit: false,
      isCertified: false,
      hasOpenReview: false,
      hasBlockingCases,
      blockingCount,
      requiresNote,
      exceptionalCount,
      reason: "Wait for this run and any active reruns to finish before requesting certification.",
    };
  }

  if (!input.canRun || input.viewerId !== input.rootRunOwnerId) {
    return {
      canSubmit: false,
      isCertified: false,
      hasOpenReview: false,
      hasBlockingCases,
      blockingCount,
      requiresNote,
      exceptionalCount,
      reason: "Only the project member who started this run can submit it for certification.",
    };
  }

  if (input.suite.length === 0) {
    return {
      canSubmit: false,
      isCertified: false,
      hasOpenReview: false,
      hasBlockingCases,
      blockingCount,
      requiresNote,
      exceptionalCount,
      reason: "No completed test case results are available to certify.",
    };
  }

  if (hasBlockingCases) {
    return {
      canSubmit: false,
      isCertified: false,
      hasOpenReview: false,
      hasBlockingCases: true,
      blockingCount,
      requiresNote,
      exceptionalCount,
      reason: `Resolve ${blockingCount} failed, errored, or blocked ${blockingCount === 1 ? "case" : "cases"} (via rerun or fixes) before submitting this run for certification.`,
    };
  }

  return {
    canSubmit: input.projectSeniorId !== null,
    isCertified: false,
    hasOpenReview: false,
    hasBlockingCases: false,
    blockingCount: 0,
    requiresNote,
    exceptionalCount,
    reason: input.projectSeniorId === null
      ? "Assign a QA Senior to the project before submitting this run."
      : null,
  };
}
