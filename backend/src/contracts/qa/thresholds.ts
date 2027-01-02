import {
    DEFAULT_QA_THRESHOLDS,
    qaOverrideStatuses,
    type QaThresholdBand,
    type QaThresholdConfig,
    type QaVerdictOverrideStatus,
} from "./contracts.ts";
import type { SemanticEvaluationResult } from "../execution/types.ts";

export const MIN_REASON_LENGTH = 3;
export const MAX_THRESHOLD_REASON_LENGTH = 500;
export const MAX_OVERRIDE_REASON_LENGTH = 1000;

/**
 * Validates and normalizes audited AI score thresholds.
 * Enforces 0 <= failThreshold < passThreshold <= 100 so a clear Needs Review band always exists.
 */
export function parseQaThresholdConfig(raw: unknown): QaThresholdConfig {
    if (raw === null || raw === undefined) {
        return { ...DEFAULT_QA_THRESHOLDS };
    }
    if (typeof raw !== "object" || Array.isArray(raw)) {
        throw new Error("Thresholds must be a valid object with passThreshold and failThreshold.");
    }
    const record = raw as Record<string, unknown>;
    const rawPass = record.passThreshold;
    const rawFail = record.failThreshold;

    const passThreshold = typeof rawPass === "number" ? rawPass : Number(rawPass);
    const failThreshold = typeof rawFail === "number" ? rawFail : Number(rawFail);

    if (!Number.isInteger(passThreshold) || passThreshold < 1 || passThreshold > 100) {
        throw new Error("Pass threshold must be a whole number between 1 and 100.");
    }
    if (!Number.isInteger(failThreshold) || failThreshold < 0 || failThreshold > 99) {
        throw new Error("Fail threshold must be a whole number between 0 and 99.");
    }
    if (failThreshold >= passThreshold) {
        throw new Error("Fail threshold must be lower than Pass threshold so a Needs Review band exists.");
    }

    return { passThreshold, failThreshold };
}

/**
 * Safely parses stored threshold JSON from the database, falling back to DEFAULT_QA_THRESHOLDS
 * if the stored column is null or malformed.
 */
export function safeParseQaThresholdConfig(raw: unknown): QaThresholdConfig {
    try {
        return parseQaThresholdConfig(raw);
    } catch {
        return { ...DEFAULT_QA_THRESHOLDS };
    }
}

export function validateThresholdChangeReason(raw: unknown): string {
    if (typeof raw !== "string") {
        throw new Error("Provide a reason for updating the AI thresholds (minimum 3 characters).");
    }
    const cleaned = raw.replace(/\s+/g, " ").trim();
    if (cleaned.length < MIN_REASON_LENGTH || cleaned.length > MAX_THRESHOLD_REASON_LENGTH) {
        throw new Error(
            `Threshold change reason must be between ${MIN_REASON_LENGTH} and ${MAX_THRESHOLD_REASON_LENGTH} characters.`,
        );
    }
    return cleaned;
}

export function validateVerdictOverrideInput(input: unknown): {
    overrideStatus: QaVerdictOverrideStatus;
    reason: string;
} {
    if (!input || typeof input !== "object" || Array.isArray(input)) {
        throw new Error("Enter an override verdict and reason.");
    }
    const record = input as Record<string, unknown>;
    const status = record.overrideStatus;
    if (typeof status !== "string" || !qaOverrideStatuses.some((value) => value === status)) {
        throw new Error("Override verdict must be either PASS or FAIL.");
    }
    if (typeof record.reason !== "string") {
        throw new Error("A plain-language reason is required for every QA verdict override.");
    }
    const reason = record.reason.replace(/\s+/g, " ").trim();
    if (reason.length < MIN_REASON_LENGTH || reason.length > MAX_OVERRIDE_REASON_LENGTH) {
        throw new Error(
            `Override reason must be between ${MIN_REASON_LENGTH} and ${MAX_OVERRIDE_REASON_LENGTH} characters.`,
        );
    }
    return {
        overrideStatus: status as QaVerdictOverrideStatus,
        reason,
    };
}

/**
 * Guarantees that no verdict or case result is ever emitted without a human-readable reason (AIV-06).
 */
