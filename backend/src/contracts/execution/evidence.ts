import type { AttemptNumber } from "./attempt-policy.ts";
import type { AttemptResult, CaseResult, SourceIdentity } from "./results.ts";

export type LogLevel = "info" | "warn" | "error";
export type LogSource = "runner" | "console" | "pageerror" | "network";

export interface AttemptLogEntry {
    timestamp: string;
    level: LogLevel;
    source: LogSource;
    message: string;
    stepIndex?: number;
}

export interface TargetEnvironmentMetadata {
    environment: string | null;
    applicationBuild: string | null;
    targetOrigin: string | null;
}

export interface FailedStepEvidence {
    phase: "preflight" | "action" | "assertion" | "runtime";
    index: number | null;
    description: string;
}

export interface VisualOrTranscriptEvidence {
    kind: "screenshot" | "transcript" | "fallback" | "unavailable";
    screenshotFilenames: string[];
    transcript?: string;
    fallbackSummary?: string;
    captureError?: string;
}

export interface EvidenceAvailability {
    failedStep: boolean;
    expectedVsActual: boolean;
    visualOrTranscript: boolean;
    logs: boolean;
    environment: boolean;
    build: boolean;
    complete: boolean;
    missingFields: string[];
    captureErrors: string[];
}

export interface FailureEvidence {
    runId?: string;
    testCaseId: string;
    attempt: AttemptNumber | null;
    failedStep: FailedStepEvidence;
    expectedResult: string | null;
    actualResult: string | null;
    visualOrTranscript: VisualOrTranscriptEvidence;
    logs: AttemptLogEntry[];
    logsTruncated: number;
    environment: string | null;
    targetOrigin: string | null;
    applicationBuild: string | null;
    availability: EvidenceAvailability;
}

export interface EvidenceCoverageSummary {
    totalFailures: number;
    withEvidenceCount: number;
    completeEvidenceCount: number;
    incompleteEvidenceCount: number;
    coveragePercent: number;
    missingByField: Record<string, number>;
}

export const MAX_ATTEMPT_LOG_ENTRIES = 50;
export const MAX_LOG_MESSAGE_LENGTH = 400;
export const MAX_EXCERPT_LENGTH = 800;

