import { runInNewContext } from "node:vm";
import type { MatchingMethod } from "./contracts.ts";

export interface AssertionEvidence {
    method: MatchingMethod;
    expected: string;
    observed: string;
    explanation: string;
}

export type SemanticEvaluator = (expected: string, observed: string) => Promise<{ passed: boolean; reviewRequired: boolean; explanation: string }>;

export function evaluateMatch(actual: string, expected: string, method: Exclude<MatchingMethod, "semantic">): boolean {
    switch (method) {
        case "exact": return actual === expected;
        case "contains": return expected.length > 0 && actual.includes(expected);
        case "keyword": {
            const tokenize = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}_]+/gu) ?? [];
            const words = new Set(tokenize(actual));
            const required = tokenize(expected);
            return required.length > 0 && required.every(word => words.has(word));
        }
        case "regex":
            if (!expected || expected.length > 300 || actual.length > 8000) throw new Error("Regex inputs exceed the validation limit.");
            return runInNewContext("new RegExp(pattern, 'u').test(text)", { pattern: expected, text: actual }, { timeout: 40 }) === true;
    }
}

export function safeObservation(value: string, sensitiveValues: readonly string[] = []): string {
    let text = value;
    for (const secret of sensitiveValues) if (secret) text = text.split(secret).join("[redacted]");
    return text.replace(/\bBearer\s+[\w.+/-]+/gi, "Bearer [redacted]")
        .replace(/([?&](?:token|access_token|code|password|client_secret)=)[^&#\s]*/gi, "$1[redacted]")
        .slice(0, 500);
}
