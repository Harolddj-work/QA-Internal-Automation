import { isAttemptNumber, type AttemptNumber } from "@qa/backend/contracts/execution/attempt-policy";
import type { ScreenshotEvidence } from "@qa/backend/contracts/execution/types";
import { isRecord } from "@qa/backend/contracts/utils/guards";

export type WorkflowStatus = "PASS" | "FAIL" | "FLAKY" | "CANNOT RUN";
export type WorkflowStepStatus = "PASS" | "FAIL" | "ERROR";
export type WorkflowDisposition =
  | "EXECUTED"
  | "PREFLIGHT_BLOCKED"
  | "CONVERSION_BLOCKED"
  | "PIPELINE_BLOCKED"
  | "NOT_SELECTED"
  | "ALREADY_PASSED";

export interface WorkflowStepResult {
  index: number;
  status: WorkflowStepStatus;
  detail: string;
  evidence?: string;
}

export interface WorkflowAttemptFailureLog {
  attempt: AttemptNumber;
  status: "FAIL" | "ERROR";
  reason: string;
  transient: boolean;
}

export interface WorkflowAttemptResult {
  attempt: AttemptNumber;
  status: WorkflowStepStatus;
  actions: WorkflowStepResult[];
  assertions: WorkflowStepResult[];
  errors: string[];
  failureReason?: string;
  transientError?: boolean;
}

export interface WorkflowCaseResult {
  testCaseId: string;
  sourceSheet: string;
  sourceRow: number;
  status: WorkflowStatus;
  attempts: WorkflowAttemptResult[];
  passedAfterRetry?: boolean;
  retryCount?: number;
  attemptFailureReasons?: WorkflowAttemptFailureLog[];
  disposition: WorkflowDisposition;
  actualResult: string;
  remarks: string;
  screenshots?: ScreenshotEvidence[];
}

export interface WorkbookAutomationResult {
  generatedAt: string;
  counts: Record<WorkflowStatus, number>;
  alreadyPassed: number;
  cases: WorkflowCaseResult[];
  outputFileName: string;
  workbookUrl: string;
  runId?: string;
}

export interface WorkflowScreenshotPreview {
  attempt: AttemptNumber;
  status: WorkflowStepStatus;
  url: string;
  maskedCategories?: ScreenshotEvidence["maskedCategories"];
}

export function workflowScreenshotPreviews(
  runId: string,
  screenshots: readonly ScreenshotEvidence[] = [],
): WorkflowScreenshotPreview[] {
  return screenshots.map(({ attempt, status, filename, maskedCategories }) => ({
    attempt,
    status,
    maskedCategories,
    url: `/api/automation/${encodeURIComponent(runId)}/screenshots/${encodeURIComponent(filename)}`,
  }));
}

export function isWorkflowStatus(value: unknown): value is WorkflowStatus {
  return value === "PASS" || value === "FAIL" || value === "FLAKY" || value === "CANNOT RUN";
}

function parseStepResult(value: unknown): WorkflowStepResult {
  if (
    !isRecord(value)
    || typeof value.index !== "number"
    || !Number.isInteger(value.index)
    || !["PASS", "FAIL", "ERROR"].includes(String(value.status))
    || typeof value.detail !== "string"
    || (value.evidence !== undefined && typeof value.evidence !== "string")
  ) {
    throw new Error("Automation returned an invalid action or assertion result.");
  }
  return {
    index: value.index,
    status: value.status as WorkflowStepStatus,
    detail: value.detail,
    ...(typeof value.evidence === "string" ? { evidence: value.evidence } : {}),
  };
}

function parseAttemptResult(value: unknown): WorkflowAttemptResult {
  if (
    !isRecord(value)
    || !isAttemptNumber(value.attempt)
    || !["PASS", "FAIL", "ERROR"].includes(String(value.status))
    || !Array.isArray(value.actions)
    || !Array.isArray(value.assertions)
    || !Array.isArray(value.errors)
    || !value.errors.every((error) => typeof error === "string")
  ) {
    throw new Error("Automation returned an invalid attempt result.");
  }
  return {
    attempt: value.attempt,
    status: value.status as WorkflowStepStatus,
    actions: value.actions.map(parseStepResult),
    assertions: value.assertions.map(parseStepResult),
    errors: value.errors,
    ...(typeof value.failureReason === "string" && value.failureReason.trim()
      ? { failureReason: value.failureReason }
      : {}),
    ...(value.transientError === true ? { transientError: true } : {}),
  };
}

function isScreenshotEvidence(value: unknown): value is ScreenshotEvidence {
  return (
    isRecord(value)
    && isAttemptNumber(value.attempt)
    && (value.status === "PASS" || value.status === "FAIL" || value.status === "ERROR")
    && typeof value.filename === "string"
    && /^[a-zA-Z0-9_-]+\.png$/.test(value.filename)
    && typeof value.sha256 === "string"
    && /^[a-f0-9]{64}$/.test(value.sha256)
  );
}

function parseAttemptFailureLog(value: unknown): WorkflowAttemptFailureLog | null {
  if (
    !isRecord(value)
    || !isAttemptNumber(value.attempt)
    || (value.status !== "FAIL" && value.status !== "ERROR")
    || typeof value.reason !== "string"
    || !value.reason.trim()
  ) {
    return null;
  }
  return {
    attempt: value.attempt,
    status: value.status,
    reason: value.reason,
    transient: value.transient === true,
  };
}

export function parseWorkflowCaseResult(value: unknown): WorkflowCaseResult {
  const dispositions: WorkflowDisposition[] = [
    "EXECUTED",
    "PREFLIGHT_BLOCKED",
    "CONVERSION_BLOCKED",
    "PIPELINE_BLOCKED",
    "NOT_SELECTED",
    "ALREADY_PASSED",
  ];
  if (
    !isRecord(value)
    || typeof value.testCaseId !== "string"
    || typeof value.sourceSheet !== "string"
    || typeof value.sourceRow !== "number"
    || !Number.isInteger(value.sourceRow)
    || !isWorkflowStatus(value.status)
    || !Array.isArray(value.attempts)
    || !dispositions.includes(value.disposition as WorkflowDisposition)
    || typeof value.actualResult !== "string"
    || typeof value.remarks !== "string"
  ) {
    throw new Error("Automation returned an invalid test case result.");
  }
  const parsedAttempts = value.attempts.map(parseAttemptResult);
  const parsedFailureLogs = Array.isArray(value.attemptFailureReasons)
    ? value.attemptFailureReasons
        .map(parseAttemptFailureLog)
        .filter((entry): entry is WorkflowAttemptFailureLog => entry !== null)
    : undefined;
  return {
    testCaseId: value.testCaseId,
    sourceSheet: value.sourceSheet,
    sourceRow: value.sourceRow,
    status: value.status,
    attempts: parsedAttempts,
    ...(typeof value.passedAfterRetry === "boolean"
      ? { passedAfterRetry: value.passedAfterRetry }
      : {}),
    ...(typeof value.retryCount === "number" ? { retryCount: value.retryCount } : {}),
    ...(parsedFailureLogs && parsedFailureLogs.length > 0
      ? { attemptFailureReasons: parsedFailureLogs }
      : {}),
    disposition: value.disposition as WorkflowDisposition,
    actualResult: value.actualResult,
    remarks: value.remarks,
    screenshots: Array.isArray(value.screenshots)
      ? value.screenshots.filter(isScreenshotEvidence)
      : [],
  };
}
