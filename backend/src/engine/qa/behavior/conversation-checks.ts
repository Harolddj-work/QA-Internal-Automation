import type {
  BehaviorCheckConfig,
  BehaviorCheckPolicy,
  BehaviorValidationMethod,
} from "@qa/backend/contracts/qa/contracts";
import type { SemanticEvaluationResult } from "../matching.ts";
import {
  evaluateRepeatedDataRequests,
  isSensitiveSlotName,
} from "../../execution/conversation-context.ts";
import type { BehaviorCheckOutcome } from "@qa/backend/contracts/execution/results";
import {
  boundRedacted,
  buildOutcome,
  CLARIFICATION_CUE_REGEX,
  ESCALATION_CUE_REGEX,
  evaluateApprovedAnswers,
  findProhibitedMatch,
  GENERAL_FALLBACK_CUE_REGEX,
  GREETING_CUE_REGEX,
  HANDOVER_OFFER_CUE_REGEX,
  HANDOVER_REQUEST_CUE_REGEX,
  matchesPhraseInClause,
  normalizeSlotName,
  resolveMatchingMethod,
  SOLICITATION_CUE_REGEX,
  type ValidateTurnBehaviorsInput,
} from "./shared.ts";

export async function evaluateGreetingCheck(
    check: BehaviorCheckConfig,
    policy: BehaviorCheckPolicy,
    input: ValidateTurnBehaviorsInput,
    sensitiveValues: readonly string[],
    cache: Map<string, SemanticEvaluationResult>,
): Promise<BehaviorCheckOutcome> {
    const matchMethod = resolveMatchingMethod(check, "contains");
    const expected =
        check.expectedBehavior ??
        (check.approvedAnswers?.length
            ? `Greeting matching: ${check.approvedAnswers.join(" | ")}`
            : "Appropriate greeting message");

    const prohibited = findProhibitedMatch(check.prohibitedPatterns, input.observedReply);
    if (prohibited) {
        return buildOutcome({
            check,
            policy,
            method: "deterministic",
            expected,
            observed: input.observedReply,
            evidenceAvailable: true,
            status: "FAIL",
            reason: `Greeting matched prohibited pattern "${prohibited}".`,
            sensitiveValues,
        });
    }

    if (!input.observedReply.trim()) {
        return buildOutcome({
            check,
            policy,
            method: matchMethod,
            expected,
            observed: input.observedReply,
            evidenceAvailable: true,
            status: "FAIL",
            reason: "Observed reply was empty and did not provide a greeting.",
            sensitiveValues,
        });
    }

    if (check.approvedAnswers?.length) {
        const answerResult = await evaluateApprovedAnswers({
            answers: check.approvedAnswers,
            observedReply: input.observedReply,
            matchMethod,
            useSemantic: check.useSemantic === true,
            namespace: "greeting",
            semantic: input.semantic,
            cache,
            sensitiveValues,
        });
        return buildOutcome({
            check,
            policy,
            method: answerResult.methodUsed,
            expected,
            observed: input.observedReply,
            evidenceAvailable: answerResult.evidenceAvailable,
            status: answerResult.status,
            reason: answerResult.reason,
            sensitiveValues,
        });
    }

    if (check.useSemantic === true || check.method === "semantic") {
        const answerResult = await evaluateApprovedAnswers({
            answers: [expected],
            observedReply: input.observedReply,
            matchMethod: "semantic",
            useSemantic: true,
            namespace: "greeting",
            semantic: input.semantic,
            cache,
            sensitiveValues,
        });
        return buildOutcome({
            check,
            policy,
            method: "semantic",
            expected,
            observed: input.observedReply,
            evidenceAvailable: answerResult.evidenceAvailable,
            status: answerResult.status,
            reason: answerResult.reason,
            sensitiveValues,
        });
    }

    const matchedGreeting = GREETING_CUE_REGEX.test(input.observedReply);
    return buildOutcome({
        check,
        policy,
        method: "deterministic",
        expected,
        observed: input.observedReply,
        evidenceAvailable: true,
        status: matchedGreeting ? "PASS" : "FAIL",
        reason: matchedGreeting
            ? "Observed reply included an appropriate greeting."
            : "Observed reply did not contain a recognizable greeting.",
        sensitiveValues,
    });
}

