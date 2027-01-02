import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { Duplex } from "node:stream";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { chromium, type Page } from "playwright";
import {
    qaOutcome,
    type BrowserConversation,
    type NluCaptureSourceConfig,
    type QaCaseSnapshot,
} from "../../qa/contracts.ts";
import { mapNluOutcomeToExecutionVerdict } from "../../qa/nlu-validation.ts";
import { writeQaWorkbook } from "../../qa/workbook.ts";
import { runWorkflow } from "../../workflow/workflow.ts";
import {
    formatTurnNluSummary,
    planTurnResults,
    runBrowserConversation,
} from "../browser-conversation.ts";
import { createTurnNluCaptureSession } from "../nlu-capture.ts";
import type { CaseResult } from "../results.ts";

interface SyntheticReplyDirective {
    reply?: string | null;
    httpNluPayloads?: readonly (unknown | { rawText: string; contentType?: string })[];
    wsNluFrames?: readonly string[];
    domNluJson?: string | null;
    delayMs?: number;
}

function buildWsTextFrame(text: string): Buffer {
    const payload = Buffer.from(text, "utf8");
    const len = payload.byteLength;
    if (len < 126) {
        return Buffer.concat([Buffer.from([0x81, len]), payload]);
    }
    if (len < 65536) {
        const header = Buffer.alloc(4);
        header[0] = 0x81;
        header[1] = 126;
        header.writeUInt16BE(len, 2);
        return Buffer.concat([header, payload]);
    }
    const header = Buffer.alloc(10);
    header[0] = 0x81;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
    return Buffer.concat([header, payload]);
}

async function startNluChatFixture(options: {
    useWebSocket?: boolean;
    onPrompt: (prompt: string, turnCount: number) => SyntheticReplyDirective;
}) {
    let promptCounter = 0;
    const wsSockets = new Set<Duplex>();

    const html = `<!doctype html>
<html lang="en"><meta charset="utf-8"><title>NLU Chat Fixture</title>
<h1>NLU Chat Fixture</h1>
<form id="chat">
  <input id="message" data-qa-chat="input" autocomplete="off">
  <button id="send" type="submit" data-qa-chat="send">Send</button>
</form>
<div id="replies"><p class="bot-reply" data-qa-chat="reply">Welcome to NLU fixture.</p></div>
<div id="nlu-meta" style="display:none"></div>
<script>
  const input = document.querySelector('#message');
  const replies = document.querySelector('#replies');
  const metaEl = document.querySelector('#nlu-meta');
  ${options.useWebSocket ? `const ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws/nlu');` : ""}
  document.querySelector('#chat').addEventListener('submit', async (event) => {
    event.preventDefault();
    const prompt = input.value;
    input.value = '';
    const res = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt }),
    });
    const data = await res.json();
    if (Array.isArray(data.extraNluUrls)) {
      for (const extraUrl of data.extraNluUrls) {
        await fetch(extraUrl).catch(() => {});
      }
    }
    if (typeof data.domNluJson === 'string') {
      metaEl.textContent = data.domNluJson;
    }
    if (typeof data.reply === 'string') {
      const p = document.createElement('p');
      p.className = 'bot-reply';
      p.dataset.qaChat = 'reply';
      p.textContent = data.reply;
      replies.append(p);
    }
  });
