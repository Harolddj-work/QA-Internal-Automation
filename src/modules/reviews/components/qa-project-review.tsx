"use client";

import { useId, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check, CheckCircle2, ClipboardCheck, Send, UserCheck } from "lucide-react";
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
import { EmptyState } from "@/shared/components/ui/empty-state";
import type { QaWorkflowStatus } from "@/shared/constants/constants";
import { cn } from "@/shared/utils/utils";
import {
  qaRequest,
  reviewStatusLabels,
  type QaProjectReviewEvent,
  type QaReviewCase,
} from "@/modules/reviews/services/qa-workflow";

const stages = [
  { label: "QA", detail: "Test execution & prep" },
  { label: "QA Senior", detail: "Senior verification" },
  { label: "QA Manager", detail: "Manager approval" },
  { label: "Certified", detail: "Release certified" },
] as const;

const eventLabels: Record<string, string> = {
  "qa.review_submitted": "Submitted by",
  "qa.review_claim": "Review started by",
  "qa.review_approve": "Approved by",
  "qa.review_senior_return": "Returned by",
  "qa.review_manager_return": "Returned by",
  "qa.review_release": "Certified by",
  "qa.project_reviewer_changed": "Reviewer changed by",
};

function mapReviewStatusToBadge(status: string | undefined): QaWorkflowStatus | null {
  if (status === "certified" || status === "certified_with_exceptions") return "CERTIFIED";
  if (status === "approved") return "IN_REVIEW";
  if (status === "in_review") return "IN_REVIEW";
  if (status === "submitted") return "AWAITING_REVIEW";
  if (status === "returned") return "RETURNED";
  return null;
}

function eventAccentClass(action: string): string {
  if (action === "qa.review_release" || action === "qa.review_approve") {
    return "bg-emerald-500";
  }
  if (action.endsWith("_return")) {
    return "bg-amber-500";
  }
  if (action === "qa.review_submitted" || action === "qa.review_claim") {
    return "bg-[var(--primary)]";
  }
  return "bg-[var(--text-muted)]";
}

export function ProjectReviewHistoryCard({
  projectId,
  events,
}: {
  projectId: string;
  events: QaProjectReviewEvent[];
}) {
  return (
    <Card>
      <CardHeader className="flex-row flex-wrap items-center justify-between gap-3">
        <div className="space-y-0.5">
          <CardTitle className="text-base font-semibold">Review History</CardTitle>
          <p className="text-xs text-[var(--text-secondary)]">
            Audit timeline of submissions, reviewer assignments, approvals, and certifications.
          </p>
        </div>
        {events.length > 0 ? (
          <Badge variant="muted" className="tabular-nums">
            {events.length} {events.length === 1 ? "event" : "events"}
          </Badge>
        ) : null}
      </CardHeader>
      <CardContent>
        {events.length ? (
          <ol className="relative space-y-4 border-l border-[var(--border-subtle)] pl-5 text-sm">
            {events.map((event) => (
              <li className="relative space-y-1.5" key={event.id}>
                <span
                  aria-hidden="true"
                  className={cn(
                    "absolute -left-[25px] top-1.5 h-2.5 w-2.5 rounded-full ring-4 ring-[var(--surface-primary)]",
                    eventAccentClass(event.action),
                  )}
                />
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <p className="text-sm">
                    <span className="font-semibold text-[var(--text-primary)]">
                      {eventLabels[event.action] ?? "Updated by"}:
                    </span>{" "}
                    <span className="text-[var(--text-primary)]">
                      {event.actor}
                    </span>
                  </p>
                  <time
                    className="text-xs tabular-nums text-[var(--text-muted)]"
                    dateTime={event.created_at}
                  >
                    {historyTimestamp(event.created_at)} UTC
                  </time>
                </div>
                {event.action === "qa.project_reviewer_changed" ? (
                  <p className="text-xs text-[var(--text-secondary)]">
                    Assigned QA Senior:{" "}
                    <span className="font-medium text-[var(--text-primary)]">
                      {event.reason ?? "Unassigned"}
                    </span>
                  </p>
                ) : event.reason ? (
                  <div className="rounded-md border border-[var(--border-subtle)]/70 bg-[var(--surface-secondary)]/30 px-3 py-2 text-xs text-[var(--text-secondary)]">
                    <span className="font-semibold text-[var(--text-primary)]">
                      {event.action.endsWith("_return") ? "Reason" : "Notes"}:
                    </span>{" "}
                    <span className="whitespace-pre-wrap break-words">
                      {event.reason}
                    </span>
                  </div>
                ) : null}
                {event.review_id ? (
                  <Link
                    className="inline-block text-xs font-medium text-[var(--link-accent)] hover:text-[var(--link-accent-hover)] hover:underline"
                    href={`/projects/${projectId}/reviews/${event.review_id}`}
                  >
                    Open Review
                  </Link>
                ) : null}
              </li>
            ))}
          </ol>
        ) : (
          <EmptyState
            icon={<ClipboardCheck className="h-5 w-5" />}
            title="No review activity yet"
            description="Assign a QA Senior and submit the project for review to start tracking approval history here."
          />
        )}
      </CardContent>
    </Card>
  );
}

