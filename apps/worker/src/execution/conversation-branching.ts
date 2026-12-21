import {
    conversationBranchEndTarget,
    maxExecutedConversationTurns,
    type BrowserConversation,
    type ConversationBranchRule,
    type ConversationTurn,
    type NluValidationResult,
} from "../qa/contracts.ts";
import { evaluateMatchDetailed } from "../qa/matching.ts";
import type { ConversationBranchOutcome, ConversationExecutionTrace } from "./results.ts";

const TURN_ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;

function normalizeIntentName(value: string): string {
    return value.trim().toLowerCase().replace(/[\s-]+/g, "_");
}

export function hasBranchingConfiguration(conversation: BrowserConversation): boolean {
    if (typeof conversation.startTurnId === "string" && conversation.startTurnId.trim().length > 0) {
        return true;
    }
    return conversation.turns.some(
        (turn) =>
            (Array.isArray(turn.branches) && turn.branches.length > 0) ||
            (typeof turn.defaultNextTurnId === "string" && turn.defaultNextTurnId.trim().length > 0),
    );
}

export function validateConversationGraph(conversation: BrowserConversation): string[] {
    const errors: string[] = [];

    if (!Array.isArray(conversation.turns) || conversation.turns.length === 0) {
        errors.push("Conversation must include at least one turn.");
        return errors;
    }

    const seenIds = new Set<string>();
    for (const [index, turn] of conversation.turns.entries()) {
        if (turn.id !== undefined) {
            if (!TURN_ID_PATTERN.test(turn.id)) {
                errors.push(`Turn ${index + 1} has an invalid turn ID "${turn.id}".`);
            } else if (seenIds.has(turn.id)) {
                errors.push(`Duplicate turn ID "${turn.id}" found on turn ${index + 1}.`);
            } else {
                seenIds.add(turn.id);
            }
        }
    }

    if (conversation.startTurnId !== undefined) {
        if (!TURN_ID_PATTERN.test(conversation.startTurnId) || !seenIds.has(conversation.startTurnId)) {
            errors.push(`startTurnId "${conversation.startTurnId}" does not match any turn ID.`);
        }
    }

    if (conversation.maxExecutedTurns !== undefined) {
        if (
            !Number.isInteger(conversation.maxExecutedTurns) ||
            conversation.maxExecutedTurns < 1 ||
            conversation.maxExecutedTurns > maxExecutedConversationTurns
        ) {
            errors.push(`maxExecutedTurns must be an integer between 1 and ${maxExecutedConversationTurns}.`);
        }
    }

    const isValidTarget = (target: string): boolean =>
        target === conversationBranchEndTarget || seenIds.has(target);

    for (const [index, turn] of conversation.turns.entries()) {
        const turnLabel = turn.id ? `Turn "${turn.id}"` : `Turn ${index + 1}`;

        if (turn.defaultNextTurnId !== undefined && !isValidTarget(turn.defaultNextTurnId)) {
            errors.push(`${turnLabel} has an invalid defaultNextTurnId "${turn.defaultNextTurnId}".`);
        }

        const branches = turn.branches ?? [];
        for (const [ruleIndex, rule] of branches.entries()) {
            const ruleLabel = rule.id?.trim() ? `rule "${rule.id}"` : `rule ${ruleIndex + 1}`;

            if (!isValidTarget(rule.nextTurnId)) {
                errors.push(`${turnLabel} ${ruleLabel} has an invalid nextTurnId "${rule.nextTurnId}".`);
            }

            const hasReplyMatch = rule.when.replyMatch !== undefined;
            const hasNluIntent = typeof rule.when.nluIntent === "string" && rule.when.nluIntent.trim().length > 0;

            if (!hasReplyMatch && !hasNluIntent) {
                errors.push(`${turnLabel} ${ruleLabel} must define a replyMatch and/or non-empty nluIntent condition.`);
            }

            if (rule.when.nluIntent !== undefined && !hasNluIntent) {
                errors.push(`${turnLabel} ${ruleLabel} has an empty nluIntent condition.`);
            }

            if (rule.when.replyMatch) {
                const { method, expected } = rule.when.replyMatch;
                if (typeof expected !== "string" || expected.length === 0) {
                    errors.push(`${turnLabel} ${ruleLabel} has an empty replyMatch.expected value.`);
                } else if (method === "regex") {
                    if (expected.length > 300) {
                        errors.push(`${turnLabel} ${ruleLabel} regex pattern exceeds maximum length of 300 characters.`);
                    } else {
                        try {
                            new RegExp(expected, "u");
                        } catch {
                            errors.push(`${turnLabel} ${ruleLabel} has an invalid regular expression pattern.`);
                        }
                    }
                }
            }
        }

        if (turn.id && turn.defaultNextTurnId === turn.id) {
            const hasExitBranch = branches.some((rule) => rule.nextTurnId !== turn.id);
            if (!hasExitBranch) {
                errors.push(`${turnLabel} forms an unconditional self-loop (defaultNextTurnId targets itself with no exit branch).`);
            }
        }
    }

    return errors;
}