</script></html>`;

    const extraPayloads = new Map<string, { rawText: string; contentType: string }>();

    const server = createServer((req: IncomingMessage, res: ServerResponse) => {
        const url = new URL(req.url ?? "/", "http://127.0.0.1");
        if (req.method === "GET" && url.pathname === "/chat") {
            res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(html);
            return;
        }
        if (req.method === "GET" && url.pathname.startsWith("/api/nlu/")) {
            const entry = extraPayloads.get(url.pathname);
            if (!entry) {
                res.writeHead(404).end();
                return;
            }
            res.writeHead(200, { "Content-Type": entry.contentType }).end(entry.rawText);
            return;
        }
        if (req.method === "POST" && url.pathname === "/api/chat") {
            const chunks: Buffer[] = [];
            req.on("data", (chunk: Buffer) => chunks.push(chunk));
            req.on("end", () => {
                let prompt = "";
                try {
                    const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as { prompt?: string };
                    prompt = body.prompt ?? "";
                } catch {
                    prompt = "";
                }
                promptCounter += 1;
                const directive = options.onPrompt(prompt, promptCounter);
                const extraNluUrls: string[] = [];
                if (directive.httpNluPayloads) {
                    directive.httpNluPayloads.forEach((item, idx) => {
                        const key = `/api/nlu/${promptCounter}-${idx}`;
                        if (
                            typeof item === "object" &&
                            item !== null &&
                            "rawText" in item &&
                            typeof (item as { rawText?: unknown }).rawText === "string"
                        ) {
                            const rawItem = item as { rawText: string; contentType?: string };
                            extraPayloads.set(key, {
                                rawText: rawItem.rawText,
                                contentType: rawItem.contentType ?? "application/json; charset=utf-8",
                            });
                        } else {
                            extraPayloads.set(key, {
                                rawText: JSON.stringify(item),
                                contentType: "application/json; charset=utf-8",
                            });
                        }
                        extraNluUrls.push(key);
                    });
                }

                const sendResponse = () => {
                    if (directive.wsNluFrames) {
                        for (const frameText of directive.wsNluFrames) {
                            const frame = buildWsTextFrame(frameText);
                            for (const sock of wsSockets) {
                                if (!sock.destroyed) {
                                    sock.write(frame);
                                }
                            }
                        }
                    }
                    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" }).end(
                        JSON.stringify({
                            reply: directive.reply ?? null,
                            extraNluUrls,
                            domNluJson: directive.domNluJson ?? null,
                        }),
                    );
                };

                if (directive.delayMs && directive.delayMs > 0) {
                    setTimeout(sendResponse, directive.delayMs);
                } else {
                    sendResponse();
                }
            });
            return;
        }
        res.writeHead(404).end();
    });

    server.on("upgrade", (req, socket) => {
        const url = new URL(req.url ?? "/", "http://127.0.0.1");
        if (url.pathname !== "/ws/nlu") {
            socket.destroy();
            return;
        }
        const key = req.headers["sec-websocket-key"];
        if (typeof key !== "string") {
            socket.destroy();
            return;
        }
        const accept = createHash("sha1")
            .update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
            .digest("base64");
        socket.write(
            [
                "HTTP/1.1 101 Switching Protocols",
                "Upgrade: websocket",
                "Connection: Upgrade",
                `Sec-WebSocket-Accept: ${accept}`,
                "",
                "",
            ].join("\r\n"),
        );
        wsSockets.add(socket);
        socket.on("close", () => wsSockets.delete(socket));
        socket.on("error", () => wsSockets.delete(socket));
    });

    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const addr = server.address();
    assert.ok(addr && typeof addr === "object");
    const origin = `http://127.0.0.1:${addr.port}`;
    const wsOrigin = `ws://127.0.0.1:${addr.port}`;

    return {
        origin,
        wsOrigin,
        url: `${origin}/chat`,
        close: () => {
            for (const sock of wsSockets) {
                sock.destroy();
            }
            wsSockets.clear();
            server.close();
        },
    };
}

function makeChatCase(
    key: string,
    chatUrl: string,
    turns: BrowserConversation["turns"],
): QaCaseSnapshot {
    return {
        caseId: key,
        key,
        version: 1,
        content: {
            title: `NLU test ${key}`,
            precondition: "Open chat fixture",
            testData: `Chat URL: ${chatUrl}`,
            steps: `Navigate to ${chatUrl}`,
            expected: "Each reply matches",
            method: "exact",
            assertionMethods: {},
            draft: false,
            conversation: {
                url: chatUrl,
                inputSelector: "#message",
                sendSelector: "#send",
                replySelector: ".bot-reply",
                turns,
            },
        },
    };
}

function makeHttpNluSource(
    origin: string,
    overrides?: Partial<NluCaptureSourceConfig>,
): NluCaptureSourceConfig {
    return {
        id: "fixture-http-nlu",
        type: "http_json",
        origin,
        urlPathPrefix: "/api/nlu/",
        confidenceScale: "0_1",
        captureWindowMs: 400,
        paths: {
            intentPath: "nlu.intent",
            confidencePath: "nlu.confidence",
            entitiesPath: "nlu.entities",
            conversationIdPath: "meta.conversationId",
            turnIdPath: "meta.turnId",
            utterancePath: "meta.utterance",
        },
        ...overrides,
    };
}

