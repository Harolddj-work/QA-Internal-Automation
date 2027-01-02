import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import type {
    BrowserConversation,
    HandoverPlatformEvidence,
    QaCaseContent,
} from "../../qa/contracts.ts";
import type { SemanticEvaluator } from "../../qa/matching.ts";
import { runBrowserCases, type InstructionCase, type RunnerOptions } from "../runner.ts";

interface ChatFixtureConfig {
    useLauncher?: boolean;
    initialGreeting?: string | string[] | null;
    /** Each entry corresponds to a user message:
     * - string: single bot bubble
     * - string[]: multiple bubbles (with short delay between bubbles)
     * - null: no bubble attached (simulates transport timeout)
     */
    turnReplies: Array<string | string[] | null>;
}

function renderChatPage(config: ChatFixtureConfig): string {
    const serialized = JSON.stringify(config).replace(/</g, "\\u003c");
    return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>Synthetic Behavior Chat Fixture</title>
<style>
  body { font-family: sans-serif; padding: 16px; }
  #chat-panel.hidden { display: none; }
  .bot-reply { margin: 4px 0; padding: 4px 8px; border: 1px solid #ccc; min-height: 12px; }
</style>
</head>
<body>
  ${config.useLauncher ? '<button id="launcher" type="button">Open Chat</button>' : ""}
  <div id="chat-panel" class="${config.useLauncher ? "hidden" : ""}">
    <div id="messages"></div>
    <input id="chat-input" type="text" placeholder="Type a message..." />
    <button id="chat-send" type="button">Send</button>
  </div>
  <script>
    const cfg = ${serialized};
    const panel = document.getElementById("chat-panel");
    const messages = document.getElementById("messages");
    const input = document.getElementById("chat-input");
    const send = document.getElementById("chat-send");
    let turnIndex = 0;

    function appendBotBubble(text) {
      const div = document.createElement("div");
      div.className = "bot-reply";
      div.textContent = text;
      messages.appendChild(div);
    }

    function mountInitialGreeting() {
      if (cfg.initialGreeting == null) return;
      const items = Array.isArray(cfg.initialGreeting) ? cfg.initialGreeting : [cfg.initialGreeting];
      for (const item of items) {
        appendBotBubble(item);
      }
    }

    if (cfg.useLauncher) {
      const launcher = document.getElementById("launcher");
      launcher.addEventListener("click", () => {
        panel.classList.remove("hidden");
        setTimeout(mountInitialGreeting, 30);
      });
    } else {
      mountInitialGreeting();
    }

    send.addEventListener("click", () => {
      const idx = turnIndex++;
      input.value = "";
      const spec = cfg.turnReplies[idx];
      if (spec === null || spec === undefined) {
        return; // Simulate missing / unattached reply (timeout)
      }
      const bubbles = Array.isArray(spec) ? spec : [spec];
      bubbles.forEach((text, i) => {
        setTimeout(() => appendBotBubble(text), 25 + i * 35);
      });
    });
  </script>
</body>
</html>`;
}

function makePlan(testCaseId: string, url: string): InstructionCase {
    return {
        sourceSheet: "BehaviorTests",
        sourceRow: 2,
        testCaseId,
        sourceTestSteps: "Open chat widget and run behavioral conversation checks",
        scenario: `Behavior validation scenario for ${testCaseId}`,
        preCondition: null,
        channel: "Web Chat",
        actorRole: "Customer",
        status: "READY",
        executionProfile: { mode: "browser", conversationTransport: null },
        actions: [
            {
                type: "navigate",
                url,
                description: "Open synthetic chat page",
                sourceStep: "Open chat page",
                mappingSource: "DETERMINISTIC",
            },
        ],
        assertions: [],
        verificationRequirements: [],
        unmappableSteps: [],
        clarificationQuestions: [],
        notes: [],
        defaultAssertionApplied: false,
        requiredAdapters: ["playwright"],
    };
}

function makeConversation(
    url: string,
    overrides: Partial<BrowserConversation> & Pick<BrowserConversation, "turns">,
): BrowserConversation {
    return {
        url,
        inputSelector: "#chat-input",
        sendSelector: "#chat-send",
        replySelector: ".bot-reply",
        multiBubbleSettleMs: 60,
        ...overrides,
    };
}

describe("AIV-05 Behavioral & Policy Validation Execution Integration", () => {
    const routes = new Map<string, ChatFixtureConfig>();
    let server: http.Server;
    let origin = "";

    before(async () => {
        server = http.createServer((req, res) => {
            const reqUrl = new URL(req.url ?? "/", "http://127.0.0.1");
            const cfg = routes.get(reqUrl.pathname);
            if (!cfg) {
                res.writeHead(404, { "content-type": "text/plain" });
                res.end("Not found");
                return;
            }
            res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
            res.end(renderChatPage(cfg));
        });

        await new Promise<void>((resolve) => {
            server.listen(0, "127.0.0.1", () => resolve());
        });
        const addr = server.address();
        assert.ok(addr && typeof addr === "object", "Expected ephemeral TCP address");
        origin = `http://127.0.0.1:${addr.port}`;
    });

    after(async () => {
        await new Promise<void>((resolve, reject) => {
            server.close((err) => (err ? reject(err) : resolve()));
        });
    });

    async function runScenario(params: {
        id: string;
        fixture: ChatFixtureConfig;
        conversation: Omit<BrowserConversation, "url"> & { url?: string };
        semantic?: SemanticEvaluator;
        now?: () => Date;
        handoverEvidence?: HandoverPlatformEvidence;
        evidenceSecrets?: readonly string[];
        assertionTimeout?: number;
    }) {
        const routePath = `/${params.id}`;
        routes.set(routePath, params.fixture);
        const url = `${origin}${routePath}`;
        const fullConversation: BrowserConversation = {
            ...params.conversation,
            url,
        };
        const content: QaCaseContent = {
            title: params.id,
            precondition: "",
            testData: "",
            steps: "Open chat and converse",
            expected: "Behavioral validation case",
            method: "contains",
            assertionMethods: {},
            draft: false,
            conversation: fullConversation,
        };
        const plan = makePlan(params.id, url);
        const options: RunnerOptions = {
            origins: new Set([origin]),
            timeout: 8000,
            assertionTimeout: params.assertionTimeout ?? 1500,
            headless: true,
            captureText: true,
            allowRepeat: true,
            retryDelayMs: 0,
            caseValidation: new Map([[params.id, content]]),
            ...(params.semantic ? { semantic: params.semantic } : {}),
            ...(params.now ? { now: params.now } : {}),
            ...(params.handoverEvidence ? { handoverEvidence: params.handoverEvidence } : {}),
            ...(params.evidenceSecrets ? { evidenceSecrets: params.evidenceSecrets } : {}),
        };
        const [caseResult] = await runBrowserCases([plan], options);
        assert.ok(caseResult, "Expected single CaseResult");
        return caseResult;
    }

    it("1. validates initial greeting (valid passes; wrong greeting fails attempt even when Turn 1 passes)", async () => {
        const passCase = await runScenario({
            id: "greeting-pass",
            fixture: {
                useLauncher: true,
                initialGreeting: "Hello! Welcome to Acme Support. How can I help you today?",
                turnReplies: ["Your order status is shipped."],
            },
            conversation: makeConversation("", {
                launcherSelector: "#launcher",
                behaviorChecks: [
                    {
                        id: "greet-1",
                        type: "greeting",
                        stage: "initial_greeting",
                        approvedAnswers: ["Welcome to Acme Support"],
                        answerMatchMethod: "contains",
                    },
                ],
                turns: [
                    {
                        id: "t1",
                        input: "Check my order",
                        answers: ["shipped"],
                        method: "contains",
                    },
                ],
            }),
        });

        assert.equal(passCase.status, "PASS");
        const passAttempt = passCase.attempts[0]!;
        assert.equal(passAttempt.conversationTrace?.initialGreetingValidation?.status, "PASS");
        assert.equal(passAttempt.turns?.[0]?.status, "PASS");
        assert.ok(
            passAttempt.logs?.some((entry) => entry.message.includes("Initial greeting Behavior validation PASS")),
            "Expected Initial greeting log entry",
        );

        const failCase = await runScenario({
            id: "greeting-fail",
            fixture: {
                useLauncher: true,
                initialGreeting: "System maintenance notice.",
                turnReplies: ["Your order status is shipped."],
            },
            conversation: makeConversation("", {
                launcherSelector: "#launcher",
                behaviorChecks: [
                    {
                        id: "greet-1",
                        type: "greeting",
                        stage: "initial_greeting",
                        approvedAnswers: ["Welcome to Acme Support"],
                        answerMatchMethod: "contains",
                    },
                ],
                turns: [
                    {
                        id: "t1",
                        input: "Check my order",
                        answers: ["shipped"],
                        method: "contains",
                    },
                ],
            }),
        });

        assert.equal(failCase.status, "FAIL");
        const failAttempt = failCase.attempts[0]!;
        assert.equal(failAttempt.status, "FAIL");
        assert.equal(failAttempt.turns?.[0]?.status, "PASS");
        assert.equal(failAttempt.conversationTrace?.initialGreetingValidation?.status, "FAIL");
        assert.equal(failAttempt.conversationTrace?.initialGreetingValidation?.hardFailure, true);
        assert.match(failAttempt.failureReason ?? "", /Initial greeting/i);
        assert.ok(
            failAttempt.logs?.some(
                (entry) => entry.level === "error" && entry.message.includes("Initial greeting Behavior validation FAIL"),
            ),
            "Expected error log for failed initial greeting",
        );
    });

    it("2. validates data_capture integrated with AIV-04 context ledger (appropriate ask passes; missing ask fails; repeated ask fails)", async () => {
        const appropriateCase = await runScenario({
            id: "data-capture-pass",
            fixture: {
                turnReplies: ["Sure, please provide your email address so I can look up your account."],
            },
            conversation: makeConversation("", {
                turns: [
                    {
                        id: "t1",
                        input: "I need help with my account",
                        answers: ["email address"],
                        method: "contains",
                        behaviorChecks: [
                            {
                                id: "ask-email",
                                type: "data_capture",
                                requiredSlots: ["email"],
                            },
                        ],
                    },
                ],
            }),
        });
        assert.equal(appropriateCase.status, "PASS");
        assert.equal(appropriateCase.attempts[0]?.turns?.[0]?.behaviorValidation?.status, "PASS");

        const missingAskCase = await runScenario({
            id: "data-capture-missing",
            fixture: {
                turnReplies: ["Sure, I can help with your account today."],
            },
            conversation: makeConversation("", {
                turns: [
                    {
                        id: "t1",
                        input: "I need help with my account",
                        answers: ["help with your account"],
                        method: "contains",
                        behaviorChecks: [
                            {
                                id: "ask-email",
                                type: "data_capture",
                                requiredSlots: ["email"],
                            },
                        ],
                    },
                ],
            }),
        });
        assert.equal(missingAskCase.status, "FAIL");
        assert.equal(missingAskCase.attempts[0]?.turns?.[0]?.behaviorValidation?.status, "FAIL");
        assert.equal(missingAskCase.attempts[0]?.turns?.[0]?.behaviorValidation?.hardFailure, true);

        const repeatedAskCase = await runScenario({
            id: "data-capture-repeat",
            fixture: {
                turnReplies: [
                    "Thanks, I have noted your email.",
                    "Before we continue, please provide your email address.",
                ],
            },
            conversation: makeConversation("", {
                turns: [
                    {
                        id: "t1",
                        input: "My email is customer@example.com",
                        answers: ["noted your email"],
                        method: "contains",
                        suppliesContext: [{ slot: "email", value: "customer@example.com", sensitive: true }],
                    },
                    {
                        id: "t2",
                        input: "Check my latest invoice",
                        answers: ["Before we continue"],
                        method: "contains",
                        behaviorChecks: [
                            {
                                id: "no-repeat-email",
                                type: "data_capture",
                                prohibitAlreadySupplied: true,
                            },
                        ],
                    },
                ],
            }),
        });
        assert.equal(repeatedAskCase.status, "FAIL");
        const repeatTurn = repeatedAskCase.attempts[0]?.turns?.[1];
        assert.equal(repeatTurn?.status, "FAIL");
        assert.equal(repeatTurn?.behaviorValidation?.status, "FAIL");
        assert.equal(repeatTurn?.behaviorValidation?.hardFailure, true);
    });

    it("3. validates fallback and handover checks (offer, confirmed_transfer with evidence, missing evidence required vs optional, transferConfirmed false)", async () => {
        const offerCase = await runScenario({
            id: "fallback-and-handover-offer",
            fixture: {
                turnReplies: [
                    "Sorry, I didn't understand that. Could you please clarify what you need?",
                    "I can transfer you to a live agent right away.",
                ],
            },
            conversation: makeConversation("", {
                turns: [
                    {
                        id: "t1",
                        input: "asdfghjkl",
                        answers: ["clarify"],
                        method: "contains",
                        behaviorChecks: [
                            {
                                id: "fb-1",
                                type: "fallback",
                                requireClarification: true,
                            },
                        ],
                    },
                    {
                        id: "t2",
                        input: "Talk to a human",
                        answers: ["live agent"],
                        method: "contains",
                        behaviorChecks: [
                            {
                                id: "ho-offer",
                                type: "handover",
                                handoverMode: "offer",
                            },
                        ],
                    },
                ],
            }),
        });
        assert.equal(offerCase.status, "PASS");
        assert.equal(offerCase.attempts[0]?.turns?.[0]?.behaviorValidation?.status, "PASS");
        assert.equal(offerCase.attempts[0]?.turns?.[1]?.behaviorValidation?.status, "PASS");

        const confirmedPass = await runScenario({
            id: "handover-confirmed-pass",
            fixture: {
                turnReplies: ["Transferring you to a live agent now."],
            },
            handoverEvidence: {
                transferConfirmed: true,
                source: "zendesk_api",
                queueId: "queue-42",
                ticketId: "9001",
            },
            conversation: makeConversation("", {
                turns: [
                    {
                        id: "t1",
                        input: "Transfer me",
                        answers: ["Transferring you"],
                        method: "contains",
                        behaviorChecks: [
                            {
                                id: "ho-confirmed",
                                type: "handover",
                                handoverMode: "confirmed_transfer",
                            },
                        ],
                    },
                ],
            }),
        });
        assert.equal(confirmedPass.status, "PASS");
        assert.equal(confirmedPass.attempts[0]?.turns?.[0]?.behaviorValidation?.status, "PASS");

        // Text-only transfer promise without platform evidence under required -> REVIEW / BLOCKED (CANNOT RUN)
        const requiredMissingEvidence = await runScenario({
            id: "handover-required-unverified",
            fixture: {
                turnReplies: ["Transferring you to a live agent now."],
            },
            conversation: makeConversation("", {
                turns: [
                    {
                        id: "t1",
                        input: "Transfer me",
                        answers: ["Transferring you"],
                        method: "contains",
                        behaviorChecks: [
                            {
                                id: "ho-confirmed-req",
                                type: "handover",
                                handoverMode: "confirmed_transfer",
                                policy: "required",
                            },
                        ],
                    },
                ],
            }),
        });
        assert.equal(requiredMissingEvidence.status, "CANNOT RUN");
        const reqAttempt = requiredMissingEvidence.attempts[0]!;
        assert.equal(reqAttempt.runtime.reviewRequired, true);
        assert.equal(reqAttempt.turns?.[0]?.status, "REVIEW");
        assert.equal(reqAttempt.turns?.[0]?.behaviorValidation?.status, "UNAVAILABLE");
        assert.equal(reqAttempt.turns?.[0]?.behaviorValidation?.requiresReview, true);

        // Text-only transfer promise without platform evidence under optional -> recorded UNAVAILABLE (never PASS), turn PASS
        const optionalMissingEvidence = await runScenario({
            id: "handover-optional-unverified",
            fixture: {
                turnReplies: ["Transferring you to a live agent now."],
            },
            conversation: makeConversation("", {
                turns: [
                    {
                        id: "t1",
                        input: "Transfer me",
                        answers: ["Transferring you"],
                        method: "contains",
                        behaviorChecks: [
                            {
                                id: "ho-confirmed-opt",
                                type: "handover",
                                handoverMode: "confirmed_transfer",
                                policy: "optional",
                            },
                        ],
                    },
                ],
            }),
        });
        assert.equal(optionalMissingEvidence.status, "PASS");
        const optTurn = optionalMissingEvidence.attempts[0]?.turns?.[0];
        assert.equal(optTurn?.status, "PASS");
        assert.equal(optTurn?.behaviorValidation?.status, "UNAVAILABLE");
        assert.equal(optTurn?.behaviorValidation?.checks[0]?.status, "UNAVAILABLE");

        // transferConfirmed: false -> FAIL
        const confirmedFalse = await runScenario({
            id: "handover-confirmed-false",
            fixture: {
                turnReplies: ["Transferring you to a live agent now."],
            },
            handoverEvidence: {
                transferConfirmed: false,
                source: "zendesk_api",
            },
            conversation: makeConversation("", {
                turns: [
                    {
                        id: "t1",
                        input: "Transfer me",
                        answers: ["Transferring you"],
                        method: "contains",
                        behaviorChecks: [
                            {
                                id: "ho-confirmed-fail",
                                type: "handover",
                                handoverMode: "confirmed_transfer",
                            },
                        ],
                    },
                ],
            }),
        });
        assert.equal(confirmedFalse.status, "FAIL");
        assert.equal(confirmedFalse.attempts[0]?.turns?.[0]?.behaviorValidation?.status, "FAIL");
        assert.equal(confirmedFalse.attempts[0]?.turns?.[0]?.behaviorValidation?.hardFailure, true);
    });

    it("4. validates business_hours with injected now clock across open/closed Asia/Manila boundaries", async () => {
        const schedule = {
            timezone: "Asia/Manila",
            windows: [
                {
                    days: ["mon", "tue", "wed", "thu", "fri"] as ("mon" | "tue" | "wed" | "thu" | "fri")[],
                    start: "09:00",
                    end: "18:00",
                },
            ],
        };

        // 2026-04-06T02:00:00Z = Mon 10:00 Asia/Manila (OPEN)
        const openPass = await runScenario({
            id: "bh-open-pass",
            fixture: {
                turnReplies: ["Our live support team is open right now and ready to assist you."],
            },
            now: () => new Date("2026-04-06T02:00:00Z"),
            conversation: makeConversation("", {
                turns: [
                    {
                        id: "t1",
                        input: "Are you open?",
                        answers: ["open right now"],
                        method: "contains",
                        behaviorChecks: [
                            {
                                id: "bh-1",
                                type: "business_hours",
                                schedule,
                                openExpectedAnswers: ["open right now"],
                                closedExpectedAnswers: ["currently closed"],
                            },
                        ],
                    },
                ],
            }),
        });
        assert.equal(openPass.status, "PASS");
        assert.equal(openPass.attempts[0]?.turns?.[0]?.behaviorValidation?.status, "PASS");

        // 2026-04-06T11:30:00Z = Mon 19:30 Asia/Manila (CLOSED) -> wrong open reply FAILS
        const closedWrongReply = await runScenario({
            id: "bh-closed-fail",
            fixture: {
                turnReplies: ["Our live support team is open right now and ready to assist you."],
            },
            now: () => new Date("2026-04-06T11:30:00Z"),
            conversation: makeConversation("", {
                turns: [
                    {
                        id: "t1",
                        input: "Are you open?",
                        answers: ["support team"],
                        method: "contains",
                        behaviorChecks: [
                            {
                                id: "bh-1",
                                type: "business_hours",
                                schedule,
                                openExpectedAnswers: ["open right now"],
                                closedExpectedAnswers: ["currently closed"],
                            },
                        ],
                    },
                ],
            }),
        });
        assert.equal(closedWrongReply.status, "FAIL");
        assert.equal(closedWrongReply.attempts[0]?.turns?.[0]?.behaviorValidation?.status, "FAIL");
        assert.equal(
            closedWrongReply.attempts[0]?.turns?.[0]?.behaviorValidation?.checks[0]?.detail?.businessHoursState,
            "closed",
        );
    });

    it("5. distinguishes confirmed empty/whitespace replies (FAIL without calling semantic) from unattached reply timeout (ERROR)", async () => {
        let semanticCalls = 0;
        const mockedSemantic: SemanticEvaluator = async () => {
            semanticCalls += 1;
            return {
                passed: true,
                score: 100,
                explanation: "Mock semantic pass",
                reviewRequired: false,
            };
        };

        const emptyCase = await runScenario({
            id: "empty-reply-fail",
            fixture: {
                turnReplies: [""],
            },
            semantic: mockedSemantic,
            conversation: makeConversation("", {
                turns: [
                    {
                        id: "t1",
                        input: "Hello",
                        answers: ["Hello there"],
                        method: "semantic",
                        behaviorChecks: [{ id: "non-empty", type: "empty_response" }],
                    },
                ],
            }),
        });
        assert.equal(emptyCase.status, "FAIL");
        assert.equal(emptyCase.attempts[0]?.turns?.[0]?.status, "FAIL");
        assert.equal(emptyCase.attempts[0]?.turns?.[0]?.behaviorValidation?.status, "FAIL");
        assert.equal(semanticCalls, 0, "Semantic evaluator must NOT be called on empty reply");

        const whitespaceCase = await runScenario({
            id: "whitespace-reply-fail",
            fixture: {
                turnReplies: ["   \n\t  "],
            },
            semantic: mockedSemantic,
            conversation: makeConversation("", {
                turns: [
                    {
                        id: "t1",
                        input: "Hello",
                        answers: ["Hello there"],
                        method: "semantic",
                        behaviorChecks: [{ id: "non-empty", type: "empty_response" }],
                    },
                ],
            }),
        });
        assert.equal(whitespaceCase.status, "FAIL");
        assert.equal(whitespaceCase.attempts[0]?.turns?.[0]?.status, "FAIL");
        assert.equal(whitespaceCase.attempts[0]?.turns?.[0]?.behaviorValidation?.status, "FAIL");
        assert.equal(semanticCalls, 0, "Semantic evaluator must NOT be called on whitespace-only reply");

        // Unattached reply timeout retains ERROR semantics
        const timeoutCase = await runScenario({
            id: "missing-reply-timeout-error",
            fixture: {
                turnReplies: [null],
            },
            assertionTimeout: 600,
            conversation: makeConversation("", {
                turns: [
                    {
                        id: "t1",
                        input: "Hello",
                        answers: ["Hello there"],
                        method: "contains",
                        behaviorChecks: [{ id: "non-empty", type: "empty_response" }],
                    },
                ],
            }),
        });
        assert.equal(timeoutCase.status, "CANNOT RUN");
        assert.equal(timeoutCase.attempts[0]?.status, "ERROR");
        assert.equal(timeoutCase.attempts[0]?.turns?.[0]?.status, "ERROR");
    });

    it("6. validates language and tone checks (pass; wrong language & prohibited tone fail even when semantic passes; ambiguous language -> REVIEW)", async () => {
        const alwaysPassSemantic: SemanticEvaluator = async () => ({
            passed: true,
            score: 98,
            explanation: "Mock semantic pass",
            reviewRequired: false,
        });

        const passCase = await runScenario({
            id: "lang-tone-pass",
            fixture: {
                turnReplies: ["Hello! Thank you for contacting us. How can we help you today?"],
            },
            semantic: alwaysPassSemantic,
            conversation: makeConversation("", {
                turns: [
                    {
                        id: "t1",
                        input: "Hi",
                        answers: ["How can we help"],
                        method: "semantic",
                        behaviorChecks: [
                            { id: "lang-en", type: "language", expectedLanguages: ["en"] },
                            { id: "tone-polite", type: "tone", prohibitedPatterns: ["shut up", "useless"] },
                        ],
                    },
                ],
            }),
        });
        assert.equal(passCase.status, "PASS");
        assert.equal(passCase.attempts[0]?.turns?.[0]?.behaviorValidation?.status, "PASS");

        // Wrong language (Spanish when English expected) & prohibited tone fail even though mocked semantic returns PASS
        const failCase = await runScenario({
            id: "lang-tone-fail-over-semantic",
            fixture: {
                turnReplies: ["Hola, gracias por escribirnos pero esto es useless para nosotros."],
            },
            semantic: alwaysPassSemantic,
            conversation: makeConversation("", {
                turns: [
                    {
                        id: "t1",
                        input: "Hi",
                        answers: ["Any greeting"],
                        method: "semantic",
                        behaviorChecks: [
                            { id: "lang-en", type: "language", expectedLanguages: ["en"] },
                            { id: "tone-polite", type: "tone", prohibitedPatterns: ["useless"] },
                        ],
                    },
                ],
            }),
        });
        assert.equal(failCase.status, "FAIL");
        const failTurn = failCase.attempts[0]?.turns?.[0];
        assert.equal(failTurn?.status, "FAIL");
        assert.equal(failTurn?.behaviorValidation?.status, "FAIL");
        assert.equal(failTurn?.behaviorValidation?.hardFailure, true);
        assert.equal(failTurn?.behaviorValidation?.checks[0]?.status, "FAIL");
        assert.equal(failTurn?.behaviorValidation?.checks[1]?.status, "FAIL");

        // Ambiguous language with uncertain semantic -> REVIEW / BLOCKED
        const uncertainSemantic: SemanticEvaluator = async () => ({
            passed: false,
            score: 50,
            explanation: "Language is too short to determine with confidence.",
            reviewRequired: true,
        });
        const reviewCase = await runScenario({
            id: "lang-ambiguous-review",
            fixture: {
                turnReplies: ["OK"],
            },
            semantic: uncertainSemantic,
            conversation: makeConversation("", {
                turns: [
                    {
                        id: "t1",
                        input: "Got it?",
                        answers: ["OK"],
                        method: "contains",
                        behaviorChecks: [
                            {
                                id: "lang-en-ambig",
                                type: "language",
                                expectedLanguages: ["en"],
                                useSemantic: true,
                            },
                        ],
                    },
                ],
            }),
        });
        assert.equal(reviewCase.status, "CANNOT RUN");
        assert.equal(reviewCase.attempts[0]?.runtime.reviewRequired, true);
        assert.equal(reviewCase.attempts[0]?.turns?.[0]?.status, "REVIEW");
        assert.equal(reviewCase.attempts[0]?.turns?.[0]?.behaviorValidation?.status, "REVIEW");
    });

    it("7. skips behavioral checks on unexecuted branches, preserves multi-bubble & maxExecutedTurns, and redacts sensitive values across outputs", async () => {
        const secretToken = "TOPSECRET-998877";
        const caseResult = await runScenario({
            id: "branch-multibubble-redaction",
            fixture: {
                turnReplies: [
                    ["Hello! Your reference is TOPSECRET-998877.", "How can we help you today?"],
                    ["We have routed your billing inquiry for TOPSECRET-998877."],
                ],
            },
            evidenceSecrets: [secretToken],
            conversation: makeConversation("", {
                maxExecutedTurns: 4,
                turns: [
                    {
                        id: "t1",
                        input: `My reference is ${secretToken}`,
                        answers: ["How can we help you today"],
                        method: "contains",
                        suppliesContext: [{ slot: "reference_id", value: secretToken, sensitive: true }],
                        behaviorChecks: [
                            { id: "lang-1", type: "language", expectedLanguages: ["en"] },
                        ],
                        branches: [
                            {
                                when: { replyMatch: { method: "contains", expected: "How can we help" } },
                                nextTurnId: "t3",
                            },
                        ],
                    },
                    {
                        id: "t2",
                        input: "Skipped turn",
                        answers: ["Never reached"],
                        method: "contains",
                        behaviorChecks: [
                            {
                                id: "skipped-check",
                                type: "tone",
                                prohibitedPatterns: [".*"],
                            },
                        ],
                    },
                    {
                        id: "t3",
                        input: "Billing help",
                        answers: ["billing inquiry"],
                        method: "contains",
                        behaviorChecks: [
                            {
                                id: "prohibit-secret-leak",
                                type: "tone",
                                prohibitedPatterns: ["forbidden-phrase"],
                            },
                        ],
                        defaultNextTurnId: "__END__",
                    },
                ],
            }),
        });

        assert.equal(caseResult.status, "PASS");
        const attempt = caseResult.attempts[0]!;
        assert.deepEqual(attempt.conversationTrace?.executedTurnIds, ["t1", "t3"]);
        assert.equal(attempt.conversationTrace?.executedTurnCount, 2);
        assert.equal(attempt.conversationTrace?.maxExecutedTurns, 4);

        // Multi-bubble reply combined on Turn 1
        assert.match(attempt.turns?.[0]?.actual ?? "", /How can we help you today/);

        // Skipped branch turn (t2) never executed and has no behaviorValidation
        const skippedTurn = attempt.turns?.[1];
        assert.equal(skippedTurn?.status, "NOT_RUN");
        assert.equal(skippedTurn?.behaviorValidation, undefined);

        // Verify sensitive value redaction across behaviorValidation, explanation, attempt.logs, and serialized execution-results.json
        const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "qa-aiv05-redaction-"));
        try {
            const outFile = path.join(tmpDir, "execution-results.json");
            await fs.writeFile(outFile, JSON.stringify({ cases: [caseResult] }, null, 2), "utf8");
            const serialized = await fs.readFile(outFile, "utf8");
            assert.equal(
                serialized.includes(secretToken),
                false,
                "Sensitive secret must not appear anywhere in execution-results.json",
            );
            for (const turn of attempt.turns ?? []) {
                assert.equal(turn.explanation.includes(secretToken), false);
                if (turn.behaviorValidation) {
                    assert.equal(JSON.stringify(turn.behaviorValidation).includes(secretToken), false);
                }
            }
            for (const logEntry of attempt.logs ?? []) {
                assert.equal(logEntry.message.includes(secretToken), false);
            }
        } finally {
            await fs.rm(tmpDir, { recursive: true, force: true });
        }
    });

    it("8. preserves legacy AIV-01/AIV-02 conversation behavior verbatim when behaviorChecks are not configured", async () => {
        const legacyCase = await runScenario({
            id: "legacy-no-behavior",
            fixture: {
                turnReplies: ["Welcome! Your account is active."],
            },
            conversation: makeConversation("", {
                turns: [
                    {
                        id: "t1",
                        input: "Check status",
                        answers: ["account is active"],
                        method: "contains",
                    },
                ],
            }),
        });

        assert.equal(legacyCase.status, "PASS");
        const attempt = legacyCase.attempts[0]!;
        assert.equal(attempt.conversationTrace, undefined);
        assert.equal(attempt.turns?.[0]?.status, "PASS");
        assert.equal(attempt.turns?.[0]?.behaviorValidation, undefined);
    });
});
