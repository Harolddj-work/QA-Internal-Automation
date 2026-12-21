import fs from "node:fs/promises";
import type { Page, Response as PWResponse } from "playwright";
import {
  apiValidationFieldLabels,
  type ApiValidationCheckOutcome,
  type ApiValidationFieldRule,
  type ApiValidationResult,
  type QaCaseApiValidationConfig,
  type QaCaseContent,
} from "../qa/contracts.ts";
import { safeObservation } from "../qa/matching.js";
import type { CaseResult } from "./results.js";
import { isZendeskHost } from "./oauth.js";
import { extractZendeskFieldValues } from "./zendesk-api.js";

export type TicketCaptureSource =
  | "network_response"
  | "page_url"
  | "page_dom"
  | "api_correlation"
  | "test_data";

export interface CapturedTicketContext {
  ticketId: string | null;
  ticketSource: TicketCaptureSource | null;
  submittedSubject: string | null;
  submittedEmail: string | null;
  sawSubmitAction: boolean;
  attemptStartedAtMs: number;
}

interface StorageStateCookie {
  name?: string;
  value?: string;
  domain?: string;
  path?: string;
  expires?: number;
}

const ZENDESK_SUBDOMAIN_REGEX = /https?:\/\/([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)\.zendesk\.com\b/gi;
const PLACEHOLDER_VALUE_REGEX = /^(?:<[^<>]+>|\{\{[^}]+\}\}|tbd|n\/a)$/i;

