import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import ExcelJS from "exceljs";
import { qaOutcome, type QaCaseSnapshot } from "../../qa/contracts.ts";
import { editableChatFields, parseEditableChatDraft, serializeEditableChatDraft } from "../../qa/conversation-fields.ts";
import { evaluateMatchDetailed } from "../../qa/matching.ts";
import { applyEnvironmentToSelection, projectEnvironmentRuntime, type RunEnvironment } from "../../qa/project-environment.ts";
import { parseSemanticResponse } from "../../qa/semantic.ts";
import { writeQaWorkbook } from "../../qa/workbook.ts";
import { runWorkflow } from "../../workflow/workflow.ts";
import type { CaseResult } from "../results.ts";
import { startConversationFixture } from "./fixtures/conversation-fixture.ts";

test("evaluateMatchDetailed reports scores and plain-language reasons including missing keywords", () => {
    const keywordFail = evaluateMatchDetailed("Order QA-123 received.", "received refund expedited", "keyword");
    assert.equal(keywordFail.passed, false);
    assert.equal(keywordFail.score, 33);
    assert.match(keywordFail.explanation, /missing required keyword\(s\): refund, expedited/i);

    const caseMismatch = evaluateMatchDetailed("hello!", "Hello!", "exact");
    assert.equal(caseMismatch.passed, false);
    assert.equal(caseMismatch.score, 0);
    assert.match(caseMismatch.explanation, /casing or spacing/i);

    const containsCase = evaluateMatchDetailed("Returns are accepted within 14 DAYS.", "14 days", "contains");
    assert.equal(containsCase.passed, false);
    assert.match(containsCase.explanation, /different letter casing/i);
});

test("parseSemanticResponse extracts score, matched approved reference, and plain-English reason", () => {
    const refs = ["The deadline for a return is 14 days.", "Returns are allowed within two weeks."];
    const matched = parseSemanticResponse(
        JSON.stringify({
            decision: "match",
            similarity: 94,
            matchedAnswerIndex: 1,
            reason: "The bot reply matches the approved two-week return policy.",
        }),
        refs,
    );
    assert.deepEqual(matched, {
        passed: true,
        reviewRequired: false,
        score: 94,
        matchedAnswer: "Returns are allowed within two weeks.",
        explanation: "The bot reply matches the approved two-week return policy.",
    });

    const fractionalScore = parseSemanticResponse(
        JSON.stringify({ decision: "mismatch", similarity: 0.32, matchedAnswerIndex: null, reason: "The reply stated 30 days instead of 14 days." }),
        refs,
    );
    assert.equal(fractionalScore.passed, false);
    assert.equal(fractionalScore.reviewRequired, false);
    assert.equal(fractionalScore.score, 32);
    assert.match(fractionalScore.explanation, /30 days/);

    const malformed = parseSemanticResponse("not json", refs);
    assert.equal(malformed.reviewRequired, true);
    assert.ok(malformed.explanation.length > 0);
});

test("parseEditableChatDraft and serializeEditableChatDraft round-trip multi-turn methods and approved answers", () => {
    const draft = {
        chatUrl: "{{BASE_URL}}/chat",
        otherTestData: "Region: APAC",
        turns: [
            { input: "Hello", method: "exact" as const, answers: ["Hello!"] },
            { input: "Return policy?", method: "semantic" as const, answers: ["14 days", "Two weeks"] },
        ],
    };
    const fields = serializeEditableChatDraft(draft);
    const parsed = parseEditableChatDraft({ ...fields, method: "exact", assertionMethods: {} });
    assert.deepEqual(parsed, draft);
});

