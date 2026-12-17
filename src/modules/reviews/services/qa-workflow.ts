import { matchingMethods, type MatchingMethod, type OutcomeStatus, type QaCaseContent, type QaCaseSnapshot } from "../../../../apps/worker/src/qa/contracts.ts";
import type { CaseResult } from "../../../../apps/worker/src/execution/results.ts";
import type { EvidenceCoverageSummary, TargetEnvironmentMetadata } from "../../../../apps/worker/src/execution/evidence.ts";
import { reviewCredentialText } from "../../../infrastructure/security/qa-credentials.ts";
import type { RunComparison } from "../../automation/services/run-comparison.ts";
import type { QaRunCertificationSummary } from "./run-certification.ts";

export { failureCategories, matchingMethods, outcomeLabels, outcomeStatuses, qaRoleLabels, qaRoles } from "../../../../apps/worker/src/qa/contracts.ts";
export type { QaCaseContent, QaRole } from "../../../../apps/worker/src/qa/contracts.ts";
export const reviewStatusLabels: Record<string, string> = {
  submitted: "Awaiting senior review", in_review: "In senior review", approved: "With QA Manager",
  returned: "Returned to QA", certified: "Certified", certified_with_exceptions: "Certified with exceptions",
};
export interface LibraryCase { id: string; case_key: string; current_version: number; retired: boolean; content: QaCaseContent }
export type PreparationStatus = "READY" | "NEEDS_CLARIFICATION" | "CREDENTIAL_REVIEW" | "SKIPPED" | "UNSUPPORTED" | "INVALID" | "CONVERSION_ERROR";
export interface CasePreparation { id: string; version: number; status: PreparationStatus; reasons: string[]; actions?: string[]; assertions?: string[] }
export const preparationLabels: Record<PreparationStatus, string> = {
  READY: "Instructions ready", NEEDS_CLARIFICATION: "Needs clarification", CREDENTIAL_REVIEW: "Credential review",
  SKIPPED: "Skip configured", UNSUPPORTED: "Unsupported instructions", INVALID: "Invalid instructions", CONVERSION_ERROR: "Preparation error",
};
export interface QaResultCase extends Omit<CaseResult, "status"> {
  caseId: string;
  key: string;
  title: string;
  version: number;
  status: OutcomeStatus;
}
export interface QaRun {
  runId: string;
  rootRunId: string;
  parentRunId: string | null;
  status: string;
  userId: string;
  rootRunUserId?: string;
  hasActiveRerun?: boolean;
  startedAt?: string | null;
  completedAt?: string | null;
  createdAt?: string | null;
  selection: QaCaseSnapshot[];
  progress: {
    phaseLabel: string;
    percent: number;
    detail?: string;
    retrying?: boolean;
    currentAttempt?: number;
    maxAttempts?: number;
    retryReason?: string;
  } | null;
  challenge: { challengeId: string; testCaseId: string; expiresAt: string } | null;
  error: string | null;
  result: {
    counts: Record<OutcomeStatus, number>;
    cases: QaResultCase[];
    generatedAt?: string;
    environment?: TargetEnvironmentMetadata;
    evidenceCoverage?: EvidenceCoverageSummary;
  } | null;
  classifications: Record<string, string>;
  suite: Array<Omit<QaReviewCase, "status" | "runId"> & { status: OutcomeStatus; runId: string }>;
  certification?: QaRunCertificationSummary;
  comparison?: RunComparison | null;
}
export interface QaReviewCase {
  caseId: string;
  key: string;
  title: string;
  version: number;
  status: OutcomeStatus | "NOT_RUN";
  runId: string | null;
  failureCategory?: string | null;
}
export interface QaProjectReviewEvent {
  id: string;
  action: string;
  actor: string;
  reason: string | null;
  created_at: string;
  review_id: string | null;
}
export const STALE_REVIEW_CONFLICT_MESSAGE =
  "This review was updated in another session. Reload before submitting a decision.";

