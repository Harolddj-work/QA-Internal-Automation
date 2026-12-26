"use client";

import * as React from "react";
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  Clock,
  LoaderCircle,
  Maximize2,
  Minus,
  RotateCcw,
  Terminal,
  X,
} from "lucide-react";
import { Badge, StatusBadge } from "@/shared/components/ui/badge";
import { Button, IconButton } from "@/shared/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/shared/components/ui/dialog";
import { Progress } from "@/shared/components/ui/progress";
import { CancelRunButton } from "@/modules/automation/components/cancel-run-button";
import type {
  AutomationProgressPhase,
  AutomationProgressSnapshot,
} from "@/modules/automation/services/automation-service";

export interface AutomationProgressModalProps {
  fileName: string | null;
  progress: AutomationProgressSnapshot | null;
  totalCasesOverride?: number;
  interactionId: string;
  onCancelled: () => void;
  /**
   * When true (e.g. while a 2FA challenge modal is active), hide the panel
   * visually without unmounting it so elapsed time, logs, and panel mode
   * persist across interruptions.
   */
  suspended?: boolean;
}

const PHASES: Array<{
  key: Exclude<AutomationProgressPhase, "completed">;
  label: string;
}> = [
  { key: "pipeline", label: "Pipeline" },
  { key: "conversion", label: "Preparation" },
  { key: "execution", label: "Execution" },
  { key: "writeback", label: "Writeback" },
];

const PHASE_ORDER: Record<AutomationProgressPhase, number> = {
  pipeline: 0,
  conversion: 1,
  execution: 2,
  writeback: 3,
  completed: 4,
};

