"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  Camera,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  ClipboardCheck,
  Download,
  ExternalLink,
  History,
  KeyRound,
  Pencil,
  RotateCcw,
} from "lucide-react";
import { Alert, AlertDescription } from "@/shared/components/ui/alert";
import { Badge, StatusBadge, type StatusBadgeProps } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/shared/components/ui/card";
import { EmptyState } from "@/shared/components/ui/empty-state";
import { Input } from "@/shared/components/ui/input";
import { Pagination } from "@/shared/components/ui/pagination";
import { Progress } from "@/shared/components/ui/progress";
import { Skeleton } from "@/shared/components/ui/skeleton";
import { WorkflowScreenshotGallery } from "@/modules/automation/components/workflow-screenshot-gallery";
import { getPaginationBounds, paginateItems } from "@/shared/utils/pagination";
import { cn } from "@/shared/utils/utils";
import { workflowScreenshotPreviews } from "@/modules/automation/services/automation-service";
import { formatCredentialsForDisplay } from "@/infrastructure/security/qa-credentials";
import {
  failureCategories,
  outcomeLabels,
  outcomeStatuses,
  qaRequest,
  type QaResultCase,
  type QaRun,
} from "@/modules/reviews/services/qa-workflow";
import type { OutcomeStatus } from "../../../../apps/worker/src/qa/contracts";

type StatusFilterValue = "ALL" | OutcomeStatus;

function outcomeToBadgeStatus(status: OutcomeStatus): StatusBadgeProps["status"] {
  if (status === "ERROR") return "EXECUTION_ERROR";
  return status;
}

function runStatusToBadge(status: string): StatusBadgeProps["status"] {
  if (status === "QUEUED") return "QUEUED";
  if (status === "RUNNING") return "RUNNING";
  if (status === "COMPLETED") return "COMPLETED";
  return "FAILED";
}

function outcomeCardAccent(status: OutcomeStatus, count: number): string {
  if (count === 0) {
    return "border-[var(--border-subtle)] bg-[var(--surface-primary)]";
  }
  switch (status) {
    case "PASS":
      return "border-emerald-500/35 bg-emerald-500/[0.06]";
    case "FAIL":
    case "ERROR":
      return "border-rose-500/40 bg-rose-500/[0.07]";
    case "FLAKY":
      return "border-amber-500/40 bg-amber-500/[0.07]";
    case "BLOCKED":
      return "border-orange-500/35 bg-orange-500/[0.06]";
    case "SKIPPED":
      return "border-[var(--border-subtle)] bg-[var(--surface-secondary)]/50";
  }
}

function outcomeRowBorder(status: OutcomeStatus): string {
  switch (status) {
    case "PASS":
      return "border-l-emerald-500/75";
    case "FAIL":
    case "ERROR":
      return "border-l-rose-500";
    case "FLAKY":
      return "border-l-amber-500";
    case "BLOCKED":
      return "border-l-orange-500";
    case "SKIPPED":
      return "border-l-[var(--border-subtle)]";
  }
}

