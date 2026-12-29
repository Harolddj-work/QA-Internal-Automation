import type { ScreenshotEvidence } from "./screenshots.js";
import { MAX_ATTEMPTS, type AttemptNumber } from "./attempt-policy.ts";
import type { AssertionEvidence } from "../qa/matching.ts";
import type {
    ApiValidationResult,
    AutoFailureClassification,
    BehaviorCheckPolicy,
    BehaviorCheckStatus,
    BehaviorCheckType,
    BehaviorValidationMethod,
    ContextCheckStatus,
    ContextValidationPolicy,
    conversationTurnLabels,
    IntentAlignmentResult,
    MatchingMethod,
    NluValidationResult,
    QaThresholdBand,
    QaThresholdConfig,
    RepeatedRequestClassification,
} from "../qa/contracts.ts";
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
export interface ConversationBranchOutcome {
    matchedRuleId?: string | undefined;
    destinationTurnId: string | null;
    terminated: boolean;
    usedDefault: boolean;
    ambiguous: boolean;
    matchedRuleIds?: string[] | undefined;
    reason: string;
}
export interface ConversationContextSlotSnapshot {
    slot: string;
    suppliedAtTurn: number;
    suppliedAtTurnId?: string | undefined;
    updatedAtTurn?: number | undefined;
    sensitive: boolean;
    displayValue: string;
}
export interface RepeatedRequestFinding {
    slot: string;
    suppliedAtTurn: number;
    suppliedAtTurnId?: string | undefined;
    classification: RepeatedRequestClassification;
    matchedCue?: string | undefined;
    reason: string;
}
export interface RecallCheckOutcome {
    slot: string;
    sourceTurnIndex: number;
    status: "PASS" | "FAIL" | "REVIEW";
    policy: ContextValidationPolicy;
    sensitive: boolean;
    expectedDisplay: string;
    reason: string;
}
export interface ConversationContextValidationResult {
    status: Exclude<ContextCheckStatus, "NOT_CONFIGURED">;
    policy: ContextValidationPolicy;
    hardFailure: boolean;
    requiresReview: boolean;
    activeSlots: ConversationContextSlotSnapshot[];
    findings: RepeatedRequestFinding[];
    recallChecks?: RecallCheckOutcome[] | undefined;
    summary: string;
}
export interface BehaviorCheckOutcome {
    id?: string | undefined;
    type: BehaviorCheckType;
    policy: BehaviorCheckPolicy;
    method: BehaviorValidationMethod;
    expected: string;
    observed: string | null;
    evidenceAvailable: boolean;
    status: BehaviorCheckStatus;
    hardFailure: boolean;
    requiresReview: boolean;
    reason: string;
    detail?: Record<string, string | boolean> | undefined;
}
export interface BehaviorValidationResult {
    status: BehaviorCheckStatus;
    hardFailure: boolean;
    requiresReview: boolean;
    checks: BehaviorCheckOutcome[];
    summary: string;
}
export interface ConversationExecutionTrace {
    executedTurnIds: string[];
    executedTurnCount: number;
    maxExecutedTurns: number;
    terminatedReason: "completed" | "explicit_end" | "branch_error" | "loop_limit" | "turn_error";
    activeSlots: ConversationContextSlotSnapshot[];
    /** Optional AIV-05 initial greeting validation evaluated before Turn 1. */
    initialGreetingValidation?: BehaviorValidationResult | undefined;
}
export interface ConversationTurnResult {
    /** Optional AIV-04 stable turn ID when configured on the turn. */
    turnId?: string | undefined;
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
    /** AIV-06: true when semantic score landed in the Needs Review band. */
    needsReviewBand?: boolean | undefined;
    /** AIV-06: threshold band applied to this turn. */
    thresholdBand?: QaThresholdBand | undefined;
    /** AIV-06: audited threshold snapshot active when evaluating this turn. */
    appliedThresholds?: QaThresholdConfig | undefined;
    /** AIV-06: model identifier used for semantic evaluation. */
    modelVersion?: string | undefined;
    /** Optional AIV-03 deterministic NLU validation outcome for this turn. */
    nluValidation?: NluValidationResult | undefined;
    /** Optional AUTO-1E independent AI-assessed customer intent alignment result. */
    intentAlignment?: IntentAlignmentResult | undefined;
    /** Optional AIV-04 branch transition outcome for this turn. */
    branchDecision?: ConversationBranchOutcome | undefined;
    /** Optional AIV-04 repeated-data-request context validation outcome for this turn. */
    contextValidation?: ConversationContextValidationResult | undefined;
    /** Optional AIV-05 behavioral and policy validation outcome for this turn. */
    behaviorValidation?: BehaviorValidationResult | undefined;
}
export function scrubBehaviorValidationForPersistence(
    validation: BehaviorValidationResult,
    scrub: (text: string) => string,
): BehaviorValidationResult {
    return {
        ...validation,
        summary: scrub(validation.summary),
        checks: validation.checks.map((check) => ({
            ...check,
            ...(check.id !== undefined ? { id: scrub(check.id) } : {}),
            expected: scrub(check.expected),
            observed: check.observed === null ? null : scrub(check.observed),
            reason: scrub(check.reason),
            ...(check.detail
                ? {
                    detail: Object.fromEntries(
                        Object.entries(check.detail).map(([key, value]) => [
                            scrub(key),
                            typeof value === "string" ? scrub(value) : value,
                        ]),
                    ),
                }
                : {}),
        })),
    };
}
export function scrubContextSlotSnapshot(
    snapshot: ConversationContextSlotSnapshot,
    scrub: (text: string) => string,
): ConversationContextSlotSnapshot {
    return {
        ...snapshot,
        slot: scrub(snapshot.slot),
        ...(snapshot.suppliedAtTurnId !== undefined ? { suppliedAtTurnId: scrub(snapshot.suppliedAtTurnId) } : {}),
        displayValue: snapshot.sensitive ? "[redacted]" : scrub(snapshot.displayValue),
    };
}
export function scrubConversationTraceForPersistence(
    trace: ConversationExecutionTrace,
    scrub: (text: string) => string,
): ConversationExecutionTrace {
    return {
        ...trace,
        executedTurnIds: trace.executedTurnIds.map((id) => scrub(id)),
        activeSlots: trace.activeSlots.map((slot) => scrubContextSlotSnapshot(slot, scrub)),
        ...(trace.initialGreetingValidation
            ? { initialGreetingValidation: scrubBehaviorValidationForPersistence(trace.initialGreetingValidation, scrub) }
            : {}),
    };
}
export function scrubTurnForPersistence(
    turn: ConversationTurnResult,
    scrub: (text: string) => string,
): ConversationTurnResult {
    const nluValidation = turn.nluValidation
        ? {
            ...turn.nluValidation,
            ...(turn.nluValidation.source !== undefined ? { source: scrub(turn.nluValidation.source) } : {}),
            ...(turn.nluValidation.observedIntent !== undefined
                ? { observedIntent: turn.nluValidation.observedIntent === null ? null : scrub(turn.nluValidation.observedIntent) }
                : {}),
            summary: scrub(turn.nluValidation.summary),
            checks: turn.nluValidation.checks.map((check) => ({
                ...check,
                ...(check.entityName !== undefined ? { entityName: scrub(check.entityName) } : {}),
                expected: scrub(check.expected),
                observed: check.observed === null ? null : scrub(check.observed),
                reason: scrub(check.reason),
            })),
        }
        : undefined;
    const branchDecision = turn.branchDecision
        ? {
            ...turn.branchDecision,
            ...(turn.branchDecision.matchedRuleId !== undefined ? { matchedRuleId: scrub(turn.branchDecision.matchedRuleId) } : {}),
            ...(turn.branchDecision.destinationTurnId !== null ? { destinationTurnId: scrub(turn.branchDecision.destinationTurnId) } : {}),
            ...(turn.branchDecision.matchedRuleIds !== undefined
                ? { matchedRuleIds: turn.branchDecision.matchedRuleIds.map((id) => scrub(id)) }
                : {}),
            reason: scrub(turn.branchDecision.reason),
        }
        : undefined;
    const contextValidation = turn.contextValidation
        ? {
            ...turn.contextValidation,
            summary: scrub(turn.contextValidation.summary),
            activeSlots: turn.contextValidation.activeSlots.map((slot) => scrubContextSlotSnapshot(slot, scrub)),
            findings: turn.contextValidation.findings.map((finding) => ({
                ...finding,
                slot: scrub(finding.slot),
                ...(finding.suppliedAtTurnId !== undefined ? { suppliedAtTurnId: scrub(finding.suppliedAtTurnId) } : {}),
                ...(finding.matchedCue !== undefined ? { matchedCue: scrub(finding.matchedCue) } : {}),
                reason: scrub(finding.reason),
            })),
            ...(turn.contextValidation.recallChecks
                ? {
                    recallChecks: turn.contextValidation.recallChecks.map((check) => ({
                        ...check,
                        slot: scrub(check.slot),
                        expectedDisplay: check.sensitive ? "[redacted]" : scrub(check.expectedDisplay),
                        reason: scrub(check.reason),
                    })),
                }
                : {}),
        }
        : undefined;
    const behaviorValidation = turn.behaviorValidation
        ? scrubBehaviorValidationForPersistence(turn.behaviorValidation, scrub)
        : undefined;
    const intentAlignment = turn.intentAlignment
        ? {
            ...turn.intentAlignment,
            expectedIntent: turn.intentAlignment.expectedIntent === null
                ? null
                : scrub(turn.intentAlignment.expectedIntent),
            explanation: scrub(turn.intentAlignment.explanation),
        }
        : undefined;
    return {
        ...turn,
        ...(turn.turnId !== undefined ? { turnId: scrub(turn.turnId) } : {}),
        input: scrub(turn.input),
        expected: turn.expected.map((entry) => scrub(entry)),
        actual: turn.actual === null ? null : scrub(turn.actual),
        explanation: scrub(turn.explanation),
        ...(turn.matchedAnswer !== undefined ? { matchedAnswer: scrub(turn.matchedAnswer) } : {}),
        ...(nluValidation !== undefined ? { nluValidation } : {}),
        ...(intentAlignment !== undefined ? { intentAlignment } : {}),
        ...(branchDecision !== undefined ? { branchDecision } : {}),
        ...(contextValidation !== undefined ? { contextValidation } : {}),
        ...(behaviorValidation !== undefined ? { behaviorValidation } : {}),
    };
}
export interface AttemptResult extends SourceIdentity {
    attempt: AttemptNumber;
    startedAt: string;
    finishedAt: string;
    status: StepStatus;
    actions: StepResult[];
    assertions: StepResult[];
    turns?: ConversationTurnResult[];
    conversationTrace?: ConversationExecutionTrace | undefined;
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
    autoFailureClassification?: AutoFailureClassification | undefined;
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
    if (last.runtime.emailSendAttempted === true || last.runtime.instagramCommentAttempted === true
        || last.runtime.instagramFcrReplyAttempted === true || attempts.some(a => a.runtime.twoFactorFailed === true)) return "FAIL";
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
    const guidance = !passedAfterRetry && attempts.at(-1)?.runtime.instagramFcrReplyAttempted === true && status !== "PASS"
        ? "Automatic retry stopped after attempting the public reply. Check the same Zendesk ticket before rerunning."
        : !passedAfterRetry && attempts.at(-1)?.runtime.instagramCommentAttempted === true
        ? "Automatic retry stopped after an Instagram comment was attempted. Check the post before rerunning."
        : !passedAfterRetry && attempts.at(-1)?.runtime.emailSendAttempted === true
        ? "Automatic retry stopped after an email send was attempted. Check whether the message was delivered before rerunning."
        : status === "FAIL"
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
