import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import type { Page } from "playwright";
import type { NluCaptureSourceConfig } from "../../qa/contracts.ts";
import {
    DEFAULT_NLU_CAPTURE_WINDOW_MS,
    DEFAULT_NLU_MAX_PAYLOAD_BYTES,
    MAX_NLU_CAPTURE_WINDOW_MS,
    MAX_NLU_PAYLOAD_BYTES,
    createTurnNluCaptureSession,
    extractSnapshotFromPayload,
    normalizeConfidenceForScale,
    parseNluCaptureSourcesFromEnv,
} from "../nlu-capture.ts";

class FakeWebSocket extends EventEmitter {
    private readonly wsUrl: string;
    constructor(url: string) {
        super();
        this.wsUrl = url;
    }
    url(): string {
        return this.wsUrl;
    }
}

interface FakeDomEntry {
    text?: string | null;
    attributes?: Record<string, string | null>;
    throws?: boolean;
}

class FakePage extends EventEmitter {
    private currentUrl: string;
    private readonly domEntries: Map<string, FakeDomEntry>;

    constructor(url: string, domEntries: Record<string, FakeDomEntry> = {}) {
        super();
        this.currentUrl = url;
        this.domEntries = new Map(Object.entries(domEntries));
    }

    url(): string {
        return this.currentUrl;
    }

    setUrl(url: string): void {
        this.currentUrl = url;
    }

    locator(selector: string) {
        const entry = this.domEntries.get(selector);
        const handle = {
            first: () => handle,
            getAttribute: async (attr: string) => {
                if (!entry || entry.throws) {
                    throw new Error(`Locator timeout for ${selector}`);
                }
                return entry.attributes?.[attr] ?? null;
            },
            textContent: async () => {
                if (!entry || entry.throws) {
                    throw new Error(`Locator timeout for ${selector}`);
                }
                return entry.text ?? null;
            },
        };
        return handle;
    }
}

function makeFakeResponse(opts: {
    url: string;
    headers?: Record<string, string>;
    body: string | Buffer;
    onRequestAccess?: () => void;
}) {
    const buffer = typeof opts.body === "string" ? Buffer.from(opts.body, "utf8") : opts.body;
    return {
        url: () => opts.url,
        headers: () => opts.headers ?? { "content-type": "application/json" },
        body: async () => buffer,
        request: () => {
            opts.onRequestAccess?.();
            throw new Error("Request headers/cookies must never be read by NLU capture.");
        },
    };
}

