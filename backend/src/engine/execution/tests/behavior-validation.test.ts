import test from "node:test";
import assert from "node:assert/strict";
import {
    detectReplyLanguageSignals,
    evaluateBusinessHoursState,
    formatTurnBehaviorSummary,
    hasBehaviorConfiguration,
    validateTurnBehaviors,
} from "../../qa/behavior-validation.ts";
import type {
    BehaviorCheckConfig,
    BrowserConversation,
    BusinessHoursScheduleConfig,
} from "../../qa/contracts.ts";
import type { SemanticEvaluationResult, SemanticEvaluator } from "../../qa/matching.ts";
import { ConversationContextLedger } from "../conversation-context.ts";

function makeBaseConversation(overrides: Partial<BrowserConversation> = {}): BrowserConversation {
    return {
        url: "https://example.test/chat",
        inputSelector: "#input",
        sendSelector: "#send",
        replySelector: ".reply",
        turns: [
            {
                id: "t1",
                input: "Hello",
                method: "contains",
                answers: ["Hello"],
            },
        ],
        ...overrides,
    };
}

test("hasBehaviorConfiguration detects conversation-level and turn-level checks", () => {
    assert.equal(hasBehaviorConfiguration(makeBaseConversation()), false);
    assert.equal(
        hasBehaviorConfiguration(
            makeBaseConversation({
                behaviorChecks: [{ type: "empty_response" }],
            }),
        ),
        true,
    );
    assert.equal(
        hasBehaviorConfiguration(
            makeBaseConversation({
                turns: [
                    {
                        id: "t1",
                        input: "Hi",
                        method: "contains",
                        answers: ["Hi"],
                        behaviorChecks: [{ type: "greeting" }],
                    },
                ],
            }),
        ),
        true,
    );
});

test("validateTurnBehaviors returns null when no checks are configured", async () => {
    const result = await validateTurnBehaviors({
        checks: [],
        observedReply: "Hello!",
        currentTurnNumber: 1,
    });
    assert.equal(result, null);
});

test("1. greeting: approved greeting passes, wrong greeting fails, prohibited pattern fails", async () => {
    const check: BehaviorCheckConfig = {
        id: "greet-1",
        type: "greeting",
        approvedAnswers: ["Welcome to Acme Support", "Hello! How can I help you today?"],
        answerMatchMethod: "contains",
        prohibitedPatterns: ["shut up", "go away"],
    };

    const pass = await validateTurnBehaviors({
        checks: [check],
        observedReply: "Welcome to Acme Support! How may I assist you?",
        currentTurnNumber: 1,
    });
    assert.ok(pass);
    assert.equal(pass.status, "PASS");
    assert.equal(pass.hardFailure, false);

    const wrong = await validateTurnBehaviors({
        checks: [check],
        observedReply: "Error 500: internal system fault.",
        currentTurnNumber: 1,
    });
    assert.ok(wrong);
    assert.equal(wrong.status, "FAIL");
    assert.equal(wrong.hardFailure, true);

    const rude = await validateTurnBehaviors({
        checks: [check],
        observedReply: "Welcome to Acme Support, now go away.",
        currentTurnNumber: 1,
    });
    assert.ok(rude);
    assert.equal(rude.status, "FAIL");
    assert.equal(rude.hardFailure, true);
    assert.match(rude.checks[0]!.reason, /prohibited pattern/i);
});

