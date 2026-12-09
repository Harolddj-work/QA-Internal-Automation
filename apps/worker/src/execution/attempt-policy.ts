export const ATTEMPT_NUMBERS = [1, 2, 3, 4] as const;
export const MAX_ATTEMPTS = ATTEMPT_NUMBERS.length;
export type AttemptNumber = (typeof ATTEMPT_NUMBERS)[number];

export function isAttemptNumber(value: unknown): value is AttemptNumber {
    return ATTEMPT_NUMBERS.some(attempt => attempt === value);
}