describe("parseNluCaptureSourcesFromEnv", () => {
    it("returns empty array for undefined or blank env value", () => {
        assert.deepEqual(parseNluCaptureSourcesFromEnv(undefined), []);
        assert.deepEqual(parseNluCaptureSourcesFromEnv(""), []);
        assert.deepEqual(parseNluCaptureSourcesFromEnv("   "), []);
    });

    it("parses valid http_json, websocket, and dom source configs with defaults and normalized origins", () => {
        const raw = JSON.stringify([
            {
                id: "zendesk-nlu",
                type: "http_json",
                origin: "https://chat.example.com/",
                urlPathPrefix: "/api/nlu",
                confidenceScale: "0_1",
                paths: {
                    intentPath: "nlu.intent.name",
                    confidencePath: "nlu.intent.score",
                    entitiesPath: "nlu.entities",
                    conversationIdPath: "meta.conversation_id",
                    turnIdPath: "meta.turn_id",
                    utterancePath: "meta.utterance",
                },
            },
            {
                id: "cognigy-ws",
                type: "websocket",
                origin: "wss://ws.example.com:8443/",
                urlPathPrefix: "/socket",
                confidenceScale: "0_100",
                captureWindowMs: 2500,
                maxPayloadBytes: 16384,
                paths: {
                    intentPath: "data.intent",
                    confidencePath: "data.confidencePct",
                },
            },
            {
                id: "dom-debug",
                type: "dom",
                domSelector: "[data-nlu-snapshot]",
                domAttribute: "data-nlu-snapshot",
                confidenceScale: "0_1",
                paths: {
                    intentPath: "intent",
                },
            },
        ]);

        const parsed = parseNluCaptureSourcesFromEnv(raw);
        assert.equal(parsed.length, 3);
        assert.equal(parsed[0]!.origin, "https://chat.example.com");
        assert.equal(parsed[0]!.captureWindowMs, DEFAULT_NLU_CAPTURE_WINDOW_MS);
        assert.equal(parsed[0]!.maxPayloadBytes, DEFAULT_NLU_MAX_PAYLOAD_BYTES);
        assert.equal(parsed[1]!.origin, "wss://ws.example.com:8443");
        assert.equal(parsed[1]!.captureWindowMs, 2500);
        assert.equal(parsed[1]!.maxPayloadBytes, 16384);
        assert.equal(parsed[2]!.domSelector, "[data-nlu-snapshot]");
        assert.equal(parsed[2]!.domAttribute, "data-nlu-snapshot");
    });

    it("rejects credentialed URLs, query/hash/path origins, and missing required origins", () => {
        const base = {
            id: "bad-origin",
            type: "http_json",
            confidenceScale: "0_1",
            paths: { intentPath: "intent" },
        };

        assert.throws(
            () => parseNluCaptureSourcesFromEnv(JSON.stringify([{ ...base, origin: "https://user:pass@example.com" }])),
            /credentials/i,
        );
        assert.throws(
            () => parseNluCaptureSourcesFromEnv(JSON.stringify([{ ...base, origin: "https://example.com/api" }])),
            /path beyond/i,
        );
        assert.throws(
            () => parseNluCaptureSourcesFromEnv(JSON.stringify([{ ...base, origin: "https://example.com?token=abc" }])),
            /query parameters/i,
        );
        assert.throws(
            () => parseNluCaptureSourcesFromEnv(JSON.stringify([base])),
            /origin is required/i,
        );
    });

    it("rejects prototype-pollution path segments and malformed paths", () => {
        for (const badPath of ["__proto__.intent", "a.constructor.b", "prototype", "a..b", "a[0].b"]) {
            const raw = JSON.stringify([
                {
                    id: "bad-path",
                    type: "dom",
                    domSelector: "#nlu",
                    confidenceScale: "0_1",
                    paths: { intentPath: badPath },
                },
            ]);
            assert.throws(() => parseNluCaptureSourcesFromEnv(raw));
        }
    });

    it("rejects invalid source types, confidence scales, and out-of-bounds window/byte limits", () => {
        assert.throws(
            () =>
                parseNluCaptureSourcesFromEnv(
                    JSON.stringify([
                        {
                            id: "bad-type",
                            type: "graphql",
                            origin: "https://example.com",
                            confidenceScale: "0_1",
                            paths: {},
                        },
                    ]),
                ),
            /type must be one of/i,
        );

        assert.throws(
            () =>
                parseNluCaptureSourcesFromEnv(
                    JSON.stringify([
                        {
                            id: "bad-scale",
                            type: "dom",
                            domSelector: "#nlu",
                            confidenceScale: "percent",
                            paths: {},
                        },
                    ]),
                ),
            /confidenceScale/i,
        );

        assert.throws(
            () =>
                parseNluCaptureSourcesFromEnv(
                    JSON.stringify([
                        {
                            id: "too-big-window",
                            type: "dom",
                            domSelector: "#nlu",
                            confidenceScale: "0_1",
                            captureWindowMs: MAX_NLU_CAPTURE_WINDOW_MS + 1,
                            paths: {},
                        },
                    ]),
                ),
            /captureWindowMs/i,
        );

        assert.throws(
            () =>
                parseNluCaptureSourcesFromEnv(
                    JSON.stringify([
                        {
                            id: "too-big-bytes",
                            type: "dom",
                            domSelector: "#nlu",
                            confidenceScale: "0_1",
                            maxPayloadBytes: MAX_NLU_PAYLOAD_BYTES + 1,
                            paths: {},
                        },
                    ]),
                ),
            /maxPayloadBytes/i,
        );

        const eleven = Array.from({ length: 11 }, (_, idx) => ({
            id: `src-${idx}`,
            type: "dom",
            domSelector: "#nlu",
            confidenceScale: "0_1",
            paths: {},
        }));
        assert.throws(() => parseNluCaptureSourcesFromEnv(JSON.stringify(eleven)), /cannot exceed 10/i);
    });
});

