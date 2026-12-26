import type { FrameLocator, Page } from "playwright";
import {
    maxExecutedConversationTurns,
    type BehaviorCheckConfig,
    type BrowserConversation,
    type ConversationContextValidationConfig,
    type ConversationTurn,
    type HandoverPlatformEvidence,
    type IntentAlignmentResult,
    type NluCaptureSourceConfig,
    type NluValidationResult,
    type PlatformNluSnapshot,
} from "../qa/contracts.ts";
import {
    formatTurnBehaviorSummary,
    hasBehaviorConfiguration,
    validateTurnBehaviors,
} from "../qa/behavior-validation.ts";
import {
    createIntentAlignmentEvaluator,
    formatTurnIntentAlignmentSummary,
    type IntentAlignmentEvaluator,
    type IntentAlignmentSemanticEvidence,
} from "../qa/intent-alignment.ts";
import { evaluateMatchDetailed, type SemanticEvaluator } from "../qa/matching.ts";
import { hasNluExpectation, mapNluOutcomeToExecutionVerdict, validateTurnNlu } from "../qa/nlu-validation.ts";
import {
    evaluateTurnBranchTransition,
    formatTurnBranchSummary,
    hasBranchingConfiguration,
    resolveInitialTurnIndex,
    validateConversationGraph,
} from "./conversation-branching.ts";
import {
    collectSensitiveContextValues,
    ConversationContextLedger,
    evaluateContextRecall,
    evaluateRepeatedDataRequests,
    formatTurnContextSummary,
    hasContextConfiguration,
} from "./conversation-context.ts";
import { redactEvidenceValue } from "./evidence.ts";
import { createTurnNluCaptureSession } from "./nlu-capture.ts";
import type {
    BehaviorValidationResult,
    ConversationContextValidationResult,
    ConversationExecutionTrace,
    ConversationTurnResult,
} from "./results.ts";

const MAX_BUBBLES_PER_TURN = 8;

function locateIn(root: Page | FrameLocator, selector: string) {
    return selector.startsWith("xpath=") ? root.locator(selector) : root.locator(`css=${selector}`);
}

function turnUsesNluIntentBranch(turn: ConversationTurn): boolean {
    return Boolean(
        turn.branches?.some(
            (rule) => typeof rule.when.nluIntent === "string" && rule.when.nluIntent.trim().length > 0,
        ),
    );
}

function mergeContextValidationConfig(
    conversationConfig: ConversationContextValidationConfig | undefined,
    turnConfig: ConversationContextValidationConfig | undefined,
): ConversationContextValidationConfig | undefined {
    if (!conversationConfig && !turnConfig) {
        return undefined;
    }
    const allowReverificationSlots = [
        ...(conversationConfig?.allowReverificationSlots ?? []),
        ...(turnConfig?.allowReverificationSlots ?? []),
    ];
    return {
        ...(turnConfig?.detectRepeatedRequests !== undefined
            ? { detectRepeatedRequests: turnConfig.detectRepeatedRequests }
            : conversationConfig?.detectRepeatedRequests !== undefined
                ? { detectRepeatedRequests: conversationConfig.detectRepeatedRequests }
                : {}),
        ...(turnConfig?.policy !== undefined
            ? { policy: turnConfig.policy }
            : conversationConfig?.policy !== undefined
                ? { policy: conversationConfig.policy }
                : {}),
        ...(allowReverificationSlots.length > 0 ? { allowReverificationSlots } : {}),
        ...(turnConfig?.useSemanticForAmbiguous !== undefined
            ? { useSemanticForAmbiguous: turnConfig.useSemanticForAmbiguous }
            : conversationConfig?.useSemanticForAmbiguous !== undefined
                ? { useSemanticForAmbiguous: conversationConfig.useSemanticForAmbiguous }
                : {}),
    };
}

