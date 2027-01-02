import type { Page, Response, WebSocket } from "playwright";
import {
    nluCaptureSourceTypes,
    nluConfidenceScales,
    type NluCaptureSourceConfig,
    type NluCaptureSourceType,
    type NluConfidenceScale,
    type NluFieldPaths,
    type PlatformNluSnapshot,
} from "../qa/contracts.ts";
import { redactEvidenceValue } from "./evidence.ts";

export const DEFAULT_NLU_CAPTURE_WINDOW_MS = 1500;
export const MAX_NLU_CAPTURE_WINDOW_MS = 10000;
export const DEFAULT_NLU_MAX_PAYLOAD_BYTES = 32768;
export const MAX_NLU_PAYLOAD_BYTES = 65536;

const MIN_NLU_CAPTURE_WINDOW_MS = 50;
const MIN_NLU_MAX_PAYLOAD_BYTES = 256;
const MAX_NLU_CAPTURE_SOURCES = 10;
const MAX_SOURCE_ID_LENGTH = 64;
const MAX_DOM_SELECTOR_LENGTH = 300;
const MAX_DOM_ATTRIBUTE_LENGTH = 100;
const MAX_EXTRACTED_STRING_LENGTH = 200;
const MAX_ENTITY_KEYS = 50;
const MAX_ENTITY_VALUES_PER_KEY = 20;
const CANDIDATE_SETTLE_MS = 40;

const SAFE_PATH_REGEX = /^[a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9_-]+)*$/;
const FORBIDDEN_PATH_SEGMENTS = new Set(["__proto__", "constructor", "prototype"]);
const ALLOWED_ORIGIN_PROTOCOLS = new Set(["http:", "https:", "ws:", "wss:"]);
const NLU_FIELD_PATH_KEYS: readonly (keyof NluFieldPaths)[] = [
    "intentPath",
    "confidencePath",
    "entitiesPath",
    "conversationIdPath",
    "turnIdPath",
    "utterancePath",
];

export interface TurnNluCaptureContext {
    turnNumber: number;
    input: string;
    expectedConversationId?: string | undefined;
    sensitiveValues?: readonly string[] | undefined;
}

export type NluExtractionResult =
    | { matched: true; snapshot: PlatformNluSnapshot; conversationId?: string | undefined }
    | { matched: false; reason: string };

export interface TurnNluCaptureSession {
    beginTurn(ctx: { turnNumber: number; input: string }): void;
    finishTurn(options?: { waitMs?: number | undefined }): Promise<PlatformNluSnapshot | null>;
    dispose(): void;
    getActiveListenerCount(): number;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
        return false;
    }
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
}

function normalizeOriginUrl(rawOrigin: string, index: number): string {
    let parsed: URL;
    try {
        parsed = new URL(rawOrigin);
    } catch {
        throw new Error(`NLU capture source[${index}]: invalid origin URL "${rawOrigin}".`);
    }
    if (!ALLOWED_ORIGIN_PROTOCOLS.has(parsed.protocol)) {
        throw new Error(
            `NLU capture source[${index}]: origin protocol "${parsed.protocol}" is not allowed (expected http:, https:, ws:, or wss:).`,
        );
    }
    if (parsed.username !== "" || parsed.password !== "") {
        throw new Error(`NLU capture source[${index}]: origin must not contain credentials.`);
    }
    if (parsed.search !== "" || parsed.hash !== "") {
        throw new Error(`NLU capture source[${index}]: origin must not contain query parameters or hash fragments.`);
    }
    if (parsed.pathname !== "" && parsed.pathname !== "/") {
        throw new Error(`NLU capture source[${index}]: origin must not include a path beyond "/".`);
    }
    return `${parsed.protocol}//${parsed.host}`;
}

function normalizeOriginToHttp(origin: string): string {
    try {
        const parsed = new URL(origin);
        if (parsed.protocol === "ws:") return `http://${parsed.host}`;
        if (parsed.protocol === "wss:") return `https://${parsed.host}`;
        return `${parsed.protocol}//${parsed.host}`;
    } catch {
        return origin;
    }
}

function isOriginAllowed(origin: string, allowedOrigins: ReadonlySet<string>): boolean {
    if (allowedOrigins.has(origin)) return true;
    const normalizedHttp = normalizeOriginToHttp(origin);
    return allowedOrigins.has(normalizedHttp);
}