test("a mixed run uses the conversation runner only for cases with chat turns", { timeout: 45_000 }, async () => {
    const { server, url } = await startConversationFixture();
    const directory = await mkdtemp(path.join(tmpdir(), "qa-conversation-"));
    try {
        const chat = { url: "{{BASE_URL}}/chat", inputSelector: "#message", sendSelector: "#send", replySelector: ".bot-reply" };
        const referenceAnswers = ["The deadline for a return is 14 days.", "Returns are allowed within two weeks."];
        const snapshot: QaCaseSnapshot = {
            caseId: "1", key: "AIV-PASS", version: 1,
            content: {
                title: "Chat smoke test", precondition: "Open a test chat", testData: "",
                steps: `Navigate to ${chat.url}`, expected: "Each reply matches", method: "exact", assertionMethods: {}, draft: false,
                conversation: { ...chat, turns: [
                    { input: "Hello", method: "exact", answers: ["Hello!"] },
                    { input: "What is the refund period?", method: "contains", answers: ["14 days"] },
                    { input: "My order is QA-123", method: "keyword", answers: ["received order"] },
                    { input: "Repeat my order number", method: "regex", answers: ["^Order: QA-\\d{3}$"] },
                    { input: "How long do I have to return it?", method: "semantic", answers: referenceAnswers },
                ] },
            },
        };
        const failure: QaCaseSnapshot = {
            ...snapshot, caseId: "2", key: "AIV-FAIL",
            content: { ...snapshot.content, conversation: { ...chat, turns: [
                { input: "Hello", method: "exact", answers: ["Goodbye!"] },
                { input: "What is the refund period?", method: "contains", answers: ["14 days"] },
            ] } },
        };
        const noReply: QaCaseSnapshot = {
            ...snapshot, caseId: "3", key: "AIV-ERROR",
            content: { ...snapshot.content, conversation: { ...chat, turns: [
                { input: "No reply", method: "exact", answers: ["Hello!"] },
                { input: "Hello", method: "exact", answers: ["Hello!"] },
            ] } },
        };
        const openChatPage: QaCaseSnapshot = {
            caseId: "4", key: "CHAT-PAGE", version: 1,
            content: {
                title: "Chatbot page loads", precondition: "Open a browser", testData: "",
                steps: `Navigate to ${chat.url}`, expected: 'The text "QA chat fixture" is displayed',
                method: "exact", assertionMethods: {}, draft: false,
            },
        };
        const origin = new URL(url).origin;
        const environment: RunEnvironment = {
            id: "fixture", name: "QA chat fixture", base_url: origin, sourceBaseUrl: origin,
            auth_mode: "none", ticket_forms: {},
        };
        const { conversation, ...baseCase } = snapshot.content;
        const textChat = { ...snapshot, content: { ...baseCase, ...editableChatFields(snapshot.content), testData: `Chat URL: ${chat.url}` } };
        assert.deepEqual(conversation?.turns[0], { input: "Hello", method: "exact", answers: ["Hello!"] });
        const invalidChat = {
            ...textChat, caseId: "5", key: "CHAT-INCOMPLETE",
            content: { ...textChat.content, expected: "Chat reply 1: Hello!" },
        };
        const selection = applyEnvironmentToSelection([textChat, failure, noReply, openChatPage, invalidChat], environment);
        const original = path.join(directory, "cases.xlsx");
        await writeQaWorkbook(original, selection);
        let semanticInput: { expected: string | readonly string[]; actual: string } | undefined;
        const workflow = await runWorkflow({
            original, outputDir: directory,
            env: projectEnvironmentRuntime(environment, {}, {
                QA_ALLOWED_ORIGINS: origin, QA_ALLOW_REPEAT: "1", QA_HEADLESS: "true", QA_ASSERTION_TIMEOUT_MS: "700",
            }),
            validation: {
                caseValidation: new Map(selection.map((item) => [item.key, item.content])),
                managedEnvironment: true,
                semantic: async (expected, actual) => {
                    semanticInput = { expected, actual };
                    return {
                        passed: true,
                        reviewRequired: false,
                        score: 93,
                        matchedAnswer: referenceAnswers[1],
                        explanation: "The reply agrees with the approved two-week return policy.",
                    };
                },
            },
        });
        const manifest = JSON.parse(await readFile(workflow.executionResults, "utf8")) as { cases: CaseResult[] };
        const passed = manifest.cases.find((row) => row.testCaseId === snapshot.key)!;
        const failed = manifest.cases.find((row) => row.testCaseId === failure.key)!;
        const errored = manifest.cases.find((row) => row.testCaseId === noReply.key)!;
        const browserOnly = manifest.cases.find((row) => row.testCaseId === openChatPage.key)!;
        const blocked = manifest.cases.find((row) => row.testCaseId === invalidChat.key)!;
        assert.equal(qaOutcome(passed), "PASS", passed.remarks);
        assert.deepEqual(passed.attempts[0]?.turns?.map((turn) => [turn.method, turn.actual, turn.status, turn.score]), [
            ["exact", "Hello!", "PASS", 100], ["contains", "Returns are accepted within 14 days.", "PASS", 100],
            ["keyword", "Order QA-123 received.", "PASS", 100], ["regex", "Order: QA-123", "PASS", 100],
            ["semantic", "You have two weeks to return it.", "PASS", 93],
        ]);
        assert.equal(passed.attempts[0]?.turns?.[4]?.matchedAnswer, referenceAnswers[1]);
        assert.deepEqual(semanticInput, { expected: referenceAnswers, actual: "You have two weeks to return it." });
        assert.equal(qaOutcome(failed), "FAIL");
        assert.ok(failed.attempts.every((attempt) => attempt.turns?.[0]?.status === "FAIL" && attempt.turns[1]?.status === "PASS"));
        assert.match(failed.attempts[0]?.failureReason ?? "", /Turn 1.*did not match/);
        assert.equal(qaOutcome(errored), "ERROR");
        assert.deepEqual(errored.attempts[0]?.turns?.map((turn) => [turn.actual, turn.status]), [[null, "ERROR"], [null, "NOT_RUN"]]);
        assert.equal(qaOutcome(browserOnly), "PASS", browserOnly.remarks);
        assert.equal(browserOnly.attempts[0]?.turns, undefined);
        assert.equal(browserOnly.attempts[0]?.assertions[0]?.status, "PASS");
        assert.equal(qaOutcome(blocked), "BLOCKED");
        assert.match(blocked.remarks, /Chat reply 2/);

        const evidenceWorkbook = new ExcelJS.Workbook();
        await evidenceWorkbook.xlsx.readFile(workflow.outputWorkbook);
        const turnLogSheet = evidenceWorkbook.getWorksheet("AI Validation");
        assert.ok(turnLogSheet, "Evidence workbook should include AI Validation sheet");
        assert.equal(turnLogSheet.columnCount, 19);
        assert.equal(turnLogSheet.getCell("G6").value, "semantic");
        assert.equal(turnLogSheet.getCell("H6").value, 0.93);
        assert.equal(turnLogSheet.getCell("H6").numFmt, "0%");
        assert.equal(turnLogSheet.getCell("I6").value, "Passed");
    } finally {
        server.close();
        await rm(directory, { recursive: true, force: true });
    }
});

