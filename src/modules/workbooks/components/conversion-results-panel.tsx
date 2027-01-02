"use client";

import { displayTime } from "@/shared/utils/display-time";
import * as React from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CircleAlert,
  Download,
  Info,
  LoaderCircle,
  Play,
  RefreshCw,
} from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/shared/components/ui/alert";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/shared/components/ui/card";
import { Pagination } from "@/shared/components/ui/pagination";
import { WorkflowScreenshotGallery } from "@/modules/automation/components/workflow-screenshot-gallery";
import {
  clampPage,
  DEFAULT_PAGE_SIZE,
  paginateItems,
} from "@/shared/utils/pagination";
import type {
  Locator,
  PlannedAction,
} from "../../../../apps/worker/src/conversion/types/conversion.types.ts";
import type {
  ConversionStatus,
  ConvertedTestCase,
  WorkbookConversionResult,
} from "@/modules/workbooks/services/conversion-service";
import {
  workflowScreenshotPreviews,
  type WorkbookAutomationResult,
  type WorkflowCaseResult,
  type WorkflowStatus,
} from "@/modules/automation/services/automation-service";

interface ConversionResultsPanelProps {
  result: WorkbookConversionResult;
  isConverting: boolean;
  isAutomating: boolean;
  automationError: string | null;
  automationResult: WorkbookAutomationResult | null;
  isMinimized?: boolean;
  onToggleMinimize?: () => void;
  onRetryConversion: () => void;
  onProceedAutomation: () => void;
}

type ResultsTab = "ready" | "clarification";

const STATUS_STYLES: Record<ConversionStatus, string> = {
  READY:
    "border-[var(--status-pass-border)] bg-[var(--status-pass-bg)] text-[var(--status-pass-fg)]",
  NEEDS_CLARIFICATION:
    "border-[var(--status-flaky-border)] bg-[var(--status-flaky-bg)] text-[var(--status-flaky-fg)]",
  UNSUPPORTED:
    "border-[var(--status-fail-border)] bg-[var(--status-fail-bg)] text-[var(--status-fail-fg)]",
  INVALID:
    "border-[var(--status-fail-border)] bg-[var(--status-fail-bg)] text-[var(--status-fail-fg)]",
  CONVERSION_ERROR:
    "border-[var(--status-fail-border)] bg-[var(--status-fail-bg)] text-[var(--status-fail-fg)]",
  SKIPPED_ALREADY_PASSED:
    "border-[var(--border-subtle)] bg-[var(--surface-secondary)] text-[var(--text-secondary)]",
};

const WORKFLOW_STATUS_STYLES: Record<WorkflowStatus, string> = {
  PASS: "border-[var(--status-pass-border)] bg-[var(--status-pass-bg)] text-[var(--status-pass-fg)]",
  FAIL: "border-[var(--status-fail-border)] bg-[var(--status-fail-bg)] text-[var(--status-fail-fg)]",
  FLAKY:
    "border-[var(--status-flaky-border)] bg-[var(--status-flaky-bg)] text-[var(--status-flaky-fg)]",
  "CANNOT RUN":
    "border-[var(--status-cannot-run-border)] bg-[var(--status-cannot-run-bg)] text-[var(--status-cannot-run-fg)]",
};

const WORKFLOW_STATUS_LABELS: Record<WorkflowStatus, string> = {
  PASS: "Passed",
  FAIL: "Failed",
  FLAKY: "Passed after retry",
  "CANNOT RUN": "Unable to Run",
};

function statusLabel(status: ConversionStatus): string {
  switch (status) {
    case "READY":
      return "Ready";
    case "NEEDS_CLARIFICATION":
      return "Needs More Information";
    case "SKIPPED_ALREADY_PASSED":
      return "Already Passed";
    case "CONVERSION_ERROR":
      return "Preparation Error";
    case "UNSUPPORTED":
      return "Unsupported";
    case "INVALID":
      return "Invalid";
  }
}

function classifyClarificationHint(question: string): string {
  const lower = question.toLocaleLowerCase();
  if (/url|navigate|origin|http|link|address/.test(lower)) {
    return "Target URL";
  }
  if (/selector|locator|element|button|field|input|label|role|xpath|css/.test(lower)) {
    return "Element or Selector";
  }
  if (/expected|assert|verify|text|message|outcome|result/.test(lower)) {
    return "Expected Result / Assertion";
  }
  return "Missing Test Detail";
}