function buildBranchNluResultFromSnapshot(snapshot: PlatformNluSnapshot | null): NluValidationResult {
    const hasIntent = typeof snapshot?.intent === "string" && snapshot.intent.trim().length > 0;
    const metadataAvailable = Boolean(snapshot && !snapshot.unavailableReason && hasIntent);
    return {
        status: metadataAvailable ? "PASS" : "UNAVAILABLE",
        metadataPolicy: "optional",
        metadataAvailable,
        hardFailure: false,
        requiresReview: false,
        ...(snapshot?.source !== undefined ? { source: snapshot.source } : {}),
        observedIntent: snapshot?.intent ?? null,
        observedConfidence: snapshot?.confidence ?? null,
        checks: [],
        summary: "",
    };
}

export function formatTurnNluSummary(nluResult: NluValidationResult): string {
    const verdictLabel = nluResult.status === "UNAVAILABLE"
        ? `UNAVAILABLE (policy: ${nluResult.metadataPolicy})`
        : nluResult.status;
    const sourceLabel = nluResult.source ?? "none";
    const availabilityLabel = nluResult.metadataAvailable ? "available" : "unavailable";

    const parts: string[] = [
        `NLU validation ${verdictLabel} [source: ${sourceLabel}, ${availabilityLabel}].`,
    ];

    const detailSegments: string[] = [];
    const issueReasons: string[] = [];

    for (const check of nluResult.checks) {
        if (check.field === "intent") {
            detailSegments.push(
                `intent: ${check.status} (expected: ${check.expected}, observed: ${check.observed ?? "unavailable"})`,
            );
            if (check.status !== "PASS" && check.reason) {
                issueReasons.push(check.reason);
            }
        } else if (check.field === "confidence") {
            detailSegments.push(
                `confidence: ${check.status} (expected: ${check.expected}, observed: ${check.observed ?? "unavailable"})`,
            );
            if (check.status !== "PASS" && check.reason) {
                issueReasons.push(check.reason);
            }
        } else if (check.field === "entity") {
            const name = check.entityName ?? "unknown";
            detailSegments.push(
                `entity "${name}": ${check.status} (expected: ${check.expected}, observed: ${check.observed ?? "unavailable"}; ${check.reason})`,
            );
            if (check.status !== "PASS" && check.reason) {
                issueReasons.push(check.reason);
            }
        }
    }

    if (detailSegments.length > 0) {
        parts.push(`Checks: ${detailSegments.join("; ")}.`);
    }

    if (nluResult.status !== "PASS") {
        const uniqueReasons = [...new Set(issueReasons)];
        if (uniqueReasons.length > 0) {
            parts.push(`Reasons: ${uniqueReasons.join(" | ")}`);
        }
        if (nluResult.summary) {
            parts.push(nluResult.summary);
        }
    }

    return parts.join(" ");
}

export function planTurnResults(conversation: BrowserConversation, sensitiveValues: readonly string[]): ConversationTurnResult[] {
    const combinedSensitiveValues = [
        ...sensitiveValues,
        ...collectSensitiveContextValues(conversation),
    ];
    const redact = (value: string) => redactEvidenceValue(value, combinedSensitiveValues);
    return conversation.turns.map((turn, index) => ({
        ...(turn.id ? { turnId: turn.id } : {}),
        number: index + 1,
        input: redact(turn.input),
        expected: turn.setupTurn ? ["Any non-empty bot reply (setup turn)"] : turn.answers.map(redact),
        actual: null,
        method: turn.method,
        status: "NOT_RUN",
        explanation: "The run stopped before sending this message.",
    }));
}

