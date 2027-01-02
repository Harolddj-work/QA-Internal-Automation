import { runInNewContext } from "node:vm";
import type {
  BehaviorCheckConfig,
  BehaviorCheckPolicy,
  BehaviorCheckStatus,
  BehaviorDayOfWeek,
  BehaviorValidationMethod,
  BrowserConversation,
  BusinessHoursScheduleConfig,
  HandoverPlatformEvidence,
  MatchingMethod,
} from "@qa/backend/contracts/qa/contracts";
import {
  evaluateMatchDetailed,
  type SemanticEvaluationResult,
  type SemanticEvaluator,
} from "../matching.ts";
import type { ConversationContextLedger } from "../../execution/conversation-context.ts";
import { redactEvidenceValue } from "@qa/backend/contracts/execution/evidence";
import type { BehaviorCheckOutcome } from "@qa/backend/contracts/execution/results";

export const MAX_FIELD_LENGTH = 240;
export const REGEX_TIMEOUT_MS = 30;
export const MAX_REGEX_PATTERN_LENGTH = 300;
export const MAX_REGEX_TEXT_LENGTH = 8000;

export const SOLICITATION_CUE_REGEX =
    /\b(?:please\s+(?:provide|share|enter|tell\s+me|give\s+me|send|specify|type|confirm\s+by\s+entering|re-?enter|re-?provide)|(?:can|could|would)\s+you\s+(?:please\s+)?(?:provide|share|give(?:\s+me)?|enter|send|specify|tell\s+me|re-?enter|re-?provide)|may\s+i\s+(?:have|get|know)|what\s+is\s+your|what'?s\s+your|need\s+your|kindly\s+(?:provide|share|enter|send)|re-?enter\s+your|enter\s+your|provide\s+your|share\s+your)\b/i;

export const GREETING_CUE_REGEX =
    /\b(?:hello|hi|hey|greetings|welcome|good\s+(?:morning|afternoon|evening)|how\s+can\s+i\s+(?:help|assist)|how\s+may\s+i\s+(?:help|assist)|how\s+can\s+we\s+(?:help|assist)|what\s+can\s+i\s+(?:help|assist|do)\s+(?:you\s+)?with|i(?:'m| am)\s+[a-z0-9_-]+.{0,40}(?:assistant|bot|helper|agent)|your\s+(?:virtual|digital|ai)\s+(?:assistant|helper|agent)|thank(?:s|\s+you)\s+for\s+(?:contacting|reaching\s+out|messaging|chatting)|kumusta|kamusta|mabuhay|magandang\s+(?:umaga|hapon|gabi)|hola|buenos\s+d[ií]as|buenas\s+(?:tardes|noches)|bonjour|guten\s+tag|ol[aá]|selamat\s+(?:pagi|siang|sore|malam))\b/i;

export const CLARIFICATION_CUE_REGEX =
    /\b(?:could\s+you\s+(?:please\s+)?(?:clarify|rephrase|elaborate|provide\s+more\s+(?:details?|info(?:rmation)?)|explain|tell\s+me\s+more)|can\s+you\s+(?:please\s+)?(?:clarify|rephrase|provide\s+more\s+(?:details?|info(?:rmation)?)|explain)|didn'?t\s+(?:quite\s+)?understand|do\s+not\s+understand|don'?t\s+understand|not\s+sure\s+what\s+you\s+mean|sorry,?\s+i\s+(?:didn'?t|do\s+not|don'?t)\s+(?:understand|catch|get)|please\s+(?:clarify|rephrase|try\s+again|provide\s+more\s+details?)|could\s+you\s+say\s+that\s+another\s+way|what\s+did\s+you\s+mean)\b|\?/i;

export const GENERAL_FALLBACK_CUE_REGEX =
    /\b(?:sorry|apologize|unable\s+to|can'?t\s+(?:help|assist)|cannot\s+(?:help|assist)|didn'?t\s+(?:quite\s+)?understand|don'?t\s+understand|not\s+sure|try\s+again|rephrase|clarify)\b|\?/i;

export const ESCALATION_CUE_REGEX =
    /\b(?:transfer\s+you|connect\s+you|speak\s+(?:to|with)\s+(?:a|an|our)?\s*(?:live\s+|human\s+)?(?:agent|representative|specialist|support)|live\s+agent|human\s+(?:agent|representative|specialist|support)|escalat(?:e|ing|ion)|support\s+team|customer\s+support\s+agent)\b/i;

export const HANDOVER_OFFER_CUE_REGEX =
    /\b(?:(?:would\s+you\s+like|do\s+you\s+want|i\s+can|we\s+can|let\s+me|happy\s+to|like\s+me\s+to).{0,45}(?:transfer|connect|speak|chat|talk|escalate)|transfer\s+you\s+to|connect\s+you\s+(?:with|to)|speak\s+(?:to|with)\s+(?:a|an|our)?\s*(?:live\s+|human\s+)?(?:agent|representative|specialist)|live\s+agent|human\s+(?:agent|representative|specialist)|escalate\s+(?:this\s+|your\s+request\s+)?to)\b/i;

export const HANDOVER_REQUEST_CUE_REGEX =
    /\b(?:transferring\s+you|connecting\s+you|putting\s+you\s+(?:through|in\s+touch)|routing\s+(?:your\s+)?(?:chat|request|conversation)|initiating\s+(?:a\s+)?(?:transfer|handover|handoff|escalation)|escalating\s+(?:your\s+)?(?:request|case|issue|chat)|handing\s+(?:you\s+)?over|an?\s+(?:live\s+|human\s+)?(?:agent|representative|specialist)\s+will\s+(?:be\s+with\s+you|join|assist|take\s+over)|someone\s+(?:from\s+our\s+team\s+)?will\s+(?:be\s+with\s+you|assist\s+you|join))\b/i;


export const LANGUAGE_ALIASES: Record<string, string> = {
  fil: "tl",
  filipino: "tl",
  tagalog: "tl",
  english: "en",
  spanish: "es",
  french: "fr",
  german: "de",
  indonesian: "id",
  malay: "ms",
  portuguese: "pt",
  japanese: "ja",
  korean: "ko",
  chinese: "zh",
  arabic: "ar",
  russian: "ru",
};

export interface BusinessHoursState {
    isOpen: boolean;
    localDate: string;
    localDay: BehaviorDayOfWeek;
    localTime: string;
    isHoliday: boolean;
}

export interface ReplyLanguageSignals {
    detected: string[];
    primary: string | null;
    ambiguous: boolean;
    reason: string;
}

export interface ValidateTurnBehaviorsInput {
    checks: readonly BehaviorCheckConfig[];
    observedReply: string;
    responseObserved?: boolean | undefined;
    isEmptyResponse?: boolean | undefined;
    currentTurnNumber: number;
    ledger?: ConversationContextLedger | undefined;
    handoverEvidence?: HandoverPlatformEvidence | undefined;
    now?: Date | (() => Date) | undefined;
    sensitiveValues?: readonly string[] | undefined;
    semantic?: SemanticEvaluator | undefined;
    semanticCache?: Map<string, SemanticEvaluationResult> | undefined;
}

export function normalizeSlotName(name: string): string {
    return name.trim().toLowerCase().replace(/[\s-]+/g, "_");
}

export function normalizeLanguageCode(code: string): string {
    const trimmed = code.trim().toLowerCase();
    if (!trimmed) return "";
    if (LANGUAGE_ALIASES[trimmed]) {
        return LANGUAGE_ALIASES[trimmed]!;
    }
    const base = trimmed.split(/[-_]/)[0] ?? trimmed;
    return LANGUAGE_ALIASES[base] ?? base;
}

export function escapeRegExp(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function boundRedacted(
    value: string,
    sensitiveValues: readonly string[],
    maxLength: number = MAX_FIELD_LENGTH,
): string {
    const redacted = redactEvidenceValue(value, sensitiveValues);
    if (redacted.length > maxLength) {
        return `${redacted.slice(0, Math.max(0, maxLength - 3))}...`;
    }
    return redacted;
}

export function testSafeRegex(
    pattern: string,
    text: string,
    flags: string = "iu",
): { matched: boolean; error?: string } {
    if (!pattern || pattern.length > MAX_REGEX_PATTERN_LENGTH) {
        return { matched: false, error: "Regex pattern is empty or exceeds the length limit." };
    }
    try {
        const matched =
            runInNewContext(
                "new RegExp(pattern, flags).test(text)",
                { pattern, flags, text: text.slice(0, MAX_REGEX_TEXT_LENGTH) },
                { timeout: REGEX_TIMEOUT_MS },
            ) === true;
        return { matched };
    } catch (error) {
        return {
            matched: false,
            error: error instanceof Error ? error.message : "Regex evaluation failed.",
        };
    }
}

export function findProhibitedMatch(
    patterns: readonly string[] | undefined,
    text: string,
): string | null {
    if (!patterns || patterns.length === 0) return null;
    for (const rawPattern of patterns) {
        const pattern = rawPattern.trim();
        if (!pattern) continue;
        if (testSafeRegex(pattern, text, "iu").matched) {
            return pattern;
        }
    }
    return null;
}

export function matchesPhraseInClause(clause: string, phrase: string): boolean {
    const trimmed = phrase.trim();
    if (!trimmed) return false;
    const escaped = escapeRegExp(trimmed).replace(/\s+/g, "\\s+");
    const prefix = /^[a-zA-Z0-9_]/.test(trimmed) ? "\\b" : "";
    const suffix = /[a-zA-Z0-9_]$/.test(trimmed) ? "\\b" : "";
    return new RegExp(`${prefix}${escaped}${suffix}`, "i").test(clause);
}


export type BehaviorCheckEvaluator = (
  check: BehaviorCheckConfig,
  policy: BehaviorCheckPolicy,
  input: ValidateTurnBehaviorsInput,
  sensitiveValues: readonly string[],
  cache: Map<string, SemanticEvaluationResult>,
) => Promise<BehaviorCheckOutcome> | BehaviorCheckOutcome;

export function hasBehaviorConfiguration(conversation: BrowserConversation): boolean {
    if (Array.isArray(conversation.behaviorChecks) && conversation.behaviorChecks.length > 0) {
        return true;
    }
    return conversation.turns.some(
        (turn) => Array.isArray(turn.behaviorChecks) && turn.behaviorChecks.length > 0,
    );
}


export async function evaluateSemanticCached(
    semantic: SemanticEvaluator,
    cache: Map<string, SemanticEvaluationResult>,
    namespace: string,
    expected: readonly string[],
    redactedObserved: string,
): Promise<SemanticEvaluationResult> {
    const key = JSON.stringify([namespace, [...expected], redactedObserved]);
    const existing = cache.get(key);
    if (existing) {
        return existing;
    }
    const result = await semantic(expected, redactedObserved);
    cache.set(key, result);
    return result;
}

export function resolveMatchingMethod(
    check: BehaviorCheckConfig,
    fallback: MatchingMethod = "contains",
): MatchingMethod {
    if (check.answerMatchMethod) {
        return check.answerMatchMethod;
    }
    if (
        check.method === "exact" ||
        check.method === "contains" ||
        check.method === "keyword" ||
        check.method === "regex" ||
        check.method === "semantic"
    ) {
        return check.method;
    }
    return fallback;
}

interface AnswerCheckResult {
    status: BehaviorCheckStatus;
    evidenceAvailable: boolean;
    reason: string;
    methodUsed: BehaviorValidationMethod;
}

export async function evaluateApprovedAnswers(params: {
    answers: readonly string[];
    observedReply: string;
    matchMethod: MatchingMethod;
    useSemantic: boolean;
    namespace: string;
    semantic?: SemanticEvaluator | undefined;
    cache: Map<string, SemanticEvaluationResult>;
    sensitiveValues: readonly string[];
}): Promise<AnswerCheckResult> {
    const {
        answers,
        observedReply,
        matchMethod,
        useSemantic,
        namespace,
        semantic,
        cache,
        sensitiveValues,
    } = params;

    if (matchMethod === "semantic") {
        if (!semantic) {
            return {
                status: "REVIEW",
                evidenceAvailable: false,
                reason: "Semantic evaluation was requested, but no semantic evaluator is available.",
                methodUsed: "semantic",
            };
        }
        const redactedObserved = redactEvidenceValue(observedReply, sensitiveValues).slice(0, 4000);
        const verdict = await evaluateSemanticCached(
            semantic,
            cache,
            namespace,
            answers,
            redactedObserved,
        );
        if (verdict.reviewRequired) {
            return {
                status: "REVIEW",
                evidenceAvailable: true,
                reason: verdict.explanation || "Semantic evaluation requires manual review.",
                methodUsed: "semantic",
            };
        }
        return {
            status: verdict.passed ? "PASS" : "FAIL",
            evidenceAvailable: true,
            reason:
                verdict.explanation ||
                (verdict.passed
                    ? "Observed reply semantically matched an approved answer."
                    : "Observed reply did not semantically match any approved answer."),
            methodUsed: "semantic",
        };
    }

    let lastFailureExplanation = "Observed reply did not match any approved answer.";
    for (const answer of answers) {
        try {
            const evaluation = evaluateMatchDetailed(observedReply, answer, matchMethod);
            if (evaluation.passed) {
                return {
                    status: "PASS",
                    evidenceAvailable: true,
                    reason: evaluation.explanation,
                    methodUsed: matchMethod,
                };
            }
            lastFailureExplanation = evaluation.explanation;
        } catch (error) {
            lastFailureExplanation =
                error instanceof Error ? error.message : "Deterministic match evaluation failed.";
        }
    }

    if (useSemantic) {
        if (!semantic) {
            return {
                status: "REVIEW",
                evidenceAvailable: false,
                reason: `${lastFailureExplanation} Semantic fallback was requested, but no semantic evaluator is available.`,
                methodUsed: "hybrid",
            };
        }
        const redactedObserved = redactEvidenceValue(observedReply, sensitiveValues).slice(0, 4000);
        const verdict = await evaluateSemanticCached(
            semantic,
            cache,
            namespace,
            answers,
            redactedObserved,
        );
        if (verdict.reviewRequired) {
            return {
                status: "REVIEW",
                evidenceAvailable: true,
                reason: verdict.explanation || "Semantic fallback requires manual review.",
                methodUsed: "hybrid",
            };
        }
        return {
            status: verdict.passed ? "PASS" : "FAIL",
            evidenceAvailable: true,
            reason:
                verdict.explanation ||
                (verdict.passed
                    ? "Observed reply semantically matched an approved answer."
                    : lastFailureExplanation),
            methodUsed: "hybrid",
        };
    }

    return {
        status: "FAIL",
        evidenceAvailable: true,
        reason: lastFailureExplanation,
        methodUsed: matchMethod,
    };
}

export function buildOutcome(params: {
    check: BehaviorCheckConfig;
    policy: BehaviorCheckPolicy;
    method: BehaviorValidationMethod;
    expected: string;
    observed: string | null;
    evidenceAvailable: boolean;
    status: BehaviorCheckStatus;
    reason: string;
    sensitiveValues: readonly string[];
    requiresReviewOverride?: boolean | undefined;
    detail?: Record<string, string | boolean> | undefined;
}): BehaviorCheckOutcome {
    const {
        check,
        policy,
        method,
        expected,
        observed,
        evidenceAvailable,
        status,
        reason,
        sensitiveValues,
        requiresReviewOverride,
        detail,
    } = params;

    const hardFailure = status === "FAIL";
    const requiresReview =
        requiresReviewOverride !== undefined
            ? requiresReviewOverride
            : !hardFailure && (status === "REVIEW" || status === "UNAVAILABLE") && policy === "required";

    const redactedDetail = detail
        ? Object.fromEntries(
              Object.entries(detail).map(([k, v]) => [
                  boundRedacted(k, sensitiveValues, 80),
                  typeof v === "string" ? boundRedacted(v, sensitiveValues, 120) : v,
              ]),
          )
        : undefined;

    return {
        ...(check.id !== undefined ? { id: boundRedacted(check.id, sensitiveValues, 80) } : {}),
        type: check.type,
        policy,
        method,
        expected: boundRedacted(expected, sensitiveValues),
        observed: observed === null ? null : boundRedacted(observed, sensitiveValues),
        evidenceAvailable,
        status,
        hardFailure,
        requiresReview,
        reason: boundRedacted(reason, sensitiveValues),
        ...(redactedDetail ? { detail: redactedDetail } : {}),
    };
}