test("supports collapsed iframe chat widgets with launcher click, iframe chat panel, and Enter submit", { timeout: 30_000 }, async () => {
    const widgetHost = createServer((req, res) => {
        if (req.url === "/launcher") {
            res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(
                `<!doctype html><button id="open-chat" aria-label="Open messaging" onclick="window.parent.postMessage('open-chat', '*')">Chat</button>`,
            );
            return;
        }
        if (req.url === "/messenger") {
            res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(`<!doctype html>
                <div id="log"><div data-testid="bot-msg">Welcome!</div></div>
                <textarea aria-label="Type a message"></textarea>
                <button type="button" aria-label="Send message">Send</button>
                <script>
                  const box = document.querySelector('textarea');
                  const send = () => {
                    const text = box.value.trim();
                    if (!text) return;
                    box.value = '';
                    const el = document.createElement('div');
                    el.dataset.testid = 'bot-msg';
                    el.textContent = text === 'Hello' ? 'Hello from iframe widget!' : 'Unhandled';
                    setTimeout(() => document.querySelector('#log').append(el), 20);
                  };
                  box.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); send(); } });
                  document.querySelector('button').addEventListener('click', send);
                </script>`);
            return;
        }
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(`<!doctype html>
            <h1>Widget Host Page</h1>
            <iframe title="Button to launch messaging window" src="/launcher"></iframe>
            <iframe title="Messaging window" src="/messenger" style="display:none"></iframe>
            <script>
              window.addEventListener('message', (e) => {
                if (e.data === 'open-chat') document.querySelector('iframe[title="Messaging window"]').style.display = 'block';
              });
            </script>`);
    });
    widgetHost.listen(0, "127.0.0.1");
    await once(widgetHost, "listening");
    const addr = widgetHost.address();
    assert.ok(addr && typeof addr === "object");
    const origin = `http://127.0.0.1:${addr.port}`;
    const directory = await mkdtemp(path.join(tmpdir(), "qa-iframe-widget-"));
    try {
        const snapshot: QaCaseSnapshot = {
            caseId: "widget-1",
            key: "WIDGET-001",
            version: 1,
            content: {
                title: "Iframe widget launcher and reply check",
                precondition: "Open host page",
                testData: `Chat URL: ${origin}/`,
                steps: "Send chat message: Hello",
                expected: "Chat reply 1 [exact]: Hello from iframe widget!",
                method: "exact",
                assertionMethods: {},
                draft: false,
            },
        };
        const source = path.join(directory, "widget.xlsx");
        await writeQaWorkbook(source, [snapshot]);
        const sharedSelectors = JSON.stringify({
            [origin]: {
                launcherFrameSelector: 'iframe[title="Button to launch messaging window"]',
                launcherSelector: 'button[aria-label="Open messaging"]',
                frameSelector: 'iframe[title="Messaging window"]',
                inputSelector: 'textarea[aria-label="Type a message"]',
                sendSelector: 'button[aria-label="Send message"]',
                replySelector: '[data-testid="bot-msg"]',
                submitKey: "Enter",
            },
        });
        const workflow = await runWorkflow({
            original: source,
            outputDir: directory,
            env: {
                QA_ALLOWED_ORIGINS: origin,
                QA_ALLOW_REPEAT: "1",
                QA_HEADLESS: "true",
                QA_ASSERTION_TIMEOUT_MS: "2000",
                QA_CHAT_SELECTORS_BY_ORIGIN: sharedSelectors,
            },
            validation: {
                caseValidation: new Map([[snapshot.key, snapshot.content]]),
            },
        });
        const manifest = JSON.parse(await readFile(workflow.executionResults, "utf8")) as { cases: CaseResult[] };
        const result = manifest.cases[0]!;
        assert.equal(qaOutcome(result), "PASS", result.remarks);
        assert.equal(result.attempts[0]?.turns?.[0]?.actual, "Hello from iframe widget!");
        assert.equal(result.attempts[0]?.turns?.[0]?.score, 100);
    } finally {
        widgetHost.close();
        await rm(directory, { recursive: true, force: true });
    }
});