test("Scenario 1: correct intent, 0_100 confidence scale conversion, and entities pass and persist in logs & execution-results.json", { timeout: 30_000 }, async () => {
    const fixture = await startNluChatFixture({
        onPrompt: () => ({
            reply: "Your refund for order QA-123 is eligible within 14 days.",
            httpNluPayloads: [
                {
                    meta: { conversationId: "conv-1", turnId: 1, utterance: "Refund order QA-123" },
                    nlu: {
                        intent: "refund_policy",
                        confidence: 92,
                        entities: { order_id: "QA-123", window: "14 days" },
                    },
                },
            ],
        }),
    });
    const dir = await mkdtemp(path.join(tmpdir(), "qa-nlu-s1-"));
    try {
        const snapshot = makeChatCase("NLU-S1", fixture.url, [
            {
                input: "Refund order QA-123",
                method: "contains",
                answers: ["14 days"],
                nlu: {
                    intent: "refund_policy",
                    minConfidence: 0.85,
                    entities: { order_id: "QA-123", window: { presenceOnly: true } },
                    metadataPolicy: "required",
                },
            },
        ]);
        const workbookPath = path.join(dir, "s1.xlsx");
        await writeQaWorkbook(workbookPath, [snapshot]);
        const nluSource = makeHttpNluSource(fixture.origin, { confidenceScale: "0_100" });

        const workflow = await runWorkflow({
            original: workbookPath,
            outputDir: dir,
            env: {
                QA_ALLOWED_ORIGINS: fixture.origin,
                QA_ALLOW_REPEAT: "1",
                QA_HEADLESS: "true",
                QA_ASSERTION_TIMEOUT_MS: "2000",
                QA_RETRY_DELAY_MS: "0",
            },
            validation: {
                caseValidation: new Map([[snapshot.key, snapshot.content]]),
                nluCaptureSources: [nluSource],
            },
        });

        const rawJson = await readFile(workflow.executionResults, "utf8");
        const manifest = JSON.parse(rawJson) as { cases: CaseResult[] };
        const result = manifest.cases[0]!;
        assert.equal(qaOutcome(result), "PASS", result.remarks);
        const turn = result.attempts[0]?.turns?.[0];
        assert.ok(turn);
        assert.equal(turn.status, "PASS");
        assert.ok(turn.nluValidation);
        assert.equal(turn.nluValidation.status, "PASS");
        assert.equal(turn.nluValidation.observedIntent, "refund_policy");
        assert.equal(turn.nluValidation.observedConfidence, 0.92);
        assert.equal(turn.nluValidation.checks.length, 4);
        assert.match(turn.explanation, /NLU validation PASS/);

        const logs = result.attempts[0]?.logs ?? [];
        const nluLog = logs.find((entry) => entry.message.includes("NLU validation PASS"));
        assert.ok(nluLog, "attempt.logs should include a plain-language NLU log for passing turns");
        assert.equal(nluLog.level, "info");
    } finally {
        fixture.close();
        await rm(dir, { recursive: true, force: true });
    }
});

test("Scenario 2 & 3: hard NLU failure overrides passing semantic check; semantic mismatch still fails when NLU passes", { timeout: 35_000 }, async () => {
    const fixture = await startNluChatFixture({
        onPrompt: (prompt) => {
            if (prompt === "Wrong intent prompt") {
                return {
                    reply: "Returns are allowed within two weeks.",
                    httpNluPayloads: [
                        {
                            meta: { conversationId: "conv-s2", turnId: 1, utterance: prompt },
                            nlu: { intent: "billing_dispute", confidence: 0.95, entities: {} },
                        },
                    ],
                };
            }
            return {
                reply: "Sorry, I cannot help with that.",
                httpNluPayloads: [
                    {
                        meta: { conversationId: "conv-s3", turnId: 1, utterance: prompt },
                        nlu: { intent: "refund_policy", confidence: 0.95, entities: {} },
                    },
                ],
            };
        },
    });
    const dir = await mkdtemp(path.join(tmpdir(), "qa-nlu-s23-"));
    try {
        const wrongIntentCase = makeChatCase("NLU-S2", fixture.url, [
            {
                input: "Wrong intent prompt",
                method: "semantic",
                answers: ["Returns are allowed within 14 days."],
                nlu: { intent: "refund_policy", minConfidence: 0.8 },
            },
        ]);
        const semanticMismatchCase = makeChatCase("NLU-S3", fixture.url, [
            {
                input: "Semantic mismatch prompt",
                method: "semantic",
                answers: ["Returns are allowed within 14 days."],
                nlu: { intent: "refund_policy", minConfidence: 0.8 },
            },
        ]);
        const workbookPath = path.join(dir, "s23.xlsx");
        await writeQaWorkbook(workbookPath, [wrongIntentCase, semanticMismatchCase]);

        const workflow = await runWorkflow({
            original: workbookPath,
            outputDir: dir,
            env: {
                QA_ALLOWED_ORIGINS: fixture.origin,
                QA_ALLOW_REPEAT: "1",
                QA_HEADLESS: "true",
                QA_ASSERTION_TIMEOUT_MS: "2000",
                QA_RETRY_DELAY_MS: "0",
            },
            validation: {
                caseValidation: new Map([
                    [wrongIntentCase.key, wrongIntentCase.content],
                    [semanticMismatchCase.key, semanticMismatchCase.content],
                ]),
                nluCaptureSources: [makeHttpNluSource(fixture.origin)],
                semantic: async (_expected, actual) => {
                    if (actual.includes("two weeks")) {
                        return {
                            passed: true,
                            reviewRequired: false,
                            score: 96,
                            explanation: "Semantic reply matched.",
                        };
                    }
                    return {
                        passed: false,
                        reviewRequired: false,
                        score: 12,
                        explanation: "Semantic reply did not match return policy.",
                    };
                },
            },
        });

        const manifest = JSON.parse(await readFile(workflow.executionResults, "utf8")) as { cases: CaseResult[] };
        const s2 = manifest.cases.find((c) => c.testCaseId === "NLU-S2")!;
        const s3 = manifest.cases.find((c) => c.testCaseId === "NLU-S3")!;

        assert.equal(qaOutcome(s2), "FAIL");
        assert.ok(s2.attempts.length >= 2, "Hard NLU failure should retry and fail");
        const s2Turn = s2.attempts[0]!.turns![0]!;
        assert.equal(s2Turn.status, "FAIL");
        assert.equal(s2Turn.score, 96);
        assert.equal(s2Turn.nluValidation?.status, "FAIL");
        assert.match(s2Turn.explanation, /NLU validation FAIL/);
        const s2ErrorLog = s2.attempts[0]!.logs!.find(
            (l) => l.level === "error" && l.message.includes("NLU validation FAIL"),
        );
        assert.ok(s2ErrorLog, "Hard NLU failure should be logged as error in attempt.logs");

        assert.equal(qaOutcome(s3), "FAIL");
        const s3Turn = s3.attempts[0]!.turns![0]!;
        assert.equal(s3Turn.status, "FAIL");
        assert.equal(s3Turn.nluValidation?.status, "PASS");
        assert.match(s3Turn.explanation, /Semantic reply did not match/);
        assert.match(s3Turn.explanation, /NLU validation PASS/);
    } finally {
        fixture.close();
        await rm(dir, { recursive: true, force: true });
    }
});

