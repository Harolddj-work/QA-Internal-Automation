"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { AlertCircle, ExternalLink } from "lucide-react";
import { Alert, AlertDescription } from "@/shared/components/ui/alert";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import { Skeleton } from "@/shared/components/ui/skeleton";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/shared/components/ui/dialog";
import { displayTime } from "@/shared/utils/display-time";
import { formatCredentialsForDisplay } from "@/infrastructure/security/qa-credentials";
import {
  ApiValidationBadge,
  ApiValidationDetailsCard,
} from "@/modules/automation/components/api-validation-result-view";
import { FriendlyCaseSummaryCard } from "@/modules/automation/components/friendly-case-summary";
import { WorkflowScreenshotGallery } from "@/modules/automation/components/workflow-screenshot-gallery";
import { workflowScreenshotPreviews } from "@/modules/automation/services/automation-service";
import { formatFriendlyCaseSummary } from "@/modules/automation/services/case-summary-formatter";
import type {
  LibraryCase,
  QaResultCase,
  QaReviewCase,
} from "@/modules/reviews/services/qa-workflow";
import { conversationTurnLabels } from "../../../../apps/worker/src/qa/contracts.ts";

interface CachedRunPayload {
  generatedAt?: string | null;
  completedAt?: string | null;
  cases: QaResultCase[];
}

export interface CaseOutcomeEvidenceDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectId: string;
  item: LibraryCase | null;
  runId: string | null;
  initialResultCase?: QaResultCase | null;
  initialGeneratedAt?: string | null;
  renderOutcomeBadge: (status: QaReviewCase["status"]) => ReactNode;
}

function maskText(text: string): string {
  return formatCredentialsForDisplay(text, {
    revealed: false,
    decryptedByToken: {},
  });
}