test("runs Customer Input N cases with automatic setup turns and semantic check on the final turn", { timeout: 30_000 }, async () => {
    const { server, url } = await startConversationFixture();
    const directory = await mkdtemp(path.join(tmpdir(), "qa-customer-inputs-"));
    try {
        const origin = new URL(url).origin;
        const snapshot: QaCaseSnapshot = {
            caseId: "ci-1",
            key: "QA-CI-001",
            version: 1,
            content: {
                title: "Multi-turn Customer Input format with final semantic check",
                precondition: "Chat is open",
                testData: [
                    `URL: ${url}`,
                    'Customer Input 1: "Hello"',
                    'Customer Input 2: "My order is QA-123"',
                    'Customer Input 3: "How long do I have to return it?"',
                ].join("\n"),
                steps: "1. Start a new chat.\n2. Send inputs 1-3 and observe the final answer.",
                expected: "Returns are allowed within two weeks.",
                method: "exact",
                assertionMethods: {},
                draft: false,
            },
        };
        const source = path.join(directory, "customer-inputs.xlsx");
        await writeQaWorkbook(source, [snapshot]);
        const workflow = await runWorkflow({
            original: source,
            outputDir: directory,
            env: {
                QA_ALLOWED_ORIGINS: origin,
                QA_ALLOW_REPEAT: "1",
                QA_HEADLESS: "true",
                QA_ASSERTION_TIMEOUT_MS: "2000",
            },
            validation: {
                caseValidation: new Map([[snapshot.key, snapshot.content]]),
                semantic: async (_expected, actual) => ({
                    passed: actual.includes("two weeks"),
                    reviewRequired: false,
                    score: 96,
                    explanation: "Final turn matches the two-week return policy.",
                }),
            },
        });
        const manifest = JSON.parse(await readFile(workflow.executionResults, "utf8")) as { cases: CaseResult[] };
        const result = manifest.cases[0]!;
        assert.equal(qaOutcome(result), "PASS", result.remarks);
        const turns = result.attempts[0]?.turns ?? [];
        assert.equal(turns.length, 3);
        assert.deepEqual(turns.map((t) => [t.number, t.status, t.actual]), [
            [1, "PASS", "Hello!"],
            [2, "PASS", "Order QA-123 received."],
            [3, "PASS", "You have two weeks to return it."],
        ]);
        assert.match(turns[0]!.explanation, /Setup turn completed/);
        assert.equal(turns[2]!.method, "semantic");
        assert.equal(turns[2]!.score, 96);
    } finally {
        server.close();
        await rm(directory, { recursive: true, force: true });
    }
});