function validateSafeDotPath(pathValue: unknown, fieldName: string, index: number): string {
    if (typeof pathValue !== "string" || !SAFE_PATH_REGEX.test(pathValue)) {
        throw new Error(
            `NLU capture source[${index}]: paths.${fieldName} must be a valid dot-separated path matching ${SAFE_PATH_REGEX.source}.`,
        );
    }
    const segments = pathValue.split(".");
    for (const segment of segments) {
        if (FORBIDDEN_PATH_SEGMENTS.has(segment)) {
            throw new Error(
                `NLU capture source[${index}]: paths.${fieldName} contains forbidden segment "${segment}".`,
            );
        }
    }
    return pathValue;
}

function resolveDotPath(root: Record<string, unknown>, path: string): unknown {
    if (!SAFE_PATH_REGEX.test(path)) return undefined;
    const segments = path.split(".");
    let current: unknown = root;
    for (const segment of segments) {
        if (FORBIDDEN_PATH_SEGMENTS.has(segment)) return undefined;
        if (current === null || typeof current !== "object" || Array.isArray(current)) {
            return undefined;
        }
        if (!Object.hasOwn(current, segment)) {
            return undefined;
        }
        current = (current as Record<string, unknown>)[segment];
    }
    return current;
}

function normalizeUtterance(value: string): string {
    return value.trim().replace(/\s+/g, " ").toLowerCase();
}

function sanitizeExtractedString(
    value: string,
    sensitiveValues: readonly string[] | undefined,
): string | null {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const redacted = redactEvidenceValue(trimmed, sensitiveValues ?? []);
    return redacted.slice(0, MAX_EXTRACTED_STRING_LENGTH);
}

