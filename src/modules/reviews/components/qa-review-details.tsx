"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  Award,
  CheckCircle2,
  ClipboardCheck,
  ExternalLink,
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
  formatMissingEvidenceField,
  summarizeRunEvidenceCoverage,
  type FailureEvidence,
} from "@/modules/automation/services/failure-evidence";
import {
  selectCurrentCycleSignatures,
  validateSignatureDataUrl,
  type QaReviewSignatureRecord,
} from "@/modules/reviews/services/qa-signature";
import {
  outcomeLabels,
  outcomeStatuses,
  qaRequest,
  reviewStatusLabels,
  STALE_REVIEW_CONFLICT_MESSAGE,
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
      return "border-[var(--status-flaky-border)] bg-[var(--status-flaky-bg)]";
    case "BLOCKED":
      return "border-[var(--status-blocked-border)] bg-[var(--status-blocked-bg)]";
    case "SKIPPED":
    case "NOT_RUN":
      return "border-[var(--status-skipped-border)] bg-[var(--status-skipped-bg)]";
  }
}

export function QaReviewDetails({
  projectName,
  submittedByName,
  reviewerName,
  viewerName,
  signatures = [],
  failureClassifications = {},
  failureEvidenceByKey = {},
  review,
  canClaim,
  canReview,
  canCertify,
}: {
  projectName: string;
  submittedByName?: string | null;
  reviewerName?: string | null;
  viewerName?: string | null;
  signatures?: QaReviewSignatureRecord[];
  failureClassifications?: Record<string, string>;
  failureEvidenceByKey?: Record<string, FailureEvidence>;
  review: QaReview;
  canClaim: boolean;
  canReview: boolean;
  canCertify: boolean;
}) {
  const router = useRouter();
  const printLogoRef = useRef<HTMLImageElement | null>(null);
  const submitLockRef = useRef(false);
  const [note, setNote] = useState("");
  const [waivers, setWaivers] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [staleConflict, setStaleConflict] = useState(false);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [signDialogAction, setSignDialogAction] = useState<
    "approve" | "release" | null
  >(null);
  const [signatureDataUrl, setSignatureDataUrl] = useState<string | null>(null);
  const [signatureError, setSignatureError] = useState<string | null>(null);

  const currentSignatures = selectCurrentCycleSignatures(
    signatures,
    review.status,
  );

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

  function handlePrint() {
    const logo = printLogoRef.current;
    if (logo && !logo.complete) {
      const triggerPrint = () => {
        logo.removeEventListener("load", triggerPrint);
        logo.removeEventListener("error", triggerPrint);
        window.print();
      };
      logo.addEventListener("load", triggerPrint);
      logo.addEventListener("error", triggerPrint);
      return;
    }
    window.print();
  }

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
                onClick={handlePrint}
                title="Print or save formal QA certification as PDF"
              >
                <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                Print / Save PDF
              </Button>
            </div>
          </CardHeader>
        </Card>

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

        {/* B. Submission Information & C. Review Decisions */}
        <div className="grid gap-4 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base font-semibold">
                <Send
                  className="h-4 w-4 text-[var(--primary)]"
                  aria-hidden="true"
                />
                Submission Information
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
                {showCertifiedLegacyNote ? (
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
                Review Decisions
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

        {/* On-Screen Electronic Signatures Summary (Approved or Certified reviews) */}
        {(review.status === "approved" || certified) && (
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base font-semibold">
                <PenTool
                  className="h-4 w-4 text-[var(--primary)]"
                  aria-hidden="true"
                />
                Electronic Approval Signatures
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/25 p-4">
                  <p className="text-xs font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
                    Reviewed and Approved by
                  </p>
                  {currentSignatures.senior ? (
                    <div className="rounded-lg border border-[var(--border-subtle)] bg-white p-2">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={currentSignatures.senior.signature_data}
                        alt={`QA Senior signature by ${currentSignatures.senior.signer_name}`}
                        className="h-20 w-full object-contain"
                      />
                    </div>
                  ) : (
                    <p className="rounded-lg border border-dashed border-[var(--border-subtle)] px-3 py-4 text-center text-xs text-[var(--text-muted)]">
                      Legacy approval — electronic signature not recorded
                    </p>
                  )}
                  <div className="text-xs text-[var(--text-secondary)]">
                    <p className="font-semibold text-[var(--text-primary)]">
                      {currentSignatures.senior?.signer_name ??
                        reviewerName ??
                        "Unavailable"}
                    </p>
                    <p>
                      QA Senior
                      {currentSignatures.senior?.signed_at
                        ? ` · ${historyTimestamp(currentSignatures.senior.signed_at)} UTC`
                        : review.reviewed_at
                          ? ` · ${historyTimestamp(review.reviewed_at)} UTC`
                          : ""}
                    </p>
                  </div>
                </div>

                {showCertifiedLegacyNote ? (
                  <div className="space-y-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/25 p-4">
                    <p className="text-xs font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
                      Certified by
                    </p>
                    {currentSignatures.manager ? (
                      <div className="rounded-lg border border-[var(--border-subtle)] bg-white p-2">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={currentSignatures.manager.signature_data}
                          alt={`QA Manager signature by ${currentSignatures.manager.signer_name}`}
                          className="h-20 w-full object-contain"
                        />
                      </div>
                    ) : (
                      <p className="rounded-lg border border-dashed border-[var(--border-subtle)] px-3 py-4 text-center text-xs text-[var(--text-muted)]">
                        Legacy certification — electronic signature not recorded
                      </p>
                    )}
                    <div className="text-xs text-[var(--text-secondary)]">
                      <p className="font-semibold text-[var(--text-primary)]">
                        {currentSignatures.manager?.signer_name ??
                          review.manager_name ??
                          "Unavailable"}
                      </p>
                      <p>
                        QA Manager
                        {currentSignatures.manager?.signed_at
                          ? ` · ${historyTimestamp(currentSignatures.manager.signed_at)} UTC`
                          : review.certified_at
                            ? ` · ${historyTimestamp(review.certified_at)} UTC`
                            : ""}
                      </p>
                    </div>
                  </div>
                ) : null}
              </div>
            </CardContent>
          </Card>
        )}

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

      {/* =====================================================================
          FORMAL PRINTABLE QA CERTIFICATION (Print Preview & Exported PDF Only)
         ===================================================================== */}
      <article className="hidden print:block qa-cert-document">
        {/* A & B. Official Concentrix Header */}
        <header className="qa-cert-header print-avoid-break">
          <div className="qa-cert-brand-row">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              ref={printLogoRef}
              src="/brand/concentrix-logo.png"
              alt="Concentrix"
              width={533}
              height={97}
              loading="eager"
              decoding="sync"
              className="qa-cert-logo"
            />
          </div>
          <div className="qa-cert-divider" />
          <div className="qa-cert-title-block">
            <h1 className="qa-cert-title">QUALITY ASSURANCE CERTIFICATION</h1>
            <p className="qa-cert-project">{projectName}</p>
          </div>
        </header>

        {/* C. Certification Information */}
        <section className="qa-cert-section print-avoid-break">
          <h2 className="qa-cert-section-heading">Certification Information</h2>
          <dl className="qa-cert-info-grid">
            <div className="qa-cert-info-item">
              <dt>Project Name</dt>
              <dd>{projectName}</dd>
            </div>
            <div className="qa-cert-info-item">
              <dt>Certification Scope</dt>
              <dd>
                {projectReview
                  ? "Project Certification"
                  : `Run Certification (Run ${review.root_run_id?.slice(0, 8)})`}
              </dd>
            </div>
            <div className="qa-cert-info-item">
              <dt>Certification Status</dt>
              <dd>{statusLabel}</dd>
            </div>
            <div className="qa-cert-info-item">
              <dt>Submission Date (UTC)</dt>
              <dd>{historyTimestamp(review.submitted_at)}</dd>
            </div>
            <div className="qa-cert-info-item">
              <dt>Total Test Cases Reviewed</dt>
              <dd>{review.snapshot.length}</dd>
            </div>
            {submittedByName ? (
              <div className="qa-cert-info-item">
                <dt>Submitted By</dt>
                <dd>{submittedByName}</dd>
              </div>
            ) : null}
            {reviewerName ? (
              <div className="qa-cert-info-item">
                <dt>Assigned QA Senior / Reviewer</dt>
                <dd>{reviewerName}</dd>
              </div>
            ) : null}
            {review.reviewed_at ? (
              <div className="qa-cert-info-item">
                <dt>Senior Decision Date (UTC)</dt>
                <dd>{historyTimestamp(review.reviewed_at)}</dd>
              </div>
            ) : null}
            {certified && review.certified_at ? (
              <div className="qa-cert-info-item">
                <dt>Certification / Release Date (UTC)</dt>
                <dd>{historyTimestamp(review.certified_at)}</dd>
              </div>
            ) : null}
            {certified && review.manager_name ? (
              <div className="qa-cert-info-item">
                <dt>Certified / Released By</dt>
                <dd>{review.manager_name}</dd>
              </div>
            ) : null}
          </dl>

          {review.submission_note ? (
            <div className="qa-cert-note">
              <h3>Submission Notes</h3>
              <p>{review.submission_note}</p>
            </div>
          ) : null}
          {review.review_note ? (
            <div className="qa-cert-note">
              <h3>Senior Review Notes</h3>
              <p>{review.review_note}</p>
            </div>
          ) : null}
          {review.decision_note ? (
            <div className="qa-cert-note">
              <h3>Manager Decision Notes</h3>
              <p>{review.decision_note}</p>
            </div>
          ) : null}
        </section>

        {/* D. Test Results Summary */}
        <section className="qa-cert-section print-avoid-break">
          <h2 className="qa-cert-section-heading">Test Results Summary</h2>
          <table className="qa-cert-summary-table">
            <thead>
              <tr>
                {outcomeCounts.map(({ status, label: statusText }) => (
                  <th key={status}>{statusText}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr>
                {outcomeCounts.map(({ status, count }) => (
                  <td key={status}>{count}</td>
                ))}
              </tr>
            </tbody>
          </table>
        </section>

        {/* D2. Printable Failure Classification Breakdown */}
        {failureClassificationSummary.totalFailures > 0 ? (
          <section className="qa-cert-section print-avoid-break">
            <h2 className="qa-cert-section-heading">
              Failure Classification Breakdown
            </h2>
            {showCertifiedLegacyNote ? (
              <p className="text-xs text-slate-600">
                {failureClassificationSummary.totalFailures} non-passing{" "}
                {failureClassificationSummary.totalFailures === 1
                  ? "case was"
                  : "cases were"}{" "}
                recorded in this snapshot. Historical failure categories are not
                frozen in certification snapshots; live edits after certification
                are omitted to preserve report integrity.
              </p>
            ) : (
              <table className="qa-cert-summary-table">
                <thead>
                  <tr>
                    {failureClassificationSummary.categories.map(
                      ({ category }) => (
                        <th key={category}>{category}</th>
                      ),
                    )}
                    <th>{UNCLASSIFIED_CATEGORY}</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    {failureClassificationSummary.categories.map(
                      ({ category, count }) => (
                        <td key={category}>{count}</td>
                      ),
                    )}
                    <td>{failureClassificationSummary.unclassifiedCount}</td>
                  </tr>
                </tbody>
              </table>
            )}
          </section>
        ) : null}

        {/* D3. Printable Failure Evidence Summary (Open Reviews Only) */}
        {!certified && failureClassificationSummary.totalFailures > 0 ? (() => {
          const openEvidenceCases = review.snapshot.map((row) => ({
            caseId: row.caseId,
            status: row.status,
            failureEvidence: row.runId ? failureEvidenceByKey[`${row.runId}:${row.caseId}`] : undefined,
          }));
          const openCoverage = summarizeRunEvidenceCoverage(openEvidenceCases);
          if (openCoverage.state !== "recorded") return null;
          const failureRows = review.snapshot.filter(
            (row) => row.runId && failureEvidenceByKey[`${row.runId}:${row.caseId}`],
          );
          return (
            <section className="qa-cert-section print-avoid-break">
              <h2 className="qa-cert-section-heading">
                Failure Evidence Summary ({openCoverage.completeEvidenceCount}/{openCoverage.totalFailures} Complete · {openCoverage.coveragePercent}% Coverage)
              </h2>
              <table className="qa-cert-cases-table">
                <thead>
                  <tr>
                    <th style={{ width: "14%" }}>Test Case ID</th>
                    <th style={{ width: "14%" }}>Evidence</th>
                    <th style={{ width: "36%" }}>Failed Step</th>
                    <th style={{ width: "18%" }}>Env / Build</th>
                    <th style={{ width: "18%" }}>Missing</th>
                  </tr>
                </thead>
                <tbody>
                  {failureRows.map((row) => {
                    const ev = failureEvidenceByKey[`${row.runId}:${row.caseId}`]!;
                    return (
                      <tr key={row.caseId}>
                        <td>{row.key}</td>
                        <td>{ev.availability.complete ? "Complete" : "Incomplete"}</td>
                        <td>{ev.failedStep.description}</td>
                        <td>
                          {ev.environment ?? "Not set"} / {ev.applicationBuild ?? "Not set"}
                        </td>
                        <td>
                          {ev.availability.missingFields.length > 0
                            ? ev.availability.missingFields.map(formatMissingEvidenceField).join(", ")
                            : "None"}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </section>
          );
        })() : null}

        {/* E. Certified Test Cases */}
        <section className="qa-cert-section">
          <h2 className="qa-cert-section-heading">Certified Test Cases</h2>
          <table className="qa-cert-cases-table">
            <thead>
              <tr>
                <th style={{ width: "13%" }}>Test Case ID</th>
                <th style={{ width: "37%" }}>Test Case</th>
                <th style={{ width: "9%" }}>Version</th>
                <th style={{ width: "16%" }}>Outcome</th>
                <th style={{ width: "25%" }}>Evidence / Exceptions</th>
              </tr>
            </thead>
            <tbody>
              {review.snapshot.map((row) => {
                const exceptionNote = review.exceptions[row.caseId];
                return (
                  <tr key={row.caseId}>
                    <td className="qa-cert-case-id">{row.key}</td>
                    <td>{formatCredentialsForDisplay(row.title)}</td>
                    <td className="qa-cert-center">v{row.version}</td>
                    <td>
                      <span
                        className={cn(
                          "qa-cert-outcome",
                          row.status === "PASS" && "qa-cert-outcome-pass",
                          (row.status === "FAIL" || row.status === "ERROR") &&
                            "qa-cert-outcome-fail",
                          row.status === "FLAKY" && "qa-cert-outcome-warn",
                        )}
                      >
                        {label(row.status)}
                      </span>
                    </td>
                    <td className="qa-cert-evidence">
                      {row.runId ? (
                        <div className="qa-cert-run-ref">
                          Run: {row.runId.slice(0, 8)}
                        </div>
                      ) : (
                        <div className="qa-cert-muted">No run evidence</div>
                      )}
                      {exceptionNote ? (
                        <div className="qa-cert-exception">{exceptionNote}</div>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>

        {/* F. Formal Electronic Approval Signatures (Print / PDF) */}
        <section className="qa-cert-section print-avoid-break">
          <h2 className="qa-cert-section-heading">Approval &amp; Certification Signatures</h2>
          <div className="grid grid-cols-2 gap-6 pt-2">
            <div className="rounded-md border border-slate-300 bg-white p-4">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-600">
                Reviewed and Approved by
              </p>
              <div className="mt-3 flex h-24 items-center justify-center border-b border-slate-300 bg-white pb-2">
                {currentSignatures.senior ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={currentSignatures.senior.signature_data}
                    alt={`QA Senior signature by ${currentSignatures.senior.signer_name}`}
                    className="max-h-20 max-w-full object-contain"
                  />
                ) : (
                  <span className="text-[11px] italic text-slate-500">
                    Legacy unsigned approval record
                  </span>
                )}
              </div>
              <div className="mt-2 space-y-0.5 text-xs text-slate-800">
                <p className="font-semibold">
                  {currentSignatures.senior?.signer_name ??
                    reviewerName ??
                    "Unavailable"}
                </p>
                <p className="text-[11px] text-slate-600">QA Senior</p>
                <p className="text-[11px] tabular-nums text-slate-600">
                  Signed:{" "}
                  {currentSignatures.senior?.signed_at
                    ? `${historyTimestamp(currentSignatures.senior.signed_at)} UTC`
                    : review.reviewed_at
                      ? `${historyTimestamp(review.reviewed_at)} UTC`
                      : "Pending"}
                </p>
              </div>
            </div>

            <div className="rounded-md border border-slate-300 bg-white p-4">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-600">
                Certified by
              </p>
              <div className="mt-3 flex h-24 items-center justify-center border-b border-slate-300 bg-white pb-2">
                {currentSignatures.manager ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={currentSignatures.manager.signature_data}
                    alt={`QA Manager signature by ${currentSignatures.manager.signer_name}`}
                    className="max-h-20 max-w-full object-contain"
                  />
                ) : (
                  <span className="text-[11px] italic text-slate-500">
                    {certified
                      ? "Legacy unsigned certification record"
                      : "Pending QA Manager certification"}
                  </span>
                )}
              </div>
              <div className="mt-2 space-y-0.5 text-xs text-slate-800">
                <p className="font-semibold">
                  {currentSignatures.manager?.signer_name ??
                    (certified ? review.manager_name : null) ??
                    "Pending"}
                </p>
                <p className="text-[11px] text-slate-600">QA Manager</p>
                <p className="text-[11px] tabular-nums text-slate-600">
                  Signed:{" "}
                  {currentSignatures.manager?.signed_at
                    ? `${historyTimestamp(currentSignatures.manager.signed_at)} UTC`
                    : certified && review.certified_at
                      ? `${historyTimestamp(review.certified_at)} UTC`
                      : "Pending"}
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* G. Restrained Certification Footer */}
        <footer className="qa-cert-footer print-avoid-break">
          <span>{projectName}</span>
          <span>
            Review Ref: {review.id.slice(0, 8)} · {statusLabel}
          </span>
        </footer>
      </article>
    </div>
  );
}