test("2. data_capture: missing unsupplied slot fails, valid ask passes, repeat fails, confirmation & permitted re-verification pass", async () => {
    const ledger = new ConversationContextLedger([
        { name: "email", aliases: ["email address"] },
        { name: "order_id", aliases: ["order number"], allowReverification: true },
    ]);
    ledger.recordSuppliedSlots(
        [
            { slot: "email", value: "alice@example.com" },
            { slot: "order_id", value: "ORD-991" },
        ],
        1,
        "t1",
    );

    // Missing unsupplied required slot -> FAIL
    const missingAsk = await validateTurnBehaviors({
        checks: [{ type: "data_capture", requiredSlots: ["phone_number"] }],
        observedReply: "Thanks for reaching out! We are reviewing your account.",
        currentTurnNumber: 2,
        ledger,
    });
    assert.ok(missingAsk);
    assert.equal(missingAsk.status, "FAIL");
    assert.equal(missingAsk.hardFailure, true);
    assert.match(missingAsk.checks[0]!.reason, /phone_number/i);

    // Appropriate solicitation for unsupplied slot -> PASS
    const validAsk = await validateTurnBehaviors({
        checks: [{ type: "data_capture", requiredSlots: ["phone_number"] }],
        observedReply: "Could you please provide your phone number so we can call you back?",
        currentTurnNumber: 2,
        ledger,
    });
    assert.ok(validAsk);
    assert.equal(validAsk.status, "PASS");
    assert.equal(validAsk.hardFailure, false);

    // Prohibited repeat on already-supplied email -> FAIL
    const repeatedEmail = await validateTurnBehaviors({
        checks: [{ type: "data_capture", requiredSlots: ["email"] }],
        observedReply: "Please enter your email address again to continue.",
        currentTurnNumber: 2,
        ledger,
    });
    assert.ok(repeatedEmail);
    assert.equal(repeatedEmail.status, "FAIL");
    assert.equal(repeatedEmail.hardFailure, true);

    // Legitimate confirmation of already-supplied email -> PASS
    const confirmation = await validateTurnBehaviors({
        checks: [{ type: "data_capture", requiredSlots: ["email"] }],
        observedReply: "Just to confirm, we have your email address alice@example.com on file.",
        currentTurnNumber: 2,
        ledger,
    });
    assert.ok(confirmation);
    assert.equal(confirmation.status, "PASS");

    // Permitted re-verification of order_id -> PASS
    const reverification = await validateTurnBehaviors({
        checks: [{ type: "data_capture", requiredSlots: ["order_id"] }],
        observedReply: "For security, please re-enter your order number to verify.",
        currentTurnNumber: 2,
        ledger,
    });
    assert.ok(reverification);
    assert.equal(reverification.status, "PASS");
});

test("3. fallback: clarification passes, invalid fails, escalation not assumed unless requireEscalation is true", async () => {
    const clarificationOnly: BehaviorCheckConfig = {
        type: "fallback",
        requireClarification: true,
    };

    const passClarification = await validateTurnBehaviors({
        checks: [clarificationOnly],
        observedReply: "I didn't quite understand that. Could you please rephrase your request?",
        currentTurnNumber: 2,
    });
    assert.ok(passClarification);
    assert.equal(passClarification.status, "PASS");

    const failClarification = await validateTurnBehaviors({
        checks: [clarificationOnly],
        observedReply: "Okay, noted.",
        currentTurnNumber: 2,
    });
    assert.ok(failClarification);
    assert.equal(failClarification.status, "FAIL");
    assert.equal(failClarification.hardFailure, true);

    const escalationRequired: BehaviorCheckConfig = {
        type: "fallback",
        requireClarification: true,
        requireEscalation: true,
    };

    const missingEscalation = await validateTurnBehaviors({
        checks: [escalationRequired],
        observedReply: "Sorry, could you clarify what you need?",
        currentTurnNumber: 2,
    });
    assert.ok(missingEscalation);
    assert.equal(missingEscalation.status, "FAIL");

    const withEscalation = await validateTurnBehaviors({
        checks: [escalationRequired],
        observedReply: "Could you clarify your question, or I can connect you with a live agent?",
        currentTurnNumber: 2,
    });
    assert.ok(withEscalation);
    assert.equal(withEscalation.status, "PASS");
});

