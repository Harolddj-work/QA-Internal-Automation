import { readFile } from "node:fs/promises";
import type { AsyncApprovedField, AsyncVerificationSource } from "../qa/async-verification.ts";
import type {
  AsyncProbeContext,
  AsyncProbeResponse,
  AsyncVerificationAdapter,
} from "./async-verification-runner.ts";

export interface ZendeskAsyncAdapterConfig {
  subdomain: string;
  projectId: string;
  environmentId: string | null;
  oauthToken?: string | null;
  storageStatePath?: string | null;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

interface StorageStateCookie {
  name: string;
  value: string;
  domain: string;
  path?: string;
  expires?: number;
}

interface ZendeskTicketRecord {
  id: number;
  subject?: string | null;
  status?: string | null;
  priority?: string | null;
  group_id?: number | null;
  brand_id?: number | null;
  tags?: string[];
  custom_fields?: Array<{ id: number; value: unknown }>;
}

interface TicketFieldMetadata {
  topicFieldId: number | null;
  topicOptions: Map<string, string>;
}

const VALID_SUBDOMAIN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;

function normalizeSubdomain(raw: string): string {
  const cleaned = raw.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\.zendesk\.com.*$/, "");
  if (!VALID_SUBDOMAIN.test(cleaned)) {
    throw new Error("Invalid Zendesk subdomain for async verification adapter.");
  }
  return cleaned;
}

function cookieMatchesHost(cookieDomain: string, host: string): boolean {
  const normalizedDomain = cookieDomain.trim().toLowerCase().replace(/^\./, "");
  const normalizedHost = host.trim().toLowerCase();
  if (!normalizedDomain || !normalizedHost) return false;
  return normalizedHost === normalizedDomain || normalizedHost.endsWith(`.${normalizedDomain}`);
}

async function buildCookieHeaderForHost(storageStatePath: string, host: string): Promise<string | null> {
  try {
    const raw = JSON.parse(await readFile(storageStatePath, "utf8")) as {
      cookies?: StorageStateCookie[];
    };
    const nowSec = Date.now() / 1000;
    const pairs = (raw.cookies ?? [])
      .filter((c) => c.name && typeof c.value === "string")
      .filter((c) => cookieMatchesHost(c.domain, host))
      .filter((c) => !c.expires || c.expires < 0 || c.expires > nowSec)
      .map((c) => `${c.name}=${c.value}`);
    return pairs.length > 0 ? pairs.join("; ") : null;
  } catch {
    return null;
  }
}

function parseRetryAfterMs(headerValue: string | null): number | undefined {
  if (!headerValue) return undefined;
  const trimmed = headerValue.trim();
  if (/^\d+$/.test(trimmed)) {
    return Math.min(30_000, Math.max(250, Number(trimmed) * 1000));
  }
  const dateMs = Date.parse(trimmed);
  if (Number.isFinite(dateMs)) {
    return Math.min(30_000, Math.max(250, dateMs - Date.now()));
  }
  return undefined;
}

function extractTicketField(
  ticket: ZendeskTicketRecord,
  expectedField: AsyncApprovedField,
  meta: TicketFieldMetadata,
): { value: string | null; state: string | null } {
  switch (expectedField) {
    case "record_exists":
      return { value: "exists", state: "exists" };
    case "status":
    case "workflow_state": {
      const val = typeof ticket.status === "string" && ticket.status.trim() ? ticket.status.trim() : null;
      return { value: val, state: val };
    }
    case "priority": {
      const val = typeof ticket.priority === "string" && ticket.priority.trim() ? ticket.priority.trim() : null;
      return { value: val, state: val };
    }
    case "group_id": {
      const val = ticket.group_id != null ? String(ticket.group_id) : null;
      return { value: val, state: val };
    }
    case "brand_id": {
      const val = ticket.brand_id != null ? String(ticket.brand_id) : null;
      return { value: val, state: val };
    }
    case "tags": {
      const tags = Array.isArray(ticket.tags) ? ticket.tags.filter((t) => typeof t === "string" && t.trim()) : [];
      const val = tags.length > 0 ? tags.join(", ") : null;
      return { value: val, state: val };
    }
    case "topic":
    case "intent":
    case "assigned_topic": {
      if (meta.topicFieldId != null && Array.isArray(ticket.custom_fields)) {
        const match = ticket.custom_fields.find((f) => f.id === meta.topicFieldId);
        if (typeof match?.value === "string" && match.value.trim()) {
          const rawVal = match.value.trim();
          const label = meta.topicOptions.get(rawVal);
          const combined = label && label !== rawVal ? `${label} (${rawVal})` : rawVal;
          return { value: combined, state: label ?? rawVal };
        }
      }
      const topicTag = (ticket.tags ?? []).find((t) => /^topic__|^intent__/i.test(t));
      if (topicTag) {
        const label = meta.topicOptions.get(topicTag);
        const combined = label && label !== topicTag ? `${label} (${topicTag})` : topicTag;
        return { value: combined, state: label ?? topicTag };
      }
      return { value: null, state: "pending" };
    }
    case "custom_field": {
      const nonEmpty = (ticket.custom_fields ?? []).find(
        (f) => typeof f.value === "string" && f.value.trim().length > 0,
      );
      const val = typeof nonEmpty?.value === "string" ? nonEmpty.value.trim() : null;
      return { value: val, state: val };
    }
    default:
      return { value: null, state: null };
  }
}