export function parseNluCaptureSourcesFromEnv(raw: string | undefined): NluCaptureSourceConfig[] {
    if (raw === undefined || raw.trim() === "") {
        return [];
    }

    let parsed: unknown;
    try {
        parsed = JSON.parse(raw);
    } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        throw new Error(`Invalid NLU capture sources JSON: ${msg}`);
    }

    if (!Array.isArray(parsed)) {
        throw new Error("NLU capture sources must be a JSON array.");
    }
    if (parsed.length > MAX_NLU_CAPTURE_SOURCES) {
        throw new Error(`NLU capture sources cannot exceed ${MAX_NLU_CAPTURE_SOURCES} entries.`);
    }

    const configs: NluCaptureSourceConfig[] = [];
    for (let i = 0; i < parsed.length; i += 1) {
        const entry = parsed[i];
        if (!isPlainObject(entry)) {
            throw new Error(`NLU capture source[${i}] must be a JSON object.`);
        }

        const rawId = entry.id;
        if (typeof rawId !== "string" || rawId.trim().length === 0 || rawId.trim().length > MAX_SOURCE_ID_LENGTH) {
            throw new Error(
                `NLU capture source[${i}]: id must be a non-empty string of at most ${MAX_SOURCE_ID_LENGTH} characters.`,
            );
        }
        const id = rawId.trim();

        const rawType = entry.type;
        if (typeof rawType !== "string" || !(nluCaptureSourceTypes as readonly string[]).includes(rawType)) {
            throw new Error(
                `NLU capture source[${i}]: type must be one of ${nluCaptureSourceTypes.join(", ")}.`,
            );
        }
        const type = rawType as NluCaptureSourceType;

        const rawScale = entry.confidenceScale;
        if (typeof rawScale !== "string" || !(nluConfidenceScales as readonly string[]).includes(rawScale)) {
            throw new Error(
                `NLU capture source[${i}]: confidenceScale must be one of ${nluConfidenceScales.join(", ")}.`,
            );
        }
        const confidenceScale = rawScale as NluConfidenceScale;

        let origin: string | undefined;
        if (entry.origin !== undefined) {
            if (typeof entry.origin !== "string" || entry.origin.trim().length === 0) {
                throw new Error(`NLU capture source[${i}]: origin must be a non-empty URL string.`);
            }
            origin = normalizeOriginUrl(entry.origin.trim(), i);
        } else if (type === "http_json" || type === "websocket") {
            throw new Error(`NLU capture source[${i}]: origin is required for "${type}" sources.`);
        }

        let urlPathPrefix: string | undefined;
        if (entry.urlPathPrefix !== undefined) {
            if (
                typeof entry.urlPathPrefix !== "string" ||
                !entry.urlPathPrefix.startsWith("/") ||
                /\s/.test(entry.urlPathPrefix) ||
                entry.urlPathPrefix.includes("\\")
            ) {
                throw new Error(
                    `NLU capture source[${i}]: urlPathPrefix must start with "/" and contain no whitespace or backslashes.`,
                );
            }
            urlPathPrefix = entry.urlPathPrefix;
        }

        let domSelector: string | undefined;
        if (entry.domSelector !== undefined) {
            if (
                typeof entry.domSelector !== "string" ||
                entry.domSelector.trim().length === 0 ||
                entry.domSelector.trim().length > MAX_DOM_SELECTOR_LENGTH
            ) {
                throw new Error(
                    `NLU capture source[${i}]: domSelector must be a non-empty string of at most ${MAX_DOM_SELECTOR_LENGTH} characters.`,
                );
            }
            domSelector = entry.domSelector.trim();
        } else if (type === "dom") {
            throw new Error(`NLU capture source[${i}]: domSelector is required for "dom" sources.`);
        }

        let domAttribute: string | undefined;
        if (entry.domAttribute !== undefined) {
            if (
                typeof entry.domAttribute !== "string" ||
                entry.domAttribute.trim().length === 0 ||
                entry.domAttribute.trim().length > MAX_DOM_ATTRIBUTE_LENGTH
            ) {
                throw new Error(
                    `NLU capture source[${i}]: domAttribute must be a non-empty string of at most ${MAX_DOM_ATTRIBUTE_LENGTH} characters.`,
                );
            }
            domAttribute = entry.domAttribute.trim();
        }

        if (!isPlainObject(entry.paths)) {
            throw new Error(`NLU capture source[${i}]: paths must be a plain object.`);
        }
        const paths: NluFieldPaths = {};
        for (const key of NLU_FIELD_PATH_KEYS) {
            if (Object.hasOwn(entry.paths, key) && entry.paths[key] !== undefined) {
                paths[key] = validateSafeDotPath(entry.paths[key], key, i);
            }
        }

        let captureWindowMs = DEFAULT_NLU_CAPTURE_WINDOW_MS;
        if (entry.captureWindowMs !== undefined) {
            if (
                typeof entry.captureWindowMs !== "number" ||
                !Number.isFinite(entry.captureWindowMs) ||
                entry.captureWindowMs < MIN_NLU_CAPTURE_WINDOW_MS ||
                entry.captureWindowMs > MAX_NLU_CAPTURE_WINDOW_MS
            ) {
                throw new Error(
                    `NLU capture source[${i}]: captureWindowMs must be a finite number between ${MIN_NLU_CAPTURE_WINDOW_MS} and ${MAX_NLU_CAPTURE_WINDOW_MS}.`,
                );
            }
            captureWindowMs = Math.trunc(entry.captureWindowMs);
        }

        let maxPayloadBytes = DEFAULT_NLU_MAX_PAYLOAD_BYTES;
        if (entry.maxPayloadBytes !== undefined) {
            if (
                typeof entry.maxPayloadBytes !== "number" ||
                !Number.isFinite(entry.maxPayloadBytes) ||
                entry.maxPayloadBytes < MIN_NLU_MAX_PAYLOAD_BYTES ||
                entry.maxPayloadBytes > MAX_NLU_PAYLOAD_BYTES
            ) {
                throw new Error(
                    `NLU capture source[${i}]: maxPayloadBytes must be a finite number between ${MIN_NLU_MAX_PAYLOAD_BYTES} and ${MAX_NLU_PAYLOAD_BYTES}.`,
                );
            }
            maxPayloadBytes = Math.trunc(entry.maxPayloadBytes);
        }

        configs.push({
            id,
            type,
            ...(origin !== undefined ? { origin } : {}),
            ...(urlPathPrefix !== undefined ? { urlPathPrefix } : {}),
            ...(domSelector !== undefined ? { domSelector } : {}),
            ...(domAttribute !== undefined ? { domAttribute } : {}),
            confidenceScale,
            paths,
            captureWindowMs,
            maxPayloadBytes,
        });
    }

    return configs;
}

export function normalizeConfidenceForScale(
    value: unknown,
    scale: NluConfidenceScale,
): number | null {
    if (typeof value !== "number" || !Number.isFinite(value)) {
        return null;
    }
    if (scale === "0_1") {
        if (value >= 0 && value <= 1) {
            return value;
        }
        return null;
    }
    if (scale === "0_100") {
        if (value >= 0 && value <= 100) {
            return Math.round((value / 100) * 1e6) / 1e6;
        }
        return null;
    }
    return null;
}

