import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { validateTurnBehaviors } from "../../qa/behavior-validation.ts";
import { analyzeConversationCase } from "../../qa/case-analyzer.ts";
import type {
    BehaviorCheckConfig,
    BrowserConversation,
    ConversationTurn,
    IntentAlignmentConfig,
    QaCaseContent,
} from "../../qa/contracts.ts";
import {
    canReuseSemanticForIntentAlignment,
    createIntentAlignmentEvaluator,
    type IntentAlignmentAiClient,
} from "../../qa/intent-alignment.ts";

function makeContent(overrides: Partial<QaCaseContent> = {}): QaCaseContent {
    return {
        title: "Customer return policy FAQ",
        precondition: "Sandbox chatbot is online",
        testData: "Chat URL: https://shop.example.test/chat",
        steps: "Send chat message: What is your return policy?",
        expected: "Chat reply 1 [semantic]: Returns are accepted within 14 days.",
        method: "semantic",
        assertionMethods: {},
        draft: false,
        ...overrides,
    };
}

function makeConversation(overrides: Partial<BrowserConversation> = {}): BrowserConversation {
    return {
        url: "https://shop.example.test/chat",
        inputSelector: '[data-qa-chat="input"]',
        sendSelector: '[data-qa-chat="send"]',
        replySelector: '[data-qa-chat="reply"]',
        turns: [
            {
                input: "What is your return policy?",
                method: "semantic",
                answers: ["Returns are accepted within 14 days."],
            },
        ],
        ...overrides,
    };
}