test("Scenario 4: missing entity fails vs unavailable entities under optional (PASS, countsAsPass=false) vs required (REVIEW/BLOCKED)", { timeout: 35_000 }, async () => {
    const fixture = await startNluChatFixture({
        onPrompt: (prompt) => {
            if (prompt === "Empty entities") {
                return {
                    reply: "Order checked.",
                    httpNluPayloads: [
                        {
                            meta: { turnId: 1, utterance: prompt },
                            nlu: { intent: "order_lookup", confidence: 0.9, entities: {} },
                        },
                    ],
                };
            }
            return {
                reply: "Order checked.",
                httpNluPayloads: [
                    {
                        meta: { turnId: 1, utterance: prompt },
                        nlu: { intent: "order_lookup", confidence: 0.9 },
                    },
                ],
            };
        },
    });
    const dir = await mkdtemp(path.join(tmpdir(), "qa-nlu-s4-"));
    try {
        const missingEntityCase = makeChatCase("NLU-S4-MISSING", fixture.url, [
            {
                input: "Empty entities",
                method: "exact",
                answers: ["Order checked."],
                nlu: { intent: "order_lookup", entities: { order_id: "QA-123" }, metadataPolicy: "optional" },
            },
        ]);
        const optionalUnavailableCase = makeChatCase("NLU-S4-OPTIONAL", fixture.url, [
            {
                input: "Unavailable entities optional",
                method: "exact",
                answers: ["Order checked."],
                nlu: { intent: "order_lookup", entities: { order_id: "QA-123" }, metadataPolicy: "optional" },
            },
        ]);
        const requiredUnavailableCase = makeChatCase("NLU-S4-REQUIRED", fixture.url, [
            {
                input: "Unavailable entities required",
                method: "exact",
                answers: ["Order checked."],
                nlu: { intent: "order_lookup", entities: { order_id: "QA-123" }, metadataPolicy: "required" },
            },
        ]);

        const workbookPath = path.join(dir, "s4.xlsx");
        await writeQaWorkbook(workbookPath, [
            missingEntityCase,
            optionalUnavailableCase,
            requiredUnavailableCase,
        ]);

        const workflow = await runWorkflow({
            original: workbookPath,
            outputDir: dir,
            env: {
                QA_ALLOWED_ORIGINS: fixture.origin,
                QA_ALLOW_REPEAT: "1",
                QA_HEADLESS: "true",
                QA_ASSERTION_TIMEOUT_MS: "2000",
                QA_RETRY_DELAY_MS: "0",
            },
            validation: {
                caseValidation: new Map([
                    [missingEntityCase.key, missingEntityCase.content],
                    [optionalUnavailableCase.key, optionalUnavailableCase.content],
                    [requiredUnavailableCase.key, requiredUnavailableCase.content],
                ]),
                nluCaptureSources: [makeHttpNluSource(fixture.origin)],
            },
        });

        const manifest = JSON.parse(await readFile(workflow.executionResults, "utf8")) as { cases: CaseResult[] };
        const missing = manifest.cases.find((c) => c.testCaseId === "NLU-S4-MISSING")!;
        const opt = manifest.cases.find((c) => c.testCaseId === "NLU-S4-OPTIONAL")!;
        const req = manifest.cases.find((c) => c.testCaseId === "NLU-S4-REQUIRED")!;

        assert.equal(qaOutcome(missing), "FAIL");
        assert.equal(missing.attempts[0]!.turns![0]!.status, "FAIL");
        assert.equal(missing.attempts[0]!.turns![0]!.nluValidation?.status, "FAIL");

        assert.equal(qaOutcome(opt), "PASS");
        const optTurn = opt.attempts[0]!.turns![0]!;
        assert.equal(optTurn.status, "PASS");
        assert.equal(optTurn.nluValidation?.status, "UNAVAILABLE");
        assert.equal(mapNluOutcomeToExecutionVerdict(optTurn.nluValidation).countsAsPass, false);
        assert.match(optTurn.explanation, /NLU validation UNAVAILABLE \(policy: optional\)/);

        assert.equal(qaOutcome(req), "BLOCKED");
        const reqAttempt = req.attempts[0]!;
        assert.equal(reqAttempt.runtime.reviewRequired, true);
        assert.equal(reqAttempt.turns![0]!.status, "REVIEW");
        assert.equal(reqAttempt.turns![0]!.nluValidation?.status, "UNAVAILABLE");
        assert.match(reqAttempt.turns![0]!.explanation, /NLU validation UNAVAILABLE \(policy: required\)/);
    } finally {
        fixture.close();
        await rm(dir, { recursive: true, force: true });
    }
});