export function QaProjectReview({
  projectId,
  current,
  snapshot,
  assignee,
  seniors,
  candidates,
  canSubmit,
  canAssign,
  viewerId,
}: {
  projectId: string;
  current: {
    id: string;
    status: string;
    submitted_by: string | null;
    decision_note?: string | null;
  } | null;
  snapshot: QaReviewCase[];
  assignee: string | null;
  seniors: { id: string; name: string }[];
  candidates: { id: string; name: string; email: string }[];
  canSubmit: boolean;
  canAssign: boolean;
  viewerId: string;
}) {
  const router = useRouter();
  const fieldId = useId();
  const [showSubmit, setShowSubmit] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [note, setNote] = useState("");
  const [selectedSenior, setSelectedSenior] = useState(assignee ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  // Exact preserved QA stage calculation (0: QA, 1: QA Senior, 2: QA Manager, 3: Certified)
  const status = current?.status;
  const stage =
    status === "certified" || status === "certified_with_exceptions"
      ? 3
      : status === "approved"
        ? 2
        : status === "submitted" || status === "in_review"
          ? 1
          : 0;
  const inProgress = stage === 1 || stage === 2;
  const isCertified = stage === 3;
  const notPassed = snapshot.filter((item) => item.status !== "PASS").length;
  const passedCount = snapshot.length - notPassed;
  const notRun = snapshot.filter((item) => item.status === "NOT_RUN").length;
  const assignedSenior = seniors.find((senior) => senior.id === assignee);
  const seniorReviewOpen = stage === 1;
  const eligibleCandidates = candidates.filter(
    (senior) => !seniorReviewOpen || senior.id !== current?.submitted_by,
  );
  const canSend = Boolean(assignedSenior && assignedSenior.id !== viewerId);
  const canSave = selectedSenior
    ? eligibleCandidates.some((senior) => senior.id === selectedSenior) &&
      (selectedSenior !== assignee || !assignedSenior)
    : Boolean(assignee && !seniorReviewOpen);

  const handoffReason = !assignedSenior
    ? "Assign an active QA Senior before sending this project for review."
    : "The person submitting the project needs a different QA Senior to review it.";

  const returnedByManager =
    status === "in_review" && Boolean(current?.decision_note);
  const currentStatusLabel = returnedByManager
    ? "Returned by QA Manager"
    : status
      ? reviewStatusLabels[status] ?? stages[stage].label
      : "QA testing";
  const badgeStatus = returnedByManager
    ? ("RETURNED" as const)
    : mapReviewStatusToBadge(status);
  const progressPercent = (stage / 3) * 100;

  async function act(action: "submit_project" | "assign_senior") {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const { id } = await qaRequest<{ id: string }>(
        "/api/qa/reviews",
        action === "submit_project"
          ? { action, id: projectId, note, confirmIncomplete: confirmed }
          : { action, id: projectId, senior: selectedSenior || null },
      );
      if (action === "submit_project") {
        setShowSubmit(false);
        router.push(`/projects/${projectId}/reviews/${id}`);
      } else {
        setNotice(
          selectedSenior
            ? "QA Senior assigned and project access saved."
            : "QA Senior assignment cleared.",
        );
        router.refresh();
      }
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Unable to update the project review.",
      );
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <section
        id="project-review"
        className="scroll-mt-24"
        aria-label="Project progress and review"
      >
        <Card>
          <CardHeader className="flex-row flex-wrap items-center justify-between gap-3 pb-4">
            <div className="space-y-0.5">
              <CardTitle className="text-base font-semibold">
                Project Progress
              </CardTitle>
              <p className="text-xs text-[var(--text-secondary)]">
                Current QA lifecycle stage and reviewer handoff status
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {badgeStatus ? (
                <StatusBadge status={badgeStatus} />
              ) : (
                <Badge variant="default">{currentStatusLabel}</Badge>
              )}
              {current ? (
                <Button asChild variant="outline" size="sm">
                  <Link href={`/projects/${projectId}/reviews/${current.id}`}>
                    Open Project Review
                  </Link>
                </Button>
              ) : null}
            </div>
          </CardHeader>

          <CardContent className="space-y-6">
            {/* Connected Horizontal Stepper: QA -> QA Senior -> QA Manager -> Certified */}
            <div
              role="group"
              aria-label={`Project review progress: ${currentStatusLabel} (stage ${stage + 1} of 4)`}
              className="rounded-xl border border-[var(--border-subtle)]/80 bg-[var(--surface-secondary)]/25 px-4 py-5 sm:px-6"
            >
              <div className="relative">
                {/* Background connecting track */}
                <div
                  aria-hidden="true"
                  className="absolute left-[12.5%] right-[12.5%] top-4 hidden h-0.5 bg-[var(--border-subtle)] sm:block"
                />
                {/* Filled progress track */}
                <div
                  aria-hidden="true"
                  style={{ width: `${progressPercent * 0.75}%` }}
                  className="absolute left-[12.5%] top-4 hidden h-0.5 bg-[var(--primary)] transition-[width] duration-300 ease-out sm:block"
                />

                <ol className="relative grid grid-cols-2 gap-4 sm:grid-cols-4 sm:gap-2">
                  {stages.map((step, index) => {
                    const isCompleted = index < stage || stage === 3;
                    const isCurrent = index === stage && stage < 3;
                    const isUpcoming = index > stage;

                    return (
                      <li
                        key={step.label}
                        aria-current={index === stage ? "step" : undefined}
                        className="flex flex-col items-center text-center"
                      >
                        <span
                          className={cn(
                            "relative z-10 flex h-8 w-8 items-center justify-center rounded-full text-xs font-semibold transition-colors",
                            isCompleted &&
                              "bg-[var(--primary)] text-[var(--primary-foreground)] shadow-sm",
                            isCurrent &&
                              "border-2 border-[var(--primary)] bg-[var(--nav-active-bg)] text-[var(--nav-active-fg)] ring-4 ring-[var(--primary)]/20",
                            isUpcoming &&
                              "border border-[var(--border-subtle)] bg-[var(--surface-elevated)] text-[var(--text-muted)]",
                          )}
                        >
                          {isCompleted ? (
                            <Check className="h-4 w-4 stroke-[2.5]" aria-hidden="true" />
                          ) : (
                            <span>{index + 1}</span>
                          )}
                        </span>

                        <span
                          className={cn(
                            "mt-2.5 text-xs sm:text-sm",
                            isCompleted || isCurrent
                              ? "font-semibold text-[var(--text-primary)]"
                              : "font-medium text-[var(--text-muted)]",
                          )}
                        >
                          {step.label}
                        </span>

                        <span className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                          {isCompleted
                            ? "Completed"
                            : isCurrent
                              ? currentStatusLabel
                              : step.detail}
                        </span>
                      </li>
                    );
                  })}
                </ol>
              </div>
            </div>

            {/* Stage Summary & Co-located Handoff Actions */}
            <div className="flex flex-col gap-4 border-t border-[var(--border-subtle)]/70 pt-5 lg:flex-row lg:items-start lg:justify-between">
              <div className="space-y-2.5 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 text-[var(--text-secondary)]">
                    <UserCheck className="h-4 w-4 text-[var(--text-muted)]" aria-hidden="true" />
                    Assigned QA Senior:
                  </span>
                  <Badge variant={assignedSenior ? "emerald" : "muted"}>
                    {assignedSenior?.name ??
                      (assignee ? "Unavailable" : "Unassigned")}
                  </Badge>
                </div>

                <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--text-secondary)]">
                  <CheckCircle2
                    className="h-3.5 w-3.5 text-[var(--status-pass-fg)]"
                    aria-hidden="true"
                  />
                  <span className="tabular-nums">
                    <strong className="font-semibold text-[var(--text-primary)]">
                      {passedCount} of {snapshot.length}
                    </strong>{" "}
                    active cases passed
                    {notRun ? ` · ${notRun} not yet tested` : ""}
                  </span>
                </div>

                {seniorReviewOpen &&
                (!assignedSenior || assignedSenior.id === current?.submitted_by) ? (
                  <p className="text-xs text-[var(--status-flaky-fg)]">
                    {canAssign
                      ? "Assign an active QA Senior to route this submission to their queue."
                      : "Ask the project owner to assign an active QA Senior to this submission."}
                  </p>
                ) : null}
              </div>

              {/* Co-located Send Project to QA Senior Action */}
              {canSubmit && !inProgress ? (
                <div className="flex flex-col items-start gap-2 lg:items-end">
                  <Button
                    type="button"
                    disabled={isCertified || !canSend || !snapshot.length || busy}
                    aria-describedby={
                      isCertified || !canSend
                        ? `${fieldId}-handoff-reason`
                        : undefined
                    }
                    className={cn(
                      isCertified &&
                        "cursor-not-allowed bg-[var(--surface-secondary)] text-[var(--text-muted)] opacity-70 hover:bg-[var(--surface-secondary)]",
                    )}
                    onClick={() => {
                      if (isCertified) return;
                      setConfirmed(false);
                      setNote("");
                      setError("");
                      setShowSubmit(true);
                    }}
                  >
                    <Send className="h-4 w-4" aria-hidden="true" />
                    Send Project to QA Senior
                  </Button>
                  {isCertified ? (
                    <p
                      id={`${fieldId}-handoff-reason`}
                      className="max-w-sm text-xs text-[var(--text-muted)] lg:text-right"
                    >
                      This project has already been certified.
                    </p>
                  ) : !canSend ? (
                    <p
                      id={`${fieldId}-handoff-reason`}
                      className="max-w-sm text-xs text-[var(--text-muted)] lg:text-right"
                    >
                      {handoffReason}{" "}
                      {canAssign ? (
                        <a
                          className="font-medium text-[var(--link-accent)] hover:underline"
                          href={`#${fieldId}-reviewer`}
                        >
                          Assign below
                        </a>
                      ) : (
                        "Ask the project owner to update the assignment."
                      )}
                    </p>
                  ) : null}
                </div>
              ) : null}
            </div>

            {/* Co-located QA Senior Assignment Control (Owner / Admin only) */}
            {canAssign ? (
              <form
                className="space-y-2 rounded-xl border border-[var(--border-subtle)]/70 bg-[var(--surface-secondary)]/20 p-4"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (canSave && !busy) void act("assign_senior");
                }}
              >
                <div className="flex flex-wrap items-end gap-2.5">
                  <div className="min-w-0 flex-1 space-y-1.5 text-sm sm:max-w-sm">
                    <label
                      className="block text-xs font-medium text-[var(--text-secondary)]"
                      htmlFor={`${fieldId}-reviewer`}
                    >
                      Assign QA Senior
                    </label>
                    <select
                      id={`${fieldId}-reviewer`}
                      className="block h-9 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-3 text-sm text-[var(--text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
                      value={selectedSenior}
                      aria-describedby={`${fieldId}-access-help`}
                      onChange={(event) =>
                        setSelectedSenior(event.currentTarget.value)
                      }
                      disabled={busy}
                    >
                      <option value="" disabled={seniorReviewOpen}>
                        Unassigned
                      </option>
                      {assignee &&
                      !eligibleCandidates.some(
                        (senior) => senior.id === assignee,
                      ) ? (
                        <option disabled value={assignee}>
                          Previously assigned QA Senior unavailable
                        </option>
                      ) : null}
                      {eligibleCandidates.map((senior) => (
                        <option key={senior.id} value={senior.id}>
                          {senior.name === senior.email
                            ? senior.name
                            : `${senior.name} (${senior.email})`}
                        </option>
                      ))}
                    </select>
                  </div>
                  <Button
                    type="submit"
                    variant="secondary"
                    size="sm"
                    className="h-9"
                    disabled={busy || !canSave}
                  >
                    Save Reviewer
                  </Button>
                </div>
                <p
                  id={`${fieldId}-access-help`}
                  className="text-xs text-[var(--text-muted)]"
                >
                  {eligibleCandidates.length
                    ? "Saving gives the selected QA Senior access to this project and its evidence."
                    : "No eligible QA Seniors are available. Ask an admin to check their role and account setup."}
                </p>
              </form>
            ) : null}

            {notice ? (
              <Alert variant="emerald" role="status">
                <AlertDescription>{notice}</AlertDescription>
              </Alert>
            ) : null}
            {error && !showSubmit ? (
              <Alert variant="destructive" role="alert">
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            ) : null}
          </CardContent>
        </Card>
      </section>

      {/* Preserved Submission Confirmation Dialog */}
      <Dialog
        open={showSubmit}
        onOpenChange={(open) => {
          if (!busy) setShowSubmit(open);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Send the whole project to QA Senior?</DialogTitle>
            <DialogDescription>
              The review will include all {snapshot.length} active test cases and
              the latest results for their current versions.
            </DialogDescription>
          </DialogHeader>
          <form
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              void act("submit_project");
            }}
          >
            {notPassed > 0 ? (
              <label className="flex items-start gap-2.5 rounded-lg border border-[var(--status-flaky-border)] bg-[var(--status-flaky-bg)] p-3 text-sm text-[var(--text-primary)]">
                <input
                  className="mt-0.5"
                  type="checkbox"
                  checked={confirmed}
                  onChange={(event) =>
                    setConfirmed(event.currentTarget.checked)
                  }
                  required
                />
                <span>
                  I want to send this project for review even though {notPassed}{" "}
                  {notPassed === 1 ? "case has" : "cases have"} yet to pass.
                </span>
              </label>
            ) : null}
            <div className="space-y-1.5 text-sm">
              <label
                className="block text-xs font-medium text-[var(--text-secondary)]"
                htmlFor={`${fieldId}-notes`}
              >
                Notes for QA Senior (optional)
              </label>
              <textarea
                id={`${fieldId}-notes`}
                className="block w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)] p-2.5 text-sm text-[var(--text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
                value={note}
                onChange={(event) => setNote(event.currentTarget.value)}
                maxLength={2000}
                rows={3}
              />
            </div>
            {error ? (
              <p role="alert" className="text-sm text-[var(--status-fail-fg)]">
                {error}
              </p>
            ) : null}
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => setShowSubmit(false)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={!canSend || busy || (notPassed > 0 && !confirmed)}
              >
                {busy ? "Sending…" : "Send for Review"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