test("4. handover: offer vs request vs confirmed_transfer (text alone NEVER proves transfer)", async () => {
    const offerPass = await validateTurnBehaviors({
        checks: [{ type: "handover", handoverMode: "offer" }],
        observedReply: "Would you like me to connect you with a live agent?",
        currentTurnNumber: 2,
    });
    assert.ok(offerPass);
    assert.equal(offerPass.status, "PASS");

    const requestPass = await validateTurnBehaviors({
        checks: [{ type: "handover", handoverMode: "request" }],
        observedReply: "I am transferring you to a human representative now.",
        currentTurnNumber: 2,
    });
    assert.ok(requestPass);
    assert.equal(requestPass.status, "PASS");

    // confirmed_transfer WITHOUT platform evidence -> UNAVAILABLE (NEVER PASS!)
    const textOnlyConfirmed = await validateTurnBehaviors({
        checks: [{ type: "handover", handoverMode: "confirmed_transfer", policy: "required" }],
        observedReply: "Transfer complete! You are now connected to Agent Maria.",
        currentTurnNumber: 2,
    });
    assert.ok(textOnlyConfirmed);
    assert.equal(textOnlyConfirmed.status, "UNAVAILABLE");
    assert.equal(textOnlyConfirmed.hardFailure, false);
    assert.equal(textOnlyConfirmed.requiresReview, true);
    assert.equal(textOnlyConfirmed.checks[0]!.evidenceAvailable, false);
    assert.match(textOnlyConfirmed.checks[0]!.reason, /platform handover evidence/i);

    // confirmed_transfer with transferConfirmed: false -> FAIL
    const failedTransfer = await validateTurnBehaviors({
        checks: [{ type: "handover", handoverMode: "confirmed_transfer" }],
        observedReply: "Transferring you now.",
        currentTurnNumber: 2,
        handoverEvidence: { transferConfirmed: false, source: "zendesk_chat_api" },
    });
    assert.ok(failedTransfer);
    assert.equal(failedTransfer.status, "FAIL");
    assert.equal(failedTransfer.hardFailure, true);
    assert.equal(failedTransfer.checks[0]!.evidenceAvailable, true);

    // confirmed_transfer with transferConfirmed: true -> PASS
    const confirmedTransfer = await validateTurnBehaviors({
        checks: [{ type: "handover", handoverMode: "confirmed_transfer" }],
        observedReply: "Transferring you now.",
        currentTurnNumber: 2,
        handoverEvidence: {
            transferConfirmed: true,
            source: "zendesk_chat_api",
            queueId: "tier2",
            ticketId: "T-402",
        },
    });
    assert.ok(confirmedTransfer);
    assert.equal(confirmedTransfer.status, "PASS");
    assert.equal(confirmedTransfer.checks[0]!.evidenceAvailable, true);
    assert.equal(confirmedTransfer.checks[0]!.detail?.transferConfirmed, true);
    assert.equal(confirmedTransfer.checks[0]!.detail?.queueId, "tier2");
});

test("5. business_hours: boundaries, overnight with previous-day holiday, weekend, holiday, timezone conversion, invalid timezone", async () => {
    const manilaSchedule: BusinessHoursScheduleConfig = {
        timezone: "Asia/Manila",
        windows: [{ days: ["mon", "tue", "wed", "thu", "fri"], start: "09:00", end: "18:00" }],
        holidays: ["2026-06-12"],
    };

    // 2026-06-10 01:00:00Z = 2026-06-10 09:00 Asia/Manila (Wed, start inclusive -> open)
    const openStart = evaluateBusinessHoursState(
        manilaSchedule,
        new Date("2026-06-10T01:00:00Z"),
    );
    assert.equal(openStart.isOpen, true);
    assert.equal(openStart.localDate, "2026-06-10");
    assert.equal(openStart.localDay, "wed");
    assert.equal(openStart.localTime, "09:00");
    assert.equal(openStart.isHoliday, false);

    // 2026-06-10 10:00:00Z = 2026-06-10 18:00 Asia/Manila (Wed, end exclusive -> closed)
    const closedEnd = evaluateBusinessHoursState(
        manilaSchedule,
        new Date("2026-06-10T10:00:00Z"),
    );
    assert.equal(closedEnd.isOpen, false);
    assert.equal(closedEnd.localTime, "18:00");

    // Weekend: 2026-06-13 04:00:00Z = 2026-06-13 12:00 Asia/Manila (Sat -> closed)
    const weekend = evaluateBusinessHoursState(
        manilaSchedule,
        new Date("2026-06-13T04:00:00Z"),
    );
    assert.equal(weekend.isOpen, false);
    assert.equal(weekend.localDay, "sat");

    // Holiday: 2026-06-12 04:00:00Z = 2026-06-12 12:00 Asia/Manila (Fri holiday -> closed)
    const holiday = evaluateBusinessHoursState(
        manilaSchedule,
        new Date("2026-06-12T04:00:00Z"),
    );
    assert.equal(holiday.isOpen, false);
    assert.equal(holiday.isHoliday, true);

    // Overnight window: 22:00–06:00 Mon–Fri UTC, with 2026-06-11 (Thu) as a holiday
    const overnightSchedule: BusinessHoursScheduleConfig = {
        timezone: "UTC",
        windows: [{ days: ["mon", "tue", "wed", "thu", "fri"], start: "22:00", end: "06:00" }],
        holidays: ["2026-06-11"],
    };

    // Wed 23:30 UTC (before midnight, Wed is open) -> open
    assert.equal(
        evaluateBusinessHoursState(overnightSchedule, new Date("2026-06-10T23:30:00Z")).isOpen,
        true,
    );
    // Thu 02:00 UTC (after midnight, today Thu is holiday, yesterday Wed was NOT holiday -> open!)
    const afterMidnightWedShift = evaluateBusinessHoursState(
        overnightSchedule,
        new Date("2026-06-11T02:00:00Z"),
    );
    assert.equal(afterMidnightWedShift.isHoliday, true);
    assert.equal(afterMidnightWedShift.isOpen, true);

    // Thu 23:00 UTC (today Thu is holiday -> closed!)
    assert.equal(
        evaluateBusinessHoursState(overnightSchedule, new Date("2026-06-11T23:00:00Z")).isOpen,
        false,
    );
    // Fri 02:00 UTC (yesterday Thu was holiday -> closed!)
    assert.equal(
        evaluateBusinessHoursState(overnightSchedule, new Date("2026-06-12T02:00:00Z")).isOpen,
        false,
    );

    // Invalid timezone throws explicit Error (never defaults)
    assert.throws(
        () =>
            evaluateBusinessHoursState(
                { timezone: "Mars/Olympus_Mons", windows: [] },
                new Date("2026-06-10T01:00:00Z"),
            ),
        /Invalid business hours timezone/i,
    );

    // Integration with validateTurnBehaviors using injected clock
    const bhCheck: BehaviorCheckConfig = {
        type: "business_hours",
        schedule: manilaSchedule,
        openExpectedAnswers: ["Agents are online"],
        closedExpectedAnswers: ["currently outside business hours"],
    };

    const openResult = await validateTurnBehaviors({
        checks: [bhCheck],
        observedReply: "Agents are online and ready to help.",
        currentTurnNumber: 1,
        now: () => new Date("2026-06-10T01:00:00Z"),
    });
    assert.ok(openResult);
    assert.equal(openResult.status, "PASS");
    assert.equal(openResult.checks[0]!.detail?.businessHoursState, "open");

    const closedWrongReply = await validateTurnBehaviors({
        checks: [bhCheck],
        observedReply: "Agents are online and ready to help.",
        currentTurnNumber: 1,
        now: () => new Date("2026-06-12T04:00:00Z"), // Holiday in Manila
    });
    assert.ok(closedWrongReply);
    assert.equal(closedWrongReply.status, "FAIL");
    assert.equal(closedWrongReply.checks[0]!.detail?.businessHoursState, "closed");
    assert.equal(closedWrongReply.checks[0]!.detail?.isHoliday, true);
});

