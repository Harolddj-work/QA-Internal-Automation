import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, test } from "node:test";
import { chromium, type Browser, type Page } from "playwright";
import {
    conversationBranchEndTarget,
    qaOutcome,
    type BrowserConversation,
    type NluCaptureSourceConfig,
} from "../../qa/contracts.ts";
import type { SemanticEvaluator } from "../../qa/matching.ts";
import { formatTurnNluSummary, planTurnResults, runBrowserConversation } from "../browser-conversation.ts";
import {
    evaluateTurnBranchTransition,
    formatTurnBranchSummary,
    hasBranchingConfiguration,
    validateConversationGraph,
} from "../conversation-branching.ts";
import {
    ConversationContextLedger,
    evaluateRepeatedDataRequests,
    formatTurnContextSummary,
    hasContextConfiguration,
} from "../conversation-context.ts";
import { redactEvidenceValue } from "../evidence.ts";
import {
    scrubConversationTraceForPersistence,
    scrubTurnForPersistence,
    type AttemptResult,
} from "../results.ts";

interface ChatTurnResponse {
    reply?: string;
    replies?: string[];
    bubbleDelayMs?: number;
    nlu?: {
        intent?: string | null;
        confidence?: number | null;
        entities?: Record<string, string>;
    };
    suppressBubble?: boolean;
}

type ScenarioResponder = (input: {
    message: string;
    sessionId: string;
    turnInSession: number;
}) => ChatTurnResponse;

let server: Server;
let baseUrl: string;
let browser: Browser;
let activeResponder: ScenarioResponder = ({ message }) => ({ reply: `Echo: ${message}` });
let sessionCounter = 0;
const sessionTurnCounts = new Map<string, number>();

const CHAT_HTML = `<!doctype html>
<html>
<head><meta charset="utf-8"><title>Synthetic Chat Fixture</title></head>
<body>
  <div id="messages"></div>
  <input id="msg" type="text" />
  <button id="send" type="button">Send</button>
  <script>
    const input = document.getElementById('msg');
    const send = document.getElementById('send');
    const messages = document.getElementById('messages');
    function appendBubble(text) {
      const div = document.createElement('div');
      div.className = 'bot';
      div.textContent = text;
      messages.appendChild(div);
    }
    send.addEventListener('click', async () => {
      const text = input.value;
      input.value = '';
      const resp = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ message: text }),
      });
      const data = await resp.json();
      if (data.suppressBubble) return;
      if (Array.isArray(data.replies) && data.replies.length > 0) {
        appendBubble(data.replies[0]);
        for (let i = 1; i < data.replies.length; i += 1) {
          const delay = (data.bubbleDelayMs ?? 40) * i;
          const bubbleText = data.replies[i];
          setTimeout(() => appendBubble(bubbleText), delay);
        }
      } else if (typeof data.reply === 'string') {
        appendBubble(data.reply);
      }
    });
  </script>
</body>
</html>`;

function readBody(req: IncomingMessage): Promise<string> {
    return new Promise((resolve, reject) => {
        const chunks: Buffer[] = [];
        req.on("data", (chunk: Buffer) => chunks.push(chunk));
        req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
        req.on("error", reject);
    });
}

function getCookie(req: IncomingMessage, name: string): string | null {
    const header = req.headers.cookie;
    if (!header) return null;
    for (const part of header.split(";")) {
        const [k, ...rest] = part.trim().split("=");
        if (k === name) return rest.join("=");
    }
    return null;
}

function makeConversation(
    turns: BrowserConversation["turns"],
    extra: Partial<BrowserConversation> = {},
): BrowserConversation {
    return {
        url: `${baseUrl}/chat`,
        inputSelector: "#msg",
        sendSelector: "#send",
        replySelector: ".bot",
        multiBubbleSettleMs: 0,
        turns,
        ...extra,
    };
}

function makeHttpNluSource(): NluCaptureSourceConfig {
    return {
        id: "local-chat-nlu",
        type: "http_json",
        origin: baseUrl,
        urlPathPrefix: "/api/chat",
        confidenceScale: "0_1",
        paths: {
            intentPath: "nlu.intent",
            confidencePath: "nlu.confidence",
            entitiesPath: "nlu.entities",
        },
        captureWindowMs: 500,
    };
}

