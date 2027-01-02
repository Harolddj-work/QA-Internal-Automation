import type { Page } from "playwright";
import { setTimeout as delay } from "node:timers/promises";
import type { PlannedAction, PlannedAssertion } from "../conversion/types/conversion.types.js";
import { safeObservation, type AssertionEvidence } from "../qa/matching.js";
import { assertApprovedUrl, type Observation } from "./browser.js";
import { isZendeskApiUrl, isZendeskHost } from "./oauth.js";

export type ZendeskExternalAssertion = Extract<PlannedAssertion, { type: "external" }> & {
  target: "zendesk_api";
};

export class ZendeskApiAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ZendeskApiAuthError";
  }
}

export class SubmittedTicketLookupError extends Error {}

export async function findSubmittedZendeskTicket(page: Page, origin: string, subject: string, options: {
  origins: ReadonlySet<string>;
  timeout: number;
  oauthToken?: string | undefined;
  signal?: AbortSignal | undefined;
}): Promise<Record<string, unknown> & { id: number }> {
  const url = new URL("/api/v2/tickets.json", origin);
  url.searchParams.set("page[size]", "100");
  url.searchParams.set("sort", "-id");
  assertApprovedUrl(url.href, options.origins);
  if (!isZendeskApiUrl(url.href)) throw new SubmittedTicketLookupError("The submitted ticket lookup requires an approved Zendesk API origin.");
  const headers: Record<string, string> = { Accept: "application/json" };
  if (options.oauthToken) headers.Authorization = `Bearer ${options.oauthToken}`;
  const deadline = Date.now() + options.timeout;
  for (let interval = 1000; Date.now() < deadline; interval = Math.min(interval * 2, 5000)) {
    options.signal?.throwIfAborted();
    let retryDelay = interval;
    const response = await page.request.get(url.href, { headers, maxRedirects: 0, timeout: Math.max(1, Math.min(10000, deadline - Date.now())) });
    try {
      const status = response.status();
      if (status === 401 || status === 403 || (status >= 300 && status < 400)) {
        throw new ZendeskApiAuthError("The submitted ticket lookup requires an authorized Zendesk agent session or a tickets:read OAuth token.");
      }
      if (status === 429) {
        const header = response.headers()["retry-after"];
        const seconds = Number(header);
        const retryAfter = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(header ?? "") - Date.now();
        if (Number.isFinite(retryAfter)) retryDelay = Math.max(retryDelay, retryAfter);
      } else if (response.ok()) {
        const payload: unknown = await response.json().catch(() => null);
        if (!isPlainObject(payload) || !Array.isArray(payload.tickets)) {
          throw new SubmittedTicketLookupError("Zendesk did not return a ticket list for the submitted ticket lookup.");
        }
        const matches = payload.tickets.filter((ticket): ticket is Record<string, unknown> => isPlainObject(ticket) && ticket.subject === subject);
        if (matches.length > 1) throw new SubmittedTicketLookupError("More than one Zendesk ticket matched the exact submission subject.");
        const match = matches[0];
        if (match) {
          const id = match.id;
          if (typeof id !== "number" || !Number.isSafeInteger(id) || id < 1) {
            throw new SubmittedTicketLookupError("The matched Zendesk ticket did not return a valid ticket ID.");
          }
          return { ...match, id };
        }
      } else if (status < 500) {
        throw new SubmittedTicketLookupError(`Zendesk returned HTTP ${status} during the submitted ticket lookup.`);
      }
    } finally {
      await response.dispose();
    }
    await delay(Math.min(retryDelay, Math.max(0, deadline - Date.now())), undefined, { signal: options.signal });
  }
  throw new SubmittedTicketLookupError("The ticket with this run’s exact subject did not appear in the recent Zendesk tickets before the lookup timed out.");
}