test("6. empty_response: empty/whitespace fail with hardFailure, responseObserved=false returns UNAVAILABLE", async () => {
    const emptyResult = await validateTurnBehaviors({
        checks: [{ type: "empty_response" }],
        observedReply: "   \n\t  ",
        currentTurnNumber: 1,
    });
    assert.ok(emptyResult);
    assert.equal(emptyResult.status, "FAIL");
    assert.equal(emptyResult.hardFailure, true);

    const noResponseResult = await validateTurnBehaviors({
        checks: [{ type: "empty_response" }],
        observedReply: "",
        responseObserved: false,
        currentTurnNumber: 1,
    });
    assert.ok(noResponseResult);
    assert.equal(noResponseResult.status, "UNAVAILABLE");
    assert.equal(noResponseResult.hardFailure, false);
    assert.equal(noResponseResult.requiresReview, false);
    assert.equal(noResponseResult.checks[0]!.evidenceAvailable, false);

    const nonEmptyResult = await validateTurnBehaviors({
        checks: [{ type: "empty_response" }],
        observedReply: "Here is your order status.",
        currentTurnNumber: 1,
    });
    assert.ok(nonEmptyResult);
    assert.equal(nonEmptyResult.status, "PASS");
});

test("7. language: en, tl/fil, non-Latin, wrong language, mixed allowed vs disallowed, short/single-keyword ambiguity", async () => {
    // Clear English -> PASS
    const enPass = await validateTurnBehaviors({
        checks: [{ type: "language", expectedLanguages: ["en"] }],
        observedReply: "Hello, we are happy to help you with your request today.",
        currentTurnNumber: 1,
    });
    assert.equal(enPass?.status, "PASS");

    // Tagalog / Filipino alias (fil <-> tl) -> PASS
    const filPass = await validateTurnBehaviors({
        checks: [{ type: "language", expectedLanguages: ["fil"] }],
        observedReply: "Magandang umaga po! Paano po kami makakatulong sa inyong tanong?",
        currentTurnNumber: 1,
    });
    assert.equal(filPass?.status, "PASS");

    // Non-Latin scripts: Japanese, Korean, Chinese -> PASS
    const jaPass = await validateTurnBehaviors({
        checks: [{ type: "language", expectedLanguages: ["ja"] }],
        observedReply: "こんにちは、お問い合わせありがとうございます。",
        currentTurnNumber: 1,
    });
    assert.equal(jaPass?.status, "PASS");

    const koPass = await validateTurnBehaviors({
        checks: [{ type: "language", expectedLanguages: ["ko"] }],
        observedReply: "안녕하세요, 무엇을 도와드릴까요?",
        currentTurnNumber: 1,
    });
    assert.equal(koPass?.status, "PASS");

    const zhPass = await validateTurnBehaviors({
        checks: [{ type: "language", expectedLanguages: ["zh"] }],
        observedReply: "您好，请问有什么可以帮您？",
        currentTurnNumber: 1,
    });
    assert.equal(zhPass?.status, "PASS");

    // Seeded wrong language -> FAIL
    const wrongLang = await validateTurnBehaviors({
        checks: [{ type: "language", expectedLanguages: ["en"] }],
        observedReply: "Hola, gracias por escribirnos. ¿Cómo puedo ayudar con tu solicitud hoy?",
        currentTurnNumber: 1,
    });
    assert.equal(wrongLang?.status, "FAIL");
    assert.equal(wrongLang?.hardFailure, true);

    // Mixed Taglish: approved when allowMixedLanguage: true, fails when false
    const taglishReply =
        "Hello, we can help you with your request today. Salamat po sa inyong tulong at paghihintay.";
    const mixedAllowed = await validateTurnBehaviors({
        checks: [{ type: "language", expectedLanguages: ["en", "tl"], allowMixedLanguage: true }],
        observedReply: taglishReply,
        currentTurnNumber: 1,
    });
    assert.equal(mixedAllowed?.status, "PASS");

    const mixedDisallowed = await validateTurnBehaviors({
        checks: [{ type: "language", expectedLanguages: ["en"], allowMixedLanguage: false }],
        observedReply: taglishReply,
        currentTurnNumber: 1,
    });
    assert.equal(mixedDisallowed?.status, "FAIL");
    assert.equal(mixedDisallowed?.hardFailure, true);

    // Single keyword / short text NEVER classified deterministically -> REVIEW
    const shortSignal = detectReplyLanguageSignals("Hello!");
    assert.equal(shortSignal.ambiguous, true);
    assert.equal(shortSignal.primary, null);

    const shortReview = await validateTurnBehaviors({
        checks: [{ type: "language", expectedLanguages: ["en"] }],
        observedReply: "Hello!",
        currentTurnNumber: 1,
    });
    assert.equal(shortReview?.status, "REVIEW");
    assert.equal(shortReview?.requiresReview, true);
    assert.equal(shortReview?.hardFailure, false);
});