function actionTypeLabel(type: PlannedAction["type"]): string {
  return type
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/^./, (first) => first.toLocaleUpperCase());
}

function locatorLabel(locator: Locator): string {
  const accessibleName = locator.name ? ` "${locator.name}"` : "";
  const exact = locator.exact ? " (exact)" : "";
  return `${locator.strategy}${accessibleName}${exact}: ${locator.value}`;
}

function actionDetails(action: PlannedAction): string {
  switch (action.type) {
    case "navigate":
      return action.url;
    case "socialTicket":
      return action.operation + " ? " + action.searchUrl;
    case "dynamicWorkflow":
      return `${action.channel}: ${action.description}`;
    case "openInstagramDmInZendesk":
      return `Find the Instagram ticket from ${action.sendCaseId} in the ${action.viewPath?.length ? action.viewPath.join(" > ") : `New (${action.interaction === "comment" ? "Comment" : "DM"})`} view.`;
    case "openZendeskTicketEvents":
      return "Open Events on the matched Zendesk ticket.";
    case "applyZendeskMacro":
      return `Apply Zendesk macro ${action.macro.join(" > ")}.`;
    case "submitZendeskTicket":
      return `Submit the Zendesk ticket as ${action.status}.`;
    case "submitInstagramFcrReply":
      return `Reply on Instagram with ${action.macro.join(" > ")} and submit as Closed.`;
    case "verifyLinkedInstagramReply":
      return `Check the reply from ${action.replyCaseId} on the original Instagram comment.`;
    case "verifyLinkedInstagramClosed":
      return `Check that the ticket from ${action.replyCaseId} is Closed.`;
    case "click":
    case "check":
    case "uncheck":
    case "hover":
    case "scroll":
      return locatorLabel(action.locator);
    case "fill":
    case "select":
      return `${locatorLabel(action.locator)} → ${JSON.stringify(action.value)}`;
    case "press":
      return `${locatorLabel(action.locator)} → ${action.key}`;
    case "waitFor":
      return `Wait for ${action.state}: ${locatorLabel(action.locator)}`;
    case "ensureVisible":
      return `Ensure visible: ${locatorLabel(action.locator)} using ${locatorLabel(action.trigger)}`;
    case "reload":
      return "Reload current page";
    case "extract":
      return `Extract "${action.outputName}" (${action.source}) from ${locatorLabel(action.locator)}`;
    case "sendEmail":
      return `To ${action.to} · Subject: ${action.subject}`;
    case "waitForEmailReply":
      return `Wait for IMAP reply matching: ${action.subject}`;
    case "sendMessage":
      return `${action.transport}: ${action.message}`;
    case "expectResponse":
      return `${action.match} response: ${action.expectedText}`;
    case "unsupported":
      return action.reason;
  }
}

function caseIdentityKey(testCase: ConvertedTestCase): string {
  return `${testCase.sourceSheet}\u0000${testCase.testCaseId}\u0000${testCase.sourceRow}`;
}

function PlannedStepsSection({ testCase }: { testCase: ConvertedTestCase }) {
  return (
    <div className="space-y-3 border-t border-[var(--border-subtle)]/70 pt-3.5">
      <div>
        <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">
          Planned browser steps ({testCase.actions.length})
        </h4>
        {testCase.actions.length > 0 ? (
          <ol className="space-y-2">
            {testCase.actions.map((action, index) => (
              <li
                key={`${testCase.testCaseId}-action-${index}`}
                className="flex gap-3 rounded-lg border border-[var(--border-subtle)]/60 bg-[var(--surface-secondary)]/55 p-3"
              >
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-[var(--border-subtle)] text-xs font-semibold tabular-nums text-[var(--text-primary)]">
                  {index + 1}
                </span>
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge className="border-[var(--border-subtle)] bg-[var(--surface-elevated)] text-[var(--text-secondary)]">
                      {actionTypeLabel(action.type)}
                    </Badge>
                    <p className="text-sm font-medium text-[var(--text-primary)]">
                      {action.description}
                    </p>
                  </div>
                  <p className="break-words text-xs text-[var(--text-secondary)]">
                    {actionDetails(action)}
                  </p>
                  {action.sourceStep ? (
                    <p className="break-words text-xs text-[var(--text-muted)]">
                      Source step: {action.sourceStep}
                    </p>
                  ) : null}
                </div>
              </li>
            ))}
          </ol>
        ) : (
          <p className="text-sm text-[var(--text-muted)]">
            No browser actions were generated for this case.
          </p>
        )}
      </div>

      {testCase.assertions.length > 0 ? (
        <div className="border-t border-[var(--border-subtle)]/70 pt-3">
          <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">
            Expected checks ({testCase.assertions.length})
          </h4>
          <ol className="list-inside list-decimal space-y-1 text-sm text-[var(--text-secondary)]">
            {testCase.assertions.map((assertion, index) => (
              <li key={`${testCase.testCaseId}-assertion-${index}`}>
                {assertion.description}
              </li>
            ))}
          </ol>
        </div>
      ) : null}
    </div>
  );
}