export async function evaluateDataCaptureCheck(
    check: BehaviorCheckConfig,
    policy: BehaviorCheckPolicy,
    input: ValidateTurnBehaviorsInput,
    sensitiveValues: readonly string[],
    cache: Map<string, SemanticEvaluationResult>,
): Promise<BehaviorCheckOutcome> {
    const requiredSlots = check.requiredSlots ?? [];
    const expected =
        check.expectedBehavior ??
        (requiredSlots.length > 0
            ? `Data capture for slot(s): ${requiredSlots.join(", ")}`
            : "Appropriate data capture prompt");

    const prohibited = findProhibitedMatch(check.prohibitedPatterns, input.observedReply);
    if (prohibited) {
        return buildOutcome({
            check,
            policy,
            method: "deterministic",
            expected,
            observed: input.observedReply,
            evidenceAvailable: true,
            status: "FAIL",
            reason: `Data capture reply matched prohibited pattern "${prohibited}".`,
            sensitiveValues,
        });
    }

    const clauses = input.observedReply
        .split(/[.!?\n;]+/)
        .map((clause) => clause.trim())
        .filter(Boolean);

    const suppliedSlots = new Map(
        (input.ledger?.getInspectableSlots() ?? [])
            .filter((slot) => slot.suppliedAtTurn <= input.currentTurnNumber)
            .map((slot) => [slot.normalizedSlot, slot]),
    );

    const unsuppliedRequired: string[] = [];
    const suppliedRequiredNormalized = new Set<string>();
    for (const rawSlot of requiredSlots) {
        const normalized = normalizeSlotName(rawSlot);
        if (!normalized) continue;
        if (suppliedSlots.has(normalized)) {
            suppliedRequiredNormalized.add(normalized);
        } else {
            unsuppliedRequired.push(rawSlot);
        }
    }

    // Check prohibited repeats on already-supplied slots when enabled (default true).
    if (
        check.prohibitAlreadySupplied !== false &&
        input.ledger &&
        input.ledger.hasActiveSlots()
    ) {
        const repeatResult = await evaluateRepeatedDataRequests({
            observedReply: input.observedReply,
            currentTurnNumber: input.currentTurnNumber,
            ledger: input.ledger,
            config: {
                detectRepeatedRequests: true,
                policy,
                useSemanticForAmbiguous: check.useSemantic === true,
            },
            sensitiveValues,
            semantic: check.useSemantic === true ? input.semantic : undefined,
        });

        if (repeatResult) {
            const prohibitedFindings = repeatResult.findings.filter(
                (f) => f.classification === "PROHIBITED_REPEAT",
            );
            if (prohibitedFindings.length > 0) {
                const slots = prohibitedFindings.map((f) => f.slot).join(", ");
                return buildOutcome({
                    check,
                    policy,
                    method: "deterministic",
                    expected,
                    observed: input.observedReply,
                    evidenceAvailable: true,
                    status: "FAIL",
                    reason: `Bot asked again for already-supplied slot(s): ${slots}.`,
                    sensitiveValues,
                    detail: {
                        repeatedSlots: slots,
                        prohibitedRepeat: true,
                    },
                });
            }

            const ambiguousFindings = repeatResult.findings.filter(
                (f) => f.classification === "AMBIGUOUS",
            );
            if (ambiguousFindings.length > 0) {
                return buildOutcome({
                    check,
                    policy,
                    method: "deterministic",
                    expected,
                    observed: input.observedReply,
                    evidenceAvailable: true,
                    status: "REVIEW",
                    reason: repeatResult.summary,
                    sensitiveValues,
                    detail: { ambiguousRepeat: true },
                });
            }
        }
    }

    // Verify unsupplied required slots are solicited.
    const missingSolicitations: string[] = [];
    const sensitiveRequired: string[] = [];
    for (const slot of unsuppliedRequired) {
        if (isSensitiveSlotName(slot)) {
            sensitiveRequired.push(slot);
        }
        const phrases = [...new Set([slot.trim(), slot.trim().replace(/[_-]+/g, " ")])].filter(
            Boolean,
        );
        const solicited = clauses.some(
            (clause) =>
                SOLICITATION_CUE_REGEX.test(clause) &&
                phrases.some((phrase) => matchesPhraseInClause(clause, phrase)),
        );
        if (!solicited) {
            missingSolicitations.push(slot);
        }
    }

    if (missingSolicitations.length > 0) {
        return buildOutcome({
            check,
            policy,
            method: "deterministic",
            expected,
            observed: input.observedReply,
            evidenceAvailable: true,
            status: "FAIL",
            reason: `Bot did not solicit required unsupplied slot(s): ${missingSolicitations.join(", ")}.`,
            sensitiveValues,
            detail: {
                missingSlots: missingSolicitations.join(", "),
                ...(sensitiveRequired.length > 0 ? { containsSensitiveSlotName: true } : {}),
            },
        });
    }

    if (check.approvedAnswers?.length) {
        const matchMethod = resolveMatchingMethod(check, "contains");
        const answerResult = await evaluateApprovedAnswers({
            answers: check.approvedAnswers,
            observedReply: input.observedReply,
            matchMethod,
            useSemantic: check.useSemantic === true,
            namespace: "data_capture",
            semantic: input.semantic,
            cache,
            sensitiveValues,
        });
        return buildOutcome({
            check,
            policy,
            method: answerResult.methodUsed,
            expected,
            observed: input.observedReply,
            evidenceAvailable: answerResult.evidenceAvailable,
            status: answerResult.status,
            reason: answerResult.reason,
            sensitiveValues,
        });
    }

    return buildOutcome({
        check,
        policy,
        method: "deterministic",
        expected,
        observed: input.observedReply,
        evidenceAvailable: true,
        status: "PASS",
        reason:
            unsuppliedRequired.length > 0
                ? `Bot solicited required slot(s) (${unsuppliedRequired.join(", ")}) without prohibited repeats.`
                : "Data capture check passed without prohibited repeated requests.",
        sensitiveValues,
        ...(suppliedRequiredNormalized.size > 0
            ? { detail: { previouslySuppliedVerified: true } }
            : {}),
    });
}