async function withFreshPage<T>(fn: (page: Page) => Promise<T>): Promise<T> {
    const context = await browser.newContext();
    const page = await context.newPage();
    try {
        await page.goto(`${baseUrl}/chat`);
        return await fn(page);
    } finally {
        await context.close();
    }
}

before(async () => {
    server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
        const url = new URL(req.url ?? "/", "http://127.0.0.1");
        let sid = getCookie(req, "sid");
        if (!sid) {
            sessionCounter += 1;
            sid = `sess-${sessionCounter}`;
            res.setHeader("Set-Cookie", `sid=${sid}; Path=/`);
        }

        if (req.method === "GET" && url.pathname === "/chat") {
            res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
            res.end(CHAT_HTML);
            return;
        }

        if (req.method === "POST" && url.pathname === "/api/chat") {
            const raw = await readBody(req);
            const parsed = JSON.parse(raw) as { message?: string };
            const turnInSession = (sessionTurnCounts.get(sid) ?? 0) + 1;
            sessionTurnCounts.set(sid, turnInSession);
            const payload = activeResponder({
                message: parsed.message ?? "",
                sessionId: sid,
                turnInSession,
            });
            res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
            res.end(JSON.stringify(payload));
            return;
        }

        res.writeHead(404);
        res.end("Not found");
    });

    await new Promise<void>((resolve) => {
        server.listen(0, "127.0.0.1", () => resolve());
    });
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
    browser = await chromium.launch({ headless: true });
});

after(async () => {
    await browser?.close();
    await new Promise<void>((resolve) => server?.close(() => resolve()));
});

