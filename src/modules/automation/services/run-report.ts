import { formatCredentialsForDisplay } from "../../../infrastructure/security/qa-credentials.ts";
import {
  failureCategories,
  outcomeLabels,
  outcomeStatuses,
  type ApiValidationResult,
  type OutcomeStatus,
  type QaCaseSnapshot,
  type QaThresholdConfig,
  type QaVerdictOverride,
} from "../../../../apps/worker/src/qa/contracts.ts";
import { ensureVerdictReason } from "../../../../apps/worker/src/qa/thresholds.ts";
import type { QaResultCase, QaRun } from "../../reviews/services/qa-workflow.ts";
import type { QaRunCertificationRecord } from "../../reviews/services/run-certification.ts";
import type { RunComparison } from "./run-comparison.ts";
import type { ConversationTurnResult } from "../../../../apps/worker/src/execution/results.ts";

export const RUN_REPORT_SHEET_NAMES = {
  summary: "Run Summary",
  results: "Test Results",
  details: "Execution Details",
  turns: "Conversation Turn Log",
  overrides: "QA Verdict Overrides",
  comparison: "Run Comparison",
} as const;

const EXCEL_MAX_CELL_CHARS = 32_000;

export interface RunReportTotals {
  totalCases: number;
  executedCases: number;
  passRatePercent: number;
  counts: Record<OutcomeStatus, number>;
}

export interface FailureCategoryBreakdownRow {
  category: string;
  count: number;
}

export interface RunReportAttemptRow {
  attempt: number;
  status: string;
  actions: string[];
  assertions: Array<{
    status: string;
    detail: string;
    method?: string;
    score?: number;
    expected?: string;
    observed?: string;
    explanation?: string;
    matchedAnswer?: string;
  }>;
  errors: string[];
  screenshotCount: number;
  turns?: ConversationTurnResult[];
}

export interface RunReportOverrideRow {
  caseId: string;
  key: string;
  title: string;
  originalStatus: OutcomeStatus;
  originalStatusLabel: string;
  overrideStatus: QaVerdictOverride["overrideStatus"];
  overrideStatusLabel: string;
  verdictScore: number | null;
  reason: string;
  actorName: string;
  updatedAt: string;
}

export interface RunReportCaseRow {
  caseId: string;
  key: string;
  title: string;
  version: number;
  status: OutcomeStatus;
  statusLabel: string;
  originalStatus: OutcomeStatus;
  originalStatusLabel: string;
  verdictScore: number | null;
  verdictReason: string;
  override?: QaVerdictOverride;
  classification: string;
  matchingMethod: string;
  plainLanguageSummary: string;
  channel: string;
  actorRole: string;
  testData: string;
  expected: string;
  actualResult: string;
  remarks: string;
  attemptCount: number;
  screenshotCount: number;
  attempts: RunReportAttemptRow[];
  apiValidation?: ApiValidationResult;
}

export interface RunReportSuiteRow {
  caseId: string;
  key: string;
  title: string;
  version: number;
  status: OutcomeStatus;
  statusLabel: string;
  runId: string;
}

export interface RunReportModel {
  runId: string;
  rootRunId: string;
  parentRunId: string | null;
  projectName: string;
  runStatus: string;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string | null;
  generatedAt: string | null;
  durationMs: number | null;
  thresholds: QaThresholdConfig | null;
  totals: RunReportTotals;
  overrideCount: number;
  overrides: RunReportOverrideRow[];
  failureBreakdown: FailureCategoryBreakdownRow[];
  cases: RunReportCaseRow[];
  suite: RunReportSuiteRow[];
  certification: QaRunCertificationRecord | null;
  comparison: RunComparison | null;
}

export interface BuildRunReportInput {
  runId: string;
  rootRunId: string;
  parentRunId: string | null;
  projectName: string;
  runStatus: string;
  startedAt?: string | null;
  completedAt?: string | null;
  createdAt?: string | null;
  generatedAt?: string | null;
  selection: readonly QaCaseSnapshot[];
  cases: readonly QaResultCase[];
  classifications: Readonly<Record<string, string>>;
  overrides?: Readonly<Record<string, QaVerdictOverride>>;
  thresholds?: QaThresholdConfig | null;
  suite?: QaRun["suite"];
  certification?: QaRunCertificationRecord | null;
  comparison?: RunComparison | null;
}