test("Scenario 5: stale/unrelated metadata rejected, cross-turn isolation, and retry isolation via WebSocket", { timeout: 35_000 }, async () => {
    let retryAttemptHits = 0;
    const fixture = await startNluChatFixture({
        useWebSocket: true,
        onPrompt: (prompt) => {
            if (prompt === "Turn 1 check") {
                return {
                    reply: "Turn 1 OK",
                    wsNluFrames: [
                        JSON.stringify({
                            meta: { conversationId: "conv-iso", turnId: 1, utterance: "Turn 1 check" },
                            nlu: { intent: "order_status", confidence: 0.91 },
                        }),
                    ],
                };
            }
            if (prompt === "Turn 2 stale only") {
                return {
                    reply: "Turn 2 OK",
                    wsNluFrames: [
                        // Stale Turn 1 metadata + unrelated conversation metadata: both must be rejected
                        JSON.stringify({
                            meta: { conversationId: "conv-iso", turnId: 1, utterance: "Turn 1 check" },
                            nlu: { intent: "order_status", confidence: 0.99 },
                        }),
                        JSON.stringify({
                            meta: { conversationId: "conv-other", turnId: 2, utterance: "Turn 2 stale only" },
                            nlu: { intent: "cancel_order", confidence: 0.99 },
                        }),
                    ],
                };
            }
            if (prompt === "Retry isolated prompt") {
                retryAttemptHits += 1;
                if (retryAttemptHits === 1) {
                    return {
                        reply: "Retry reply OK",
                        wsNluFrames: [
                            JSON.stringify({
                                meta: { conversationId: "conv-retry-1", turnId: 1, utterance: prompt },
                                nlu: { intent: "wrong_intent_attempt_1", confidence: 0.9 },
                            }),
                        ],
                    };
                }
                return {
                    reply: "Retry reply OK",
                    wsNluFrames: [
                        JSON.stringify({
                            meta: { conversationId: "conv-retry-2", turnId: 1, utterance: prompt },
                            nlu: { intent: "expected_intent_attempt_2", confidence: 0.95 },
                        }),
                    ],
                };
            }
            return { reply: "Unhandled" };
        },
    });
    const dir = await mkdtemp(path.join(tmpdir(), "qa-nlu-s5-"));
    try {
        const crossTurnCase = makeChatCase("NLU-S5-CROSS-TURN", fixture.url, [
            {
                input: "Turn 1 check",
                method: "exact",
                answers: ["Turn 1 OK"],
                nlu: { intent: "order_status", minConfidence: 0.8 },
            },
            {
                input: "Turn 2 stale only",
                method: "exact",
                answers: ["Turn 2 OK"],
                nlu: { intent: "cancel_order", minConfidence: 0.8, metadataPolicy: "required" },
            },
        ]);
        const retryCase = makeChatCase("NLU-S5-RETRY", fixture.url, [
            {
                input: "Retry isolated prompt",
                method: "exact",
                answers: ["Retry reply OK"],
                nlu: { intent: "expected_intent_attempt_2", minConfidence: 0.8 },
            },
        ]);

        const wsSource: NluCaptureSourceConfig = {
            id: "fixture-ws-nlu",
            type: "websocket",
            origin: fixture.wsOrigin,
            urlPathPrefix: "/ws/nlu",
            confidenceScale: "0_1",
            captureWindowMs: 250,
            paths: {
                intentPath: "nlu.intent",
                confidencePath: "nlu.confidence",
                conversationIdPath: "meta.conversationId",
                turnIdPath: "meta.turnId",
                utterancePath: "meta.utterance",
            },
        };

        const workbookPath = path.join(dir, "s5.xlsx");
        await writeQaWorkbook(workbookPath, [crossTurnCase, retryCase]);

        const workflow = await runWorkflow({
            original: workbookPath,
            outputDir: dir,
            env: {
                QA_ALLOWED_ORIGINS: fixture.origin,
                QA_ALLOW_REPEAT: "1",
                QA_HEADLESS: "true",
                QA_ASSERTION_TIMEOUT_MS: "2000",
                QA_RETRY_DELAY_MS: "0",
            },
            validation: {
                caseValidation: new Map([
                    [crossTurnCase.key, crossTurnCase.content],
                    [retryCase.key, retryCase.content],
                ]),
                nluCaptureSources: [wsSource],
            },
        });

        const manifest = JSON.parse(await readFile(workflow.executionResults, "utf8")) as { cases: CaseResult[] };
        const crossTurn = manifest.cases.find((c) => c.testCaseId === "NLU-S5-CROSS-TURN")!;
        const retry = manifest.cases.find((c) => c.testCaseId === "NLU-S5-RETRY")!;

        // Cross-turn isolation: Turn 1 passes, Turn 2 rejects stale/unrelated frames -> UNAVAILABLE (required -> REVIEW/BLOCKED)
        assert.equal(qaOutcome(crossTurn), "BLOCKED");
        assert.equal(crossTurn.attempts[0]!.turns![0]!.status, "PASS");
        assert.equal(crossTurn.attempts[0]!.turns![0]!.nluValidation?.observedIntent, "order_status");
        assert.equal(crossTurn.attempts[0]!.turns![1]!.status, "REVIEW");
        assert.equal(crossTurn.attempts[0]!.turns![1]!.nluValidation?.status, "UNAVAILABLE");
        assert.equal(crossTurn.attempts[0]!.turns![1]!.nluValidation?.observedIntent, null);

        // Retry isolation: Attempt 1 fails with wrong intent, Attempt 2 receives fresh metadata and passes
        assert.equal(retry.attempts.length, 2);
        assert.equal(retry.attempts[0]!.status, "FAIL");
        assert.equal(retry.attempts[0]!.turns![0]!.nluValidation?.observedIntent, "wrong_intent_attempt_1");
        assert.equal(retry.attempts[1]!.status, "PASS");
        assert.equal(retry.attempts[1]!.turns![0]!.nluValidation?.observedIntent, "expected_intent_attempt_2");
        assert.equal(retry.passedAfterRetry, true);
    } finally {
        fixture.close();
        await rm(dir, { recursive: true, force: true });
    }
});