export async function verifySubmittedZendeskSubject(page: Page, ticket: { url: string; subject: string }, timeout: number, signal?: AbortSignal): Promise<Observation> {
  const target = new URL(ticket.url);
  const deadline = Date.now() + timeout;
  const busy = '[aria-busy="true"]';
  const navigation = ':is(nav, [role="navigation"], [role="tablist"], [role="tab"])';
  const visibleSubject = page.getByText(ticket.subject, { exact: true })
    .and(page.locator(`:not(${busy}, ${busy} *, ${navigation}, ${navigation} *)`)).filter({ visible: true });
  do {
    signal?.throwIfAborted();
    const current = new URL(page.url());
    if (current.origin === target.origin && current.pathname === target.pathname) {
      try {
        const rendered = await visibleSubject.count() > 0 ||
          await page.locator('input:not([type="hidden"]), textarea').evaluateAll((elements, expected) => elements.some(element =>
            (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) && element.value === expected &&
            element.getClientRects().length > 0 && getComputedStyle(element).visibility === "visible" &&
            !element.closest('[aria-busy="true"]')), ticket.subject);
        const observed = new URL(page.url());
        if (rendered && observed.origin === target.origin && observed.pathname === target.pathname) {
          return { passed: true, detail: "Agent Workspace displayed the exact subject submitted in this run." };
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : "";
        if (page.isClosed() || !/execution context was destroyed|cannot find context|because of a navigation/i.test(message)) throw error;
      }
    }
    await delay(Math.min(100, Math.max(0, deadline - Date.now())), undefined, { signal });
  } while (Date.now() < deadline);
  return { passed: false, detail: `Agent Workspace did not render the exact submitted ticket subject within ${Math.ceil(timeout / 1000)} seconds.` };
}

export interface CachedApiResponse {
  url: string;
  status: number;
  bodyText: string;
}

const RESOURCE_KEYWORDS: Array<{ match: RegExp; pathToken: RegExp }> = [
  { match: /\bsla(?:[_\s-]*polic(?:y|ies))?\b/i, pathToken: /\/slas\/policies\b/i },
  { match: /\baudit/i, pathToken: /\/audits\b/i },
  { match: /\bticket[_\s-]*form/i, pathToken: /\/ticket_forms\b/i },
  { match: /\btrigger/i, pathToken: /\/triggers\b/i },
  { match: /\bautomation/i, pathToken: /\/automations\b/i },
  { match: /\bticket/i, pathToken: /\/tickets\b/i },
  { match: /\buser/i, pathToken: /\/users\b/i },
  { match: /\bgroup/i, pathToken: /\/groups\b/i },
  { match: /\borganization/i, pathToken: /\/organizations\b/i },
  { match: /\bbrand/i, pathToken: /\/brands\b/i },
];

function extractLeadingStepNumber(step?: string | null): number | null {
  if (!step) return null;
  const match = step.trim().match(/^(\d+)\s*[.):-]/);
  if (!match) return null;
  const parsed = Number(match[1]);
  return Number.isInteger(parsed) ? parsed : null;
}

function tryApprovedZendeskApiUrl(candidate: string | undefined, origins: ReadonlySet<string>): string | null {
  if (!candidate) return null;
  const trimmed = candidate.trim();
  if (!trimmed) return null;
  if (/^https?:\/\//i.test(trimmed)) {
    if (!isZendeskApiUrl(trimmed)) return null;
    try {
      assertApprovedUrl(trimmed, origins);
      return trimmed;
    } catch {
      return null;
    }
  }
  return null;
}

function getZendeskApiNavigateActions(
  actions: ReadonlyArray<PlannedAction>,
): Array<{ url: string; sourceStep?: string | undefined; index: number }> {
  const results: Array<{ url: string; sourceStep?: string | undefined; index: number }> = [];
  for (let i = 0; i < actions.length; i += 1) {
    const action = actions[i];
    if (action?.type === "navigate" && isZendeskApiUrl(action.url)) {
      results.push({ url: action.url, sourceStep: action.sourceStep, index: i });
    }
  }
  return results;
}

/**
 * Resolves the approved Zendesk REST API URL for an `external` assertion
 * (`target: "zendesk_api"`). Returns `null` if no approved `*.zendesk.com/api/...`
 * URL can be determined from the assertion or the case's navigated API actions.
 */