function sanitizeText(value: string | null | undefined): string {
  if (!value) return "";
  return formatCredentialsForDisplay(value).trim();
}

/**
 * Wraps long cell strings using embedded newline characters (`\n`, Excel's Alt+Enter)
 * so text stays neatly organized inside a single cell instead of overflowing across
 * neighboring cells. Preserves existing manual line breaks and wraps at word boundaries.
 */
export function wrapExcelCellText(
  value: string,
  maxCharsPerLine: number,
): string {
  const normalized = value.replace(/\r\n?/g, "\n").trim();
  if (!normalized) return "";
  const limit = Math.max(8, Math.floor(maxCharsPerLine));

  const wrappedLines: string[] = [];
  for (const rawLine of normalized.split("\n")) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      wrappedLines.push("");
      continue;
    }
    if (trimmed.length <= limit) {
      wrappedLines.push(trimmed);
      continue;
    }

    const words = trimmed.split(/\s+/);
    let current = "";
    for (const word of words) {
      if (!current) {
        if (word.length <= limit) {
          current = word;
        } else {
          // Break overlong unbroken tokens (e.g., long URLs or IDs) cleanly.
          for (let offset = 0; offset < word.length; offset += limit) {
            const slice = word.slice(offset, offset + limit);
            if (offset + limit < word.length) {
              wrappedLines.push(slice);
            } else {
              current = slice;
            }
          }
        }
        continue;
      }

      if (current.length + 1 + word.length <= limit) {
        current = `${current} ${word}`;
      } else {
        wrappedLines.push(current);
        if (word.length <= limit) {
          current = word;
        } else {
          current = "";
          for (let offset = 0; offset < word.length; offset += limit) {
            const slice = word.slice(offset, offset + limit);
            if (offset + limit < word.length) {
              wrappedLines.push(slice);
            } else {
              current = slice;
            }
          }
        }
      }
    }

    if (current) {
      wrappedLines.push(current);
    }
  }

  const joined = wrappedLines.join("\n");
  if (joined.length > EXCEL_MAX_CELL_CHARS) {
    return `${joined.slice(0, EXCEL_MAX_CELL_CHARS - 16)}\n… [truncated]`;
  }
  return joined;
}

/**
 * Computes canonical run totals directly from the individual case results.
 * Used across the UI summary cards, printable PDF report, and Excel export
 * so totals can never drift from the underlying case list (RPT-01).
 */
export function computeRunReportTotals(
  cases: readonly Pick<QaResultCase, "status">[],
): RunReportTotals {
  const counts = Object.fromEntries(
    outcomeStatuses.map((status) => [status, 0]),
  ) as Record<OutcomeStatus, number>;

  for (const item of cases) {
    if (Object.prototype.hasOwnProperty.call(counts, item.status)) {
      counts[item.status] += 1;
    }
  }

  const totalCases = cases.length;
  const executedCases = totalCases - counts.SKIPPED;
  const passRatePercent =
    executedCases > 0
      ? Math.round((counts.PASS / executedCases) * 1000) / 10
      : 0;

  return {
    totalCases,
    executedCases,
    passRatePercent,
    counts,
  };
}

/**
 * Aggregates QA failure classifications across non-passing, non-skipped cases
 * so QA leads can immediately see Product vs. Automation vs. Environment splits.
 */
export function computeFailureCategoryBreakdown(
  cases: readonly Pick<QaResultCase, "caseId" | "status">[],
  classifications: Readonly<Record<string, string>>,
): FailureCategoryBreakdownRow[] {
  const classifiable = cases.filter(
    (item) => item.status !== "PASS" && item.status !== "SKIPPED",
  );
  if (classifiable.length === 0) return [];

  const counts = new Map<string, number>();
  for (const category of failureCategories) {
    counts.set(category, 0);
  }
  let unclassified = 0;

  for (const item of classifiable) {
    const assigned = classifications[item.caseId]?.trim();
    if (assigned && counts.has(assigned)) {
      counts.set(assigned, (counts.get(assigned) ?? 0) + 1);
    } else if (assigned) {
      counts.set(assigned, (counts.get(assigned) ?? 0) + 1);
    } else {
      unclassified += 1;
    }
  }

  const rows: FailureCategoryBreakdownRow[] = [];
  for (const [category, count] of counts.entries()) {
    if (count > 0) {
      rows.push({ category, count });
    }
  }
  if (unclassified > 0) {
    rows.push({ category: "Unclassified", count: unclassified });
  }
  return rows;
}