test("Scenario 6: malformed & oversized payloads handled safely, transport error retains ERROR, and listeners are cleaned up", { timeout: 35_000 }, async () => {
    const fixture = await startNluChatFixture({
        useWebSocket: true,
        onPrompt: (prompt) => {
            if (prompt === "Malformed payload") {
                return {
                    reply: "Handled malformed",
                    httpNluPayloads: [{ rawText: "{not valid json!!!" }],
                };
            }
            if (prompt === "Oversized payload") {
                return {
                    reply: "Handled oversized",
                    httpNluPayloads: [
                        {
                            meta: { turnId: 2, utterance: prompt },
                            nlu: { intent: "oversized", padding: "x".repeat(2048) },
                        },
                    ],
                };
            }
            if (prompt === "No reply transport error") {
                return { reply: null };
            }
            return { reply: "OK" };
        },
    });

    const browser = await chromium.launch({ headless: true });
    try {
        const context = await browser.newContext();
        const page = await context.newPage();
        await page.goto(fixture.url);

        const allowedOrigins = new Set([fixture.origin]);
        const sources: NluCaptureSourceConfig[] = [
            makeHttpNluSource(fixture.origin, { maxPayloadBytes: 512, captureWindowMs: 250 }),
            {
                id: "fixture-ws-cleanup",
                type: "websocket",
                origin: fixture.wsOrigin,
                urlPathPrefix: "/ws/nlu",
                confidenceScale: "0_1",
                captureWindowMs: 250,
                paths: { intentPath: "nlu.intent" },
            },
        ];

        // 6a. Direct session listener cleanup verification
        const directSession = createTurnNluCaptureSession(page, { sources, allowedOrigins });
        assert.ok(directSession.getActiveListenerCount() > 0);
        directSession.dispose();
        assert.equal(directSession.getActiveListenerCount(), 0);

        // 6b. Malformed + oversized payloads via runBrowserConversation -> safe UNAVAILABLE + listener cleanup
        const conversation: BrowserConversation = {
            url: fixture.url,
            inputSelector: "#message",
            sendSelector: "#send",
            replySelector: ".bot-reply",
            turns: [
                {
                    input: "Malformed payload",
                    method: "exact",
                    answers: ["Handled malformed"],
                    nlu: { intent: "any_intent", metadataPolicy: "optional" },
                },
                {
                    input: "Oversized payload",
                    method: "exact",
                    answers: ["Handled oversized"],
                    nlu: { intent: "oversized", metadataPolicy: "required" },
                },
            ],
        };
        const results = planTurnResults(conversation, []);
        await runBrowserConversation(page, conversation, results, {
            replyTimeout: 1500,
            sensitiveValues: [],
            checkPage: () => {},
            allowedOrigins,
            nluCaptureSources: sources,
        });

        assert.equal(results[0]!.status, "PASS");
        assert.equal(results[0]!.nluValidation?.status, "UNAVAILABLE");
        assert.match(results[0]!.explanation, /Malformed JSON/i);

        assert.equal(results[1]!.status, "REVIEW");
        assert.equal(results[1]!.nluValidation?.status, "UNAVAILABLE");
        assert.match(results[1]!.explanation, /maxPayloadBytes/i);

        const getPageListenerCount = (target: Page, event: string): number =>
            (target as unknown as { listenerCount: (name: string) => number }).listenerCount(event);

        assert.equal(getPageListenerCount(page, "response"), 0, "response listener must be disposed after normal completion");
        assert.equal(getPageListenerCount(page, "websocket"), 0, "websocket listener must be disposed after normal completion");

        // 6c. Transport error (no reply) retains ERROR and cleans up listeners
        const errorConv: BrowserConversation = {
            url: fixture.url,
            inputSelector: "#message",
            sendSelector: "#send",
            replySelector: ".bot-reply",
            turns: [
                {
                    input: "No reply transport error",
                    method: "exact",
                    answers: ["Never arrives"],
                    nlu: { intent: "any_intent" },
                },
            ],
        };
        const errorResults = planTurnResults(errorConv, []);
        await runBrowserConversation(page, errorConv, errorResults, {
            replyTimeout: 400,
            sensitiveValues: [],
            checkPage: () => {},
            allowedOrigins,
            nluCaptureSources: sources,
        });

        assert.equal(errorResults[0]!.status, "ERROR");
        assert.equal(errorResults[0]!.nluValidation, undefined);
        assert.equal(getPageListenerCount(page, "response"), 0, "response listener must be disposed after transport error");
        assert.equal(getPageListenerCount(page, "websocket"), 0, "websocket listener must be disposed after transport error");
    } finally {
        await browser.close();
        fixture.close();
    }
});

