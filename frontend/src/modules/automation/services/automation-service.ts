import { isRecord } from "@qa/backend/contracts/utils/guards";
import {
  isWorkflowStatus,
  parseWorkflowCaseResult,
  workflowScreenshotPreviews,
  type WorkbookAutomationResult,
  type WorkflowAttemptFailureLog,
  type WorkflowAttemptResult,
  type WorkflowCaseResult,
  type WorkflowDisposition,
  type WorkflowScreenshotPreview,
  type WorkflowStatus,
  type WorkflowStepResult,
  type WorkflowStepStatus,
} from "@/shared/qa/workflow-results";

export {
  parseWorkflowCaseResult,
  workflowScreenshotPreviews,
  type WorkbookAutomationResult,
  type WorkflowAttemptFailureLog,
  type WorkflowAttemptResult,
  type WorkflowCaseResult,
  type WorkflowDisposition,
  type WorkflowScreenshotPreview,
  type WorkflowStatus,
  type WorkflowStepResult,
  type WorkflowStepStatus,
};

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