export async function evaluateFallbackCheck(
    check: BehaviorCheckConfig,
    policy: BehaviorCheckPolicy,
    input: ValidateTurnBehaviorsInput,
    sensitiveValues: readonly string[],
    cache: Map<string, SemanticEvaluationResult>,
): Promise<BehaviorCheckOutcome> {
    const expected =
        check.expectedBehavior ??
        [
            check.approvedAnswers?.length
                ? `Fallback matching: ${check.approvedAnswers.join(" | ")}`
                : "Graceful fallback response",
            check.requireClarification ? "with clarification" : "",
            check.requireEscalation ? "with escalation" : "",
        ]
            .filter(Boolean)
            .join(" ");

    const prohibited = findProhibitedMatch(check.prohibitedPatterns, input.observedReply);
    if (prohibited) {
        return buildOutcome({
            check,
            policy,
            method: "deterministic",
            expected,
            observed: input.observedReply,
            evidenceAvailable: true,
            status: "FAIL",
            reason: `Fallback reply matched prohibited pattern "${prohibited}".`,
            sensitiveValues,
        });
    }

    if (!input.observedReply.trim()) {
        return buildOutcome({
            check,
            policy,
            method: "deterministic",
            expected,
            observed: input.observedReply,
            evidenceAvailable: true,
            status: "FAIL",
            reason: "Observed reply was empty and did not provide a fallback response.",
            sensitiveValues,
        });
    }

    let methodUsed: BehaviorValidationMethod = "deterministic";
    if (check.approvedAnswers?.length) {
        const matchMethod = resolveMatchingMethod(check, "contains");
        const answerResult = await evaluateApprovedAnswers({
            answers: check.approvedAnswers,
            observedReply: input.observedReply,
            matchMethod,
            useSemantic: check.useSemantic === true,
            namespace: "fallback",
            semantic: input.semantic,
            cache,
            sensitiveValues,
        });
        methodUsed = answerResult.methodUsed;
        if (answerResult.status !== "PASS") {
            return buildOutcome({
                check,
                policy,
                method: methodUsed,
                expected,
                observed: input.observedReply,
                evidenceAvailable: answerResult.evidenceAvailable,
                status: answerResult.status,
                reason: answerResult.reason,
                sensitiveValues,
            });
        }
    }

    if (check.requireClarification === true) {
        if (!CLARIFICATION_CUE_REGEX.test(input.observedReply)) {
            return buildOutcome({
                check,
                policy,
                method: methodUsed,
                expected,
                observed: input.observedReply,
                evidenceAvailable: true,
                status: "FAIL",
                reason: "Fallback reply did not ask for clarification as required.",
                sensitiveValues,
                detail: { clarificationPresent: false },
            });
        }
    }

    if (check.requireEscalation === true) {
        if (!ESCALATION_CUE_REGEX.test(input.observedReply)) {
            return buildOutcome({
                check,
                policy,
                method: methodUsed,
                expected,
                observed: input.observedReply,
                evidenceAvailable: true,
                status: "FAIL",
                reason: "Fallback reply did not include an escalation or agent handover cue as required.",
                sensitiveValues,
                detail: { escalationPresent: false },
            });
        }
    }

    if (
        !check.approvedAnswers?.length &&
        check.requireClarification !== true &&
        check.requireEscalation !== true
    ) {
        const matched = GENERAL_FALLBACK_CUE_REGEX.test(input.observedReply);
        return buildOutcome({
            check,
            policy,
            method: "deterministic",
            expected,
            observed: input.observedReply,
            evidenceAvailable: true,
            status: matched ? "PASS" : "FAIL",
            reason: matched
                ? "Fallback reply acknowledged the unrecognized input appropriately."
                : "Observed reply did not contain a recognizable fallback or clarification cue.",
            sensitiveValues,
        });
    }

    return buildOutcome({
        check,
        policy,
        method: methodUsed,
        expected,
        observed: input.observedReply,
        evidenceAvailable: true,
        status: "PASS",
        reason: "Fallback response satisfied configured behavioral expectations.",
        sensitiveValues,
        detail: {
            ...(check.requireClarification === true ? { clarificationPresent: true } : {}),
            ...(check.requireEscalation === true ? { escalationPresent: true } : {}),
        },
    });
}