test("Scenario 7: sensitive entity values are redacted across nluValidation, explanation, attempt.logs, and execution-results.json", { timeout: 30_000 }, async () => {
    const secretEmail = "alice.secret@example.com";
    const secretBadge = "BADGE-SECRET-9991";
    const secretObservedWrong = "WRONG-SECRET-8882";

    const fixture = await startNluChatFixture({
        onPrompt: () => ({
            reply: "Verification processed.",
            domNluJson: JSON.stringify({
                meta: { turnId: 1, utterance: "Verify my account" },
                nlu: {
                    intent: "verify_account",
                    confidence: 0.94,
                    entities: {
                        email: secretEmail,
                        badge_code: secretObservedWrong,
                    },
                },
            }),
        }),
    });
    const dir = await mkdtemp(path.join(tmpdir(), "qa-nlu-s7-"));
    try {
        const snapshot = makeChatCase("NLU-S7", fixture.url, [
            {
                input: "Verify my account",
                method: "exact",
                answers: ["Verification processed."],
                nlu: {
                    intent: "verify_account",
                    entities: {
                        email: secretEmail,
                        badge_code: { values: [secretBadge], sensitive: true },
                    },
                },
            },
        ]);
        const domSource: NluCaptureSourceConfig = {
            id: "fixture-dom-nlu",
            type: "dom",
            origin: fixture.origin,
            domSelector: "#nlu-meta",
            confidenceScale: "0_1",
            captureWindowMs: 250,
            paths: {
                intentPath: "nlu.intent",
                confidencePath: "nlu.confidence",
                entitiesPath: "nlu.entities",
                turnIdPath: "meta.turnId",
                utterancePath: "meta.utterance",
            },
        };
        const workbookPath = path.join(dir, "s7.xlsx");
        await writeQaWorkbook(workbookPath, [snapshot]);

        const workflow = await runWorkflow({
            original: workbookPath,
            outputDir: dir,
            evidenceSecrets: [secretEmail, secretBadge, secretObservedWrong],
            env: {
                QA_ALLOWED_ORIGINS: fixture.origin,
                QA_ALLOW_REPEAT: "1",
                QA_HEADLESS: "true",
                QA_ASSERTION_TIMEOUT_MS: "2000",
                QA_RETRY_DELAY_MS: "0",
            },
            validation: {
                caseValidation: new Map([[snapshot.key, snapshot.content]]),
                nluCaptureSources: [domSource],
            },
        });

        const rawJson = await readFile(workflow.executionResults, "utf8");
        for (const secret of [secretEmail, secretBadge, secretObservedWrong]) {
            assert.equal(rawJson.includes(secret), false, `execution-results.json must not leak "${secret}"`);
        }

        const manifest = JSON.parse(rawJson) as { cases: CaseResult[] };
        const result = manifest.cases[0]!;
        const turn = result.attempts[0]!.turns![0]!;
        assert.equal(turn.status, "FAIL");
        assert.ok(turn.nluValidation);
        const serializedNlu = JSON.stringify(turn.nluValidation);
        const serializedLogs = JSON.stringify(result.attempts[0]!.logs ?? []);
        for (const secret of [secretEmail, secretBadge, secretObservedWrong]) {
            assert.equal(serializedNlu.includes(secret), false);
            assert.equal(turn.explanation.includes(secret), false);
            assert.equal(serializedLogs.includes(secret), false);
        }
        assert.match(turn.explanation, /\[redacted\]/);
    } finally {
        fixture.close();
        await rm(dir, { recursive: true, force: true });
    }
});