export function ensureVerdictReason(reason: string | null | undefined, fallback: string): string {
    const cleaned = typeof reason === "string" ? reason.replace(/\s+/g, " ").trim() : "";
    if (cleaned.length > 0) return cleaned;
    const cleanFallback = fallback.replace(/\s+/g, " ").trim();
    return cleanFallback || "Automated check completed; review the recorded evidence.";
}

export function formatThresholdBandSummary(thresholds: QaThresholdConfig): string {
    return `Fail < ${thresholds.failThreshold}%, Needs Review ${thresholds.failThreshold}–${thresholds.passThreshold - 1}%, Pass ≥ ${thresholds.passThreshold}%`;
}

export function classifyScoreBand(score: number, thresholds: QaThresholdConfig): QaThresholdBand {
    if (score >= thresholds.passThreshold) return "pass";
    if (score >= thresholds.failThreshold) return "needs_review";
    return "fail";
}

/**
 * Applies audited numeric thresholds (Pass / Needs Review / Fail) to a semantic evaluation result.
 * - Hard failures (handled upstream) always FAIL regardless of score.
 * - Score >= passThreshold (and model did not flag a factual mismatch) -> PASS.
 * - failThreshold <= score < passThreshold -> NEEDS_REVIEW (QA decides).
 * - Score < failThreshold -> FAIL.
 * - Contradictory high score with model "mismatch" -> NEEDS_REVIEW (conservative safety).
 * - Missing score -> NEEDS_REVIEW.
 */
export function applyScoreThresholds(input: {
    score?: number | undefined;
    modelDecision: "match" | "mismatch" | "uncertain";
    reason: string;
    matchedAnswer?: string | undefined;
    thresholds: QaThresholdConfig;
    modelVersion?: string | undefined;
}): SemanticEvaluationResult {
    const { score, modelDecision, matchedAnswer, thresholds, modelVersion } = input;
    const baseReason = ensureVerdictReason(
        input.reason,
        modelDecision === "match"
            ? "Observed reply aligned with the approved reference answer."
            : modelDecision === "mismatch"
                ? "Observed reply differed from the approved reference answer."
                : "Semantic comparison was inconclusive and requires QA review.",
    );
    const meta = {
        appliedThresholds: { ...thresholds },
        ...(modelVersion ? { modelVersion } : {}),
    };

    if (score === undefined || !Number.isFinite(score)) {
        return {
            passed: false,
            reviewRequired: true,
            needsReview: true,
            thresholdBand: "needs_review",
            explanation: `${baseReason} (Needs Review: no numeric similarity score returned; thresholds: ${formatThresholdBandSummary(thresholds)}).`,
            ...meta,
        };
    }

    const boundedScore = Math.max(0, Math.min(100, Math.round(score)));
    const band = classifyScoreBand(boundedScore, thresholds);

    if (band === "fail") {
        return {
            passed: false,
            reviewRequired: false,
            needsReview: false,
            score: boundedScore,
            thresholdBand: "fail",
            explanation: `${baseReason} (Score ${boundedScore}% was below Fail threshold ${thresholds.failThreshold}%).`,
            ...meta,
        };
    }

    if (band === "needs_review") {
        return {
            passed: false,
            reviewRequired: true,
            needsReview: true,
            score: boundedScore,
            thresholdBand: "needs_review",
            ...(matchedAnswer ? { matchedAnswer } : {}),
            explanation: `${baseReason} (Score ${boundedScore}% fell in the Needs Review band ${thresholds.failThreshold}%–${thresholds.passThreshold - 1}%; QA review required).`,
            ...meta,
        };
    }

    // band === "pass"
    if (modelDecision === "mismatch") {
        return {
            passed: false,
            reviewRequired: true,
            needsReview: true,
            score: boundedScore,
            thresholdBand: "needs_review",
            explanation: `${baseReason} (Score ${boundedScore}% met Pass threshold ≥ ${thresholds.passThreshold}%, but evaluator flagged a factual mismatch; routed to Needs Review).`,
            ...meta,
        };
    }

    return {
        passed: true,
        reviewRequired: false,
        needsReview: false,
        score: boundedScore,
        thresholdBand: "pass",
        ...(matchedAnswer ? { matchedAnswer } : {}),
        explanation: `${baseReason} (Score ${boundedScore}% met Pass threshold ≥ ${thresholds.passThreshold}%).`,
        ...meta,
    };
}