export async function runBrowserConversation(
    page: Page,
    conversation: BrowserConversation,
    results: ConversationTurnResult[],
    options: {
        replyTimeout: number;
        sensitiveValues: readonly string[];
        checkPage: () => void;
        semantic?: SemanticEvaluator | undefined;
        intentAlignmentEvaluator?: IntentAlignmentEvaluator | undefined;
        allowedOrigins?: ReadonlySet<string> | undefined;
        nluCaptureSources?: readonly NluCaptureSourceConfig[] | undefined;
        now?: (() => Date) | undefined;
        handoverEvidence?: HandoverPlatformEvidence | undefined;
        semanticCache?: Map<string, Awaited<ReturnType<SemanticEvaluator>>> | undefined;
        intentCache?: Map<string, IntentAlignmentResult> | undefined;
    },
): Promise<ConversationExecutionTrace | undefined> {
    const hasBranching = hasBranchingConfiguration(conversation);
    const hasContext = hasContextConfiguration(conversation);
    const traceEnabled = hasBranching || hasContext || hasBehaviorConfiguration(conversation);
    const maxExecutedTurns = Math.max(
        1,
        Math.min(conversation.maxExecutedTurns ?? maxExecutedConversationTurns, maxExecutedConversationTurns),
    );

    if (hasBranching) {
        const graphErrors = validateConversationGraph(conversation);
        if (graphErrors.length > 0) {
            if (results[0]) {
                results[0].status = "ERROR";
                results[0].explanation = `Invalid conversation branch configuration: ${graphErrors.join(" | ")}`;
            }
            return {
                executedTurnIds: [],
                executedTurnCount: 0,
                maxExecutedTurns,
                terminatedReason: "branch_error",
                activeSlots: [],
            };
        }
    }

    const chatRoot: Page | FrameLocator = conversation.frameSelector
        ? page.frameLocator(conversation.frameSelector.startsWith("xpath=") ? conversation.frameSelector : `css=${conversation.frameSelector}`)
        : page;
    const input = locateIn(chatRoot, conversation.inputSelector).first();
    const send = locateIn(chatRoot, conversation.sendSelector).first();
    const replies = locateIn(chatRoot, conversation.replySelector);
    const effectiveReplyTimeout = options.replyTimeout >= 3000
        ? Math.max(options.replyTimeout, 20_000)
        : options.replyTimeout;

    const hasAnyNluTurn = conversation.turns.some(
        (turn) => hasNluExpectation(turn.nlu) || turnUsesNluIntentBranch(turn),
    );
    const captureSession = hasAnyNluTurn && options.nluCaptureSources?.length && options.allowedOrigins
        ? createTurnNluCaptureSession(page, {
            sources: options.nluCaptureSources,
            allowedOrigins: options.allowedOrigins,
            sensitiveValues: options.sensitiveValues,
        })
        : null;

    const ledger = new ConversationContextLedger(conversation.contextSlots, options.sensitiveValues);
    const semanticCache = options.semanticCache ?? new Map<string, Awaited<ReturnType<SemanticEvaluator>>>();
    const intentCache = options.intentCache ?? new Map<string, IntentAlignmentResult>();
    let defaultIntentEvaluator: IntentAlignmentEvaluator | undefined;
    const getIntentEvaluator = (): IntentAlignmentEvaluator => {
        if (options.intentAlignmentEvaluator) return options.intentAlignmentEvaluator;
        if (!defaultIntentEvaluator) {
            defaultIntentEvaluator = createIntentAlignmentEvaluator({ env: process.env });
        }
        return defaultIntentEvaluator;
    };
    const initialGreetingChecks: BehaviorCheckConfig[] = (conversation.behaviorChecks ?? []).filter(
        (check) => check.stage === "initial_greeting",
    );
    const conversationTurnBehaviorChecks: BehaviorCheckConfig[] = (conversation.behaviorChecks ?? []).filter(
        (check) => check.stage !== "initial_greeting",
    );
    let initialGreetingValidation: BehaviorValidationResult | undefined;
    const executedTurnIds: string[] = [];
    let executedTurnCount = 0;
    let terminatedReason: ConversationExecutionTrace["terminatedReason"] = "completed";

    const buildTrace = (
        reason: ConversationExecutionTrace["terminatedReason"],
    ): ConversationExecutionTrace | undefined =>
        traceEnabled
            ? {
                executedTurnIds,
                executedTurnCount,
                maxExecutedTurns,
                terminatedReason: reason,
                activeSlots: ledger.getActiveSlots(),
                ...(initialGreetingValidation ? { initialGreetingValidation } : {}),
            }
            : undefined;

    try {
        if (conversation.launcherSelector) {
            const inputAlreadyVisible = await input.isVisible().catch(() => false);
            if (!inputAlreadyVisible) {
                try {
                    options.checkPage();
                    const launcherRoot: Page | FrameLocator = conversation.launcherFrameSelector
                        ? page.frameLocator(conversation.launcherFrameSelector.startsWith("xpath=") ? conversation.launcherFrameSelector : `css=${conversation.launcherFrameSelector}`)
                        : page;
                    const launcher = locateIn(launcherRoot, conversation.launcherSelector).first();
                    await launcher.waitFor({ state: "visible" });
                    await launcher.click();
                    await input.waitFor({ state: "visible" });
                    // Allow any initial bot greeting bubble to finish mounting before Turn 1 snapshots reply count.
                    await replies.first().waitFor({ state: "visible", timeout: Math.min(effectiveReplyTimeout, 2500) }).catch(() => undefined);
                    options.checkPage();
                } catch {
                    if (results[0]) {
                        results[0].status = "ERROR";
                        results[0].explanation = "The chat widget launcher was not visible on the page. Confirm the chat widget is enabled and available on this site.";
                    }
                    return buildTrace("turn_error");
                }
            }
        }

        if (initialGreetingChecks.length > 0) {
            options.checkPage();
            await replies.first().waitFor({ state: "visible", timeout: Math.min(effectiveReplyTimeout, 2500) }).catch(() => undefined);
            const initialCount = await replies.count();
            const initialEndCount = Math.min(initialCount, MAX_BUBBLES_PER_TURN);
            const initialBubbleTexts: string[] = [];
            for (let bubbleIdx = 0; bubbleIdx < initialEndCount; bubbleIdx += 1) {
                const text = (await replies.nth(bubbleIdx).innerText({ timeout: effectiveReplyTimeout }).catch(() => "")).trim();
                if (text.length > 0) {
                    initialBubbleTexts.push(text);
                }
            }
            const initialText = initialBubbleTexts.join("\n");
            const greetingResult = await validateTurnBehaviors({
                checks: initialGreetingChecks,
                observedReply: initialText,
                responseObserved: initialCount > 0,
                isEmptyResponse: initialCount > 0 && initialText.trim().length === 0,
                currentTurnNumber: 0,
                ledger,
                handoverEvidence: options.handoverEvidence,
                now: options.now,
                sensitiveValues: options.sensitiveValues,
                semantic: options.semantic,
                semanticCache,
            });
            if (greetingResult) {
                initialGreetingValidation = greetingResult;
            }
        }

        let currentTurnIndex: number | null = hasBranching ? resolveInitialTurnIndex(conversation) : 0;

        while (
            currentTurnIndex !== null &&
            currentTurnIndex >= 0 &&
            currentTurnIndex < conversation.turns.length
        ) {
            const turn = conversation.turns[currentTurnIndex]!;
            const result = results[currentTurnIndex]!;
            if (turn.id) {
                result.turnId = turn.id;
            }
            const turnHasNlu = hasNluExpectation(turn.nlu);
            const turnNeedsNluCapture = turnHasNlu || turnUsesNluIntentBranch(turn);
            const turnBehaviorChecks: BehaviorCheckConfig[] = [
                ...conversationTurnBehaviorChecks,
                ...(turn.behaviorChecks ?? []),
            ];
            const checkEmptyResponse = turnBehaviorChecks.some((check) => check.type === "empty_response");

            executedTurnCount += 1;
            executedTurnIds.push(turn.id ?? `turn-${currentTurnIndex + 1}`);

            let previousReplyCount: number;
            try {
                options.checkPage();
                await input.waitFor({ state: "visible" });
                if (await input.evaluate(element => element.matches('input[type="password"], [autocomplete="one-time-code"]'))) {
                    result.status = "ERROR";
                    result.explanation = "The message selector points to a credential field. Select the chat message field.";
                    return buildTrace("turn_error");
                }
                previousReplyCount = await replies.count();
                if (turnNeedsNluCapture) {
                    captureSession?.beginTurn({ turnNumber: executedTurnCount, input: turn.input });
                }
                await input.fill(turn.input);
                const submitOnce = async (preferSendButton: boolean) => {
                    if (preferSendButton) {
                        const sendVisible = await send.isVisible().catch(() => false);
                        if (sendVisible) {
                            await send.click({ timeout: Math.min(effectiveReplyTimeout, 3000) });
                            return;
                        }
                    }
                    await input.focus().catch(() => undefined);
                    await input.press("Enter");
                };
                const hasUnsentInput = async () => {
                    const replyCountNow = await replies.count().catch(() => previousReplyCount);
                    if (replyCountNow > previousReplyCount) return false;
                    const currentValue = (await input.inputValue().catch(() => "")).trim();
                    return currentValue.length > 0;
                };

                if (conversation.submitKey === "Enter") {
                    await input.focus().catch(() => undefined);
                    await input.press("Enter");
                } else {
                    await send.click();
                }

                // Some React chat widgets (including Zendesk Messaging during quick-reply animations)
                // occasionally swallow an immediate Enter keypress right after fill(). Verify the
                // composer actually cleared or produced a reply; if the text is still sitting unsent,
                // fall back to clicking the Send button and retrying once.
                await page.waitForTimeout(250);
                if (await hasUnsentInput()) {
                    await submitOnce(conversation.submitKey === "Enter").catch(() => undefined);
                    await page.waitForTimeout(300);
                    if (await hasUnsentInput()) {
                        await submitOnce(true).catch(() => undefined);
                    }
                }
            } catch {
                result.status = "ERROR";
                result.explanation = "The message could not be sent. Check that chat is available and ask a Workbench administrator to verify the site's chat setup if it is.";
                return buildTrace("turn_error");
            }

            ledger.recordSuppliedSlots(turn.suppliesContext, currentTurnIndex + 1, turn.id);
            const effectiveSensitiveValues = [
                ...options.sensitiveValues,
                ...ledger.getSensitiveRawValues(),
            ];

            let observed: string;
            let isEmptyResponse = false;
            try {
                options.checkPage();
                if (checkEmptyResponse) {
                    const firstReply = replies.nth(previousReplyCount);
                    await firstReply.waitFor({ state: "attached", timeout: effectiveReplyTimeout });
                } else {
                    const firstReply = replies.nth(previousReplyCount).filter({ hasText: /\S/ });
                    await firstReply.waitFor({ state: "visible", timeout: effectiveReplyTimeout });
                }

                const settleMs = Math.max(0, Math.min(conversation.multiBubbleSettleMs ?? 120, 3000));
                let currentCount = await replies.count();
                if (settleMs > 0) {
                    const maxSettleWait = Math.min(settleMs * 3, 2500, effectiveReplyTimeout);
                    const deadline = Date.now() + maxSettleWait;
                    let stablePolls = 0;
                    let lastCount = currentCount;
                    while (Date.now() < deadline && currentCount < previousReplyCount + MAX_BUBBLES_PER_TURN) {
                        const waitStep = Math.min(settleMs, deadline - Date.now());
                        if (waitStep <= 0) break;
                        await page.waitForTimeout(waitStep);
                        options.checkPage();
                        currentCount = await replies.count();
                        if (currentCount === lastCount) {
                            stablePolls += 1;
                            if (stablePolls >= 2) break;
                        } else {
                            stablePolls = 0;
                            lastCount = currentCount;
                        }
                    }
                }

                const endCount = Math.min(
                    Math.max(currentCount, previousReplyCount + 1),
                    previousReplyCount + MAX_BUBBLES_PER_TURN,
                );
                const bubbleTexts: string[] = [];
                for (let bubbleIdx = previousReplyCount; bubbleIdx < endCount; bubbleIdx += 1) {
                    const text = (await replies.nth(bubbleIdx).innerText({ timeout: effectiveReplyTimeout }).catch(() => "")).trim();
                    if (text.length > 0) {
                        bubbleTexts.push(text);
                    }
                }
                observed = bubbleTexts.join("\n");
                isEmptyResponse = observed.trim().length === 0;
                options.checkPage();
            } catch {
                result.status = "ERROR";
                result.explanation = "No new bot reply could be read. Check whether the bot replied and ask a Workbench administrator to verify the site's chat setup if it did.";
                return buildTrace("turn_error");
            }

            const safeObserved = redactEvidenceValue(observed, effectiveSensitiveValues);
            result.actual = safeObserved.slice(0, 8000);

            let replyStatus: ConversationTurnResult["status"];
            let replyExplanation: string;
            let replyNeedsReviewBand = false;
            let semanticEvidence: IntentAlignmentSemanticEvidence | undefined;

            if (turn.setupTurn) {
                const hasReply = observed.trim().length > 0;
                replyStatus = hasReply ? "PASS" : "FAIL";
                result.score = hasReply ? 100 : 0;
                replyExplanation = hasReply
                    ? "Setup turn completed: bot replied and conversation continued."
                    : "Setup turn failed: bot returned an empty reply.";
            } else if (turn.method === "semantic") {
                if (isEmptyResponse) {
                    replyStatus = "FAIL";
                    result.score = 0;
                    replyExplanation = "Bot returned an empty or whitespace-only reply.";
                } else {
                    let verdict: Awaited<ReturnType<SemanticEvaluator>> | undefined;
                    if (options.semantic && safeObserved.length <= 8000) {
                        const turnSemanticKey = JSON.stringify(["turn_reply", result.expected, safeObserved]);
                        const cachedVerdict = semanticCache.get(turnSemanticKey);
                        if (cachedVerdict) {
                            verdict = cachedVerdict;
                        } else {
                            verdict = await options.semantic(result.expected, safeObserved);
                            semanticCache.set(turnSemanticKey, verdict);
                        }
                    }
                    if (verdict) {
                        semanticEvidence = {
                            passed: verdict.passed,
                            reviewRequired: verdict.reviewRequired,
                            explanation: verdict.explanation,
                            ...(verdict.score !== undefined ? { score: verdict.score } : {}),
                            ...(verdict.matchedAnswer !== undefined ? { matchedAnswer: verdict.matchedAnswer } : {}),
                        };
                    }
                    replyStatus = !verdict || verdict.reviewRequired ? "REVIEW" : verdict.passed ? "PASS" : "FAIL";
                    replyNeedsReviewBand = verdict?.needsReview === true;
                    replyExplanation = verdict?.explanation ?? "Semantic validation could not check this reply. Review it manually.";
                    if (verdict?.score !== undefined) result.score = verdict.score;
                    if (verdict?.matchedAnswer) result.matchedAnswer = redactEvidenceValue(verdict.matchedAnswer, effectiveSensitiveValues);
                    if (verdict?.thresholdBand) result.thresholdBand = verdict.thresholdBand;
                    if (verdict?.appliedThresholds) result.appliedThresholds = verdict.appliedThresholds;
                    if (verdict?.modelVersion) result.modelVersion = verdict.modelVersion;
                }
            } else {
                try {
                    const evaluation = evaluateMatchDetailed(observed, turn.answers[0]!, turn.method);
                    replyStatus = evaluation.passed ? "PASS" : "FAIL";
                    result.score = evaluation.score;
                    replyExplanation = evaluation.explanation;
                    if (evaluation.passed && result.expected[0]) result.matchedAnswer = result.expected[0];
                } catch {
                    replyStatus = "ERROR";
                    replyExplanation = "The reply could not be checked. Check the regular expression and reply length.";
                }
            }

            let nluResult: NluValidationResult | null = null;
            let branchNluInput: NluValidationResult | undefined;
            if (turnNeedsNluCapture) {
                const snapshot: PlatformNluSnapshot | null = captureSession
                    ? await captureSession.finishTurn()
                    : { unavailableReason: "No approved NLU metadata source is configured for this environment." };
                if (turnHasNlu) {
                    nluResult = validateTurnNlu(turn.nlu, snapshot, { sensitiveValues: effectiveSensitiveValues });
                    if (nluResult) {
                        result.nluValidation = nluResult;
                        branchNluInput = nluResult;
                    }
                } else {
                    branchNluInput = buildBranchNluResultFromSnapshot(snapshot);
                }
            }
            const nluMapping = mapNluOutcomeToExecutionVerdict(nluResult);

            const effectiveContextConfig = mergeContextValidationConfig(
                conversation.contextValidation,
                turn.contextValidation,
            );
            const repeatedContextResult = effectiveContextConfig?.detectRepeatedRequests === true
                ? await evaluateRepeatedDataRequests({
                    observedReply: observed,
                    currentTurnNumber: currentTurnIndex + 1,
                    ledger,
                    config: effectiveContextConfig,
                    sensitiveValues: effectiveSensitiveValues,
                    semantic: options.semantic,
                })
                : null;
            const recallChecks = turn.recallExpectations?.length
                ? evaluateContextRecall({
                    observedReply: observed,
                    turnNumber: currentTurnIndex + 1,
                    recallExpectations: turn.recallExpectations,
                    ledger,
                    sensitiveValues: effectiveSensitiveValues,
                })
                : [];

            let contextResult: ConversationContextValidationResult | null = repeatedContextResult;
            if (recallChecks.length > 0) {
                const hasRequiredRecallFail = recallChecks.some(
                    (check) => check.status === "FAIL" && check.policy !== "optional",
                );
                const hasRequiredRecallReview = recallChecks.some(
                    (check) => check.status === "REVIEW" && check.policy !== "optional",
                );
                const hardFailure = (repeatedContextResult?.hardFailure ?? false) || hasRequiredRecallFail;
                const requiresReview = !hardFailure
                    && ((repeatedContextResult?.requiresReview ?? false) || hasRequiredRecallReview);
                const status: ConversationContextValidationResult["status"] =
                    hardFailure || repeatedContextResult?.status === "FAIL"
                        ? "FAIL"
                        : requiresReview || repeatedContextResult?.status === "REVIEW"
                            ? "REVIEW"
                            : "PASS";
                const policy: ConversationContextValidationResult["policy"] =
                    repeatedContextResult?.policy
                    ?? (recallChecks.some((check) => check.policy !== "optional") ? "required" : "optional");

                const failedRecallSlots = recallChecks
                    .filter((check) => check.status === "FAIL")
                    .map((check) => `"${check.slot}"`);
                const reviewRecallSlots = recallChecks
                    .filter((check) => check.status === "REVIEW")
                    .map((check) => `"${check.slot}"`);
                const recallSummary = failedRecallSlots.length > 0
                    ? `Context recall failed for ${failedRecallSlots.join(", ")}.`
                    : reviewRecallSlots.length > 0
                        ? `Context recall requires review for ${reviewRecallSlots.join(", ")}.`
                        : `Context recall passed for ${recallChecks.length} slot(s).`;

                contextResult = {
                    status,
                    policy,
                    hardFailure,
                    requiresReview,
                    activeSlots: repeatedContextResult?.activeSlots ?? ledger.getActiveSlots(),
                    findings: repeatedContextResult?.findings ?? [],
                    recallChecks,
                    summary: repeatedContextResult?.summary
                        ? `${repeatedContextResult.summary} ${recallSummary}`
                        : recallSummary,
                };
            }
            if (contextResult) {
                result.contextValidation = contextResult;
            }

            const behaviorResult = turnBehaviorChecks.length > 0 && replyStatus !== "ERROR"
                ? await validateTurnBehaviors({
                    checks: turnBehaviorChecks,
                    observedReply: observed,
                    responseObserved: true,
                    isEmptyResponse,
                    currentTurnNumber: currentTurnIndex + 1,
                    ledger,
                    handoverEvidence: options.handoverEvidence,
                    now: options.now,
                    sensitiveValues: effectiveSensitiveValues,
                    semantic: options.semantic,
                    semanticCache,
                })
                : null;
            if (behaviorResult) {
                result.behaviorValidation = behaviorResult;
            }

            const branchEval = evaluateTurnBranchTransition({
                turn,
                turnIndex: currentTurnIndex,
                allTurns: conversation.turns,
                observedReply: observed,
                nluValidation: branchNluInput,
                executedCount: executedTurnCount,
                maxExecutedTurns,
                branchingConfigured: hasBranching,
            });
            if (branchEval.decision) {
                result.branchDecision = branchEval.decision;
            }
            if (branchEval.terminatedReason) {
                terminatedReason = branchEval.terminatedReason;
            }

            let intentResult: IntentAlignmentResult | null = null;
            if (turn.intentAlignment && replyStatus !== "ERROR") {
                const evaluator = getIntentEvaluator();
                intentResult = await evaluator({
                    config: turn.intentAlignment,
                    turn,
                    observedReply: observed,
                    responseObserved: !isEmptyResponse,
                    ...(semanticEvidence ? { semanticEvidence } : {}),
                    sensitiveValues: effectiveSensitiveValues,
                    cache: intentCache,
                });
                result.intentAlignment = intentResult;
            }

            const intentFailsTurn = intentResult !== null && intentResult.controlsVerdict === true && intentResult.decision === "misaligned";
            const intentReviewsTurn = intentResult !== null && intentResult.controlsVerdict === true && intentResult.decision === "uncertain";

            if (replyStatus === "ERROR") {
                result.status = "ERROR";
            } else if (
                nluMapping.failsTurn ||
                contextResult?.hardFailure === true ||
                branchEval.statusOverride === "FAIL" ||
                behaviorResult?.hardFailure === true ||
                intentFailsTurn
            ) {
                result.status = "FAIL";
            } else if (replyStatus === "FAIL") {
                result.status = "FAIL";
            } else if (
                replyStatus === "REVIEW" ||
                nluMapping.blocksTurn ||
                contextResult?.requiresReview === true ||
                branchEval.statusOverride === "REVIEW" ||
                behaviorResult?.requiresReview === true ||
                intentReviewsTurn
            ) {
                result.status = "REVIEW";
                if (
                    replyNeedsReviewBand
                    && !nluMapping.blocksTurn
                    && contextResult?.requiresReview !== true
                    && branchEval.statusOverride !== "REVIEW"
                    && behaviorResult?.requiresReview !== true
                ) {
                    result.needsReviewBand = true;
                }
            } else {
                result.status = "PASS";
            }

            const explanationParts: string[] = [replyExplanation];
            if (nluResult) {
                explanationParts.push(formatTurnNluSummary(nluResult));
            }
            if (contextResult) {
                explanationParts.push(formatTurnContextSummary(contextResult));
            }
            if (behaviorResult) {
                explanationParts.push(formatTurnBehaviorSummary(behaviorResult));
            }
            if (branchEval.decision) {
                explanationParts.push(formatTurnBranchSummary(branchEval.decision));
            }
            if (intentResult && intentResult.decision !== "not_applicable") {
                explanationParts.push(formatTurnIntentAlignmentSummary(intentResult));
            }
            result.explanation = redactEvidenceValue(explanationParts.join(" "), effectiveSensitiveValues);

            currentTurnIndex = branchEval.nextTurnIndex;
        }

        return buildTrace(terminatedReason);
    } finally {
        captureSession?.dispose();
    }
}