function CompactCaseHeader({
  testCase,
  isExpanded,
  canToggleSteps,
  onToggleSteps,
}: {
  testCase: ConvertedTestCase;
  isExpanded: boolean;
  canToggleSteps: boolean;
  onToggleSteps: () => void;
}) {
  const stepCount = testCase.actions.length;
  const checkCount = testCase.assertions.length;
  const headingText = testCase.scenario
    ? `${testCase.testCaseId} — ${testCase.scenario}`
    : testCase.testCaseId;

  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0 space-y-1.5">
        <h3 className="break-words text-sm font-semibold text-[var(--text-primary)]">
          {headingText}
        </h3>
        <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--text-muted)]">
          <Badge className={STATUS_STYLES[testCase.status]}>
            {statusLabel(testCase.status)}
          </Badge>
          <span>
            {testCase.sourceSheet} · Row {testCase.sourceRow}
          </span>
          <span aria-hidden="true">·</span>
          <span className="tabular-nums">
            {stepCount} step{stepCount === 1 ? "" : "s"}
          </span>
          <span aria-hidden="true">·</span>
          <span className="tabular-nums">
            {checkCount} expected check{checkCount === 1 ? "" : "s"}
          </span>
        </div>
      </div>

      {canToggleSteps ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={onToggleSteps}
          aria-expanded={isExpanded}
          className="shrink-0 self-start sm:self-center"
        >
          {isExpanded ? (
            <>
              <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
              Hide Test Steps
            </>
          ) : (
            <>
              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
              View Test Steps
            </>
          )}
        </Button>
      ) : null}
    </div>
  );
}

function ReadyCaseCard({
  testCase,
  isExpanded,
  onToggleSteps,
}: {
  testCase: ConvertedTestCase;
  isExpanded: boolean;
  onToggleSteps: () => void;
}) {
  return (
    <article className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/20 p-4 transition-colors hover:border-[var(--border-subtle)]">
      <CompactCaseHeader
        testCase={testCase}
        isExpanded={isExpanded}
        canToggleSteps
        onToggleSteps={onToggleSteps}
      />
      {isExpanded ? <PlannedStepsSection testCase={testCase} /> : null}
    </article>
  );
}