export function QaRunDetails({
  projectId,
  runId,
  canRun,
  canClassify,
}: {
  projectId: string;
  runId: string;
  canRun: boolean;
  canClassify: boolean;
}) {
  const router = useRouter();
  const url = `/api/qa/runs/${runId}`;
  const [run, setRun] = useState<QaRun | null>(null);
  const [error, setError] = useState("");
  const [pollError, setPollError] = useState("");
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState("");
  const [answered, setAnswered] = useState<string | null>(null);

  const [statusFilter, setStatusFilter] = useState<StatusFilterValue>("ALL");
  const [casePage, setCasePage] = useState(1);
  const [casePageSize, setCasePageSize] = useState(10);
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());
  const [highlightedCaseId, setHighlightedCaseId] = useState<string | null>(null);
  const lastHandledHashRef = useRef<string>("");

  // Preserve exact 1.5-second polling loop (3.5s on poll error)
  useEffect(() => {
    let disposed = false;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const value = await qaRequest<QaRun>(url);
        if (disposed) return;
        setRun(value);
        setPollError("");
        if (value.status !== "COMPLETED" && value.status !== "FAILED") {
          timer = setTimeout(poll, 1500);
        }
      } catch (cause) {
        if (disposed) return;
        setPollError(cause instanceof Error ? cause.message : "Unable to load the run.");
        timer = setTimeout(poll, 3500);
      }
    }
    void poll();
    return () => {
      disposed = true;
      clearTimeout(timer);
    };
  }, [url]);

  const cases = useMemo(() => run?.result?.cases ?? [], [run?.result?.cases]);

  // Support #caseKey deep links without breaking under active status filters
  const applyHashDeepLink = useCallback(
    (force = false) => {
      if (typeof window === "undefined" || cases.length === 0) return;
      const rawHash = window.location.hash.replace(/^#/, "").trim();
      if (!rawHash) return;
      if (!force && lastHandledHashRef.current === rawHash) return;

      let decoded = rawHash;
      try {
        decoded = decodeURIComponent(rawHash);
      } catch {
        // Keep raw hash if malformed percent encoding
      }

      const target =
        cases.find((item) => item.key === decoded || item.caseId === decoded) ??
        cases.find(
          (item) => item.key.toLowerCase() === decoded.toLowerCase(),
        );

      if (!target) {
        lastHandledHashRef.current = rawHash;
        return;
      }

      lastHandledHashRef.current = rawHash;
      setStatusFilter((current) =>
        current !== "ALL" && current !== target.status ? "ALL" : current,
      );
      setExpandedIds((current) => {
        if (current.has(target.caseId)) return current;
        const next = new Set(current);
        next.add(target.caseId);
        return next;
      });
      setHighlightedCaseId(target.caseId);

      window.requestAnimationFrame(() => {
        const el = document.getElementById(target.key);
        el?.scrollIntoView({ behavior: "smooth", block: "center" });
      });
    },
    [cases],
  );

  useEffect(() => {
    if (typeof window === "undefined" || cases.length === 0) return;
    const frame = window.requestAnimationFrame(() => {
      applyHashDeepLink(false);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [cases.length, applyHashDeepLink]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onHashChange = () => applyHashDeepLink(true);
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, [applyHashDeepLink]);

  async function act(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to complete the action.");
    } finally {
      setBusy(false);
    }
  }

  const filteredCases = useMemo(() => {
    if (statusFilter === "ALL") return cases;
    return cases.filter((item) => item.status === statusFilter);
  }, [cases, statusFilter]);

  const caseBounds = getPaginationBounds(
    casePage,
    casePageSize,
    filteredCases.length,
  );
  const paginatedCases = paginateItems(
    filteredCases,
    caseBounds.currentPage,
    casePageSize,
  );

  const toggleCase = useCallback((caseId: string) => {
    setExpandedIds((current) => {
      const next = new Set(current);
      if (next.has(caseId)) {
        next.delete(caseId);
      } else {
        next.add(caseId);
      }
      return next;
    });
  }, []);

  const expandAllVisible = useCallback(() => {
    setExpandedIds((current) => {
      const next = new Set(current);
      for (const item of filteredCases) {
        next.add(item.caseId);
      }
      return next;
    });
  }, [filteredCases]);

  const collapseAllVisible = useCallback(() => {
    setExpandedIds((current) => {
      const next = new Set(current);
      for (const item of filteredCases) {
        next.delete(item.caseId);
      }
      return next;
    });
  }, [filteredCases]);

  if (!run) {
    return (
      <div className="space-y-4" role="status" aria-live="polite">
        {pollError ? (
          <Alert variant="destructive">
            <AlertCircle className="h-4 w-4" aria-hidden="true" />
            <AlertDescription>{pollError}</AlertDescription>
          </Alert>
        ) : (
          <Card>
            <CardHeader>
              <Skeleton className="h-5 w-40" />
            </CardHeader>
            <CardContent className="space-y-3">
              <Skeleton className="h-4 w-64" />
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
                {Array.from({ length: 6 }).map((_, index) => (
                  <Skeleton key={index} className="h-16 w-full rounded-lg" />
                ))}
              </div>
            </CardContent>
          </Card>
        )}
      </div>
    );
  }

  const active = run.status === "QUEUED" || run.status === "RUNNING";
  const blocked = cases.filter((item) => item.status === "BLOCKED");
  const challenge = run.challenge;
  const snapshots = new Map(run.selection.map((item) => [item.caseId, item.content]));

  const allVisibleExpanded =
    filteredCases.length > 0 &&
    filteredCases.every((item) => expandedIds.has(item.caseId));
  const anyVisibleExpanded = filteredCases.some((item) =>
    expandedIds.has(item.caseId),
  );

  function respond(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!challenge) return;
    void act(async () => {
      await qaRequest(url, { action: "2fa", challengeId: challenge.challengeId, code });
      setAnswered(challenge.challengeId);
      setCode("");
    });
  }

  const runHeading = challenge
    ? "Waiting for 2FA"
    : run.status === "QUEUED"
      ? "Run Queued"
      : run.status === "RUNNING"
        ? "Run in Progress"
        : run.status === "COMPLETED"
          ? "Execution Summary"
          : "Run Failed";

  return (
    <div className="space-y-6">
      {error && (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" aria-hidden="true" />
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {pollError && (
        <Alert>
          <AlertDescription>{pollError}</AlertDescription>
        </Alert>
      )}

      {/* Execution Summary Card */}
      <Card>
        <CardHeader className="flex-row flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <CardTitle className="text-base font-semibold">{runHeading}</CardTitle>
            <StatusBadge status={runStatusToBadge(run.status)} />
            <Badge variant="muted" className="font-mono text-[11px]">
              {runId.slice(0, 8)}
            </Badge>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {run.parentRunId && (
              <Button variant="ghost" size="sm" asChild title="Open previous run">
                <Link href={`/projects/${projectId}/runs/${run.parentRunId}`}>
                  <History className="h-3.5 w-3.5" aria-hidden="true" />
                  Previous
                </Link>
              </Button>
            )}
            {run.result && (
              <Button
                asChild
                variant="outline"
                size="sm"
                title="Download Excel results workbook"
              >
                <a href={`/api/automation/${runId}/workbook`}>
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  Download
                </a>
              </Button>
            )}
            {run.result && canRun && run.result.counts.FAIL > 0 && (
              <Button
                size="sm"
                disabled={busy}
                title={`Rerun ${run.result.counts.FAIL} failed test case${run.result.counts.FAIL === 1 ? "" : "s"}`}
                onClick={() =>
                  void act(async () => {
                    const { data } = await qaRequest<{ data: string }>(
                      `/api/projects/${projectId}/qa`,
                      { action: "run", previous: runId },
                    );
                    router.push(`/projects/${projectId}/runs/${data}`);
                  })
                }
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                Rerun ({run.result.counts.FAIL})
              </Button>
            )}
            {run.result && blocked.length > 0 && canRun && (
              <Button
                asChild
                variant="outline"
                size="sm"
                title="Review cases that need clarification"
              >
                <Link href={`/projects/${projectId}/cases`}>
                  <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                  Clarify
                </Link>
              </Button>
            )}
            {canRun && run.status === "COMPLETED" && (
              <Button
                variant="outline"
                size="sm"
                asChild
                title="Open project review workflow"
              >
                <Link href={`/projects/${projectId}#project-review`}>
                  <ClipboardCheck className="h-3.5 w-3.5" aria-hidden="true" />
                  Review
                </Link>
              </Button>
            )}
          </div>
        </CardHeader>

        <CardContent className="space-y-4">
          {active && (
            <div className="space-y-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/30 p-4">
              <div className="flex items-center justify-between gap-3 text-sm">
                <p role="status" className="font-medium text-[var(--text-primary)]">
                  {run.progress?.phaseLabel ?? "Waiting for a background worker"}
                </p>
                <span className="text-xs font-semibold tabular-nums text-[var(--text-secondary)]">
                  {run.progress?.percent ?? 0}%
                </span>
              </div>
              <Progress
                value={run.progress?.percent ?? 0}
                aria-label="Run progress"
              />
              {run.progress?.detail ? (
                <p className="text-xs text-[var(--text-primary)]">
                  {run.progress.detail}
                </p>
              ) : null}
              {run.progress?.retrying ? (
                <div className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs">
                  <p className="font-semibold text-amber-600 dark:text-amber-300">
                    Visible retry in progress
                    {run.progress.currentAttempt && run.progress.maxAttempts
                      ? ` (Attempt ${run.progress.currentAttempt} of ${run.progress.maxAttempts})`
                      : ""}
                  </p>
                  {run.progress.retryReason ? (
                    <p className="mt-0.5 text-[var(--text-secondary)]">
                      Previous attempt fail reason: {run.progress.retryReason}
                    </p>
                  ) : null}
                </div>
              ) : null}
              <p className="text-xs text-[var(--text-secondary)]">
                {run.status === "QUEUED"
                  ? "A queue worker connected to this Supabase project must pick up the run. If it stays queued, check that the worker is running."
                  : "You can close this page and return from Runs & History."}
              </p>
            </div>
          )}

          {run.error && (
            <Alert variant="destructive">
              <AlertCircle className="h-4 w-4" aria-hidden="true" />
              <AlertDescription>{run.error}</AlertDescription>
            </Alert>
          )}

          {challenge && (
            <div className="rounded-lg border border-[var(--gold-badge-border)] bg-[var(--gold-badge-bg)]/40 p-4">
              {challenge.challengeId === answered ? (
                <p role="status" className="text-sm font-medium text-[var(--text-primary)]">
                  Code submitted. Waiting for the worker to continue.
                </p>
              ) : (
                <form onSubmit={respond} className="flex flex-wrap items-end gap-2.5">
                  <label className="space-y-1 text-sm font-medium text-[var(--text-primary)]">
                    <span className="flex items-center gap-1.5">
                      <KeyRound className="h-3.5 w-3.5 text-[var(--gold-primary)]" aria-hidden="true" />
                      Verification code for {challenge.testCaseId}
                    </span>
                    <Input
                      type="password"
                      autoComplete="one-time-code"
                      value={code}
                      required
                      maxLength={64}
                      onChange={(event) => setCode(event.target.value)}
                    />
                  </label>
                  <Button type="submit" size="sm" disabled={busy}>
                    Submit
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() =>
                      void act(async () => {
                        await qaRequest(url, {
                          action: "2fa",
                          challengeId: challenge.challengeId,
                          cancel: true,
                        });
                        setAnswered(challenge.challengeId);
                        setCode("");
                      })
                    }
                  >
                    Cancel
                  </Button>
                  <p className="basis-full text-xs text-[var(--text-secondary)]">
                    Expires at {new Date(challenge.expiresAt).toLocaleTimeString()}.
                  </p>
                </form>
              )}
            </div>
          )}

          {run.result && (
            <dl className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
              {outcomeStatuses.map((status) => {
                const count = run.result?.counts[status] ?? 0;
                const isSelected = statusFilter === status;
                return (
                  <button
                    key={status}
                    type="button"
                    onClick={() => {
                      setStatusFilter((current) =>
                        current === status ? "ALL" : status,
                      );
                      setCasePage(1);
                    }}
                    className={cn(
                      "rounded-lg border p-3 text-left transition-all focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--primary)]",
                      outcomeCardAccent(status, count),
                      isSelected && "ring-2 ring-[var(--primary)]",
                    )}
                    title={`Filter by ${outcomeLabels[status]}`}
                  >
                    <dt className="mb-2">
                      <StatusBadge
                        status={outcomeToBadgeStatus(status)}
                        className="px-2 py-0.5 text-[11px]"
                      />
                    </dt>
                    <dd className="text-2xl font-semibold tabular-nums text-[var(--text-primary)]">
                      {count}
                    </dd>
                  </button>
                );
              })}
            </dl>
          )}
        </CardContent>
      </Card>

      {/* Case Results Section with Status Filters & Expand/Collapse All */}
      {run.result && (
        <section className="space-y-3" aria-label="Case results">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div
              className="flex flex-wrap items-center gap-1.5"
              role="group"
              aria-label="Filter case results by status"
            >
              <button
                type="button"
                onClick={() => {
                  setStatusFilter("ALL");
                  setCasePage(1);
                }}
                aria-pressed={statusFilter === "ALL"}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors",
                  statusFilter === "ALL"
                    ? "border-[var(--primary)] bg-[var(--primary)]/15 text-[var(--text-primary)]"
                    : "border-[var(--border-subtle)] bg-[var(--surface-primary)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]",
                )}
              >
                All
                <span className="tabular-nums opacity-80">({cases.length})</span>
              </button>
              {outcomeStatuses.map((status) => {
                const count = run.result?.counts[status] ?? 0;
                if (count === 0 && statusFilter !== status) return null;
                const isActive = statusFilter === status;
                return (
                  <button
                    key={status}
                    type="button"
                    onClick={() => {
                      setStatusFilter((current) =>
                        current === status ? "ALL" : status,
                      );
                      setCasePage(1);
                    }}
                    aria-pressed={isActive}
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors",
                      isActive
                        ? "border-[var(--primary)] bg-[var(--primary)]/15 text-[var(--text-primary)]"
                        : "border-[var(--border-subtle)] bg-[var(--surface-primary)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]",
                    )}
                  >
                    {outcomeLabels[status]}
                    <span className="tabular-nums opacity-80">({count})</span>
                  </button>
                );
              })}
            </div>

            {filteredCases.length > 0 && (
              <div className="flex items-center gap-1.5">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={allVisibleExpanded}
                  onClick={expandAllVisible}
                  title="Expand all visible test case results"
                >
                  <ChevronsUpDown className="h-3.5 w-3.5" aria-hidden="true" />
                  Expand
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={!anyVisibleExpanded}
                  onClick={collapseAllVisible}
                  title="Collapse all visible test case results"
                >
                  <ChevronsDownUp className="h-3.5 w-3.5" aria-hidden="true" />
                  Collapse
                </Button>
              </div>
            )}
          </div>

          {filteredCases.length === 0 ? (
            <EmptyState
              title="No matching test cases"
              description="No test cases in this run match the selected status filter."
              action={
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setStatusFilter("ALL")}
                >
                  Reset
                </Button>
              }
            />
          ) : (
            <div className="space-y-2.5">
              {paginatedCases.map((item) => (
                <ResultCase
                  key={item.caseId}
                  item={item}
                  runId={runId}
                  expanded={expandedIds.has(item.caseId)}
                  highlighted={highlightedCaseId === item.caseId}
                  onToggle={() => toggleCase(item.caseId)}
                  editUrl={
                    canRun && item.status === "BLOCKED"
                      ? `/projects/${projectId}/cases?edit=${item.caseId}`
                      : undefined
                  }
                  input={snapshots.get(item.caseId)?.testData ?? ""}
                  expected={snapshots.get(item.caseId)?.expected ?? ""}
                  category={run.classifications[item.caseId]}
                  onClassify={
                    canClassify
                      ? (category) =>
                          void act(async () => {
                            await qaRequest(url, {
                              action: "classify",
                              caseId: item.caseId,
                              category,
                            });
                            setRun(
                              (current) =>
                                current && {
                                  ...current,
                                  classifications: {
                                    ...current.classifications,
                                    [item.caseId]: category,
                                  },
                                },
                            );
                          })
                      : undefined
                  }
                />
              ))}
            </div>
          )}

          {filteredCases.length > 10 || casePageSize !== 10 ? (
            <Pagination
              currentPage={caseBounds.currentPage}
              totalItems={filteredCases.length}
              pageSize={casePageSize}
              pageSizeOptions={[10, 25, 50]}
              itemLabel="case results"
              ariaLabel="Execution case results pagination"
              onPageChange={setCasePage}
              onPageSizeChange={(nextSize) => {
                setCasePageSize(nextSize);
                setCasePage(1);
              }}
            />
          ) : null}
        </section>
      )}

      {/* Latest Suite Results (shown when run is part of a multi-run chain) */}
      {run.suite.some((item) => item.runId !== runId) && (
        <Card>
          <CardHeader className="flex-row flex-wrap items-center justify-between gap-2">
            <CardTitle className="text-base font-semibold">
              Latest Suite Results
            </CardTitle>
            <p className="text-xs text-[var(--text-secondary)]">
              {outcomeStatuses
                .map((status) => {
                  const count = run.suite.filter((i) => i.status === status).length;
                  return count > 0
                    ? `${count} ${outcomeLabels[status].toLowerCase()}`
                    : null;
                })
                .filter(Boolean)
                .join(" · ")}
            </p>
          </CardHeader>
          <CardContent>
            <ul className="divide-y divide-[var(--border-subtle)] text-sm">
              {run.suite.map((item) => (
                <li
                  key={item.caseId}
                  className="flex flex-wrap items-center justify-between gap-3 py-2.5"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-[var(--text-primary)]">
                      {item.key}
                    </span>
                    <span className="text-[var(--text-primary)]">
                      {item.title}
                    </span>
                    <Badge variant="muted" className="text-[11px]">
                      v{item.version}
                    </Badge>
                  </div>
                  <div className="flex items-center gap-2.5">
                    <StatusBadge status={outcomeToBadgeStatus(item.status)} />
                    <Button variant="ghost" size="sm" asChild title="View run evidence">
                      <Link
                        href={`/projects/${projectId}/runs/${item.runId}#${encodeURIComponent(item.key)}`}
                      >
                        <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                        Evidence
                      </Link>
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function ResultCase({
  item,
  runId,
  expanded,
  highlighted,
  onToggle,
  input,
  expected,
  category,
  editUrl,
  onClassify,
}: {
  item: QaResultCase;
  runId: string;
  expanded: boolean;
  highlighted: boolean;
  onToggle: () => void;
  input: string;
  expected: string;
  category?: string | undefined;
  editUrl?: string | undefined;
  onClassify?: ((value: string) => void) | undefined;
}) {
  const screenshots = workflowScreenshotPreviews(runId, item.screenshots);
  const passedAfterRetry =
    item.passedAfterRetry === true
    || (item.status === "FLAKY" && item.attempts.at(-1)?.status === "PASS");
  const passingAttempt = passedAfterRetry ? item.attempts.at(-1)?.attempt : undefined;
  const failedAttemptLogs =
    item.attemptFailureReasons && item.attemptFailureReasons.length > 0
      ? item.attemptFailureReasons
      : item.attempts
          .filter((attempt) => attempt.status !== "PASS")
          .map((attempt) => ({
            attempt: attempt.attempt,
            status: attempt.status as "FAIL" | "ERROR",
            reason:
              attempt.failureReason
              || attempt.errors.join(" | ")
              || [...attempt.actions, ...attempt.assertions]
                  .filter((step) => step.status !== "PASS")
                  .map((step) => step.detail)
                  .join(" | ")
              || "Attempt failed without additional details.",
            transient:
              attempt.transientError === true || attempt.runtime?.transientError === true,
          }));

  return (
    <div
      id={item.key}
      className={cn(
        "scroll-mt-24 overflow-hidden rounded-lg border border-l-4 border-[var(--border-subtle)] bg-[var(--surface-primary)] transition-shadow",
        outcomeRowBorder(item.status),
        highlighted && "ring-2 ring-[var(--gold-primary)]/80",
      )}
    >
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={expanded}
        className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-[var(--surface-secondary)]/40 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--primary)]"
      >
        <div className="flex min-w-0 items-center gap-2.5">
          {expanded ? (
            <ChevronDown
              className="h-4 w-4 shrink-0 text-[var(--text-secondary)]"
              aria-hidden="true"
            />
          ) : (
            <ChevronRight
              className="h-4 w-4 shrink-0 text-[var(--text-secondary)]"
              aria-hidden="true"
            />
          )}
          <span className="shrink-0 font-semibold text-[var(--text-primary)]">
            {item.key}
          </span>
          <span className="truncate text-sm text-[var(--text-primary)]">
            {item.title}
          </span>
          <Badge variant="muted" className="shrink-0 text-[11px]">
            v{item.version}
          </Badge>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {passedAfterRetry && (
            <Badge variant="gold" className="text-[11px]">
              Passed after retry{passingAttempt ? ` · Attempt ${passingAttempt}` : ""}
            </Badge>
          )}
          {category && (
            <Badge variant="gold" className="text-[11px]">
              {category}
            </Badge>
          )}
          {screenshots.length > 0 && (
            <span
              className="inline-flex items-center gap-1 text-xs text-[var(--text-muted)]"
              title={`${screenshots.length} screenshot${screenshots.length === 1 ? "" : "s"}`}
            >
              <Camera className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="tabular-nums">{screenshots.length}</span>
            </span>
          )}
          <StatusBadge status={outcomeToBadgeStatus(item.status)} />
        </div>
      </button>

      {expanded && (
        <div className="space-y-4 border-t border-[var(--border-subtle)] px-4 py-4 text-sm">
          <dl className="grid gap-3 md:grid-cols-3">
            <div className="rounded-md border border-[var(--border-subtle)]/70 bg-[var(--surface-secondary)]/25 p-3">
              <dt className="text-xs font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
                Test Input
              </dt>
              <dd className="mt-1 whitespace-pre-wrap break-words text-[var(--text-primary)]">
                {input ? formatCredentialsForDisplay(input) : "No test data supplied."}
              </dd>
            </div>
            <div className="rounded-md border border-[var(--border-subtle)]/70 bg-[var(--surface-secondary)]/25 p-3">
              <dt className="text-xs font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
                Expected Result
              </dt>
              <dd className="mt-1 whitespace-pre-wrap break-words text-[var(--text-primary)]">
                {formatCredentialsForDisplay(expected)}
              </dd>
            </div>
            <div className="rounded-md border border-[var(--border-subtle)]/70 bg-[var(--surface-secondary)]/25 p-3">
              <dt className="text-xs font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
                Actual Result
              </dt>
              <dd className="mt-1 whitespace-pre-wrap break-words text-[var(--text-primary)]">
                {formatCredentialsForDisplay(item.actualResult)}
              </dd>
            </div>
          </dl>

          {item.remarks && (
            <p className="rounded-md border border-[var(--border-subtle)]/70 bg-[var(--surface-secondary)]/20 px-3 py-2 text-xs text-[var(--text-secondary)]">
              {formatCredentialsForDisplay(item.remarks)}
            </p>
          )}

          {failedAttemptLogs.length > 0 && (
            <div className="space-y-1.5 rounded-lg border border-amber-500/35 bg-amber-500/[0.06] p-3 text-xs">
              <p className="font-semibold text-[var(--text-primary)]">
                {passedAfterRetry
                  ? "Passed After Retry — Failed Attempt Reasons Logged"
                  : "Recorded Failure Reasons by Attempt"}
              </p>
              <ul className="space-y-1 text-[var(--text-secondary)]">
                {failedAttemptLogs.map((entry) => (
                  <li key={`${item.caseId}-fail-reason-${entry.attempt}`} className="break-words">
                    <span className="font-semibold text-[var(--text-primary)]">
                      Attempt {entry.attempt} ({entry.status}
                      {entry.transient ? " · Transient error" : ""}):
                    </span>{" "}
                    {formatCredentialsForDisplay(entry.reason)}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-4">
            {editUrl && (
              <Button variant="outline" size="sm" asChild>
                <Link href={editUrl}>
                  <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                  Edit
                </Link>
              </Button>
            )}
            {item.status !== "PASS" &&
              item.status !== "SKIPPED" &&
              (onClassify ? (
                <label className="flex items-center gap-2 text-xs font-medium text-[var(--text-secondary)]">
                  <span>Failure classification</span>
                  <select
                    className="rounded-md border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                    value={category ?? ""}
                    onChange={(event) => onClassify(event.target.value)}
                  >
                    <option value="" disabled>
                      Select category
                    </option>
                    {failureCategories.map((option) => (
                      <option key={option} value={option}>
                        {option}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                category && (
                  <p className="text-xs text-[var(--text-secondary)]">
                    Failure classification: <strong className="text-[var(--text-primary)]">{category}</strong>
                  </p>
                )
              ))}
          </div>

          {item.attempts.map((attempt) => {
            const attemptShots = screenshots.filter(
              (shot) => shot.attempt === attempt.attempt,
            );
            return (
              <section
                className="space-y-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/20 p-3.5"
                key={attempt.attempt}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--text-primary)]">
                    Attempt {attempt.attempt}
                  </h3>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {(attempt.transientError || attempt.runtime?.transientError === true) && (
                      <Badge variant="gold" className="text-[11px]">
                        Transient error · Retried
                      </Badge>
                    )}
                    {attempt.status === "PASS" && attempt.attempt > 1 && (
                      <Badge variant="emerald" className="text-[11px]">
                        Passed after retry
                      </Badge>
                    )}
                    <Badge variant="muted" className="text-[11px]">
                      {attempt.status}
                    </Badge>
                  </div>
                </div>

                {attempt.status !== "PASS" && attempt.failureReason && (
                  <p className="rounded-md border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-xs text-rose-600 dark:text-rose-300">
                    <span className="font-semibold">Fail reason:</span>{" "}
                    {formatCredentialsForDisplay(attempt.failureReason)}
                  </p>
                )}

                {(attempt.actions.length > 0 ||
                  attempt.assertions.length > 0 ||
                  attempt.errors.length > 0) && (
                  <ul className="list-inside list-disc space-y-1 text-xs text-[var(--text-primary)]">
                    {attempt.actions.map((action) => (
                      <li key={`action-${action.index}`}>{action.detail}</li>
                    ))}
                    {attempt.assertions.map((assertion) => (
                      <li key={`assertion-${assertion.index}`}>
                        {assertion.detail}
                        {assertion.validation && (
                          <dl className="ml-5 mt-1 space-y-0.5 text-[11px] text-[var(--text-secondary)]">
                            <div>Method: {assertion.validation.method}</div>
                            <div>Expected: {assertion.validation.expected}</div>
                            <div>
                              Observed:{" "}
                              {assertion.validation.observed || "No observation"}
                            </div>
                          </dl>
                        )}
                      </li>
                    ))}
                    {attempt.errors.map((entry, index) => (
                      <li
                        key={`error-${index}`}
                        className="text-rose-600 dark:text-rose-300"
                      >
                        {entry}
                      </li>
                    ))}
                  </ul>
                )}

                {attemptShots.length > 0 && (
                  <div className="pt-1">
                    <WorkflowScreenshotGallery screenshots={attemptShots} />
                  </div>
                )}

                {attempt.screenshotIssue && (
                  <p className="text-xs text-[var(--text-secondary)]">
                    {attempt.screenshotIssue}
                  </p>
                )}
              </section>
            );
          })}

          {!item.attempts.length && (
            <p className="text-xs text-[var(--text-secondary)]">
              No browser attempt was made. See the details above.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