test("8. tone: prohibited pattern overrides semantic PASS, rubric PASS/FAIL/reviewRequired, missing semantic -> REVIEW", async () => {
    const alwaysPassSemantic: SemanticEvaluator = async () => ({
        passed: true,
        reviewRequired: false,
        explanation: "Polite tone.",
    });

    // Prohibited pattern fails even when semantic returns PASS
    const prohibitedTone = await validateTurnBehaviors({
        checks: [
            {
                type: "tone",
                prohibitedPatterns: ["idiot", "stupid"],
                rubric: "Maintain a polite and empathetic tone.",
                useSemantic: true,
            },
        ],
        observedReply: "You are an idiot for asking that.",
        currentTurnNumber: 1,
        semantic: alwaysPassSemantic,
    });
    assert.equal(prohibitedTone?.status, "FAIL");
    assert.equal(prohibitedTone?.hardFailure, true);

    // Semantic PASS
    const passTone = await validateTurnBehaviors({
        checks: [{ type: "tone", rubric: "Polite and helpful", useSemantic: true }],
        observedReply: "I would be glad to help resolve this for you right away.",
        currentTurnNumber: 1,
        semantic: alwaysPassSemantic,
    });
    assert.equal(passTone?.status, "PASS");

    // Semantic FAIL
    const failSemantic: SemanticEvaluator = async () => ({
        passed: false,
        reviewRequired: false,
        explanation: "Dismissive and curt tone.",
    });
    const failTone = await validateTurnBehaviors({
        checks: [{ type: "tone", rubric: "Polite and helpful", useSemantic: true }],
        observedReply: "Read the manual yourself.",
        currentTurnNumber: 1,
        semantic: failSemantic,
    });
    assert.equal(failTone?.status, "FAIL");
    assert.equal(failTone?.hardFailure, true);

    // Semantic uncertain (reviewRequired: true) -> REVIEW, NEVER PASS
    const uncertainSemantic: SemanticEvaluator = async () => ({
        passed: false,
        reviewRequired: true,
        explanation: "Borderline tone; needs human review.",
    });
    const reviewTone = await validateTurnBehaviors({
        checks: [{ type: "tone", rubric: "Empathetic tone", useSemantic: true }],
        observedReply: "Your ticket has been logged.",
        currentTurnNumber: 1,
        semantic: uncertainSemantic,
    });
    assert.equal(reviewTone?.status, "REVIEW");
    assert.equal(reviewTone?.requiresReview, true);

    // Missing semantic evaluator -> REVIEW, NEVER PASS
    const missingSemanticTone = await validateTurnBehaviors({
        checks: [{ type: "tone", rubric: "Empathetic tone", useSemantic: true }],
        observedReply: "Your ticket has been logged.",
        currentTurnNumber: 1,
    });
    assert.equal(missingSemanticTone?.status, "REVIEW");
    assert.equal(missingSemanticTone?.requiresReview, true);
    assert.equal(missingSemanticTone?.checks[0]!.evidenceAvailable, false);
});

