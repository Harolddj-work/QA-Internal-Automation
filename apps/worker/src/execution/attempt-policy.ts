export const ATTEMPT_NUMBERS = [1, 2, 3] as const;
export const MAX_ATTEMPTS = ATTEMPT_NUMBERS.length;

// Existing run evidence can contain a fourth attempt.
export const RECORDED_ATTEMPT_NUMBERS = [...ATTEMPT_NUMBERS, 4] as const;
export const MAX_RECORDED_ATTEMPTS = RECORDED_ATTEMPT_NUMBERS.length;
export type AttemptNumber = (typeof RECORDED_ATTEMPT_NUMBERS)[number];

export function isAttemptNumber(value: unknown): value is AttemptNumber {
    return RECORDED_ATTEMPT_NUMBERS.some(attempt => attempt === value);
}