function formatElapsed(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

interface LogEntry {
  at: string;
  text: string;
}

/**
 * Modern floating automation progress panel.
 * Supports Minimize and Close (with confirmation dialog that hides the panel
 * into a persistent reopen pill while keeping backend execution uninterrupted).
 */
export function AutomationProgressModal({
  fileName,
  progress,
  totalCasesOverride,
  interactionId,
  onCancelled,
  suspended = false,
}: AutomationProgressModalProps) {
  const [elapsedSeconds, setElapsedSeconds] = React.useState(0);
  const [panelMode, setPanelMode] = React.useState<"open" | "minimized" | "hidden">("open");
  const [confirmCloseOpen, setConfirmCloseOpen] = React.useState(false);
  const [logsExpanded, setLogsExpanded] = React.useState(false);
  const [logs, setLogs] = React.useState<LogEntry[]>([]);
  const lastLogRef = React.useRef<string>("");

  React.useEffect(() => {
    const startedAt = Date.now();
    const timer = window.setInterval(() => {
      setElapsedSeconds(Math.floor((Date.now() - startedAt) / 1000));
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  const currentPhase: AutomationProgressPhase = progress?.phase ?? "pipeline";
  const currentPhaseIdx = PHASE_ORDER[currentPhase] ?? 0;
  const percent = progress?.percent ?? 5;
  const activeDetail =
    progress?.detail ?? "Initializing automation run and preparing worker...";
  const phaseLabel = progress?.phaseLabel ?? "Starting";

  const totalCases = progress?.totalCases ?? totalCasesOverride ?? 0;
  const currentCaseIdx = progress?.currentCaseIndex ?? 0;
  const runningCases = currentPhase === "execution" && currentCaseIdx > 0 ? 1 : 0;
  const completedCases =
    currentPhase === "completed" || currentPhase === "writeback"
      ? totalCases
      : currentCaseIdx > 1
        ? currentCaseIdx - 1
        : 0;
  const pendingCases = Math.max(0, totalCases - completedCases - runningCases);
  const passedCases = progress?.passedCases ?? 0;
  const failedCases = progress?.failedCases ?? 0;
  const reviewCases = progress?.reviewCases ?? 0;
  const hasLiveOutcomes = passedCases > 0 || failedCases > 0 || reviewCases > 0;

  React.useEffect(() => {
    const entryText = `${phaseLabel}: ${activeDetail}`;
    if (entryText === lastLogRef.current) return;
    lastLogRef.current = entryText;
    const now = new Date();
    const stamp = `${String(now.getUTCHours()).padStart(2, "0")}:${String(now.getUTCMinutes()).padStart(2, "0")}:${String(now.getUTCSeconds()).padStart(2, "0")} UTC`;
    setLogs((prev) => [...prev.slice(-29), { at: stamp, text: entryText }]);
  }, [phaseLabel, activeDetail]);

  // Hide visually while a blocking prompt (e.g. 2FA) is open, without unmounting.
  if (suspended) {
    return null;
  }

  // Compact clickable bottom-right mini button when minimized/hidden (default while running)
  if (panelMode === "minimized" || panelMode === "hidden") {
    return (
      <button
        type="button"
        role="status"
        aria-live="polite"
        aria-label={`Open automation progress panel (${percent}% complete)`}
        onClick={() => setPanelMode("open")}
        className="fixed bottom-4 right-4 z-50 flex cursor-pointer items-center gap-2.5 rounded-full border border-[var(--nav-active-border)] bg-[var(--surface-elevated)] px-3.5 py-2 text-left shadow-xl transition-all hover:scale-[1.02] hover:border-[var(--primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
      >
        <LoaderCircle
          className="h-4 w-4 shrink-0 animate-spin text-[var(--primary)]"
          aria-hidden="true"
        />
        <span className="text-xs font-semibold tabular-nums text-[var(--text-primary)]">
          Running · {percent}%
        </span>
        {hasLiveOutcomes ? (
          <span className="hidden items-center gap-1.5 text-[11px] font-medium tabular-nums sm:inline-flex">
            {passedCases > 0 ? (
              <span className="text-[var(--status-pass-fg)]">{passedCases} pass</span>
            ) : null}
            {failedCases > 0 ? (
              <span className="text-[var(--status-fail-fg)]">{failedCases} fail</span>
            ) : null}
            {reviewCases > 0 ? (
              <span className="text-[var(--status-flaky-fg)]">{reviewCases} review</span>
            ) : null}
          </span>
        ) : null}
        <span className="hidden text-[11px] tabular-nums text-[var(--text-muted)] sm:inline">
          {formatElapsed(elapsedSeconds)}
        </span>
        <Maximize2
          className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]"
          aria-hidden="true"
        />
      </button>
    );
  }

  return (
    <>
      <aside
        role="status"
        aria-live="polite"
        aria-label="Running automation progress"
        className="fixed bottom-4 right-4 z-50 w-[calc(100vw-2rem)] max-w-md overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--surface-secondary)]/45 px-4 py-3">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge status="RUNNING" />
              {progress?.retrying ? (
                <Badge variant="gold" className="text-[11px]">
                  <RotateCcw className="mr-1 h-3 w-3" aria-hidden="true" />
                  Retry {progress.currentAttempt ?? 2}/{progress.maxAttempts ?? 3}
                </Badge>
              ) : null}
              <Badge variant="muted" className="font-mono text-[11px]">
                <Clock className="mr-1 h-3 w-3" aria-hidden="true" />
                {formatElapsed(elapsedSeconds)}
              </Badge>
            </div>
            <p className="truncate text-xs font-medium text-[var(--text-secondary)]">
              {fileName || "Automated browser test run"}
            </p>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            <IconButton
              size="icon-sm"
              variant="ghost"
              aria-label="Minimize progress panel"
              onClick={() => setPanelMode("minimized")}
              className="h-7 w-7 rounded-lg"
            >
              <Minus className="h-3.5 w-3.5" aria-hidden="true" />
            </IconButton>
            <IconButton
              size="icon-sm"
              variant="ghost"
              aria-label="Close progress panel"
              onClick={() => setConfirmCloseOpen(true)}
              className="h-7 w-7 rounded-lg"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </IconButton>
          </div>
        </div>

        {/* Body */}
        <div className="space-y-4 p-4">
          {/* Progress Bar + Activity */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-[var(--text-primary)]">
                {phaseLabel}
              </span>
              <span className="font-mono font-semibold text-[var(--primary)]">
                {percent}%
              </span>
            </div>
            <Progress value={percent} />
            <p className="break-words text-xs text-[var(--text-secondary)]">
              {activeDetail}
            </p>
            {progress?.retrying ? (
              <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-[var(--text-primary)]">
                <p className="flex items-center gap-1.5 font-semibold text-amber-600 dark:text-amber-300">
                  <RotateCcw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  Automatic retry in progress
                  {progress.currentAttempt && progress.maxAttempts
                    ? ` (Attempt ${progress.currentAttempt} of ${progress.maxAttempts})`
                    : ""}
                </p>
                {progress.retryReason ? (
                  <p className="mt-1 break-words text-[11px] text-[var(--text-secondary)]">
                    Previous attempt reason: {progress.retryReason}
                  </p>
                ) : null}
              </div>
            ) : null}
          </div>

          {/* Case Counters */}
          {totalCases > 0 ? (
            <dl className="grid grid-cols-4 gap-2 text-center">
              <div className="rounded-lg border border-[var(--border-subtle)]/70 bg-[var(--surface-secondary)]/30 px-2 py-1.5">
                <dt className="text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                  Total
                </dt>
                <dd className="text-sm font-semibold tabular-nums text-[var(--text-primary)]">
                  {totalCases}
                </dd>
              </div>
              <div className="rounded-lg border border-[var(--border-subtle)]/70 bg-[var(--surface-secondary)]/30 px-2 py-1.5">
                <dt className="text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                  Done
                </dt>
                <dd className="text-sm font-semibold tabular-nums text-[var(--status-pass-fg)]">
                  {completedCases}
                </dd>
              </div>
              <div className="rounded-lg border border-[var(--border-subtle)]/70 bg-[var(--surface-secondary)]/30 px-2 py-1.5">
                <dt className="text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                  Running
                </dt>
                <dd className="text-sm font-semibold tabular-nums text-[var(--status-running-fg)]">
                  {runningCases}
                </dd>
              </div>
              <div className="rounded-lg border border-[var(--border-subtle)]/70 bg-[var(--surface-secondary)]/30 px-2 py-1.5">
                <dt className="text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                  Pending
                </dt>
                <dd className="text-sm font-semibold tabular-nums text-[var(--text-secondary)]">
                  {pendingCases}
                </dd>
              </div>
            </dl>
          ) : null}

          {/* Live Pass / Fail / Review Breakdown */}
          {hasLiveOutcomes ? (
            <div
              className="flex flex-wrap items-center gap-1.5"
              aria-label="Live case outcomes"
            >
              <Badge
                variant="muted"
                className="border-[var(--status-pass-border)] bg-[var(--status-pass-bg)] text-[11px] tabular-nums text-[var(--status-pass-fg)]"
              >
                {passedCases} Passed
              </Badge>
              <Badge
                variant="muted"
                className="border-[var(--status-fail-border)] bg-[var(--status-fail-bg)] text-[11px] tabular-nums text-[var(--status-fail-fg)]"
              >
                {failedCases} Failed
              </Badge>
              {reviewCases > 0 ? (
                <Badge
                  variant="muted"
                  className="border-[var(--status-flaky-border)] bg-[var(--status-flaky-bg)] text-[11px] tabular-nums text-[var(--status-flaky-fg)]"
                >
                  {reviewCases} Review
                </Badge>
              ) : null}
            </div>
          ) : null}

          {/* Compact Phase Steps */}
          <ol className="grid grid-cols-4 gap-1.5">
            {PHASES.map((phase, idx) => {
              const isDone = currentPhaseIdx > idx;
              const isActive = currentPhaseIdx === idx;
              return (
                <li
                  key={phase.key}
                  className="flex flex-col items-center gap-1 rounded-lg border border-[var(--border-subtle)]/60 bg-[var(--surface-secondary)]/20 px-1.5 py-2 text-center"
                >
                  {isDone ? (
                    <CheckCircle2
                      className="h-3.5 w-3.5 text-[var(--status-pass-fg)]"
                      aria-hidden="true"
                    />
                  ) : isActive ? (
                    <LoaderCircle
                      className="h-3.5 w-3.5 animate-spin text-[var(--primary)]"
                      aria-hidden="true"
                    />
                  ) : (
                    <Circle
                      className="h-3.5 w-3.5 text-[var(--text-muted)]/50"
                      aria-hidden="true"
                    />
                  )}
                  <span
                    className={`text-[10px] font-medium ${
                      isDone || isActive
                        ? "text-[var(--text-primary)]"
                        : "text-[var(--text-muted)]"
                    }`}
                  >
                    {phase.label}
                  </span>
                </li>
              );
            })}
          </ol>

          {/* Expandable Execution Log */}
          <div className="border-t border-[var(--border-subtle)]/70 pt-2.5">
            <button
              type="button"
              aria-expanded={logsExpanded}
              onClick={() => setLogsExpanded((prev) => !prev)}
              className="flex w-full cursor-pointer items-center justify-between text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              <span className="inline-flex items-center gap-1.5">
                <Terminal className="h-3.5 w-3.5" aria-hidden="true" />
                Execution Log ({logs.length})
              </span>
              {logsExpanded ? (
                <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
              )}
            </button>
            {logsExpanded ? (
              <ul className="qa-scrollbar mt-2 max-h-32 space-y-1 overflow-y-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-deep)]/60 p-2 font-mono text-[11px] text-[var(--text-secondary)]">
                {logs.map((entry, idx) => (
                  <li key={`${entry.at}-${idx}`} className="break-words">
                    <span className="text-[var(--text-muted)]">[{entry.at}]</span>{" "}
                    {entry.text}
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        </div>
        <div className="flex justify-end border-t border-[var(--border-subtle)] px-4 py-3">
          <CancelRunButton target={{ interactionId }} onCancelled={onCancelled} />
        </div>
      </aside>

      {/* Close Confirmation Dialog — Hides UI Only, Never Stops Automation */}
      <Dialog open={confirmCloseOpen} onOpenChange={setConfirmCloseOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Hide Automation Progress?</DialogTitle>
            <DialogDescription>
              Automation is still running. Closing this panel will hide the
              progress window, but the automation will continue in the
              background.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setConfirmCloseOpen(false)}
            >
              Return
            </Button>
            <Button
              type="button"
              onClick={() => {
                setConfirmCloseOpen(false);
                setPanelMode("hidden");
              }}
            >
              Continue
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
