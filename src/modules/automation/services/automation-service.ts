import { isAttemptNumber, type AttemptNumber } from "../../../../apps/worker/src/execution/attempt-policy.ts";
import type { ScreenshotEvidence } from "../../../../apps/worker/src/execution/screenshots.ts";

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

export function workflowScreenshotPreviews(runId: string, screenshots: readonly ScreenshotEvidence[] = []): WorkflowScreenshotPreview[] {
  return screenshots.map(({ attempt, status, filename, maskedCategories }) => ({
    attempt, status, maskedCategories, url: `/api/automation/${encodeURIComponent(runId)}/screenshots/${encodeURIComponent(filename)}`,
  }));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isWorkflowStatus(value: unknown): value is WorkflowStatus {
  return value === "PASS" || value === "FAIL" || value === "FLAKY" || value === "CANNOT RUN";
}

function parseStepResult(value: unknown): WorkflowStepResult {
  if (!isRecord(value)
    || typeof value.index !== "number"
    || !Number.isInteger(value.index)
    || !["PASS", "FAIL", "ERROR"].includes(String(value.status))
    || typeof value.detail !== "string"
    || (value.evidence !== undefined && typeof value.evidence !== "string")) {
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
  if (!isRecord(value)
    || !isAttemptNumber(value.attempt)
    || !["PASS", "FAIL", "ERROR"].includes(String(value.status))
    || !Array.isArray(value.actions)
    || !Array.isArray(value.assertions)
    || !Array.isArray(value.errors)
    || !value.errors.every((error) => typeof error === "string")) {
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
  return isRecord(value) && isAttemptNumber(value.attempt)
    && (value.status === "PASS" || value.status === "FAIL" || value.status === "ERROR")
    && typeof value.filename === "string" && /^[a-zA-Z0-9_-]+\.png$/.test(value.filename)
    && typeof value.sha256 === "string" && /^[a-f0-9]{64}$/.test(value.sha256);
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
  if (!isRecord(value)
    || typeof value.testCaseId !== "string"
    || typeof value.sourceSheet !== "string"
    || typeof value.sourceRow !== "number"
    || !Number.isInteger(value.sourceRow)
    || !isWorkflowStatus(value.status)
    || !Array.isArray(value.attempts)
    || !dispositions.includes(value.disposition as WorkflowDisposition)
    || typeof value.actualResult !== "string"
    || typeof value.remarks !== "string") {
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
    screenshots: Array.isArray(value.screenshots) ? value.screenshots.filter(isScreenshotEvidence) : [],
  };
}

function parseAutomationResult(value: unknown): WorkbookAutomationResult {
  const statuses: WorkflowStatus[] = ["PASS", "FAIL", "FLAKY", "CANNOT RUN"];
  if (!isRecord(value)
    || typeof value.generatedAt !== "string"
    || typeof value.outputFileName !== "string"
    || typeof value.workbookUrl !== "string"
    || typeof value.alreadyPassed !== "number"
    || !Array.isArray(value.cases)) {
    throw new Error("Automation returned an invalid workflow summary.");
  }
  const counts = value.counts;
  if (!isRecord(counts) || !statuses.every((status) => typeof counts[status] === "number")) {
    throw new Error("Automation returned invalid outcome counts.");
  }
  return {
    generatedAt: value.generatedAt,
    outputFileName: value.outputFileName,
    workbookUrl: value.workbookUrl,
    ...(typeof value.runId === "string" ? { runId: value.runId } : {}),
    counts: {
      PASS: counts.PASS as number,
      FAIL: counts.FAIL as number,
      FLAKY: counts.FLAKY as number,
      "CANNOT RUN": counts["CANNOT RUN"] as number,
    },
    alreadyPassed: value.alreadyPassed,
    cases: value.cases.map(parseWorkflowCaseResult),
  };
}

export interface AutomationRunOptions {
  allowedOrigins?: string;
  zendeskOAuthKey?: string;
  zendeskOAuthSessionId?: string;
  interactionId?: string;
}

export type AutomationProgressPhase =
  | "pipeline"
  | "conversion"
  | "execution"
  | "writeback"
  | "completed";

export interface AutomationProgressSnapshot {
  phase: AutomationProgressPhase;
  phaseLabel: string;
  detail: string;
  percent: number;
  currentCaseIndex?: number;
  totalCases?: number;
  currentTestCaseId?: string;
  completedTestCaseIds?: string[];
  passedCases?: number;
  failedCases?: number;
  reviewCases?: number;
  currentAttempt?: number;
  maxAttempts?: number;
  retrying?: boolean;
  retryReason?: string;
  retryCount?: number;
  updatedAt: string;
}

export interface AutomationTwoFactorChallenge {
  challengeId: string;
  type: "2fa";
  testCaseId: string;
  sourceSheet: string;
  sourceRow: number;
  attempt: number;
  prompt: string;
  pageUrl: string;
  createdAt: string;
  expiresAt: string;
  timeoutMs: number;
}

export async function fetchAutomationChallenge(
  interactionId: string,
): Promise<{
  active: boolean;
  challenge: AutomationTwoFactorChallenge | null;
  progress: AutomationProgressSnapshot | null;
}> {
  const response = await fetch(
    `/api/automation/interaction/${encodeURIComponent(interactionId)}`,
    {
      method: "GET",
      cache: "no-store",
    },
  );
  if (!response.ok) {
    return { active: false, challenge: null, progress: null };
  }
  const payload = (await response.json()) as unknown;
  if (!isRecord(payload)) {
    return { active: false, challenge: null, progress: null };
  }
  const active = payload.active === true;

  let progress: AutomationProgressSnapshot | null = null;
  const rawProgress = payload.progress;
  if (
    isRecord(rawProgress)
    && typeof rawProgress.phase === "string"
    && ["pipeline", "conversion", "execution", "writeback", "completed"].includes(rawProgress.phase)
    && typeof rawProgress.phaseLabel === "string"
    && typeof rawProgress.detail === "string"
    && typeof rawProgress.percent === "number"
    && typeof rawProgress.updatedAt === "string"
  ) {
    progress = {
      phase: rawProgress.phase as AutomationProgressPhase,
      phaseLabel: rawProgress.phaseLabel,
      detail: rawProgress.detail,
      percent: rawProgress.percent,
      ...(typeof rawProgress.currentCaseIndex === "number" ? { currentCaseIndex: rawProgress.currentCaseIndex } : {}),
      ...(typeof rawProgress.totalCases === "number" ? { totalCases: rawProgress.totalCases } : {}),
      ...(typeof rawProgress.currentTestCaseId === "string" ? { currentTestCaseId: rawProgress.currentTestCaseId } : {}),
      ...(Array.isArray(rawProgress.completedTestCaseIds)
        ? {
            completedTestCaseIds: rawProgress.completedTestCaseIds.filter(
              (id): id is string => typeof id === "string" && id.length > 0,
            ),
          }
        : {}),
      ...(typeof rawProgress.passedCases === "number" ? { passedCases: rawProgress.passedCases } : {}),
      ...(typeof rawProgress.failedCases === "number" ? { failedCases: rawProgress.failedCases } : {}),
      ...(typeof rawProgress.reviewCases === "number" ? { reviewCases: rawProgress.reviewCases } : {}),
      ...(typeof rawProgress.currentAttempt === "number" ? { currentAttempt: rawProgress.currentAttempt } : {}),
      ...(typeof rawProgress.maxAttempts === "number" ? { maxAttempts: rawProgress.maxAttempts } : {}),
      ...(typeof rawProgress.retrying === "boolean" ? { retrying: rawProgress.retrying } : {}),
      ...(typeof rawProgress.retryReason === "string" ? { retryReason: rawProgress.retryReason } : {}),
      ...(typeof rawProgress.retryCount === "number" ? { retryCount: rawProgress.retryCount } : {}),
      updatedAt: rawProgress.updatedAt,
    };
  }

  const rawChallenge = payload.challenge;
  if (
    isRecord(rawChallenge)
    && typeof rawChallenge.challengeId === "string"
    && rawChallenge.type === "2fa"
    && typeof rawChallenge.testCaseId === "string"
    && typeof rawChallenge.sourceSheet === "string"
    && typeof rawChallenge.sourceRow === "number"
    && typeof rawChallenge.attempt === "number"
    && typeof rawChallenge.prompt === "string"
    && typeof rawChallenge.pageUrl === "string"
    && typeof rawChallenge.createdAt === "string"
    && typeof rawChallenge.expiresAt === "string"
    && typeof rawChallenge.timeoutMs === "number"
  ) {
    return {
      active,
      progress,
      challenge: {
        challengeId: rawChallenge.challengeId,
        type: "2fa",
        testCaseId: rawChallenge.testCaseId,
        sourceSheet: rawChallenge.sourceSheet,
        sourceRow: rawChallenge.sourceRow,
        attempt: rawChallenge.attempt,
        prompt: rawChallenge.prompt,
        pageUrl: rawChallenge.pageUrl,
        createdAt: rawChallenge.createdAt,
        expiresAt: rawChallenge.expiresAt,
        timeoutMs: rawChallenge.timeoutMs,
      },
    };
  }
  return { active, challenge: null, progress };
}

export async function submitAutomationTwoFactorCode(
  interactionId: string,
  input: { challengeId: string; code?: string; cancel?: boolean },
): Promise<void> {
  const response = await fetch(
    `/api/automation/interaction/${encodeURIComponent(interactionId)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    },
  );
  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    // Ignore non-JSON body
  }
  if (!response.ok) {
    const message =
      isRecord(payload) && typeof payload.error === "string"
        ? payload.error
        : `Unable to submit 2FA code (HTTP ${response.status}).`;
    throw new Error(message);
  }
}

export async function runWorkbookAutomation(
  file: File,
  projectId: string,
  optionsOrOrigins?: string | AutomationRunOptions,
): Promise<WorkbookAutomationResult> {
  const options: AutomationRunOptions =
    typeof optionsOrOrigins === "string"
      ? { allowedOrigins: optionsOrOrigins }
      : optionsOrOrigins ?? {};

  const body = new FormData();

  body.set("workbook", file);
  if (options.allowedOrigins?.trim()) {
    body.set("allowedOrigins", options.allowedOrigins.trim());
  }
  if (options.interactionId?.trim()) {
    body.set("interactionId", options.interactionId.trim());
  }
  if (options.zendeskOAuthKey?.trim()) {
    body.set("zendeskOAuthKey", options.zendeskOAuthKey.trim());
  }
  if (options.zendeskOAuthSessionId?.trim()) {
    body.set("zendeskOAuthSessionId", options.zendeskOAuthSessionId.trim());
  }

  if (!projectId?.trim()) {
    throw new Error("A valid project ID is required.");
  }

  body.set("projectId", projectId.trim());

  const response = await fetch("/api/automation", {
    method: "POST",
    body,
  });

  let payload: unknown;

  try {
    payload = await response.json();
  } catch {
    throw new Error(
      `Automation returned an unreadable response (HTTP ${response.status}).`,
    );
  }

  if (!response.ok) {
    const message =
      isRecord(payload) && typeof payload.error === "string"
        ? payload.error
        : `Automation failed with HTTP ${response.status}.`;

    throw new Error(message);
  }

  return parseAutomationResult(payload);
}