describe("normalizeConfidenceForScale", () => {
    it("normalizes 0_1 and 0_100 accurately without guessing out-of-range values", () => {
        assert.equal(normalizeConfidenceForScale(0, "0_1"), 0);
        assert.equal(normalizeConfidenceForScale(0.875, "0_1"), 0.875);
        assert.equal(normalizeConfidenceForScale(1, "0_1"), 1);
        assert.equal(normalizeConfidenceForScale(85, "0_1"), null);
        assert.equal(normalizeConfidenceForScale(-0.1, "0_1"), null);

        assert.equal(normalizeConfidenceForScale(0, "0_100"), 0);
        assert.equal(normalizeConfidenceForScale(87.5, "0_100"), 0.875);
        assert.equal(normalizeConfidenceForScale(100, "0_100"), 1);
        assert.equal(normalizeConfidenceForScale(100.1, "0_100"), null);
        assert.equal(normalizeConfidenceForScale(-1, "0_100"), null);

        assert.equal(normalizeConfidenceForScale("0.85", "0_1"), null);
        assert.equal(normalizeConfidenceForScale(Number.NaN, "0_1"), null);
        assert.equal(normalizeConfidenceForScale(Number.POSITIVE_INFINITY, "0_100"), null);
        assert.equal(normalizeConfidenceForScale(null, "0_1"), null);
    });
});

describe("extractSnapshotFromPayload — entities, redaction, and non-persistence", () => {
    const baseSource: NluCaptureSourceConfig = {
        id: "nlu-src",
        type: "http_json",
        origin: "https://chat.example.com",
        confidenceScale: "0_100",
        paths: {
            intentPath: "nlu.intent",
            confidencePath: "nlu.confidence",
            entitiesPath: "nlu.entities",
        },
    };

    it("distinguishes missing/null entities from confirmed empty {} or [] and merges array-form multi-value entities", () => {
        const missingRes = extractSnapshotFromPayload(
            { nlu: { intent: "check_balance", confidence: 92 } },
            baseSource,
            { turnNumber: 1, input: "balance" },
        );
        assert.equal(missingRes.matched, true);
        if (missingRes.matched) {
            assert.equal(missingRes.snapshot.entities, undefined);
            assert.equal(missingRes.snapshot.confidence, 0.92);
        }

        const nullRes = extractSnapshotFromPayload(
            { nlu: { intent: "check_balance", confidence: 92, entities: null } },
            baseSource,
            { turnNumber: 1, input: "balance" },
        );
        assert.equal(nullRes.matched, true);
        if (nullRes.matched) {
            assert.equal(nullRes.snapshot.entities, undefined);
        }

        const emptyObjRes = extractSnapshotFromPayload(
            { nlu: { intent: "check_balance", confidence: 92, entities: {} } },
            baseSource,
            { turnNumber: 1, input: "balance" },
        );
        assert.equal(emptyObjRes.matched, true);
        if (emptyObjRes.matched) {
            assert.deepEqual(emptyObjRes.snapshot.entities, {});
        }

        const emptyArrRes = extractSnapshotFromPayload(
            { nlu: { intent: "check_balance", confidence: 92, entities: [] } },
            baseSource,
            { turnNumber: 1, input: "balance" },
        );
        assert.equal(emptyArrRes.matched, true);
        if (emptyArrRes.matched) {
            assert.deepEqual(emptyArrRes.snapshot.entities, {});
        }

        const multiArrRes = extractSnapshotFromPayload(
            {
                nlu: {
                    intent: "book_flight",
                    confidence: 88.5,
                    entities: [
                        { name: "city", value: "Manila" },
                        { entity: "city", value: "Cebu" },
                        { key: "cabin", value: "economy" },
                    ],
                },
            },
            baseSource,
            { turnNumber: 1, input: "fly Manila to Cebu" },
        );
        assert.equal(multiArrRes.matched, true);
        if (multiArrRes.matched) {
            assert.deepEqual(multiArrRes.snapshot.entities, {
                city: ["Manila", "Cebu"],
                cabin: "economy",
            });
        }
    });

    it("redacts sensitive values and secrets and never leaks raw payload keys into snapshot", () => {
        const res = extractSnapshotFromPayload(
            {
                nlu: {
                    intent: "verify_otp Bearer eyJhbGciOiJIUzI1NiJ9.secretpayload",
                    confidence: 95,
                    entities: {
                        otp: "987654",
                        note: "password=supersecret123",
                        tokenRef: "VAULT_CRED_MY_API_KEY",
                    },
                },
                rawTranscript: "DO NOT PERSIST",
                headers: { Authorization: "Bearer raw-auth-token" },
                cookies: "session=raw-cookie",
            },
            baseSource,
            { turnNumber: 1, input: "my otp is 987654", sensitiveValues: ["987654"] },
        );

        assert.equal(res.matched, true);
        if (res.matched) {
            assert.equal(res.snapshot.intent, "verify_otp Bearer [redacted]");
            assert.deepEqual(res.snapshot.entities, {
                otp: "[redacted]",
                note: "password=[redacted]",
                tokenRef: "[redacted]",
            });
            const serialized = JSON.stringify(res.snapshot);
            assert.equal(serialized.includes("DO NOT PERSIST"), false);
            assert.equal(serialized.includes("raw-auth-token"), false);
            assert.equal(serialized.includes("raw-cookie"), false);
            assert.equal(serialized.includes("987654"), false);
            assert.equal(serialized.includes("supersecret123"), false);
            assert.equal(serialized.includes("VAULT_CRED_MY_API_KEY"), false);
            assert.deepEqual(Object.keys(res.snapshot).sort(), ["confidence", "entities", "intent", "source"]);
        }
    });
});

