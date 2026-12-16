"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  Award,
  CheckCircle2,
  ClipboardCheck,
  ExternalLink,
  FileCheck2,
  Send,
} from "lucide-react";
import { historyTimestamp } from "@/shared/components/layout/history-list";
import { Alert, AlertDescription } from "@/shared/components/ui/alert";
import { Badge, StatusBadge } from "@/shared/components/ui/badge";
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
import type { QaWorkflowStatus } from "@/shared/constants/constants";
import { qaRequest, type QaRun } from "@/modules/reviews/services/qa-workflow";
import {
  evaluateRunCertificationEligibility,
  isRunReviewCertified,
  isRunReviewOpen,
} from "@/modules/reviews/services/run-certification";

function mapRunCertBadge(status: string | undefined): QaWorkflowStatus | null {
  if (status === "certified" || status === "certified_with_exceptions") {
    return "CERTIFIED";
  }
  if (status === "approved" || status === "in_review") {
    return "IN_REVIEW";
  }
  if (status === "submitted") {
    return "AWAITING_REVIEW";
  }
  if (status === "returned") {
    return "RETURNED";
  }
  return null;
}

export function QaRunCertificationCard({
  projectId,
  run,
  canRun,
  viewerId,
  defaultSeniorId,
}: {
  projectId: string;
  run: QaRun;
  canRun: boolean;
  viewerId?: string;
  defaultSeniorId: string | null;
}) {
  const router = useRouter();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const latest = run.certification?.latest ?? null;
  const history = run.certification?.history ?? [];
  const suiteForCheck =
    run.suite.length > 0
      ? run.suite
      : (run.result?.cases ?? []).map((item) => ({ status: item.status }));

  const eligibility = evaluateRunCertificationEligibility({
    runStatus: run.status,
    hasActiveRerun: Boolean(run.hasActiveRerun),
    canRun,
    viewerId: viewerId ?? "",
    rootRunOwnerId: run.rootRunUserId ?? run.userId,
    projectSeniorId: defaultSeniorId,
    suite: suiteForCheck,
    certification: run.certification,
  });

  const certified = isRunReviewCertified(latest?.status);
  const inReview = isRunReviewOpen(latest?.status);
  const badgeStatus = mapRunCertBadge(latest?.status);

  async function handleSubmitRun(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !eligibility.canSubmit) return;
    if (eligibility.requiresNote && !note.trim()) {
      setError("Explain any flaky or skipped cases before submitting this run.");
      return;
    }

    setBusy(true);
    setError("");
    try {
      const { id } = await qaRequest<{ id: string }>("/api/qa/reviews", {
        action: "submit_run",
        id: run.rootRunId,
        note: note.trim(),
      });
      setDialogOpen(false);
      setNote("");
      router.push(`/projects/${projectId}/reviews/${id}`);
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Unable to submit this run for certification.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Card id="run-certification" className="scroll-mt-24">
        <CardHeader className="flex-row flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <CardTitle className="flex items-center gap-2 text-base font-semibold">
              {certified ? (
                <Award
                  className="h-4 w-4 text-[var(--gold-primary)]"
                  aria-hidden="true"
                />
              ) : (
                <ClipboardCheck
                  className="h-4 w-4 text-[var(--primary)]"
                  aria-hidden="true"
                />
              )}
              QA Certification
            </CardTitle>
            <p className="text-xs text-[var(--text-secondary)]">
              Formal QA sign-off and certification decision recorded against this run
              {run.rootRunId !== run.runId
                ? ` (root run ${run.rootRunId.slice(0, 8)})`
                : ""}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {badgeStatus ? (
              <StatusBadge status={badgeStatus} />
            ) : (
              <Badge variant="muted">Not Certified</Badge>
            )}
            {latest ? (
              <Button variant="outline" size="sm" asChild>
                <Link href={`/projects/${projectId}/reviews/${latest.reviewId}`}>
                  {certified ? (
                    <>
                      <FileCheck2 className="h-3.5 w-3.5" aria-hidden="true" />
                      Open Certificate
                    </>
                  ) : (
                    <>
                      <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                      Open Run Review
                    </>
                  )}
                </Link>
              </Button>
            ) : null}
            {!certified && !inReview ? (
              <Button
                type="button"
                size="sm"
                disabled={!eligibility.canSubmit || busy}
                title={
                  eligibility.reason ??
                  "Submit this completed run for QA Senior review and QA Manager certification"
                }
                onClick={() => {
                  setError("");
                  setNote("");
                  setDialogOpen(true);
                }}
              >
                <Send className="h-3.5 w-3.5" aria-hidden="true" />
                Submit Run for Certification
              </Button>
            ) : null}
          </div>
        </CardHeader>

        <CardContent className="space-y-4 text-sm">
          {certified && latest ? (
            <div className="space-y-3 rounded-lg border border-emerald-500/30 bg-emerald-500/[0.05] p-4">
              <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                <span>{latest.decisionLabel}</span>
                {latest.exceptionCount > 0 ? (
                  <Badge variant="gold" className="text-[11px]">
                    {latest.exceptionCount}{" "}
                    {latest.exceptionCount === 1 ? "exception" : "exceptions"}
                  </Badge>
                ) : null}
              </div>

              <dl className="grid gap-3 sm:grid-cols-3">
                <div>
                  <dt className="text-xs text-[var(--text-muted)]">Decision</dt>
                  <dd className="mt-0.5 font-medium text-[var(--text-primary)]">
                    {latest.decisionLabel}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-[var(--text-muted)]">
                    Certified By
                  </dt>
                  <dd className="mt-0.5 font-medium text-[var(--text-primary)]">
                    {latest.certifiedByName ?? "QA Manager"}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-[var(--text-muted)]">
                    Certification Date (UTC)
                  </dt>
                  <dd className="mt-0.5 font-medium tabular-nums text-[var(--text-primary)]">
                    {latest.certifiedAt
                      ? historyTimestamp(latest.certifiedAt)
                      : "—"}
                  </dd>
                </div>
              </dl>

              {latest.decisionNote ? (
                <div className="rounded-md border border-[var(--border-subtle)]/70 bg-[var(--surface-primary)]/70 p-3">
                  <p className="text-xs font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
                    Manager Decision Notes
                  </p>
                  <p className="mt-1 whitespace-pre-wrap break-words text-xs text-[var(--text-primary)]">
                    {latest.decisionNote}
                  </p>
                </div>
              ) : null}
            </div>
          ) : inReview && latest ? (
            <div className="space-y-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/30 p-3.5 text-xs text-[var(--text-secondary)]">
              <p className="font-medium text-[var(--text-primary)]">
                Status: {latest.decisionLabel}
              </p>
              <p className="tabular-nums">
                Submitted {historyTimestamp(latest.submittedAt)} UTC
                {latest.reviewedAt
                  ? ` · Senior decision ${historyTimestamp(latest.reviewedAt)} UTC`
                  : ""}
              </p>
              {latest.submissionNote ? (
                <p className="whitespace-pre-wrap break-words text-[var(--text-primary)]">
                  Notes: {latest.submissionNote}
                </p>
              ) : null}
            </div>
          ) : (
            <div className="space-y-2">
              {latest?.status === "returned" ? (
                <Alert>
                  <AlertCircle className="h-4 w-4" aria-hidden="true" />
                  <AlertDescription>
                    <strong>Previous submission returned:</strong>{" "}
                    {latest.reviewNote ||
                      latest.decisionNote ||
                      "Review feedback was recorded. Resolve any issues and resubmit when ready."}
                  </AlertDescription>
                </Alert>
              ) : null}
              {defaultSeniorId === null ? (
                <p className="text-xs text-[var(--text-secondary)]">
                  A project owner or admin must assign a QA Senior in{" "}
                  <Link href={`/projects/${projectId}#project-review`} className="font-medium text-[var(--link-accent)] hover:underline">
                    Project Progress
                  </Link>{" "}
                  before you can submit this run.
                </p>
              ) : eligibility.reason ? (
                <p className="text-xs text-[var(--text-secondary)]">
                  {eligibility.reason}
                </p>
              ) : (
                <p className="text-xs text-[var(--text-secondary)]">
                  All {suiteForCheck.length}{" "}
                  {suiteForCheck.length === 1 ? "case is" : "cases are"} eligible
                  for run-level QA Senior review and QA Manager certification
                  {eligibility.exceptionalCount > 0
                    ? ` (${eligibility.exceptionalCount} flaky/skipped ${eligibility.exceptionalCount === 1 ? "case requires" : "cases require"} an explanation note).`
                    : "."}
                </p>
              )}
            </div>
          )}

          {history.length > 1 ? (
            <div className="border-t border-[var(--border-subtle)]/70 pt-3">
              <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                Run Certification History ({history.length})
              </p>
              <ul className="space-y-1.5 text-xs">
                {history.map((entry) => (
                  <li
                    key={entry.reviewId}
                    className="flex flex-wrap items-center justify-between gap-2 text-[var(--text-secondary)]"
                  >
                    <span className="tabular-nums">
                      {historyTimestamp(entry.submittedAt)} UTC ·{" "}
                      <strong className="font-medium text-[var(--text-primary)]">
                        {entry.decisionLabel}
                      </strong>
                      {entry.certifiedByName && entry.certifiedAt
                        ? ` by ${entry.certifiedByName} (${historyTimestamp(entry.certifiedAt)} UTC)`
                        : ""}
                    </span>
                    <Link
                      href={`/projects/${projectId}/reviews/${entry.reviewId}`}
                      className="font-medium text-[var(--link-accent)] hover:underline"
                    >
                      View
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </CardContent>
      </Card>

      <Dialog
        open={dialogOpen && eligibility.canSubmit}
        onOpenChange={(open) => {
          if (!busy && (!open || eligibility.canSubmit)) setDialogOpen(open);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Submit Run for QA Certification?</DialogTitle>
            <DialogDescription>
              This locks a snapshot of all {suiteForCheck.length} test cases from
              run{" "}
              <span className="font-mono font-medium">
                {run.rootRunId.slice(0, 8)}
              </span>{" "}
              and sends it to the project’s assigned QA Senior for review before QA Manager certification.
            </DialogDescription>
          </DialogHeader>

          <form className="space-y-4" onSubmit={handleSubmitRun}>
            {eligibility.requiresNote ? (
              <Alert>
                <AlertCircle className="h-4 w-4" aria-hidden="true" />
                <AlertDescription>
                  This run includes {eligibility.exceptionalCount} flaky or
                  skipped{" "}
                  {eligibility.exceptionalCount === 1 ? "case" : "cases"}. Add
                  an explanation note for QA Senior and QA Manager review.
                </AlertDescription>
              </Alert>
            ) : null}

            <label className="block space-y-1.5 text-sm font-medium text-[var(--text-primary)]">
              <span>
                Submission notes{" "}
                {eligibility.requiresNote ? "(required)" : "(optional)"}
              </span>
              <textarea
                className="block w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)] p-2.5 text-sm text-[var(--text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
                rows={3}
                maxLength={2000}
                required={eligibility.requiresNote}
                value={note}
                onChange={(event) => setNote(event.target.value)}
                placeholder={
                  eligibility.requiresNote
                    ? "Explain the flaky or skipped cases in this run..."
                    : "Optional summary or release context for reviewers..."
                }
              />
            </label>

            {error ? (
              <Alert variant="destructive" role="alert">
                <AlertCircle className="h-4 w-4" aria-hidden="true" />
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            ) : null}

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => setDialogOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={
                  busy || !eligibility.canSubmit || (eligibility.requiresNote && !note.trim())
                }
              >
                {busy ? "Submitting..." : "Submit Run"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
