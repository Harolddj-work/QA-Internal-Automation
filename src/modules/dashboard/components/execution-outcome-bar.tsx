import * as React from "react";
import { cn } from "@/shared/utils/utils";

export interface ExecutionOutcomeCounts {
  passed: number;
  failed: number;
  flaky: number;
  cannotRun: number;
}

export interface ExecutionOutcomeBarProps {
  counts: ExecutionOutcomeCounts;
  className?: string;
}

interface OutcomeSegment {
  key: keyof ExecutionOutcomeCounts;
  label: string;
  count: number;
  barClass: string;
  dotClass: string;
  textClass: string;
}

/**
 * Pure CSS/token horizontal segmented bar visualizing real execution outcomes
 * across accessible runs in both Dark and Light modes.
 */
export function ExecutionOutcomeBar({
  counts,
  className,
}: ExecutionOutcomeBarProps) {
  const total =
    counts.passed + counts.failed + counts.flaky + counts.cannotRun;

  const segments: OutcomeSegment[] = [
    {
      key: "passed",
      label: "Passed",
      count: counts.passed,
      barClass: "bg-[var(--status-pass-fg)]",
      dotClass: "bg-[var(--status-pass-fg)]",
      textClass: "text-[var(--status-pass-fg)]",
    },
    {
      key: "failed",
      label: "Failed",
      count: counts.failed,
      barClass: "bg-[var(--status-fail-fg)]",
      dotClass: "bg-[var(--status-fail-fg)]",
      textClass: "text-[var(--status-fail-fg)]",
    },
    {
      key: "flaky",
      label: "Flaky",
      count: counts.flaky,
      barClass: "bg-[var(--status-flaky-fg)]",
      dotClass: "bg-[var(--status-flaky-fg)]",
      textClass: "text-[var(--status-flaky-fg)]",
    },
    {
      key: "cannotRun",
      label: "Unable to Run",
      count: counts.cannotRun,
      barClass: "bg-[var(--status-cannot-run-fg)]",
      dotClass: "bg-[var(--status-cannot-run-fg)]",
      textClass: "text-[var(--status-cannot-run-fg)]",
    },
  ];

  const passRate =
    total > 0 ? Math.round((counts.passed / total) * 100) : null;

  return (
    <div className={cn("space-y-3", className)}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-xs font-medium text-[var(--text-secondary)]">
          Outcome breakdown across recent completed runs
        </p>
        {passRate !== null ? (
          <p className="text-xs font-semibold tabular-nums text-[var(--text-primary)]">
            {passRate}% pass rate · {total.toLocaleString()} total case results
          </p>
        ) : (
          <p className="text-xs text-[var(--text-muted)]">
            No completed case results yet
          </p>
        )}
      </div>

      {/* Segmented Bar */}
      <div
        role="img"
        aria-label={
          total > 0
            ? `Execution outcomes: ${counts.passed} passed, ${counts.failed} failed, ${counts.flaky} flaky, ${counts.cannotRun} unable to run`
            : "No execution outcomes recorded yet"
        }
        className="flex h-2.5 w-full overflow-hidden rounded-full bg-[var(--surface-secondary)]"
      >
        {total > 0
          ? segments
              .filter((segment) => segment.count > 0)
              .map((segment) => (
                <div
                  key={segment.key}
                  style={{ width: `${(segment.count / total) * 100}%` }}
                  className={cn(
                    "h-full transition-[width] duration-300",
                    segment.barClass,
                  )}
                  title={`${segment.label}: ${segment.count.toLocaleString()}`}
                />
              ))
          : null}
      </div>

      {/* Compact Legend */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {segments.map((segment) => {
          const pct =
            total > 0 ? Math.round((segment.count / total) * 100) : 0;
          return (
            <div
              key={segment.key}
              className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)]/70 bg-[var(--surface-secondary)]/30 px-2.5 py-1.5"
            >
              <span className="flex min-w-0 items-center gap-1.5 text-xs text-[var(--text-secondary)]">
                <span
                  aria-hidden="true"
                  className={cn("h-2 w-2 shrink-0 rounded-full", segment.dotClass)}
                />
                <span className="truncate">{segment.label}</span>
              </span>
              <span
                className={cn(
                  "shrink-0 text-xs font-semibold tabular-nums",
                  segment.count > 0
                    ? segment.textClass
                    : "text-[var(--text-muted)]",
                )}
              >
                {segment.count.toLocaleString()}
                {total > 0 ? (
                  <span className="ml-1 font-normal text-[var(--text-muted)]">
                    ({pct}%)
                  </span>
                ) : null}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