export function computeDurationMs(
  startedAt?: string | null,
  completedAt?: string | null,
): number | null {
  if (!startedAt || !completedAt) return null;
  const start = Date.parse(startedAt);
  const end = Date.parse(completedAt);
  if (Number.isNaN(start) || Number.isNaN(end) || end < start) return null;
  return end - start;
}

export function formatReportDuration(durationMs: number | null): string {
  if (durationMs === null || !Number.isFinite(durationMs) || durationMs < 0) {
    return "—";
  }
  if (durationMs < 1000) return `${Math.round(durationMs)} ms`;
  const totalSeconds = Math.round(durationMs / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) return `${hours}h ${minutes}m ${seconds}s`;
  if (minutes > 0) return `${minutes}m ${seconds}s`;
  return `${seconds}s`;
}

export function formatReportTimestampUtc(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return `${date.toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

export function formatRunReportFileName(
  runId: string,
  projectName?: string,
  extension: "xlsx" | "pdf" = "xlsx",
): string {
  const safeProject = (projectName ?? "")
    .trim()
    .replace(/[^a-zA-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40);
  const shortId =
    runId
      .trim()
      .replace(/[^a-zA-Z0-9_-]+/g, "")
      .slice(0, 8) || "run";
  const prefix = safeProject ? `QA_Run_Report_${safeProject}` : "QA_Run_Report";
  return `${prefix}_${shortId}.${extension}`;
}

/**
 * Builds a concise plain-language summary of why a test case failed, errored, or needs review,
 * so QA can understand the outcome immediately without reading raw Playwright action logs (AIV-01).
 */
export function buildPlainLanguageCaseSummary(item: {
  status: OutcomeStatus;
  remarks?: string;
  attempts?: readonly {
    status?: string;
    failureReason?: string;
    turns?: readonly ConversationTurnResult[];
    assertions?: readonly {
      status?: string;
      detail?: string;
      validation?: {
        method?: string;
        score?: number;
        explanation?: string;
      };
    }[];
    errors?: readonly string[];
  }[];
}): string {
  if (item.status === "PASS") {
    const lastAttempt = item.attempts?.at(-1);
    if (lastAttempt?.turns?.length) {
      return `All ${lastAttempt.turns.length} conversation turn${lastAttempt.turns.length === 1 ? "" : "s"} passed.`;
    }
    return "All configured checks passed.";
  }
  if (item.status === "SKIPPED") {
    return sanitizeText(item.remarks) || "Case was skipped.";
  }

  const nonPassingAttempts = [...(item.attempts ?? [])]
    .reverse()
    .filter((attempt) => attempt.status !== "PASS");
  const decisiveAttempt = nonPassingAttempts[0] ?? item.attempts?.at(-1);
  const turnAttempt =
    nonPassingAttempts.find((attempt) => attempt.turns && attempt.turns.length > 0)
    ?? [...(item.attempts ?? [])].reverse().find((attempt) => attempt.turns && attempt.turns.length > 0);

  if (turnAttempt?.turns?.length) {
    const problemTurn =
      turnAttempt.turns.find((turn) => turn.status === "ERROR")
      ?? turnAttempt.turns.find((turn) => turn.status === "FAIL")
      ?? turnAttempt.turns.find((turn) => turn.status === "REVIEW");
    if (problemTurn) {
      const scoreText = problemTurn.score !== undefined ? ` (${problemTurn.score}%)` : "";
      const outcomeWord =
        problemTurn.status === "REVIEW"
          ? "needs manual review"
          : problemTurn.status === "ERROR"
            ? "hit an execution error"
            : "failed";
      return `Turn ${problemTurn.number} ${outcomeWord} [${problemTurn.method}${scoreText}]: ${sanitizeText(problemTurn.explanation)}`;
    }
  }

  const failingAssertion = decisiveAttempt?.assertions?.find((assertion) => assertion.status !== "PASS");
  if (failingAssertion?.validation?.explanation) {
    const methodPart = failingAssertion.validation.method
      ? `[${failingAssertion.validation.method}${failingAssertion.validation.score !== undefined ? ` · ${failingAssertion.validation.score}%` : ""}] `
      : "";
    return `${methodPart}${sanitizeText(failingAssertion.validation.explanation)}`;
  }

  if (decisiveAttempt?.failureReason?.trim()) {
    return sanitizeText(decisiveAttempt.failureReason);
  }
  if (decisiveAttempt?.errors?.length) {
    return sanitizeText(decisiveAttempt.errors[0]);
  }
  if (item.remarks?.trim()) {
    return sanitizeText(item.remarks);
  }
  if (item.status === "NEEDS_REVIEW") {
    return "Score fell within the Needs Review threshold band; QA decision is required.";
  }
  return item.status === "BLOCKED"
    ? "This case requires clarification or manual review before passing."
    : "This case did not pass; review the check details below.";
}

function extractDecisiveCaseScore(item: Pick<QaResultCase, "attempts">): number | null {
  const attempts = [...(item.attempts ?? [])].reverse();
  for (const attempt of attempts) {
    if (attempt.turns?.length) {
      const problemTurn =
        attempt.turns.find((turn) => turn.status === "ERROR" && turn.score !== undefined)
        ?? attempt.turns.find((turn) => turn.status === "FAIL" && turn.score !== undefined)
        ?? attempt.turns.find((turn) => turn.status === "REVIEW" && turn.score !== undefined)
        ?? [...attempt.turns].reverse().find((turn) => turn.score !== undefined);
      if (problemTurn?.score !== undefined) return problemTurn.score;
    }
    const scoredAssertion =
      attempt.assertions?.find((a) => a.status !== "PASS" && a.validation?.score !== undefined)
      ?? [...(attempt.assertions ?? [])].reverse().find((a) => a.validation?.score !== undefined);
    if (scoredAssertion?.validation?.score !== undefined) {
      return scoredAssertion.validation.score;
    }
  }
  return null;
}

export function buildRunReportModel(input: BuildRunReportInput): RunReportModel {
  const snapshotByCaseId = new Map(
    input.selection.map((item) => [item.caseId, item.content]),
  );
  const overrideMap = input.overrides ?? {};

  const overrideRows: RunReportOverrideRow[] = [];
  const cases: RunReportCaseRow[] = input.cases.map((item) => {
    const content = snapshotByCaseId.get(item.caseId);
    const screenshots = item.screenshots ?? [];
    const rawOverride = overrideMap[item.caseId];
    const sanitizedOverride: QaVerdictOverride | undefined = rawOverride
      ? {
          ...rawOverride,
          reason: sanitizeText(rawOverride.reason),
          actorName: sanitizeText(rawOverride.actorName) || "QA Reviewer",
        }
      : undefined;
    const originalStatus = sanitizedOverride?.originalStatus ?? item.status;
    const effectiveStatus = sanitizedOverride?.overrideStatus ?? item.status;
    const verdictScore = extractDecisiveCaseScore(item);
    const baseSummary = ensureVerdictReason(
      buildPlainLanguageCaseSummary(item),
      effectiveStatus === "PASS"
        ? "All configured checks passed."
        : "Review the recorded execution evidence.",
    );
    const plainLanguageSummary = sanitizedOverride
      ? `QA overridden (${outcomeLabels[originalStatus]} → ${outcomeLabels[effectiveStatus]}) by ${sanitizedOverride.actorName}: ${sanitizedOverride.reason} | Automated verdict: ${baseSummary}`
      : baseSummary;

    if (sanitizedOverride) {
      overrideRows.push({
        caseId: item.caseId,
        key: item.key,
        title: sanitizeText(item.title),
        originalStatus,
        originalStatusLabel: outcomeLabels[originalStatus] ?? originalStatus,
        overrideStatus: sanitizedOverride.overrideStatus,
        overrideStatusLabel: outcomeLabels[sanitizedOverride.overrideStatus] ?? sanitizedOverride.overrideStatus,
        verdictScore,
        reason: sanitizedOverride.reason,
        actorName: sanitizedOverride.actorName,
        updatedAt: sanitizedOverride.updatedAt,
      });
    }

    const attempts: RunReportAttemptRow[] = (item.attempts ?? []).map((attempt) => ({
      attempt: attempt.attempt,
      status: attempt.status,
      actions: (attempt.actions ?? []).map((action) => sanitizeText(action.detail)),
      assertions: (attempt.assertions ?? []).map((assertion) => ({
        status: assertion.status,
        detail: sanitizeText(assertion.detail),
        ...(assertion.validation
          ? {
              method: assertion.validation.method,
              ...(assertion.validation.score !== undefined ? { score: assertion.validation.score } : {}),
              expected: sanitizeText(assertion.validation.expected),
              observed: sanitizeText(assertion.validation.observed),
              explanation: ensureVerdictReason(sanitizeText(assertion.validation.explanation), sanitizeText(assertion.detail)),
              ...(assertion.validation.matchedAnswer
                ? { matchedAnswer: sanitizeText(assertion.validation.matchedAnswer) }
                : {}),
            }
          : {}),
      })),
      errors: (attempt.errors ?? []).map((entry) => sanitizeText(entry)),
      ...(attempt.turns?.length ? { turns: attempt.turns.map((turn) => ({
        ...turn,
        input: sanitizeText(turn.input),
        expected: turn.expected.map(sanitizeText),
        actual: turn.actual === null ? null : sanitizeText(turn.actual),
        explanation: ensureVerdictReason(sanitizeText(turn.explanation), `Turn ${turn.number} ended with status ${turn.status}.`),
        ...(turn.matchedAnswer ? { matchedAnswer: sanitizeText(turn.matchedAnswer) } : {}),
      })) } : {}),
      screenshotCount: screenshots.filter((shot) => shot.attempt === attempt.attempt)
        .length,
    }));

    return {
      caseId: item.caseId,
      key: item.key,
      title: sanitizeText(item.title),
      version: item.version,
      status: effectiveStatus,
      statusLabel: outcomeLabels[effectiveStatus] ?? effectiveStatus,
      originalStatus,
      originalStatusLabel: outcomeLabels[originalStatus] ?? originalStatus,
      verdictScore,
      verdictReason: plainLanguageSummary,
      ...(sanitizedOverride ? { override: sanitizedOverride } : {}),
      classification: input.classifications[item.caseId]?.trim() || "",
      matchingMethod: content?.method ?? "",
      plainLanguageSummary,
      channel: sanitizeText(content?.channel),
      actorRole: sanitizeText(content?.actorRole),
      testData: sanitizeText(content?.testData),
      expected: sanitizeText(content?.expected),
      actualResult: sanitizeText(item.actualResult),
      remarks: sanitizeText(item.remarks),
      attemptCount: attempts.length,
      screenshotCount: screenshots.length,
      attempts,
      ...(item.apiValidation?.enabled ? { apiValidation: item.apiValidation } : {}),
    };
  });

  const totals = computeRunReportTotals(cases);
  const failureBreakdown = computeFailureCategoryBreakdown(
    cases,
    input.classifications,
  );
  const suite: RunReportSuiteRow[] = (input.suite ?? []).map((item) => ({
    caseId: item.caseId,
    key: item.key,
    title: sanitizeText(item.title),
    version: item.version,
    status: item.status,
    statusLabel: outcomeLabels[item.status] ?? item.status,
    runId: item.runId,
  }));

  return {
    runId: input.runId,
    rootRunId: input.rootRunId,
    parentRunId: input.parentRunId,
    projectName: input.projectName.trim() || "QA Project",
    runStatus: input.runStatus,
    startedAt: input.startedAt ?? null,
    completedAt: input.completedAt ?? null,
    createdAt: input.createdAt ?? null,
    generatedAt: input.generatedAt ?? null,
    durationMs: computeDurationMs(input.startedAt, input.completedAt),
    thresholds: input.thresholds ?? null,
    totals,
    overrideCount: overrideRows.length,
    overrides: overrideRows,
    failureBreakdown,
    cases,
    suite,
    certification: input.certification ?? null,
    comparison: input.comparison
      ? {
          ...input.comparison,
          rows: input.comparison.rows.map((row) => ({ ...row, title: sanitizeText(row.title) })),
        }
      : null,
  };
}
