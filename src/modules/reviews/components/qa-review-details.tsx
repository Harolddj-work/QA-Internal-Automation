"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  Award,
  Check,
  CheckCircle2,
  ClipboardCheck,
  ExternalLink,
  History,
  Loader2,
  PenTool,
  Printer,
  RotateCcw,
  Send,
  UserCheck,
} from "lucide-react";
import { historyTimestamp } from "@/shared/components/layout/history-list";
import { Alert, AlertDescription } from "@/shared/components/ui/alert";
import { Badge, StatusBadge, type StatusBadgeProps } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/shared/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/shared/components/ui/dialog";
import { SignaturePad } from "@/shared/components/ui/signature-pad";
import { Textarea } from "@/shared/components/ui/textarea";
import {
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableHeader,
  TableRow,
} from "@/shared/components/ui/table";
import type { QaWorkflowStatus } from "@/shared/constants/constants";
import { cn } from "@/shared/utils/utils";
import { formatCredentialsForDisplay } from "@/infrastructure/security/qa-credentials";
import {
  extractFrozenSnapshotClassifications,
  hasFrozenSnapshotClassifications,
  summarizeFailureClassifications,
  UNCLASSIFIED_CATEGORY,
} from "@/modules/automation/services/failure-classification";
import {
  summarizeRunEvidenceCoverage,
  type FailureEvidence,
} from "@/modules/automation/services/failure-evidence";
import {
  summarizeAttemptValidationCategories,
  validationStatusBadgeClass,
} from "@/modules/automation/services/turn-validation-view";
import type {
  ConversationExecutionTrace,
  ConversationTurnResult,
} from "../../../../apps/worker/src/execution/results";
import {
  QaCertificateDocument,
  waitForCertificateImages,
} from "@/modules/reviews/components/qa-certificate-document";
import {
  evaluateCertificateReadiness,
  validateSignatureDataUrl,
  type QaReviewSignatureRecord,
} from "@/modules/reviews/services/qa-signature";
import {
  outcomeLabels,
  outcomeStatuses,
  qaRequest,
  reviewStatusLabels,
  STALE_REVIEW_CONFLICT_MESSAGE,
  type QaProjectReviewEvent,
  type QaReview,
} from "@/modules/reviews/services/qa-workflow";

type SnapshotStatus = QaReview["snapshot"][number]["status"];

function mapReviewStatusBadge(status: string): QaWorkflowStatus {
  if (status === "certified" || status === "certified_with_exceptions") {
    return "CERTIFIED";
  }
  if (status === "approved" || status === "in_review") {
    return "IN_REVIEW";
  }
  if (status === "returned") {
    return "RETURNED";
  }
  return "AWAITING_REVIEW";
}

function snapshotStatusToBadge(
  status: SnapshotStatus,
): StatusBadgeProps["status"] | null {
  if (status === "NOT_RUN") return null;
  if (status === "ERROR") return "EXECUTION_ERROR";
  return status;
}

function outcomeCardAccent(status: SnapshotStatus, count: number): string {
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
    case "NOT_RUN":
      return "border-[var(--status-skipped-border)] bg-[var(--status-skipped-bg)]";
  }
}

const reviewEventLabels: Record<string, string> = {
  "qa.review_submitted": "Submitted by",
  "qa.review_claim": "Review started by",
  "qa.review_approve": "Approved & signed by",
  "qa.review_senior_return": "Revision requested by",
  "qa.review_manager_return": "Returned to QA Senior by",
  "qa.review_release": "Certified & signed by",
  "qa.project_reviewer_changed": "Reviewer changed by",
};