export function parseReviewRevision(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) {
    return null;
  }
  return value;
}

export interface QaReview {
  id: string;
  project_id: string;
  root_run_id: string | null;
  status: string;
  revision: number;
  submitted_by: string | null;
  reviewer_id: string | null;
  manager_name: string | null;
  submitted_at: string;
  reviewed_at: string | null;
  certified_at: string | null;
  submission_note: string;
  review_note: string | null;
  decision_note: string | null;
  exceptions: Record<string, string>;
  snapshot: QaReviewCase[];
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isMatchingMethod(value: unknown): value is MatchingMethod {
  return typeof value === "string" && matchingMethods.some(method => method === value);
}

export function parseCaseContent(value: unknown): QaCaseContent {
  if (!isRecord(value)) throw new Error("Enter the test case details.");
  const draft = value.draft === true;
  const read = (name: string, limit: number) => {
    const field = value[name];
    if (typeof field !== "string" || field.length > limit) throw new Error(`${name} is limited to ${limit} characters.`);
    const reviewed = reviewCredentialText(field.trim());
    if (reviewed.redacted) throw new Error("Remove inline credentials. Use a test session or a supported credential placeholder.");
    if (!draft && reviewed.needsReview) throw new Error("Replace the marked credential fields before marking this case ready.");
    if (reviewed.text.length > limit) throw new Error(`${name} is limited to ${limit} characters.`);
    return reviewed.text;
  };
  const title = read("title", 240);
  const precondition = read("precondition", 4000);
  const testData = read("testData", 4000);
  const steps = read("steps", 12000);
  const expected = read("expected", 8000);
  const loginGroup = value.loginGroup === undefined ? "" : read("loginGroup", 100);
  const skipReason = value.skipReason === undefined ? "" : read("skipReason", 1000);
  const readMeta = (name: string, limit: number): string | undefined => {
    const field = value[name];
    if (field === undefined || field === null) return undefined;
    if (typeof field !== "string" || field.length > limit) throw new Error(`${name} is limited to ${limit} characters.`);
    const trimmed = field.trim();
    return trimmed || undefined;
  };
  const sourceFile = readMeta("sourceFile", 255);
  const sourceSheet = readMeta("sourceSheet", 120);
  const channel = readMeta("channel", 80);
  const actorRole = readMeta("actorRole", 80);
  if (!title || (!draft && !skipReason && (!precondition || !steps || !expected))) throw new Error("Enter the case details before marking it ready, or provide a reason for skipping it.");
  if (!isMatchingMethod(value.method)) throw new Error("Choose a supported matching method.");
  const overrides: QaCaseContent["assertionMethods"] = {};
  if (value.assertionMethods !== undefined) {
    if (!isRecord(value.assertionMethods)) throw new Error("Enter valid assertion overrides.");
    for (const [index, method] of Object.entries(value.assertionMethods)) {
      if (!/^[1-9]\d?$/.test(index) || !isMatchingMethod(method)) throw new Error("Use assertion numbers 1 to 99 and select a valid method.");
      overrides[index] = method;
    }
  }
  return {
    title, precondition, testData, steps, expected, method: value.method, assertionMethods: overrides, draft, loginGroup, skipReason,
    ...(sourceFile ? { sourceFile } : {}),
    ...(sourceSheet ? { sourceSheet } : {}),
    ...(channel ? { channel } : {}),
    ...(actorRole ? { actorRole } : {}),
  };
}

export async function qaRequest<T>(url: string, body?: Record<string, unknown> | FormData): Promise<T> {
  const response = await fetch(url, body ? {
    method: "POST",
    ...(body instanceof FormData ? { body } : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
  } : { cache: "no-store" });
  const data = await response.json();
  if (!response.ok) throw new Error(typeof data?.error === "string" ? data.error : "The request could not be completed.");
  return data as T;
}
