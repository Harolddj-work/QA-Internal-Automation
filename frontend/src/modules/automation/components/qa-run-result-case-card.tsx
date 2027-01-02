"use client";

import { Camera, ChevronDown, ChevronRight } from "lucide-react";
import { Badge, StatusBadge } from "@/shared/components/ui/badge";
import { ApiValidationBadge } from "@/modules/automation/components/api-validation-result-view";
import { workflowScreenshotPreviews } from "@/shared/qa/workflow-results";
import { cn } from "@/shared/utils/utils";
import type {
  FailureCategory,
  FailureClassificationOverrideRecord,
  QaResultCase,
  QaVerdictOverride,
  QaVerdictOverrideStatus,
} from "@/shared/qa/qa-workflow";
import { outcomeRowBorder, outcomeToBadgeStatus } from "./qa-run-status-helpers";
import { ResultCaseBody } from "./qa-run-result-case-body";

export function ResultCase({
  item,
  runId,
  expanded,
  highlighted,
  onToggle,
  input,
  expected,
  effectiveCategory,
  manualCategory,
  overrideRecord,
  canClassify,
  certified,
  category,
  override,
  editUrl,
  onClassify,
  onResetClassification,
  onOverride,
  onClearOverride,
}: {
  item: QaResultCase;
  runId: string;
  expanded: boolean;
  highlighted: boolean;
  onToggle: () => void;
  input: string;
  expected: string;
  effectiveCategory?: string | undefined;
  manualCategory?: string | undefined;
  overrideRecord?: FailureClassificationOverrideRecord | undefined;
  canClassify: boolean;
  certified: boolean;
  category?: string | undefined;
  override?: QaVerdictOverride | undefined;
  editUrl?: string | undefined;
  onClassify: (category: FailureCategory, reason: string) => Promise<void>;
  onResetClassification: (reason: string) => Promise<void>;
  onOverride?: ((overrideStatus: QaVerdictOverrideStatus, reason: string) => Promise<void>) | undefined;
  onClearOverride?: (() => Promise<void>) | undefined;
}) {
  const screenshots = workflowScreenshotPreviews(runId, item.screenshots);
  const passedAfterRetry =
    item.passedAfterRetry === true
    || (item.status === "FLAKY" && item.attempts.at(-1)?.status === "PASS");
  const passingAttempt = passedAfterRetry ? item.attempts.at(-1)?.attempt : undefined;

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
        className="flex w-full flex-wrap items-center justify-between gap-x-3 gap-y-2 px-4 py-3 text-left transition-colors hover:bg-[var(--surface-secondary)]/40 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--primary)]"
      >
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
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
          <span className="min-w-0 truncate text-sm text-[var(--text-primary)]">
            {item.title}
          </span>
          <Badge variant="muted" className="shrink-0 text-[11px]">
            v{item.version}
          </Badge>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {item.apiValidation?.enabled && (
            <ApiValidationBadge result={item.apiValidation} compact />
          )}
          {passedAfterRetry && (
            <Badge variant="gold" className="text-[11px]">
              Passed after retry{passingAttempt ? ` · Attempt ${passingAttempt}` : ""}
            </Badge>
          )}
          {override && (
            <Badge variant="default" className="text-[11px]">
              Overridden
            </Badge>
          )}
          {effectiveCategory && (
            <Badge variant="gold" className="text-[11px]">
              {effectiveCategory}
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
        <ResultCaseBody
          item={item}
          runId={runId}
          input={input}
          expected={expected}
          manualCategory={manualCategory}
          overrideRecord={overrideRecord}
          canClassify={canClassify}
          certified={certified}
          category={category}
          override={override}
          editUrl={editUrl}
          onClassify={onClassify}
          onResetClassification={onResetClassification}
          onOverride={onOverride}
          onClearOverride={onClearOverride}
          borderedTop
        />
      )}
    </div>
  );
}