export function resolveInitialTurnIndex(conversation: BrowserConversation): number {
    if (conversation.startTurnId) {
        const index = conversation.turns.findIndex((turn) => turn.id === conversation.startTurnId);
        if (index >= 0) {
            return index;
        }
    }
    return 0;
}

interface MatchedRuleEntry {
    rule: ConversationBranchRule;
    ruleId: string;
    declarationIndex: number;
}

function matchesBranchRule(
    rule: ConversationBranchRule,
    observedReply: string,
    nluValidation: NluValidationResult | undefined,
): boolean {
    const hasReplyMatch = rule.when.replyMatch !== undefined;
    const hasNluIntent = typeof rule.when.nluIntent === "string" && rule.when.nluIntent.trim().length > 0;

    if (!hasReplyMatch && !hasNluIntent) {
        return false;
    }

    if (rule.when.replyMatch) {
        try {
            const evaluation = evaluateMatchDetailed(
                observedReply,
                rule.when.replyMatch.expected,
                rule.when.replyMatch.method,
            );
            if (!evaluation.passed) {
                return false;
            }
        } catch {
            return false;
        }
    }

    if (hasNluIntent && rule.when.nluIntent) {
        if (
            nluValidation?.metadataAvailable !== true ||
            typeof nluValidation.observedIntent !== "string" ||
            nluValidation.observedIntent.trim().length === 0
        ) {
            return false;
        }
        if (normalizeIntentName(nluValidation.observedIntent) !== normalizeIntentName(rule.when.nluIntent)) {
            return false;
        }
    }

    return true;
}

export interface EvaluateTurnBranchTransitionInput {
    turn: ConversationTurn;
    turnIndex: number;
    allTurns: readonly ConversationTurn[];
    observedReply: string;
    nluValidation?: NluValidationResult | undefined;
    executedCount: number;
    maxExecutedTurns: number;
    branchingConfigured?: boolean | undefined;
}

export interface EvaluateTurnBranchTransitionResult {
    nextTurnIndex: number | null;
    decision?: ConversationBranchOutcome | undefined;
    statusOverride?: "FAIL" | "REVIEW" | undefined;
    terminatedReason?: ConversationExecutionTrace["terminatedReason"] | undefined;
}

function applyLoopBound(
    nextTurnIndex: number | null,
    executedCount: number,
    maxExecutedTurns: number,
    decision: ConversationBranchOutcome,
    terminatedReason?: ConversationExecutionTrace["terminatedReason"],
): EvaluateTurnBranchTransitionResult {
    if (nextTurnIndex !== null && executedCount >= maxExecutedTurns) {
        return {
            nextTurnIndex: null,
            decision: {
                ...decision,
                terminated: true,
                reason: `${decision.reason} Stopped because maxExecutedTurns (${maxExecutedTurns}) was reached.`,
            },
            statusOverride: "FAIL",
            terminatedReason: "loop_limit",
        };
    }

    return {
        nextTurnIndex,
        decision,
        ...(terminatedReason ? { terminatedReason } : {}),
    };
}

