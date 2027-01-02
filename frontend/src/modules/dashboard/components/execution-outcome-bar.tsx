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
  strokeVar: string;
  dotClass: string;
  textClass: string;
}

const DONUT_RADIUS = 58;
const DONUT_CIRCUMFERENCE = 2 * Math.PI * DONUT_RADIUS;

/**
 * Accessible native SVG donut chart visualizing real test case outcomes across
 * the latest 25 completed runs (or fewer when fewer are available) in both
 * Dark and Light modes. Keeps all four outcome categories strictly distinct.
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
      strokeVar: "var(--status-pass-fg)",
      dotClass: "bg-[var(--status-pass-fg)]",
      textClass: "text-[var(--status-pass-fg)]",
    },
    {
      key: "failed",
      label: "Failed",
      count: counts.failed,
      strokeVar: "var(--status-fail-fg)",
      dotClass: "bg-[var(--status-fail-fg)]",
      textClass: "text-[var(--status-fail-fg)]",
    },
    {
      key: "flaky",
      label: "Flaky",
      count: counts.flaky,
      strokeVar: "var(--status-flaky-fg)",
      dotClass: "bg-[var(--status-flaky-fg)]",
      textClass: "text-[var(--status-flaky-fg)]",
    },
    {
      key: "cannotRun",
      label: "Unable to Run",
      count: counts.cannotRun,
      strokeVar: "var(--status-cannot-run-fg)",
      dotClass: "bg-[var(--status-cannot-run-fg)]",
      textClass: "text-[var(--status-cannot-run-fg)]",
    },
  ];

  const passRate =
    total > 0 ? Math.round((counts.passed / total) * 100) : null;

  // Pre-compute cumulative arc offsets for SVG stroke-dasharray segments.
  const arcData = segments.reduce<
    Array<OutcomeSegment & { length: number; offset: number }>
  >((acc, segment) => {
    if (total <= 0 || segment.count <= 0) return acc;
    const prevUsed = acc.reduce((sum, item) => sum + item.length, 0);
    const length = (segment.count / total) * DONUT_CIRCUMFERENCE;
    acc.push({
      ...segment,
      length,
      offset: -prevUsed,
    });
    return acc;
  }, []);

  return (
    <div
      className={cn(
        "flex flex-col gap-5 sm:flex-row sm:items-center sm:gap-6",
        className,
      )}
    >
      {/* Responsive SVG Donut */}
      <div className="relative mx-auto flex h-40 w-40 shrink-0 items-center justify-center sm:mx-0">
        <svg
          viewBox="0 0 160 160"
          className="h-full w-full -rotate-90"
          role="img"
          aria-label={
            total > 0
              ? `Execution outcomes across latest completed runs: ${passRate}% pass rate (${counts.passed} passed, ${counts.failed} failed, ${counts.flaky} flaky, ${counts.cannotRun} unable to run)`
              : "No execution data recorded yet"
          }
        >
          {/* Base track */}
          <circle
            cx="80"
            cy="80"
            r={DONUT_RADIUS}
            fill="none"
            stroke="var(--surface-secondary)"
            strokeWidth="15"
          />

          {/* Outcome arcs */}
          {arcData.map((arc, index) => (
            <circle
              key={arc.key}
              cx="80"
              cy="80"
              r={DONUT_RADIUS}
              fill="none"
              stroke={arc.strokeVar}
              strokeWidth="15"
              strokeDasharray={`${arc.length} ${DONUT_CIRCUMFERENCE - arc.length}`}
              strokeDashoffset={arc.offset}
              strokeLinecap="butt"
              style={{ animationDelay: `${index * 60}ms` }}
              className="dashboard-donut-arc"
            >
              <title>
                {`${arc.label}: ${arc.count.toLocaleString()} (${Math.round((arc.count / total) * 100)}%)`}
              </title>
            </circle>
          ))}
        </svg>

        {/* Central Pass Rate / Empty Label */}
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
          {passRate !== null ? (
            <>
              <span className="text-2xl font-bold tracking-tight tabular-nums text-[var(--text-primary)]">
                {passRate}%
              </span>
              <span className="text-[11px] font-medium text-[var(--text-muted)]">
                Pass rate
              </span>
            </>
          ) : (
            <>
              <span className="text-lg font-semibold text-[var(--text-muted)]">
                —
              </span>
              <span className="px-3 text-[11px] leading-tight text-[var(--text-muted)]">
                No execution data
              </span>
            </>
          )}
        </div>
      </div>

      {/* Outcome Legend */}
      <div className="min-w-0 flex-1 space-y-2.5">
        <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[var(--border-subtle)]/70 pb-2">
          <span className="text-xs font-medium text-[var(--text-secondary)]">
            {total > 0
              ? `${total.toLocaleString()} case ${total === 1 ? "result" : "results"}`
              : "No execution data"}
          </span>
          <span className="text-[11px] text-[var(--text-muted)]">
            Latest 25 completed runs (or fewer)
          </span>
        </div>

        <ul className="divide-y divide-[var(--border-subtle)]/50">
          {segments.map((segment) => {
            const pct =
              total > 0 ? Math.round((segment.count / total) * 100) : null;
            return (
              <li
                key={segment.key}
                className="flex items-center justify-between gap-3 py-1.5 text-xs"
              >
                <span className="flex min-w-0 items-center gap-2 text-[var(--text-secondary)]">
                  <span
                    aria-hidden="true"
                    className={cn(
                      "h-2.5 w-2.5 shrink-0 rounded-full",
                      segment.dotClass,
                    )}
                  />
                  <span className="truncate font-medium text-[var(--text-primary)]">
                    {segment.label}
                  </span>
                </span>
                <span className="flex shrink-0 items-baseline gap-2 tabular-nums">
                  <span
                    className={cn(
                      "font-semibold",
                      segment.count > 0
                        ? segment.textClass
                        : "text-[var(--text-muted)]",
                    )}
                  >
                    {segment.count.toLocaleString()}
                  </span>
                  <span className="w-9 text-right text-[11px] text-[var(--text-muted)]">
                    {pct !== null ? `${pct}%` : "—"}
                  </span>
                </span>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
