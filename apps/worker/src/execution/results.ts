import type { ScreenshotEvidence } from "./screenshots.js";
import { MAX_ATTEMPTS, type AttemptNumber } from "./attempt-policy.ts";
import type { AssertionEvidence } from "../qa/matching.ts";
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
export interface AttemptResult extends SourceIdentity {
    attempt: AttemptNumber;
    startedAt: string;
    finishedAt: string;
    status: StepStatus;
    actions: StepResult[];
    assertions: StepResult[];
    runtime: Record<string, unknown>;
    errors: string[];
    logs?: AttemptLogEntry[];
    logsTruncated?: number;
    pageOrigin?: string;
    screenshot?: ScreenshotEvidence;
    screenshotIssue?: string;
}
export interface CaseResult extends SourceIdentity {
    status: CaseStatus;
    attempts: AttemptResult[];
    screenshots?: ScreenshotEvidence[] | undefined;
    screenshotWarnings?: string[] | undefined;
    failureEvidence?: FailureEvidence | undefined;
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
export function classify(attempts: readonly AttemptResult[]): CaseStatus {
    if (!attempts.length || attempts.some(a => a.status === "ERROR"))
        return "CANNOT RUN";
    const passes = attempts.filter(a => a.status === "PASS").length;
    if (passes === attempts.length) return "PASS";
    if (passes > 0) return "FLAKY";
    if (attempts.some(a => a.runtime.twoFactorFailed === true)) return "FAIL";
    return attempts.length === MAX_ATTEMPTS ? "FAIL" : "CANNOT RUN";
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
    const status = classify(attempts);
    const sequence = attempts.map(a => `${a.attempt}: ${a.status}`).join("; ");
    const details = attempts.flatMap(a => [...a.actions, ...a.assertions].filter(s => s.status !== "PASS").map(s => `Attempt ${a.attempt}: ${s.detail}`).concat(a.errors.map(e => `Attempt ${a.attempt}: ${e}`)));
    const observed = [...new Set(attempts.flatMap(a => a.assertions.map(s => s.detail)))];
    const checks = attempts.reduce((n, a) => n + a.assertions.filter(s => s.status === "PASS").length, 0);
    const base: CaseResult = { ...identity(item), status, attempts, disposition: "EXECUTED",
        actualResult: `${sequence || "No completed attempts"}. ${checks} assertion checks passed across ${attempts.length} attempt(s).${observed.length ? " Observations: " + observed.join(" | ") : ""}`,
        remarks: status === "PASS" ? "" : `${[...new Set(details)].join(" | ") || "Execution ended without a successful attempt."} | ${status === "FAIL" ? "Review expected and observed UI state." : status === "FLAKY" ? "Investigate timing, test data and environment stability." : "Resolve execution/preflight error before rerunning."}` };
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
