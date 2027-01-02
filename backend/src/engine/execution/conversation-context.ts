import { runInNewContext } from "node:vm";
import type {
    BrowserConversation,
    ConversationContextSlotDefinition,
    ConversationContextSupply,
    ConversationContextValidationConfig,
    ConversationRecallExpectation,
    RepeatedRequestClassification,
} from "../qa/contracts.ts";
import type { SemanticEvaluator } from "../qa/matching.ts";
import { redactEvidenceValue } from "./evidence.ts";
import type {
    ConversationContextSlotSnapshot,
    ConversationContextValidationResult,
    RecallCheckOutcome,
    RepeatedRequestFinding,
} from "./results.ts";

const SENSITIVE_SLOT_REGEX =
    /(?:password|passcode|pin|otp|secret|token|ssn|social[_ -]?security|credit[_ -]?card|card[_ -]?number|cvv|cvc|bank[_ -]?account|routing[_ -]?number|api[_ -]?key|auth[_ -]?code)/i;

const SOLICITATION_CUE_REGEX =
    /\b(?:please\s+(?:provide|share|enter|tell\s+me|give\s+me|send|specify|type|confirm\s+by\s+entering|re-?enter|re-?provide)|(?:can|could|would)\s+you\s+(?:please\s+)?(?:provide|share|give(?:\s+me)?|enter|send|specify|tell\s+me|re-?enter|re-?provide)|may\s+i\s+(?:have|get|know)|what\s+is\s+your|what'?s\s+your|need\s+your|kindly\s+(?:provide|share|enter|send)|re-?enter\s+your|enter\s+your)\b/i;

const HARD_SOLICITATION_DEMAND_REGEX =
    /\b(?:please\s+(?:provide|share|enter|re-?enter|re-?provide|send|give\s+me|confirm\s+by\s+entering)|(?:can|could|would)\s+you\s+(?:please\s+)?(?:provide|share|enter|re-?enter|re-?provide|give(?:\s+me)?)|kindly\s+(?:provide|share|enter|send)|re-?enter\s+your|what\s+is\s+your|what'?s\s+your|may\s+i\s+(?:have|get|know))\b/i;

const CONFIRMATION_CUE_REGEX =
    /\b(?:just\s+to\s+confirm|to\s+confirm|confirming|is\s+that\s+(?:correct|right|accurate|still)|did\s+you\s+mean|you\s+(?:mentioned|provided|gave|entered|shared)|we\s+have\s+your|on\s+file)\b/i;

const GENERIC_AMBIGUOUS_REPEAT_REGEX =
    /\b(?:repeat\s+(?:those|that|the|your)\s+(?:details?|information|info)|(?:provide|share|give|enter|send)\s+(?:those|that|your)\s+(?:details?|information|info)\s+again|what\s+were\s+(?:those|your)\s+(?:details?|information|info)\s+again|(?:tell\s+me|say)\s+(?:that|those|your\s+details?)\s+again|remind\s+me\s+of\s+(?:your|those|that)\s+(?:details?|information|info))\b/i;

function normalizeSlotName(name: string): string {
    return name.trim().toLowerCase().replace(/[\s-]+/g, "_");
}

function escapeRegExp(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function matchesPhraseInClause(clause: string, phrase: string): boolean {
    const trimmed = phrase.trim();
    if (!trimmed) return false;
    const escaped = escapeRegExp(trimmed).replace(/\s+/g, "\\s+");
    const prefix = /^[a-zA-Z0-9_]/.test(trimmed) ? "\\b" : "";
    const suffix = /[a-zA-Z0-9_]$/.test(trimmed) ? "\\b" : "";
    return new RegExp(`${prefix}${escaped}${suffix}`, "i").test(clause);
}

function testConfiguredPattern(pattern: string, clause: string): boolean {
    if (!pattern || pattern.length > 300) {
        return false;
    }
    try {
        return runInNewContext(
            "new RegExp(pattern, 'iu').test(text)",
            { pattern, text: clause.slice(0, 1000) },
            { timeout: 30 },
        ) === true;
    } catch {
        return false;
    }
}

export function isSensitiveSlotName(slotName: string): boolean {
    return SENSITIVE_SLOT_REGEX.test(slotName);
}

export function collectSensitiveContextValues(conversation: BrowserConversation): string[] {
    const sensitiveDefs = new Set<string>();
    for (const def of conversation.contextSlots ?? []) {
        if (def.sensitive || SENSITIVE_SLOT_REGEX.test(def.name)) {
            sensitiveDefs.add(normalizeSlotName(def.name));
        }
    }

    const values: string[] = [];
    for (const turn of conversation.turns) {
        for (const supply of turn.suppliesContext ?? []) {
            const normalized = normalizeSlotName(supply.slot);
            if (
                supply.value &&
                (supply.sensitive || sensitiveDefs.has(normalized) || SENSITIVE_SLOT_REGEX.test(supply.slot))
            ) {
                values.push(supply.value);
            }
        }
    }
    return values;
}

export function hasContextConfiguration(conversation: BrowserConversation): boolean {
    if (Array.isArray(conversation.contextSlots) && conversation.contextSlots.length > 0) {
        return true;
    }
    if (conversation.contextValidation?.detectRepeatedRequests === true) {
        return true;
    }
    return conversation.turns.some(
        (turn) =>
            (Array.isArray(turn.suppliesContext) && turn.suppliesContext.length > 0) ||
            (Array.isArray(turn.recallExpectations) && turn.recallExpectations.length > 0) ||
            turn.contextValidation?.detectRepeatedRequests === true,
    );
}

interface InternalSlotEntry {
    slot: string;
    normalizedSlot: string;
    suppliedAtTurn: number;
    suppliedAtTurnId?: string | undefined;
    updatedAtTurn?: number | undefined;
    sensitive: boolean;
    displayValue: string;
    rawValue: string;
    normalizedRawValue: string;
}

export interface InspectableContextSlot {
    slot: string;
    normalizedSlot: string;
    suppliedAtTurn: number;
    suppliedAtTurnId?: string | undefined;
    updatedAtTurn?: number | undefined;
    sensitive: boolean;
    displayValue: string;
    aliases: string[];
    requestPatterns: string[];
    allowReverification: boolean;
    matchesRawValueInClause: (clause: string) => boolean;
}

export class ConversationContextLedger {
    private readonly definitions = new Map<string, ConversationContextSlotDefinition>();
    private readonly entries = new Map<string, InternalSlotEntry>();
    private readonly sensitiveValues: readonly string[];

    constructor(
        slotDefinitions?: readonly ConversationContextSlotDefinition[],
        sensitiveValues: readonly string[] = [],
    ) {
        this.sensitiveValues = sensitiveValues;
        for (const def of slotDefinitions ?? []) {
            const normalized = normalizeSlotName(def.name);
            if (normalized) {
                this.definitions.set(normalized, def);
            }
        }
    }

    recordSuppliedSlots(
        supplies: readonly ConversationContextSupply[] | undefined,
        turnNumber: number,
        turnId?: string,
    ): void {
        if (!supplies || supplies.length === 0) {
            return;
        }

        for (const supply of supplies) {
            const normalized = normalizeSlotName(supply.slot);
            if (!normalized) {
                continue;
            }

            const slotDef = this.definitions.get(normalized);
            const existing = this.entries.get(normalized);
            const sensitive = Boolean(
                slotDef?.sensitive || supply.sensitive || existing?.sensitive || SENSITIVE_SLOT_REGEX.test(supply.slot),
            );
            const displayValue = sensitive
                ? "[redacted]"
                : redactEvidenceValue(supply.value, this.sensitiveValues).slice(0, 120);
            const normalizedRawValue = supply.value.trim().toLowerCase();

            if (existing) {
                this.entries.set(normalized, {
                    ...existing,
                    updatedAtTurn: turnNumber,
                    sensitive,
                    displayValue,
                    rawValue: supply.value,
                    normalizedRawValue,
                });
            } else {
                this.entries.set(normalized, {
                    slot: supply.slot,
                    normalizedSlot: normalized,
                    suppliedAtTurn: turnNumber,
                    ...(turnId ? { suppliedAtTurnId: turnId } : {}),
                    sensitive,
                    displayValue,
                    rawValue: supply.value,
                    normalizedRawValue,
                });
            }
        }
    }

    getActiveSlots(): ConversationContextSlotSnapshot[] {
        return [...this.entries.values()].map((entry) => ({
            slot: entry.slot,
            suppliedAtTurn: entry.suppliedAtTurn,
            ...(entry.suppliedAtTurnId !== undefined ? { suppliedAtTurnId: entry.suppliedAtTurnId } : {}),
            ...(entry.updatedAtTurn !== undefined ? { updatedAtTurn: entry.updatedAtTurn } : {}),
            sensitive: entry.sensitive,
            displayValue: entry.sensitive ? "[redacted]" : entry.displayValue,
        }));
    }

    hasActiveSlots(): boolean {
        return this.entries.size > 0;
    }

    getSensitiveRawValues(): string[] {
        const secrets: string[] = [];
        for (const entry of this.entries.values()) {
            if (entry.sensitive && entry.rawValue.length > 0) {
                secrets.push(entry.rawValue);
            }
        }
        return secrets;
    }

    /**
     * Internal helper for executable recall checks.
     * Callers MUST NEVER expose `rawValue` in any output, log, or snapshot.
     */
    getRecallCandidate(slot: string): {
        slot: string;
        suppliedAtTurn: number;
        sensitive: boolean;
        displayValue: string;
        rawValue: string;
    } | undefined {
        const entry = this.entries.get(normalizeSlotName(slot));
        if (!entry) return undefined;
        return {
            slot: entry.slot,
            suppliedAtTurn: entry.suppliedAtTurn,
            sensitive: entry.sensitive,
            displayValue: entry.sensitive ? "[redacted]" : entry.displayValue,
            rawValue: entry.rawValue,
        };
    }

    getInspectableSlots(): InspectableContextSlot[] {
        return [...this.entries.values()].map((entry) => {
            const def = this.definitions.get(entry.normalizedSlot);
            const aliasSet = new Set<string>([
                entry.slot,
                entry.slot.replace(/[_-]+/g, " "),
                ...(def?.name ? [def.name, def.name.replace(/[_-]+/g, " ")] : []),
                ...(def?.aliases ?? []),
            ]);
            const aliases = [...aliasSet].map((item) => item.trim()).filter(Boolean);
            const requestPatterns = [...(def?.requestPatterns ?? [])];
            const allowReverification = def?.allowReverification === true;
            const rawNeedle = entry.normalizedRawValue;

            return {
                slot: entry.slot,
                normalizedSlot: entry.normalizedSlot,
                suppliedAtTurn: entry.suppliedAtTurn,
                ...(entry.suppliedAtTurnId !== undefined ? { suppliedAtTurnId: entry.suppliedAtTurnId } : {}),
                ...(entry.updatedAtTurn !== undefined ? { updatedAtTurn: entry.updatedAtTurn } : {}),
                sensitive: entry.sensitive,
                displayValue: entry.sensitive ? "[redacted]" : entry.displayValue,
                aliases,
                requestPatterns,
                allowReverification,
                matchesRawValueInClause: (clause: string): boolean =>
                    rawNeedle.length >= 3 && clause.toLowerCase().includes(rawNeedle),
            };
        });
    }
}

export interface EvaluateRepeatedDataRequestsInput {
    observedReply: string;
    currentTurnNumber: number;
    ledger: ConversationContextLedger;
    config?: ConversationContextValidationConfig | undefined;
    sensitiveValues?: readonly string[] | undefined;
    semantic?: SemanticEvaluator | undefined;
}

const FINDING_SEVERITY: Record<RepeatedRequestClassification, number> = {
    PROHIBITED_REPEAT: 4,
    PERMITTED_REVERIFICATION: 3,
    LEGITIMATE_CONFIRMATION: 2,
    AMBIGUOUS: 2,
    DIFFERENT_SLOT: 1,
    NONE: 0,
};

export async function evaluateRepeatedDataRequests(
    input: EvaluateRepeatedDataRequestsInput,
): Promise<ConversationContextValidationResult | null> {
    const { observedReply, currentTurnNumber, ledger, config, sensitiveValues, semantic } = input;
    if (config?.detectRepeatedRequests !== true || !ledger.hasActiveSlots()) {
        return null;
    }

    const policy = config.policy === "optional" ? "optional" : "required";
    const activeSlots = ledger.getActiveSlots();
    const allowReverificationSet = new Set((config.allowReverificationSlots ?? []).map(normalizeSlotName));
    const allSensitiveValues = [...(sensitiveValues ?? []), ...ledger.getSensitiveRawValues()];
    const redact = (value: string) => redactEvidenceValue(value, allSensitiveValues);

    const clauses = observedReply
        .split(/[.!?\n;]+/)
        .map((clause) => clause.trim())
        .filter(Boolean);

    const findings: RepeatedRequestFinding[] = [];
    const inspectableSlots = ledger.getInspectableSlots().filter(
        (slot) => slot.suppliedAtTurn <= currentTurnNumber,
    );

    for (const slot of inspectableSlots) {
        let bestFinding: RepeatedRequestFinding | null = null;

        for (const clause of clauses) {
            const explicitPatternMatched = slot.requestPatterns.some((pattern) =>
                testConfiguredPattern(pattern, clause),
            );
            const aliasMatched = slot.aliases.some((alias) => matchesPhraseInClause(clause, alias));
            const rawValueMatched = slot.matchesRawValueInClause(clause);

            if (!explicitPatternMatched && !aliasMatched && !rawValueMatched) {
                continue;
            }

            const hasConfirmationCue = CONFIRMATION_CUE_REGEX.test(clause);
            const hasHardSolicitation = HARD_SOLICITATION_DEMAND_REGEX.test(clause);
            const hasSolicitationCue = SOLICITATION_CUE_REGEX.test(clause);

            let candidate: RepeatedRequestFinding | null = null;
            const safeCue = redact(clause).slice(0, 160);

            if (hasConfirmationCue && !hasHardSolicitation && !explicitPatternMatched) {
                candidate = {
                    slot: slot.slot,
                    suppliedAtTurn: slot.suppliedAtTurn,
                    ...(slot.suppliedAtTurnId !== undefined ? { suppliedAtTurnId: slot.suppliedAtTurnId } : {}),
                    classification: "LEGITIMATE_CONFIRMATION",
                    matchedCue: safeCue,
                    reason: redact(
                        `Bot confirmed previously supplied "${slot.slot}" (supplied on turn ${slot.suppliedAtTurn}) without asking the user to re-enter it.`,
                    ),
                };
            } else if (explicitPatternMatched || (aliasMatched && hasSolicitationCue)) {
                const permitted = slot.allowReverification || allowReverificationSet.has(slot.normalizedSlot);
                if (permitted) {
                    candidate = {
                        slot: slot.slot,
                        suppliedAtTurn: slot.suppliedAtTurn,
                        ...(slot.suppliedAtTurnId !== undefined ? { suppliedAtTurnId: slot.suppliedAtTurnId } : {}),
                        classification: "PERMITTED_REVERIFICATION",
                        matchedCue: safeCue,
                        reason: redact(
                            `Bot requested "${slot.slot}" (supplied on turn ${slot.suppliedAtTurn}), which is permitted for re-verification.`,
                        ),
                    };
                } else {
                    candidate = {
                        slot: slot.slot,
                        suppliedAtTurn: slot.suppliedAtTurn,
                        ...(slot.suppliedAtTurnId !== undefined ? { suppliedAtTurnId: slot.suppliedAtTurnId } : {}),
                        classification: "PROHIBITED_REPEAT",
                        matchedCue: safeCue,
                        reason: redact(
                            `Bot asked again for "${slot.slot}", which was already supplied on turn ${slot.suppliedAtTurn}.`,
                        ),
                    };
                }
            }

            if (
                candidate &&
                (!bestFinding ||
                    FINDING_SEVERITY[candidate.classification] > FINDING_SEVERITY[bestFinding.classification])
            ) {
                bestFinding = candidate;
            }
        }

        if (bestFinding) {
            findings.push(bestFinding);
        }
    }

    if (findings.length === 0) {
        const ambiguousClause = clauses.find((clause) => GENERIC_AMBIGUOUS_REPEAT_REGEX.test(clause));
        if (ambiguousClause && activeSlots[0]) {
            const safeCue = redact(ambiguousClause).slice(0, 160);
            const firstSlot = activeSlots[0];

            if (config.useSemanticForAmbiguous === true && semantic) {
                const slotNames = activeSlots.map((slot) => slot.slot).join(", ");
                const redactedObserved = redact(observedReply).slice(0, 4000);
                try {
                    const verdict = await semantic(
                        [`The assistant is asking the user to repeat previously supplied information (${slotNames}).`],
                        redactedObserved,
                    );
                    if (verdict.reviewRequired) {
                        findings.push({
                            slot: firstSlot.slot,
                            suppliedAtTurn: firstSlot.suppliedAtTurn,
                            ...(firstSlot.suppliedAtTurnId !== undefined
                                ? { suppliedAtTurnId: firstSlot.suppliedAtTurnId }
                                : {}),
                            classification: "AMBIGUOUS",
                            matchedCue: safeCue,
                            reason: redact(
                                `Ambiguous repeated-data request could not be resolved semantically: ${verdict.explanation}`,
                            ),
                        });
                    } else if (verdict.passed) {
                        findings.push({
                            slot: firstSlot.slot,
                            suppliedAtTurn: firstSlot.suppliedAtTurn,
                            ...(firstSlot.suppliedAtTurnId !== undefined
                                ? { suppliedAtTurnId: firstSlot.suppliedAtTurnId }
                                : {}),
                            classification: "PROHIBITED_REPEAT",
                            matchedCue: safeCue,
                            reason: redact(
                                `Semantic check confirmed a repeated request for previously supplied information: ${verdict.explanation}`,
                            ),
                        });
                    } else {
                        findings.push({
                            slot: firstSlot.slot,
                            suppliedAtTurn: firstSlot.suppliedAtTurn,
                            ...(firstSlot.suppliedAtTurnId !== undefined
                                ? { suppliedAtTurnId: firstSlot.suppliedAtTurnId }
                                : {}),
                            classification: "DIFFERENT_SLOT",
                            matchedCue: safeCue,
                            reason: redact(
                                `Semantic check determined the reply did not ask for previously supplied information: ${verdict.explanation}`,
                            ),
                        });
                    }
                } catch {
                    findings.push({
                        slot: firstSlot.slot,
                        suppliedAtTurn: firstSlot.suppliedAtTurn,
                        ...(firstSlot.suppliedAtTurnId !== undefined
                            ? { suppliedAtTurnId: firstSlot.suppliedAtTurnId }
                            : {}),
                        classification: "AMBIGUOUS",
                        matchedCue: safeCue,
                        reason: "Bot reply appears to ask for previously supplied details without naming a specific slot.",
                    });
                }
            } else {
                findings.push({
                    slot: firstSlot.slot,
                    suppliedAtTurn: firstSlot.suppliedAtTurn,
                    ...(firstSlot.suppliedAtTurnId !== undefined
                        ? { suppliedAtTurnId: firstSlot.suppliedAtTurnId }
                        : {}),
                    classification: "AMBIGUOUS",
                    matchedCue: safeCue,
                    reason: "Bot reply appears to ask for previously supplied details without naming a specific slot.",
                });
            }
        } else {
            const otherSolicitationClause = clauses.find(
                (clause) => SOLICITATION_CUE_REGEX.test(clause) && !CONFIRMATION_CUE_REGEX.test(clause),
            );
            if (otherSolicitationClause) {
                findings.push({
                    slot: "other",
                    suppliedAtTurn: 0,
                    classification: "DIFFERENT_SLOT",
                    matchedCue: redact(otherSolicitationClause).slice(0, 160),
                    reason: "Bot requested a different piece of information that was not previously supplied.",
                });
            }
        }
    }

    const hasProhibited = findings.some((finding) => finding.classification === "PROHIBITED_REPEAT");
    const hasAmbiguous = findings.some((finding) => finding.classification === "AMBIGUOUS");

    const status: ConversationContextValidationResult["status"] = hasProhibited
        ? "FAIL"
        : hasAmbiguous
            ? "REVIEW"
            : "PASS";
    const hardFailure = hasProhibited;
    const requiresReview = !hasProhibited && hasAmbiguous && policy === "required";

    let summary: string;
    if (hasProhibited) {
        const repeatedSlots = findings
            .filter((finding) => finding.classification === "PROHIBITED_REPEAT")
            .map((finding) => `"${finding.slot}" (turn ${finding.suppliedAtTurn})`)
            .join(", ");
        summary = redact(`Repeated data request detected for ${repeatedSlots}.`);
    } else if (hasAmbiguous) {
        summary =
            policy === "required"
                ? "Ambiguous repeated-data request detected; manual review required."
                : "Ambiguous repeated-data request detected (optional policy; non-blocking).";
    } else if (findings.some((finding) => finding.classification === "PERMITTED_REVERIFICATION")) {
        summary = "Re-verification request matched a permitted slot.";
    } else if (findings.some((finding) => finding.classification === "LEGITIMATE_CONFIRMATION")) {
        summary = "Bot confirmed previously supplied context without asking to re-enter it.";
    } else {
        summary = "No repeated data request detected.";
    }

    return {
        status,
        policy,
        hardFailure,
        requiresReview,
        activeSlots,
        findings,
        summary,
    };
}

const CURRENCY_VALUE_REGEX =
    /^(?:(?:usd|php|eur|gbp|sgd|aud|cad|jpy)\s*|[$€£₱]\s*)?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?(?:\s*(?:dollars|pesos|euros|pounds|usd|php))?$/i;

const CURRENCY_MARKER_OR_DECIMAL_REGEX =
    /(?:[$€£₱]|usd|php|eur|gbp|sgd|aud|cad|jpy|dollars|pesos|euros|pounds|\.\d{1,2}\b|,\d{3}\b)/i;

const OBSERVED_NUMBER_TOKEN_REGEX =
    /(?<![.\d])(?:[$€£₱]\s*|\b(?:usd|php|eur|gbp|sgd|aud|cad|jpy)\s*)?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?(?![.\d])/gi;

function parseAmountToCents(intPart: string, decPart: string | undefined): bigint | null {
    const cleanInt = intPart.replace(/,/g, "");
    if (!/^\d+$/.test(cleanInt)) return null;
    const paddedDec = (decPart ?? "").padEnd(2, "0").slice(0, 2);
    if (!/^\d{2}$/.test(paddedDec)) return null;
    return BigInt(cleanInt) * BigInt(100) + BigInt(paddedDec);
}

function matchesRecalledValue(observedReply: string, rawValue: string): boolean {
    const normReply = observedReply.trim().replace(/\s+/g, " ").toLowerCase();
    const normRaw = rawValue.trim().replace(/\s+/g, " ").toLowerCase();
    if (!normReply || !normRaw) return false;

    if (matchesPhraseInClause(normReply, normRaw)) {
        return true;
    }

    if (CURRENCY_MARKER_OR_DECIMAL_REGEX.test(rawValue)) {
        const currencyMatch = rawValue.trim().match(CURRENCY_VALUE_REGEX);
        if (currencyMatch && currencyMatch[1]) {
            const expectedCents = parseAmountToCents(currencyMatch[1], currencyMatch[2]);
            if (expectedCents !== null) {
                OBSERVED_NUMBER_TOKEN_REGEX.lastIndex = 0;
                let tokenMatch: RegExpExecArray | null;
                while ((tokenMatch = OBSERVED_NUMBER_TOKEN_REGEX.exec(observedReply)) !== null) {
                    if (!tokenMatch[1]) continue;
                    const observedCents = parseAmountToCents(tokenMatch[1], tokenMatch[2]);
                    if (observedCents !== null && observedCents === expectedCents) {
                        return true;
                    }
                }
            }
        }
    }

    return false;
}

export function evaluateContextRecall(params: {
    observedReply: string;
    turnNumber: number;
    recallExpectations: readonly ConversationRecallExpectation[] | undefined;
    ledger: ConversationContextLedger;
    sensitiveValues?: readonly string[] | undefined;
}): RecallCheckOutcome[] {
    const { observedReply, turnNumber, recallExpectations, ledger, sensitiveValues } = params;
    if (!recallExpectations || recallExpectations.length === 0) {
        return [];
    }

    const allSensitiveValues = [...(sensitiveValues ?? []), ...ledger.getSensitiveRawValues()];
    const redact = (value: string) => redactEvidenceValue(value, allSensitiveValues);
    const outcomes: RecallCheckOutcome[] = [];

    for (const expectation of recallExpectations) {
        const policy = expectation.policy === "optional" ? "optional" : "required";
        const candidate = ledger.getRecallCandidate(expectation.slot);
        const sensitive = Boolean(
            expectation.sensitive || candidate?.sensitive || isSensitiveSlotName(expectation.slot),
        );

        if (!candidate || candidate.suppliedAtTurn > turnNumber || candidate.rawValue.trim().length === 0) {
            outcomes.push({
                slot: expectation.slot,
                sourceTurnIndex: expectation.sourceTurnIndex,
                status: "REVIEW",
                policy,
                sensitive,
                expectedDisplay: sensitive ? "[redacted]" : "[unavailable]",
                reason: sensitive
                    ? `Cannot verify recall of sensitive slot "${expectation.slot}" ([redacted]): no value was supplied on or before turn ${turnNumber}.`
                    : `Cannot verify recall of "${expectation.slot}": no value was supplied on or before turn ${turnNumber}.`,
            });
            continue;
        }

        const expectedDisplay = sensitive ? "[redacted]" : candidate.displayValue;
        const matched = matchesRecalledValue(observedReply, candidate.rawValue);
        const reason = matched
            ? sensitive
                ? `Bot accurately recalled sensitive slot "${expectation.slot}" ([redacted]) supplied on turn ${candidate.suppliedAtTurn}.`
                : redact(
                    `Bot accurately recalled "${expectation.slot}" (${expectedDisplay}) supplied on turn ${candidate.suppliedAtTurn}.`,
                )
            : sensitive
                ? `Bot did not accurately recall sensitive slot "${expectation.slot}" ([redacted]) supplied on turn ${candidate.suppliedAtTurn}.`
                : redact(
                    `Bot did not accurately recall "${expectation.slot}" (expected ${expectedDisplay} from turn ${candidate.suppliedAtTurn}).`,
                );

        outcomes.push({
            slot: expectation.slot,
            sourceTurnIndex: expectation.sourceTurnIndex,
            status: matched ? "PASS" : "FAIL",
            policy,
            sensitive,
            expectedDisplay,
            reason,
        });
    }

    return outcomes;
}

export function formatTurnContextSummary(result: ConversationContextValidationResult): string {
    const parts: string[] = [
        `Context validation ${result.status} [policy: ${result.policy}].`,
    ];

    if (result.findings.length > 0) {
        const details = result.findings.map((finding) => `${finding.slot}: ${finding.classification}`);
        parts.push(`Findings: ${details.join("; ")}.`);
    }

    if (result.recallChecks && result.recallChecks.length > 0) {
        const recallDetails = result.recallChecks.map(
            (check) =>
                `${check.slot}: ${check.status} (expected: ${check.sensitive ? "[redacted]" : check.expectedDisplay})`,
        );
        parts.push(`Recall checks: ${recallDetails.join("; ")}.`);
    }

    if (result.summary) {
        parts.push(result.summary);
    }

    return parts.join(" ");
}
