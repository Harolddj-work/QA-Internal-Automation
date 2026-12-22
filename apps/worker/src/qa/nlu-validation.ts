import type {
    NluCheckOutcome,
    NluEntityExpectationValue,
    NluExpectation,
    NluMetadataPolicy,
    NluValidationResult,
    NluValidationStatus,
} from "./contracts.ts";
import { redactEvidenceValue } from "../execution/evidence.ts";

export type NluExecutionDirective =
    | "PASS"
    | "FAIL"
    | "BLOCKED_REVIEW"
    | "UNAVAILABLE_OPTIONAL"
    | "NOT_CONFIGURED";

export interface NluExecutionMapping {
    directive: NluExecutionDirective;
    failsTurn: boolean;
    blocksTurn: boolean;
    countsAsPass: boolean;
    summary: string;
}

export interface NluValidationOptions {
    sensitiveValues?: readonly string[] | undefined;
}

const MAX_NLU_VALUE_LENGTH = 200;
const REDACTED_MARKER = "[redacted]";
const SENSITIVE_ENTITY_NAME_REGEX =
    /password|passcode|pin|otp|token|secret|api[_-]?key|ssn|card|cvv|account[_-]?number|email|phone|auth/i;

function isPlainObject(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function truncateText(value: string, maxLength: number = MAX_NLU_VALUE_LENGTH): string {
    if (value.length <= maxLength) return value;
    return `${value.slice(0, Math.max(0, maxLength - 3))}...`;
}

function sanitizeText(value: string, sensitiveValues?: readonly string[]): string {
    if (!value) return "";
    return truncateText(redactEvidenceValue(value, sensitiveValues ?? []), MAX_NLU_VALUE_LENGTH);
}

function normalizeEntityValue(value: string): string {
    return value.trim().replace(/\s+/g, " ").toLowerCase();
}

function isSensitiveEntity(entityName: string, rawSpec: NluEntityExpectationValue): boolean {
    if (isPlainObject(rawSpec) && rawSpec.sensitive === true) {
        return true;
    }
    return SENSITIVE_ENTITY_NAME_REGEX.test(entityName);
}

export function hasNluExpectation(expectation: NluExpectation | null | undefined): boolean {
    if (!isPlainObject(expectation)) return false;
    const hasIntent = typeof expectation.intent === "string" && expectation.intent.trim().length > 0;
    const hasMinConfidence = expectation.minConfidence !== undefined;
    const hasEntities =
        isPlainObject(expectation.entities) && Object.keys(expectation.entities).length > 0;
    return hasIntent || hasMinConfidence || hasEntities;
}

export function normalizeIntentName(value: string): string {
    return value.trim().toLowerCase().replace(/[\s-]+/g, "_").replace(/_+/g, "_");
}

export function isValidConfidenceScore(value: unknown): value is number {
    return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1;
}

function parseEntitySpec(rawSpec: NluEntityExpectationValue): {
    presenceOnly: boolean;
    expectedValues: string[];
    invalid: boolean;
} {
    if (typeof rawSpec === "string") {
        const trimmed = rawSpec.trim();
        return trimmed.length > 0
            ? { presenceOnly: false, expectedValues: [trimmed], invalid: false }
            : { presenceOnly: false, expectedValues: [], invalid: true };
    }
    if (Array.isArray(rawSpec)) {
        const values = rawSpec
            .filter((item): item is string => typeof item === "string")
            .map((item) => item.trim())
            .filter((item) => item.length > 0);
        return values.length > 0
            ? { presenceOnly: false, expectedValues: values, invalid: false }
            : { presenceOnly: false, expectedValues: [], invalid: true };
    }
    if (isPlainObject(rawSpec)) {
        const presenceOnly = rawSpec.presenceOnly === true;
        const values = Array.isArray(rawSpec.values)
            ? rawSpec.values
                .filter((item): item is string => typeof item === "string")
                .map((item) => item.trim())
                .filter((item) => item.length > 0)
            : [];
        if (presenceOnly) {
            return { presenceOnly: true, expectedValues: values, invalid: false };
        }
        return values.length > 0
            ? { presenceOnly: false, expectedValues: values, invalid: false }
            : { presenceOnly: false, expectedValues: [], invalid: true };
    }
    return { presenceOnly: false, expectedValues: [], invalid: true };
}

export function validateTurnNlu(
    expectation: NluExpectation | null | undefined,
    snapshot: unknown,
    options?: NluValidationOptions,
): NluValidationResult | null {
    if (!hasNluExpectation(expectation)) {
        return null;
    }

    const exp = expectation as NluExpectation;
    const sensitiveValues = options?.sensitiveValues;
    const metadataPolicy: NluMetadataPolicy =
        exp.metadataPolicy === "required" ? "required" : "optional";

    const snapshotObj = isPlainObject(snapshot) ? snapshot : null;
    const unavailableReason =
        snapshotObj &&
        typeof snapshotObj.unavailableReason === "string" &&
        snapshotObj.unavailableReason.trim().length > 0
            ? sanitizeText(snapshotObj.unavailableReason.trim(), sensitiveValues)
            : null;
    const withUnavailableReason = (base: string): string =>
        unavailableReason ? `${base} (${unavailableReason})` : base;

    const source =
        snapshotObj &&
        typeof snapshotObj.source === "string" &&
        snapshotObj.source.trim().length > 0
            ? sanitizeText(snapshotObj.source.trim(), sensitiveValues)
            : undefined;

    const hasValidIntent =
        snapshotObj !== null &&
        typeof snapshotObj.intent === "string" &&
        snapshotObj.intent.trim().length > 0;
    const observedIntent = hasValidIntent
        ? sanitizeText((snapshotObj.intent as string).trim(), sensitiveValues)
        : null;

    const hasValidConfidence =
        snapshotObj !== null && isValidConfidenceScore(snapshotObj.confidence);
    const observedConfidence = hasValidConfidence ? (snapshotObj.confidence as number) : null;

    const snapshotEntities =
        snapshotObj !== null && isPlainObject(snapshotObj.entities) ? snapshotObj.entities : null;

    const metadataAvailable =
        snapshotObj !== null && (hasValidIntent || hasValidConfidence || snapshotEntities !== null);

    const checks: NluCheckOutcome[] = [];

    // 1. Intent check
    if (typeof exp.intent === "string" && exp.intent.trim().length > 0) {
        const expectedRaw = exp.intent.trim();
        const expectedDisplay = sanitizeText(expectedRaw, sensitiveValues);
        const expectedNormalized = normalizeIntentName(expectedRaw);

        if (!snapshotObj || snapshotObj.intent === undefined || snapshotObj.intent === null) {
            checks.push({
                field: "intent",
                status: "UNAVAILABLE",
                expected: expectedDisplay,
                observed: null,
                reason: withUnavailableReason("Platform did not expose intent metadata."),
            });
        } else if (typeof snapshotObj.intent !== "string") {
            checks.push({
                field: "intent",
                status: "UNAVAILABLE",
                expected: expectedDisplay,
                observed: null,
                reason: withUnavailableReason(
                    "Platform intent metadata was malformed (expected a non-empty string).",
                ),
            });
        } else if (snapshotObj.intent.trim().length === 0) {
            checks.push({
                field: "intent",
                status: "UNAVAILABLE",
                expected: expectedDisplay,
                observed: null,
                reason: withUnavailableReason("Platform returned an empty intent value."),
            });
        } else {
            const observedRaw = snapshotObj.intent.trim();
            const observedDisplay = sanitizeText(observedRaw, sensitiveValues);
            const observedNormalized = normalizeIntentName(observedRaw);
            if (observedNormalized === expectedNormalized) {
                checks.push({
                    field: "intent",
                    status: "PASS",
                    expected: expectedDisplay,
                    observed: observedDisplay,
                    reason: `Observed intent "${observedDisplay}" matched expected intent "${expectedDisplay}".`,
                });
            } else {
                checks.push({
                    field: "intent",
                    status: "FAIL",
                    expected: expectedDisplay,
                    observed: observedDisplay,
                    reason: `Observed intent "${observedDisplay}" did not match expected intent "${expectedDisplay}".`,
                });
            }
        }
    }

    // 2. Confidence check
    if (exp.minConfidence !== undefined) {
        if (!isValidConfidenceScore(exp.minConfidence)) {
            const rawExpected = sanitizeText(String(exp.minConfidence), sensitiveValues);
            checks.push({
                field: "confidence",
                status: "FAIL",
                expected: rawExpected,
                observed: observedConfidence !== null ? String(observedConfidence) : null,
                reason: `Configured minimum confidence (${rawExpected}) is invalid; expected a finite number on the normalized 0..1 scale.`,
            });
        } else {
            const minConfidence = exp.minConfidence;
            const expectedDisplay = `>= ${minConfidence}`;
            if (
                !snapshotObj ||
                snapshotObj.confidence === undefined ||
                snapshotObj.confidence === null
            ) {
                checks.push({
                    field: "confidence",
                    status: "UNAVAILABLE",
                    expected: expectedDisplay,
                    observed: null,
                    reason: withUnavailableReason(
                        "Platform did not expose confidence score metadata.",
                    ),
                });
            } else if (
                typeof snapshotObj.confidence !== "number" ||
                !Number.isFinite(snapshotObj.confidence)
            ) {
                const observedMalformed =
                    typeof snapshotObj.confidence === "string" ||
                    typeof snapshotObj.confidence === "number"
                        ? sanitizeText(String(snapshotObj.confidence), sensitiveValues)
                        : null;
                checks.push({
                    field: "confidence",
                    status: "UNAVAILABLE",
                    expected: expectedDisplay,
                    observed: observedMalformed,
                    reason: withUnavailableReason(
                        "Platform confidence score metadata was malformed (expected a finite number on the 0..1 scale).",
                    ),
                });
            } else if (!isValidConfidenceScore(snapshotObj.confidence)) {
                checks.push({
                    field: "confidence",
                    status: "UNAVAILABLE",
                    expected: expectedDisplay,
                    observed: String(snapshotObj.confidence),
                    reason: withUnavailableReason(
                        `Platform confidence score (${snapshotObj.confidence}) is outside the normalized 0..1 scale.`,
                    ),
                });
            } else if (snapshotObj.confidence >= minConfidence) {
                checks.push({
                    field: "confidence",
                    status: "PASS",
                    expected: expectedDisplay,
                    observed: String(snapshotObj.confidence),
                    reason: `Observed confidence ${snapshotObj.confidence} met minimum threshold ${minConfidence}.`,
                });
            } else {
                checks.push({
                    field: "confidence",
                    status: "FAIL",
                    expected: expectedDisplay,
                    observed: String(snapshotObj.confidence),
                    reason: `Observed confidence ${snapshotObj.confidence} was below minimum threshold ${minConfidence}.`,
                });
            }
        }
    }

    // 3. Entity checks
    if (isPlainObject(exp.entities)) {
        const entityLookup = new Map<string, unknown>();
        if (snapshotEntities) {
            for (const [key, value] of Object.entries(snapshotEntities)) {
                const normalizedKey = key.trim().toLowerCase();
                if (normalizedKey && !entityLookup.has(normalizedKey)) {
                    entityLookup.set(normalizedKey, value);
                }
            }
        }

        for (const [entityName, rawSpec] of Object.entries(exp.entities)) {
            const displayEntityName = sanitizeText(entityName, sensitiveValues);
            const sensitive = isSensitiveEntity(entityName, rawSpec);
            const parsed = parseEntitySpec(rawSpec);

            const expectedDisplay = parsed.presenceOnly
                ? "<present>"
                : parsed.invalid
                    ? "<unconfigured>"
                    : sensitive
                        ? REDACTED_MARKER
                        : truncateText(
                            parsed.expectedValues
                                .map((value) => sanitizeText(value, sensitiveValues))
                                .join(", "),
                            MAX_NLU_VALUE_LENGTH,
                        );

            if (parsed.invalid) {
                checks.push({
                    field: "entity",
                    entityName: displayEntityName,
                    status: "FAIL",
                    expected: expectedDisplay,
                    observed: null,
                    reason: `Expected entity "${displayEntityName}" has no configured value and presenceOnly is not enabled.`,
                });
                continue;
            }

            if (snapshotEntities === null) {
                const malformedEntities =
                    snapshotObj !== null &&
                    snapshotObj.entities !== undefined &&
                    snapshotObj.entities !== null;
                checks.push({
                    field: "entity",
                    entityName: displayEntityName,
                    status: "UNAVAILABLE",
                    expected: expectedDisplay,
                    observed: null,
                    reason: withUnavailableReason(
                        malformedEntities
                            ? "Platform entity metadata was malformed (expected an object)."
                            : "Platform did not expose entity metadata.",
                    ),
                });
                continue;
            }

            const normalizedKey = entityName.trim().toLowerCase();
            if (!entityLookup.has(normalizedKey)) {
                checks.push({
                    field: "entity",
                    entityName: displayEntityName,
                    status: "FAIL",
                    expected: expectedDisplay,
                    observed: null,
                    reason: `Expected entity "${displayEntityName}" was absent from platform entities.`,
                });
                continue;
            }

            const rawObserved = entityLookup.get(normalizedKey);
            let observedValues: string[] | null = null;
            let confirmedAbsent = false;

            if (rawObserved === null || rawObserved === undefined) {
                confirmedAbsent = true;
            } else if (typeof rawObserved === "string") {
                const trimmed = rawObserved.trim();
                if (trimmed.length === 0) {
                    confirmedAbsent = true;
                } else {
                    observedValues = [trimmed];
                }
            } else if (Array.isArray(rawObserved)) {
                if (rawObserved.length === 0) {
                    confirmedAbsent = true;
                } else {
                    const validStrings = rawObserved
                        .filter((item): item is string => typeof item === "string")
                        .map((item) => item.trim())
                        .filter((item) => item.length > 0);
                    const hasNonString = rawObserved.some((item) => typeof item !== "string");
                    if (validStrings.length > 0) {
                        observedValues = validStrings;
                    } else if (!hasNonString) {
                        confirmedAbsent = true;
                    }
                }
            }

            if (confirmedAbsent) {
                checks.push({
                    field: "entity",
                    entityName: displayEntityName,
                    status: "FAIL",
                    expected: expectedDisplay,
                    observed: null,
                    reason: `Expected entity "${displayEntityName}" was absent from platform entities.`,
                });
                continue;
            }

            if (observedValues === null) {
                checks.push({
                    field: "entity",
                    entityName: displayEntityName,
                    status: "UNAVAILABLE",
                    expected: expectedDisplay,
                    observed: null,
                    reason: withUnavailableReason(
                        `Platform entity "${displayEntityName}" value was malformed (expected string or string[]).`,
                    ),
                });
                continue;
            }

            const observedDisplay = sensitive
                ? REDACTED_MARKER
                : truncateText(
                    observedValues
                        .map((value) => sanitizeText(value, sensitiveValues))
                        .join(", "),
                    MAX_NLU_VALUE_LENGTH,
                );

            if (parsed.presenceOnly) {
                checks.push({
                    field: "entity",
                    entityName: displayEntityName,
                    status: "PASS",
                    expected: expectedDisplay,
                    observed: observedDisplay,
                    reason: `Observed entity "${displayEntityName}" was present.`,
                });
                continue;
            }

            const observedNormalizedSet = new Set(observedValues.map(normalizeEntityValue));
            const missingExpected = parsed.expectedValues.filter(
                (expectedVal) => !observedNormalizedSet.has(normalizeEntityValue(expectedVal)),
            );

            if (missingExpected.length === 0) {
                checks.push({
                    field: "entity",
                    entityName: displayEntityName,
                    status: "PASS",
                    expected: expectedDisplay,
                    observed: observedDisplay,
                    reason: sensitive
                        ? `Observed entity "${displayEntityName}" matched expected value (${REDACTED_MARKER}).`
                        : `Observed entity "${displayEntityName}" matched expected value "${expectedDisplay}".`,
                });
            } else if (sensitive) {
                checks.push({
                    field: "entity",
                    entityName: displayEntityName,
                    status: "FAIL",
                    expected: expectedDisplay,
                    observed: observedDisplay,
                    reason: `Observed entity "${displayEntityName}" did not match expected value (${REDACTED_MARKER}).`,
                });
            } else {
                const missingDisplay = truncateText(
                    missingExpected
                        .map((value) => sanitizeText(value, sensitiveValues))
                        .join(", "),
                    MAX_NLU_VALUE_LENGTH,
                );
                checks.push({
                    field: "entity",
                    entityName: displayEntityName,
                    status: "FAIL",
                    expected: expectedDisplay,
                    observed: observedDisplay,
                    reason: `Observed entity "${displayEntityName}" was missing expected value(s): "${missingDisplay}".`,
                });
            }
        }
    }

    const hardFailure = checks.some((check) => check.status === "FAIL");
    const hasUnavailable = checks.some((check) => check.status === "UNAVAILABLE");
    const status: NluValidationStatus = hardFailure
        ? "FAIL"
        : hasUnavailable
            ? "UNAVAILABLE"
            : "PASS";
    const requiresReview = !hardFailure && hasUnavailable && metadataPolicy === "required";

    const passCount = checks.filter((check) => check.status === "PASS").length;
    const failCount = checks.filter((check) => check.status === "FAIL").length;
    const unavailableCount = checks.filter((check) => check.status === "UNAVAILABLE").length;

    const summary =
        status === "FAIL"
            ? `NLU validation failed (${failCount} failed, ${passCount} passed, ${unavailableCount} unavailable; policy: ${metadataPolicy}).`
            : status === "UNAVAILABLE" && requiresReview
                ? `NLU metadata unavailable and required for review (${unavailableCount} unavailable, ${passCount} passed; policy: required).`
                : status === "UNAVAILABLE"
                    ? `NLU metadata unavailable (${unavailableCount} unavailable, ${passCount} passed; policy: optional).`
                    : `NLU validation passed (${passCount}/${checks.length} checks passed; policy: ${metadataPolicy}).`;

    return {
        status,
        metadataPolicy,
        metadataAvailable,
        hardFailure,
        requiresReview,
        ...(source !== undefined ? { source } : {}),
        observedIntent,
        observedConfidence,
        checks,
        summary,
    };
}

export function mapNluOutcomeToExecutionVerdict(
    result: NluValidationResult | null | undefined,
): NluExecutionMapping {
    if (!result) {
        return {
            directive: "NOT_CONFIGURED",
            failsTurn: false,
            blocksTurn: false,
            countsAsPass: false,
            summary: "No NLU validation configured for this turn.",
        };
    }
    if (result.status === "FAIL" || result.hardFailure) {
        return {
            directive: "FAIL",
            failsTurn: true,
            blocksTurn: false,
            countsAsPass: false,
            summary: result.summary,
        };
    }
    if (result.status === "UNAVAILABLE") {
        if (result.requiresReview || result.metadataPolicy === "required") {
            return {
                directive: "BLOCKED_REVIEW",
                failsTurn: false,
                blocksTurn: true,
                countsAsPass: false,
                summary: result.summary,
            };
        }
        return {
            directive: "UNAVAILABLE_OPTIONAL",
            failsTurn: false,
            blocksTurn: false,
            countsAsPass: false,
            summary: result.summary,
        };
    }
    return {
        directive: "PASS",
        failsTurn: false,
        blocksTurn: false,
        countsAsPass: true,
        summary: result.summary,
    };
}