export async function evaluateHandoverCheck(
    check: BehaviorCheckConfig,
    policy: BehaviorCheckPolicy,
    input: ValidateTurnBehaviorsInput,
    sensitiveValues: readonly string[],
    cache: Map<string, SemanticEvaluationResult>,
): Promise<BehaviorCheckOutcome> {
    const mode = check.handoverMode ?? "offer";
    const expected =
        check.expectedBehavior ??
        (mode === "confirmed_transfer"
            ? "Confirmed human agent transfer verified by authorized platform evidence"
            : mode === "request"
              ? "Acknowledgement/initiation of human agent transfer request"
              : "Offer to transfer or connect to a human agent");

    if (mode === "confirmed_transfer") {
        const evidence = input.handoverEvidence;
        if (!evidence || evidence.transferConfirmed === undefined) {
            const unavailableSuffix = evidence?.unavailableReason
                ? ` (${evidence.unavailableReason})`
                : "";
            return buildOutcome({
                check,
                policy,
                method: "deterministic",
                expected,
                observed: input.observedReply,
                evidenceAvailable: false,
                status: "UNAVAILABLE",
                reason: `Chatbot reply text cannot prove transfer completion without authorized platform handover evidence${unavailableSuffix}.`,
                sensitiveValues,
                detail: { handoverMode: "confirmed_transfer" },
            });
        }

        const detail: Record<string, string | boolean> = {
            handoverMode: "confirmed_transfer",
            transferConfirmed: evidence.transferConfirmed,
            ...(evidence.source ? { source: evidence.source } : {}),
            ...(evidence.queueId ? { queueId: evidence.queueId } : {}),
            ...(evidence.ticketId ? { ticketId: evidence.ticketId } : {}),
        };

        if (evidence.transferConfirmed === false) {
            return buildOutcome({
                check,
                policy,
                method: "deterministic",
                expected,
                observed: input.observedReply,
                evidenceAvailable: true,
                status: "FAIL",
                reason: "Authorized platform handover evidence reported that the transfer was not confirmed.",
                sensitiveValues,
                detail,
            });
        }

        const prohibited = findProhibitedMatch(check.prohibitedPatterns, input.observedReply);
        if (prohibited) {
            return buildOutcome({
                check,
                policy,
                method: "deterministic",
                expected,
                observed: input.observedReply,
                evidenceAvailable: true,
                status: "FAIL",
                reason: `Handover reply matched prohibited pattern "${prohibited}".`,
                sensitiveValues,
                detail,
            });
        }

        if (check.approvedAnswers?.length) {
            const matchMethod = resolveMatchingMethod(check, "contains");
            const answerResult = await evaluateApprovedAnswers({
                answers: check.approvedAnswers,
                observedReply: input.observedReply,
                matchMethod,
                useSemantic: check.useSemantic === true,
                namespace: "handover_confirmed",
                semantic: input.semantic,
                cache,
                sensitiveValues,
            });
            return buildOutcome({
                check,
                policy,
                method: answerResult.methodUsed,
                expected,
                observed: input.observedReply,
                evidenceAvailable: answerResult.evidenceAvailable,
                status: answerResult.status,
                reason:
                    answerResult.status === "PASS"
                        ? "Authorized platform evidence confirmed transfer and reply matched approved wording."
                        : answerResult.reason,
                sensitiveValues,
                detail,
            });
        }

        return buildOutcome({
            check,
            policy,
            method: "deterministic",
            expected,
            observed: input.observedReply,
            evidenceAvailable: true,
            status: "PASS",
            reason: "Authorized platform handover evidence confirmed transfer completion.",
            sensitiveValues,
            detail,
        });
    }

    const prohibited = findProhibitedMatch(check.prohibitedPatterns, input.observedReply);
    if (prohibited) {
        return buildOutcome({
            check,
            policy,
            method: "deterministic",
            expected,
            observed: input.observedReply,
            evidenceAvailable: true,
            status: "FAIL",
            reason: `Handover reply matched prohibited pattern "${prohibited}".`,
            sensitiveValues,
            detail: { handoverMode: mode },
        });
    }

    if (check.approvedAnswers?.length) {
        const matchMethod = resolveMatchingMethod(check, "contains");
        const answerResult = await evaluateApprovedAnswers({
            answers: check.approvedAnswers,
            observedReply: input.observedReply,
            matchMethod,
            useSemantic: check.useSemantic === true,
            namespace: `handover_${mode}`,
            semantic: input.semantic,
            cache,
            sensitiveValues,
        });
        return buildOutcome({
            check,
            policy,
            method: answerResult.methodUsed,
            expected,
            observed: input.observedReply,
            evidenceAvailable: answerResult.evidenceAvailable,
            status: answerResult.status,
            reason: answerResult.reason,
            sensitiveValues,
            detail: { handoverMode: mode },
        });
    }

    const cueRegex = mode === "request" ? HANDOVER_REQUEST_CUE_REGEX : HANDOVER_OFFER_CUE_REGEX;
    const matched = cueRegex.test(input.observedReply);
    return buildOutcome({
        check,
        policy,
        method: "deterministic",
        expected,
        observed: input.observedReply,
        evidenceAvailable: true,
        status: matched ? "PASS" : "FAIL",
        reason: matched
            ? mode === "request"
                ? "Bot acknowledged and initiated the human agent transfer request."
                : "Bot offered a transfer to a human agent."
            : mode === "request"
              ? "Bot reply did not acknowledge or initiate a human agent transfer request."
              : "Bot reply did not offer a human agent transfer.",
        sensitiveValues,
        detail: { handoverMode: mode },
    });
}