const SENSITIVE_KEY_VALUE_REGEX =
    /(?<![A-Za-z0-9_])((["']?)(password|passwd|pwd|secret|client_secret|access_token|refresh_token|id_token|api_key|apikey|token|otp|passcode|pin|authorization)\2\s*([:=])\s*)(\[redacted\]|"[^"]*"|'[^']*'|[^\s,;}\]]+)/gi;

const PROSE_EXEMPT_KEYS = new Set(["pin", "otp", "passcode", "password", "authorization", "token"]);
const PROSE_STARTER_WORDS = new Set([
    "a", "an", "and", "avoid", "call", "change", "check", "click", "compare", "complete", "confirm",
    "contact", "delayed", "disable", "do", "enable", "ensure", "expired", "failed", "follow", "for",
    "go", "if", "install", "invalid", "keep", "locked", "log", "make", "missing", "never", "no",
    "not", "official", "one", "open", "or", "our", "pending", "please", "report", "request", "reset",
    "review", "select", "share", "sign", "start", "temporary", "that", "the", "this", "to", "try",
    "update", "use", "verify", "visit", "wait", "yes", "you", "your",
]);

function redactSensitiveKeyValues(text: string): string {
    return text.replace(
        SENSITIVE_KEY_VALUE_REGEX,
        (
            fullMatch: string,
            prefix: string,
            quote: string,
            rawKey: string,
            separator: string,
            rawValue: string,
            offset: number,
            source: string,
        ) => {
            if (rawValue.toLowerCase() === "[redacted]") return `${prefix}[redacted]`;
            if (separator === "=" || quote || rawValue.startsWith('"') || rawValue.startsWith("'")) {
                return `${prefix}[redacted]`;
            }
            const key = rawKey.toLowerCase();
            // Pure alphabetic unquoted prose following a colon inside natural banking FAQ text
            // (e.g., "Reset your ATM PIN: Use an official option", "Pending authorization: One entry may...")
            // must not be falsely redacted as a leaked credential.
            if (PROSE_EXEMPT_KEYS.has(key) && /^[A-Za-z]+$/.test(rawValue)) {
                const lineStart = source.lastIndexOf("\n", offset - 1) + 1;
                const linePrefix = source.slice(lineStart, offset);
                const afterMatch = source.slice(offset + fullMatch.length);
                const followedByProse = /^\s+[a-z]{2,}\b/.test(afterMatch);
                const precededByProse = /[A-Za-z]{2,}\s+$/.test(linePrefix);
                if (
                    followedByProse
                    && (precededByProse || PROSE_STARTER_WORDS.has(rawValue.toLowerCase()))
                ) {
                    return fullMatch;
                }
            }
            return `${prefix}[redacted]`;
        },
    );
}

const BASIC_AUTH_REGEX = /\bBasic\s+[A-Za-z0-9+/=]{6,}/gi;
const URL_CREDENTIALS_REGEX = /(https?:\/\/)([^:@\s/]+:[^@\s/]+)@/gi;
const QUERY_SECRET_REGEX =
    /([?&](?:token|access_token|id_token|refresh_token|code|otp|password|passwd|secret|client_secret|api_key|apikey|auth|session)=)[^&#\s]*/gi;
const VAULT_TOKEN_REGEX = /\bVAULT_CRED_[A-Za-z0-9_-]+\b/g;

export function collectEvidenceSecrets(value: string): string[] {
    const matches = [
        ...value.matchAll(/\b(?:password|passcode|secret|(?:api|access|refresh|auth)[ _-]?(?:key|token)|otp|pin)\s*[:=]\s*(?:"([^"]+)"|'([^']+)'|([^\r\n,;}]+))/gi),
        ...value.matchAll(/\bfill\s+[^:\r\n]*?(?:password|passcode|secret|token|otp|pin)[^\r\n]*?\s+with\s+(?:"([^"]+)"|'([^']+)'|([^\r\n]+))/gi),
        ...value.matchAll(/\b(?:Bearer|Basic)\s+([\w.+/~=-]{6,})/gi),
        ...value.matchAll(/https?:\/\/[^:@\s/]+:([^@\s/]+)@/gi),
        ...value.matchAll(/[?&](?:token|access_token|id_token|refresh_token|otp|password|secret|client_secret|api_key|session)=([^&#\s]+)/gi),
    ];
    return matches.flatMap(match => {
        const candidate = match.slice(1).find(part => part !== undefined)?.trim();
        return candidate && !candidate.startsWith("{{") && candidate !== "[redacted]"
            && !/from Test Data[.]?$/i.test(candidate) ? [candidate] : [];
    });
}

export function redactEvidenceValue(value: string, sensitiveValues: readonly string[] = []): string {
    let text = value;
    for (const secret of [...sensitiveValues].sort((a, b) => b.length - a.length)) {
        if (secret) text = text.split(secret).join("[redacted]");
    }
    return redactSensitiveKeyValues(
        text
            .replace(URL_CREDENTIALS_REGEX, "$1[redacted]@")
            .replace(/\bBearer\s+[\w.+/~=-]{6,}/gi, "Bearer [redacted]")
            .replace(BASIC_AUTH_REGEX, "Basic [redacted]")
            .replace(QUERY_SECRET_REGEX, "$1[redacted]"),
    ).replace(VAULT_TOKEN_REGEX, "[redacted]");
}

export function redactEvidenceText(
    value: string,
    sensitiveValues: readonly string[] = [],
    maxLength: number = MAX_LOG_MESSAGE_LENGTH,
): string {
    if (!value) return "";
    const text = redactEvidenceValue(value, sensitiveValues);
    if (text.length > maxLength) {
        return `${text.slice(0, Math.max(0, maxLength - 3))}...`;
    }
    return text;
}

export function sanitizeOrigin(rawUrl: string | null | undefined): string | null {
    if (!rawUrl) return null;
    try {
        const parsed = new URL(rawUrl);
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
        return parsed.origin;
    } catch {
        return null;
    }
}

export function resolveTargetMetadata(
    env: Record<string, string | undefined> = process.env,
    fallbackOrigin?: string | null,
): TargetEnvironmentMetadata {
    const rawEnv = (env.QA_TARGET_ENVIRONMENT ?? env.QA_TARGET_ENV ?? "").trim();
    const rawBuild = (env.QA_TARGET_BUILD ?? env.QA_TARGET_APP_BUILD ?? "").trim();
    const origin = sanitizeOrigin(fallbackOrigin);
    return {
        environment: rawEnv || null,
        applicationBuild: rawBuild || null,
        targetOrigin: origin,
    };
}

export class AttemptLogCollector {
    private readonly entries: AttemptLogEntry[] = [];
    private truncated = 0;
    private readonly sensitiveValues: readonly string[];
    private readonly maxEntries: number;

    constructor(
        sensitiveValues: readonly string[] = [],
        maxEntries: number = MAX_ATTEMPT_LOG_ENTRIES,
    ) {
        this.sensitiveValues = sensitiveValues;
        this.maxEntries = maxEntries;
    }

    push(level: LogLevel, source: LogSource, message: string, stepIndex?: number): void {
        const cleaned = redactEvidenceText(message, this.sensitiveValues, MAX_LOG_MESSAGE_LENGTH).trim();
        if (!cleaned) return;
        if (this.entries.length >= this.maxEntries) {
            this.truncated += 1;
            return;
        }
        this.entries.push({
            timestamp: new Date().toISOString(),
            level,
            source,
            message: cleaned,
            ...(stepIndex !== undefined ? { stepIndex } : {}),
        });
    }

    snapshot(): { logs: AttemptLogEntry[]; logsTruncated: number } {
        return {
            logs: this.entries.map((entry) => ({ ...entry })),
            logsTruncated: this.truncated,
        };
    }
}

export interface BuildFailureEvidenceInput {
    item: SourceIdentity;
    result: Pick<
        CaseResult,
        "status" | "disposition" | "attempts" | "screenshots" | "screenshotWarnings" | "actualResult" | "remarks"
    >;
    expectedOutput?: string | null | undefined;
    metadata?: TargetEnvironmentMetadata | undefined;
    sensitiveValues?: readonly string[] | undefined;
    runId?: string | undefined;
}

export function isFailureCaseResult(
    result: Pick<CaseResult, "status" | "disposition">,
): boolean {
    if (result.disposition === "ALREADY_PASSED" || result.disposition === "NOT_SELECTED") {
        return false;
    }
    return result.status !== "PASS";
}

function selectPrimaryFailingAttempt(attempts: readonly AttemptResult[]): AttemptResult | null {
    if (!attempts.length) return null;
    // Prefer the latest non-passing attempt so retry evidence reflects the decisive failure.
    for (let i = attempts.length - 1; i >= 0; i -= 1) {
        if (attempts[i]!.status !== "PASS") return attempts[i]!;
    }
    return attempts[attempts.length - 1] ?? null;
}

function deriveFailedStep(
    result: BuildFailureEvidenceInput["result"],
    attempt: AttemptResult | null,
    sensitiveValues: readonly string[],
): FailedStepEvidence {
    if (!attempt) {
        const phase = result.disposition === "EXECUTED" ? "runtime" : "preflight";
        const desc = redactEvidenceText(
            result.remarks || `Execution blocked (${result.disposition}).`,
            sensitiveValues,
            MAX_LOG_MESSAGE_LENGTH,
        );
        return { phase, index: null, description: desc || `Blocked (${result.disposition})` };
    }
    const failedAction = attempt.actions.find((s) => s.status !== "PASS");
    if (failedAction) {
        return {
            phase: "action",
            index: failedAction.index,
            description: redactEvidenceText(failedAction.detail, sensitiveValues, MAX_LOG_MESSAGE_LENGTH),
        };
    }
    const failedAssertion = attempt.assertions.find((s) => s.status !== "PASS");
    if (failedAssertion) {
        return {
            phase: "assertion",
            index: failedAssertion.index,
            description: redactEvidenceText(failedAssertion.detail, sensitiveValues, MAX_LOG_MESSAGE_LENGTH),
        };
    }
    const errDesc = attempt.errors[0] || result.remarks || "Execution failed without a step detail.";
    return {
        phase: "runtime",
        index: null,
        description: redactEvidenceText(errDesc, sensitiveValues, MAX_LOG_MESSAGE_LENGTH),
    };
}

export function buildFailureEvidence(input: BuildFailureEvidenceInput): FailureEvidence | undefined {
    const { item, result, expectedOutput, metadata, sensitiveValues = [], runId } = input;
    if (!isFailureCaseResult(result)) return undefined;

    const primaryAttempt = selectPrimaryFailingAttempt(result.attempts);
    const failedStep = deriveFailedStep(result, primaryAttempt, sensitiveValues);

    const failedAssertion = primaryAttempt?.assertions.find((s) => s.status !== "PASS");
    const rawExpected = failedAssertion?.validation?.expected || expectedOutput || null;
    const expectedResult = rawExpected
        ? redactEvidenceText(rawExpected, sensitiveValues, MAX_EXCERPT_LENGTH)
        : null;

    const rawActual =
        failedAssertion?.validation?.observed ||
        failedAssertion?.evidence ||
        result.actualResult ||
        result.remarks ||
        null;
    const actualResult = rawActual
        ? redactEvidenceText(rawActual, sensitiveValues, MAX_EXCERPT_LENGTH)
        : null;

    const screenshotFilenames = (result.screenshots ?? []).map((s) => s.filename);
    const captureErrors: string[] = [];
    if (!result.screenshotWarnings?.length && primaryAttempt?.screenshotIssue) {
        captureErrors.push(redactEvidenceText(primaryAttempt.screenshotIssue, sensitiveValues));
    }
    for (const warning of result.screenshotWarnings ?? []) {
        const redacted = redactEvidenceText(warning, sensitiveValues);
        if (redacted && !captureErrors.includes(redacted)) {
            captureErrors.push(redacted);
        }
    }

    const transcriptParts: string[] = [];
    if (failedAssertion?.validation?.explanation) {
        transcriptParts.push(failedAssertion.validation.explanation);
    } else if (failedAssertion?.evidence) {
        transcriptParts.push(failedAssertion.evidence);
    }
    const transcript = transcriptParts.length
        ? redactEvidenceText(transcriptParts.join(" | "), sensitiveValues, MAX_EXCERPT_LENGTH)
        : undefined;

    let visualOrTranscript: VisualOrTranscriptEvidence;
    if (screenshotFilenames.length > 0) {
        visualOrTranscript = {
            kind: "screenshot",
            screenshotFilenames,
            ...(transcript ? { transcript } : {}),
            ...(captureErrors.length ? { captureError: captureErrors.join(" | ") } : {}),
        };
    } else if (transcript) {
        visualOrTranscript = {
            kind: "transcript",
            screenshotFilenames: [],
            transcript,
            ...(captureErrors.length ? { captureError: captureErrors.join(" | ") } : {}),
        };
    } else {
        const fallbackParts = [
            `Disposition: ${result.disposition}`,
            `Status: ${result.status}`,
            failedStep.description ? `Failure: ${failedStep.description}` : "",
            captureErrors.length ? `Capture issue: ${captureErrors.join(" | ")}` : "",
        ].filter(Boolean);
        const fallbackSummary = redactEvidenceText(
            fallbackParts.join(" | "),
            sensitiveValues,
            MAX_EXCERPT_LENGTH,
        );
        visualOrTranscript = {
            kind: fallbackSummary ? "fallback" : "unavailable",
            screenshotFilenames: [],
            ...(fallbackSummary ? { fallbackSummary } : {}),
            ...(captureErrors.length ? { captureError: captureErrors.join(" | ") } : {}),
        };
    }

    // Collect bounded logs from the primary failing attempt (or synthesize a preflight/runner log entry).
    const attemptLogs: AttemptLogEntry[] = primaryAttempt?.logs ? [...primaryAttempt.logs] : [];
    const logsTruncated = primaryAttempt?.logsTruncated ?? 0;
    if (attemptLogs.length === 0) {
        const fallbackLogMsg = redactEvidenceText(
            result.remarks || failedStep.description,
            sensitiveValues,
            MAX_LOG_MESSAGE_LENGTH,
        );
        if (fallbackLogMsg) {
            attemptLogs.push({
                timestamp: primaryAttempt?.finishedAt || new Date().toISOString(),
                level: "error",
                source: "runner",
                message: fallbackLogMsg,
                ...(failedStep.index !== null ? { stepIndex: failedStep.index } : {}),
            });
        }
    }

    const environment = metadata?.environment ?? null;
    const applicationBuild = metadata?.applicationBuild ?? null;
    const targetOrigin = primaryAttempt?.pageOrigin ?? metadata?.targetOrigin ?? null;

    const hasFailedStep = Boolean(failedStep.description);
    const hasExpectedVsActual = Boolean(expectedResult && actualResult);
    // Strict availability: fallback/unavailable does NOT count as a real screenshot or transcript.
    const hasVisualOrTranscript =
        visualOrTranscript.kind === "screenshot" || visualOrTranscript.kind === "transcript";
    const hasLogs = attemptLogs.length > 0;
    const hasEnvironment = Boolean(environment);
    const hasBuild = Boolean(applicationBuild);

    const missingFields: string[] = [];
    if (!hasFailedStep) missingFields.push("failedStep");
    if (!hasExpectedVsActual) missingFields.push("expectedVsActual");
    if (!hasVisualOrTranscript) missingFields.push("visualOrTranscript");
    if (!hasLogs) missingFields.push("logs");
    if (!hasEnvironment) missingFields.push("environment");
    if (!hasBuild) missingFields.push("build");

    const availability: EvidenceAvailability = {
        failedStep: hasFailedStep,
        expectedVsActual: hasExpectedVsActual,
        visualOrTranscript: hasVisualOrTranscript,
        logs: hasLogs,
        environment: hasEnvironment,
        build: hasBuild,
        complete: missingFields.length === 0 && captureErrors.length === 0,
        missingFields,
        captureErrors,
    };

    return {
        ...(runId ? { runId } : {}),
        testCaseId: item.testCaseId,
        attempt: primaryAttempt?.attempt ?? null,
        failedStep,
        expectedResult,
        actualResult,
        visualOrTranscript,
        logs: attemptLogs,
        logsTruncated,
        environment,
        targetOrigin,
        applicationBuild,
        availability,
    };
}

export function evaluateEvidenceCoverage(
    cases: readonly Pick<CaseResult, "status" | "disposition" | "failureEvidence">[],
): EvidenceCoverageSummary {
    const failures = cases.filter((c) => isFailureCaseResult(c));
    const missingByField: Record<string, number> = {};
    let withEvidenceCount = 0;
    let completeEvidenceCount = 0;

    for (const failure of failures) {
        if (!failure.failureEvidence) {
            missingByField.failureEvidence = (missingByField.failureEvidence ?? 0) + 1;
            continue;
        }
        withEvidenceCount += 1;
        if (failure.failureEvidence.availability.complete) {
            completeEvidenceCount += 1;
        }
        for (const field of failure.failureEvidence.availability.missingFields) {
            missingByField[field] = (missingByField[field] ?? 0) + 1;
        }
    }

    const totalFailures = failures.length;
    return {
        totalFailures,
        withEvidenceCount,
        completeEvidenceCount,
        incompleteEvidenceCount: totalFailures - completeEvidenceCount,
        coveragePercent: totalFailures > 0 ? Math.round((withEvidenceCount / totalFailures) * 100) : 100,
        missingByField,
    };
}
