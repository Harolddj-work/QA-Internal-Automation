"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  KeyRound,
  Lock,
  Pencil,
  ShieldAlert,
  Terminal,
} from "lucide-react";
import { Badge, StatusBadge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import { WorkflowScreenshotGallery } from "@/shared/components/ui/workflow-screenshot-gallery";
import { ApiValidationDetailsCard } from "@/modules/automation/components/api-validation-result-view";
import { FriendlyCaseSummaryCard } from "@/modules/automation/components/friendly-case-summary";
import { formatFriendlyCaseSummary } from "@/modules/automation/services/case-summary-formatter";
import { isClassifiableFailureStatus } from "@/modules/automation/services/failure-classification";
import { formatMissingEvidenceField } from "@/modules/automation/services/failure-evidence";
import {
  buildTurnValidationSummary,
  summarizeAttemptValidationCategories,
  validationStatusBadgeClass,
} from "@/modules/automation/services/turn-validation-view";
import { formatCredentialsForDisplay } from "@/infrastructure/security/qa-credentials";
import { workflowScreenshotPreviews } from "@/shared/qa/workflow-results";
import { cn } from "@/shared/utils/utils";
import { conversationTurnLabels } from "@qa/backend/contracts/qa/contracts";
import {
  outcomeLabels,
  type FailureCategory,
  type FailureClassificationOverrideRecord,
  type QaResultCase,
  type QaVerdictOverride,
  type QaVerdictOverrideStatus,
} from "@/shared/qa/qa-workflow";
import { outcomeToBadgeStatus } from "./qa-run-status-helpers";
import { FailureClassificationPanel } from "./failure-classification-panel";
import { QaVerdictOverridePanel } from "./qa-verdict-override-panel";

export function ResultCaseBody({
  item,
  runId,
  input,
  expected,
  manualCategory,
  overrideRecord,
  canClassify,
  certified,
  editUrl,
  onClassify,
  onResetClassification,
  category,
  override,
  onOverride,
  onClearOverride,
  borderedTop = false,
}: {
  item: QaResultCase;
  runId: string;
  input: string;
  expected: string;
  manualCategory?: string | undefined;
  overrideRecord?: FailureClassificationOverrideRecord | undefined;
  canClassify: boolean;
  certified: boolean;
  editUrl?: string | undefined;
  onClassify: (category: FailureCategory, reason: string) => Promise<void>;
  onResetClassification: (reason: string) => Promise<void>;
  category?: string | undefined;
  override?: QaVerdictOverride | undefined;
  onOverride?: ((overrideStatus: QaVerdictOverrideStatus, reason: string) => Promise<void>) | undefined;
  onClearOverride?: (() => Promise<void>) | undefined;
  borderedTop?: boolean;
}) {
  const screenshots = workflowScreenshotPreviews(runId, item.screenshots);
  const conversationAttempts = item.attempts.filter((attempt) => attempt.turns?.length);
  const baseFriendlySummary = formatFriendlyCaseSummary(item);
  const friendlySummary =
    isClassifiableFailureStatus(item.status) && !baseFriendlySummary.hasDetailedReport
      ? { ...baseFriendlySummary, hasDetailedReport: true }
      : baseFriendlySummary;
  const [showDetailedReport, setShowDetailedReport] = useState(false);
  const passedAfterRetry =
    item.passedAfterRetry === true
    || (item.status === "FLAKY" && item.attempts.at(-1)?.status === "PASS");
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
      className={cn(
        "space-y-4 px-4 py-4 text-sm",
        borderedTop && "border-t border-[var(--border-subtle)]",
      )}
    >
      <FriendlyCaseSummaryCard
        status={item.status}
        summary={friendlySummary}
        showDetailedReport={showDetailedReport}
        onToggleDetailedReport={() => setShowDetailedReport((prev) => !prev)}
        maskText={(text) => formatCredentialsForDisplay(text)}
        detailedReport={
          <div className="space-y-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/20 p-3.5 text-xs">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
              Detailed Technical Report
            </p>
            {item.actualResult && item.actualResult.trim() !== friendlySummary.friendlyActual.trim() && (
              <div className="space-y-1">
                <p className="font-semibold text-[var(--text-primary)]">Raw actual result</p>
                <p className="whitespace-pre-wrap break-words text-[var(--text-secondary)]">
                  {formatCredentialsForDisplay(item.actualResult)}
                </p>
              </div>
            )}
            {item.remarks && (
              <div className="space-y-1">
                <p className="font-semibold text-[var(--text-primary)]">Technical notes &amp; diagnostics</p>
                <p className="whitespace-pre-wrap break-words text-[var(--text-secondary)]">
                  {formatCredentialsForDisplay(item.remarks)}
                </p>
              </div>
            )}
            {failedAttemptLogs.length > 0 && (
              <div className="space-y-1.5 rounded-md border border-amber-500/35 bg-amber-500/[0.06] p-2.5">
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
          </div>
        }
      />

      <QaVerdictOverridePanel
        key={`${item.caseId}-${override?.updatedAt ?? "none"}`}
        caseKey={item.key}
        currentStatus={item.status}
        override={override}
        onOverride={onOverride}
        onClearOverride={onClearOverride}
      />

      {conversationAttempts.length > 0 ? (
        <section aria-label="Conversation turn log" className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--text-primary)]">
              Conversation turn log
            </h3>
            <span className="text-xs text-[var(--text-secondary)]">
              Plain-language turn-by-turn validation results
            </span>
          </div>
          {conversationAttempts.map((attempt) => {
            const attemptCategories = summarizeAttemptValidationCategories(
              attempt.turns ?? [],
              attempt.conversationTrace,
            );
            return (
            <section key={attempt.attempt} className="space-y-2.5" aria-label={`Attempt ${attempt.attempt}`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-xs font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
                  Attempt {attempt.attempt}
                </h4>
                <div
                  className="flex flex-wrap items-center gap-1.5"
                  aria-label={`Attempt ${attempt.attempt} validation categories`}
                >
                  {attemptCategories.map((cat) => (
                    <Badge
                      key={cat.key}
                      variant="muted"
                      className={cn(
                        "px-2 py-0.5 text-[10px]",
                        validationStatusBadgeClass(cat.status),
                      )}
                      title={`${cat.label}: ${cat.status}`}
                    >
                      {cat.label}: {cat.status}
                    </Badge>
                  ))}
                </div>
              </div>
              {attempt.turns?.map((turn) => {
                const validation = buildTurnValidationSummary(
                  turn,
                  attempt.conversationTrace,
                );
                const categoryPills = [
                  { key: "response", label: "Response", status: validation.response.status },
                  { key: "intent", label: "NLU", status: validation.intent.status },
                  { key: "context", label: "Context", status: validation.context.status },
                  { key: "behavior", label: "Behavior", status: validation.behavior.status },
                  { key: "flow", label: "Flow", status: validation.flow.status },
                ] as const;
                const turnTone =
                  turn.status === "PASS"
                    ? "border-l-[var(--status-pass-fg)] bg-[var(--surface-primary)]"
                    : turn.status === "FAIL" || turn.status === "ERROR"
                      ? "border-l-[var(--status-fail-fg)] bg-[var(--status-fail-bg)]/35"
                      : turn.status === "REVIEW"
                        ? "border-l-[var(--status-flaky-fg)] bg-[var(--status-flaky-bg)]/45"
                        : "border-l-[var(--border-subtle)] bg-[var(--surface-secondary)]/20";
                return (
                  <article
                    key={turn.number}
                    className={cn(
                      "space-y-2.5 rounded-md border border-l-4 border-[var(--border-subtle)] p-3",
                      turnTone,
                    )}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h5 className="font-semibold text-[var(--text-primary)]">
                        Turn {turn.number} · {conversationTurnLabels[turn.status]}
                      </h5>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge variant="muted" className="text-[11px]">
                          Method: {turn.method}
                        </Badge>
                        {turn.score !== undefined && (
                          <Badge variant="muted" className="tabular-nums text-[11px]">
                            Match: {turn.score}%
                          </Badge>
                        )}
                        {turn.appliedThresholds && (
                          <Badge variant="muted" className="tabular-nums text-[11px]">
                            Band: &lt;{turn.appliedThresholds.failThreshold}% Fail · {turn.appliedThresholds.failThreshold}–{turn.appliedThresholds.passThreshold - 1}% Review · ≥{turn.appliedThresholds.passThreshold}% Pass
                          </Badge>
                        )}
                        <Badge
                          variant={
                            turn.status === "PASS"
                              ? "emerald"
                              : turn.status === "REVIEW"
                                ? "gold"
                                : "muted"
                          }
                          className={cn(
                            "text-[11px] font-semibold",
                            (turn.status === "FAIL" || turn.status === "ERROR") &&
                              "border-[var(--status-fail-border)] bg-[var(--status-fail-bg)] text-[var(--status-fail-fg)]",
                          )}
                        >
                          {conversationTurnLabels[turn.status]}
                        </Badge>
                      </div>
                    </div>
                    <div
                      className="flex flex-wrap items-center gap-1.5"
                      aria-label={`Turn ${turn.number} validation categories`}
                    >
                      {categoryPills.map((pill) => (
                        <Badge
                          key={pill.key}
                          variant="muted"
                          className={cn(
                            "px-2 py-0.5 text-[11px]",
                            validationStatusBadgeClass(pill.status),
                          )}
                          title={`${pill.label}: ${pill.status}`}
                        >
                          <span>{pill.label}</span>
                          <span className="opacity-75">· {pill.status}</span>
                        </Badge>
                      ))}
                    </div>
                    <p className="text-sm text-[var(--text-primary)]">
                      {formatCredentialsForDisplay(turn.explanation)}
                    </p>
                    <dl className="grid gap-3 text-xs sm:grid-cols-2 lg:grid-cols-4">
                      <div className="min-w-0 rounded border border-[var(--border-subtle)]/70 bg-[var(--surface-secondary)]/25 p-2.5">
                        <dt className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]">Input</dt>
                        <dd className="mt-1 whitespace-pre-wrap break-words text-[var(--text-primary)]">
                          {formatCredentialsForDisplay(turn.input)}
                        </dd>
                      </div>
                      <div className="min-w-0 rounded border border-[var(--border-subtle)]/70 bg-[var(--surface-secondary)]/25 p-2.5">
                        <dt className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
                          Expected{turn.expected.length > 1 ? ` (${turn.expected.length} approved)` : ""}
                        </dt>
                        <dd className="mt-1">
                          <ul className="space-y-1 text-[var(--text-primary)]">
                            {turn.expected.map((answer, index) => {
                              const isMatched = Boolean(turn.matchedAnswer && turn.matchedAnswer === answer && turn.expected.length > 1);
                              return (
                                <li key={index} className="whitespace-pre-wrap break-words">
                                  {formatCredentialsForDisplay(answer)}
                                  {isMatched ? (
                                    <span className="ml-1.5 inline-block rounded bg-[var(--status-pass-bg)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--status-pass-fg)]">
                                      Matched
                                    </span>
                                  ) : null}
                                </li>
                              );
                            })}
                          </ul>
                        </dd>
                      </div>
                      <div className="min-w-0 rounded border border-[var(--border-subtle)]/70 bg-[var(--surface-secondary)]/25 p-2.5">
                        <dt className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]">Actual</dt>
                        <dd className="mt-1 whitespace-pre-wrap break-words text-[var(--text-primary)]">
                          {turn.actual === null ? "No reply captured" : formatCredentialsForDisplay(turn.actual)}
                        </dd>
                      </div>
                      <div className="min-w-0 rounded border border-[var(--border-subtle)]/70 bg-[var(--surface-secondary)]/25 p-2.5">
                        <dt className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]">Check &amp; Method</dt>
                        <dd className="mt-1 space-y-1 text-[var(--text-primary)]">
                          <div>{turn.method}</div>
                          <div className="text-[11px] text-[var(--text-secondary)]">
                            {conversationTurnLabels[turn.status]}
                            {turn.score !== undefined ? ` · Match ${turn.score}%` : ""}
                          </div>
                        </dd>
                      </div>
                    </dl>
                    <details className="rounded-md border border-[var(--border-subtle)]/70 bg-[var(--surface-secondary)]/20 px-3 py-2 text-xs">
                      <summary className="cursor-pointer select-none font-semibold text-[var(--text-primary)]">
                        Validation details
                      </summary>
                      <div className="mt-2.5 space-y-3 border-t border-[var(--border-subtle)]/60 pt-2.5">
                        {/* Separate Metrics Row: AIV-02 Match Score & AIV-03 Native NLU Confidence (opt-in Intent Score only when explicitly recorded) */}
                        <dl
                          className={cn(
                            "grid gap-2",
                            validation.intent.hasOptInIntentAlignment
                              ? "sm:grid-cols-3"
                              : "sm:grid-cols-2",
                          )}
                        >
                          <div className="rounded border border-[var(--border-subtle)]/60 bg-[var(--surface-primary)]/70 px-2.5 py-1.5">
                            <dt className="text-[10px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
                              Match Score
                            </dt>
                            <dd className="mt-0.5 font-medium tabular-nums text-[var(--text-primary)]">
                              {validation.response.matchScoreLabel}
                            </dd>
                          </div>
                          <div className="rounded border border-[var(--border-subtle)]/60 bg-[var(--surface-primary)]/70 px-2.5 py-1.5">
                            <dt className="text-[10px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
                              Native NLU Confidence
                            </dt>
                            <dd className="mt-0.5 font-medium tabular-nums text-[var(--text-primary)]">
                              {validation.intent.nativeNluConfidenceLabel}
                            </dd>
                          </div>
                          {validation.intent.hasOptInIntentAlignment && (
                            <div className="rounded border border-[var(--border-subtle)]/60 bg-[var(--surface-primary)]/70 px-2.5 py-1.5">
                              <dt className="text-[10px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
                                Intent Score (Opt-in)
                              </dt>
                              <dd className="mt-0.5 font-medium tabular-nums text-[var(--text-primary)]">
                                {validation.intent.intentScoreLabel}
                              </dd>
                            </div>
                          )}
                        </dl>

                        {/* Optional Opt-in Intent Alignment (shown only when explicitly recorded) */}
                        {validation.intent.hasOptInIntentAlignment && (
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-semibold text-[var(--text-primary)]">
                                Intent alignment (opt-in):
                              </span>
                              <Badge
                                variant="muted"
                                className={cn(
                                  "px-1.5 py-0 text-[10px]",
                                  validationStatusBadgeClass(validation.intent.status),
                                )}
                              >
                                {validation.intent.status}
                              </Badge>
                              {validation.intent.reusedSemantic && (
                                <Badge variant="muted" className="px-1.5 py-0 text-[10px]">
                                  Reused semantic
                                </Badge>
                              )}
                              {validation.intent.reportingOnly && (
                                <span className="text-[11px] text-[var(--text-secondary)]">
                                  Reporting only (calibration pending)
                                </span>
                              )}
                            </div>
                            {validation.intent.expectedIntent && (
                              <p className="text-[var(--text-secondary)]">
                                Expected intent:{" "}
                                <span className="font-medium text-[var(--text-primary)]">
                                  {formatCredentialsForDisplay(validation.intent.expectedIntent)}
                                </span>
                                {validation.intent.decision ? ` · Decision: ${validation.intent.decision}` : ""}
                              </p>
                            )}
                            {validation.intent.explanation && (
                              <p className="whitespace-pre-wrap break-words text-[var(--text-secondary)]">
                                {formatCredentialsForDisplay(validation.intent.explanation)}
                              </p>
                            )}
                          </div>
                        )}

                        {/* Native NLU Status & Entity Checks */}
                        {(validation.intent.nluStatus !== "Not recorded" ||
                          validation.intent.nluChecks.length > 0) && (
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-semibold text-[var(--text-primary)]">
                                Native NLU:
                              </span>
                              <Badge
                                variant="muted"
                                className={cn(
                                  "px-1.5 py-0 text-[10px]",
                                  validationStatusBadgeClass(validation.intent.nluStatus),
                                )}
                              >
                                {validation.intent.nluStatus}
                              </Badge>
                              {validation.intent.nluObservedIntent && (
                                <span className="text-[var(--text-secondary)]">
                                  Observed intent:{" "}
                                  <span className="font-medium text-[var(--text-primary)]">
                                    {formatCredentialsForDisplay(validation.intent.nluObservedIntent)}
                                  </span>
                                </span>
                              )}
                            </div>
                            {validation.intent.nluSummary && (
                              <p className="text-[var(--text-secondary)]">
                                {formatCredentialsForDisplay(validation.intent.nluSummary)}
                              </p>
                            )}
                            {validation.intent.nluChecks.length > 0 && (
                              <ul className="space-y-1 pl-3 text-[var(--text-secondary)]">
                                {validation.intent.nluChecks.map((check, idx) => (
                                  <li key={`${check.field}-${check.entityName ?? idx}`} className="break-words">
                                    <span className="font-medium text-[var(--text-primary)]">
                                      {check.field}
                                      {check.entityName ? ` (${formatCredentialsForDisplay(check.entityName)})` : ""}:
                                    </span>{" "}
                                    {check.status} — {formatCredentialsForDisplay(check.reason)}
                                  </li>
                                ))}
                              </ul>
                            )}
                          </div>
                        )}

                        {/* Context Recall Checks & Repeated-Question Findings */}
                        {(validation.context.status !== "Not recorded" ||
                          validation.context.recallChecks.length > 0 ||
                          validation.context.findings.length > 0) && (
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-semibold text-[var(--text-primary)]">
                                Context:
                              </span>
                              <Badge
                                variant="muted"
                                className={cn(
                                  "px-1.5 py-0 text-[10px]",
                                  validationStatusBadgeClass(validation.context.status),
                                )}
                              >
                                {validation.context.status}
                              </Badge>
                              {validation.context.recallSummary && (
                                <span className="text-[var(--text-secondary)]">
                                  {validation.context.recallSummary}
                                </span>
                              )}
                              {validation.context.repeatSummary && (
                                <span className="text-[var(--text-secondary)]">
                                  · {validation.context.repeatSummary}
                                </span>
                              )}
                            </div>
                            {validation.context.recallChecks.length > 0 && (
                              <ul className="space-y-1 pl-3 text-[var(--text-secondary)]">
                                {validation.context.recallChecks.map((check, idx) => (
                                  <li key={`recall-${check.slot}-${idx}`} className="break-words">
                                    <span className="font-medium text-[var(--text-primary)]">
                                      Recall {formatCredentialsForDisplay(check.slot)}
                                    </span>{" "}
                                    ({check.status}): {formatCredentialsForDisplay(check.reason)}
                                  </li>
                                ))}
                              </ul>
                            )}
                            {validation.context.findings.length > 0 && (
                              <ul className="space-y-1 pl-3 text-[var(--text-secondary)]">
                                {validation.context.findings.map((finding, idx) => (
                                  <li key={`repeat-${finding.slot}-${idx}`} className="break-words">
                                    <span className="font-medium text-[var(--text-primary)]">
                                      Slot {formatCredentialsForDisplay(finding.slot)}
                                    </span>{" "}
                                    ({finding.classification}): {formatCredentialsForDisplay(finding.reason)}
                                  </li>
                                ))}
                              </ul>
                            )}
                          </div>
                        )}

                        {/* Behavioral Checks (including initial greeting on Turn 1) */}
                        {(validation.behavior.status !== "Not recorded" ||
                          validation.behavior.checks.length > 0) && (
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-semibold text-[var(--text-primary)]">
                                Behavior:
                              </span>
                              <Badge
                                variant="muted"
                                className={cn(
                                  "px-1.5 py-0 text-[10px]",
                                  validationStatusBadgeClass(validation.behavior.status),
                                )}
                              >
                                {validation.behavior.status}
                              </Badge>
                              {validation.behavior.summary && (
                                <span className="text-[var(--text-secondary)]">
                                  {formatCredentialsForDisplay(validation.behavior.summary)}
                                </span>
                              )}
                            </div>
                            {validation.behavior.checks.length > 0 && (
                              <ul className="space-y-1 pl-3 text-[var(--text-secondary)]">
                                {validation.behavior.checks.map((check, idx) => (
                                  <li key={`behavior-${check.id ?? check.type}-${idx}`} className="break-words">
                                    <span className="font-medium text-[var(--text-primary)]">
                                      {check.stage === "initial_greeting" ? "Initial greeting" : check.type}
                                    </span>{" "}
                                    ({check.status}): {formatCredentialsForDisplay(check.reason)}
                                  </li>
                                ))}
                              </ul>
                            )}
                          </div>
                        )}

                        {/* Flow / Branching Decision */}
                        {validation.flow.status !== "Not recorded" && (
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-semibold text-[var(--text-primary)]">
                                Flow:
                              </span>
                              <Badge
                                variant="muted"
                                className={cn(
                                  "px-1.5 py-0 text-[10px]",
                                  validationStatusBadgeClass(validation.flow.status),
                                )}
                              >
                                {validation.flow.status}
                              </Badge>
                              {validation.flow.matchedRuleId && (
                                <span className="text-[var(--text-secondary)]">
                                  Rule: {formatCredentialsForDisplay(validation.flow.matchedRuleId)}
                                </span>
                              )}
                              {validation.flow.destinationTurnId && (
                                <span className="text-[var(--text-secondary)]">
                                  → {formatCredentialsForDisplay(validation.flow.destinationTurnId)}
                                </span>
                              )}
                            </div>
                            {validation.flow.reason && (
                              <p className="text-[var(--text-secondary)]">
                                {formatCredentialsForDisplay(validation.flow.reason)}
                              </p>
                            )}
                          </div>
                        )}
                      </div>
                    </details>
                  </article>
                );
              })}
            </section>
            );
          })}
        </section>
      ) : <dl className="grid gap-3 md:grid-cols-3">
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
                {formatCredentialsForDisplay(friendlySummary.friendlyActual)}
              </dd>
            </div>
          </dl>}

          {item.apiValidation?.enabled && (
            <ApiValidationDetailsCard result={item.apiValidation} />
          )}

          {/* DEF-01B Failure Evidence Panel & Expandable Execution Logs (shown inside Detailed Report) */}
          {showDetailedReport && isClassifiableFailureStatus(item.status) && (
            <section
              aria-label="Failure evidence"
              className="space-y-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/25 p-3.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--text-primary)]">
                    Failure Evidence
                  </h3>
                  {item.failureEvidence ? (
                    item.failureEvidence.availability.complete ? (
                      <Badge
                        variant="muted"
                        className="inline-flex items-center gap-1 border-[var(--status-pass-border)] bg-[var(--status-pass-bg)] text-[11px] text-[var(--status-pass-fg)]"
                      >
                        <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                        Complete
                      </Badge>
                    ) : (
                      <Badge
                        variant="muted"
                        className="inline-flex items-center gap-1 border-[var(--status-flaky-border)] bg-[var(--status-flaky-bg)] text-[11px] text-[var(--status-flaky-fg)]"
                      >
                        <ShieldAlert className="h-3 w-3" aria-hidden="true" />
                        Incomplete
                      </Badge>
                    )
                  ) : (
                    <Badge variant="muted" className="text-[11px]">
                      Not recorded (historical)
                    </Badge>
                  )}
                </div>
                {item.failureEvidence ? (
                  <span className="text-[11px] text-[var(--text-muted)]">
                    {item.failureEvidence.attempt !== null
                      ? `Attempt ${item.failureEvidence.attempt}`
                      : "Preflight / Blocked"}
                  </span>
                ) : null}
              </div>

              {item.failureEvidence ? (
                <>
                  <dl className="grid gap-2.5 text-xs sm:grid-cols-2 lg:grid-cols-4">
                    <div className="sm:col-span-2">
                      <dt className="text-[11px] font-medium text-[var(--text-muted)]">
                        Failed Step ({item.failureEvidence.failedStep.phase}
                        {item.failureEvidence.failedStep.index !== null
                          ? ` #${item.failureEvidence.failedStep.index + 1}`
                          : ""}
                        )
                      </dt>
                      <dd className="mt-0.5 break-words text-[var(--text-primary)]">
                        {item.failureEvidence.failedStep.description}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[11px] font-medium text-[var(--text-muted)]">
                        Target Environment
                      </dt>
                      <dd className="mt-0.5 break-words text-[var(--text-primary)]">
                        {item.failureEvidence.environment ?? "Not configured"}
                        {item.failureEvidence.targetOrigin ? (
                          <span className="block truncate text-[11px] text-[var(--text-muted)]">
                            {item.failureEvidence.targetOrigin}
                          </span>
                        ) : null}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[11px] font-medium text-[var(--text-muted)]">
                        Application Build
                      </dt>
                      <dd className="mt-0.5 break-words font-mono text-[var(--text-primary)]">
                        {item.failureEvidence.applicationBuild ?? "Not configured"}
                      </dd>
                    </div>
                  </dl>

                  {item.failureEvidence.visualOrTranscript.transcript ? (
                    <div className="rounded-md border border-[var(--border-subtle)]/70 bg-[var(--surface-primary)] px-3 py-2 text-xs">
                      <p className="text-[11px] font-medium text-[var(--text-muted)]">
                        Transcript / Assertion Excerpt
                      </p>
                      <p className="mt-0.5 whitespace-pre-wrap break-words text-[var(--text-primary)]">
                        {item.failureEvidence.visualOrTranscript.transcript}
                      </p>
                    </div>
                  ) : item.failureEvidence.visualOrTranscript.fallbackSummary ? (
                    <div className="rounded-md border border-[var(--border-subtle)]/70 bg-[var(--surface-primary)] px-3 py-2 text-xs">
                      <p className="text-[11px] font-medium text-[var(--text-muted)]">
                        Fallback Evidence Summary
                      </p>
                      <p className="mt-0.5 whitespace-pre-wrap break-words text-[var(--text-secondary)]">
                        {item.failureEvidence.visualOrTranscript.fallbackSummary}
                      </p>
                    </div>
                  ) : null}

                  {(item.failureEvidence.availability.missingFields.length > 0 ||
                    item.failureEvidence.availability.captureErrors.length > 0) && (
                    <div className="space-y-1 rounded-md border border-[var(--status-flaky-border)] bg-[var(--status-flaky-bg)]/60 px-3 py-2 text-xs">
                      {item.failureEvidence.availability.missingFields.length > 0 && (
                        <p className="text-[var(--text-primary)]">
                          <span className="font-medium">Missing evidence:</span>{" "}
                          {item.failureEvidence.availability.missingFields
                            .map(formatMissingEvidenceField)
                            .join(", ")}
                        </p>
                      )}
                      {item.failureEvidence.availability.captureErrors.length > 0 && (
                        <p className="text-[var(--status-fail-fg)]">
                          <span className="font-medium">Capture issues:</span>{" "}
                          {item.failureEvidence.availability.captureErrors.join(" | ")}
                        </p>
                      )}
                    </div>
                  )}

                  {/* Task 3 — Expandable Redacted Execution Logs */}
                  <details className="rounded-md border border-[var(--border-subtle)] bg-[var(--surface-primary)]">
                    <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-3 py-2 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--surface-secondary)]/30">
                      <span className="inline-flex items-center gap-1.5">
                        <Terminal className="h-3.5 w-3.5 text-[var(--text-secondary)]" aria-hidden="true" />
                        Execution Logs ({item.failureEvidence.logs.length})
                      </span>
                      {item.failureEvidence.logsTruncated > 0 ? (
                        <span className="text-[11px] text-[var(--status-flaky-fg)]">
                          +{item.failureEvidence.logsTruncated} truncated
                        </span>
                      ) : null}
                    </summary>
                    <div className="border-t border-[var(--border-subtle)] px-3 py-2">
                      {item.failureEvidence.logs.length === 0 ? (
                        <p className="text-xs text-[var(--text-muted)]">
                          No execution logs captured for this failure.
                        </p>
                      ) : (
                        <ul className="max-h-60 space-y-1.5 overflow-y-auto font-mono text-[11px]">
                          {item.failureEvidence.logs.map((entry, idx) => (
                            <li
                              key={`${entry.timestamp}-${idx}`}
                              className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 rounded px-1.5 py-1 odd:bg-[var(--surface-secondary)]/20"
                            >
                              <span className="shrink-0 tabular-nums text-[var(--text-muted)]">
                                {entry.timestamp.replace("T", " ").replace(/\.\d+Z$/, "Z")}
                              </span>
                              <span
                                className={cn(
                                  "shrink-0 uppercase font-semibold",
                                  entry.level === "error"
                                    ? "text-[var(--status-fail-fg)]"
                                    : entry.level === "warn"
                                      ? "text-[var(--status-flaky-fg)]"
                                      : "text-[var(--text-secondary)]",
                                )}
                              >
                                [{entry.level}]
                              </span>
                              <span className="shrink-0 text-[var(--text-secondary)]">
                                {entry.source}
                                {entry.stepIndex !== undefined ? `·step ${entry.stepIndex + 1}` : ""}
                              </span>
                              <span className="min-w-0 flex-1 break-words text-[var(--text-primary)]">
                                {entry.message}
                              </span>
                            </li>
                          ))}
                        </ul>
                      )}
                      {item.failureEvidence.logsTruncated > 0 && (
                        <p className="mt-2 text-[11px] text-[var(--text-muted)]">
                          Showing first {item.failureEvidence.logs.length} redacted entries;{" "}
                          {item.failureEvidence.logsTruncated} additional log{" "}
                          {item.failureEvidence.logsTruncated === 1 ? "entry was" : "entries were"} truncated.
                        </p>
                      )}
                    </div>
                  </details>
                </>
              ) : (
                <p className="text-xs text-[var(--text-secondary)]">
                  Structured DEF-01 evidence was not recorded for this historical run. Review the results and screenshots below.
                </p>
              )}
            </section>
          )}

          {editUrl && (
            <div className="flex flex-wrap items-center gap-4">
              <Button variant="outline" size="sm" asChild>
                <Link href={editUrl}>
                  <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                  Edit
                </Link>
              </Button>
            </div>
          )}

          {isClassifiableFailureStatus(item.status) && (
            <FailureClassificationPanel
              key={item.caseId}
              item={item}
              manualCategory={manualCategory}
              overrideRecord={overrideRecord}
              canClassify={canClassify}
              certified={certified}
              onClassify={onClassify}
              onResetClassification={onResetClassification}
            />
          )}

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

                {!attempt.turns?.length && attempt.assertions.length > 0 && (
                  <div className="space-y-2">
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
                      Validation Checks ({attempt.assertions.length})
                    </p>
                    <ul className="space-y-2">
                      {attempt.assertions.map((assertion) => (
                        <li
                          key={`assertion-${assertion.index}`}
                          className="rounded-md border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-2.5 text-xs"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-medium text-[var(--text-primary)]">
                              Check #{assertion.index + 1} · {assertion.status === "PASS" ? "Passed" : assertion.status === "FAIL" ? "Failed" : "Error"}
                            </span>
                            <div className="flex flex-wrap items-center gap-1.5">
                              {assertion.validation?.method && (
                                <Badge variant="muted" className="text-[11px]">
                                  Method: {assertion.validation.method}
                                </Badge>
                              )}
                              {assertion.validation?.score !== undefined && (
                                <Badge variant="muted" className="tabular-nums text-[11px]">
                                  Score: {assertion.validation.score}%
                                </Badge>
                              )}
                            </div>
                          </div>
                          <p className="mt-1 text-[var(--text-primary)]">
                            {formatCredentialsForDisplay(assertion.validation?.explanation || assertion.detail)}
                          </p>
                          {assertion.validation && (
                            <dl className="mt-2 grid gap-2 text-[11px] text-[var(--text-secondary)] sm:grid-cols-2">
                              <div className="min-w-0">
                                <dt className="font-semibold">Expected</dt>
                                <dd className="whitespace-pre-wrap break-words text-[var(--text-primary)]">
                                  {formatCredentialsForDisplay(assertion.validation.expected)}
                                </dd>
                              </div>
                              <div className="min-w-0">
                                <dt className="font-semibold">Observed</dt>
                                <dd className="whitespace-pre-wrap break-words text-[var(--text-primary)]">
                                  {assertion.validation.observed
                                    ? formatCredentialsForDisplay(assertion.validation.observed)
                                    : "No observation"}
                                </dd>
                              </div>
                            </dl>
                          )}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {(attempt.actions.length > 0 ||
                  attempt.errors.length > 0 ||
                  (attempt.turns?.length && attempt.assertions.length > 0)) && (
                  <details className="rounded-md border border-[var(--border-subtle)] bg-[var(--surface-primary)]">
                    <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-3 py-2 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)]/30 hover:text-[var(--text-primary)]">
                      <span className="inline-flex items-center gap-1.5">
                        <Terminal className="h-3.5 w-3.5" aria-hidden="true" />
                        Technical execution details ({attempt.actions.length} action{attempt.actions.length === 1 ? "" : "s"}
                        {attempt.errors.length > 0 ? ` · ${attempt.errors.length} error${attempt.errors.length === 1 ? "" : "s"}` : ""})
                      </span>
                    </summary>
                    <div className="border-t border-[var(--border-subtle)] px-3 py-2">
                      <ul className="list-inside list-disc space-y-1 text-xs text-[var(--text-primary)]">
                        {attempt.actions.map((action) => (
                          <li key={`action-${action.index}`}>{formatCredentialsForDisplay(action.detail)}</li>
                        ))}
                        {attempt.assertions.map((assertion) => (
                          <li key={`tech-assertion-${assertion.index}`}>
                            {formatCredentialsForDisplay(assertion.detail)}
                            {assertion.validation && (
                              <dl className="ml-5 mt-1 space-y-0.5 text-[11px] text-[var(--text-secondary)]">
                                <div>
                                  Method: {assertion.validation.method}
                                  {assertion.validation.score !== undefined ? ` (${assertion.validation.score}%)` : ""}
                                </div>
                                <div>Expected: {formatCredentialsForDisplay(assertion.validation.expected)}</div>
                                <div>
                                  Observed:{" "}
                                  {assertion.validation.observed
                                    ? formatCredentialsForDisplay(assertion.validation.observed)
                                    : "No observation"}
                                </div>
                              </dl>
                            )}
                          </li>
                        ))}
                        {attempt.errors.map((entry, index) => (
                          <li
                            key={`error-${index}`}
                            className="text-[var(--status-fail-fg)]"
                          >
                            {formatCredentialsForDisplay(entry)}
                          </li>
                        ))}
                      </ul>
                    </div>
                  </details>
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
  );
}