export function resolveZendeskExternalAssertionUrl(
  assertion: ZendeskExternalAssertion,
  actions: ReadonlyArray<PlannedAction>,
  origins: ReadonlySet<string>,
): string | null {
  const trimmedResource = assertion.resource.trim();
  if (/^https?:\/\//i.test(trimmedResource)) {
    return tryApprovedZendeskApiUrl(trimmedResource, origins);
  }

  if (trimmedResource.toLowerCase() === "submitted_ticket") {
    let targetOrigin: string | null = null;
    let ticketIdToken = "{{QA_TICKET_ID}}";
    for (const action of actions) {
      if (action.type === "navigate" && typeof action.url === "string" && isZendeskHost(action.url)) {
        try {
          const parsed = new URL(action.url);
          if (origins.has(parsed.origin)) {
            targetOrigin = parsed.origin;
          }
          const ticketMatch = action.url.match(/\/(?:agent\/tickets|api\/v2\/tickets)\/(\d+|\{\{\s*QA_TICKET_ID\s*\}\})/i);
          if (ticketMatch?.[1]) {
            ticketIdToken = ticketMatch[1];
          }
        } catch {
          // ignore
        }
      }
    }
    if (!targetOrigin) {
      for (const origin of origins) {
        if (isZendeskHost(origin)) {
          targetOrigin = origin;
          break;
        }
      }
    }
    if (!targetOrigin) return null;
    return tryApprovedZendeskApiUrl(
      `${targetOrigin}/api/v2/tickets/${ticketIdToken}.json?include=slas`,
      origins,
    );
  }

  const trimmedCorrelation = assertion.correlation?.trim() ?? "";
  if (/^https?:\/\//i.test(trimmedCorrelation)) {
    return tryApprovedZendeskApiUrl(trimmedCorrelation, origins);
  }

  const apiNavigates = getZendeskApiNavigateActions(actions);
  const defaultOrigin = (() => {
    if (apiNavigates.length > 0) {
      try {
        return new URL(apiNavigates[0]!.url).origin;
      } catch {
        // ignore
      }
    }
    for (const origin of origins) {
      if (isZendeskHost(origin)) return origin;
    }
    return null;
  })();

  if (defaultOrigin && /^\/?api\//i.test(trimmedResource)) {
    const normalizedPath = trimmedResource.startsWith("/") ? trimmedResource : `/${trimmedResource}`;
    const candidate = `${defaultOrigin}${normalizedPath}`;
    const approved = tryApprovedZendeskApiUrl(candidate, origins);
    if (approved) return approved;
  }

  // Match against navigated Zendesk API URLs from the case's actions.
  const approvedNavigates = apiNavigates.filter((entry) => Boolean(tryApprovedZendeskApiUrl(entry.url, origins)));
  if (approvedNavigates.length === 0) return null;

  // 1. Numeric ID match (e.g. policy/ticket/trigger/automation ID)
  const idContext = [
    assertion.resource,
    assertion.correlation ?? "",
    assertion.description,
    assertion.sourceStep ?? "",
  ].join(" ");
  const numericIds = Array.from(new Set(idContext.match(/\b\d{5,}\b/g) ?? []));
  for (const id of numericIds) {
    const matched = approvedNavigates.find((entry) => entry.url.includes(id));
    if (matched) return matched.url;
  }

  // 2. Resource keyword match (e.g. "sla_policy" -> "/api/v2/slas/policies/...")
  const resourceText = `${assertion.resource} ${assertion.description}`;
  for (const { match, pathToken } of RESOURCE_KEYWORDS) {
    if (match.test(resourceText)) {
      const matched = approvedNavigates.find((entry) => pathToken.test(entry.url));
      if (matched) return matched.url;
    }
  }

  // 3. Step-order proximity: find the closest preceding navigate step
  const assertionStepNum = extractLeadingStepNumber(assertion.sourceStep);
  if (assertionStepNum !== null) {
    let best: { url: string; stepNum: number } | null = null;
    for (const entry of approvedNavigates) {
      const navStepNum = extractLeadingStepNumber(entry.sourceStep);
      if (navStepNum !== null && navStepNum <= assertionStepNum) {
        if (!best || navStepNum > best.stepNum) {
          best = { url: entry.url, stepNum: navStepNum };
        }
      }
    }
    if (best) return best.url;
  }

  // 4. Fallback when the case only navigates to one Zendesk API URL
  if (approvedNavigates.length === 1) {
    return approvedNavigates[0]!.url;
  }

  return approvedNavigates[0]!.url;
}