function appendEntityValue(
    target: Record<string, string | string[]>,
    key: string,
    value: string,
): void {
    const existing = target[key];
    if (existing === undefined) {
        if (Object.keys(target).length >= MAX_ENTITY_KEYS) return;
        target[key] = value;
        return;
    }
    if (typeof existing === "string") {
        target[key] = [existing, value];
        return;
    }
    if (existing.length < MAX_ENTITY_VALUES_PER_KEY) {
        existing.push(value);
    }
}

function extractEntities(
    rawEntities: unknown,
    sensitiveValues: readonly string[] | undefined,
): Record<string, string | string[]> | undefined {
    if (rawEntities === undefined || rawEntities === null) {
        return undefined;
    }

    if (isPlainObject(rawEntities)) {
        const result: Record<string, string | string[]> = {};
        let keyCount = 0;
        for (const key of Object.keys(rawEntities)) {
            if (keyCount >= MAX_ENTITY_KEYS) break;
            if (FORBIDDEN_PATH_SEGMENTS.has(key)) continue;
            const trimmedKey = key.trim();
            if (!trimmedKey) continue;

            const rawVal = rawEntities[key];
            if (typeof rawVal === "string") {
                const cleaned = sanitizeExtractedString(rawVal, sensitiveValues);
                if (cleaned !== null) {
                    result[trimmedKey] = cleaned;
                    keyCount += 1;
                }
            } else if (Array.isArray(rawVal)) {
                const cleanedList: string[] = [];
                for (const item of rawVal) {
                    if (cleanedList.length >= MAX_ENTITY_VALUES_PER_KEY) break;
                    if (typeof item === "string") {
                        const cleaned = sanitizeExtractedString(item, sensitiveValues);
                        if (cleaned !== null) {
                            cleanedList.push(cleaned);
                        }
                    }
                }
                if (cleanedList.length > 0) {
                    result[trimmedKey] = cleanedList;
                    keyCount += 1;
                }
            }
        }
        return result;
    }

    if (Array.isArray(rawEntities)) {
        const result: Record<string, string | string[]> = {};
        for (const item of rawEntities) {
            if (!isPlainObject(item)) continue;
            const rawKey = Object.hasOwn(item, "name")
                ? item.name
                : Object.hasOwn(item, "entity")
                    ? item.entity
                    : Object.hasOwn(item, "key")
                        ? item.key
                        : undefined;
            if (typeof rawKey !== "string") continue;
            const key = rawKey.trim();
            if (!key || FORBIDDEN_PATH_SEGMENTS.has(key)) continue;
            if (!Object.hasOwn(item, "value")) continue;

            const rawVal = item.value;
            if (typeof rawVal === "string") {
                const cleaned = sanitizeExtractedString(rawVal, sensitiveValues);
                if (cleaned !== null) {
                    appendEntityValue(result, key, cleaned);
                }
            } else if (Array.isArray(rawVal)) {
                for (const subItem of rawVal) {
                    if (typeof subItem === "string") {
                        const cleaned = sanitizeExtractedString(subItem, sensitiveValues);
                        if (cleaned !== null) {
                            appendEntityValue(result, key, cleaned);
                        }
                    }
                }
            }
        }
        return result;
    }

    return undefined;
}