export function evaluateTurnBranchTransition(
    input: EvaluateTurnBranchTransitionInput,
): EvaluateTurnBranchTransitionResult {
    const { turn, turnIndex, allTurns, observedReply, nluValidation, executedCount, maxExecutedTurns } = input;
    const branches = turn.branches ?? [];
    const hasTurnBranchConfig = branches.length > 0 || turn.defaultNextTurnId !== undefined;

    if (!hasTurnBranchConfig) {
        const hasNext = turnIndex + 1 < allTurns.length;
        if (hasNext && executedCount >= maxExecutedTurns) {
            const nextTurn = allTurns[turnIndex + 1];
            const nextId = nextTurn?.id ?? `turn-${turnIndex + 2}`;
            return {
                nextTurnIndex: null,
                decision: {
                    destinationTurnId: nextId,
                    terminated: true,
                    usedDefault: true,
                    ambiguous: false,
                    reason: `Sequential transition to "${nextId}" stopped because maxExecutedTurns (${maxExecutedTurns}) was reached.`,
                },
                statusOverride: "FAIL",
                terminatedReason: "loop_limit",
            };
        }
        return {
            nextTurnIndex: hasNext ? turnIndex + 1 : null,
            ...(hasNext ? {} : { terminatedReason: "completed" as const }),
        };
    }

    const matched: MatchedRuleEntry[] = [];
    for (const [declarationIndex, rule] of branches.entries()) {
        if (matchesBranchRule(rule, observedReply, nluValidation)) {
            const ruleId = rule.id?.trim() || `rule-${declarationIndex + 1}`;
            matched.push({ rule, ruleId, declarationIndex });
        }
    }

    const resolveTargetIndex = (targetId: string): number =>
        allTurns.findIndex((candidate) => candidate.id === targetId);

    if (matched.length === 0) {
        if (turn.defaultNextTurnId === conversationBranchEndTarget) {
            return {
                nextTurnIndex: null,
                decision: {
                    destinationTurnId: conversationBranchEndTarget,
                    terminated: true,
                    usedDefault: true,
                    ambiguous: false,
                    reason: "No branch rule matched; terminated via defaultNextTurnId (__END__).",
                },
                terminatedReason: "explicit_end",
            };
        }

        if (turn.defaultNextTurnId !== undefined) {
            const targetIndex = resolveTargetIndex(turn.defaultNextTurnId);
            if (targetIndex < 0) {
                return {
                    nextTurnIndex: null,
                    decision: {
                        destinationTurnId: turn.defaultNextTurnId,
                        terminated: true,
                        usedDefault: true,
                        ambiguous: false,
                        reason: `Default branch destination "${turn.defaultNextTurnId}" does not match any turn ID.`,
                    },
                    statusOverride: "FAIL",
                    terminatedReason: "branch_error",
                };
            }
            return applyLoopBound(targetIndex, executedCount, maxExecutedTurns, {
                destinationTurnId: turn.defaultNextTurnId,
                terminated: false,
                usedDefault: true,
                ambiguous: false,
                reason: `No branch rule matched; routed to default target "${turn.defaultNextTurnId}".`,
            });
        }

        if (turnIndex + 1 < allTurns.length) {
            const nextTurn = allTurns[turnIndex + 1];
            const nextId = nextTurn?.id ?? `turn-${turnIndex + 2}`;
            return applyLoopBound(turnIndex + 1, executedCount, maxExecutedTurns, {
                destinationTurnId: nextId,
                terminated: false,
                usedDefault: true,
                ambiguous: false,
                reason: `No branch rule matched; continued sequentially to "${nextId}".`,
            });
        }

        return {
            nextTurnIndex: null,
            decision: {
                destinationTurnId: null,
                terminated: true,
                usedDefault: true,
                ambiguous: false,
                reason: "No branch rule matched; conversation reached the final turn and completed.",
            },
            terminatedReason: "completed",
        };
    }

    if (matched.length === 1) {
        const winner = matched[0]!;
        if (winner.rule.nextTurnId === conversationBranchEndTarget) {
            return {
                nextTurnIndex: null,
                decision: {
                    matchedRuleId: winner.ruleId,
                    destinationTurnId: conversationBranchEndTarget,
                    terminated: true,
                    usedDefault: false,
                    ambiguous: false,
                    matchedRuleIds: [winner.ruleId],
                    reason: `Matched branch rule "${winner.ruleId}"; terminated via __END__.`,
                },
                terminatedReason: "explicit_end",
            };
        }

        const targetIndex = resolveTargetIndex(winner.rule.nextTurnId);
        if (targetIndex < 0) {
            return {
                nextTurnIndex: null,
                decision: {
                    matchedRuleId: winner.ruleId,
                    destinationTurnId: winner.rule.nextTurnId,
                    terminated: true,
                    usedDefault: false,
                    ambiguous: false,
                    matchedRuleIds: [winner.ruleId],
                    reason: `Branch rule "${winner.ruleId}" destination "${winner.rule.nextTurnId}" does not match any turn ID.`,
                },
                statusOverride: "FAIL",
                terminatedReason: "branch_error",
            };
        }

        return applyLoopBound(targetIndex, executedCount, maxExecutedTurns, {
            matchedRuleId: winner.ruleId,
            destinationTurnId: winner.rule.nextTurnId,
            terminated: false,
            usedDefault: false,
            ambiguous: false,
            matchedRuleIds: [winner.ruleId],
            reason: `Matched branch rule "${winner.ruleId}"; routed to "${winner.rule.nextTurnId}".`,
        });
    }

    // 2+ matches
    const policy = turn.branchAmbiguityPolicy ?? "review";
    const matchedRuleIds = matched.map((entry) => entry.ruleId);

    if (policy === "priority") {
        const sorted = [...matched].sort(
            (a, b) => (a.rule.priority ?? 0) - (b.rule.priority ?? 0) || a.declarationIndex - b.declarationIndex,
        );
        const winner = sorted[0]!;

        if (winner.rule.nextTurnId === conversationBranchEndTarget) {
            return {
                nextTurnIndex: null,
                decision: {
                    matchedRuleId: winner.ruleId,
                    destinationTurnId: conversationBranchEndTarget,
                    terminated: true,
                    usedDefault: false,
                    ambiguous: false,
                    matchedRuleIds,
                    reason: `Multiple branch rules matched (${matchedRuleIds.join(", ")}); resolved by priority to "${winner.ruleId}" and terminated via __END__.`,
                },
                terminatedReason: "explicit_end",
            };
        }

        const targetIndex = resolveTargetIndex(winner.rule.nextTurnId);
        if (targetIndex < 0) {
            return {
                nextTurnIndex: null,
                decision: {
                    matchedRuleId: winner.ruleId,
                    destinationTurnId: winner.rule.nextTurnId,
                    terminated: true,
                    usedDefault: false,
                    ambiguous: false,
                    matchedRuleIds,
                    reason: `Priority-selected rule "${winner.ruleId}" destination "${winner.rule.nextTurnId}" does not match any turn ID.`,
                },
                statusOverride: "FAIL",
                terminatedReason: "branch_error",
            };
        }

        return applyLoopBound(targetIndex, executedCount, maxExecutedTurns, {
            matchedRuleId: winner.ruleId,
            destinationTurnId: winner.rule.nextTurnId,
            terminated: false,
            usedDefault: false,
            ambiguous: false,
            matchedRuleIds,
            reason: `Multiple branch rules matched (${matchedRuleIds.join(", ")}); resolved by priority to "${winner.ruleId}" -> "${winner.rule.nextTurnId}".`,
        });
    }

    if (policy === "fail") {
        return {
            nextTurnIndex: null,
            decision: {
                destinationTurnId: null,
                terminated: true,
                usedDefault: false,
                ambiguous: true,
                matchedRuleIds,
                reason: `Ambiguous branch transition: multiple rules matched (${matchedRuleIds.join(", ")}) with policy "fail".`,
            },
            statusOverride: "FAIL",
            terminatedReason: "branch_error",
        };
    }

    return {
        nextTurnIndex: null,
        decision: {
            destinationTurnId: null,
            terminated: true,
            usedDefault: false,
            ambiguous: true,
            matchedRuleIds,
            reason: `Ambiguous branch transition: multiple rules matched (${matchedRuleIds.join(", ")}) with policy "review". Manual review required.`,
        },
        statusOverride: "REVIEW",
        terminatedReason: "branch_error",
    };
}

export function formatTurnBranchSummary(decision: ConversationBranchOutcome): string {
    if (decision.ambiguous) {
        const rules = decision.matchedRuleIds?.length ? ` (matched: ${decision.matchedRuleIds.join(", ")})` : "";
        return `Branch decision AMBIGUOUS${rules}. ${decision.reason}`;
    }

    const tags: string[] = [];
    if (decision.matchedRuleId) tags.push(`rule: ${decision.matchedRuleId}`);
    if (decision.usedDefault) tags.push("default");
    const tagText = tags.length > 0 ? ` [${tags.join(", ")}]` : "";

    if (decision.terminated) {
        return `Branch decision TERMINATED${tagText}. ${decision.reason}`;
    }

    return `Branch decision -> ${decision.destinationTurnId ?? "next"}${tagText}. ${decision.reason}`;
}
