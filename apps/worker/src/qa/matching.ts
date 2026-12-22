import { runInNewContext } from "node:vm";
import type { MatchingMethod, QaThresholdBand, QaThresholdConfig } from "./contracts.ts";

export interface AssertionEvidence {
    method: MatchingMethod;
    expected: string;
    observed: string;
    explanation: string;
    /** Match / semantic similarity score from 0 to 100 when available. */
    score?: number | undefined;
    /** Approved reference answer that matched when multiple references are evaluated. */
    matchedAnswer?: string | undefined;
    /** AIV-06: threshold band that produced this verdict when semantic thresholds were applied. */
    thresholdBand?: QaThresholdBand | undefined;
    /** AIV-06: audited threshold snapshot active during evaluation. */
    appliedThresholds?: QaThresholdConfig | undefined;
    /** AIV-06: model identifier used for semantic evaluation. */
    modelVersion?: string | undefined;
}

export interface SemanticEvaluationResult {
    passed: boolean;
    reviewRequired: boolean;
    /** AIV-06: true specifically when the numeric score landed in the Needs Review band. */
    needsReview?: boolean | undefined;
    explanation: string;
    /** Similarity score from 0 to 100 when reported by the semantic evaluator. */
    score?: number | undefined;
    /** Approved reference answer that best matched the observed reply. */
    matchedAnswer?: string | undefined;
    /** AIV-06: threshold band ("pass" | "needs_review" | "fail"). */
    thresholdBand?: QaThresholdBand | undefined;
    /** AIV-06: audited threshold snapshot active during evaluation. */
    appliedThresholds?: QaThresholdConfig | undefined;
    /** AIV-06: model identifier used for semantic evaluation. */
    modelVersion?: string | undefined;
}

export interface MatchEvaluation {
    passed: boolean;
    score: number;
    explanation: string;
}

export type SemanticEvaluator = (expected: string | readonly string[], observed: string) => Promise<SemanticEvaluationResult>;

function tokenizeKeywords(text: string): string[] {
    return text.toLowerCase().match(/[\p{L}\p{N}_]+/gu) ?? [];
}

export function evaluateMatchDetailed(
    actual: string,
    expected: string,
    method: Exclude<MatchingMethod, "semantic">,
): MatchEvaluation {
    switch (method) {
        case "exact": {
            const passed = actual === expected;
            if (passed) {
                return { passed: true, score: 100, explanation: "Exact match passed." };
            }
            if (!actual.trim()) {
                return { passed: false, score: 0, explanation: "Observed text was empty and did not match the expected answer." };
            }
            const normalizedSame = actual.replace(/\s+/g, " ").trim().toLowerCase() === expected.replace(/\s+/g, " ").trim().toLowerCase();
            return {
                passed: false,
                score: 0,
                explanation: normalizedSame
                    ? "Observed text did not match exactly (letter casing or spacing differed)."
                    : "Observed text did not match the expected answer using exact matching.",
            };
        }
        case "contains": {
            const passed = expected.length > 0 && actual.includes(expected);
            if (passed) {
                return { passed: true, score: 100, explanation: "Observed text contained the expected phrase." };
            }
            if (!expected.length) {
                return { passed: false, score: 0, explanation: "Expected phrase was empty, so contains matching did not pass." };
            }
            const caseInsensitiveMatch = actual.toLowerCase().includes(expected.toLowerCase());
            return {
                passed: false,
                score: 0,
                explanation: caseInsensitiveMatch
                    ? "Observed text did not match using contains (phrase appeared with different letter casing)."
                    : "Observed text did not match because it did not contain the expected phrase.",
            };
        }
        case "keyword": {
            const words = new Set(tokenizeKeywords(actual));
            const required = [...new Set(tokenizeKeywords(expected))];
            if (!required.length) {
                return { passed: false, score: 0, explanation: "No keywords were specified in the expected answer." };
            }
            const matched = required.filter(word => words.has(word));
            const missing = required.filter(word => !words.has(word));
            const score = Math.round((matched.length / required.length) * 100);
            if (missing.length === 0) {
                const summary = required.length <= 6 ? ` (${required.join(", ")})` : "";
                return { passed: true, score: 100, explanation: `All required keywords were found${summary}.` };
            }
            const preview = missing.slice(0, 6).join(", ");
            const more = missing.length > 6 ? ` (+${missing.length - 6} more)` : "";
            return {
                passed: false,
                score,
                explanation: `Observed text did not match using keyword: missing required keyword(s): ${preview}${more}.`,
            };
        }
        case "regex": {
            if (!expected || expected.length > 300 || actual.length > 8000) {
                throw new Error("Regex inputs exceed the validation limit.");
            }
            const passed = runInNewContext("new RegExp(pattern, 'u').test(text)", { pattern: expected, text: actual }, { timeout: 40 }) === true;
            return {
                passed,
                score: passed ? 100 : 0,
                explanation: passed
                    ? "Observed text matched the expected regular expression pattern."
                    : "Observed text did not match the expected regular expression pattern.",
            };
        }
    }
}

export function evaluateMatch(actual: string, expected: string, method: Exclude<MatchingMethod, "semantic">): boolean {
    return evaluateMatchDetailed(actual, expected, method).passed;
}

export function safeObservation(value: string, sensitiveValues: readonly string[] = []): string {
    let text = value;
    for (const secret of sensitiveValues) if (secret) text = text.split(secret).join("[redacted]");
    return text.replace(/\bBearer\s+[\w.+/-]+/gi, "Bearer [redacted]")
        .replace(/([?&](?:token|access_token|code|password|client_secret)=)[^&#\s]*/gi, "$1[redacted]")
        .slice(0, 500);
}