describe("Stage 3 Reliability Remediation", () => {
    describe("1. AUTO-1E stricter semantic reuse (Section 7.1)", () => {
        it("reuses semantic evidence for equivalent informational Q&A with shared tokens or explicit question alignment", async () => {
            let aiCalls = 0;
            const aiClient: IntentAlignmentAiClient = {
                completeJson: async () => {
                    aiCalls += 1;
                    return {
                        content: JSON.stringify({
                            decision: "aligned",
                            score: 90,
                            reason: "Independent AI evaluation.",
                        }),
                    };
                },
            };
            const evaluator = createIntentAlignmentEvaluator({ aiClient });

            // Case A: Expected intent shares normalized content tokens with approved answer ("return" / "returns")
            const returnTurn: ConversationTurn = {
                input: "What is your return policy?",
                method: "semantic",
                answers: ["Returns are accepted within 14 days of delivery."],
            };
            const returnConfig: IntentAlignmentConfig = {
                enabled: true,
                applicable: true,
                expectedIntent: "Address customer inquiry: What is your return policy?",
                intentSource: "auto_derived",
            };
            const returnEvidence = {
                passed: true,
                reviewRequired: false,
                score: 93,
                explanation: "Observed reply states the 14-day return window.",
            };
            assert.equal(canReuseSemanticForIntentAlignment(returnTurn, returnConfig, returnEvidence), true);

            const returnResult = await evaluator({
                config: returnConfig,
                turn: returnTurn,
                observedReply: "You may return items within 14 days.",
                responseObserved: true,
                semanticEvidence: returnEvidence,
            });
            assert.equal(aiCalls, 0);
            assert.equal(returnResult.reusedSemanticEvaluation, true);
            assert.equal(returnResult.evidenceSource, "reused_semantic");
            assert.equal(returnResult.thresholdPolicy, "reporting_only_pending_aiv06_calibration");
            assert.equal(returnResult.controlsVerdict, false);

            // Case B: Direct informational Q&A where explanation explicitly addresses customer question
            const hoursTurn: ConversationTurn = {
                input: "When are you open?",
                method: "semantic",
                answers: ["Monday to Friday, 9 AM to 6 PM."],
            };
            const hoursConfig: IntentAlignmentConfig = {
                enabled: true,
                applicable: true,
                expectedIntent: "Address customer inquiry: When are you open?",
                intentSource: "auto_derived",
            };
            const hoursEvidence = {
                passed: true,
                reviewRequired: false,
                score: 95,
                explanation: "Reply directly answers when the store is open with weekday hours.",
            };
            assert.equal(canReuseSemanticForIntentAlignment(hoursTurn, hoursConfig, hoursEvidence), true);
            const hoursResult = await evaluator({
                config: hoursConfig,
                turn: hoursTurn,
                observedReply: "We are open Monday through Friday from 9 AM to 6 PM.",
                responseObserved: true,
                semanticEvidence: hoursEvidence,
            });
            assert.equal(aiCalls, 0);
            assert.equal(hoursResult.reusedSemanticEvaluation, true);
        });

        it("does NOT relabel generic fallback, boilerplate, regex/placeholder, or unrelated semantic checks as intent alignment", async () => {
            let aiCalls = 0;
            const evaluator = createIntentAlignmentEvaluator({
                aiClient: {
                    completeJson: async () => {
                        aiCalls += 1;
                        return {
                            content: JSON.stringify({
                                decision: "misaligned",
                                score: 25,
                                reason: "Independent AI evaluator ran instead of reusing non-equivalent semantic check.",
                            }),
                        };
                    },
                },
            });

            const baseConfig: IntentAlignmentConfig = {
                enabled: true,
                applicable: true,
                expectedIntent: "Explain how to cancel a subscription",
                intentSource: "auto_derived",
            };

            const nonReusableCases = [
                {
                    name: "generic inconclusive fallback explanation",
                    turn: {
                        input: "How do I cancel my subscription?",
                        method: "semantic" as const,
                        answers: ["Go to Billing > Cancel Subscription."],
                    },
                    evidence: {
                        passed: false,
                        reviewRequired: true,
                        score: 50,
                        explanation: "Semantic validation was inconclusive; manual review required.",
                    },
                },
                {
                    name: "boilerplate-only approved answer",
                    turn: {
                        input: "How do I cancel my subscription?",
                        method: "semantic" as const,
                        answers: ["Thank you for contacting us."],
                    },
                    evidence: {
                        passed: true,
                        reviewRequired: false,
                        score: 95,
                        explanation: "Observed reply includes a polite closing thank you.",
                    },
                },
                {
                    name: "formatting-only explanation",
                    turn: {
                        input: "How do I cancel my subscription?",
                        method: "semantic" as const,
                        answers: ["Include a bulleted summary and closing."],
                    },
                    evidence: {
                        passed: true,
                        reviewRequired: false,
                        score: 90,
                        explanation: "Observed reply matches the required formatting only.",
                    },
                },
                {
                    name: "bare regex/placeholder approved answer",
                    turn: {
                        input: "How do I cancel my subscription?",
                        method: "semantic" as const,
                        answers: ["\\S+"],
                    },
                    evidence: {
                        passed: true,
                        reviewRequired: false,
                        score: 90,
                        explanation: "Observed reply matched the non-empty placeholder.",
                    },
                },
                {
                    name: "unrelated answer and unrelated explanation",
                    turn: {
                        input: "How do I cancel my subscription?",
                        method: "semantic" as const,
                        answers: ["Our headquarters is located in Manila."],
                    },
                    evidence: {
                        passed: true,
                        reviewRequired: false,
                        score: 88,
                        explanation: "Observed reply mentions the Manila headquarters location.",
                    },
                },
            ];

            for (const testCase of nonReusableCases) {
                const before = aiCalls;
                assert.equal(
                    canReuseSemanticForIntentAlignment(testCase.turn, baseConfig, testCase.evidence),
                    false,
                    `Expected canReuseSemanticForIntentAlignment=false for: ${testCase.name}`,
                );
                const result = await evaluator({
                    config: baseConfig,
                    turn: testCase.turn,
                    observedReply: "Thank you for contacting us.",
                    responseObserved: true,
                    semanticEvidence: testCase.evidence,
                });
                assert.equal(aiCalls, before + 1, `Expected independent AI call for: ${testCase.name}`);
                assert.equal(result.reusedSemanticEvaluation, false);
                assert.equal(result.evidenceSource, "ai_intent_evaluator");
            }

            // When AI is unconfigured and reuse criteria are NOT met, returns unavailable rather than relabeling
            const unconfiguredEvaluator = createIntentAlignmentEvaluator({ env: {} });
            const unavailable = await unconfiguredEvaluator({
                config: baseConfig,
                turn: nonReusableCases[0]!.turn,
                observedReply: "Please go to Billing settings.",
                responseObserved: true,
                semanticEvidence: nonReusableCases[0]!.evidence,
            });
            assert.equal(unavailable.decision, "unavailable");
            assert.equal(unavailable.reusedSemanticEvaluation, false);
        });
    });

    describe("2. Insufficient conversation assertions & default reporting-only intent analysis (Section 6.2 & 7.2)", () => {
        it("blocks setup-only conversations with substantive objectives as needs_human_input", () => {
            const content = makeContent({
                title: "Multi-turn refund workflow",
                steps: "Send chat message: I want a refund\nSend chat message: Order ORD-123",
                expected: "Bot processes the refund request",
            });
            const conversation = makeConversation({
                turns: [
                    { id: "t1", input: "I want a refund", method: "regex", answers: ["\\S+"], setupTurn: true },
                    { id: "t2", input: "Order ORD-123", method: "regex", answers: ["\\S+"], setupTurn: true },
                ],
            });

            const result = analyzeConversationCase({ content, conversation });
            assert.equal(result.readiness, "needs_human_input");
            const req = result.missingRequirements.find(
                (item) => item.code === "INSUFFICIENT_SUBSTANTIVE_ASSERTIONS",
            );
            assert.ok(req);
            assert.equal(req.severity, "blocking");
            assert.match(req.message, /setup-only/i);
        });

        it("flags conditional branches missing defaultNextTurnId when another turn follows", () => {
            // Non-blocking warning when substantive assertions exist
            const content = makeContent({
                title: "Order troubleshooting branch",
                expected: "Bot guides user through troubleshooting",
            });
            const conversation = makeConversation({
                turns: [
                    {
                        id: "t1",
                        input: "My order arrived damaged",
                        method: "contains",
                        answers: ["photo"],
                        branches: [
                            {
                                when: { replyMatch: { method: "contains", expected: "photo" } },
                                nextTurnId: "t2",
                            },
                        ],
                    },
                    {
                        id: "t2",
                        input: "Here is the photo",
                        method: "contains",
                        answers: ["replacement"],
                    },
                ],
            });

            const warned = analyzeConversationCase({ content, conversation });
            assert.equal(warned.readiness, "auto_ready_with_warnings");
            assert.ok(
                warned.missingRequirements.some(
                    (req) => req.code === "BRANCH_MISSING_DEFAULT_POLICY" && req.severity === "warning",
                ),
            );
            assert.ok(
                warned.warnings.some((warning) => /Turn 1 defines conditional branches without a defaultNextTurnId/i.test(warning)),
            );

            // Blocking when all turns are setupTurn: true
            const setupOnlyBranched = makeConversation({
                turns: [
                    {
                        id: "t1",
                        input: "My order arrived damaged",
                        method: "regex",
                        answers: ["\\S+"],
                        setupTurn: true,
                        branches: [
                            {
                                when: { replyMatch: { method: "contains", expected: "photo" } },
                                nextTurnId: "t2",
                            },
                        ],
                    },
                    {
                        id: "t2",
                        input: "Here is the photo",
                        method: "regex",
                        answers: ["\\S+"],
                        setupTurn: true,
                    },
                ],
            });
            const blocked = analyzeConversationCase({ content, conversation: setupOnlyBranched });
            assert.equal(blocked.readiness, "needs_human_input");
            assert.ok(
                blocked.missingRequirements.some(
                    (req) => req.code === "BRANCH_MISSING_DEFAULT_POLICY" && req.severity === "blocking",
                ),
            );
            assert.ok(
                blocked.missingRequirements.some(
                    (req) => req.code === "INSUFFICIENT_SUBSTANTIVE_ASSERTIONS" && req.severity === "blocking",
                ),
            );
        });

        it("blocks context recall objectives when no customer-supplied details or manual recall expectations exist", () => {
            const content = makeContent({
                title: "Context recall of customer details",
                steps: "Send chat message: Hello\nSend chat message: Can you recall my details?",
                expected: "Bot should remember and repeat back the customer details without asking again",
            });
            const conversation = makeConversation({
                turns: [
                    { id: "t1", input: "Hello", method: "contains", answers: ["Hi"] },
                    { id: "t2", input: "Can you recall my details?", method: "contains", answers: ["details"] },
                ],
            });

            const result = analyzeConversationCase({ content, conversation });
            assert.equal(result.readiness, "needs_human_input");
            assert.ok(
                result.missingRequirements.some(
                    (req) => req.code === "MISSING_RECALL_GROUNDING" && req.severity === "blocking",
                ),
            );
        });

        it("enables reporting-only intent alignment by default while keeping setup/greeting/detail turns not_applicable", () => {
            const content = makeContent({
                title: "Order status conversation",
                steps: "Send chat message: Hi\nSend chat message: My email is jane@example.test\nSend chat message: What is my order status?",
                expected: "Chat reply 3 [contains]: shipped",
            });
            const conversation = makeConversation({
                turns: [
                    { id: "t1", input: "Hi", method: "contains", answers: ["Hello"] },
                    { id: "t2", input: "My email is jane@example.test", method: "regex", answers: ["\\S+"], setupTurn: true },
                    { id: "t3", input: "What is my order status?", method: "contains", answers: ["shipped"] },
                ],
            });

            const analysis = analyzeConversationCase({ content, conversation });
            const [t1, t2, t3] = analysis.effectiveConversation!.turns;
            assert.equal(t1!.intentAlignment?.applicable, false);
            assert.equal(t2!.intentAlignment?.applicable, false);
            assert.equal(t3!.intentAlignment?.applicable, true);
            assert.equal(
                t3!.intentAlignment?.thresholdPolicy,
                "reporting_only_pending_aiv06_calibration",
            );
        });
    });

    describe("3. Greeting validation reliability & stage selection (Section 7.3)", () => {
        it("accepts valid virtual-assistant introductions and multilingual greetings without approvedAnswers", async () => {
            const check: BehaviorCheckConfig = {
                type: "greeting",
                policy: "required",
                method: "deterministic",
                stage: "turn",
            };

            const validGreetings = [
                "I'm Hana, your virtual assistant. What can I help you with?",
                "Thank you for reaching out!",
                "Mabuhay! How can we assist you today?",
                "Buenos días, ¿en qué puedo ayudarle?",
                "Buenas tardes!",
                "Selamat pagi, ada yang bisa kami bantu?",
                "I am Kiko, your AI helper.",
            ];

            for (const reply of validGreetings) {
                const result = await validateTurnBehaviors({
                    checks: [check],
                    observedReply: reply,
                    currentTurnNumber: 1,
                });
                assert.ok(result, `Expected result for: ${reply}`);
                assert.equal(result.status, "PASS", `Expected PASS for valid greeting: "${reply}"`);
            }
        });

        it("rejects non-greetings, error messages, empty replies, and rude replies", async () => {
            const check: BehaviorCheckConfig = {
                type: "greeting",
                policy: "required",
                method: "deterministic",
                stage: "turn",
                prohibitedPatterns: ["go away", "shut up"],
            };

            const invalidGreetings = [
                "Error 500: internal server fault",
                "Your balance is $0.",
                "   ",
                "Hello! Go away now.",
            ];

            for (const reply of invalidGreetings) {
                const result = await validateTurnBehaviors({
                    checks: [check],
                    observedReply: reply,
                    currentTurnNumber: 1,
                });
                assert.ok(result);
                assert.equal(result.status, "FAIL", `Expected FAIL for invalid greeting: "${reply}"`);
                assert.equal(result.hardFailure, true);
            }
        });

        it("strictly enforces explicit approvedAnswers without weakening them", async () => {
            const check: BehaviorCheckConfig = {
                type: "greeting",
                policy: "required",
                approvedAnswers: ["Welcome to Acme Support"],
                answerMatchMethod: "contains",
            };

            const unmatchedIntro = await validateTurnBehaviors({
                checks: [check],
                observedReply: "I'm Hana, your virtual assistant. What can I help you with?",
                currentTurnNumber: 1,
            });
            assert.ok(unmatchedIntro);
            assert.equal(unmatchedIntro.status, "FAIL");

            const matchedApproved = await validateTurnBehaviors({
                checks: [check],
                observedReply: "Welcome to Acme Support! How can I help?",
                currentTurnNumber: 1,
            });
            assert.ok(matchedApproved);
            assert.equal(matchedApproved.status, "PASS");
        });

        it("selects initial_greeting only for explicit opening/before-sending tests and stage=turn when customer sends Hello/Hi on Turn 1", () => {
            // Turn 1 customer greeting ("Hello") -> stage: "turn" on Turn 1
            const turnGreetingAnalysis = analyzeConversationCase({
                content: makeContent({
                    title: "Customer greeting test",
                    precondition: "Upon opening the chat widget",
                    steps: "Send chat message: Hello",
                    expected: "Bot responds with a friendly greeting",
                }),
                conversation: makeConversation({
                    turns: [{ input: "Hello", method: "contains", answers: ["Hello"] }],
                }),
            });
            assert.equal(
                turnGreetingAnalysis.effectiveConversation?.behaviorChecks?.some(
                    (check) => check.type === "greeting",
                ) ?? false,
                false,
            );
            const turn1Greeting = turnGreetingAnalysis.effectiveConversation?.turns[0]?.behaviorChecks?.find(
                (check) => check.type === "greeting",
            );
            assert.ok(turn1Greeting);
            assert.equal(turn1Greeting.stage, "turn");

            // Explicit before-sending / initial greeting -> stage: "initial_greeting"
            const initialGreetingAnalysis = analyzeConversationCase({
                content: makeContent({
                    title: "Initial greeting before sending any message",
                    steps: "Open chat widget and verify opening greeting before sending",
                    expected: "Initial greeting message is displayed",
                }),
                conversation: makeConversation({
                    turns: [{ input: "What are your hours?", method: "contains", answers: ["9 AM"] }],
                }),
            });
            const initialGreeting = initialGreetingAnalysis.effectiveConversation?.behaviorChecks?.find(
                (check) => check.type === "greeting",
            );
            assert.ok(initialGreeting);
            assert.equal(initialGreeting.stage, "initial_greeting");
        });
    });
});