describe("createTurnNluCaptureSession — HTTP JSON capture", () => {
    it("extracts allowlisted fields, rejects unapproved origins/prefixes, enforces byte limits, handles malformed JSON, and never reads request headers", async () => {
        const page = new FakePage("https://chat.example.com/widget");
        let requestAccessed = false;

        const sources: NluCaptureSourceConfig[] = [
            {
                id: "approved-http",
                type: "http_json",
                origin: "https://chat.example.com",
                urlPathPrefix: "/api/nlu",
                confidenceScale: "0_1",
                maxPayloadBytes: 512,
                captureWindowMs: 200,
                paths: {
                    intentPath: "result.intent",
                    confidencePath: "result.confidence",
                    entitiesPath: "result.entities",
                },
            },
            {
                id: "unapproved-http",
                type: "http_json",
                origin: "https://evil.example.net",
                urlPathPrefix: "/api/nlu",
                confidenceScale: "0_1",
                paths: { intentPath: "result.intent" },
            },
        ];

        const session = createTurnNluCaptureSession(page as unknown as Page, {
            sources,
            allowedOrigins: new Set(["https://chat.example.com"]),
        });

        // Turn 1: Unapproved origin and wrong path prefix are ignored; matching response is captured.
        session.beginTurn({ turnNumber: 1, input: "track order" });
        page.emit(
            "response",
            makeFakeResponse({
                url: "https://evil.example.net/api/nlu/turn",
                body: JSON.stringify({ result: { intent: "hijacked_intent", confidence: 0.99 } }),
                onRequestAccess: () => {
                    requestAccessed = true;
                },
            }),
        );
        page.emit(
            "response",
            makeFakeResponse({
                url: "https://chat.example.com/other/endpoint",
                body: JSON.stringify({ result: { intent: "wrong_prefix", confidence: 0.99 } }),
                onRequestAccess: () => {
                    requestAccessed = true;
                },
            }),
        );
        page.emit(
            "response",
            makeFakeResponse({
                url: "https://chat.example.com/api/nlu/turn",
                body: JSON.stringify({
                    result: { intent: "track_order", confidence: 0.91, entities: { order_id: "ORD-42" } },
                }),
                onRequestAccess: () => {
                    requestAccessed = true;
                },
            }),
        );

        const snap1 = await session.finishTurn({ waitMs: 60 });
        assert.equal(requestAccessed, false);
        assert.deepEqual(snap1, {
            source: "approved-http",
            intent: "track_order",
            confidence: 0.91,
            entities: { order_id: "ORD-42" },
        });

        // Turn 2: Oversized content-length rejected without reading body.
        session.beginTurn({ turnNumber: 2, input: "huge header" });
        let bodyRead = false;
        page.emit("response", {
            url: () => "https://chat.example.com/api/nlu/turn",
            headers: () => ({ "content-type": "application/json", "content-length": "99999" }),
            body: async () => {
                bodyRead = true;
                return Buffer.from("{}");
            },
        });
        const snap2 = await session.finishTurn({ waitMs: 60 });
        assert.equal(bodyRead, false);
        assert.match(snap2?.unavailableReason ?? "", /exceeded maxPayloadBytes/i);

        // Turn 3: Oversized actual body bytes rejected even without content-length header.
        session.beginTurn({ turnNumber: 3, input: "huge body" });
        page.emit(
            "response",
            makeFakeResponse({
                url: "https://chat.example.com/api/nlu/turn",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ result: { intent: "x".repeat(600) } }),
            }),
        );
        const snap3 = await session.finishTurn({ waitMs: 60 });
        assert.match(snap3?.unavailableReason ?? "", /exceeded maxPayloadBytes/i);

        // Turn 4: Malformed JSON handled safely.
        session.beginTurn({ turnNumber: 4, input: "bad json" });
        page.emit(
            "response",
            makeFakeResponse({
                url: "https://chat.example.com/api/nlu/turn",
                body: "{not valid json",
            }),
        );
        const snap4 = await session.finishTurn({ waitMs: 60 });
        assert.match(snap4?.unavailableReason ?? "", /Malformed JSON/i);

        session.dispose();
        assert.equal(session.getActiveListenerCount(), 0);
    });
});