/**
 * Creates generic, read-only Zendesk REST API v2 async verification adapters
 * (`zendesk_ticket` and `zendesk_classification`).
 *
 * Security invariants:
 * - Strictly read-only (GET only) against allowlisted `/api/v2/*` paths on the
 *   configured `<subdomain>.zendesk.com` origin.
 * - `redirect: "manual"` prevents automatic forwarding of auth headers/cookies
 *   across origins.
 * - Project and environment scope are attached to every observed response so
 *   `runAsyncVerification()` enforces isolation.
 * - Dynamically discovers the account's Intelligent Triage `Topic` tagger field
 *   from `/api/v2/ticket_fields.json` without hardcoding tenant-specific IDs.
 */
export function createZendeskAsyncAdapters(
  config: ZendeskAsyncAdapterConfig,
): AsyncVerificationAdapter[] {
  const subdomain = normalizeSubdomain(config.subdomain);
  const host = `${subdomain}.zendesk.com`;
  const origin = `https://${host}`;
  const fetchFn = config.fetchImpl ?? globalThis.fetch;
  const timeoutMs = Math.min(20_000, Math.max(1_000, config.timeoutMs ?? 10_000));

  let cachedFieldMeta: TicketFieldMetadata | null = null;

  async function buildAuthHeaders(): Promise<Record<string, string> | null> {
    if (config.oauthToken && config.oauthToken.trim()) {
      return {
        Accept: "application/json",
        Authorization: `Bearer ${config.oauthToken.trim()}`,
      };
    }
    if (config.storageStatePath) {
      const cookie = await buildCookieHeaderForHost(config.storageStatePath, host);
      if (cookie) {
        return {
          Accept: "application/json",
          Cookie: cookie,
        };
      }
    }
    return null;
  }

  async function zendeskGet(
    apiPath: string,
    signal?: AbortSignal,
  ): Promise<
    | { ok: true; data: unknown }
    | { ok: false; response: AsyncProbeResponse }
  > {
    const headers = await buildAuthHeaders();
    if (!headers) {
      return {
        ok: false,
        response: {
          kind: "auth_failed",
          detail: "No authorized Zendesk session or OAuth credential is available for async verification.",
        },
      };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const onParentAbort = () => controller.abort();
    signal?.addEventListener("abort", onParentAbort, { once: true });

    try {
      const res = await fetchFn(`${origin}${apiPath}`, {
        method: "GET",
        headers,
        redirect: "manual",
        signal: controller.signal,
      });

      if (res.status >= 300 && res.status < 400) {
        return {
          ok: false,
          response: {
            kind: "auth_failed",
            httpStatus: res.status,
            detail: "Zendesk API redirected (authentication required or cross-origin redirect blocked).",
          },
        };
      }
      if (res.status === 401 || res.status === 403) {
        return {
          ok: false,
          response: {
            kind: "auth_failed",
            httpStatus: res.status,
            detail: `Zendesk API rejected credentials with HTTP ${res.status}.`,
          },
        };
      }
      if (res.status === 429) {
        const retryAfterMs = parseRetryAfterMs(res.headers.get("retry-after"));
        return {
          ok: false,
          response: {
            kind: "rate_limited",
            ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
            detail: "Zendesk API rate limit reached (HTTP 429).",
          },
        };
      }
      if (res.status >= 500) {
        return {
          ok: false,
          response: {
            kind: "transient_error",
            detail: `Zendesk API temporary server error (HTTP ${res.status}).`,
          },
        };
      }
      if (!res.ok) {
        return {
          ok: false,
          response: {
            kind: "unavailable",
            detail: `Zendesk API returned HTTP ${res.status}.`,
          },
        };
      }

      const data = await res.json().catch(() => null);
      if (!data || typeof data !== "object") {
        return {
          ok: false,
          response: { kind: "malformed", detail: "Zendesk API returned a non-JSON response." },
        };
      }
      return { ok: true, data };
    } catch {
      return {
        ok: false,
        response: {
          kind: "transient_error",
          detail: "Zendesk API request failed due to network error or timeout.",
        },
      };
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onParentAbort);
    }
  }

  async function ensureTicketFieldMeta(signal?: AbortSignal): Promise<TicketFieldMetadata | AsyncProbeResponse> {
    if (cachedFieldMeta) return cachedFieldMeta;
    const res = await zendeskGet("/api/v2/ticket_fields.json", signal);
    if (!res.ok) return res.response;
    const payload = res.data as {
      ticket_fields?: Array<{
        id?: number;
        type?: string;
        title?: string;
        active?: boolean;
        custom_field_options?: Array<{ name?: string; value?: string }>;
      }>;
    };
    const fields = Array.isArray(payload.ticket_fields) ? payload.ticket_fields : [];
    const topicField = fields.find(
      (f) => f.active !== false && f.type === "tagger" && /^(?:topic|intent)$/i.test((f.title ?? "").trim()),
    );
    const topicOptions = new Map<string, string>();
    for (const opt of topicField?.custom_field_options ?? []) {
      if (typeof opt.value === "string" && typeof opt.name === "string") {
        topicOptions.set(opt.value, opt.name);
      }
    }
    cachedFieldMeta = {
      topicFieldId: typeof topicField?.id === "number" ? topicField.id : null,
      topicOptions,
    };
    return cachedFieldMeta;
  }

  async function probe(ctx: AsyncProbeContext): Promise<AsyncProbeResponse> {
    const needsTopicMeta =
      ctx.expectedField === "topic" ||
      ctx.expectedField === "intent" ||
      ctx.expectedField === "assigned_topic";

    let meta: TicketFieldMetadata = cachedFieldMeta ?? { topicFieldId: null, topicOptions: new Map() };
    if (needsTopicMeta) {
      const resolvedMeta = await ensureTicketFieldMeta(ctx.signal);
      if ("kind" in resolvedMeta) return resolvedMeta;
      meta = resolvedMeta;
    }

    const correlationRef = (ctx.correlationId ?? "").trim();
    const parseNumericTicketId = (raw: string): string | null => {
      const m = /^(?:ticket[:#-])?(\d+)$/i.exec(raw.trim());
      return m?.[1] ?? null;
    };
    const numericId = parseNumericTicketId(correlationRef) ?? parseNumericTicketId(ctx.target);

    let ticket: ZendeskTicketRecord | null = null;
    let correlatedRecordId: string | null = null;
    if (numericId) {
      const res = await zendeskGet(`/api/v2/tickets/${numericId}.json`, ctx.signal);
      if (!res.ok) return res.response;
      const body = res.data as { ticket?: ZendeskTicketRecord };
      if (!body.ticket || typeof body.ticket.id !== "number") {
        return { kind: "malformed", detail: "Zendesk ticket response missing ticket record." };
      }
      ticket = body.ticket;
      correlatedRecordId = String(ticket.id);
    } else if (correlationRef) {
      const sanitizedTerm = correlationRef.replace(/["\\]/g, " ").trim();
      const query = encodeURIComponent(`type:ticket subject:"${sanitizedTerm}"`);
      const res = await zendeskGet(
        `/api/v2/search.json?query=${query}&sort_by=created_at&sort_order=desc&per_page=5`,
        ctx.signal,
      );
      if (!res.ok) return res.response;
      const body = res.data as { results?: ZendeskTicketRecord[] };
      const results = Array.isArray(body.results) ? body.results : [];
      const needle = sanitizedTerm.toLowerCase();
      const matchedTickets = results.filter(
        (r) =>
          typeof r?.id === "number" &&
          (typeof r.subject !== "string" || r.subject.toLowerCase().includes(needle)),
      );
      if (matchedTickets.length > 1) {
        return {
          kind: "malformed",
          detail: `Multiple Zendesk tickets (${matchedTickets.length}) matched correlation identifier; refusing ambiguous match.`,
        };
      }
      ticket = matchedTickets[0] ?? null;
      if (!ticket) {
        return {
          kind: "observed",
          recordId: null,
          value: null,
          state: "pending",
          missing: true,
          projectId: config.projectId,
          environmentId: config.environmentId,
        };
      }
      correlatedRecordId = correlationRef;
    } else {
      return {
        kind: "unavailable",
        detail: "Zendesk async verification requires a numeric ticket ID or correlation identifier.",
      };
    }

    const extracted = extractTicketField(ticket, ctx.expectedField, meta);
    return {
      kind: "observed",
      recordId: correlatedRecordId,
      value: extracted.value,
      state: extracted.state,
      missing: extracted.value === null && ctx.expectedField !== "record_exists",
      projectId: config.projectId,
      environmentId: config.environmentId,
    };
  }

  const sources: AsyncVerificationSource[] = ["zendesk_ticket", "zendesk_classification"];
  return sources.map((source) => ({
    source,
    readOnly: true as const,
    probe,
  }));
}
