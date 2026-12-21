import type { ScreenshotEvidence } from "./screenshots.js";
import { MAX_ATTEMPTS, type AttemptNumber } from "./attempt-policy.ts";
import type { AssertionEvidence } from "../qa/matching.ts";
import type { ApiValidationResult } from "../qa/contracts.ts";
import type { conversationTurnLabels, MatchingMethod } from "../qa/contracts.ts";
import {
    buildFailureEvidence,
    type AttemptLogEntry,
    type FailureEvidence,
    type TargetEnvironmentMetadata,
} from "./evidence.ts";
export interface SourceIdentity {
    testCaseId: string;
    sourceSheet: string;
    sourceRow: number;
}
export type StepStatus = "PASS" | "FAIL" | "ERROR";
export type CaseStatus = "PASS" | "FAIL" | "FLAKY" | "CANNOT RUN";
export interface StepResult {
    index: number;
    status: StepStatus;
    detail: string;
    evidence?: string;
    validation?: AssertionEvidence;
}
export interface AttemptFailureLog {
    attempt: AttemptNumber;
    status: Exclude<StepStatus, "PASS">;
    reason: string;
    transient: boolean;
}
export interface ConversationTurnResult {
    number: number;
    input: string;
    expected: string[];
    actual: string | null;
    method: MatchingMethod;
    status: keyof typeof conversationTurnLabels;
    explanation: string;
    /** Match / semantic similarity score from 0 to 100 when available. */
    score?: number | undefined;
    /** Approved reference answer that matched when multiple references were provided. */
    matchedAnswer?: string | undefined;
}
export interface AttemptResult extends SourceIdentity {
    attempt: AttemptNumber;
    startedAt: string;
    finishedAt: string;
    status: StepStatus;
    actions: StepResult[];
    assertions: StepResult[];
    turns?: ConversationTurnResult[];
    runtime: Record<string, unknown>;
    errors: string[];
    logs?: AttemptLogEntry[];
    logsTruncated?: number;
    pageOrigin?: string;
    failureReason?: string | undefined;
    transientError?: boolean | undefined;
    screenshot?: ScreenshotEvidence;
    screenshotIssue?: string;
}
export interface CaseResult extends SourceIdentity {
    status: CaseStatus;
    attempts: AttemptResult[];
    passedAfterRetry?: boolean | undefined;
    retryCount?: number | undefined;
    attemptFailureReasons?: AttemptFailureLog[] | undefined;
    screenshots?: ScreenshotEvidence[] | undefined;
    screenshotWarnings?: string[] | undefined;
    failureEvidence?: FailureEvidence | undefined;
    apiValidation?: ApiValidationResult | undefined;
    actualResult: string;
    remarks: string;
    disposition: "EXECUTED" | "PREFLIGHT_BLOCKED" | "CONVERSION_BLOCKED" | "PIPELINE_BLOCKED" | "NOT_SELECTED" | "ALREADY_PASSED";
}
export interface EvidenceContext {
    expectedOutput?: string | null;
    metadata?: TargetEnvironmentMetadata;
    sensitiveValues?: readonly string[];
    runId?: string;
}
export function sourceKey(item: SourceIdentity): string {
    return JSON.stringify([item.sourceSheet, item.sourceRow, item.testCaseId]);
}
export function rowKey(item: SourceIdentity): string { return JSON.stringify([item.sourceSheet, item.sourceRow]); }
export function indexBySource<T extends SourceIdentity>(items: readonly T[]): Map<string, T> {
    const result = new Map<string, T>();
    const rows = new Set<string>();
    for (const item of items) {
        const key = sourceKey(item), row = rowKey(item);
        if (result.has(key) || rows.has(row))
            throw new Error(`Duplicate source row: ${item.sourceSheet}:${item.sourceRow}`);
        result.set(key, item);
        rows.add(row);
    }
    return result;
}
export function identity(item: SourceIdentity): SourceIdentity {
    return { testCaseId: item.testCaseId, sourceSheet: item.sourceSheet, sourceRow: item.sourceRow };
}
export function isPassedAfterRetry(attempts: readonly Pick<AttemptResult, "status">[]): boolean {
    if (attempts.length < 2) return false;
    const last = attempts.at(-1);
    return last?.status === "PASS" && attempts.some(a => a.status !== "PASS");
}
export function extractAttemptFailureReason(
    attempt: Pick<AttemptResult, "status" | "actions" | "assertions" | "errors" | "failureReason">,
): string {
    if (attempt.status === "PASS") return "";
    const explicit = attempt.failureReason?.trim();
    if (explicit) return explicit;
    const parts = [
        ...attempt.errors.map(e => e.trim()).filter(Boolean),
        ...attempt.actions.filter(s => s.status !== "PASS").map(s => s.detail.trim()).filter(Boolean),
        ...attempt.assertions.filter(s => s.status !== "PASS").map(s => s.detail.trim()).filter(Boolean),
    ];
    const unique = [...new Set(parts)];
    if (unique.length > 0) return unique.join(" | ");
    return attempt.status === "ERROR"
        ? "Execution error occurred without additional details."
        : "Assertion check failed without additional details.";
}
export function collectAttemptFailureReasons(attempts: readonly AttemptResult[]): AttemptFailureLog[] {
    const logs: AttemptFailureLog[] = [];
    for (const attempt of attempts) {
        if (attempt.status === "PASS") continue;
        logs.push({
            attempt: attempt.attempt,
            status: attempt.status,
            reason: extractAttemptFailureReason(attempt),
            transient: attempt.transientError === true || attempt.runtime?.transientError === true,
        });
    }
    return logs;
}
export function classify(attempts: readonly AttemptResult[]): CaseStatus {
    if (!attempts.length) return "CANNOT RUN";
    const last = attempts.at(-1)!;
    const passes = attempts.filter(a => a.status === "PASS").length;
    if (passes === attempts.length) return "PASS";
    // EXE-03: Recovered on a retry attempt (after FAIL or transient ERROR) -> flagged as FLAKY / Passed after retry.
    if (last.status === "PASS" && passes > 0) return "FLAKY";
    if (attempts.some(a => a.status === "ERROR")) return "CANNOT RUN";
    if (passes > 0) return "FLAKY";
    if (attempts.some(a => a.runtime.twoFactorFailed === true)) return "FAIL";
    return attempts.length >= MAX_ATTEMPTS ? "FAIL" : "CANNOT RUN";
}
export function blocked(
    item: SourceIdentity,
    disposition: Exclude<CaseResult["disposition"], "EXECUTED" | "ALREADY_PASSED">,
    reason: string,
    evidenceContext?: EvidenceContext,
): CaseResult {
    const base: CaseResult = { ...identity(item), status: "CANNOT RUN", attempts: [], disposition, actualResult: "Not executed.", remarks: reason };
    const failureEvidence = buildFailureEvidence({
        item,
        result: base,
        expectedOutput: evidenceContext?.expectedOutput,
        metadata: evidenceContext?.metadata,
        sensitiveValues: evidenceContext?.sensitiveValues,
        runId: evidenceContext?.runId,
    });
    return failureEvidence ? { ...base, failureEvidence } : base;
}
export function alreadyPassed(item: SourceIdentity): CaseResult {
    return { ...identity(item), status: "PASS", attempts: [], disposition: "ALREADY_PASSED", actualResult: "Previously passed; not re-executed.", remarks: "" };
}
export function summarize(item: SourceIdentity, attempts: AttemptResult[], evidenceContext?: EvidenceContext): CaseResult {
    for (const attempt of attempts) {
        if (attempt.status !== "PASS" && !attempt.failureReason) {
            attempt.failureReason = extractAttemptFailureReason(attempt);
        }
    }
    const status = classify(attempts);
    const passedAfterRetry = isPassedAfterRetry(attempts);
    const retryCount = Math.max(0, attempts.length - 1);
    const attemptFailureReasons = collectAttemptFailureReasons(attempts);
    const sequence = attempts.map(a => `${a.attempt}: ${a.status}`).join("; ");
    const failureDetails = attemptFailureReasons.map(entry =>
        `Attempt ${entry.attempt} (${entry.status}${entry.transient ? " - transient" : ""}): ${entry.reason}`,
    );
    const observed = [...new Set(attempts.flatMap(a => a.assertions.map(s => s.detail)))];
    const checks = attempts.reduce((n, a) => n + a.assertions.filter(s => s.status === "PASS").length, 0);
    const submittedTicketId = attempts.at(-1)?.runtime.submittedTicketId;
    const submittedTicket = typeof submittedTicketId === "number" && Number.isSafeInteger(submittedTicketId)
        ? ` Zendesk ticket #${submittedTicketId}.`
        : "";
    const retryPrefix = passedAfterRetry
        ? `Passed after retry (Attempt ${attempts.at(-1)?.attempt ?? attempts.length}/${attempts.length}). `
        : "";
    const guidance = status === "FAIL"
        ? "Review expected and observed UI state."
        : passedAfterRetry
            ? "Passed after retry. Investigate timing, transient errors, test data and environment stability."
            : status === "FLAKY"
                ? "Investigate timing, test data and environment stability."
                : "Resolve execution/preflight error before rerunning.";
    const base: CaseResult = {
        ...identity(item),
        status,
        attempts,
        passedAfterRetry,
        retryCount,
        ...(attemptFailureReasons.length > 0 ? { attemptFailureReasons } : {}),
        disposition: "EXECUTED",
        actualResult: `${retryPrefix}${sequence || "No completed attempts"}. ${checks} assertion checks passed across ${attempts.length} attempt(s).${submittedTicket}${observed.length ? " Observations: " + observed.join(" | ") : ""}`,
        remarks: status === "PASS"
            ? ""
            : `${[...new Set(failureDetails)].join(" | ") || "Execution ended without a successful attempt."} | ${guidance}`,
    };
    const failureEvidence = buildFailureEvidence({
        item,
        result: base,
        expectedOutput: evidenceContext?.expectedOutput,
        metadata: evidenceContext?.metadata,
        sensitiveValues: evidenceContext?.sensitiveValues,
        runId: evidenceContext?.runId,
    });
    return failureEvidence ? { ...base, failureEvidence } : base;
}