describe("createTurnNluCaptureSession — WebSocket correlation, ambiguity, and listener cleanup", () => {
    it("ignores pre-turn frames, correlates conversation/turn/utterance, flags ambiguity, and cleans up listeners idempotently", async () => {
        const page = new FakePage("https://chat.example.com/app");
        const wsSource: NluCaptureSourceConfig = {
            id: "ws-nlu",
            type: "websocket",
            origin: "wss://chat.example.com",
            urlPathPrefix: "/ws",
            confidenceScale: "0_1",
            captureWindowMs: 200,
            paths: {
                intentPath: "nlu.intent",
                confidencePath: "nlu.score",
                conversationIdPath: "convId",
                turnIdPath: "turnId",
                utterancePath: "text",
            },
        };

        const session = createTurnNluCaptureSession(page as unknown as Page, {
            sources: [wsSource],
            allowedOrigins: new Set(["https://chat.example.com"]),
        });

        // 1 page listener ("websocket")
        assert.equal(session.getActiveListenerCount(), 1);

        const ws = new FakeWebSocket("wss://chat.example.com/ws/chat");
        page.emit("websocket", ws);
        // 1 page listener + 2 ws listeners ("framereceived", "close")
        assert.equal(session.getActiveListenerCount(), 3);

        // Pre-turn stale frame must be ignored.
        ws.emit("framereceived", {
            payload: JSON.stringify({
                convId: "conv-1",
                turnId: 1,
                text: "check balance",
                nlu: { intent: "stale_pre_turn", score: 0.99 },
            }),
        });

        // Turn 1: Unrelated utterance and mismatched turn are ignored; correlated frame matches and locks convId.
        session.beginTurn({ turnNumber: 1, input: "  Check   Balance " });
        ws.emit("framereceived", {
            payload: JSON.stringify({
                convId: "conv-1",
                turnId: 1,
                text: "something else",
                nlu: { intent: "wrong_utterance", score: 0.8 },
            }),
        });
        ws.emit("framereceived", {
            payload: JSON.stringify({
                convId: "conv-1",
                turnId: 2,
                text: "check balance",
                nlu: { intent: "wrong_turn", score: 0.8 },
            }),
        });
        ws.emit("framereceived", {
            payload: JSON.stringify({
                convId: "conv-1",
                turnId: 1,
                text: "check balance",
                nlu: { intent: "check_balance", score: 0.88 },
            }),
        });

        const snap1 = await session.finishTurn({ waitMs: 50 });
        assert.deepEqual(snap1, {
            source: "ws-nlu",
            intent: "check_balance",
            confidence: 0.88,
        });

        // Turn 2: Unrelated conversation ID is rejected; conflicting frames on same turn report ambiguity.
        session.beginTurn({ turnNumber: 2, input: "cancel order" });
        ws.emit("framereceived", {
            payload: JSON.stringify({
                convId: "conv-OTHER",
                turnId: 2,
                text: "cancel order",
                nlu: { intent: "other_conv_intent", score: 0.99 },
            }),
        });
        ws.emit("framereceived", {
            payload: JSON.stringify({
                convId: "conv-1",
                turnId: 2,
                text: "cancel order",
                nlu: { intent: "cancel_order", score: 0.9 },
            }),
        });
        ws.emit("framereceived", {
            payload: JSON.stringify({
                convId: "conv-1",
                turnId: 2,
                text: "cancel order",
                nlu: { intent: "refund_order", score: 0.85 },
            }),
        });

        const snap2 = await session.finishTurn({ waitMs: 50 });
        assert.match(snap2?.unavailableReason ?? "", /Ambiguous NLU metadata/i);

        // Dispose cleans up all page and ws listeners and is idempotent.
        session.dispose();
        assert.equal(session.getActiveListenerCount(), 0);
        assert.equal(page.listenerCount("websocket"), 0);
        assert.equal(ws.listenerCount("framereceived"), 0);
        assert.equal(ws.listenerCount("close"), 0);

        session.dispose();
        assert.equal(session.getActiveListenerCount(), 0);
    });

    it("attaches zero listeners when no approved sources exist", async () => {
        const page = new FakePage("https://chat.example.com");
        const session = createTurnNluCaptureSession(page as unknown as Page, {
            sources: [
                {
                    id: "unapproved",
                    type: "http_json",
                    origin: "https://other.example.com",
                    confidenceScale: "0_1",
                    paths: { intentPath: "intent" },
                },
            ],
            allowedOrigins: new Set(["https://chat.example.com"]),
        });

        assert.equal(session.getActiveListenerCount(), 0);
        session.beginTurn({ turnNumber: 1, input: "hi" });
        const snap = await session.finishTurn({ waitMs: 50 });
        assert.equal(snap, null);
        session.dispose();
        assert.equal(session.getActiveListenerCount(), 0);
    });
});