export function extractSnapshotFromPayload(
    payload: unknown,
    source: NluCaptureSourceConfig,
    context: TurnNluCaptureContext,
): NluExtractionResult {
    if (!isPlainObject(payload)) {
        return { matched: false, reason: "Malformed payload: expected a JSON object." };
    }

    let resolvedConversationId: string | undefined;
    if (source.paths.conversationIdPath) {
        const rawConvId = resolveDotPath(payload, source.paths.conversationIdPath);
        if (typeof rawConvId === "string" || (typeof rawConvId === "number" && Number.isFinite(rawConvId))) {
            const normalizedConvId = String(rawConvId).trim();
            if (normalizedConvId.length > 0) {
                resolvedConversationId = normalizedConvId;
                if (
                    context.expectedConversationId !== undefined &&
                    context.expectedConversationId.trim().length > 0 &&
                    normalizedConvId !== context.expectedConversationId.trim()
                ) {
                    return { matched: false, reason: "Unrelated conversation metadata." };
                }
            }
        }
    }

    if (source.paths.turnIdPath) {
        const rawTurnId = resolveDotPath(payload, source.paths.turnIdPath);
        if (typeof rawTurnId === "string" || (typeof rawTurnId === "number" && Number.isFinite(rawTurnId))) {
            const normalizedTurnId = String(rawTurnId).trim();
            if (normalizedTurnId !== String(context.turnNumber)) {
                return { matched: false, reason: "Stale or mismatched turn metadata." };
            }
        }
    }

    if (source.paths.utterancePath) {
        const rawUtterance = resolveDotPath(payload, source.paths.utterancePath);
        if (typeof rawUtterance === "string") {
            if (normalizeUtterance(rawUtterance) !== normalizeUtterance(context.input)) {
                return { matched: false, reason: "Unrelated utterance metadata." };
            }
        }
    }

    const snapshot: PlatformNluSnapshot = {
        source: source.id,
    };

    if (source.paths.intentPath) {
        const rawIntent = resolveDotPath(payload, source.paths.intentPath);
        if (typeof rawIntent === "string") {
            const cleanedIntent = sanitizeExtractedString(rawIntent, context.sensitiveValues);
            if (cleanedIntent !== null) {
                snapshot.intent = cleanedIntent;
            }
        }
    }

    if (source.paths.confidencePath) {
        const rawConfidence = resolveDotPath(payload, source.paths.confidencePath);
        if (rawConfidence !== undefined) {
            snapshot.confidence = normalizeConfidenceForScale(rawConfidence, source.confidenceScale);
        }
    }

    if (source.paths.entitiesPath) {
        const rawEntities = resolveDotPath(payload, source.paths.entitiesPath);
        const extractedEntities = extractEntities(rawEntities, context.sensitiveValues);
        if (extractedEntities !== undefined) {
            snapshot.entities = extractedEntities;
        }
    }

    return {
        matched: true,
        snapshot,
        ...(resolvedConversationId !== undefined ? { conversationId: resolvedConversationId } : {}),
    };
}

interface CapturedCandidate {
    sourceId: string;
    snapshot: PlatformNluSnapshot;
    conversationId?: string | undefined;
}

interface CaptureErrorEntry {
    sourceId: string;
    reason: string;
}

interface TrackedListener {
    event: string;
    handler: (...args: unknown[]) => void;
}

function canonicalSnapshotFingerprint(snapshot: PlatformNluSnapshot): string {
    let canonicalEntities: Record<string, string | readonly string[] | null | undefined> | null = null;
    if (snapshot.entities && typeof snapshot.entities === "object") {
        canonicalEntities = {};
        for (const key of Object.keys(snapshot.entities).sort()) {
            canonicalEntities[key] = snapshot.entities[key];
        }
    }
    return JSON.stringify({
        intent: snapshot.intent ?? null,
        confidence: snapshot.confidence ?? null,
        entities: canonicalEntities,
    });
}

interface MinimalEventEmitter {
    on?: ((event: string, handler: (...args: unknown[]) => void) => unknown) | undefined;
    off?: ((event: string, handler: (...args: unknown[]) => void) => unknown) | undefined;
    removeListener?: ((event: string, handler: (...args: unknown[]) => void) => unknown) | undefined;
}

function removeEmitterListener(
    emitter: MinimalEventEmitter,
    event: string,
    handler: (...args: unknown[]) => void,
): void {
    if (typeof emitter.off === "function") {
        emitter.off(event, handler);
    } else if (typeof emitter.removeListener === "function") {
        emitter.removeListener(event, handler);
    }
}

function delay(ms: number): Promise<void> {
    if (ms <= 0) return Promise.resolve();
    return new Promise((resolve) => {
        setTimeout(resolve, ms);
    });
}

