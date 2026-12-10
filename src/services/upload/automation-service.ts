import { isAttemptNumber, type AttemptNumber } from "../../../apps/worker/src/execution/attempt-policy.ts";
import type { ScreenshotEvidence } from "../../../apps/worker/src/execution/screenshots.ts";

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

export interface WorkflowAttemptResult {
  attempt: AttemptNumber;
  status: WorkflowStepStatus;
  actions: WorkflowStepResult[];
  assertions: WorkflowStepResult[];
  errors: string[];
}

export interface WorkflowCaseResult {
  testCaseId: string;
  sourceSheet: string;
  sourceRow: number;
  status: WorkflowStatus;
  attempts: WorkflowAttemptResult[];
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
}

export function workflowScreenshotPreviews(runId: string, screenshots: readonly ScreenshotEvidence[] = []): WorkflowScreenshotPreview[] {
  return screenshots.map(({ attempt, status, filename }) => ({
    attempt, status, url: `/api/automation/${encodeURIComponent(runId)}/screenshots/${encodeURIComponent(filename)}`,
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
  };
}

function isScreenshotEvidence(value: unknown): value is ScreenshotEvidence {
  return isRecord(value) && isAttemptNumber(value.attempt)
    && (value.status === "PASS" || value.status === "FAIL" || value.status === "ERROR")
    && typeof value.filename === "string" && /^[a-zA-Z0-9_-]+\.png$/.test(value.filename)
    && typeof value.sha256 === "string" && /^[a-f0-9]{64}$/.test(value.sha256);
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
  return {
    testCaseId: value.testCaseId,
    sourceSheet: value.sourceSheet,
    sourceRow: value.sourceRow,
    status: value.status,
    attempts: value.attempts.map(parseAttemptResult),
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

export async function runWorkbookAutomation(
  file: File,
  projectId: string,
  allowedOrigins?: string,
  projectId?: string,
): Promise<WorkbookAutomationResult> {
  const body = new FormData();

  body.set("workbook", file);
  body.set("projectId", projectId);
  if (allowedOrigins?.trim()) {
    body.set("allowedOrigins", allowedOrigins.trim());
  }
  if (!projectId?.trim()) {
    throw new Error("A valid project ID is required.");
  }
  body.set("projectId", projectId.trim());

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