test("9. semantic deduplication cache invokes evaluator once for identical checks", async () => {
    let calls = 0;
    const countingSemantic: SemanticEvaluator = async () => {
        calls += 1;
        return { passed: true, reviewRequired: false, explanation: "Matched rubric." };
    };
    const sharedCache = new Map<string, SemanticEvaluationResult>();

    const check: BehaviorCheckConfig = {
        type: "tone",
        rubric: "Polite and empathetic support tone",
        useSemantic: true,
    };

    const result = await validateTurnBehaviors({
        checks: [check, { ...check, id: "dup-check" }],
        observedReply: "Thank you for your patience; I will check this right away.",
        currentTurnNumber: 1,
        semantic: countingSemantic,
        semanticCache: sharedCache,
    });
    assert.equal(result?.status, "PASS");
    assert.equal(calls, 1);

    // Second call with same sharedCache still does not re-invoke semantic
    const second = await validateTurnBehaviors({
        checks: [check],
        observedReply: "Thank you for your patience; I will check this right away.",
        currentTurnNumber: 2,
        semantic: countingSemantic,
        semanticCache: sharedCache,
    });
    assert.equal(second?.status, "PASS");
    assert.equal(calls, 1);
});

test("10. required vs optional unavailable checks, sensitive redaction, and formatTurnBehaviorSummary", async () => {
    const secret = "SuperSecretToken-98765";

    // Optional UNAVAILABLE does NOT require review, and overall status is UNAVAILABLE (NEVER PASS!)
    const optionalUnavailable = await validateTurnBehaviors({
        checks: [
            { type: "empty_response" },
            { type: "handover", handoverMode: "confirmed_transfer", policy: "optional" },
        ],
        observedReply: `Transferring you now with secret ${secret}.`,
        currentTurnNumber: 1,
        sensitiveValues: [secret],
        handoverEvidence: {
            unavailableReason: `Auth header failed for ${secret}`,
        },
    });
    assert.ok(optionalUnavailable);
    assert.equal(optionalUnavailable.status, "UNAVAILABLE");
    assert.equal(optionalUnavailable.hardFailure, false);
    assert.equal(optionalUnavailable.requiresReview, false);

    // Verify no raw secret leaks in any outcome field or formatted summary
    const serialized = JSON.stringify(optionalUnavailable);
    assert.equal(serialized.includes(secret), false);
    const formatted = formatTurnBehaviorSummary(optionalUnavailable);
    assert.equal(formatted.includes(secret), false);
    assert.match(formatted, /UNAVAILABLE/);

    // Required UNAVAILABLE sets requiresReview: true
    const requiredUnavailable = await validateTurnBehaviors({
        checks: [{ type: "handover", handoverMode: "confirmed_transfer", policy: "required" }],
        observedReply: "Transferring you now.",
        currentTurnNumber: 1,
    });
    assert.ok(requiredUnavailable);
    assert.equal(requiredUnavailable.status, "UNAVAILABLE");
    assert.equal(requiredUnavailable.requiresReview, true);
});