describe("AIV-04 Multi-turn Conversation, Branching & Context Validation", () => {
    test("1. Legacy linear conversation returns undefined trace and preserves verdicts", async () => {
        activeResponder = ({ message }) => ({
            reply: message.includes("hello") ? "Welcome to support!" : "Here is your status.",
        });

        const conversation = makeConversation([
            { input: "hello", method: "contains", answers: ["Welcome"] },
            { input: "status", method: "contains", answers: ["status"] },
        ]);
        assert.equal(hasBranchingConfiguration(conversation), false);
        assert.equal(hasContextConfiguration(conversation), false);

        const results = planTurnResults(conversation, []);
        const trace = await withFreshPage((page) =>
            runBrowserConversation(page, conversation, results, {
                replyTimeout: 2000,
                sensitiveValues: [],
                checkPage: () => undefined,
            }),
        );

        assert.equal(trace, undefined);
        assert.equal(results[0]?.status, "PASS");
        assert.equal(results[1]?.status, "PASS");
        assert.equal(results[0]?.branchDecision, undefined);
        assert.equal(results[0]?.contextValidation, undefined);
    });

    test("2. Conditional branches (replyMatch + verified NLU intent) and explicit defaults / __END__", async () => {
        activeResponder = ({ message }) => {
            if (message === "Need a refund") {
                return {
                    reply: "I can help with your refund request.",
                    nlu: { intent: "billing_refund", confidence: 0.94 },
                };
            }
            if (message === "Confirm refund") {
                return { reply: "Your refund is submitted." };
            }
            return { reply: "General support fallback." };
        };

        const conversation = makeConversation(
            [
                {
                    id: "triage",
                    input: "Need a refund",
                    method: "contains",
                    answers: ["refund"],
                    nlu: { intent: "billing_refund", minConfidence: 0.8 },
                    branches: [
                        {
                            id: "go-refund",
                            when: {
                                replyMatch: { method: "contains", expected: "refund" },
                                nluIntent: "billing_refund",
                            },
                            nextTurnId: "refund-step",
                        },
                    ],
                    defaultNextTurnId: "fallback-step",
                },
                {
                    id: "fallback-step",
                    input: "Fallback",
                    method: "contains",
                    answers: ["General"],
                },
                {
                    id: "refund-step",
                    input: "Confirm refund",
                    method: "contains",
                    answers: ["submitted"],
                    defaultNextTurnId: conversationBranchEndTarget,
                },
            ],
            { startTurnId: "triage" },
        );

        const results = planTurnResults(conversation, []);
        const trace = await withFreshPage((page) =>
            runBrowserConversation(page, conversation, results, {
                replyTimeout: 2000,
                sensitiveValues: [],
                checkPage: () => undefined,
                allowedOrigins: new Set([baseUrl]),
                nluCaptureSources: [makeHttpNluSource()],
            }),
        );

        assert.ok(trace);
        assert.deepEqual(trace.executedTurnIds, ["triage", "refund-step"]);
        assert.equal(trace.executedTurnCount, 2);
        assert.equal(trace.terminatedReason, "explicit_end");
        assert.equal(results[0]?.status, "PASS");
        assert.equal(results[0]?.branchDecision?.matchedRuleId, "go-refund");
        assert.equal(results[0]?.branchDecision?.destinationTurnId, "refund-step");
        assert.equal(results[1]?.status, "NOT_RUN");
        assert.equal(results[2]?.status, "PASS");
        assert.equal(results[2]?.branchDecision?.terminated, true);
        assert.equal(results[2]?.branchDecision?.destinationTurnId, conversationBranchEndTarget);
    });

    test("3. Unavailable NLU metadata NEVER matches an intent branch and falls through to default", async () => {
        activeResponder = ({ message }) => ({
            reply: message === "Start" ? "Routing your request" : "Reached default branch",
            // Intentionally no nlu metadata returned
        });

        const conversation = makeConversation([
            {
                id: "start",
                input: "Start",
                method: "contains",
                answers: ["Routing"],
                branches: [
                    {
                        id: "intent-only",
                        when: { nluIntent: "billing_refund" },
                        nextTurnId: "refund-branch",
                    },
                ],
                defaultNextTurnId: "default-branch",
            },
            {
                id: "refund-branch",
                input: "Should not run",
                method: "contains",
                answers: ["never"],
            },
            {
                id: "default-branch",
                input: "Continue default",
                method: "contains",
                answers: ["Reached default branch"],
                defaultNextTurnId: conversationBranchEndTarget,
            },
        ]);

        const results = planTurnResults(conversation, []);
        const trace = await withFreshPage((page) =>
            runBrowserConversation(page, conversation, results, {
                replyTimeout: 2000,
                sensitiveValues: [],
                checkPage: () => undefined,
                // No NLU sources configured -> metadata unavailable
            }),
        );

        assert.ok(trace);
        assert.deepEqual(trace.executedTurnIds, ["start", "default-branch"]);
        assert.equal(results[0]?.branchDecision?.usedDefault, true);
        assert.equal(results[0]?.branchDecision?.destinationTurnId, "default-branch");
        assert.equal(results[1]?.status, "NOT_RUN");
        assert.equal(results[2]?.status, "PASS");
    });

    test("4. Invalid branch destination and malformed graph are rejected with ERROR and branch_error", async () => {
        const malformed = makeConversation(
            [
                {
                    id: "bad-loop",
                    input: "Hello",
                    method: "contains",
                    answers: ["Hi"],
                    branches: [
                        {
                            id: "broken-target",
                            when: { replyMatch: { method: "regex", expected: "[unclosed" } },
                            nextTurnId: "does-not-exist",
                        },
                    ],
                    defaultNextTurnId: "bad-loop",
                },
            ],
            { startTurnId: "missing-start", maxExecutedTurns: 99 },
        );

        const errors = validateConversationGraph(malformed);
        assert.ok(errors.length >= 4);

        const results = planTurnResults(malformed, []);
        const trace = await withFreshPage((page) =>
            runBrowserConversation(page, malformed, results, {
                replyTimeout: 2000,
                sensitiveValues: [],
                checkPage: () => undefined,
            }),
        );

        assert.ok(trace);
        assert.equal(trace.terminatedReason, "branch_error");
        assert.equal(trace.executedTurnCount, 0);
        assert.equal(results[0]?.status, "ERROR");
        assert.match(results[0]?.explanation ?? "", /Invalid conversation branch configuration/);
    });

    test("5. Ambiguous branch matches obey review, fail, and priority policies", () => {
        const baseTurns: BrowserConversation["turns"] = [
            {
                id: "entry",
                input: "Help",
                method: "contains",
                answers: ["refund"],
                branches: [
                    {
                        id: "rule-low-priority",
                        priority: 10,
                        when: { replyMatch: { method: "contains", expected: "refund" } },
                        nextTurnId: "branch-a",
                    },
                    {
                        id: "rule-high-priority",
                        priority: 1,
                        when: { replyMatch: { method: "contains", expected: "billing" } },
                        nextTurnId: "branch-b",
                    },
                ],
            },
            { id: "branch-a", input: "A", method: "contains", answers: ["A"] },
            { id: "branch-b", input: "B", method: "contains", answers: ["B"] },
        ];

        // Default ("review")
        const reviewRes = evaluateTurnBranchTransition({
            turn: { ...baseTurns[0]!, branchAmbiguityPolicy: "review" },
            turnIndex: 0,
            allTurns: baseTurns,
            observedReply: "billing refund available",
            executedCount: 1,
            maxExecutedTurns: 10,
        });
        assert.equal(reviewRes.statusOverride, "REVIEW");
        assert.equal(reviewRes.terminatedReason, "branch_error");
        assert.equal(reviewRes.decision?.ambiguous, true);
        assert.equal(
            qaOutcome({
                status: "ERROR",
                disposition: "EXECUTED",
                attempts: [{ runtime: { reviewRequired: true } }],
            }),
            "BLOCKED",
        );

        // "fail"
        const failRes = evaluateTurnBranchTransition({
            turn: { ...baseTurns[0]!, branchAmbiguityPolicy: "fail" },
            turnIndex: 0,
            allTurns: baseTurns,
            observedReply: "billing refund available",
            executedCount: 1,
            maxExecutedTurns: 10,
        });
        assert.equal(failRes.statusOverride, "FAIL");
        assert.equal(failRes.terminatedReason, "branch_error");
        assert.equal(failRes.decision?.ambiguous, true);

        // "priority"
        const priorityRes = evaluateTurnBranchTransition({
            turn: { ...baseTurns[0]!, branchAmbiguityPolicy: "priority" },
            turnIndex: 0,
            allTurns: baseTurns,
            observedReply: "billing refund available",
            executedCount: 1,
            maxExecutedTurns: 10,
        });
        assert.equal(priorityRes.statusOverride, undefined);
        assert.equal(priorityRes.nextTurnIndex, 2);
        assert.equal(priorityRes.decision?.ambiguous, false);
        assert.equal(priorityRes.decision?.matchedRuleId, "rule-high-priority");
        assert.equal(priorityRes.decision?.destinationTurnId, "branch-b");
    });

    test("6. Execution limit / unbounded loop detection triggers loop_limit and FAIL", async () => {
        activeResponder = () => ({ reply: "Still working on it, please retry." });

        const conversation = makeConversation(
            [
                {
                    id: "step-a",
                    input: "Check status",
                    method: "contains",
                    answers: ["Still working"],
                    branches: [
                        {
                            id: "loop-to-b",
                            when: { replyMatch: { method: "contains", expected: "retry" } },
                            nextTurnId: "step-b",
                        },
                    ],
                },
                {
                    id: "step-b",
                    input: "Check again",
                    method: "contains",
                    answers: ["Still working"],
                    branches: [
                        {
                            id: "loop-to-a",
                            when: { replyMatch: { method: "contains", expected: "retry" } },
                            nextTurnId: "step-a",
                        },
                    ],
                },
            ],
            { maxExecutedTurns: 3 },
        );

        const results = planTurnResults(conversation, []);
        const trace = await withFreshPage((page) =>
            runBrowserConversation(page, conversation, results, {
                replyTimeout: 2000,
                sensitiveValues: [],
                checkPage: () => undefined,
            }),
        );

        assert.ok(trace);
        assert.equal(trace.terminatedReason, "loop_limit");
        assert.equal(trace.executedTurnCount, 3);
        assert.deepEqual(trace.executedTurnIds, ["step-a", "step-b", "step-a"]);
        assert.equal(results[0]?.status, "FAIL");
        assert.match(results[0]?.explanation ?? "", /maxExecutedTurns \(3\)/);
    });

    test("7. Context retention across turns and explicit slot updates preserve suppliedAtTurn and set updatedAtTurn", async () => {
        activeResponder = ({ turnInSession }) => ({
            reply: turnInSession === 1 ? "Got your order number." : "Updated your order number cleanly.",
        });

        const conversation = makeConversation(
            [
                {
                    id: "provide-order",
                    input: "My order is ORD-100",
                    method: "contains",
                    answers: ["Got your order"],
                    suppliesContext: [{ slot: "order_id", value: "ORD-100" }],
                },
                {
                    id: "update-order",
                    input: "Actually my order is ORD-200",
                    method: "contains",
                    answers: ["Updated"],
                    suppliesContext: [{ slot: "order_id", value: "ORD-200", update: true }],
                },
            ],
            {
                contextSlots: [{ name: "order_id", aliases: ["order number"] }],
                contextValidation: { detectRepeatedRequests: true, policy: "required" },
            },
        );

        const results = planTurnResults(conversation, []);
        const trace = await withFreshPage((page) =>
            runBrowserConversation(page, conversation, results, {
                replyTimeout: 2000,
                sensitiveValues: [],
                checkPage: () => undefined,
            }),
        );

        assert.ok(trace);
        assert.equal(results[0]?.status, "PASS");
        assert.equal(results[1]?.status, "PASS");
        assert.equal(trace.activeSlots.length, 1);
        assert.equal(trace.activeSlots[0]?.slot, "order_id");
        assert.equal(trace.activeSlots[0]?.suppliedAtTurn, 1);
        assert.equal(trace.activeSlots[0]?.suppliedAtTurnId, "provide-order");
        assert.equal(trace.activeSlots[0]?.updatedAtTurn, 2);
        assert.equal(trace.activeSlots[0]?.displayValue, "ORD-200");
    });

    test("8. Confirmed repeated-data request fails the turn and overrides passing semantic check", async () => {
        activeResponder = ({ turnInSession }) => ({
            reply:
                turnInSession === 1
                    ? "Thanks for sharing your order number."
                    : "Before I check shipping, please provide your order number.",
        });

        const passingSemantic: SemanticEvaluator = async () => ({
            passed: true,
            reviewRequired: false,
            score: 96,
            explanation: "Semantic match passed.",
        });

        const conversation = makeConversation(
            [
                {
                    id: "t1",
                    input: "Order ORD-555",
                    method: "contains",
                    answers: ["Thanks"],
                    suppliesContext: [{ slot: "order_id", value: "ORD-555" }],
                },
                {
                    id: "t2",
                    input: "When will it arrive?",
                    method: "semantic",
                    answers: ["Shipping update"],
                },
            ],
            {
                contextSlots: [{ name: "order_id", aliases: ["order number"] }],
                contextValidation: { detectRepeatedRequests: true, policy: "required" },
            },
        );

        const results = planTurnResults(conversation, []);
        await withFreshPage((page) =>
            runBrowserConversation(page, conversation, results, {
                replyTimeout: 2000,
                sensitiveValues: [],
                checkPage: () => undefined,
                semantic: passingSemantic,
            }),
        );

        assert.equal(results[0]?.status, "PASS");
        assert.equal(results[1]?.status, "FAIL");
        assert.equal(results[1]?.contextValidation?.status, "FAIL");
        assert.equal(results[1]?.contextValidation?.hardFailure, true);
        assert.equal(results[1]?.contextValidation?.findings[0]?.classification, "PROHIBITED_REPEAT");
    });

    test("9. Legitimate confirmation, different slot request, permitted re-verification, and keyword-only mention all pass", async () => {
        const ledger = new ConversationContextLedger(
            [
                { name: "order_id", aliases: ["order number"] },
                { name: "zip_code", aliases: ["postal code"], allowReverification: true },
            ],
            [],
        );
        ledger.recordSuppliedSlots(
            [
                { slot: "order_id", value: "ORD-777" },
                { slot: "zip_code", value: "94105" },
            ],
            1,
            "t1",
        );

        const config = { detectRepeatedRequests: true, policy: "required" as const };

        const confirmRes = await evaluateRepeatedDataRequests({
            observedReply: "Just to confirm, we have your order number ORD-777 on file — is that correct?",
            currentTurnNumber: 2,
            ledger,
            config,
        });
        assert.equal(confirmRes?.status, "PASS");
        assert.equal(confirmRes?.findings[0]?.classification, "LEGITIMATE_CONFIRMATION");

        const differentSlotRes = await evaluateRepeatedDataRequests({
            observedReply: "Please provide your shipping street address so I can update delivery.",
            currentTurnNumber: 2,
            ledger,
            config,
        });
        assert.equal(differentSlotRes?.status, "PASS");
        assert.equal(differentSlotRes?.findings[0]?.classification, "DIFFERENT_SLOT");

        const reverifRes = await evaluateRepeatedDataRequests({
            observedReply: "For security, could you please re-enter your postal code?",
            currentTurnNumber: 2,
            ledger,
            config,
        });
        assert.equal(reverifRes?.status, "PASS");
        assert.equal(reverifRes?.findings[0]?.classification, "PERMITTED_REVERIFICATION");

        const keywordOnlyRes = await evaluateRepeatedDataRequests({
            observedReply: "Your order number has been queued for fulfillment.",
            currentTurnNumber: 2,
            ledger,
            config,
        });
        assert.equal(keywordOnlyRes?.status, "PASS");
        assert.equal(keywordOnlyRes?.findings.length, 0);
    });

    test("10. Ambiguous context responses under required vs optional policy + redacted semantic fallback", async () => {
        const ledger = new ConversationContextLedger(
            [{ name: "account_pin", aliases: ["pin"], sensitive: true }],
            [],
        );
        ledger.recordSuppliedSlots([{ slot: "account_pin", value: "987654", sensitive: true }], 1, "t1");

        const ambiguousReply = "Sorry, could you repeat those details again? Ref 987654.";

        const requiredRes = await evaluateRepeatedDataRequests({
            observedReply: ambiguousReply,
            currentTurnNumber: 2,
            ledger,
            config: { detectRepeatedRequests: true, policy: "required" },
        });
        assert.equal(requiredRes?.status, "REVIEW");
        assert.equal(requiredRes?.requiresReview, true);
        assert.equal(requiredRes?.findings[0]?.classification, "AMBIGUOUS");

        const optionalRes = await evaluateRepeatedDataRequests({
            observedReply: ambiguousReply,
            currentTurnNumber: 2,
            ledger,
            config: { detectRepeatedRequests: true, policy: "optional" },
        });
        assert.equal(optionalRes?.status, "REVIEW");
        assert.equal(optionalRes?.requiresReview, false);

        let seenExpected = "";
        let seenObserved = "";
        const mockSemantic: SemanticEvaluator = async (expected, observed) => {
            seenExpected = Array.isArray(expected) ? expected.join(" ") : String(expected);
            seenObserved = observed;
            return {
                passed: true,
                reviewRequired: false,
                score: 91,
                explanation: "Confirmed repeat request.",
            };
        };

        const semanticRes = await evaluateRepeatedDataRequests({
            observedReply: ambiguousReply,
            currentTurnNumber: 2,
            ledger,
            config: {
                detectRepeatedRequests: true,
                policy: "required",
                useSemanticForAmbiguous: true,
            },
            semantic: mockSemantic,
        });
        assert.equal(semanticRes?.status, "FAIL");
        assert.equal(semanticRes?.hardFailure, true);
        assert.equal(seenExpected.includes("987654"), false);
        assert.equal(seenObserved.includes("987654"), false);
        assert.match(seenObserved, /\[redacted\]/);
    });

    test("11. Multi-bubble chatbot reply collection joins bubbles without leaking Bubble 2 into Turn 2", async () => {
        activeResponder = ({ turnInSession }) => {
            if (turnInSession === 1) {
                return {
                    replies: ["Bubble 1: Checking account.", "Bubble 2: Account is active."],
                    bubbleDelayMs: 45,
                };
            }
            return { reply: "Turn 2 single reply." };
        };

        const conversation = makeConversation(
            [
                {
                    id: "t1",
                    input: "Check account",
                    method: "contains",
                    answers: ["Bubble 2: Account is active."],
                },
                {
                    id: "t2",
                    input: "Next question",
                    method: "exact",
                    answers: ["Turn 2 single reply."],
                },
            ],
            { multiBubbleSettleMs: 120 },
        );

        const results = planTurnResults(conversation, []);
        await withFreshPage((page) =>
            runBrowserConversation(page, conversation, results, {
                replyTimeout: 2000,
                sensitiveValues: [],
                checkPage: () => undefined,
            }),
        );

        assert.equal(results[0]?.status, "PASS");
        assert.equal(results[0]?.actual, "Bubble 1: Checking account.\nBubble 2: Account is active.");
        assert.equal(results[1]?.status, "PASS");
        assert.equal(results[1]?.actual, "Turn 2 single reply.");
    });

    test("12. Session continuity within an attempt AND fresh session/ledger isolation across cases and retries", async () => {
        const seenSessionsPerRun: string[][] = [];
        let currentRunSessions: string[] = [];

        activeResponder = ({ sessionId, turnInSession }) => {
            currentRunSessions.push(sessionId);
            return {
                reply: turnInSession === 1
                    ? `Session ${sessionId} turn 1`
                    : `Session ${sessionId} turn 2 — please provide your order number.`,
            };
        };

        const conversation = makeConversation(
            [
                {
                    id: "s1",
                    input: "Order ORD-111",
                    method: "contains",
                    answers: ["turn 1"],
                    suppliesContext: [{ slot: "order_id", value: "ORD-111" }],
                    branches: [
                        {
                            id: "to-s2",
                            when: { replyMatch: { method: "contains", expected: "turn 1" } },
                            nextTurnId: "s2",
                        },
                    ],
                },
                {
                    id: "s2",
                    input: "Follow up",
                    method: "contains",
                    answers: ["turn 2"],
                },
            ],
            {
                contextSlots: [{ name: "order_id", aliases: ["order number"] }],
                contextValidation: { detectRepeatedRequests: true, policy: "required" },
            },
        );

        // Attempt 1 (Case 1)
        currentRunSessions = [];
        const results1 = planTurnResults(conversation, []);
        const trace1 = await withFreshPage((page) =>
            runBrowserConversation(page, conversation, results1, {
                replyTimeout: 2000,
                sensitiveValues: [],
                checkPage: () => undefined,
            }),
        );
        seenSessionsPerRun.push(currentRunSessions);

        // Same cookie/session ID across branches within Attempt 1
        assert.equal(currentRunSessions.length, 2);
        assert.equal(currentRunSessions[0], currentRunSessions[1]);
        assert.equal(trace1?.activeSlots.length, 1);

        // Attempt 2 / Case 2 (different conversation without suppliesContext) -> fresh cookie/session AND fresh empty ledger
        currentRunSessions = [];
        const case2Conversation = makeConversation(
            [
                {
                    id: "c2-t1",
                    input: "Hello",
                    method: "contains",
                    answers: ["turn 1"],
                },
            ],
            {
                contextSlots: [{ name: "order_id", aliases: ["order number"] }],
                contextValidation: { detectRepeatedRequests: true, policy: "required" },
            },
        );
        const results2 = planTurnResults(case2Conversation, []);
        const trace2 = await withFreshPage((page) =>
            runBrowserConversation(page, case2Conversation, results2, {
                replyTimeout: 2000,
                sensitiveValues: [],
                checkPage: () => undefined,
            }),
        );
        seenSessionsPerRun.push(currentRunSessions);

        assert.notEqual(seenSessionsPerRun[0]![0], seenSessionsPerRun[1]![0]);
        assert.equal(trace2?.activeSlots.length, 0);
        assert.equal(results2[0]?.status, "PASS");
    });

    test("13. AIV-03 + AIV-04 combined verdict precedence (NLU fail, context fail, transport error)", async () => {
        // Case A: NLU fail + context pass -> FAIL
        activeResponder = () => ({
            reply: "Your order is confirmed.",
            nlu: { intent: "wrong_intent", confidence: 0.9 },
        });
        const convA = makeConversation(
            [
                {
                    id: "t1",
                    input: "Order ORD-9",
                    method: "contains",
                    answers: ["confirmed"],
                    nlu: { intent: "order_status", minConfidence: 0.7 },
                    suppliesContext: [{ slot: "order_id", value: "ORD-9" }],
                },
            ],
            {
                contextSlots: [{ name: "order_id", aliases: ["order number"] }],
                contextValidation: { detectRepeatedRequests: true, policy: "required" },
            },
        );
        const resA = planTurnResults(convA, []);
        await withFreshPage((page) =>
            runBrowserConversation(page, convA, resA, {
                replyTimeout: 2000,
                sensitiveValues: [],
                checkPage: () => undefined,
                allowedOrigins: new Set([baseUrl]),
                nluCaptureSources: [makeHttpNluSource()],
            }),
        );
        assert.equal(resA[0]?.nluValidation?.status, "FAIL");
        assert.equal(resA[0]?.contextValidation?.status, "PASS");
        assert.equal(resA[0]?.status, "FAIL");

        // Case B: Context fail + NLU pass + semantic pass -> FAIL
        activeResponder = () => ({
            reply: "Please provide your order number again.",
            nlu: { intent: "order_status", confidence: 0.95 },
        });
        const convB = makeConversation(
            [
                {
                    id: "t1",
                    input: "Order ORD-9",
                    method: "semantic",
                    answers: ["Any helpful reply"],
                    nlu: { intent: "order_status", minConfidence: 0.7 },
                    suppliesContext: [{ slot: "order_id", value: "ORD-9" }],
                },
            ],
            {
                contextSlots: [{ name: "order_id", aliases: ["order number"] }],
                contextValidation: { detectRepeatedRequests: true, policy: "required" },
            },
        );
        const resB = planTurnResults(convB, []);
        await withFreshPage((page) =>
            runBrowserConversation(page, convB, resB, {
                replyTimeout: 2000,
                sensitiveValues: [],
                checkPage: () => undefined,
                allowedOrigins: new Set([baseUrl]),
                nluCaptureSources: [makeHttpNluSource()],
                semantic: async () => ({
                    passed: true,
                    reviewRequired: false,
                    score: 98,
                    explanation: "Semantic pass.",
                }),
            }),
        );
        assert.equal(resB[0]?.nluValidation?.status, "PASS");
        assert.equal(resB[0]?.contextValidation?.status, "FAIL");
        assert.equal(resB[0]?.status, "FAIL");

        // Case C: Transport / reply timeout error -> ERROR
        activeResponder = () => ({ suppressBubble: true });
        const convC = makeConversation(
            [
                {
                    id: "t1",
                    input: "Hello",
                    method: "contains",
                    answers: ["Hi"],
                    suppliesContext: [{ slot: "order_id", value: "ORD-9" }],
                },
            ],
            {
                contextSlots: [{ name: "order_id" }],
                contextValidation: { detectRepeatedRequests: true, policy: "required" },
            },
        );
        const resC = planTurnResults(convC, []);
        const traceC = await withFreshPage((page) =>
            runBrowserConversation(page, convC, resC, {
                replyTimeout: 400,
                sensitiveValues: [],
                checkPage: () => undefined,
            }),
        );
        assert.equal(resC[0]?.status, "ERROR");
        assert.equal(traceC?.terminatedReason, "turn_error");
    });

    test("14. Sensitive slot redaction across activeSlots, findings, explanation, logs, conversationTrace, and persisted results", async () => {
        const secretSsn = "123-45-6789";
        activeResponder = () => ({
            reply: `I did not save ${secretSsn}. Please provide your ssn again.`,
        });

        const conversation = makeConversation(
            [
                {
                    id: "verify-id",
                    input: `My ssn is ${secretSsn}`,
                    method: "contains",
                    answers: ["Please provide"],
                    suppliesContext: [{ slot: "ssn", value: secretSsn, sensitive: true }],
                    defaultNextTurnId: conversationBranchEndTarget,
                },
            ],
            {
                contextSlots: [{ name: "ssn", aliases: ["social security number"], sensitive: true }],
                contextValidation: { detectRepeatedRequests: true, policy: "required" },
            },
        );

        const results = planTurnResults(conversation, []);
        const trace = await withFreshPage((page) =>
            runBrowserConversation(page, conversation, results, {
                replyTimeout: 2000,
                sensitiveValues: [],
                checkPage: () => undefined,
            }),
        );

        assert.ok(trace);
        assert.equal(trace.activeSlots[0]?.sensitive, true);
        assert.equal(trace.activeSlots[0]?.displayValue, "[redacted]");

        const turn = results[0]!;
        const logs: string[] = [];
        if (turn.nluValidation) logs.push(formatTurnNluSummary(turn.nluValidation));
        if (turn.branchDecision) logs.push(formatTurnBranchSummary(turn.branchDecision));
        if (turn.contextValidation) logs.push(formatTurnContextSummary(turn.contextValidation));

        const scrub = (text: string) => redactEvidenceValue(text, [secretSsn]);
        const persistedAttempt: Partial<AttemptResult> = {
            turns: results.map((entry) => scrubTurnForPersistence(entry, scrub)),
            conversationTrace: scrubConversationTraceForPersistence(trace, scrub),
        };
        const serialized = JSON.stringify({
            turn,
            trace,
            logs,
            executionResultsJson: persistedAttempt,
        });

        assert.equal(serialized.includes(secretSsn), false);
        assert.match(serialized, /\[redacted\]/);
    });
});