function ClarificationCaseCard({
  testCase,
  isExpanded,
  onToggleSteps,
}: {
  testCase: ConvertedTestCase;
  isExpanded: boolean;
  onToggleSteps: () => void;
}) {
  const hasStepsOrChecks =
    testCase.actions.length > 0 || testCase.assertions.length > 0;

  return (
    <article className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/20 p-4">
      <CompactCaseHeader
        testCase={testCase}
        isExpanded={isExpanded}
        canToggleSteps={hasStepsOrChecks}
        onToggleSteps={onToggleSteps}
      />
      {testCase.clarificationQuestions.length > 0 ? (
        <ul className="space-y-2">
          {testCase.clarificationQuestions.map((question, index) => (
            <li
              key={`${testCase.testCaseId}-question-${index}`}
              className="flex flex-col gap-1.5 rounded-lg border border-[var(--border-subtle)]/70 bg-[var(--surface-elevated)]/70 px-3 py-2.5 sm:flex-row sm:items-start sm:justify-between"
            >
              <div className="flex items-start gap-2 text-sm text-[var(--text-primary)]">
                <AlertTriangle
                  className="mt-0.5 h-4 w-4 shrink-0 text-[var(--status-flaky-fg)]"
                  aria-hidden="true"
                />
                <span>{question}</span>
              </div>
              <Badge variant="muted" className="shrink-0 self-start text-[11px]">
                {classifyClarificationHint(question)}
              </Badge>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-[var(--text-muted)]">
          Additional details are needed in the source workbook row before this
          case can be prepared for automated execution.
        </p>
      )}
      {isExpanded && hasStepsOrChecks ? (
        <PlannedStepsSection testCase={testCase} />
      ) : null}
    </article>
  );
}

function workflowIdentityKey(testCase: WorkflowCaseResult): string {
  return `${testCase.sourceSheet}\u0000${testCase.testCaseId}\u0000${testCase.sourceRow}`;
}

function WorkflowCaseCard({
  testCase,
  runId,
  scenarioTitle,
  isExpanded,
  onToggleAttempts,
}: {
  testCase: WorkflowCaseResult;
  runId?: string;
  scenarioTitle?: string | null;
  isExpanded: boolean;
  onToggleAttempts: () => void;
}) {
  const headingText = scenarioTitle
    ? `${testCase.testCaseId} — ${scenarioTitle}`
    : testCase.testCaseId;
  const hasAttempts = testCase.attempts.length > 0;
  const screenshots = runId ? workflowScreenshotPreviews(runId, testCase.screenshots) : [];
  const passedAfterRetry =
    testCase.passedAfterRetry === true
    || (testCase.status === "FLAKY" && testCase.attempts.at(-1)?.status === "PASS");
  const passingAttempt = passedAfterRetry ? testCase.attempts.at(-1)?.attempt : undefined;
  const failureLogs =
    testCase.attemptFailureReasons && testCase.attemptFailureReasons.length > 0
      ? testCase.attemptFailureReasons
      : testCase.attempts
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
              || "Attempt did not pass.",
            transient: attempt.transientError === true,
          }));

  return (
    <article className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/20 p-4">
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 space-y-1">
          <h4 className="break-words text-sm font-semibold tabular-nums text-[var(--text-primary)]">
            {headingText}
          </h4>
          <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--text-muted)]">
            <Badge className={WORKFLOW_STATUS_STYLES[testCase.status]}>
              {passedAfterRetry
                ? `Passed after retry${passingAttempt ? ` (Attempt ${passingAttempt})` : ""}`
                : WORKFLOW_STATUS_LABELS[testCase.status]}
            </Badge>
            {testCase.attempts.length > 1 ? (
              <Badge variant="muted" className="text-[11px]">
                {testCase.attempts.length} attempts
              </Badge>
            ) : null}
            <span>
              {testCase.sourceSheet} · Row {testCase.sourceRow}
            </span>
            <span aria-hidden="true">·</span>
            <span>{testCase.disposition.replaceAll("_", " ")}</span>
          </div>
        </div>

        {hasAttempts ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onToggleAttempts}
            aria-expanded={isExpanded}
            className="shrink-0 self-start"
          >
            {isExpanded ? (
              <>
                <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                Hide Attempts
              </>
            ) : (
              <>
                <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                View Attempts ({testCase.attempts.length})
              </>
            )}
          </Button>
        ) : null}
      </div>

      <p className="text-sm text-[var(--text-secondary)]">
        {testCase.actualResult}
      </p>
      {testCase.remarks ? (
        <p className="text-xs text-[var(--text-muted)]">{testCase.remarks}</p>
      ) : null}

      {failureLogs.length > 0 ? (
        <div className="space-y-1.5 rounded-lg border border-amber-500/35 bg-amber-500/[0.06] p-3 text-xs">
          <p className="font-semibold text-[var(--text-primary)]">
            {passedAfterRetry
              ? "Failed Attempt Reasons Recorded Before Retry Passed"
              : "Recorded Failure Reasons by Attempt"}
          </p>
          <ul className="space-y-1 text-[var(--text-secondary)]">
            {failureLogs.map((entry) => (
              <li key={`${testCase.testCaseId}-fail-log-${entry.attempt}`} className="break-words">
                <span className="font-semibold text-[var(--text-primary)]">
                  Attempt {entry.attempt} ({entry.status}
                  {entry.transient ? " · Transient error" : ""}):
                </span>{" "}
                {entry.reason}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {screenshots.length ? <WorkflowScreenshotGallery screenshots={screenshots} />
        : hasAttempts ? <p className="text-xs text-[var(--text-muted)]">No screenshot was saved for this case.</p> : null}

      {isExpanded && hasAttempts ? (
        <div className="space-y-2 border-t border-[var(--border-subtle)] pt-3">
          {testCase.attempts.map((attempt) => (
            <div
              key={`${testCase.testCaseId}-attempt-${attempt.attempt}`}
              className="rounded-lg bg-[var(--surface-secondary)]/55 p-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-semibold text-[var(--text-primary)]">
                  Attempt {attempt.attempt}: {attempt.status}
                </p>
                <div className="flex flex-wrap items-center gap-1.5">
                  {attempt.transientError ? (
                    <Badge variant="gold" className="text-[10px]">
                      Transient error · Retried
                    </Badge>
                  ) : null}
                  {attempt.status === "PASS" && attempt.attempt > 1 ? (
                    <Badge variant="emerald" className="text-[10px]">
                      Passed after retry
                    </Badge>
                  ) : null}
                </div>
              </div>
              {attempt.status !== "PASS" && attempt.failureReason ? (
                <p className="mt-1.5 rounded border border-rose-500/30 bg-rose-500/10 px-2 py-1 text-xs text-[var(--status-fail-fg)]">
                  <span className="font-semibold">Fail reason:</span> {attempt.failureReason}
                </p>
              ) : null}
              {attempt.actions.map((step) => (
                <p
                  key={`action-${step.index}`}
                  className="mt-1 break-words text-xs text-[var(--text-secondary)]"
                >
                  {step.status} · {step.detail}
                </p>
              ))}
              {attempt.assertions.map((step) => (
                <p
                  key={`assertion-${step.index}`}
                  className="mt-1 break-words text-xs text-[var(--text-secondary)]"
                >
                  {step.status} · {step.detail}
                </p>
              ))}
              {attempt.errors.map((error, index) => (
                <p
                  key={`${testCase.testCaseId}-attempt-${attempt.attempt}-error-${index}`}
                  className="mt-1 text-xs text-[var(--status-fail-fg)]"
                >
                  {error}
                </p>
              ))}
            </div>
          ))}
        </div>
      ) : null}
    </article>
  );
}

function AutomationResults({
  result,
  scenarioByKey,
}: {
  result: WorkbookAutomationResult;
  scenarioByKey: ReadonlyMap<string, string | null>;
}) {
  const [page, setPage] = React.useState(1);
  const [pageSize, setPageSize] = React.useState(DEFAULT_PAGE_SIZE);
  const [expandedAttemptKeys, setExpandedAttemptKeys] = React.useState<
    Set<string>
  >(() => new Set());

  const currentPage = clampPage(page, result.cases.length, pageSize);
  const visibleCases = paginateItems(result.cases, currentPage, pageSize);

  const toggleAttempts = React.useCallback((key: string) => {
    setExpandedAttemptKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
  }, []);

  const handlePageSizeChange = (nextSize: number) => {
    setPageSize(nextSize);
    setPage(1);
  };

  return (
    <section
      className="space-y-4"
      aria-labelledby="automation-results-title"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h3
            id="automation-results-title"
            className="text-base font-semibold text-[var(--text-primary)]"
          >
            Test Run Results
          </h3>
          <p className="mt-0.5 text-xs text-[var(--text-muted)]">
            Completed {displayTime(result.generatedAt)} ·{" "}
            {result.cases.length} workbook rows processed
          </p>
        </div>
        <Button asChild variant="outline">
          <a href={result.workbookUrl} download={result.outputFileName}>
            <Download className="h-4 w-4" aria-hidden="true" />
            Download Updated Workbook
          </a>
        </Button>
      </div>
      <div
        className="grid grid-cols-2 gap-2.5 sm:grid-cols-4"
        aria-label="Test outcome summary"
      >
        {(["PASS", "FAIL", "FLAKY", "CANNOT RUN"] as const).map((status) => (
          <div
            key={status}
            className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/40 p-3"
          >
            <p className="text-xs font-medium text-[var(--text-muted)]">
              {WORKFLOW_STATUS_LABELS[status]}
            </p>
            <p className="mt-1 text-xl font-bold tabular-nums text-[var(--text-primary)]">
              {result.counts[status]}
            </p>
          </div>
        ))}
      </div>
      {result.alreadyPassed > 0 ? (
        <p className="text-xs text-[var(--text-muted)]">
          {result.alreadyPassed} case{result.alreadyPassed === 1 ? "" : "s"}{" "}
          were already marked as passed and skipped.
        </p>
      ) : null}

      {result.cases.length === 0 ? (
        <p className="rounded-lg border border-dashed border-[var(--border-subtle)] p-6 text-center text-sm text-[var(--text-muted)]">
          No test run results were produced.
        </p>
      ) : (
        <>
          <div className="space-y-3">
            {visibleCases.map((testCase) => {
              const key = workflowIdentityKey(testCase);
              return (
                <WorkflowCaseCard
                  key={key}
                  testCase={testCase}
                  runId={result.runId}
                  scenarioTitle={scenarioByKey.get(key)}
                  isExpanded={expandedAttemptKeys.has(key)}
                  onToggleAttempts={() => toggleAttempts(key)}
                />
              );
            })}
          </div>

          <Pagination
            currentPage={currentPage}
            totalItems={result.cases.length}
            pageSize={pageSize}
            itemLabel="results"
            ariaLabel="Test run results pagination"
            onPageChange={setPage}
            onPageSizeChange={handlePageSizeChange}
          />
        </>
      )}
    </section>
  );
}

export function ConversionResultsPanel({
  result,
  isConverting,
  isAutomating,
  automationError,
  automationResult,
  isMinimized = false,
  onToggleMinimize,
  onRetryConversion,
  onProceedAutomation,
}: ConversionResultsPanelProps) {
  const [activeTab, setActiveTab] = React.useState<ResultsTab>("ready");
  const [expandedCaseKeys, setExpandedCaseKeys] = React.useState<Set<string>>(
    () => new Set(),
  );
  const [readyPage, setReadyPage] = React.useState(1);
  const [readyPageSize, setReadyPageSize] = React.useState(DEFAULT_PAGE_SIZE);
  const [nonReadyPage, setNonReadyPage] = React.useState(1);
  const [nonReadyPageSize, setNonReadyPageSize] =
    React.useState(DEFAULT_PAGE_SIZE);

  const toggleCaseSteps = React.useCallback((key: string) => {
    setExpandedCaseKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
  }, []);

  const readyCases = React.useMemo(
    () => result.testCases.filter((testCase) => testCase.status === "READY"),
    [result.testCases],
  );
  const clarificationCases = React.useMemo(
    () =>
      result.testCases.filter(
        (testCase) => testCase.status === "NEEDS_CLARIFICATION",
      ),
    [result.testCases],
  );
  const otherNonReadyCases = React.useMemo(
    () =>
      result.testCases.filter(
        (testCase) =>
          testCase.status !== "READY" &&
          testCase.status !== "NEEDS_CLARIFICATION",
      ),
    [result.testCases],
  );
  const nonReadyCases = React.useMemo(
    () => [...clarificationCases, ...otherNonReadyCases],
    [clarificationCases, otherNonReadyCases],
  );
  const scenarioByKey = React.useMemo(
    () =>
      new Map(
        result.testCases.map((testCase) => [
          caseIdentityKey(testCase),
          testCase.scenario,
        ]),
      ),
    [result.testCases],
  );

  const safeReadyPage = clampPage(readyPage, readyCases.length, readyPageSize);
  const pagedReadyCases = paginateItems(readyCases, safeReadyPage, readyPageSize);

  const safeNonReadyPage = clampPage(
    nonReadyPage,
    nonReadyCases.length,
    nonReadyPageSize,
  );
  const pagedNonReadyCases = paginateItems(
    nonReadyCases,
    safeNonReadyPage,
    nonReadyPageSize,
  );

  const nonReadyCount = result.testCases.length - readyCases.length;

  const handleTabChange = (nextTab: ResultsTab) => {
    setActiveTab(nextTab);
    if (nextTab === "ready") {
      setReadyPage(1);
    } else {
      setNonReadyPage(1);
    }
  };

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader className="space-y-3">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <CardTitle className="text-base font-semibold">
                Preparation Report
              </CardTitle>
              <CardDescription className="mt-1">
                {result.pipeline.totalTestCases} case
                {result.pipeline.totalTestCases === 1 ? "" : "s"} analyzed from{" "}
                {result.sourceFileName}. Review the prepared steps and any
                items that need more information before running tests.
              </CardDescription>
            </div>
            <div className="flex flex-wrap items-center gap-2 self-start">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={isConverting || isAutomating}
                onClick={onRetryConversion}
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${isConverting ? "animate-spin" : ""}`}
                  aria-hidden="true"
                />
                Prepare Again
              </Button>
              {onToggleMinimize ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={onToggleMinimize}
                  aria-expanded={!isMinimized}
                  aria-label={
                    isMinimized
                      ? "Expand preparation report"
                      : "Minimize preparation report"
                  }
                >
                  {isMinimized ? (
                    <>
                      <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                      Expand
                    </>
                  ) : (
                    <>
                      <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                      Minimize
                    </>
                  )}
                </Button>
              ) : null}
            </div>
          </div>
          <div
            className="flex flex-wrap gap-2"
            aria-label="Preparation status summary"
          >
            <Badge className={STATUS_STYLES.READY}>
              {result.summary.convertedReady} ready
            </Badge>
            <Badge className={STATUS_STYLES.NEEDS_CLARIFICATION}>
              {result.summary.needsClarification} need more information
            </Badge>
            {result.summary.unsupported > 0 ? (
              <Badge className={STATUS_STYLES.UNSUPPORTED}>
                {result.summary.unsupported} unsupported
              </Badge>
            ) : null}
            {result.summary.invalid > 0 ? (
              <Badge className={STATUS_STYLES.INVALID}>
                {result.summary.invalid} invalid
              </Badge>
            ) : null}
            {result.summary.conversionErrors > 0 ? (
              <Badge className={STATUS_STYLES.CONVERSION_ERROR}>
                {result.summary.conversionErrors} errors
              </Badge>
            ) : null}
          </div>
        </CardHeader>

        {!isMinimized ? (
          <CardContent className="space-y-5">
        <div
          className="flex gap-2 border-b border-[var(--border-subtle)]"
          role="tablist"
          aria-label="Preparation report categories"
        >
          <button
            id="ready-results-tab"
            type="button"
            role="tab"
            aria-selected={activeTab === "ready"}
            aria-controls="ready-results-panel"
            onClick={() => handleTabChange("ready")}
            className={`cursor-pointer border-b-2 px-4 py-2.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] ${
              activeTab === "ready"
                ? "border-[var(--primary)] font-semibold text-[var(--text-primary)]"
                : "border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            }`}
          >
            Ready to Run ({readyCases.length})
          </button>
          <button
            id="clarification-results-tab"
            type="button"
            role="tab"
            aria-selected={activeTab === "clarification"}
            aria-controls="clarification-results-panel"
            onClick={() => handleTabChange("clarification")}
            className={`cursor-pointer border-b-2 px-4 py-2.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] ${
              activeTab === "clarification"
                ? "border-[var(--primary)] font-semibold text-[var(--text-primary)]"
                : "border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            }`}
          >
            Needs More Information ({nonReadyCases.length})
          </button>
        </div>

        {activeTab === "ready" ? (
          <div
            id="ready-results-panel"
            role="tabpanel"
            aria-labelledby="ready-results-tab"
            className="space-y-4"
          >
            {readyCases.length > 0 ? (
              <>
                <div className="space-y-3">
                  {pagedReadyCases.map((testCase) => {
                    const key = caseIdentityKey(testCase);
                    return (
                      <ReadyCaseCard
                        key={key}
                        testCase={testCase}
                        isExpanded={expandedCaseKeys.has(key)}
                        onToggleSteps={() => toggleCaseSteps(key)}
                      />
                    );
                  })}
                </div>
                <Pagination
                  currentPage={safeReadyPage}
                  totalItems={readyCases.length}
                  pageSize={readyPageSize}
                  itemLabel="ready cases"
                  ariaLabel="Ready test cases pagination"
                  onPageChange={setReadyPage}
                  onPageSizeChange={(nextSize) => {
                    setReadyPageSize(nextSize);
                    setReadyPage(1);
                  }}
                />
              </>
            ) : (
              <p className="rounded-lg border border-dashed border-[var(--border-subtle)] p-6 text-center text-sm text-[var(--text-muted)]">
                No cases are ready to run yet. Check the Needs More Information
                tab to see what details are missing.
              </p>
            )}
          </div>
        ) : (
          <div
            id="clarification-results-panel"
            role="tabpanel"
            aria-labelledby="clarification-results-tab"
            className="space-y-4"
          >
            {clarificationCases.length > 0 ? (
              <Alert variant="emerald">
                <Info className="h-4 w-4" aria-hidden="true" />
                <AlertTitle>How to Resolve Missing Information</AlertTitle>
                <AlertDescription>
                  To preserve strict source traceability against your original
                  workbook, inline browser edits cannot patch the execution
                  plan directly. Update the missing target URL, element
                  description, or expected outcome in your{" "}
                  <span className="font-semibold">.xlsx</span> file, replace
                  the file above, and run{" "}
                  <span className="font-semibold">Prepare Again</span>.
                </AlertDescription>
              </Alert>
            ) : null}

            {nonReadyCases.length > 0 ? (
              <>
                <div className="space-y-3">
                  {pagedNonReadyCases.map((testCase) => {
                    const key = caseIdentityKey(testCase);
                    return (
                      <ClarificationCaseCard
                        key={key}
                        testCase={testCase}
                        isExpanded={expandedCaseKeys.has(key)}
                        onToggleSteps={() => toggleCaseSteps(key)}
                      />
                    );
                  })}
                </div>
                <Pagination
                  currentPage={safeNonReadyPage}
                  totalItems={nonReadyCases.length}
                  pageSize={nonReadyPageSize}
                  itemLabel="cases needing review"
                  ariaLabel="Incomplete test cases pagination"
                  onPageChange={setNonReadyPage}
                  onPageSizeChange={(nextSize) => {
                    setNonReadyPageSize(nextSize);
                    setNonReadyPage(1);
                  }}
                />
              </>
            ) : (
              <p className="rounded-lg border border-dashed border-[var(--border-subtle)] p-6 text-center text-sm text-[var(--text-muted)]">
                All test cases are ready to run; none require additional
                information.
              </p>
            )}
          </div>
        )}

        <div className="flex flex-col gap-3 border-t border-[var(--border-subtle)] pt-5 sm:flex-row sm:items-center sm:justify-between">
          <div className="text-sm text-[var(--text-secondary)]">
            {isAutomating ? (
              <span className="inline-flex items-center gap-2" role="status">
                <LoaderCircle
                  className="h-4 w-4 animate-spin text-[var(--primary)]"
                  aria-hidden="true"
                />
                Running browser tests and writing updated workbook results…
              </span>
            ) : automationResult ? (
              <span className="inline-flex items-center gap-2" role="status">
                <CheckCircle2
                  className="h-4 w-4 text-[var(--status-pass-fg)]"
                  aria-hidden="true"
                />
                Test run complete. Review outcomes below or download the updated
                workbook.
              </span>
            ) : (
              <span>
                {result.summary.convertedReady} case
                {result.summary.convertedReady === 1 ? " is" : "s are"} ready to
                execute against the configured target system.
              </span>
            )}
          </div>
          <Button
            type="button"
            disabled={
              result.summary.convertedReady === 0 ||
              isAutomating ||
              isConverting ||
              automationResult !== null
            }
            onClick={onProceedAutomation}
          >
            {isAutomating ? (
              <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : automationResult ? (
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Play className="h-4 w-4" aria-hidden="true" />
            )}
            {isAutomating
              ? "Running Tests…"
              : automationResult
                ? "Tests Completed"
                : "Run Tests"}
          </Button>
        </div>

          {nonReadyCount > 0 && result.summary.convertedReady === 0 ? (
            <p className="text-xs text-[var(--text-muted)]">
              Run Tests becomes available once at least one test case is prepared
              with Ready status.
            </p>
          ) : null}
          </CardContent>
        ) : null}
      </Card>

      {isAutomating || automationError || automationResult ? (
        <Card>
          <CardContent className="space-y-4 p-5 sm:p-6">
            {isAutomating ? (
              <div
                className="flex items-center gap-2.5 text-sm text-[var(--text-secondary)]"
                role="status"
              >
                <LoaderCircle
                  className="h-4 w-4 animate-spin text-[var(--primary)]"
                  aria-hidden="true"
                />
                <span>
                  Running browser tests and writing updated workbook results…
                </span>
              </div>
            ) : null}

            {automationError ? (
              <Alert variant="destructive">
                <CircleAlert className="h-4 w-4" aria-hidden="true" />
                <AlertTitle>Test Run Failed</AlertTitle>
                <AlertDescription>{automationError}</AlertDescription>
              </Alert>
            ) : null}

            {automationResult ? (
              <AutomationResults
                key={automationResult.generatedAt}
                result={automationResult}
                scenarioByKey={scenarioByKey}
              />
            ) : null}
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
