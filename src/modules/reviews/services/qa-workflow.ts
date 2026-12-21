import {
  apiValidationFieldKeys,
  apiValidationFieldLabels,
  matchingMethods,
  maxApprovedAnswers,
  maxConversationTurns,
  type ApiValidationFieldKey,
  type ApiValidationFieldRule,
  type ApiValidationResult,
  type BrowserConversation,
  type MatchingMethod,
  type OutcomeStatus,
  type QaCaseApiValidationConfig,
  type QaCaseContent,
  type QaCaseSnapshot,
} from "../../../../apps/worker/src/qa/contracts.ts";
import type { CaseResult } from "../../../../apps/worker/src/execution/results.ts";
import type { EvidenceCoverageSummary, TargetEnvironmentMetadata } from "../../../../apps/worker/src/execution/evidence.ts";
import { reviewCredentialText } from "../../../infrastructure/security/qa-credentials.ts";
import type { RunComparison } from "../../automation/services/run-comparison.ts";
import type { QaRunCertificationSummary } from "./run-certification.ts";

export {
  apiValidationFieldKeys,
  apiValidationFieldLabels,
  failureCategories,
  matchingMethods,
  maxApprovedAnswers,
  maxConversationTurns,
  outcomeLabels,
  outcomeStatuses,
  qaRoleLabels,
  qaRoles,
} from "../../../../apps/worker/src/qa/contracts.ts";
export type {
  ApiValidationCheckOutcome,
  ApiValidationFieldKey,
  ApiValidationFieldRule,
  ApiValidationResult,
  ApiValidationStatus,
  BrowserConversation,
  QaCaseApiValidationConfig,
  QaCaseContent,
  QaRole,
} from "../../../../apps/worker/src/qa/contracts.ts";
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

function isApiValidationFieldKey(value: unknown): value is ApiValidationFieldKey {
  return typeof value === "string" && apiValidationFieldKeys.some(key => key === value);
}

export function parseApiValidationConfig(value: unknown): QaCaseApiValidationConfig | undefined {
  if (value === undefined || value === null) return undefined;
  if (!isRecord(value)) throw new Error("Enter a valid API validation configuration.");
  const enabled = value.enabled === true;
  let subdomain: string | undefined;
  if (value.subdomain !== undefined && value.subdomain !== null) {
    if (typeof value.subdomain !== "string" || value.subdomain.length > 120) {
      throw new Error("Zendesk subdomain is limited to 120 characters.");
    }
    const cleaned = value.subdomain
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\//i, "")
      .split("/")[0]!
      .replace(/\.zendesk\.com$/i, "")
      .trim();
    if (cleaned && !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(cleaned)) {
      throw new Error("Enter a valid Zendesk subdomain (for example: con-blinkcx1).");
    }
    subdomain = cleaned || undefined;
  }

  const fields: ApiValidationFieldRule[] = [];
  if (value.fields !== undefined && value.fields !== null) {
    if (!Array.isArray(value.fields) || value.fields.length > 30) {
      throw new Error("API validation supports up to 30 predefined fields per case.");
    }
    for (const rawRule of value.fields) {
      if (!isRecord(rawRule)) throw new Error("Enter valid API validation field rules.");
      if (!isApiValidationFieldKey(rawRule.key)) {
        throw new Error("Select a supported predefined API field.");
      }
      const rawExpected = typeof rawRule.expected === "string" ? rawRule.expected.trim() : "";
      if (!rawExpected) continue;
      if (rawExpected.length > 500 || /[\r\n]/.test(rawExpected)) {
        throw new Error("Each predefined API field value must be a single line up to 500 characters.");
      }
      const reviewedExpected = reviewCredentialText(rawExpected);
      if (reviewedExpected.redacted) {
        throw new Error("Do not place raw credentials or tokens inside API validation fields.");
      }
      let customPath: string | undefined;
      if (rawRule.key === "custom") {
        const rawPath = typeof rawRule.customPath === "string" ? rawRule.customPath.trim() : "";
        if (!rawPath || rawPath.length > 120 || !/^[a-zA-Z0-9_.\[\]-]+$/.test(rawPath)) {
          throw new Error("Enter a valid custom JSON field path (letters, digits, dots, underscores).");
        }
        customPath = rawPath;
      }
      const matchMode: "equals" | "contains" =
        rawRule.match === "contains" || rawRule.match === "equals"
          ? rawRule.match
          : rawRule.key === "tags"
            ? "contains"
            : "equals";
      fields.push({
        key: rawRule.key,
        ...(customPath ? { customPath } : {}),
        expected: reviewedExpected.text,
        match: matchMode,
      });
    }
  }

  if (!enabled && !subdomain && fields.length === 0) {
    return undefined;
  }

  return {
    enabled,
    ...(subdomain ? { subdomain } : {}),
    fields,
  };
}