export function QaReviewDetails({
  projectName,
  submittedByName,
  reviewerName,
  viewerName,
  signatures = [],
  events = [],
  failureClassifications = {},
  failureEvidenceByKey = {},
  conversationEvidenceByKey = {},
  review,
  isSubmitter = false,
  canClaim,
  canReview,
  canCertify,
}: {
  projectName: string;
  submittedByName?: string | null;
  reviewerName?: string | null;
  viewerName?: string | null;
  signatures?: QaReviewSignatureRecord[];
  events?: QaProjectReviewEvent[];
  failureClassifications?: Record<string, string>;
  failureEvidenceByKey?: Record<string, FailureEvidence>;
  conversationEvidenceByKey?: Record<
    string,
    {
      turns?: ConversationTurnResult[];
      conversationTrace?: ConversationExecutionTrace;
    }
  >;
  review: QaReview;
  isSubmitter?: boolean;
  canClaim: boolean;
  canReview: boolean;
  canCertify: boolean;
}) {
  const router = useRouter();
  const printContainerRef = useRef<HTMLElement | null>(null);
  const submitLockRef = useRef(false);
  const [note, setNote] = useState("");
  const [waivers, setWaivers] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [printError, setPrintError] = useState("");
  const [printing, setPrinting] = useState(false);
  const [staleConflict, setStaleConflict] = useState(false);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [signDialogAction, setSignDialogAction] = useState<
    "approve" | "release" | null
  >(null);
  const [signatureDataUrl, setSignatureDataUrl] = useState<string | null>(null);
  const [signatureError, setSignatureError] = useState<string | null>(null);

  const certificateReadiness = evaluateCertificateReadiness({
    reviewStatus: review.status,
    signatures,
    certifiedAt: review.certified_at,
  });

  const projectReview = review.root_run_id === null;
  const exceptional = review.snapshot.filter(
    (row) =>
      row.status === "FLAKY" ||
      row.status === "SKIPPED" ||
      (projectReview && row.status === "NOT_RUN"),
  );
  const notRun = exceptional.filter((row) => row.status === "NOT_RUN").length;
  const hasBlockingCases =
    projectReview &&
    review.snapshot.some(
      (row) => !["PASS", "FLAKY", "SKIPPED", "NOT_RUN"].includes(row.status),
    );
  const handoffNoteTopics = [
    notRun > 0 && "unrun cases",
    exceptional.length > notRun && "flaky or skipped cases",
  ]
    .filter(Boolean)
    .join(" and ");
  const certified =
    review.status === "certified" ||
    review.status === "certified_with_exceptions";
  const returnedByManager =
    review.status === "in_review" && Boolean(review.decision_note);
  const displayedStatuses: SnapshotStatus[] = projectReview
    ? [...outcomeStatuses, "NOT_RUN"]
    : [...outcomeStatuses];

  const statusLabel = returnedByManager
    ? "Returned by QA Manager"
    : (reviewStatusLabels[review.status] ?? review.status);
  const label = (status: SnapshotStatus) =>
    status === "NOT_RUN" ? "Not yet tested" : outcomeLabels[status];

  const outcomeCounts = displayedStatuses.map((status) => ({
    status,
    label: label(status),
    count: review.snapshot.filter((row) => row.status === status).length,
  }));

  const hasFrozenCategories = hasFrozenSnapshotClassifications(review.snapshot);
  const failureClassificationSummary = certified
    ? summarizeFailureClassifications(
        review.snapshot,
        hasFrozenCategories
          ? extractFrozenSnapshotClassifications(review.snapshot)
          : {},
        "caseId",
      )
    : summarizeFailureClassifications(
        review.snapshot,
        failureClassifications,
        "runAndCase",
      );
  const showCertifiedLegacyNote =
    certified &&
    failureClassificationSummary.totalFailures > 0 &&
    !hasFrozenCategories;

  async function decide(action: string, signature?: string | null) {
    if (submitLockRef.current || busy) return;

    let validatedSignature: string | undefined;
    if (action === "approve" || action === "release") {
      const validation = validateSignatureDataUrl(signature);
      if (!validation.ok) {
        setSignatureError(validation.error);
        return;
      }
      validatedSignature = validation.dataUrl;
    }

    submitLockRef.current = true;
    setBusy(true);
    setError("");
    setSignatureError(null);
    setStaleConflict(false);
    setNotice("");
    try {
      await qaRequest("/api/qa/reviews", {
        action,
        id: review.id,
        revision: review.revision,
        note,
        waivers,
        ...(validatedSignature ? { signature: validatedSignature } : {}),
      });
      if (action === "approve") {
        setNotice(
          exceptional.length
            ? "Sent to QA Manager to review the exceptions."
            : "Sent to QA Manager for certification.",
        );
      }
      if (action === "release") {
        setNotice(
          exceptional.length
            ? "Certification with exceptions released."
            : "Certification released.",
        );
      }
      if (action === "manager_return") {
        setNotice("Returned to QA Senior for follow-up.");
      }
      if (action === "senior_return") {
        setNotice("Returned to QA for corrections.");
      }
      setNote("");
      setWaivers({});
      setSignDialogAction(null);
      setSignatureDataUrl(null);
      router.refresh();
    } catch (cause) {
      const message =
        cause instanceof Error ? cause.message : "Unable to update the review.";
      setError(message);
      if (message === STALE_REVIEW_CONFLICT_MESSAGE) {
        setStaleConflict(true);
        setSignDialogAction(null);
        setSignatureDataUrl(null);
      }
    } finally {
      submitLockRef.current = false;
      setBusy(false);
    }
  }

  function openSignDialog(action: "approve" | "release") {
    setError("");
    setSignatureError(null);
    setSignatureDataUrl(null);
    setSignDialogAction(action);
  }

  function closeSignDialog() {
    if (busy) return;
    setSignDialogAction(null);
    setSignatureDataUrl(null);
    setSignatureError(null);
  }

  async function handlePrint() {
    if (printing) return;
    setPrintError("");

    if (!certificateReadiness.canPrintPreview) {
      setPrintError(
        certificateReadiness.message ??
          "Certificate cannot be printed until required electronic signatures are valid.",
      );
      return;
    }

    setPrinting(true);
    try {
      const readiness = await waitForCertificateImages(printContainerRef.current);
      if (!readiness.ok) {
        setPrintError(
          readiness.error ??
            "Signature images failed to load. Refresh the page and retry.",
        );
        return;
      }
      window.print();
    } finally {
      setPrinting(false);
    }
  }

  const openEvidenceCoverage =
    !certified && failureClassificationSummary.totalFailures > 0
      ? summarizeRunEvidenceCoverage(
          review.snapshot.map((row) => ({
            caseId: row.caseId,
            status: row.status,
            failureEvidence: row.runId
              ? failureEvidenceByKey[`${row.runId}:${row.caseId}`]
              : undefined,
          })),
        )
      : null;

  const progressStages = [
    {
      key: "submitted",
      label: "Submitted",
      state: "completed" as const,
      detail: submittedByName ? `By ${submittedByName}` : "Submitted",
    },
    {
      key: "reviewed",
      label: "Reviewed",
      state:
        review.status === "approved" || certified
          ? ("completed" as const)
          : review.status === "returned" || returnedByManager
            ? ("revision" as const)
            : ("current" as const),
      detail:
        review.status === "approved" || certified
          ? "Senior QA approved"
          : review.status === "returned"
            ? "Revision required"
            : returnedByManager
              ? "Returned by Manager"
              : "In Senior QA review",
    },
    {
      key: "certified",
      label: "Certified",
      state: certified
        ? ("completed" as const)
        : review.status === "approved"
          ? ("current" as const)
          : ("pending" as const),
      detail: certified
        ? review.status === "certified_with_exceptions"
          ? "With exceptions"
          : "Final sign-off complete"
        : review.status === "approved"
          ? "Awaiting QA Manager"
          : "Pending approval",
    },
  ];

  const printButtonLabel = printing
    ? "Preparing PDF…"
    : certificateReadiness.status === "certified_signed"
      ? "Print Certificate (PDF)"
      : certificateReadiness.status === "legacy_unsigned"
        ? "Print Legacy Record"
        : "Print Preview";

  return (
    <div className="space-y-6" data-qa-print-report>
      {/* =====================================================================
          ON-SCREEN APPLICATION INTERFACE (Hidden in Print / PDF)
         ===================================================================== */}
      <div className="space-y-4 print:hidden">
        {/* A. Review Header */}
        <Card>
          <CardHeader className="flex-row flex-wrap items-start justify-between gap-3">
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2.5">
                <CardTitle className="text-lg font-semibold">
                  {projectName}
                </CardTitle>
                <Badge variant={projectReview ? "muted" : "emerald"} className="text-xs">
                  {projectReview
                    ? "Project Certification"
                    : `Run Certification · ${review.root_run_id!.slice(0, 8)}`}
                </Badge>
                <StatusBadge status={mapReviewStatusBadge(review.status)} />
                <Badge variant="muted" className="text-xs">
                  {statusLabel}
                </Badge>
              </div>
              <p className="text-xs tabular-nums text-[var(--text-secondary)]">
                Submitted {historyTimestamp(review.submitted_at)} UTC ·{" "}
                {review.snapshot.length}{" "}
                {review.snapshot.length === 1 ? "test case" : "test cases"}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {(canClaim || canReview || canCertify) ? (
                <Button size="sm" asChild title="Jump to review decision actions">
                  <a href="#review-actions">
                    <UserCheck className="h-3.5 w-3.5" aria-hidden="true" />
                    {canCertify ? "Certify / Decide" : canClaim ? "Claim Review" : "Review Decision"}
                  </a>
                </Button>
              ) : null}
              {review.root_run_id ? (
                <Button variant="outline" size="sm" asChild title="Open source test run report">
                  <Link href={`/projects/${review.project_id}/runs/${review.root_run_id}`}>
                    <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                    Open Run Report
                  </Link>
                </Button>
              ) : null}
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={printing || !certificateReadiness.canPrintPreview}
                onClick={() => void handlePrint()}
                title={
                  certificateReadiness.canPrintPreview
                    ? "Print or save formal QA certification as PDF"
                    : (certificateReadiness.message ?? "Required signatures are missing.")
                }
              >
                {printing ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                {printButtonLabel}
              </Button>
            </div>
          </CardHeader>
          <CardContent className="border-t border-[var(--border-subtle)]/70 pt-4">
            {/* Compact Workflow Progress: Submitted → Reviewed → Certified */}
            <ol
              aria-label="Review workflow progress"
              className="grid grid-cols-1 gap-3 sm:grid-cols-3"
            >
              {progressStages.map((step, index) => (
                <li
                  key={step.key}
                  aria-current={step.state === "current" || step.state === "revision" ? "step" : undefined}
                  className={cn(
                    "flex items-center gap-3 rounded-lg border px-3.5 py-2.5",
                    step.state === "completed" &&
                      "border-[var(--status-pass-border)] bg-[var(--status-pass-bg)]/55",
                    step.state === "current" &&
                      "border-[var(--primary)]/40 bg-[var(--primary)]/[0.06]",
                    step.state === "revision" &&
                      "border-[var(--status-flaky-border)] bg-[var(--status-flaky-bg)]/65",
                    step.state === "pending" &&
                      "border-[var(--border-subtle)] bg-[var(--surface-primary)]",
                  )}
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      "flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold",
                      step.state === "completed" &&
                        "bg-[var(--status-pass-fg)] text-white",
                      step.state === "current" &&
                        "bg-[var(--primary)] text-[var(--primary-foreground)]",
                      step.state === "revision" &&
                        "bg-[var(--status-flaky-fg)] text-white",
                      step.state === "pending" &&
                        "border border-[var(--border-subtle)] bg-[var(--surface-elevated)] text-[var(--text-muted)]",
                    )}
                  >
                    {step.state === "completed" ? (
                      <Check className="h-3.5 w-3.5 stroke-[2.5]" />
                    ) : (
                      index + 1
                    )}
                  </span>
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-[var(--text-primary)]">
                      {step.label}
                    </p>
                    <p className="truncate text-[11px] text-[var(--text-secondary)]">
                      {step.detail}
                    </p>
                  </div>
                </li>
              ))}
            </ol>
          </CardContent>
        </Card>

        {printError ? (
          <Alert variant="destructive" role="alert">
            <AlertCircle className="h-4 w-4" aria-hidden="true" />
            <AlertDescription>{printError}</AlertDescription>
          </Alert>
        ) : null}

        {returnedByManager ? (
          <Alert role="status">
            <AlertCircle className="h-4 w-4" aria-hidden="true" />
            <AlertDescription>
              <strong>Returned by QA Manager:</strong> Review the manager’s
              feedback below, then forward the project back to QA Manager or
              return it to QA for corrections.
            </AlertDescription>
          </Alert>
        ) : null}

        {review.status === "returned" ? (
          <Alert variant="warning" role="status">
            <AlertCircle className="h-4 w-4" aria-hidden="true" />
            <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
              <span>
                <strong>Revision requested by QA Senior:</strong> Address the
                feedback below and submit a revised report.
              </span>
              {isSubmitter ? (
                <div className="flex flex-wrap gap-2">
                  <Button asChild size="sm" variant="outline">
                    <Link href={`/projects/${review.project_id}/upload`}>
                      Open Workbook
                    </Link>
                  </Button>
                  <Button asChild size="sm">
                    <Link href={`/projects/${review.project_id}?tab=reviews`}>
                      Revise &amp; Resubmit
                    </Link>
                  </Button>
                </div>
              ) : null}
            </AlertDescription>
          </Alert>
        ) : null}

        {/* B. Submitting QA Acknowledgment & C. Senior QA Assessment / Manager Certification */}
        <div className="grid gap-4 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base font-semibold">
                <Send
                  className="h-4 w-4 text-[var(--primary)]"
                  aria-hidden="true"
                />
                Submitting QA Acknowledgment
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4 text-sm">
              <dl className="grid gap-3 sm:grid-cols-2">
                {submittedByName ? (
                  <div>
                    <dt className="text-xs text-[var(--text-muted)]">
                      Submitted By
                    </dt>
                    <dd className="mt-0.5 font-medium text-[var(--text-primary)]">
                      {submittedByName}
                    </dd>
                  </div>
                ) : null}
                <div>
                  <dt className="text-xs text-[var(--text-muted)]">
                    Submission Date (UTC)
                  </dt>
                  <dd className="mt-0.5 font-medium tabular-nums text-[var(--text-primary)]">
                    {historyTimestamp(review.submitted_at)}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-[var(--text-muted)]">
                    Total Cases Reviewed
                  </dt>
                  <dd className="mt-0.5 font-medium tabular-nums text-[var(--text-primary)]">
                    {review.snapshot.length}
                  </dd>
                </div>
              </dl>
              {review.submission_note ? (
                <div className="rounded-md border border-[var(--border-subtle)]/70 bg-[var(--surface-secondary)]/30 p-3">
                  <p className="text-xs font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
                    Submission Notes
                  </p>
                  <p className="mt-1 whitespace-pre-wrap break-words text-sm text-[var(--text-primary)]">
                    {review.submission_note}
                  </p>
                </div>
              ) : (
                <p className="text-xs text-[var(--text-muted)]">
                  No submission notes recorded.
                </p>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base font-semibold">
                {certified ? (
                  <Award
                    className="h-4 w-4 text-[var(--gold-primary)]"
                    aria-hidden="true"
                  />
                ) : (
                  <UserCheck
                    className="h-4 w-4 text-[var(--primary)]"
                    aria-hidden="true"
                  />
                )}
                Assessment &amp; Certification
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4 text-sm">
              <dl className="grid gap-3 sm:grid-cols-2">
                {reviewerName ? (
                  <div>
                    <dt className="text-xs text-[var(--text-muted)]">
                      Assigned Reviewer
                    </dt>
                    <dd className="mt-0.5 font-medium text-[var(--text-primary)]">
                      {reviewerName}
                    </dd>
                  </div>
                ) : null}
                {review.reviewed_at ? (
                  <div>
                    <dt className="text-xs text-[var(--text-muted)]">
                      Senior Decision (UTC)
                    </dt>
                    <dd className="mt-0.5 font-medium tabular-nums text-[var(--text-primary)]">
                      {historyTimestamp(review.reviewed_at)}
                    </dd>
                  </div>
                ) : null}
                {certified && review.manager_name ? (
                  <div>
                    <dt className="text-xs text-[var(--text-muted)]">
                      Released By
                    </dt>
                    <dd className="mt-0.5 font-medium text-[var(--text-primary)]">
                      {review.manager_name}
                    </dd>
                  </div>
                ) : null}
                {certified && review.certified_at ? (
                  <div>
                    <dt className="text-xs text-[var(--text-muted)]">
                      Released Date (UTC)
                    </dt>
                    <dd className="mt-0.5 font-medium tabular-nums text-[var(--text-primary)]">
                      {historyTimestamp(review.certified_at)}
                    </dd>
                  </div>
                ) : null}
              </dl>

              {review.review_note ? (
                <div className="rounded-md border border-[var(--border-subtle)]/70 bg-[var(--surface-secondary)]/30 p-3">
                  <p className="text-xs font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
                    Senior Review Notes
                  </p>
                  <p className="mt-1 whitespace-pre-wrap break-words text-sm text-[var(--text-primary)]">
                    {review.review_note}
                  </p>
                </div>
              ) : null}

              {review.decision_note ? (
                <div className="rounded-md border border-[var(--border-subtle)]/70 bg-[var(--surface-secondary)]/30 p-3">
                  <p className="text-xs font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
                    Manager Decision Notes
                  </p>
                  <p className="mt-1 whitespace-pre-wrap break-words text-sm text-[var(--text-primary)]">
                    {review.decision_note}
                  </p>
                </div>
              ) : null}

              {!reviewerName &&
              !review.reviewed_at &&
              !review.review_note &&
              !certified &&
              !review.decision_note ? (
                <p className="text-xs text-[var(--text-muted)]">
                  Awaiting QA Senior review decision.
                </p>
              ) : null}
            </CardContent>
          </Card>
        </div>

        {/* D. Test Results Summary */}
        <section aria-label="Test results summary" className="space-y-2.5">
          <h2 className="text-sm font-semibold text-[var(--text-primary)]">
            Test Results Summary
          </h2>
          <dl className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-7">
            {outcomeCounts.map(({ status, label: statusText, count }) => {
              const badgeStatus = snapshotStatusToBadge(status);
              return (
                <div
                  key={status}
                  className={cn(
                    "rounded-lg border p-3",
                    outcomeCardAccent(status, count),
                  )}
                >
                  <dt className="mb-2">
                    {badgeStatus ? (
                      <StatusBadge
                        status={badgeStatus}
                        className="px-2 py-0.5 text-[11px]"
                      />
                    ) : (
                      <Badge variant="muted" className="px-2 py-0.5 text-[11px]">
                        {statusText}
                      </Badge>
                    )}
                  </dt>
                  <dd className="text-2xl font-semibold tabular-nums text-[var(--text-primary)]">
                    {count}
                  </dd>
                </div>
              );
            })}
          </dl>
        </section>

        {/* D2. Failure Classification Breakdown */}
        <section
          aria-label="Failure classification breakdown"
          className="space-y-2.5"
        >
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-sm font-semibold text-[var(--text-primary)]">
              Failures by Category
            </h2>
            {failureClassificationSummary.totalFailures > 0 &&
            !showCertifiedLegacyNote ? (
              <p className="text-xs tabular-nums text-[var(--text-secondary)]">
                {failureClassificationSummary.classifiedCount} of{" "}
                {failureClassificationSummary.totalFailures} classified (
                {failureClassificationSummary.percentClassified}%) ·{" "}
                {failureClassificationSummary.unclassifiedCount} unclassified
              </p>
            ) : null}
          </div>

          {failureClassificationSummary.totalFailures === 0 ? (
            <p className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-3.5 py-2.5 text-xs text-[var(--text-secondary)]">
              No failures recorded in this review.
            </p>
          ) : showCertifiedLegacyNote ? (
            <p className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-3.5 py-2.5 text-xs text-[var(--text-secondary)]">
              {failureClassificationSummary.totalFailures} non-passing{" "}
              {failureClassificationSummary.totalFailures === 1
                ? "case was"
                : "cases were"}{" "}
              recorded in this certified snapshot. Historical failure categories
              are not frozen in certification snapshots; live post-certification
              edits are excluded to preserve report integrity.
            </p>
          ) : (
            <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
              {failureClassificationSummary.categories.map(
                ({ category, count }) => (
                  <div
                    key={category}
                    className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-3 py-2"
                  >
                    <dt className="truncate text-[11px] font-medium text-[var(--text-secondary)]">
                      {category}
                    </dt>
                    <dd className="mt-0.5 text-lg font-semibold tabular-nums text-[var(--text-primary)]">
                      {count}
                    </dd>
                  </div>
                ),
              )}
              <div
                className={cn(
                  "rounded-lg border px-3 py-2",
                  failureClassificationSummary.unclassifiedCount > 0
                    ? "border-[var(--status-flaky-border)] bg-[var(--status-flaky-bg)]"
                    : "border-[var(--border-subtle)] bg-[var(--surface-primary)]",
                )}
              >
                <dt className="truncate text-[11px] font-medium text-[var(--text-secondary)]">
                  {UNCLASSIFIED_CATEGORY}
                </dt>
                <dd className="mt-0.5 text-lg font-semibold tabular-nums text-[var(--text-primary)]">
                  {failureClassificationSummary.unclassifiedCount}
                </dd>
              </div>
            </dl>
          )}
        </section>

        {/* D3. Failure Evidence Coverage (Open Reviews Only — Certified Snapshots Untouched) */}
        {!certified && failureClassificationSummary.totalFailures > 0 ? (() => {
          const openEvidenceCases = review.snapshot.map((row) => ({
            caseId: row.caseId,
            status: row.status,
            failureEvidence: row.runId ? failureEvidenceByKey[`${row.runId}:${row.caseId}`] : undefined,
          }));
          const openCoverage = summarizeRunEvidenceCoverage(openEvidenceCases);
          return (
            <section aria-label="Failure evidence coverage" className="space-y-2.5">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                  Failure Evidence Coverage
                </h2>
                <p className="text-xs text-[var(--text-secondary)]">
                  {openCoverage.state === "historical_unrecorded"
                    ? "Historical runs — structured DEF-01 evidence was not captured."
                    : `${openCoverage.completeEvidenceCount} of ${openCoverage.totalFailures} failures with complete evidence (${openCoverage.coveragePercent}% coverage)`}
                </p>
              </div>
              {openCoverage.state === "recorded" ? (
                <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-3 py-2">
                    <dt className="text-[11px] font-medium text-[var(--text-secondary)]">Eligible Failures</dt>
                    <dd className="mt-0.5 text-lg font-semibold tabular-nums text-[var(--text-primary)]">{openCoverage.totalFailures}</dd>
                  </div>
                  <div className="rounded-lg border border-[var(--status-pass-border)] bg-[var(--status-pass-bg)] px-3 py-2">
                    <dt className="text-[11px] font-medium text-[var(--status-pass-fg)]">Complete Evidence</dt>
                    <dd className="mt-0.5 text-lg font-semibold tabular-nums text-[var(--text-primary)]">{openCoverage.completeEvidenceCount}</dd>
                  </div>
                  <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-3 py-2">
                    <dt className="text-[11px] font-medium text-[var(--text-secondary)]">Incomplete Evidence</dt>
                    <dd className="mt-0.5 text-lg font-semibold tabular-nums text-[var(--text-primary)]">{openCoverage.incompleteEvidenceCount}</dd>
                  </div>
                  <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-3 py-2">
                    <dt className="text-[11px] font-medium text-[var(--text-secondary)]">Evidence Coverage</dt>
                    <dd className="mt-0.5 text-lg font-semibold tabular-nums text-[var(--text-primary)]">{openCoverage.coveragePercent}%</dd>
                  </div>
                </dl>
              ) : null}
            </section>
          );
        })() : null}

        {/* E. Reviewed Test Cases */}
        <Card>
          <CardHeader className="flex-row flex-wrap items-center justify-between gap-2">
            <CardTitle className="flex items-center gap-2 text-base font-semibold">
              <ClipboardCheck
                className="h-4 w-4 text-[var(--primary)]"
                aria-hidden="true"
              />
              Reviewed Test Cases
            </CardTitle>
            <Badge variant="muted" className="tabular-nums">
              {review.snapshot.length}{" "}
              {review.snapshot.length === 1 ? "case" : "cases"}
            </Badge>
          </CardHeader>
          <CardContent>
            <TableContainer>
              <Table aria-label="Reviewed test results">
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead>Test Case ID</TableHead>
                    <TableHead>Test Case</TableHead>
                    <TableHead>Version</TableHead>
                    <TableHead>Outcome</TableHead>
                    <TableHead>Evidence &amp; Exceptions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {review.snapshot.map((row) => {
                    const badgeStatus = snapshotStatusToBadge(row.status);
                    const exceptionNote = review.exceptions[row.caseId];
                    const conversationEvidence =
                      !certified && row.runId
                        ? conversationEvidenceByKey[`${row.runId}:${row.caseId}`]
                        : undefined;
                    const validationCategories =
                      conversationEvidence?.turns &&
                      conversationEvidence.turns.length > 0
                        ? summarizeAttemptValidationCategories(
                            conversationEvidence.turns,
                            conversationEvidence.conversationTrace,
                          )
                        : null;
                    return (
                      <TableRow key={row.caseId}>
                        <TableCell className="whitespace-nowrap font-semibold text-[var(--text-primary)]">
                          {row.key}
                        </TableCell>
                        <TableCell className="max-w-md break-words text-[var(--text-primary)]">
                          {formatCredentialsForDisplay(row.title)}
                        </TableCell>
                        <TableCell className="whitespace-nowrap">
                          <Badge variant="muted" className="text-[11px]">
                            v{row.version}
                          </Badge>
                        </TableCell>
                        <TableCell className="whitespace-nowrap">
                          {badgeStatus ? (
                            <StatusBadge status={badgeStatus} />
                          ) : (
                            <Badge variant="muted">{label(row.status)}</Badge>
                          )}
                        </TableCell>
                        <TableCell className="max-w-sm space-y-1.5">
                          {row.runId ? (
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-7 px-2"
                              asChild
                              title="Open run evidence for this test case"
                            >
                              <Link
                                href={`/projects/${review.project_id}/runs/${row.runId}#${encodeURIComponent(row.key)}`}
                              >
                                <ExternalLink
                                  className="h-3.5 w-3.5"
                                  aria-hidden="true"
                                />
                                Evidence
                              </Link>
                            </Button>
                          ) : (
                            <span className="text-xs text-[var(--text-muted)]">
                              No run evidence
                            </span>
                          )}
                          {validationCategories ? (
                            <div
                              className="flex flex-wrap items-center gap-1"
                              aria-label={`${row.key} validation categories`}
                            >
                              {validationCategories.map((cat) => (
                                <Badge
                                  key={cat.key}
                                  variant="muted"
                                  className={cn(
                                    "px-1.5 py-0 text-[10px]",
                                    validationStatusBadgeClass(cat.status),
                                  )}
                                  title={`${cat.label}: ${cat.status}`}
                                >
                                  {cat.label}
                                </Badge>
                              ))}
                            </div>
                          ) : null}
                          {exceptionNote ? (
                            <p className="whitespace-pre-wrap break-words rounded-md border border-[var(--border-subtle)]/70 bg-[var(--surface-secondary)]/30 px-2.5 py-1.5 text-xs text-[var(--text-secondary)]">
                              {exceptionNote}
                            </p>
                          ) : null}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </TableContainer>
          </CardContent>
        </Card>

        {notice ? (
          <Alert variant="emerald" role="status">
            <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
            <AlertDescription>{notice}</AlertDescription>
          </Alert>
        ) : null}

        {/* F. Review Actions (Preserved Workflow & Rules) */}
        {(canClaim || canReview || canCertify) && (
          <Card id="review-actions" className="scroll-mt-4 border-[var(--primary)]/35">
            <CardHeader>
              <CardTitle className="text-base font-semibold">
                Review Actions
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {error ? (
                <Alert variant="destructive" role="alert">
                  <AlertCircle className="h-4 w-4" aria-hidden="true" />
                  <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
                    <span>{error}</span>
                    {staleConflict ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          setError("");
                          setStaleConflict(false);
                          router.refresh();
                        }}
                        title="Reload the latest review state"
                      >
                        <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                        Reload
                      </Button>
                    ) : null}
                  </AlertDescription>
                </Alert>
              ) : null}

              {canClaim ? (
                <Button disabled={busy} onClick={() => void decide("claim")}>
                  Claim Review
                </Button>
              ) : null}

              {canReview && hasBlockingCases ? (
                <Alert variant="destructive">
                  <AlertDescription>
                    Return the project to QA to resolve failed, blocked, or
                    errored cases before sending it to QA Manager.
                  </AlertDescription>
                </Alert>
              ) : null}

              {canReview && !hasBlockingCases && notRun > 0 ? (
                <Alert>
                  <AlertDescription>
                    {notRun} {notRun === 1 ? "case has" : "cases have"} yet to
                    run. Add a note to send the project to QA Manager for
                    review.
                  </AlertDescription>
                </Alert>
              ) : null}

              {canCertify && hasBlockingCases ? (
                <Alert variant="destructive">
                  <AlertDescription>
                    Return the project to QA to resolve failed, blocked, or
                    errored cases before certification.
                  </AlertDescription>
                </Alert>
              ) : null}

              {canCertify && !hasBlockingCases && exceptional.length > 0 ? (
                <Alert>
                  <AlertDescription>
                    Give a reason for each exception before releasing
                    certification. The report will show each case’s recorded
                    outcome and your reason.
                  </AlertDescription>
                </Alert>
              ) : null}

              {(canReview || canCertify) && (
                <label className="block space-y-1.5 text-sm font-medium text-[var(--text-primary)]">
                  <span>
                    {canCertify
                      ? "Decision notes (required when returning to QA Senior)"
                      : canReview && !hasBlockingCases && exceptional.length > 0
                        ? `Decision notes (explain the ${handoffNoteTopics} for QA Manager, or give a reason for returning to QA)`
                        : "Decision notes (required when returning to QA)"}
                  </span>
                  <Textarea
                    rows={3}
                    value={note}
                    maxLength={2000}
                    onChange={(event) => setNote(event.target.value)}
                  />
                </label>
              )}

              {canCertify &&
                !hasBlockingCases &&
                exceptional.map((row) => (
                  <label
                    className="block space-y-1.5 text-sm font-medium text-[var(--text-primary)]"
                    key={row.caseId}
                  >
                    <span>
                      Exception reason for {row.key} ({label(row.status)})
                    </span>
                    <Textarea
                      rows={2}
                      value={waivers[row.caseId] ?? ""}
                      maxLength={1000}
                      onChange={(event) =>
                        setWaivers((current) => ({
                          ...current,
                          [row.caseId]: event.target.value,
                        }))
                      }
                    />
                  </label>
                ))}

              <div className="flex flex-wrap gap-2">
                {canReview && (
                  <>
                    <Button
                      disabled={
                        busy ||
                        Boolean(notice) ||
                        hasBlockingCases ||
                        (exceptional.length > 0 && !note.trim())
                      }
                      onClick={() => openSignDialog("approve")}
                    >
                      <PenTool className="h-3.5 w-3.5" aria-hidden="true" />
                      Send to QA Manager
                    </Button>
                    <Button
                      disabled={busy || !note.trim()}
                      variant="outline"
                      onClick={() => void decide("senior_return")}
                    >
                      Return to QA
                    </Button>
                  </>
                )}
                {canCertify && (
                  <>
                    <Button
                      disabled={
                        busy ||
                        Boolean(notice) ||
                        hasBlockingCases ||
                        exceptional.some((row) => !waivers[row.caseId]?.trim())
                      }
                      onClick={() => openSignDialog("release")}
                    >
                      <PenTool className="h-3.5 w-3.5" aria-hidden="true" />
                      {exceptional.length
                        ? "Release Certification with Exceptions"
                        : "Release Certification"}
                    </Button>
                    <Button
                      disabled={busy || !note.trim()}
                      variant="outline"
                      onClick={() => void decide("manager_return")}
                    >
                      Return to QA Senior
                    </Button>
                  </>
                )}
              </div>
            </CardContent>
          </Card>
        )}

        {/* On-Screen Certificate Preview / Signatures + Review Activity Timeline */}
        {events.length > 0 ? (
          <Card>
            <CardHeader className="flex-row flex-wrap items-center justify-between gap-2">
              <CardTitle className="flex items-center gap-2 text-base font-semibold">
                <History className="h-4 w-4 text-[var(--primary)]" aria-hidden="true" />
                Review Activity &amp; Revision History
              </CardTitle>
              <Badge variant="muted" className="tabular-nums">
                {events.length} {events.length === 1 ? "event" : "events"}
              </Badge>
            </CardHeader>
            <CardContent>
              <ol className="relative space-y-3 border-l border-[var(--border-subtle)] pl-5 text-xs">
                {events.map((event) => (
                  <li key={event.id} className="relative space-y-1">
                    <span
                      aria-hidden="true"
                      className={cn(
                        "absolute -left-[25px] top-1 h-2.5 w-2.5 rounded-full ring-4 ring-[var(--surface-primary)]",
                        event.action === "qa.review_release" || event.action === "qa.review_approve"
                          ? "bg-[var(--status-pass-fg)]"
                          : event.action.endsWith("_return")
                            ? "bg-[var(--status-flaky-fg)]"
                            : "bg-[var(--primary)]",
                      )}
                    />
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <p className="text-[var(--text-primary)]">
                        <span className="font-semibold">
                          {reviewEventLabels[event.action] ?? "Updated by"}:
                        </span>{" "}
                        {event.actor}
                      </p>
                      <time
                        dateTime={event.created_at}
                        className="tabular-nums text-[var(--text-muted)]"
                      >
                        {historyTimestamp(event.created_at)} UTC
                      </time>
                    </div>
                    {event.reason ? (
                      <p className="whitespace-pre-wrap break-words rounded-md bg-[var(--surface-secondary)]/35 px-2.5 py-1.5 text-[var(--text-secondary)]">
                        {event.reason}
                      </p>
                    ) : null}
                  </li>
                ))}
              </ol>
            </CardContent>
          </Card>
        ) : null}

        {/* Signature Confirmation Dialog for QA Senior Approval & QA Manager Certification */}
        <Dialog
          open={signDialogAction !== null}
          onOpenChange={(open) => {
            if (!open) closeSignDialog();
          }}
        >
          <DialogContent className="sm:max-w-lg">
            <DialogHeader>
              <DialogTitle>
                {signDialogAction === "release"
                  ? exceptional.length
                    ? projectReview
                      ? "Sign & Certify Project with Exceptions"
                      : "Sign & Certify Run with Exceptions"
                    : projectReview
                      ? "Sign & Certify Project"
                      : "Sign & Certify Run"
                  : "Sign & Approve for QA Manager"}
              </DialogTitle>
              <DialogDescription>
                {signDialogAction === "release"
                  ? projectReview
                    ? "Provide your handwritten signature to release the formal QA certification for this project."
                    : `Provide your handwritten signature to release the formal QA certification for run ${review.root_run_id?.slice(0, 8)}.`
                  : projectReview
                    ? "Provide your handwritten signature to approve this project and forward it to the QA Manager."
                    : `Provide your handwritten signature to approve run ${review.root_run_id?.slice(0, 8)} and forward it to the QA Manager.`}
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-4">
              {signDialogAction ? (
                <SignaturePad
                  key={`${review.id}-${review.revision}-${signDialogAction}`}
                  label={
                    signDialogAction === "release"
                      ? "QA Manager Signature"
                      : "QA Senior Signature"
                  }
                  signerName={viewerName}
                  roleLabel={
                    signDialogAction === "release" ? "QA Manager" : "QA Senior"
                  }
                  disabled={busy}
                  error={signatureError}
                  onChange={(value) => {
                    setSignatureDataUrl(value);
                    if (value) setSignatureError(null);
                  }}
                />
              ) : null}

              {error ? (
                <Alert variant="destructive" role="alert">
                  <AlertCircle className="h-4 w-4" aria-hidden="true" />
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              ) : null}
            </div>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={closeSignDialog}
              >
                Cancel
              </Button>
              <Button
                type="button"
                disabled={busy || !signatureDataUrl}
                aria-busy={busy}
                onClick={() => {
                  if (signDialogAction) {
                    void decide(signDialogAction, signatureDataUrl);
                  }
                }}
              >
                {busy ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    {signDialogAction === "release" ? "Certifying…" : "Approving…"}
                  </>
                ) : signDialogAction === "release" ? (
                  "Sign & Certify"
                ) : (
                  "Sign & Approve"
                )}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>

      {/* Unified Certificate Preview & Formal Printable A4 Document */}
      <QaCertificateDocument
        projectName={projectName}
        review={review}
        statusLabel={statusLabel}
        submittedByName={submittedByName}
        reviewerName={reviewerName}
        readiness={certificateReadiness}
        outcomeCounts={outcomeCounts}
        failureClassificationSummary={failureClassificationSummary}
        showCertifiedLegacyNote={showCertifiedLegacyNote}
        openCoverage={openEvidenceCoverage}
        failureEvidenceByKey={failureEvidenceByKey}
        printContainerRef={printContainerRef}
      />
    </div>
  );
}
