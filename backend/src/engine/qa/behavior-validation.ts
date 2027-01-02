import type {
  BehaviorCheckPolicy,
  BehaviorCheckStatus,
  BehaviorCheckType,
} from "@qa/backend/contracts/qa/contracts";
import type { SemanticEvaluationResult } from "./matching.ts";
import { redactEvidenceValue } from "@qa/backend/contracts/execution/evidence";
import type {
  BehaviorCheckOutcome,
  BehaviorValidationResult,
} from "@qa/backend/contracts/execution/results";
import {
  boundRedacted,
  hasBehaviorConfiguration,
  MAX_FIELD_LENGTH,
  type BehaviorCheckEvaluator,
  type BusinessHoursState,
  type ReplyLanguageSignals,
  type ValidateTurnBehaviorsInput,
} from "./behavior/shared.ts";
import {
  evaluateBusinessHoursCheck,
  evaluateBusinessHoursState,
} from "./behavior/business-hours.ts";
import {
  evaluateDataCaptureCheck,
  evaluateFallbackCheck,
  evaluateGreetingCheck,
  evaluateHandoverCheck,
} from "./behavior/conversation-checks.ts";
import {
  detectReplyLanguageSignals,
  evaluateEmptyResponseCheck,
  evaluateLanguageCheck,
  evaluateToneCheck,
} from "./behavior/language-tone.ts";

export {
  detectReplyLanguageSignals,
  evaluateBusinessHoursState,
  hasBehaviorConfiguration,
  type BehaviorCheckEvaluator,
  type BusinessHoursState,
  type ReplyLanguageSignals,
  type ValidateTurnBehaviorsInput,
};

/**
 * Open/Closed strategy registry for turn behavior checks.
 * New behavior check types register here without modifying the validation loop.
 */
export const BEHAVIOR_CHECK_REGISTRY: Readonly<Record<BehaviorCheckType, BehaviorCheckEvaluator>> = {
  greeting: evaluateGreetingCheck,
  data_capture: evaluateDataCaptureCheck,
  fallback: evaluateFallbackCheck,
  handover: evaluateHandoverCheck,
  business_hours: evaluateBusinessHoursCheck,
  empty_response: (check, policy, input, sensitiveValues) =>
    evaluateEmptyResponseCheck(check, policy, input, sensitiveValues),
  language: evaluateLanguageCheck,
  tone: evaluateToneCheck,
};

export async function validateTurnBehaviors(
  input: ValidateTurnBehaviorsInput,
): Promise<BehaviorValidationResult | null> {
  if (!input.checks.length) {
    return null;
  }

  const allSensitiveValues = [
    ...(input.sensitiveValues ?? []),
    ...(input.ledger?.getSensitiveRawValues() ?? []),
  ];
  const cache = input.semanticCache ?? new Map<string, SemanticEvaluationResult>();
  const outcomes: BehaviorCheckOutcome[] = [];

  for (const check of input.checks) {
    const policy: BehaviorCheckPolicy = check.policy === "optional" ? "optional" : "required";
    const evaluator = BEHAVIOR_CHECK_REGISTRY[check.type];
    outcomes.push(await evaluator(check, policy, input, allSensitiveValues, cache));
  }

  const hardFailure = outcomes.some((outcome) => outcome.hardFailure);
  const requiresReview = !hardFailure && outcomes.some((outcome) => outcome.requiresReview);
  const hasReview = outcomes.some((outcome) => outcome.status === "REVIEW");
  const hasUnavailable = outcomes.some((outcome) => outcome.status === "UNAVAILABLE");

  const status: BehaviorCheckStatus = hardFailure
    ? "FAIL"
    : hasReview
      ? "REVIEW"
      : hasUnavailable
        ? "UNAVAILABLE"
        : "PASS";

  const passCount = outcomes.filter((o) => o.status === "PASS").length;
  const failCount = outcomes.filter((o) => o.status === "FAIL").length;
  const reviewCount = outcomes.filter((o) => o.status === "REVIEW").length;
  const unavailableCount = outcomes.filter((o) => o.status === "UNAVAILABLE").length;

  const counts: string[] = [`${passCount}/${outcomes.length} passed`];
  if (failCount > 0) counts.push(`${failCount} failed`);
  if (reviewCount > 0) counts.push(`${reviewCount} review`);
  if (unavailableCount > 0) counts.push(`${unavailableCount} unavailable`);

  const summary = boundRedacted(
    `Behavior validation ${status} (${counts.join(", ")}).`,
    allSensitiveValues,
  );

  return {
    status,
    hardFailure,
    requiresReview,
    checks: outcomes,
    summary,
  };
}

export function formatTurnBehaviorSummary(result: BehaviorValidationResult): string {
    const details = result.checks.map((check) => {
        const label = check.id ? `${check.type}:${check.id}` : check.type;
        return `${label}=${check.status}`;
    });
    const raw = [
        result.summary,
        details.length > 0 ? `Checks: ${details.join(", ")}.` : "",
    ]
        .filter(Boolean)
        .join(" ");
    return redactEvidenceValue(raw).slice(0, MAX_FIELD_LENGTH);
}