export function isZendeskExternalAssertion(
  assertion: PlannedAssertion,
): assertion is ZendeskExternalAssertion {
  return assertion.type === "external" && assertion.target === "zendesk_api";
}

export function isSupportedZendeskExternalAssertion(
  assertion: PlannedAssertion,
  actions: ReadonlyArray<PlannedAction>,
  origins: ReadonlySet<string>,
): assertion is ZendeskExternalAssertion {
  if (!isZendeskExternalAssertion(assertion)) {
    return false;
  }
  return resolveZendeskExternalAssertionUrl(assertion, actions, origins) !== null;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function splitFieldPath(fieldPath: string): string[] {
  const cleaned = fieldPath.trim().replace(/^\$\.?/, "").replace(/^\./, "");
  if (!cleaned) return [];
  const tokens: string[] = [];
  for (const part of cleaned.split(".")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const bracketRegex = /([^\[\]]+)|\[([^\]]*)\]/g;
    let match: RegExpExecArray | null;
    while ((match = bracketRegex.exec(trimmed)) !== null) {
      const segment = (match[1] ?? match[2] ?? "").trim().replace(/^["']|["']$/g, "");
      tokens.push(segment);
    }
  }
  return tokens;
}

function walkPath(node: unknown, segments: string[], index: number, out: unknown[]): void {
  if (node === null || node === undefined) return;
  if (index >= segments.length) {
    out.push(node);
    return;
  }
  const segment = segments[index]!;
  if (Array.isArray(node)) {
    if (/^\d+$/.test(segment)) {
      const idx = Number(segment);
      if (idx >= 0 && idx < node.length) {
        walkPath(node[idx], segments, index + 1, out);
      }
      return;
    }
    if (segment === "" || segment === "*") {
      for (const item of node) {
        walkPath(item, segments, index + 1, out);
      }
      return;
    }
    for (const item of node) {
      walkPath(item, segments, index, out);
    }
    return;
  }
  if (isPlainObject(node)) {
    if (Object.prototype.hasOwnProperty.call(node, segment)) {
      walkPath(node[segment], segments, index + 1, out);
      return;
    }
    // Zendesk condition / action items: { field: "group_id", operator: "is", value: "18624973870735" }
    if (typeof node.field === "string" && node.field === segment && Object.prototype.hasOwnProperty.call(node, "value")) {
      walkPath(node.value, segments, index + 1, out);
    }
  }
}

function deepSearchByKey(node: unknown, key: string, out: unknown[], depth = 0): void {
  if (depth > 8 || node === null || node === undefined) return;
  if (Array.isArray(node)) {
    for (const item of node) {
      deepSearchByKey(item, key, out, depth + 1);
    }
    return;
  }
  if (!isPlainObject(node)) return;

  if (Object.prototype.hasOwnProperty.call(node, key)) {
    out.push(node[key]);
  }
  if (typeof node.field === "string" && node.field === key && Object.prototype.hasOwnProperty.call(node, "value")) {
    out.push(node.value);
  }
  for (const child of Object.values(node)) {
    if (typeof child === "object" && child !== null) {
      deepSearchByKey(child, key, out, depth + 1);
    }
  }
}

function unwrapZendeskPayload(data: unknown): unknown[] {
  const roots: unknown[] = [data];
  if (!isPlainObject(data)) return roots;
  const entityKeys = [
    "sla_policy",
    "ticket",
    "trigger",
    "automation",
    "user",
    "group",
    "organization",
    "ticket_form",
    "brand",
  ];
  for (const key of entityKeys) {
    if (isPlainObject(data[key])) {
      roots.push(data[key]);
    }
  }
  const listKeys = ["tickets", "sla_policies", "triggers", "automations", "audits", "users", "groups"];
  for (const key of listKeys) {
    const arr = data[key];
    if (Array.isArray(arr) && arr.length > 0) {
      roots.push(arr[0]);
    }
  }
  return roots;
}

export function extractZendeskFieldValues(data: unknown, fieldPath?: string): unknown[] {
  if (!fieldPath?.trim()) return [data];
  const segments = splitFieldPath(fieldPath);
  if (segments.length === 0) return [data];

  const found: unknown[] = [];
  for (const root of unwrapZendeskPayload(data)) {
    walkPath(root, segments, 0, found);
    if (found.length > 0) return found;
  }

  // Fallback: bounded deep search for the leaf key (handles Zendesk condition arrays like
  // filter.all[{ field: "group_id", value: "18624973870735" }] when planner writes "group_id"
  // or "filter.group_id").
  const leafKey = segments[segments.length - 1]!;
  if (leafKey && leafKey !== "*" && !/^\d+$/.test(leafKey)) {
    deepSearchByKey(data, leafKey, found);
  }
  return found;
}

function collectConditionValues(node: unknown, out: string[], depth = 0): void {
  if (depth > 6 || node === null || node === undefined) return;
  if (Array.isArray(node)) {
    for (const item of node) collectConditionValues(item, out, depth + 1);
    return;
  }
  if (!isPlainObject(node)) return;
  if ("value" in node && (typeof node.value === "string" || typeof node.value === "number" || typeof node.value === "boolean")) {
    out.push(String(node.value));
  }
  for (const child of Object.values(node)) {
    if (typeof child === "object" && child !== null) {
      collectConditionValues(child, out, depth + 1);
    }
  }
}

function matchesExpectedValue(
  extracted: unknown[],
  expected: string,
  operation: "equals" | "contains",
): { passed: boolean; observedSummary: string } {
  const summaries: string[] = [];
  let passed = false;

  for (const value of extracted) {
    if (value === null || value === undefined) continue;
    const isPrimitive = typeof value === "string" || typeof value === "number" || typeof value === "boolean";
    const serialized = isPrimitive ? String(value) : JSON.stringify(value);
    if (summaries.length < 3) {
      summaries.push(serialized.slice(0, 240));
    }

    if (operation === "contains") {
      if (serialized.includes(expected)) {
        passed = true;
      }
      continue;
    }

    // operation === "equals"
    if (isPrimitive) {
      if (String(value) === expected || String(value).trim() === expected.trim()) {
        passed = true;
      }
    } else if (Array.isArray(value)) {
      if (value.some((item) => (typeof item === "string" || typeof item === "number" || typeof item === "boolean") && String(item) === expected)) {
        passed = true;
      } else {
        const condValues: string[] = [];
        collectConditionValues(value, condValues);
        if (condValues.includes(expected)) {
          passed = true;
        }
      }
    } else if (isPlainObject(value)) {
      const condValues: string[] = [];
      collectConditionValues(value, condValues);
      if (condValues.includes(expected)) {
        passed = true;
      }
    }
  }

  return {
    passed,
    observedSummary: summaries.length > 0 ? summaries.join(" | ") : "(not found)",
  };
}

export function evaluateZendeskApiPayload(
  assertion: ZendeskExternalAssertion,
  status: number,
  bodyText: string,
  sensitiveValues: readonly string[] = [],
): Observation {
  const safe = (value: string) => safeObservation(value, sensitiveValues);
  const expectedText = assertion.expected ?? assertion.description;

  const makeResult = (passed: boolean, observed: string, explanation: string): Observation => {
    const structured: AssertionEvidence = {
      method: assertion.operation === "contains" ? "contains" : "exact",
      expected: safe(expectedText),
      observed: safe(observed),
      explanation: safe(explanation),
    };
    return {
      passed,
      detail: safe(explanation),
      structured,
    };
  };

  if (assertion.operation === "not_exists" && status === 404) {
    return makeResult(true, "HTTP 404", "Zendesk API resource does not exist (HTTP 404).");
  }

  if (status === 401 || status === 403) {
    throw new ZendeskApiAuthError(
      `Zendesk API returned HTTP ${status} (session missing or expired). Sign in to Zendesk in the workbench and run again.`,
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(bodyText);
  } catch {
    if (/<!doctype html|<html/i.test(bodyText)) {
      throw new ZendeskApiAuthError(
        "Zendesk API returned an HTML login page instead of JSON. Sign in to Zendesk in the workbench and run again.",
      );
    }
    return makeResult(
      false,
      `HTTP ${status} (non-JSON response)`,
      `Zendesk API returned HTTP ${status} with a non-JSON body.`,
    );
  }

  if (status < 200 || status >= 300) {
    return makeResult(
      false,
      `HTTP ${status}`,
      `Zendesk API request failed with HTTP ${status}.`,
    );
  }

  const extracted = extractZendeskFieldValues(parsed, assertion.field);

  if (assertion.operation === "exists") {
    const hasValue = assertion.field?.trim()
      ? extracted.some((v) => v !== null && v !== undefined && v !== "")
      : Array.isArray(parsed)
        ? parsed.length > 0
        : isPlainObject(parsed) && Object.keys(parsed).length > 0;
    const summary = hasValue
      ? (extracted[0] !== undefined ? JSON.stringify(extracted[0]).slice(0, 240) : "present")
      : "(missing)";
    return makeResult(
      hasValue,
      summary,
      hasValue
        ? `Zendesk API check passed: ${assertion.field ? `field "${assertion.field}" exists` : "resource exists"}.`
        : `Zendesk API check failed: ${assertion.field ? `field "${assertion.field}" was not found` : "resource was empty"}.`,
    );
  }

  if (assertion.operation === "not_exists") {
    const hasValue = assertion.field?.trim()
      ? extracted.some((v) => v !== null && v !== undefined && v !== "")
      : false;
    return makeResult(
      !hasValue,
      hasValue ? JSON.stringify(extracted[0]).slice(0, 240) : "(absent)",
      !hasValue
        ? `Zendesk API check passed: ${assertion.field ? `field "${assertion.field}" is absent` : "resource is absent"}.`
        : `Zendesk API check failed: ${assertion.field ? `field "${assertion.field}" unexpectedly exists` : "resource unexpectedly exists"}.`,
    );
  }

  const expected = assertion.expected ?? "";
  const { passed, observedSummary } = matchesExpectedValue(extracted, expected, assertion.operation);
  const fieldLabel = assertion.field?.trim() ? `field "${assertion.field}"` : "response";
  const detail = passed
    ? `Zendesk API ${fieldLabel} matched (${assertion.operation}).`
    : `Zendesk API ${fieldLabel} did not match (${assertion.operation}); observed ${observedSummary}, expected ${expected}.`;
  return makeResult(passed, observedSummary, detail);
}

export async function runZendeskExternalAssertion(params: {
  page: Page;
  assertion: ZendeskExternalAssertion;
  actions: ReadonlyArray<PlannedAction>;
  origins: ReadonlySet<string>;
  timeout: number;
  responseCache: ReadonlyMap<string, CachedApiResponse>;
  oauthToken?: string | undefined;
  sensitiveValues?: readonly string[];
}): Promise<Observation> {
  const { page, assertion, actions, origins, timeout, responseCache, oauthToken, sensitiveValues = [] } = params;
  const targetUrl = resolveZendeskExternalAssertionUrl(assertion, actions, origins);
  if (!targetUrl) {
    throw new Error("Unable to resolve an approved Zendesk API URL for external assertion.");
  }
  assertApprovedUrl(targetUrl, origins);

  const cached = responseCache.get(targetUrl);
  if (cached) {
    return evaluateZendeskApiPayload(assertion, cached.status, cached.bodyText, sensitiveValues);
  }

  const headers: Record<string, string> = { Accept: "application/json" };
  if (oauthToken) {
    headers.Authorization = `Bearer ${oauthToken}`;
  }
  const response = await page.request.get(targetUrl, {
    timeout,
    headers,
  });
  const bodyText = await response.text();
  return evaluateZendeskApiPayload(assertion, response.status(), bodyText, sensitiveValues);
}