test("Scenario 8: legacy conversation case without turn.nlu performs zero NLU capture and preserves existing behavior", { timeout: 30_000 }, async () => {
    const fixture = await startNluChatFixture({
        onPrompt: () => ({
            reply: "Hello legacy!",
            httpNluPayloads: [
                {
                    meta: { turnId: 1, utterance: "Hi" },
                    nlu: { intent: "greeting", confidence: 0.99 },
                },
            ],
        }),
    });
    const dir = await mkdtemp(path.join(tmpdir(), "qa-nlu-s8-"));
    try {
        const legacyCase = makeChatCase("NLU-S8-LEGACY", fixture.url, [
            { input: "Hi", method: "exact", answers: ["Hello legacy!"] },
        ]);
        const workbookPath = path.join(dir, "s8.xlsx");
        await writeQaWorkbook(workbookPath, [legacyCase]);

        const workflow = await runWorkflow({
            original: workbookPath,
            outputDir: dir,
            env: {
                QA_ALLOWED_ORIGINS: fixture.origin,
                QA_ALLOW_REPEAT: "1",
                QA_HEADLESS: "true",
                QA_ASSERTION_TIMEOUT_MS: "2000",
                QA_RETRY_DELAY_MS: "0",
            },
            validation: {
                caseValidation: new Map([[legacyCase.key, legacyCase.content]]),
                nluCaptureSources: [makeHttpNluSource(fixture.origin)],
            },
        });

        const manifest = JSON.parse(await readFile(workflow.executionResults, "utf8")) as { cases: CaseResult[] };
        const result = manifest.cases[0]!;
        assert.equal(qaOutcome(result), "PASS", result.remarks);
        const turn = result.attempts[0]!.turns![0]!;
        assert.equal(turn.status, "PASS");
        assert.equal(turn.nluValidation, undefined);
        assert.equal(turn.explanation.includes("NLU validation"), false);
        const nluLogs = (result.attempts[0]!.logs ?? []).filter((l) => l.message.includes("NLU validation"));
        assert.equal(nluLogs.length, 0);
    } finally {
        fixture.close();
        await rm(dir, { recursive: true, force: true });
    }
});

test("formatTurnNluSummary produces plain-language output for PASS, FAIL, and UNAVAILABLE", () => {
    const summary = formatTurnNluSummary({
        status: "UNAVAILABLE",
        metadataPolicy: "required",
        metadataAvailable: false,
        hardFailure: false,
        requiresReview: true,
        source: "fixture-source",
        observedIntent: null,
        observedConfidence: null,
        checks: [
            {
                field: "intent",
                status: "UNAVAILABLE",
                expected: "refund_policy",
                observed: null,
                reason: "Platform did not expose intent metadata.",
            },
        ],
        summary: "NLU metadata unavailable and required for review (1 unavailable, 0 passed; policy: required).",
    });
    assert.match(summary, /UNAVAILABLE \(policy: required\)/);
    assert.match(summary, /source: fixture-source, unavailable/);
    assert.match(summary, /intent: UNAVAILABLE/);
    assert.match(summary, /Platform did not expose intent metadata/);
});