export function extractTicketIdFromUrl(rawUrl: string): string | null {
  if (!rawUrl) return null;
  const patterns = [
    /\/hc\/[^/?#]+\/requests\/(\d{2,})\b/i,
    /\/agent\/tickets\/(\d{2,})\b/i,
    /\/api\/v2\/(?:tickets|requests)\/(\d{2,})(?:\.json|\b|\/)/i,
    /[?&](?:ticket_id|request_id)=(\d{2,})\b/i,
  ];
  for (const pattern of patterns) {
    const match = rawUrl.match(pattern);
    if (match?.[1]) return match[1];
  }
  return null;
}

export function extractStaticContextFromCase(caseContent?: QaCaseContent): {
  staticTicketId: string | null;
  staticSubject: string | null;
  staticEmail: string | null;
  candidateSubdomains: string[];
  hcSubdomains: string[];
} {
  if (!caseContent) {
    return {
      staticTicketId: null,
      staticSubject: null,
      staticEmail: null,
      candidateSubdomains: [],
      hcSubdomains: [],
    };
  }

  const testData = caseContent.testData ?? "";
  const steps = caseContent.steps ?? "";
  const combined = [
    caseContent.title,
    caseContent.precondition,
    testData,
    steps,
    caseContent.expected,
  ].join("\n");

  let staticTicketId: string | null = null;
  const ticketDataMatch = testData.match(/^\s*TICKET_ID\s*[:=]\s*([^\r\n]+)$/im);
  if (ticketDataMatch?.[1]) {
    const cleaned = ticketDataMatch[1].trim().replace(/^["']|["']$/g, "");
    if (/^\d{2,}$/.test(cleaned) && !PLACEHOLDER_VALUE_REGEX.test(cleaned)) {
      staticTicketId = cleaned;
    }
  }
  if (!staticTicketId) {
    staticTicketId = extractTicketIdFromUrl(steps) ?? extractTicketIdFromUrl(testData);
  }

  let staticSubject: string | null = null;
  const subjectMatch = testData.match(/^\s*SUBJECT\s*[:=]\s*([^\r\n]+)$/im);
  if (subjectMatch?.[1]) {
    const cleaned = subjectMatch[1].trim().replace(/^["']|["']$/g, "");
    if (cleaned && !PLACEHOLDER_VALUE_REGEX.test(cleaned)) {
      staticSubject = cleaned;
    }
  }

  let staticEmail: string | null = null;
  const emailMatch = testData.match(/^\s*(?:EMAIL|REQUESTER_EMAIL)\s*[:=]\s*([^\r\n\s]+)$/im);
  if (emailMatch?.[1]) {
    const cleaned = emailMatch[1].trim().replace(/^["']|["']$/g, "");
    if (cleaned.includes("@") && !PLACEHOLDER_VALUE_REGEX.test(cleaned)) {
      staticEmail = cleaned;
    }
  }

  const nonHcSubdomains = new Set<string>();
  const hcSubdomains = new Set<string>();
  const urlMatches = combined.match(/https?:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.zendesk\.com[^\s"'<>`)\]},;]*/gi) ?? [];
  for (const rawUrl of urlMatches) {
    ZENDESK_SUBDOMAIN_REGEX.lastIndex = 0;
    const m = ZENDESK_SUBDOMAIN_REGEX.exec(rawUrl);
    const sub = m?.[1]?.toLowerCase();
    if (!sub) continue;
    if (/\.zendesk\.com\/hc\//i.test(rawUrl)) {
      hcSubdomains.add(sub);
    } else {
      nonHcSubdomains.add(sub);
    }
  }

  return {
    staticTicketId,
    staticSubject,
    staticEmail,
    candidateSubdomains: Array.from(nonHcSubdomains),
    hcSubdomains: Array.from(hcSubdomains),
  };
}

/**
 * Passively tracks ticket submission metadata and captures created Zendesk
 * Ticket IDs from network responses, redirect URLs, and confirmation DOM elements.
 */
export class TicketCaptureTracker {
  private ticketId: string | null = null;
  private ticketSource: TicketCaptureSource | null = null;
  private submittedSubject: string | null = null;
  private submittedEmail: string | null = null;
  private sawSubmitAction = false;
  private readonly startedAtMs = Date.now();
  private readonly pendingReads: Promise<void>[] = [];

  constructor(caseContent?: QaCaseContent) {
    const staticCtx = extractStaticContextFromCase(caseContent);
    if (staticCtx.staticTicketId) {
      this.ticketId = staticCtx.staticTicketId;
      this.ticketSource = "test_data";
    }
    this.submittedSubject = staticCtx.staticSubject;
    this.submittedEmail = staticCtx.staticEmail;
  }

  recordAction(action: {
    type: string;
    url?: string | undefined;
    value?: string | undefined;
    description?: string | undefined;
    sourceStep?: string | undefined;
    locator?: { value?: string | undefined; name?: string | undefined } | undefined;
  }): void {
    const hint = `${action.description ?? ""} ${action.sourceStep ?? ""} ${action.locator?.value ?? ""} ${action.locator?.name ?? ""}`;
    if (action.type === "navigate" && typeof action.url === "string") {
      const fromNav = extractTicketIdFromUrl(action.url);
      if (fromNav && (!this.ticketId || this.ticketSource === "test_data")) {
        this.ticketId = fromNav;
        this.ticketSource = "page_url";
      }
    }
    if (action.type === "fill" && typeof action.value === "string" && action.value.trim()) {
      const val = action.value.trim();
      if (/\bsubject\b/i.test(hint)) {
        this.submittedSubject = val;
      } else if (/\be[- ]?mail\b/i.test(hint) && val.includes("@")) {
        this.submittedEmail = val;
      }
    }
    if (
      (action.type === "click" || action.type === "press")
      && /\b(?:submit|send|create|save)\b/i.test(hint)
    ) {
      this.sawSubmitAction = true;
    }
  }

  attachToPage(page: Page): void {  
    page.on("response", (response: PWResponse) => {
      const url = response.url();
      if (!isZendeskHost(url)) return;

      const fromUrl = extractTicketIdFromUrl(url);
      if (fromUrl && !this.ticketId) {
        this.ticketId = fromUrl;
        this.ticketSource = "network_response";
      }

      const location = response.headers()["location"];
      if (location) {
        const resolvedLoc = (() => {
          try {
            return new URL(location, url).href;
          } catch {
            return location;
          }
        })();
        const fromLocation = extractTicketIdFromUrl(resolvedLoc);
        if (fromLocation) {
          this.ticketId = fromLocation;
          this.ticketSource = "network_response";
        }
      }

      const method = response.request().method().toUpperCase();
      const status = response.status();
      if (
        (method === "POST" || method === "PUT")
        && status >= 200
        && status < 300
        && /\/(?:api\/v2\/(?:requests|tickets)|hc\/[^/?#]+\/requests)\b/i.test(url)
      ) {
        const p = response
          .json()
          .then((body: unknown) => {
            if (!body || typeof body !== "object") return;
            const rec = body as Record<string, unknown>;
            const entity = (rec.ticket ?? rec.request) as Record<string, unknown> | undefined;
            const rawId = entity?.id;
            if ((typeof rawId === "number" || typeof rawId === "string") && /^\d{2,}$/.test(String(rawId))) {
              this.ticketId = String(rawId);
              this.ticketSource = "network_response";
            }
          })
          .catch(() => undefined);
        this.pendingReads.push(p);
      }
    });
  }

  async finalizeFromPage(page: Page | undefined): Promise<CapturedTicketContext> {
    if (this.pendingReads.length > 0) {
      await Promise.allSettled(this.pendingReads);
    }

    if (page && !page.isClosed()) {
      const currentUrl = page.url();
      const fromPageUrl = extractTicketIdFromUrl(currentUrl);
      if (fromPageUrl && (!this.ticketId || this.ticketSource === "test_data")) {
        this.ticketId = fromPageUrl;
        this.ticketSource = "page_url";
      }

      if (!this.ticketId) {
        try {
          const domTicketId = await page.evaluate(() => {
            const anchors = Array.from(
              document.querySelectorAll<HTMLAnchorElement>(
                'a[href*="/requests/"], a[href*="/agent/tickets/"]',
              ),
            );
            for (const a of anchors) {
              const m = a.href.match(/\/(?:requests|agent\/tickets)\/(\d{2,})\b/i);
              if (m?.[1]) return m[1];
            }
            const alertNodes = Array.from(
              document.querySelectorAll<HTMLElement>(
                '[role="alert"], [role="status"], .notification, .flash, main, body',
              ),
            );
            for (const el of alertNodes) {
              const text = (el.innerText ?? "").slice(0, 2000);
              const m = text.match(/\b(?:ticket|request)\s*(?:id|number|no\.?|#)\s*[:#]?\s*(\d{4,})\b/i);
              if (m?.[1]) return m[1];
            }
            return null;
          });
          if (domTicketId && /^\d{2,}$/.test(domTicketId)) {
            this.ticketId = domTicketId;
            this.ticketSource = "page_dom";
          }
        } catch {
          // Ignore DOM evaluation errors on closed/navigating page
        }
      }
    }

    return {
      ticketId: this.ticketId,
      ticketSource: this.ticketSource,
      submittedSubject: this.submittedSubject,
      submittedEmail: this.submittedEmail,
      sawSubmitAction: this.sawSubmitAction,
      attemptStartedAtMs: this.startedAtMs,
    };
  }
}

export async function readZendeskCookiesFromStorageState(
  storageStatePath: string | undefined,
  targetHost?: string,
): Promise<{ cookieHeader: string | null; cookieSubdomains: string[] }> {
  if (!storageStatePath) {
    return { cookieHeader: null, cookieSubdomains: [] };
  }
  try {
    const raw = await fs.readFile(storageStatePath, "utf8");
    const parsed = JSON.parse(raw) as { cookies?: StorageStateCookie[] };
    const cookies = Array.isArray(parsed.cookies) ? parsed.cookies : [];
    const nowSec = Date.now() / 1000;
    const subdomains = new Set<string>();
    const pairs: string[] = [];

    for (const c of cookies) {
      if (!c?.name || typeof c.value !== "string" || !c.domain) continue;
      if (typeof c.expires === "number" && c.expires > 0 && c.expires < nowSec) continue;
      const cleanDomain = c.domain.toLowerCase().replace(/^\./, "");
      const subMatch = cleanDomain.match(/^([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)\.zendesk\.com$/i);
      if (subMatch?.[1]) {
        subdomains.add(subMatch[1].toLowerCase());
      }
      if (targetHost) {
        const hostLower = targetHost.toLowerCase();
        const domainMatches =
          hostLower === cleanDomain || hostLower.endsWith(`.${cleanDomain}`);
        if (!domainMatches) continue;
      } else if (!cleanDomain.endsWith("zendesk.com")) {
        continue;
      }
      pairs.push(`${c.name}=${c.value}`);
    }

    return {
      cookieHeader: pairs.length > 0 ? pairs.join("; ") : null,
      cookieSubdomains: Array.from(subdomains),
    };
  } catch {
    return { cookieHeader: null, cookieSubdomains: [] };
  }
}

interface ZendeskHttpResult {
  ok: boolean;
  status: number;
  data: unknown;
  unauthorized: boolean;
  networkError?: string;
}

async function fetchZendeskJson(
  url: string,
  headers: Record<string, string>,
  timeoutMs = 8000,
): Promise<ZendeskHttpResult> {
  try {
    const response = await fetch(url, {
      method: "GET",
      headers: {
        Accept: "application/json",
        ...headers,
      },
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (response.status === 401 || response.status === 403 || (response.status >= 300 && response.status < 400)) {
      return {
        ok: false,
        status: response.status,
        data: null,
        unauthorized: true,
      };
    }

    const text = await response.text();
    try {
      const data: unknown = JSON.parse(text);
      return {
        ok: response.status >= 200 && response.status < 300,
        status: response.status,
        data,
        unauthorized: false,
      };
    } catch {
      const isHtml = /<!doctype html|<html/i.test(text);
      return {
        ok: false,
        status: response.status,
        data: null,
        unauthorized: isHtml,
      };
    }
  } catch (err) {
    return {
      ok: false,
      status: 0,
      data: null,
      unauthorized: false,
      networkError: err instanceof Error ? err.message : "Network request failed",
    };
  }
}

function resolveTargetSubdomain(params: {
  config: QaCaseApiValidationConfig;
  envSubdomain?: string | undefined;
  cookieSubdomains: readonly string[];
  candidateSubdomains: readonly string[];
  hcSubdomains: readonly string[];
}): string | null {
  const candidates = [
    params.config.subdomain,
    params.envSubdomain,
    ...params.cookieSubdomains,
    ...params.candidateSubdomains,
    ...params.hcSubdomains,
  ];
  for (const raw of candidates) {
    if (!raw) continue;
    const cleaned = raw
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\//i, "")
      .split("/")[0]!
      .replace(/\.zendesk\.com$/i, "")
      .trim();
    if (/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(cleaned)) {
      return cleaned;
    }
  }
  return null;
}

async function correlateRecentSubmittedTicket(params: {
  baseUrl: string;
  authHeaders: Record<string, string>;
  captured: CapturedTicketContext;
}): Promise<{ ticketId: string | null; unauthorized: boolean; networkError?: string }> {
  const { baseUrl, authHeaders, captured } = params;
  const minCreatedMs = captured.attemptStartedAtMs - 120_000;
  const wantedSubject = captured.submittedSubject?.trim().toLowerCase() ?? null;

  for (let poll = 0; poll < 3; poll += 1) {
    if (poll > 0) {
      await new Promise<void>((resolve) => setTimeout(resolve, 2000));
    }
    const listUrl = `${baseUrl}/api/v2/tickets.json?sort_by=id&sort_order=desc&per_page=15`;
    const res = await fetchZendeskJson(listUrl, authHeaders);
    if (res.unauthorized) {
      return { ticketId: null, unauthorized: true };
    }
    if (res.networkError) {
      return { ticketId: null, unauthorized: false, networkError: res.networkError };
    }
    if (!res.ok || !res.data || typeof res.data !== "object") {
      continue;
    }
    const tickets = (res.data as { tickets?: unknown }).tickets;
    if (!Array.isArray(tickets)) continue;

    for (const rawTicket of tickets) {
      if (!rawTicket || typeof rawTicket !== "object") continue;
      const t = rawTicket as Record<string, unknown>;
      const id = t.id;
      if (typeof id !== "number" && typeof id !== "string") continue;
      const createdAt = typeof t.created_at === "string" ? Date.parse(t.created_at) : NaN;
      const isRecent = Number.isNaN(createdAt) || createdAt >= minCreatedMs;
      if (!isRecent) continue;

      if (wantedSubject) {
        const subject = typeof t.subject === "string" ? t.subject.trim().toLowerCase() : "";
        if (subject === wantedSubject || subject.includes(wantedSubject)) {
          return { ticketId: String(id), unauthorized: false };
        }
      } else if (captured.sawSubmitAction) {
        return { ticketId: String(id), unauthorized: false };
      }
    }
  }

  return { ticketId: null, unauthorized: false };
}

function evaluateFieldRule(params: {
  rule: ApiValidationFieldRule;
  ticket: Record<string, unknown>;
  ticketPayload: unknown;
  audits: ReadonlyArray<Record<string, unknown>>;
  requesterEmail: string | null;
  activeSlaPolicyIds: ReadonlySet<string>;
  safe: (v: string) => string;
}): ApiValidationCheckOutcome {
  const { rule, ticket, ticketPayload, audits, requesterEmail, activeSlaPolicyIds, safe } = params;
  const expected = rule.expected.trim();
  const matchMode = rule.match ?? (rule.key === "tags" ? "contains" : "equals");
  const label =
    rule.key === "custom" && rule.customPath
      ? `Custom (${rule.customPath})`
      : apiValidationFieldLabels[rule.key];

  const compareScalar = (rawObserved: unknown, caseInsensitive = false): ApiValidationCheckOutcome => {
    const observed =
      rawObserved === null || rawObserved === undefined || rawObserved === ""
        ? "(empty)"
        : String(rawObserved);
    const lhs = caseInsensitive ? observed.toLowerCase() : observed;
    const rhs = caseInsensitive ? expected.toLowerCase() : expected;
    const passed =
      rawObserved !== null
      && rawObserved !== undefined
      && (matchMode === "contains" ? lhs.includes(rhs) : lhs === rhs);
    return {
      key: rule.key === "custom" && rule.customPath ? `custom:${rule.customPath}` : rule.key,
      label,
      expected: safe(expected),
      observed: safe(observed),
      passed,
      detail: safe(
        passed
          ? `${label} matched (${observed}).`
          : `${label} mismatch: expected "${expected}", observed "${observed}".`,
      ),
    };
  };

  switch (rule.key) {
    case "brand_id":
      return compareScalar(ticket.brand_id);
    case "group_id":
      return compareScalar(ticket.group_id);
    case "ticket_form_id":
      return compareScalar(ticket.ticket_form_id);
    case "custom_status_id":
      return compareScalar(ticket.custom_status_id);
    case "priority":
      return compareScalar(ticket.priority, true);
    case "status":
      return compareScalar(ticket.status, true);
    case "subject":
      return compareScalar(ticket.subject);
    case "requester_email":
      return compareScalar(requesterEmail ?? "(unavailable)", true);
    case "tags": {
      const tags = Array.isArray(ticket.tags)
        ? ticket.tags.map((t) => String(t))
        : [];
      const wantedTags = expected
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const passed =
        wantedTags.length > 0
        && wantedTags.every((wanted) =>
          tags.some((tag) =>
            matchMode === "equals"
              ? tag.toLowerCase() === wanted.toLowerCase()
              : tag.toLowerCase().includes(wanted.toLowerCase()),
          ),
        );
      const observed = tags.length > 0 ? tags.slice(0, 12).join(", ") : "(no tags)";
      return {
        key: "tags",
        label,
        expected: safe(expected),
        observed: safe(observed),
        passed,
        detail: safe(
          passed
            ? `Tag check passed (${expected}).`
            : `Expected tag "${expected}" was not found in [${observed}].`,
        ),
      };
    }
    case "trigger_id":
    case "automation_id": {
      const wantedRel = rule.key === "trigger_id" ? "trigger" : "automation";
      const firedIds: string[] = [];
      const firedTitles: string[] = [];
      for (const audit of audits) {
        const events = Array.isArray(audit.events) ? audit.events : [];
        for (const ev of events) {
          if (!ev || typeof ev !== "object") continue;
          const via = (ev as Record<string, unknown>).via as Record<string, unknown> | undefined;
          const source = via?.source as Record<string, unknown> | undefined;
          if (source?.rel === wantedRel) {
            const from = source.from as Record<string, unknown> | undefined;
            if (from?.id !== undefined && from?.id !== null) {
              const idStr = String(from.id);
              if (!firedIds.includes(idStr)) firedIds.push(idStr);
            }
            if (typeof from?.title === "string" && !firedTitles.includes(from.title)) {
              firedTitles.push(from.title);
            }
          }
        }
      }
      const passed =
        firedIds.includes(expected)
        || firedTitles.some((t) => t.toLowerCase() === expected.toLowerCase());
      const observed =
        firedIds.length > 0
          ? firedIds
              .map((id, i) => (firedTitles[i] ? `${id} (${firedTitles[i]})` : id))
              .slice(0, 6)
              .join(", ")
          : `(no ${wantedRel} events recorded on ticket)`;
      return {
        key: rule.key,
        label,
        expected: safe(expected),
        observed: safe(observed),
        passed,
        detail: safe(
          passed
            ? `${label} ${expected} fired in ticket audit events.`
            : `${label} ${expected} was not found in ticket audit events (${observed}).`,
        ),
      };
    }
    case "sla_policy_id": {
      const auditJson = JSON.stringify(audits);
      const slasObj = ticket.slas as Record<string, unknown> | undefined;
      const metrics = Array.isArray(slasObj?.policy_metrics) ? slasObj.policy_metrics : [];
      const matchedInAudit = auditJson.includes(expected);
      const matchedActivePolicy = activeSlaPolicyIds.has(expected) && metrics.length > 0;
      const passed = matchedInAudit || matchedActivePolicy;
      const observed = matchedInAudit
        ? `Policy ${expected} recorded in ticket audits`
        : matchedActivePolicy
          ? `Policy ${expected} active (${metrics.length} SLA metric(s) applied)`
          : metrics.length > 0
            ? `${metrics.length} SLA metric(s) present, policy ${expected} not matched`
            : "(no active SLA metrics on ticket)";
      return {
        key: "sla_policy_id",
        label,
        expected: safe(expected),
        observed: safe(observed),
        passed,
        detail: safe(
          passed
            ? `SLA Policy ${expected} verified on ticket.`
            : `SLA Policy ${expected} could not be confirmed on ticket (${observed}).`,
        ),
      };
    }
    case "custom": {
      const extracted = extractZendeskFieldValues(ticketPayload, rule.customPath);
      const values = extracted
        .filter((v) => v !== null && v !== undefined)
        .map((v) => (typeof v === "object" ? JSON.stringify(v) : String(v)));
      const observed = values.length > 0 ? values.slice(0, 3).join(" | ").slice(0, 240) : "(not found)";
      const passed = values.some((val) =>
        matchMode === "contains" ? val.includes(expected) : val === expected,
      );
      return {
        key: `custom:${rule.customPath ?? "field"}`,
        label,
        expected: safe(expected),
        observed: safe(observed),
        passed,
        detail: safe(
          passed
            ? `${label} matched (${observed}).`
            : `${label} mismatch: expected "${expected}", observed "${observed}".`,
        ),
      };
    }
  }
}

/**
 * Executes optional Beta API validation for a test case AFTER Playwright UI
 * execution finishes. Guardrails guarantee that missing/invalid API setup or
 * API mismatches NEVER throw or alter the Playwright UI Pass/Fail judgement.
 */
export async function runOptionalCaseApiValidation(params: {
  caseContent?: QaCaseContent;
  caseResult: Pick<CaseResult, "status" | "disposition">;
  captured: CapturedTicketContext | null;
  zendeskOAuthToken?: string | undefined;
  storageStatePath?: string | undefined;
  envSubdomain?: string | undefined;
  sensitiveValues?: readonly string[];
}): Promise<ApiValidationResult | undefined> {
  const config = params.caseContent?.apiValidation;
  if (!config?.enabled) {
    return undefined;
  }

  const checkedAt = new Date().toISOString();
  const safe = (value: string) => safeObservation(value, params.sensitiveValues ?? []);

  const skipped = (guardrailReason: string, authMode: "oauth" | "account_session" | "none" = "none", subdomain: string | null = null): ApiValidationResult => ({
    enabled: true,
    beta: true,
    status: "SKIPPED",
    ticketId: params.captured?.ticketId ?? null,
    ticketSource: params.captured?.ticketSource ?? null,
    authMode,
    subdomain,
    summary: safe(`Skipped: ${guardrailReason}`),
    guardrailReason: safe(guardrailReason),
    checks: [],
    checkedAt,
  });

  try {
    if (params.caseResult.disposition !== "EXECUTED") {
      return skipped("Playwright UI test did not execute, so API validation was skipped.");
    }

    const staticCtx = extractStaticContextFromCase(params.caseContent);
    const initialCookies = await readZendeskCookiesFromStorageState(params.storageStatePath);
    const oauthToken = params.zendeskOAuthToken?.trim() || undefined;

    if (!oauthToken && !initialCookies.cookieHeader) {
      return skipped(
        "Zendesk API connection is not set up (connect Zendesk OAuth or Zendesk Account Sign-In). Only the Playwright UI test was run.",
      );
    }

    const subdomain = resolveTargetSubdomain({
      config,
      envSubdomain: params.envSubdomain,
      cookieSubdomains: initialCookies.cookieSubdomains,
      candidateSubdomains: staticCtx.candidateSubdomains,
      hcSubdomains: staticCtx.hcSubdomains,
    });

    if (!subdomain) {
      return skipped(
        "Zendesk site subdomain is not configured for API validation. Only the Playwright UI test was run.",
      );
    }

    const targetHost = `${subdomain}.zendesk.com`;
    const baseUrl = `https://${targetHost}`;
    const scopedCookies = await readZendeskCookiesFromStorageState(
      params.storageStatePath,
      targetHost,
    );

    // Build ordered auth candidates so if one auth method exists we use it cleanly
    // without requiring double login, and if one fails 401/403 we try the other if available.
    const authCandidates: Array<{
      mode: "oauth" | "account_session";
      headers: Record<string, string>;
    }> = [];
    if (oauthToken) {
      authCandidates.push({
        mode: "oauth",
        headers: { Authorization: `Bearer ${oauthToken}` },
      });
    }
    if (scopedCookies.cookieHeader) {
      authCandidates.push({
        mode: "account_session",
        headers: { Cookie: scopedCookies.cookieHeader },
      });
    }

    if (authCandidates.length === 0) {
      return skipped(
        `Saved Zendesk session does not match ${targetHost}. Sign in to ${targetHost} or connect OAuth to enable API validation.`,
        "none",
        subdomain,
      );
    }

    // Guardrail preflight: verify API authentication works before querying tickets.
    let activeAuth = authCandidates[0]!;
    let authVerified = false;
    for (const candidate of authCandidates) {
      const probe = await fetchZendeskJson(`${baseUrl}/api/v2/users/me.json`, candidate.headers, 6000);
      if (probe.networkError) {
        return skipped(
          `Zendesk API (${targetHost}) could not be reached. Only the Playwright UI test was run.`,
          candidate.mode,
          subdomain,
        );
      }
      if (probe.ok && probe.data && typeof probe.data === "object") {
        const user = (probe.data as { user?: Record<string, unknown> }).user;
        // Anonymous / unauthenticated /users/me.json returns user.id === null or role === "anonymous"
        if (user && user.id !== null && user.id !== undefined && user.role !== "anonymous") {
          activeAuth = candidate;
          authVerified = true;
          break;
        }
      }
    }

    if (!authVerified) {
      return skipped(
        `Zendesk API credentials for ${targetHost} are missing, expired, or unauthorized. Only the Playwright UI test was run.`,
        activeAuth.mode,
        subdomain,
      );
    }

    const captured: CapturedTicketContext = params.captured ?? {
      ticketId: staticCtx.staticTicketId,
      ticketSource: staticCtx.staticTicketId ? "test_data" : null,
      submittedSubject: staticCtx.staticSubject,
      submittedEmail: staticCtx.staticEmail,
      sawSubmitAction: false,
      attemptStartedAtMs: Date.now(),
    };

    let ticketId = captured.ticketId;
    let ticketSource = captured.ticketSource;

    if (!ticketId) {
      // If the UI test failed/errored before completing submission, skip cleanly rather than flagging API failure.
      if (params.caseResult.status !== "PASS" && params.caseResult.status !== "FLAKY") {
        return skipped(
          "UI test did not complete ticket submission, so no Ticket ID was generated for API validation.",
          activeAuth.mode,
          subdomain,
        );
      }

      const correlated = await correlateRecentSubmittedTicket({
        baseUrl,
        authHeaders: activeAuth.headers,
        captured,
      });
      if (correlated.unauthorized) {
        return skipped(
          `Zendesk API denied access to ticket lookup on ${targetHost}. Only the Playwright UI test was run.`,
          activeAuth.mode,
          subdomain,
        );
      }
      if (correlated.networkError) {
        return skipped(
          `Zendesk API ticket lookup timed out on ${targetHost}. Only the Playwright UI test was run.`,
          activeAuth.mode,
          subdomain,
        );
      }
      if (correlated.ticketId) {
        ticketId = correlated.ticketId;
        ticketSource = "api_correlation";
      }
    }

    if (!ticketId) {
      if (!captured.sawSubmitAction && !captured.submittedSubject) {
        return skipped(
          "No ticket submission or Ticket ID was detected in this test case.",
          activeAuth.mode,
          subdomain,
        );
      }
      return {
        enabled: true,
        beta: true,
        status: "FAILED",
        ticketId: null,
        ticketSource: null,
        authMode: activeAuth.mode,
        subdomain,
        summary: safe("No newly submitted ticket could be found via Zendesk API after form submission."),
        checks: [
          {
            key: "ticket_exists",
            label: "Ticket Created",
            expected: safe(captured.submittedSubject ? `Ticket with subject "${captured.submittedSubject}"` : "Submitted ticket"),
            observed: "(not found)",
            passed: false,
            detail: safe("No matching recent ticket was returned by Zendesk API."),
          },
        ],
        checkedAt,
      };
    }

    const ticketRes = await fetchZendeskJson(
      `${baseUrl}/api/v2/tickets/${encodeURIComponent(ticketId)}.json?include=slas`,
      activeAuth.headers,
    );
    if (ticketRes.unauthorized || ticketRes.networkError) {
      return skipped(
        `Unable to read Ticket #${ticketId} from ${targetHost} (API unavailable or unauthorized). Only the Playwright UI test was run.`,
        activeAuth.mode,
        subdomain,
      );
    }
    if (!ticketRes.ok || !ticketRes.data || typeof ticketRes.data !== "object") {
      return {
        enabled: true,
        beta: true,
        status: "FAILED",
        ticketId,
        ticketSource,
        authMode: activeAuth.mode,
        subdomain,
        summary: safe(`Ticket #${ticketId} was not found in Zendesk (HTTP ${ticketRes.status}).`),
        checks: [
          {
            key: "ticket_exists",
            label: "Ticket Exists",
            expected: `Ticket #${ticketId}`,
            observed: `HTTP ${ticketRes.status}`,
            passed: false,
            detail: safe(`Zendesk API returned HTTP ${ticketRes.status} for Ticket #${ticketId}.`),
          },
        ],
        checkedAt,
      };
    }

    const ticket = ((ticketRes.data as { ticket?: unknown }).ticket ?? {}) as Record<string, unknown>;
    const checks: ApiValidationCheckOutcome[] = [
      {
        key: "ticket_exists",
        label: "Ticket Captured",
        expected: `Ticket #${ticketId}`,
        observed: `Ticket #${String(ticket.id ?? ticketId)}`,
        passed: true,
        detail: safe(`Verified Ticket #${String(ticket.id ?? ticketId)} via Zendesk API.`),
      },
    ];

    const needsAudits = config.fields.some(
      (f) => f.key === "trigger_id" || f.key === "automation_id" || f.key === "sla_policy_id",
    );
    let audits: Array<Record<string, unknown>> = [];
    if (needsAudits) {
      const auditsRes = await fetchZendeskJson(
        `${baseUrl}/api/v2/tickets/${encodeURIComponent(ticketId)}/audits.json`,
        activeAuth.headers,
      );
      if (auditsRes.ok && auditsRes.data && typeof auditsRes.data === "object") {
        const rawAudits = (auditsRes.data as { audits?: unknown }).audits;
        if (Array.isArray(rawAudits)) {
          audits = rawAudits.filter((a): a is Record<string, unknown> => Boolean(a && typeof a === "object"));
        }
      }
    }

    const activeSlaPolicyIds = new Set<string>();
    for (const rule of config.fields) {
      if (rule.key === "sla_policy_id" && /^\d+$/.test(rule.expected.trim())) {
        const policyId = rule.expected.trim();
        const slaRes = await fetchZendeskJson(
          `${baseUrl}/api/v2/slas/policies/${encodeURIComponent(policyId)}.json`,
          activeAuth.headers,
        );
        if (slaRes.ok && slaRes.data && typeof slaRes.data === "object") {
          const policy = (slaRes.data as { sla_policy?: Record<string, unknown> }).sla_policy;
          if (policy && String(policy.id ?? "") === policyId) {
            activeSlaPolicyIds.add(policyId);
          }
        }
      }
    }

    let requesterEmail: string | null = null;
    if (config.fields.some((f) => f.key === "requester_email") && ticket.requester_id) {
      const userRes = await fetchZendeskJson(
        `${baseUrl}/api/v2/users/${encodeURIComponent(String(ticket.requester_id))}.json`,
        activeAuth.headers,
      );
      if (userRes.ok && userRes.data && typeof userRes.data === "object") {
        const u = (userRes.data as { user?: Record<string, unknown> }).user;
        if (typeof u?.email === "string") requesterEmail = u.email;
      }
    }

    for (const rule of config.fields) {
      checks.push(
        evaluateFieldRule({
          rule,
          ticket,
          ticketPayload: ticketRes.data,
          audits,
          requesterEmail,
          activeSlaPolicyIds,
          safe,
        }),
      );
    }

    const failedChecks = checks.filter((c) => !c.passed);
    const allPassed = failedChecks.length === 0;
    const summary = allPassed
      ? `Ticket #${ticketId} verified (${checks.length}/${checks.length} API check${checks.length === 1 ? "" : "s"} passed).`
      : `Ticket #${ticketId}: ${failedChecks.length} of ${checks.length} API check${checks.length === 1 ? "" : "s"} did not match.`;

    return {
      enabled: true,
      beta: true,
      status: allPassed ? "PASSED" : "FAILED",
      ticketId,
      ticketSource,
      authMode: activeAuth.mode,
      subdomain,
      summary: safe(summary),
      checks,
      checkedAt,
    };
  } catch {
    return skipped(
      "Unexpected error during optional API validation. Only the Playwright UI test result was kept.",
    );
  }
}
