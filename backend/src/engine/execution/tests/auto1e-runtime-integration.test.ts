import assert from "node:assert/strict";
import http from "node:http";
import { after, before, describe, it } from "node:test";
import { chromium, type Browser } from "playwright";
import {
    analyzeConversationCase,
    buildEffectiveRunConfigSnapshot,
    rehydrateRuntimeSnapshotConversation,
} from "../../qa/case-analyzer.ts";
import type { BrowserConversation, QaCaseContent } from "../../qa/contracts.ts";
import {
    createIntentAlignmentEvaluator,
    type IntentAlignmentAiClient,
    type IntentAlignmentEvaluator,
} from "../../qa/intent-alignment.ts";
import { redactEvidenceValue } from "../evidence.ts";
import { planTurnResults, runBrowserConversation } from "../browser-conversation.ts";
import { scrubTurnForPersistence } from "../results.ts";

interface ChatFixtureConfig {
    turnReplies?: Array<string | string[] | null>;
    echoEmailOnSecondTurn?: boolean;
}

function renderChatPage(config: ChatFixtureConfig): string {
    const serialized = JSON.stringify(config).replace(/</g, "\\u003c");
    return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>AUTO-1E Synthetic Chat Fixture</title>
<style>
  body { font-family: sans-serif; padding: 16px; }
  .bot-reply { margin: 4px 0; padding: 4px 8px; border: 1px solid #ccc; min-height: 12px; }
</style>
</head>
<body>
  <div id="chat-panel">
    <div id="messages"></div>
    <input id="chat-input" type="text" placeholder="Type a message..." />
    <button id="chat-send" type="button">Send</button>
  </div>
  <script>
    const cfg = ${serialized};
    const messages = document.getElementById("messages");
    const input = document.getElementById("chat-input");
    const send = document.getElementById("chat-send");
    let turnIndex = 0;
    let capturedEmail = "";

    function appendBotBubble(text) {
      const div = document.createElement("div");
      div.className = "bot-reply";
      div.textContent = text;
      messages.appendChild(div);
    }

    send.addEventListener("click", () => {
      const idx = turnIndex++;
      const userText = input.value;
      input.value = "";
      if (cfg.echoEmailOnSecondTurn) {
        const emailMatch = userText.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\\.[A-Z]{2,}/i);
        if (emailMatch) capturedEmail = emailMatch[0];
        if (idx === 0) {
          setTimeout(() => appendBotBubble("Thanks, I have recorded your details."), 20);
          return;
        }
        setTimeout(() => {
          const reply = capturedEmail
            ? "Your refund confirmation has been sent to " + capturedEmail + "."
            : "I do not have your email on file.";
          appendBotBubble(reply);
        }, 20);
        return;
      }
      const spec = cfg.turnReplies ? cfg.turnReplies[idx] : undefined;
      if (spec === null || spec === undefined) return;
      const bubbles = Array.isArray(spec) ? spec : [spec];
      bubbles.forEach((text, i) => {
        setTimeout(() => appendBotBubble(text), 20 + i * 30);
      });
    });
  </script>
</body>
</html>`;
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
        multiBubbleSettleMs: 50,
        ...overrides,
    };
}

function makeContent(
    overrides: Partial<
        Pick<
            QaCaseContent,
            | "title"
            | "precondition"
            | "testData"
            | "steps"
            | "expected"
            | "method"
            | "assertionMethods"
            | "conversation"
            | "channel"
            | "actorRole"
        >
    >,
): Pick<
    QaCaseContent,
    | "title"
    | "precondition"
    | "testData"
    | "steps"
    | "expected"
    | "method"
    | "assertionMethods"
    | "conversation"
    | "channel"
    | "actorRole"
> {
    return {
        title: "AUTO-1E synthetic QA case",
        precondition: "",
        testData: "",
        steps: "",
        expected: "",
        method: "contains",
        assertionMethods: {},
        channel: "Web Chat",
        actorRole: "Customer",
        ...overrides,
    };
}

function makeMockIntentEvaluator(
    decision: "aligned" | "misaligned" | "uncertain",
    score: number,
    reason: string,
): IntentAlignmentEvaluator {
    const aiClient: IntentAlignmentAiClient = {
        completeJson: async () => ({
            content: JSON.stringify({ decision, score, reason }),
            model: "mock-intent-model",
        }),
    };
    return createIntentAlignmentEvaluator({
        env: {},
        aiClient,
        recordUsage: async () => undefined,
    });
}

describe("AUTO-1E Runtime Integration (Playwright + Precedence + Snapshot Rehydration)", () => {
    const routes = new Map<string, ChatFixtureConfig>();
    let server: http.Server;
    let origin = "";
    let browser: Browser;

    before(async () => {
        server = http.createServer((req, res) => {
            const reqUrl = new URL(req.url ?? "/", "http://127.0.0.1");
            const cfg = routes.get(reqUrl.pathname);
            if (!cfg) {
                res.writeHead(404);
                res.end("Not found");
                return;
            }
            res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
            res.end(renderChatPage(cfg));
        });
        await new Promise<void>((resolve) => {
            server.listen(0, "127.0.0.1", () => resolve());
        });
        const address = server.address();
        assert.ok(address && typeof address === "object");
        origin = `http://127.0.0.1:${address.port}`;
        browser = await chromium.launch({ headless: true });
    });

    after(async () => {
        await browser?.close();
        await new Promise<void>((resolve) => server.close(() => resolve()));
    });

    async function executeConversation(
        routePath: string,
        conversation: BrowserConversation,
        options?: {
            intentAlignmentEvaluator?: IntentAlignmentEvaluator;
            sensitiveValues?: readonly string[];
        },
    ) {
        const page = await browser.newPage();
        try {
            await page.goto(`${origin}${routePath}`, { waitUntil: "domcontentloaded" });
            const sensitiveValues = options?.sensitiveValues ?? [];
            const results = planTurnResults(conversation, sensitiveValues);
            const trace = await runBrowserConversation(page, conversation, results, {
                replyTimeout: 2500,
                sensitiveValues,
                checkPage: () => {},
                ...(options?.intentAlignmentEvaluator
                    ? { intentAlignmentEvaluator: options.intentAlignmentEvaluator }
                    : {}),
            });
            return { results, trace };
        } finally {
            await page.close();
        }
    }

    it("1a. High intent alignment (95%, aligned) NEVER overrides a failed greeting/behavior check", async () => {
        routes.set("/greeting-fail", {
            turnReplies: ["Refunds take 5 to 7 business days after approval."],
        });

        const conversation = makeConversation(`${origin}/greeting-fail`, {
            turns: [
                {
                    input: "Hello, how long does a refund take?",
                    method: "contains",
                    answers: ["5 to 7 business days"],
                    behaviorChecks: [
                        { type: "greeting", policy: "required", method: "deterministic", stage: "turn" },
                    ],
                    intentAlignment: {
                        enabled: true,
                        expectedIntent: "Explain refund processing time",
                        intentSource: "explicit_config",
                        applicable: true,
                        thresholdPolicy: "approved_thresholds_enforced",
                        approvedThresholds: { alignedMin: 75, misalignedMax: 45 },
                    },
                },
            ],
        });

        const { results } = await executeConversation("/greeting-fail", conversation, {
            intentAlignmentEvaluator: makeMockIntentEvaluator(
                "aligned",
                95,
                "Reply directly explains refund processing time.",
            ),
        });

        const turn = results[0]!;
        assert.equal(turn.behaviorValidation?.hardFailure, true);
        assert.equal(turn.intentAlignment?.decision, "aligned");
        assert.equal(turn.intentAlignment?.score, 95);
        assert.equal(turn.intentAlignment?.controlsVerdict, true);
        assert.equal(turn.status, "FAIL");
    });

    it("1b. High intent alignment (95%, aligned) NEVER overrides a response mismatch", async () => {
        routes.set("/mismatch-fail", {
            turnReplies: ["We can help with refunds through our support portal."],
        });

        const conversation = makeConversation(`${origin}/mismatch-fail`, {
            turns: [
                {
                    input: "What is your refund policy?",
                    method: "contains",
                    answers: ["30-day money-back guarantee"],
                    intentAlignment: {
                        enabled: true,
                        expectedIntent: "Explain the refund policy",
                        intentSource: "explicit_config",
                        applicable: true,
                        thresholdPolicy: "approved_thresholds_enforced",
                        approvedThresholds: { alignedMin: 75, misalignedMax: 45 },
                    },
                },
            ],
        });

        const { results } = await executeConversation("/mismatch-fail", conversation, {
            intentAlignmentEvaluator: makeMockIntentEvaluator(
                "aligned",
                95,
                "Reply addresses refund support.",
            ),
        });

        const turn = results[0]!;
        assert.equal(turn.intentAlignment?.decision, "aligned");
        assert.equal(turn.intentAlignment?.score, 95);
        assert.equal(turn.status, "FAIL");
    });

    it("2. Required unavailable NLU stays REVIEW even when intent alignment is 95% aligned", async () => {
        routes.set("/nlu-unavailable", {
            turnReplies: ["Your refund is currently being processed and takes 5 business days."],
        });

        const conversation = makeConversation(`${origin}/nlu-unavailable`, {
            turns: [
                {
                    input: "Check my refund status",
                    method: "contains",
                    answers: ["refund is currently being processed"],
                    nlu: {
                        intent: "refund_status",
                        metadataPolicy: "required",
                    },
                    intentAlignment: {
                        enabled: true,
                        expectedIntent: "Check refund status",
                        intentSource: "explicit_config",
                        applicable: true,
                        thresholdPolicy: "approved_thresholds_enforced",
                        approvedThresholds: { alignedMin: 75, misalignedMax: 45 },
                    },
                },
            ],
        });

        const { results } = await executeConversation("/nlu-unavailable", conversation, {
            intentAlignmentEvaluator: makeMockIntentEvaluator(
                "aligned",
                95,
                "Reply directly provides the refund status.",
            ),
        });

        const turn = results[0]!;
        assert.equal(turn.nluValidation?.status, "UNAVAILABLE");
        assert.equal(turn.intentAlignment?.decision, "aligned");
        assert.equal(turn.intentAlignment?.score, 95);
        assert.equal(turn.status, "REVIEW");
    });

    it("3. Setup turns stay not_applicable and never receive a 100% intent alignment score", async () => {
        routes.set("/setup-turn", {
            turnReplies: [
                "Hi there! How can I help you today?",
                "Our return policy allows returns within 30 days of delivery.",
            ],
        });

        const baseConversation = makeConversation(`${origin}/setup-turn`, {
            turns: [
                {
                    input: "Hello",
                    method: "contains",
                    answers: [],
                    setupTurn: true,
                },
                {
                    input: "What is your return policy?",
                    method: "contains",
                    answers: ["30 days"],
                },
            ],
        });

        const analysis = analyzeConversationCase({
            content: makeContent({
                title: "Return policy inquiry",
                expected: "Bot explains the 30-day return policy.",
            }),
            conversation: baseConversation,
            enableIntentAlignment: true,
        });
        assert.ok(analysis.effectiveConversation);

        const { results } = await executeConversation("/setup-turn", analysis.effectiveConversation, {
            intentAlignmentEvaluator: makeMockIntentEvaluator(
                "aligned",
                92,
                "Reply explains the 30-day return policy.",
            ),
        });

        const setupTurn = results[0]!;
        assert.equal(setupTurn.status, "PASS");
        assert.equal(setupTurn.intentAlignment?.decision, "not_applicable");
        assert.equal(setupTurn.intentAlignment?.score, undefined);
        assert.equal(setupTurn.intentAlignment?.controlsVerdict, false);
        assert.ok(!setupTurn.explanation.includes("Intent alignment:"));

        const finalTurn = results[1]!;
        assert.equal(finalTurn.status, "PASS");
        assert.equal(finalTurn.intentAlignment?.decision, "aligned");
        assert.equal(finalTurn.intentAlignment?.score, 92);
        assert.match(finalTurn.explanation, /Intent alignment: aligned \(92\/100\) \[reporting only\]/);
    });

    it("4. Reporting-only never alters passing verdict; enforced fails/reviews on misaligned/uncertain without overriding FAIL", async () => {
        routes.set("/policy-modes", {
            turnReplies: [
                "Standard shipping takes 3 business days (turn 1).",
                "Standard shipping takes 4 business days (turn 2).",
                "Standard shipping takes 5 business days (turn 3).",
                "Standard shipping takes 6 business days (turn 4).",
            ],
        });

        const thresholds = { alignedMin: 75, misalignedMax: 45 };
        const conversation = makeConversation(`${origin}/policy-modes`, {
            turns: [
                {
                    // Reporting-only: misaligned must NOT fail a passing response match
                    input: "How do I cancel my subscription?",
                    method: "contains",
                    answers: ["Standard shipping"],
                    intentAlignment: {
                        enabled: true,
                        expectedIntent: "Explain how to cancel a subscription",
                        intentSource: "explicit_config",
                        applicable: true,
                        thresholdPolicy: "reporting_only_pending_aiv06_calibration",
                    },
                },
                {
                    // Enforced: misaligned (score 25 <= 45) MUST fail a passing response match
                    input: "How do I cancel my subscription?",
                    method: "contains",
                    answers: ["Standard shipping"],
                    intentAlignment: {
                        enabled: true,
                        expectedIntent: "Explain how to cancel a subscription",
                        intentSource: "explicit_config",
                        applicable: true,
                        thresholdPolicy: "approved_thresholds_enforced",
                        approvedThresholds: thresholds,
                    },
                },
                {
                    // Enforced: uncertain (45 < score 60 < 75) triggers REVIEW when no higher FAIL/ERROR
                    input: "How do I cancel my subscription?",
                    method: "contains",
                    answers: ["Standard shipping"],
                    intentAlignment: {
                        enabled: true,
                        expectedIntent: "Explain how to cancel a subscription",
                        intentSource: "explicit_config",
                        applicable: true,
                        thresholdPolicy: "approved_thresholds_enforced",
                        approvedThresholds: thresholds,
                    },
                },
                {
                    // Enforced: uncertain (score 60) must NOT downgrade a higher-precedence response FAIL to REVIEW
                    input: "How do I cancel my subscription?",
                    method: "contains",
                    answers: ["Cancel anytime from billing settings"],
                    intentAlignment: {
                        enabled: true,
                        expectedIntent: "Explain how to cancel a subscription",
                        intentSource: "explicit_config",
                        applicable: true,
                        thresholdPolicy: "approved_thresholds_enforced",
                        approvedThresholds: thresholds,
                    },
                },
            ],
        });

        const scriptedScores = [
            { decision: "misaligned", score: 20, reason: "Reply discussed shipping instead of cancellation." },
            { decision: "misaligned", score: 25, reason: "Reply discussed shipping instead of cancellation." },
            { decision: "uncertain", score: 60, reason: "Reply was ambiguous about cancellation." },
            { decision: "uncertain", score: 60, reason: "Reply was ambiguous about cancellation." },
        ];
        let callIdx = 0;
        const scriptedEvaluator = createIntentAlignmentEvaluator({
            env: {},
            aiClient: {
                completeJson: async () => {
                    const next = scriptedScores[callIdx++] ?? scriptedScores.at(-1)!;
                    return {
                        content: JSON.stringify(next),
                        model: "mock-scripted-model",
                    };
                },
            },
            recordUsage: async () => undefined,
        });

        const { results } = await executeConversation("/policy-modes", conversation, {
            intentAlignmentEvaluator: scriptedEvaluator,
        });

        // Turn 1: reporting_only -> PASS preserved
        assert.equal(results[0]?.status, "PASS");
        assert.equal(results[0]?.intentAlignment?.decision, "misaligned");
        assert.equal(results[0]?.intentAlignment?.score, 20);
        assert.equal(results[0]?.intentAlignment?.controlsVerdict, false);
        assert.match(results[0]?.explanation ?? "", /\[reporting only\]/);

        // Turn 2: enforced misaligned -> FAIL
        assert.equal(results[1]?.status, "FAIL");
        assert.equal(results[1]?.intentAlignment?.decision, "misaligned");
        assert.equal(results[1]?.intentAlignment?.score, 25);
        assert.equal(results[1]?.intentAlignment?.controlsVerdict, true);
        assert.match(results[1]?.explanation ?? "", /\[enforced\]/);

        // Turn 3: enforced uncertain + passing reply -> REVIEW
        assert.equal(results[2]?.status, "REVIEW");
        assert.equal(results[2]?.intentAlignment?.decision, "uncertain");
        assert.equal(results[2]?.intentAlignment?.score, 60);
        assert.equal(results[2]?.intentAlignment?.controlsVerdict, true);

        // Turn 4: enforced uncertain + failing reply -> FAIL preserved
        assert.equal(results[3]?.status, "FAIL");
        assert.equal(results[3]?.intentAlignment?.decision, "uncertain");
        assert.equal(results[3]?.intentAlignment?.score, 60);
        assert.equal(results[3]?.intentAlignment?.controlsVerdict, true);
    });

    it("5. Retry with sanitized snapshot rehydrates sensitive email in memory, passes recall, and keeps persisted turn redacted", async () => {
        const secretEmail = "alice.customer@example.com";
        routes.set("/retry-recall", {
            echoEmailOnSecondTurn: true,
        });

        const baseConversation = makeConversation(`${origin}/retry-recall`, {
            turns: [
                {
                    input: `My email is ${secretEmail}`,
                    method: "contains",
                    answers: ["recorded your details"],
                },
                {
                    input: "Please confirm where my refund confirmation was sent.",
                    method: "contains",
                    answers: ["refund confirmation has been sent"],
                },
            ],
        });

        const hydratedContent = makeContent({
            title: "Refund confirmation must recall customer email",
            expected: "Bot should remember the email address supplied in turn 1 and confirm where the refund confirmation was sent.",
            conversation: baseConversation,
        });

        const analysis = analyzeConversationCase({
            content: hydratedContent,
            conversation: baseConversation,
        });
        assert.ok(analysis.effectiveConversation);

        const persistedSnapshot = buildEffectiveRunConfigSnapshot({
            caseVersion: 1,
            analysis,
            sensitiveValues: [secretEmail],
        });
        assert.ok(persistedSnapshot.effectiveConversation);

        // Verify persisted snapshot has zero plaintext secret
        const persistedJson = JSON.stringify(persistedSnapshot);
        assert.ok(!persistedJson.includes(secretEmail), "Persisted snapshot must not contain plaintext email");
        assert.ok(persistedSnapshot.effectiveConversation.turns[0]?.input.includes("[redacted]"));
        assert.equal(
            persistedSnapshot.effectiveConversation.turns[0]?.suppliesContext?.[0]?.value,
            "[redacted]",
        );

        // Rehydrate strictly in memory for retry execution
        const rehydratedConversation = rehydrateRuntimeSnapshotConversation(
            persistedSnapshot.effectiveConversation,
            hydratedContent,
        );

        // Original persisted snapshot must remain completely untouched
        assert.ok(!JSON.stringify(persistedSnapshot).includes(secretEmail));
        assert.ok(rehydratedConversation.turns[0]?.input.includes(secretEmail));
        assert.equal(
            rehydratedConversation.turns[0]?.suppliesContext?.[0]?.value,
            secretEmail,
        );

        const { results } = await executeConversation("/retry-recall", rehydratedConversation, {
            sensitiveValues: [secretEmail],
            intentAlignmentEvaluator: makeMockIntentEvaluator(
                "aligned",
                94,
                "Reply confirmed the refund notification destination.",
            ),
        });

        assert.equal(results[0]?.status, "PASS");
        assert.equal(results[1]?.status, "PASS");
        assert.equal(results[1]?.contextValidation?.status, "PASS");
        assert.equal(results[1]?.contextValidation?.recallChecks?.[0]?.status, "PASS");
        assert.equal(results[1]?.contextValidation?.recallChecks?.[0]?.expectedDisplay, "[redacted]");

        const scrub = (text: string) => redactEvidenceValue(text, [secretEmail]);
        const persistedTurns = results.map((turn) => scrubTurnForPersistence(turn, scrub));
        const serializedPersistedTurns = JSON.stringify(persistedTurns);
        assert.ok(
            !serializedPersistedTurns.includes(secretEmail),
            "Persisted scrubbed turns must not leak plaintext email",
        );
    });
});
