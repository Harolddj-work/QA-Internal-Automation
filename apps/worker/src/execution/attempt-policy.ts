export const ATTEMPT_NUMBERS = [1, 2, 3] as const;
export const MAX_ATTEMPTS = ATTEMPT_NUMBERS.length;

// Existing run evidence can contain a fourth attempt.
export const RECORDED_ATTEMPT_NUMBERS = [...ATTEMPT_NUMBERS, 4] as const;
export const MAX_RECORDED_ATTEMPTS = RECORDED_ATTEMPT_NUMBERS.length;
export type AttemptNumber = (typeof RECORDED_ATTEMPT_NUMBERS)[number];

export const DEFAULT_RETRY_DELAY_MS = 750;
export const MAX_RETRY_DELAY_MS = 2000;

export function isAttemptNumber(value: unknown): value is AttemptNumber {
    return RECORDED_ATTEMPT_NUMBERS.some(attempt => attempt === value);
}

const NON_TRANSIENT_PATTERNS = [
    /2fa verification/i,
    /zendesk oauth/i,
    /signed-in zendesk account/i,
    /authentication required/i,
    /zendesk session is no longer valid/i,
    /zendesk api returned http (?:401|403)|html login page instead of json/i,
    /approved-origin policy/i,
    /outside the configured|unapproved|unauthorized/i,
    /multiple (?:browser )?pages are not supported/i,
    /strict mode violation|more than one element|ambiguous locator/i,
    /(?:execution|operation|signal) (?:was )?aborted|abort error/i,
];

const TRANSIENT_ERROR_PATTERNS = [
    /timeout|timed out|etimedout/i,
    /net::|network|econnreset|econnrefused|enotfound|epipe|socket hang up|fetch failed/i,
    /err_(?:network|connection|timed_out|internet_disconnected|name_not_resolved|empty_response|http2)/i,
    /\b(?:408|429|500|502|503|504|520|521|522|523|524)\b/i,
    /rate limit|too many requests|service unavailable|bad gateway|gateway timeout|temporarily unavailable/i,
    /target.*closed|browser.*closed|crash|execution context was destroyed|frame was detached|navigation.*interrupted|protocol error/i,
    /not attached to the dom|element is detached|intercepts pointer events/i,
];

/**
 * Classifies whether a technical execution error is likely transient (network
 * blip, timeout, API lag, momentary browser/DOM glitch) and safe to retry mid-run.
 */
export function isTransientError(error: unknown, sanitizedMessage?: string): boolean {
    if (error instanceof Error && error.name === "AbortError") {
        return false;
    }
    const rawMessage = error instanceof Error ? error.message : typeof error === "string" ? error : "";
    const combined = [rawMessage, sanitizedMessage ?? ""].filter(Boolean).join(" | ");
    if (!combined) return false;
    if (NON_TRANSIENT_PATTERNS.some(pattern => pattern.test(combined))) {
        return false;
    }
    return TRANSIENT_ERROR_PATTERNS.some(pattern => pattern.test(combined));
}

export interface RetryDecisionInput {
    status: "PASS" | "FAIL" | "ERROR";
    runtime?: Record<string, unknown> | undefined;
    transientError?: boolean | undefined;
}

/**
 * EXE-03 retry policy: retries failed assertions and transient technical errors
 * up to MAX_ATTEMPTS while halting immediately on PASS, 2FA timeout/cancel,
 * manual review blocks, an attempted email send, or non-transient errors.
 */
export function shouldRetryAttempt(
    attempt: RetryDecisionInput,
    currentAttempt: AttemptNumber,
): boolean {
    if (currentAttempt >= MAX_ATTEMPTS) return false;
    if (attempt.status === "PASS") return false;
    if (attempt.runtime?.twoFactorFailed === true || attempt.runtime?.reviewRequired === true
        || attempt.runtime?.emailSendAttempted === true || attempt.runtime?.authFailure === true
        || attempt.runtime?.instagramCommentAttempted === true || attempt.runtime?.instagramFcrReplyAttempted === true
        || attempt.runtime?.instagramFcrMacroAttempted === true || attempt.runtime?.instagramExistingTicket === true
        || attempt.runtime?.mutationAttempted === true) {
        return false;
    }
    if (attempt.status === "FAIL") return true;
    return attempt.status === "ERROR"
        && (attempt.transientError === true || attempt.runtime?.transientError === true);
}

/**
 * Computes linear backoff delay before the next mid-run retry attempt.
 */
export function retryBackoffMs(
    failedAttempt: AttemptNumber,
    baseDelayMs: number = DEFAULT_RETRY_DELAY_MS,
): number {
    if (!Number.isFinite(baseDelayMs) || baseDelayMs <= 0) return 0;
    return Math.min(MAX_RETRY_DELAY_MS, Math.round(baseDelayMs * failedAttempt));
}