function parseConversation(value: unknown): BrowserConversation | undefined {
  if (value === undefined) return;
  if (!isRecord(value)) throw new Error("Enter the browser conversation settings.");
  const readText = (field: unknown, label: string, limit: number) => {
    if (typeof field !== "string" || !field.trim() || field.length > limit) {
      throw new Error(`${label} must contain 1 to ${limit} characters.`);
    }
    const text = field.trim();
    const reviewed = reviewCredentialText(text);
    if (reviewed.redacted || reviewed.needsReview || /\{\{|__QA_ENV_/i.test(text.replace(/^\{\{BASE_URL\}\}/, ""))) {
      throw new Error(`${label} must use test data without credentials or credential placeholders.`);
    }
    return text;
  };
  const url = readText(value.url, "Chat page URL", 1000);
  try {
    const expanded = url.replace(/^\{\{BASE_URL\}\}(?=\/|$)/, "https://environment.invalid");
    const parsed = new URL(expanded);
    if (!/^https?:\/\//i.test(expanded) || /[\s\\]/.test(expanded) || parsed.username || parsed.password || /[?&](?:token|access_token|code|password|client_secret|api[_-]?key)=/i.test(parsed.search)) throw new Error();
  } catch {
    throw new Error("Enter an HTTP or HTTPS chat page URL, or start the URL with {{BASE_URL}}.");
  }
  if (!Array.isArray(value.turns) || !value.turns.length || value.turns.length > maxConversationTurns) {
    throw new Error(`Enter 1 to ${maxConversationTurns} conversation turns.`);
  }
  const readOptionalSelector = (field: unknown, label: string) =>
    field === undefined || field === null || field === "" ? undefined : readText(field, label, 500);
  const launcherFrameSelector = readOptionalSelector(value.launcherFrameSelector, "Launcher frame selector");
  const launcherSelector = readOptionalSelector(value.launcherSelector, "Chat launcher selector");
  const frameSelector = readOptionalSelector(value.frameSelector, "Chat frame selector");
  const submitKey = value.submitKey === "Enter" ? "Enter" as const : undefined;
  return {
    url,
    ...(launcherFrameSelector ? { launcherFrameSelector } : {}),
    ...(launcherSelector ? { launcherSelector } : {}),
    ...(frameSelector ? { frameSelector } : {}),
    inputSelector: readText(value.inputSelector, "Message input selector", 500),
    sendSelector: readText(value.sendSelector, "Send button selector", 500),
    replySelector: readText(value.replySelector, "Bot reply selector", 500),
    ...(submitKey ? { submitKey } : {}),
    turns: value.turns.map((turn, index) => {
      const label = `Turn ${index + 1}`;
      if (!isRecord(turn) || !isMatchingMethod(turn.method) || !Array.isArray(turn.answers)
        || !turn.answers.length || turn.answers.length > (turn.method === "semantic" ? maxApprovedAnswers : 1)) {
        throw new Error(`${label} needs a matching method and expected answer. Semantic matching supports up to ${maxApprovedAnswers} approved answers.`);
      }
      const method = turn.method;
      const answers = turn.answers.map((answer) => readText(answer, `${label} expected answer`, method === "regex" ? 300 : 500));
      if (method === "regex") {
        try { new RegExp(answers[0]!, "u"); }
        catch { throw new Error(`${label} has an invalid regular expression.`); }
      }
      return {
        input: readText(turn.input, `${label} message`, 500),
        method,
        answers,
        ...(turn.setupTurn === true ? { setupTurn: true } : {}),
      };
    }),
  };
}

  };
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
  const conversation = parseConversation(value.conversation);
  const precondition = read("precondition", 4000) || (conversation ? "Open the configured chat in a fresh browser session." : "");
  const testData = read("testData", 4000);
  const steps = conversation ? `Navigate to ${conversation.url}` : read("steps", 12000);
  const expected = conversation ? "Each bot reply matches its configured expectation." : read("expected", 8000);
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
  const apiValidation = parseApiValidationConfig(value.apiValidation);
  return {
    title, precondition, testData, steps, expected, method: value.method, assertionMethods: overrides, draft, loginGroup, skipReason,
    ...(apiValidation ? { apiValidation } : {}),
    ...(conversation ? { conversation } : {}),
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