export function createTurnNluCaptureSession(
    page: Page,
    options: {
        sources: readonly NluCaptureSourceConfig[];
        allowedOrigins: ReadonlySet<string>;
        sensitiveValues?: readonly string[] | undefined;
    },
): TurnNluCaptureSession {
    const approvedSources = options.sources.filter((source) => {
        if (source.type === "http_json" || source.type === "websocket") {
            return source.origin !== undefined && isOriginAllowed(source.origin, options.allowedOrigins);
        }
        if (source.origin !== undefined) {
            return isOriginAllowed(source.origin, options.allowedOrigins);
        }
        return options.allowedOrigins.size > 0;
    });

    if (approvedSources.length === 0) {
        return {
            beginTurn(): void {},
            async finishTurn(): Promise<PlatformNluSnapshot | null> {
                return null;
            },
            dispose(): void {},
            getActiveListenerCount(): number {
                return 0;
            },
        };
    }

    const httpSources = approvedSources.filter((s) => s.type === "http_json");
    const wsSources = approvedSources.filter((s) => s.type === "websocket");
    const domSources = approvedSources.filter((s) => s.type === "dom");

    const pageListeners: TrackedListener[] = [];
    const wsListeners = new Map<WebSocket, TrackedListener[]>();
    const pendingReads = new Set<Promise<void>>();

    let disposed = false;
    let activeTurn: { turnNumber: number; input: string } | null = null;
    let expectedConversationId: string | undefined;
    let turnCandidates: CapturedCandidate[] = [];
    let turnErrors: CaptureErrorEntry[] = [];
    let candidateWaiters: Array<() => void> = [];

    const notifyCandidateArrived = (): void => {
        if (candidateWaiters.length === 0) return;
        const waiters = candidateWaiters;
        candidateWaiters = [];
        for (const wake of waiters) {
            wake();
        }
    };

    const recordCandidate = (candidate: CapturedCandidate): void => {
        turnCandidates.push(candidate);
        notifyCandidateArrived();
    };

    const recordError = (sourceId: string, reason: string): void => {
        turnErrors.push({ sourceId, reason });
    };

    const evaluatePayload = (
        payload: unknown,
        source: NluCaptureSourceConfig,
        turn: { turnNumber: number; input: string },
    ): void => {
        const result = extractSnapshotFromPayload(payload, source, {
            turnNumber: turn.turnNumber,
            input: turn.input,
            expectedConversationId,
            sensitiveValues: options.sensitiveValues,
        });
        if (result.matched) {
            recordCandidate({
                sourceId: source.id,
                snapshot: result.snapshot,
                ...(result.conversationId !== undefined ? { conversationId: result.conversationId } : {}),
            });
        } else if (result.reason.startsWith("Malformed payload")) {
            recordError(source.id, result.reason);
        }
    };

    const pageEmitter = page as unknown as MinimalEventEmitter;

    if (httpSources.length > 0 && typeof pageEmitter.on === "function") {
        const onResponse = (rawResponse: unknown): void => {
            if (disposed || activeTurn === null) return;
            const turn = activeTurn;
            const response = rawResponse as Response;

            let parsedUrl: URL;
            try {
                parsedUrl = new URL(response.url());
            } catch {
                return;
            }
            const responseOrigin = `${parsedUrl.protocol}//${parsedUrl.host}`;
            const matchingSources = httpSources.filter((source) => {
                if (source.origin !== responseOrigin) return false;
                const prefix = source.urlPathPrefix ?? "/";
                return parsedUrl.pathname.startsWith(prefix);
            });
            if (matchingSources.length === 0) return;

            // Read ONLY response headers (never request headers, cookies, or authorization).
            const responseHeaders = typeof response.headers === "function" ? response.headers() : {};
            const contentType = responseHeaders["content-type"] ?? responseHeaders["Content-Type"];
            if (typeof contentType === "string" && contentType.trim().length > 0 && !contentType.toLowerCase().includes("json")) {
                return;
            }

            const contentLengthHeader = responseHeaders["content-length"] ?? responseHeaders["Content-Length"];
            const declaredLength =
                typeof contentLengthHeader === "string" && contentLengthHeader.trim().length > 0
                    ? Number(contentLengthHeader)
                    : Number.NaN;

            const eligibleSources: NluCaptureSourceConfig[] = [];
            for (const source of matchingSources) {
                const maxBytes = source.maxPayloadBytes ?? DEFAULT_NLU_MAX_PAYLOAD_BYTES;
                if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
                    recordError(
                        source.id,
                        `NLU metadata payload exceeded maxPayloadBytes (${maxBytes} bytes).`,
                    );
                } else {
                    eligibleSources.push(source);
                }
            }
            if (eligibleSources.length === 0) return;

            const readPromise = (async (): Promise<void> => {
                let bodyBuffer: Buffer;
                try {
                    bodyBuffer = await response.body();
                } catch {
                    return;
                }
                if (disposed || activeTurn !== turn) return;

                for (const source of eligibleSources) {
                    const maxBytes = source.maxPayloadBytes ?? DEFAULT_NLU_MAX_PAYLOAD_BYTES;
                    if (bodyBuffer.byteLength > maxBytes) {
                        recordError(
                            source.id,
                            `NLU metadata payload exceeded maxPayloadBytes (${maxBytes} bytes).`,
                        );
                        continue;
                    }
                    let parsedPayload: unknown;
                    try {
                        parsedPayload = JSON.parse(bodyBuffer.toString("utf8"));
                    } catch {
                        recordError(source.id, "Malformed JSON payload in NLU metadata response.");
                        continue;
                    }
                    evaluatePayload(parsedPayload, source, turn);
                }
            })();

            pendingReads.add(readPromise);
            void readPromise.finally(() => {
                pendingReads.delete(readPromise);
            });
        };

        pageEmitter.on("response", onResponse);
        pageListeners.push({ event: "response", handler: onResponse });
    }

    const detachWebSocket = (ws: WebSocket): void => {
        const tracked = wsListeners.get(ws);
        if (!tracked) return;
        const wsEmitter = ws as unknown as MinimalEventEmitter;
        for (const item of tracked) {
            removeEmitterListener(wsEmitter, item.event, item.handler);
        }
        wsListeners.delete(ws);
    };

    if (wsSources.length > 0 && typeof pageEmitter.on === "function") {
        const onWebSocket = (rawWs: unknown): void => {
            if (disposed) return;
            const ws = rawWs as WebSocket;

            let parsedUrl: URL;
            try {
                parsedUrl = new URL(ws.url());
            } catch {
                return;
            }
            const wsOrigin = `${parsedUrl.protocol}//${parsedUrl.host}`;
            const matchingSources = wsSources.filter((source) => {
                if (source.origin !== wsOrigin) return false;
                const prefix = source.urlPathPrefix ?? "/";
                return parsedUrl.pathname.startsWith(prefix);
            });
            if (matchingSources.length === 0) return;

            const wsEmitter = ws as unknown as {
                on?: (event: string, handler: (...args: unknown[]) => void) => unknown;
            };
            if (typeof wsEmitter.on !== "function") return;

            const onFrameReceived = (rawFrame: unknown): void => {
                if (disposed || activeTurn === null) return;
                const turn = activeTurn;
                const frame = rawFrame as { payload?: string | Buffer };
                const payload = frame?.payload;
                if (typeof payload !== "string" && !Buffer.isBuffer(payload)) return;

                const byteLength =
                    typeof payload === "string" ? Buffer.byteLength(payload, "utf8") : payload.byteLength;

                for (const source of matchingSources) {
                    const maxBytes = source.maxPayloadBytes ?? DEFAULT_NLU_MAX_PAYLOAD_BYTES;
                    if (byteLength > maxBytes) {
                        recordError(
                            source.id,
                            `NLU metadata payload exceeded maxPayloadBytes (${maxBytes} bytes).`,
                        );
                        continue;
                    }
                    let parsedPayload: unknown;
                    try {
                        const text = typeof payload === "string" ? payload : payload.toString("utf8");
                        parsedPayload = JSON.parse(text);
                    } catch {
                        recordError(source.id, "Malformed JSON payload in NLU WebSocket frame.");
                        continue;
                    }
                    evaluatePayload(parsedPayload, source, turn);
                }
            };

            const onClose = (): void => {
                detachWebSocket(ws);
            };

            const tracked: TrackedListener[] = [];
            wsEmitter.on("framereceived", onFrameReceived);
            tracked.push({ event: "framereceived", handler: onFrameReceived });
            wsEmitter.on("close", onClose);
            tracked.push({ event: "close", handler: onClose });
            wsListeners.set(ws, tracked);
        };

        pageEmitter.on("websocket", onWebSocket);
        pageListeners.push({ event: "websocket", handler: onWebSocket });
    }

    const captureDomSources = async (
        turn: { turnNumber: number; input: string },
        waitMs: number,
    ): Promise<void> => {
        if (domSources.length === 0 || disposed) return;

        let parsedPageUrl: URL;
        try {
            parsedPageUrl = new URL(page.url());
        } catch {
            return;
        }
        const pageOrigin = `${parsedPageUrl.protocol}//${parsedPageUrl.host}`;
        if (!isOriginAllowed(pageOrigin, options.allowedOrigins)) {
            return;
        }

        const timeout = Math.max(MIN_NLU_CAPTURE_WINDOW_MS, Math.min(waitMs, 500));
        for (const source of domSources) {
            if (disposed || activeTurn !== turn) return;
            if (source.origin !== undefined && source.origin !== pageOrigin) {
                continue;
            }
            if (!source.domSelector) continue;

            let rawText: string | null = null;
            try {
                const locator = page.locator(source.domSelector).first();
                rawText = source.domAttribute
                    ? await locator.getAttribute(source.domAttribute, { timeout })
                    : await locator.textContent({ timeout });
            } catch {
                continue;
            }
            if (disposed || activeTurn !== turn) return;
            if (rawText === null || rawText.trim().length === 0) continue;

            const maxBytes = source.maxPayloadBytes ?? DEFAULT_NLU_MAX_PAYLOAD_BYTES;
            if (Buffer.byteLength(rawText, "utf8") > maxBytes) {
                recordError(
                    source.id,
                    `NLU metadata payload exceeded maxPayloadBytes (${maxBytes} bytes).`,
                );
                continue;
            }

            let parsedPayload: unknown;
            try {
                parsedPayload = JSON.parse(rawText);
            } catch {
                recordError(source.id, "Malformed JSON payload in NLU DOM element.");
                continue;
            }
            evaluatePayload(parsedPayload, source, turn);
        }
    };

    const waitForAsyncCandidates = async (waitMs: number): Promise<void> => {
        const hasAsyncSources = httpSources.length > 0 || wsSources.length > 0;
        if (!hasAsyncSources) return;

        const deadline = Date.now() + waitMs;

        if (turnCandidates.length === 0 && waitMs > 0) {
            await new Promise<void>((resolve) => {
                let settled = false;
                const finish = (): void => {
                    if (settled) return;
                    settled = true;
                    clearTimeout(timer);
                    resolve();
                };
                const timer = setTimeout(finish, waitMs);
                candidateWaiters.push(finish);
            });
        }

        if (turnCandidates.length > 0) {
            const remaining = Math.max(0, deadline - Date.now());
            const settleMs = Math.min(CANDIDATE_SETTLE_MS, remaining);
            if (settleMs > 0) {
                await delay(settleMs);
            }
        }

        if (pendingReads.size > 0) {
            const remaining = Math.max(0, deadline - Date.now());
            await Promise.race([
                Promise.allSettled([...pendingReads]),
                delay(remaining),
            ]);
        }
    };

    const dispose = (): void => {
        if (disposed) return;
        disposed = true;

        for (const item of pageListeners) {
            removeEmitterListener(pageEmitter, item.event, item.handler);
        }
        pageListeners.length = 0;

        for (const ws of [...wsListeners.keys()]) {
            detachWebSocket(ws);
        }
        wsListeners.clear();

        activeTurn = null;
        expectedConversationId = undefined;
        turnCandidates = [];
        turnErrors = [];
        notifyCandidateArrived();
    };

    return {
        beginTurn(ctx: { turnNumber: number; input: string }): void {
            if (disposed) return;
            turnCandidates = [];
            turnErrors = [];
            candidateWaiters = [];
            activeTurn = { turnNumber: ctx.turnNumber, input: ctx.input };
        },

        async finishTurn(finishOptions?: { waitMs?: number | undefined }): Promise<PlatformNluSnapshot | null> {
            if (disposed || activeTurn === null) {
                return null;
            }
            const turn = activeTurn;
            const maxSourceWindow = Math.max(
                ...approvedSources.map((s) => s.captureWindowMs ?? DEFAULT_NLU_CAPTURE_WINDOW_MS),
            );
            const effectiveWaitMs = Math.max(
                0,
                Math.min(finishOptions?.waitMs ?? maxSourceWindow, MAX_NLU_CAPTURE_WINDOW_MS),
            );

            try {
                await waitForAsyncCandidates(effectiveWaitMs);
                await captureDomSources(turn, effectiveWaitMs);

                if (turnCandidates.length > 0) {
                    const fingerprints = new Set(
                        turnCandidates.map((c) => canonicalSnapshotFingerprint(c.snapshot)),
                    );
                    if (fingerprints.size > 1) {
                        return {
                            source: turnCandidates[0]!.sourceId,
                            unavailableReason:
                                "Ambiguous NLU metadata: multiple conflicting snapshots captured for this turn.",
                        };
                    }
                    const chosen = turnCandidates[0]!;
                    if (expectedConversationId === undefined && chosen.conversationId !== undefined) {
                        expectedConversationId = chosen.conversationId;
                    }
                    return chosen.snapshot;
                }

                if (turnErrors.length > 0) {
                    return {
                        source: turnErrors[0]!.sourceId,
                        unavailableReason: turnErrors[0]!.reason,
                    };
                }

                return {
                    source: approvedSources[0]!.id,
                    unavailableReason: "No correlated NLU metadata was captured within the configured window.",
                };
            } finally {
                if (activeTurn === turn) {
                    activeTurn = null;
                }
                turnCandidates = [];
                turnErrors = [];
                candidateWaiters = [];
            }
        },

        dispose,

        getActiveListenerCount(): number {
            let count = pageListeners.length;
            for (const listeners of wsListeners.values()) {
                count += listeners.length;
            }
            return count;
        },
    };
}
