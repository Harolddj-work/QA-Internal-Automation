"use client";

import type { ReactNode } from "react";
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  FileText,
  HelpCircle,
  Info,
} from "lucide-react";
import type { OutcomeStatus } from "../../../../apps/worker/src/qa/contracts";
import type { FriendlyCaseSummary } from "@/modules/automation/services/case-summary-formatter";
import { cn } from "@/shared/utils/utils";

interface FriendlyCaseSummaryCardProps {
  status: OutcomeStatus;
  summary: FriendlyCaseSummary;
  showDetailedReport: boolean;
  onToggleDetailedReport: () => void;
  maskText?: (text: string) => string;
  /** Optional detailed technical report rendered only when expanded. */
  detailedReport?: ReactNode;
  compact?: boolean;
}

function toneClasses(status: OutcomeStatus): {
  container: string;
  heading: string;
  icon: typeof AlertCircle;
} {
  switch (status) {
    case "PASS":
      return {
        container:
          "border-[var(--status-pass-border)] bg-[var(--status-pass-bg)]/50",
        heading: "text-[var(--status-pass-fg)]",
        icon: CheckCircle2,
      };
    case "FAIL":
    case "ERROR":
      return {
        container:
          "border-[var(--status-fail-border)] bg-[var(--status-fail-bg)]/55",
        heading: "text-[var(--status-fail-fg)]",
        icon: AlertCircle,
      };
    case "BLOCKED":
      return {
        container:
          "border-[var(--status-blocked-border)] bg-[var(--status-blocked-bg)]/55",
        heading: "text-[var(--status-blocked-fg)]",
        icon: HelpCircle,
      };
    case "FLAKY":
      return {
        container:
          "border-[var(--status-flaky-border)] bg-[var(--status-flaky-bg)]/55",
        heading: "text-[var(--status-flaky-fg)]",
        icon: AlertCircle,
      };
    default:
      return {
        container:
          "border-[var(--border-subtle)] bg-[var(--surface-secondary)]/30",
        heading: "text-[var(--text-secondary)]",
        icon: Info,
      };
  }
}

export function FriendlyCaseSummaryCard({
  status,
  summary,
  showDetailedReport,
  onToggleDetailedReport,
  maskText = (value) => value,
  detailedReport,
  compact = false,
}: FriendlyCaseSummaryCardProps) {
  const tone = toneClasses(status);
  const Icon = tone.icon;

  return (
    <div className="space-y-3">
      <div
        role="note"
        aria-label="User-friendly test summary"
        className={cn(
          "rounded-lg border",
          compact ? "px-3 py-2.5 text-xs" : "px-3.5 py-3 text-sm",
          tone.container,
        )}
      >
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="flex min-w-0 items-start gap-2">
            <Icon
              className={cn(
                "mt-0.5 shrink-0",
                compact ? "h-3.5 w-3.5" : "h-4 w-4",
                tone.heading,
              )}
              aria-hidden="true"
            />
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={cn(
                    "text-[11px] font-semibold uppercase tracking-wide",
                    tone.heading,
                  )}
                >
                  {summary.heading}
                </span>
                {summary.meta && (
                  <span className="rounded bg-[var(--surface-primary)]/75 px-1.5 py-0.5 text-[11px] font-medium text-[var(--text-secondary)]">
                    {summary.meta}
                  </span>
                )}
              </div>
              <p className="font-medium leading-snug text-[var(--text-primary)]">
                {maskText(summary.headline)}
              </p>
            </div>
          </div>

          {summary.hasDetailedReport && (
            <button
              type="button"
              onClick={onToggleDetailedReport}
              aria-expanded={showDetailedReport}
              className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] shadow-2xs transition-colors hover:bg-[var(--surface-secondary)]"
            >
              <FileText className="h-3 w-3 opacity-75" aria-hidden="true" />
              <span>
                {showDetailedReport
                  ? "Hide detailed report"
                  : "Show detailed report"}
              </span>
              {showDetailedReport ? (
                <ChevronDown className="h-3 w-3 opacity-75" aria-hidden="true" />
              ) : (
                <ChevronRight className="h-3 w-3 opacity-75" aria-hidden="true" />
              )}
            </button>
          )}
        </div>

        {summary.highlights.length > 0 && (
          <div className="mt-2.5 border-t border-[var(--border-subtle)]/60 pt-2">
            <p className="text-[11px] font-semibold text-[var(--text-secondary)]">
              {status === "BLOCKED" ? "What to clarify or update:" : "Key details:"}
            </p>
            <ul className="mt-1 list-disc space-y-1 pl-4 text-xs leading-relaxed text-[var(--text-primary)]">
              {summary.highlights.map((point, idx) => (
                <li key={idx} className="break-words">
                  {maskText(point)}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      {showDetailedReport && detailedReport}
    </div>
  );
}