describe("createTurnNluCaptureSession — DOM capture", () => {
    it("reads domAttribute and textContent, enforces allowedOrigins, and reports missing element as unavailable", async () => {
        const page = new FakePage("https://chat.example.com/support", {
            "[data-nlu-attr]": {
                attributes: {
                    "data-nlu": JSON.stringify({ intent: "billing_help", confidence: 0.82 }),
                },
            },
            "#nlu-json-script": {
                text: JSON.stringify({ intent: "tech_support", confidence: 76 }),
            },
        });

        // 1. domAttribute capture
        const attrSession = createTurnNluCaptureSession(page as unknown as Page, {
            sources: [
                {
                    id: "dom-attr",
                    type: "dom",
                    domSelector: "[data-nlu-attr]",
                    domAttribute: "data-nlu",
                    confidenceScale: "0_1",
                    paths: { intentPath: "intent", confidencePath: "confidence" },
                },
            ],
            allowedOrigins: new Set(["https://chat.example.com"]),
        });
        attrSession.beginTurn({ turnNumber: 1, input: "help with bill" });
        const attrSnap = await attrSession.finishTurn({ waitMs: 100 });
        assert.deepEqual(attrSnap, {
            source: "dom-attr",
            intent: "billing_help",
            confidence: 0.82,
        });
        attrSession.dispose();

        // 2. textContent capture
        const textSession = createTurnNluCaptureSession(page as unknown as Page, {
            sources: [
                {
                    id: "dom-text",
                    type: "dom",
                    domSelector: "#nlu-json-script",
                    confidenceScale: "0_100",
                    paths: { intentPath: "intent", confidencePath: "confidence" },
                },
            ],
            allowedOrigins: new Set(["https://chat.example.com"]),
        });
        textSession.beginTurn({ turnNumber: 1, input: "my app crashed" });
        const textSnap = await textSession.finishTurn({ waitMs: 100 });
        assert.deepEqual(textSnap, {
            source: "dom-text",
            intent: "tech_support",
            confidence: 0.76,
        });

        // 3. Unapproved page origin blocks DOM capture
        page.setUrl("https://untrusted.example.org/phish");
        textSession.beginTurn({ turnNumber: 2, input: "test" });
        const blockedSnap = await textSession.finishTurn({ waitMs: 100 });
        assert.match(blockedSnap?.unavailableReason ?? "", /No correlated NLU metadata/i);
        textSession.dispose();

        // 4. Missing element reports unavailable cleanly
        page.setUrl("https://chat.example.com/support");
        const missingSession = createTurnNluCaptureSession(page as unknown as Page, {
            sources: [
                {
                    id: "dom-missing",
                    type: "dom",
                    domSelector: "#does-not-exist",
                    confidenceScale: "0_1",
                    paths: { intentPath: "intent" },
                },
            ],
            allowedOrigins: new Set(["https://chat.example.com"]),
        });
        missingSession.beginTurn({ turnNumber: 1, input: "hello" });
        const missingSnap = await missingSession.finishTurn({ waitMs: 100 });
        assert.match(missingSnap?.unavailableReason ?? "", /No correlated NLU metadata/i);
        missingSession.dispose();
    });
});