export function CaseOutcomeEvidenceDialog({
  open,
  onOpenChange,
  projectId,
  item,
  runId,
  initialResultCase,
  initialGeneratedAt,
  renderOutcomeBadge,
}: CaseOutcomeEvidenceDialogProps) {
  const cacheRef = useRef<Map<string, CachedRunPayload>>(new Map());
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [resultCase, setResultCase] = useState<QaResultCase | null>(null);
  const [runTimestamp, setRunTimestamp] = useState<string | null>(null);
  const [showDetailed, setShowDetailed] = useState(false);

  useEffect(() => {
    if (!open || !item || !runId) {
      setShowDetailed(false);
      return;
    }
    setShowDetailed(false);
    setLoadError(null);

    if (initialResultCase) {
      setResultCase(initialResultCase);
      setRunTimestamp(initialGeneratedAt ?? null);
      setLoading(false);
      return;
    }

    const cached = cacheRef.current.get(runId);
    if (cached) {
      const matched =
        cached.cases.find((c) => c.caseId === item.id)
        ?? cached.cases.find((c) => c.key === item.case_key)
        ?? null;
      setResultCase(matched);
      setRunTimestamp(cached.completedAt ?? cached.generatedAt ?? null);
      setLoading(false);
      if (!matched) {
        setLoadError("This test case result could not be found in the selected run.");
      }
      return;
    }

    const controller = new AbortController();
    setLoading(true);
    setResultCase(null);
    setRunTimestamp(null);

    fetch(`/api/qa/runs/${encodeURIComponent(runId)}`, {
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (res) => {
        const data = await res.json().catch(() => null);
        if (!res.ok || !data) {
          throw new Error(
            (data && typeof data.error === "string" && data.error)
              || "Unable to load test outcome and evidence.",
          );
        }
        const cases: QaResultCase[] = Array.isArray(data?.result?.cases)
          ? (data.result.cases as QaResultCase[])
          : [];
        const entry: CachedRunPayload = {
          generatedAt: typeof data?.result?.generatedAt === "string" ? data.result.generatedAt : null,
          completedAt: typeof data?.completedAt === "string" ? data.completedAt : null,
          cases,
        };
        cacheRef.current.set(runId, entry);
        const matched =
          cases.find((c) => c.caseId === item.id)
          ?? cases.find((c) => c.key === item.case_key)
          ?? null;
        setResultCase(matched);
        setRunTimestamp(entry.completedAt ?? entry.generatedAt ?? null);
        if (!matched) {
          setLoadError("This test case result could not be found in the selected run.");
        }
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setLoadError(
          err instanceof Error ? err.message : "Unable to load test outcome and evidence.",
        );
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, [open, item, runId, initialResultCase, initialGeneratedAt]);

  const screenshots =
    runId && resultCase?.screenshots?.length
      ? workflowScreenshotPreviews(runId, resultCase.screenshots)
      : [];
  const friendlySummary = resultCase ? formatFriendlyCaseSummary(resultCase) : null;
  const conversationAttempts = resultCase
    ? resultCase.attempts.filter((attempt) => attempt.turns?.length)
    : [];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        size="xl"
        className="max-h-[88dvh] w-[min(95vw,860px)] max-w-[860px] overflow-x-hidden overflow-y-auto qa-scrollbar"
      >
        <DialogHeader className="min-w-0">
          <div className="flex flex-wrap items-center gap-2 pr-6">
            <DialogTitle className="font-mono text-base">
              {item?.case_key ?? "Test Outcome"}
            </DialogTitle>
            {resultCase && renderOutcomeBadge(resultCase.status)}
            {resultCase?.apiValidation?.enabled && (
              <ApiValidationBadge result={resultCase.apiValidation} compact />
            )}
            {item?.content.method && (
              <Badge variant="muted" className="text-[11px]">
                {item.content.method}
              </Badge>
            )}
          </div>
          <DialogDescription className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
            <span className="text-[var(--text-primary)]">
              {item?.content.title ? maskText(item.content.title) : "Execution result & evidence"}
            </span>
            {runTimestamp ? (
              <span className="text-[var(--text-muted)]">
                · Executed {displayTime(runTimestamp)}
              </span>
            ) : null}
          </DialogDescription>
        </DialogHeader>

        {loading ? (
          <div
            className="space-y-4"
            role="status"
            aria-busy="true"
            aria-label="Loading test outcome and evidence"
          >
            <span className="sr-only">Loading test outcome and evidence</span>

            {/* Outcome Summary Card Skeleton */}
            <div className="space-y-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/15 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Skeleton className="h-5 w-16 rounded-full" />
                  <Skeleton className="h-4 w-48" />
                </div>
                <Skeleton className="h-7 w-32 rounded-md" />
              </div>
              <Skeleton className="h-3.5 w-11/12" />
              <Skeleton className="h-3.5 w-3/4" />
            </div>

            {/* Screenshot Evidence Skeleton */}
            <div className="space-y-2">
              <Skeleton className="h-3 w-36" />
              <div className="grid gap-3 sm:grid-cols-2">
                <Skeleton className="h-44 w-full rounded-lg" />
                <Skeleton className="hidden h-44 w-full rounded-lg sm:block" />
              </div>
            </div>

            {/* Input / Expected / Actual Grid Skeleton */}
            <div className="grid gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/15 p-3 md:grid-cols-3">
              <div className="space-y-2">
                <Skeleton className="h-3 w-20" />
                <Skeleton className="h-3 w-full" />
                <Skeleton className="h-3 w-4/5" />
              </div>
              <div className="space-y-2">
                <Skeleton className="h-3 w-24" />
                <Skeleton className="h-3 w-full" />
                <Skeleton className="h-3 w-5/6" />
              </div>
              <div className="space-y-2">
                <Skeleton className="h-3 w-24" />
                <Skeleton className="h-3 w-full" />
                <Skeleton className="h-3 w-3/4" />
              </div>
            </div>
          </div>
        ) : loadError ? (
          <Alert variant="destructive">
            <AlertCircle className="h-4 w-4" aria-hidden="true" />
            <AlertDescription className="text-xs">{loadError}</AlertDescription>
          </Alert>
        ) : resultCase && friendlySummary ? (
          <div className="space-y-4 text-sm">
            <FriendlyCaseSummaryCard
              compact
              status={resultCase.status}
              summary={friendlySummary}
              showDetailedReport={showDetailed}
              onToggleDetailedReport={() => setShowDetailed((prev) => !prev)}
              maskText={maskText}
            />

            {/* Screenshot & Visual Evidence */}
            <section aria-label="Evidence" className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h4 className="text-xs font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
                  Evidence ({screenshots.length} {screenshots.length === 1 ? "screenshot" : "screenshots"})
                </h4>
              </div>
              {screenshots.length > 0 ? (
                <WorkflowScreenshotGallery screenshots={screenshots} />
              ) : (
                <div className="rounded-lg border border-dashed border-[var(--border-subtle)] bg-[var(--surface-secondary)]/20 px-4 py-3 text-xs text-[var(--text-muted)]">
                  {resultCase.screenshotWarnings?.length
                    ? resultCase.screenshotWarnings.map(maskText).join(" · ")
                    : "No screenshot was captured for this execution."}
                </div>
              )}
            </section>

            {/* Test Input / Expected / Actual or Conversation Turns */}
            {conversationAttempts.length > 0 ? (
              <section aria-label="Conversation turn log" className="space-y-2.5">
                <h4 className="text-xs font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
                  Conversation turn log
                </h4>
                {conversationAttempts.map((attempt) => (
                  <div key={attempt.attempt} className="space-y-2">
                    <p className="text-xs font-medium text-muted-foreground">
                      Attempt {attempt.attempt}
                    </p>
                    {attempt.turns?.map((turn) => (
                      <article
                        key={turn.number}
                        className="space-y-2 rounded-md border border-[var(--border-subtle)] p-2.5 text-xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold text-[var(--text-primary)]">
                            Turn {turn.number} · {conversationTurnLabels[turn.status]}
                          </span>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Badge variant="muted" className="text-[11px]">
                              Method: {turn.method}
                            </Badge>
                            {turn.score !== undefined && (
                              <Badge variant="muted" className="tabular-nums text-[11px]">
                                Score: {turn.score}%
                              </Badge>
                            )}
                          </div>
                        </div>
                        <p className="text-[var(--text-primary)]">
                          {maskText(turn.explanation)}
                        </p>
                        <dl className="grid gap-2.5 sm:grid-cols-3">
                          <div className="min-w-0">
                            <dt className="font-medium text-muted-foreground">Input</dt>
                            <dd className="whitespace-pre-wrap break-words">{maskText(turn.input)}</dd>
                          </div>
                          <div className="min-w-0">
                            <dt className="font-medium text-muted-foreground">Expected</dt>
                            <dd className="whitespace-pre-wrap break-words">
                              {turn.expected.map((ans) => maskText(ans)).join("\n")}
                            </dd>
                          </div>
                          <div className="min-w-0">
                            <dt className="font-medium text-muted-foreground">Actual</dt>
                            <dd className="whitespace-pre-wrap break-words">
                              {turn.actual === null ? "No reply captured" : maskText(turn.actual)}
                            </dd>
                          </div>
                        </dl>
                      </article>
                    ))}
                  </div>
                ))}
              </section>
            ) : (
              <dl className="grid gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/15 p-3 text-xs md:grid-cols-3">
                <div className="min-w-0">
                  <dt className="font-medium text-[var(--text-primary)]">Test input</dt>
                  <dd className="mt-1 whitespace-pre-wrap break-words text-muted-foreground">
                    {item?.content.testData ? maskText(item.content.testData) : "No test data supplied."}
                  </dd>
                </div>
                <div className="min-w-0">
                  <dt className="font-medium text-[var(--text-primary)]">Expected result</dt>
                  <dd className="mt-1 whitespace-pre-wrap break-words text-muted-foreground">
                    {item?.content.expected ? maskText(item.content.expected) : "—"}
                  </dd>
                </div>
                <div className="min-w-0">
                  <dt className="font-medium text-[var(--text-primary)]">Actual result</dt>
                  <dd className="mt-1 whitespace-pre-wrap break-words text-muted-foreground">
                    {maskText(friendlySummary.friendlyActual)}
                  </dd>
                </div>
              </dl>
            )}

            {resultCase.apiValidation?.enabled && (
              <ApiValidationDetailsCard result={resultCase.apiValidation} maskText={maskText} />
            )}

            {/* Expandable Detailed Technical Report */}
            {showDetailed && (
              <div className="space-y-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/20 p-3">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
                  Detailed Technical Report
                </p>
                {resultCase.actualResult &&
                  resultCase.actualResult.trim() !== friendlySummary.friendlyActual.trim() && (
                    <div className="space-y-1 text-xs">
                      <p className="font-medium text-[var(--text-primary)]">Raw actual result</p>
                      <p className="whitespace-pre-wrap break-words text-muted-foreground">
                        {maskText(resultCase.actualResult)}
                      </p>
                    </div>
                  )}
                {resultCase.remarks && (
                  <div className="space-y-1 text-xs">
                    <p className="font-medium text-[var(--text-primary)]">Technical notes &amp; diagnostics</p>
                    <p className="whitespace-pre-wrap break-words text-muted-foreground">
                      {maskText(resultCase.remarks)}
                    </p>
                  </div>
                )}
                {resultCase.attempts.map((attempt) => (
                  <section
                    key={attempt.attempt}
                    className="space-y-2 rounded border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-3"
                  >
                    <h4 className="text-xs font-semibold">
                      Attempt {attempt.attempt} · {attempt.status}
                    </h4>
                    {!attempt.turns?.length && attempt.assertions.length > 0 && (
                      <ul className="space-y-1.5 text-xs">
                        {attempt.assertions.map((assertion) => (
                          <li
                            key={`check-${assertion.index}`}
                            className="rounded border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/20 p-2"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-1.5">
                              <span className="font-medium">
                                Check #{assertion.index + 1} · {assertion.status}
                              </span>
                            </div>
                            <p className="mt-1 whitespace-pre-wrap break-words text-muted-foreground">
                              {maskText(assertion.validation?.explanation || assertion.detail)}
                            </p>
                          </li>
                        ))}
                      </ul>
                    )}
                    {(attempt.actions.length > 0 || attempt.errors.length > 0) && (
                      <details className="text-xs text-muted-foreground">
                        <summary className="cursor-pointer font-medium hover:text-[var(--text-primary)]">
                          Technical execution details ({attempt.actions.length} action
                          {attempt.actions.length === 1 ? "" : "s"}
                          {attempt.errors.length > 0
                            ? ` · ${attempt.errors.length} error${attempt.errors.length === 1 ? "" : "s"}`
                            : ""})
                        </summary>
                        <ul className="mt-1.5 list-inside list-disc space-y-1">
                          {attempt.actions.map((action) => (
                            <li key={`action-${action.index}`}>{maskText(action.detail)}</li>
                          ))}
                          {attempt.errors.map((errMsg, idx) => (
                            <li key={`error-${idx}`} className="text-[var(--status-fail-fg)]">
                              {maskText(errMsg)}
                            </li>
                          ))}
                        </ul>
                      </details>
                    )}
                  </section>
                ))}
              </div>
            )}
          </div>
        ) : null}

        <DialogFooter className="flex flex-wrap items-center justify-between gap-2 sm:justify-between">
          {runId && item ? (
            <Button asChild variant="outline" size="sm">
              <Link
                href={`/projects/${projectId}/runs/${runId}#${encodeURIComponent(item.case_key)}`}
              >
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                Open Full Run
              </Link>
            </Button>
          ) : (
            <span />
          )}
          <Button type="button" size="sm" onClick={() => onOpenChange(false)}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
