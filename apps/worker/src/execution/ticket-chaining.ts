import { randomBytes } from "node:crypto";
import { isTopicExample } from "../conversion/utils/custom-topic.js";
import type { QaCaseContent } from "../qa/contracts.ts";
import { isDynamicWorkflowDependent } from "../conversion/utils/dynamic-workflow.js";
import type { InstructionCase } from "./runner.js";
import { sourceKey } from "./results.js";
import { isTicketCheckAssertion } from "./zendesk-ticket-check.js";
import {
  readZendeskCookiesFromStorageState,
  type CapturedTicketContext,
} from "./api-validation.js";
import { isZendeskHost } from "./oauth.js";
import type { CachedApiResponse } from "./zendesk-api.js";

export interface RuntimeChainingVars {
  runId: string;
  ticketId?: string | undefined;
  ticketSubject?: string | undefined;
}

export interface LinkedSubmissionRecord {
  caseId: string;
  passed: boolean;
  captured: CapturedTicketContext | null;
}

export interface ResolvedLinkedTicket {
  ok: true;
  ticketId: string;
  ticketSubject: string;
  cachedResponse: CachedApiResponse;
}

export interface LinkedTicketError {
  ok: false;
  reason: string;
}

export function generateQaRunId(): string {
  return `QA-${randomBytes(3).toString("hex").toUpperCase()}`;
}

export function parseSubmissionCaseDependency(
  caseContent?: QaCaseContent,
  item?: Pick<InstructionCase, "assertions" | "preCondition" | "sourceTestSteps">,
): string | null {
  if (item?.assertions.some(isTicketCheckAssertion)) return null;
  const testData = caseContent?.testData ?? "";
  const dataMatch = testData.match(/^\s*submission\s+case\s*[:=]\s*([^\r\n]+)$/im);
  if (dataMatch?.[1]?.trim()) {
    return dataMatch[1].trim();
  }

  for (const assertion of item?.assertions ?? []) {
    if (
      assertion.type === "external"
      && assertion.target === "zendesk_api"
      && assertion.resource.trim().toLowerCase() === "submitted_ticket"
      && typeof assertion.correlation === "string"
      && assertion.correlation.trim()
    ) {
      return assertion.correlation.trim();
    }
  }
  return null;
}

export function ticketCheckSource(item: InstructionCase) {
  return item.assertions.find(isTicketCheckAssertion)?.correlation?.match(/^case:(.+)$/)?.[1]?.trim();
}

export function dynamicLink(item: InstructionCase): string | undefined {
  const dyn = item.actions.find(action => action.type === "dynamicWorkflow");
  if (!dyn || dyn.ticketId) return undefined;
  if (!isDynamicWorkflowDependent(dyn.steps, dyn.sourceCaseKey)) return undefined;
  return dyn.sourceCaseKey?.trim() || undefined;
}

export function bindDynamicTicket(item: InstructionCase, id: number, requesterName?: string): InstructionCase | undefined {
  const dyn = item.actions.find(action => action.type === "dynamicWorkflow");
  if (!dyn || dyn.ticketId || !Number.isSafeInteger(id) || id < 1) return undefined;
  return {
    ...item,
    actions: item.actions.map(action =>
      action === dyn
        ? {
          ...dyn,
          ticketId: String(id),
          params: {
            ...dyn.params,
            ...(!dyn.params["requester name"] && requesterName?.trim()
              ? { "requester name": requesterName.trim() }
              : {}),
          },
        }
        : action,
    ),
  };
}

type SocialAction = Extract<InstructionCase["actions"][number], { type: "socialTicket" }>;

export function socialLink(item: InstructionCase, items: readonly InstructionCase[]): string | undefined {
  const check = item.actions.find(action => action.type === "socialTicket");
  if (!check || check.operation !== "Find social ticket" || check.data["ticket id"] || check.data["dedicated ticket"] === "yes") return;
  const explicit = check.data["social source case"]?.trim();
  if (explicit) return explicit;
  if (!check.searchUrl.includes("{{QA_RUN_ID}}")) return;
  const matches = items.filter(source => source.actions.some(action => action.type === "socialTicket"
    && (action.operation === "Send Messenger message" || action.operation === "Post Facebook comment")
    && action.searchUrl === check.searchUrl && action.message === check.message && action.data.platform === check.data.platform));
  if (matches.length === 1) return matches[0]!.testCaseId;
}

export function bindSocialTicket(item: InstructionCase, source: SocialAction, id: number, requesterName?: string): InstructionCase | undefined {
  const check = item.actions.find(action => action.type === "socialTicket");
  if (!check || check.operation !== "Find social ticket" || !Number.isSafeInteger(id) || id < 1
    || (source.operation !== "Send Messenger message" && source.operation !== "Post Facebook comment")
    || !item.assertions.length
    || check.data["ticket id"] || check.data["dedicated ticket"] === "yes"
    || source.message !== check.message || source.searchUrl !== check.searchUrl || source.data.platform !== check.data.platform
    || !item.assertions.every(a => a.type === "socialCheck" && ["Brand", "Form", "Requester", "Group", "Channel", "View", "Skills", "Assignment", "SLA"].includes(a.check))) return;
  return { ...item, actions: item.actions.map(action => action === check
    ? {
      ...check,
      data: {
        ...check.data,
        "ticket id": String(id),
        ...(!check.data["requester name"] && requesterName?.trim() ? { "requester name": requesterName.trim() } : {}),
      },
    } : action) };
}

/**
 * Stably runs linked form submissions and Instagram senders before their
 * verification cases, regardless of the selected worksheet order.
 */
export function orderCasesBySubmissionDependency(
  items: readonly InstructionCase[],
  caseValidation?: ReadonlyMap<string, QaCaseContent>,
  instagramSendCases?: ReadonlyMap<string, string>,
): InstructionCase[] {
  const byId = new Map<string, InstructionCase | null>();
  for (const item of items) {
    const id = item.testCaseId.trim().toLowerCase();
    byId.set(id, byId.has(id) ? null : item);
  }

  const ordered: InstructionCase[] = [];
  const visited = new Set<string>();
  const visiting = new Set<string>();

  const visit = (item: InstructionCase) => {
    const key = sourceKey(item);
    if (visited.has(key) || visiting.has(key)) return;
    visiting.add(key);

    const instagramCheck = item.actions.find(action => action.type === "openInstagramDmInZendesk");
    const depId = instagramSendCases?.get(key) ?? ticketCheckSource(item) ?? dynamicLink(item) ?? socialLink(item, items) ?? instagramCheck?.sendCaseId ?? parseSubmissionCaseDependency(
      caseValidation?.get(item.testCaseId),
      item,
    );
    if (depId) {
      const depItem = byId.get(depId.trim().toLowerCase());
      if (depItem) {
        visit(depItem);
      }
    }
    const replyCheck = item.actions.find(action => action.type === "verifyLinkedInstagramReply" || action.type === "verifyLinkedInstagramClosed");
    if (replyCheck) {
      const replyCase = byId.get(replyCheck.replyCaseId.trim().toLowerCase());
      if (replyCase) visit(replyCase);
    }
    if (instagramCheck && item.actions.some(action => action.type === "submitInstagramFcrReply" || action.type === "submitZendeskTicket")) {
      for (const candidate of items) {
        if (candidate === item || candidate.actions.some(action => action.type === "submitInstagramFcrReply" || action.type === "submitZendeskTicket")) continue;
        if (candidate.actions.some(action => action.type === "openInstagramDmInZendesk"
          && action.interaction === "comment" && action.sendCaseId.toLowerCase() === instagramCheck.sendCaseId.toLowerCase())) visit(candidate);
      }
    }

    visiting.delete(key);
    visited.add(key);
    ordered.push(item);
  };

  for (const item of items) {
    visit(item);
  }
  return ordered;
}

export function replaceRuntimeChainingTokens(
  value: string,
  vars: RuntimeChainingVars,
): string {
  let out = value.replace(/\{\{\s*QA_RUN_ID\s*\}\}/gi, vars.runId);
  if (vars.ticketId !== undefined) {
    out = out.replace(/\{\{\s*QA_TICKET_ID\s*\}\}/gi, vars.ticketId);
  }
  if (vars.ticketSubject !== undefined) {
    out = out.replace(/\{\{\s*QA_TICKET_SUBJECT\s*\}\}/gi, vars.ticketSubject);
  }
  return out;
}

export function bindLinkedInstagramComment(item: InstructionCase, comment: string): InstructionCase {
  const copiedMessages = new Set<string>();
  const actions = item.actions.map(action => {
    if (action.type !== "openInstagramDmInZendesk" || action.interaction !== "comment") return action;
    copiedMessages.add(action.message);
    return { ...action, message: comment };
  });
  // Existing sheets can repeat the agent's old Message text in Expected Result.
  // The linked action now verifies the sender's comment inside the conversation.
  const assertions = item.assertions.filter(assertion =>
    !(assertion.type === "visible" && assertion.locator.strategy === "text" && copiedMessages.has(assertion.locator.value)),
  );
  return { ...item, actions, assertions };
}

export function substituteRuntimeTokensInCase(
  item: InstructionCase,
  vars: RuntimeChainingVars,
): InstructionCase {
  // Zendesk topic names reject punctuation. Keep the original run ID for
  // unrelated fields and cases that rely on it for correlation.
  const sub = (s: string) => replaceRuntimeChainingTokens(s,
    (item.testCaseId === "REG-S5-007" || item.testCaseId === "REG-S5-008") && isTopicExample(s)
      ? { ...vars, runId: vars.runId.replace(/[^a-z0-9]/gi, "") }
      : vars);

  const actions = item.actions.map((action) => {
    const next = { ...action } as Record<string, unknown>;
    if (action.type === "socialTicket") {
      next.searchUrl = sub(action.searchUrl);
      next.data = Object.fromEntries(Object.entries(action.data).map(([key, value]) => [key, sub(value)]));
    }
    if (action.type === "dynamicWorkflow") {
      if (action.reference) next.reference = sub(action.reference);
      if (action.message) next.message = sub(action.message);
      if (action.customerUrl) next.customerUrl = sub(action.customerUrl);
      next.params = Object.fromEntries(Object.entries(action.params).map(([key, value]) => [key, sub(value)]));
      next.steps = action.steps.map(step => {
        const s = { ...step } as Record<string, unknown>;
        if (typeof s.text === "string") s.text = sub(s.text);
        if (typeof s.destinationUrl === "string") s.destinationUrl = sub(s.destinationUrl);
        if (typeof s.subject === "string") s.subject = sub(s.subject);
        if (typeof s.value === "string") s.value = sub(s.value);
        if (typeof s.url === "string") s.url = sub(s.url);
        if (typeof s.expectedText === "string") s.expectedText = sub(s.expectedText);
        if (typeof s.comment === "string") s.comment = sub(s.comment);
        return s;
      });
    }
    if (typeof next.url === "string") next.url = sub(next.url);
    if (typeof next.value === "string") next.value = sub(next.value);
    if (typeof next.to === "string") next.to = sub(next.to);
    if (typeof next.subject === "string") next.subject = sub(next.subject);
    if (typeof next.body === "string") next.body = sub(next.body);
    if (typeof next.message === "string") next.message = sub(next.message);
    if (typeof next.expectedText === "string") next.expectedText = sub(next.expectedText);
    if (next.locator && typeof next.locator === "object") {
      const loc = { ...(next.locator as Record<string, unknown>) };
      if (typeof loc.value === "string") loc.value = sub(loc.value);
      if (typeof loc.name === "string") loc.name = sub(loc.name);
      if (typeof loc.rowText === "string") loc.rowText = sub(loc.rowText);
      next.locator = loc;
    }
    return next as InstructionCase["actions"][number];
  });

  const assertions = item.assertions.map((assertion) => {
    const next = { ...assertion } as Record<string, unknown>;
    if (typeof next.expected === "string") next.expected = sub(next.expected);
    if (typeof next.expectedText === "string") next.expectedText = sub(next.expectedText);
    if (typeof next.resource === "string") next.resource = sub(next.resource);
    if (typeof next.correlation === "string") next.correlation = sub(next.correlation);
    if (next.locator && typeof next.locator === "object") {
      const loc = { ...(next.locator as Record<string, unknown>) };
      if (typeof loc.value === "string") loc.value = sub(loc.value);
      if (typeof loc.name === "string") loc.name = sub(loc.name);
      if (typeof loc.rowText === "string") loc.rowText = sub(loc.rowText);
      next.locator = loc;
    }
    return next as InstructionCase["assertions"][number];
  });

  return {
    ...item,
    actions,
    assertions,
  };
}

function resolveZendeskApiOrigin(
  item: InstructionCase,
  origins: ReadonlySet<string>,
  envSubdomain?: string,
): string | null {
  for (const action of item.actions) {
    if (action.type === "navigate" && typeof action.url === "string" && isZendeskHost(action.url)) {
      try {
        const parsed = new URL(action.url);
        if (origins.has(parsed.origin)) return parsed.origin;
      } catch {
        // ignore
      }
    }
  }
  if (envSubdomain?.trim()) {
    const candidate = `https://${envSubdomain.trim().toLowerCase()}.zendesk.com`;
    if (origins.has(candidate)) return candidate;
  }
  for (const origin of origins) {
    if (isZendeskHost(origin)) return origin;
  }
  return null;
}

async function fetchJsonWithAuth(
  url: string,
  headers: Record<string, string>,
  timeoutMs = 8000,
): Promise<{ ok: boolean; status: number; bodyText: string; data: unknown; unauthorized: boolean }> {
  try {
    const res = await fetch(url, {
      method: "GET",
      headers: { Accept: "application/json", ...headers },
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (res.status === 401 || res.status === 403 || (res.status >= 300 && res.status < 400)) {
      return { ok: false, status: res.status, bodyText: "", data: null, unauthorized: true };
    }
    const bodyText = await res.text();
    try {
      const data: unknown = JSON.parse(bodyText);
      return {
        ok: res.status >= 200 && res.status < 300,
        status: res.status,
        bodyText,
        data,
        unauthorized: false,
      };
    } catch {
      return {
        ok: false,
        status: res.status,
        bodyText,
        data: null,
        unauthorized: /<!doctype html|<html/i.test(bodyText),
      };
    }
  } catch {
    return { ok: false, status: 0, bodyText: "", data: null, unauthorized: false };
  }
}

/**
 * Resolves the exact Zendesk ticket created by a linked submission case in the
 * same run (matching by captured ticket ID or unique run subject), fetches its
 * full API JSON record, and returns the values needed to bind `{{QA_TICKET_ID}}`
 * and `{{QA_TICKET_SUBJECT}}`.
 */
export async function resolveLinkedSubmittedTicket(params: {
  item: InstructionCase;
  linked: LinkedSubmissionRecord;
  origins: ReadonlySet<string>;
  zendeskOAuthToken?: string | undefined;
  storageStatePath?: string | undefined;
  envSubdomain?: string | undefined;
}): Promise<ResolvedLinkedTicket | LinkedTicketError> {
  const { item, linked, origins, zendeskOAuthToken, storageStatePath, envSubdomain } = params;

  if (!linked.passed) {
    return {
      ok: false,
      reason: `Linked submission case "${linked.caseId}" did not pass in this run.`,
    };
  }

  const apiOrigin = resolveZendeskApiOrigin(item, origins, envSubdomain);
  if (!apiOrigin) {
    return {
      ok: false,
      reason: "Unable to determine an approved Zendesk origin for linked ticket lookup.",
    };
  }

  const targetHost = new URL(apiOrigin).hostname;
  const { cookieHeader } = await readZendeskCookiesFromStorageState(storageStatePath, targetHost);
  const authCandidates: Array<Record<string, string>> = [];
  if (zendeskOAuthToken?.trim()) {
    authCandidates.push({ Authorization: `Bearer ${zendeskOAuthToken.trim()}` });
  }
  if (cookieHeader) {
    authCandidates.push({ Cookie: cookieHeader });
  }
  if (authCandidates.length === 0) {
    return {
      ok: false,
      reason: `Zendesk OAuth or Zendesk Account Sign-In for ${targetHost} is required to correlate the ticket submitted by "${linked.caseId}".`,
    };
  }

  const captured = linked.captured;
  const expectedSubject = captured?.submittedSubject?.trim() || null;
  let ticketId = captured?.ticketId ?? null;
  let activeHeaders = authCandidates[0]!;

  // Pick a working auth candidate if more than one is configured
  for (const candidate of authCandidates) {
    const probe = await fetchJsonWithAuth(`${apiOrigin}/api/v2/users/me.json`, candidate, 6000);
    if (probe.ok && probe.data && typeof probe.data === "object") {
      const user = (probe.data as { user?: Record<string, unknown> }).user;
      if (user && user.id !== null && user.id !== undefined && user.role !== "anonymous") {
        activeHeaders = candidate;
        break;
      }
    }
  }

  // Correlate by unique submitted subject (containing {{QA_RUN_ID}}) if ticketId wasn't directly returned
  if (!ticketId) {
    if (!expectedSubject) {
      return {
        ok: false,
        reason: `Linked submission case "${linked.caseId}" did not capture a Ticket ID or submitted Subject to correlate.`,
      };
    }

    const wantedLower = expectedSubject.toLowerCase();
    const minCreatedMs = (captured?.attemptStartedAtMs ?? Date.now()) - 120_000;

    for (let poll = 0; poll < 6; poll += 1) {
      if (poll > 0) {
        await new Promise<void>((resolve) => setTimeout(resolve, 2000));
      }
      const listRes = await fetchJsonWithAuth(
        `${apiOrigin}/api/v2/tickets.json?sort_by=id&sort_order=desc&per_page=15`,
        activeHeaders,
      );
      if (listRes.unauthorized) {
        return {
          ok: false,
          reason: `Zendesk API on ${targetHost} rejected authentication (HTTP ${listRes.status}). Reconnect OAuth or sign in to Zendesk and retry.`,
        };
      }
      if (!listRes.ok || !listRes.data || typeof listRes.data !== "object") continue;
      const tickets = (listRes.data as { tickets?: unknown }).tickets;
      if (!Array.isArray(tickets)) continue;

      for (const rawTicket of tickets) {
        if (!rawTicket || typeof rawTicket !== "object") continue;
        const t = rawTicket as Record<string, unknown>;
        const id = t.id;
        if (typeof id !== "number" && typeof id !== "string") continue;
        const createdAt = typeof t.created_at === "string" ? Date.parse(t.created_at) : NaN;
        if (!Number.isNaN(createdAt) && createdAt < minCreatedMs) continue;
        const subj = typeof t.subject === "string" ? t.subject.trim().toLowerCase() : "";
        if (subj === wantedLower || subj.includes(wantedLower)) {
          ticketId = String(id);
          break;
        }
      }
      if (ticketId) break;
    }
  }

  if (!ticketId) {
    return {
      ok: false,
      reason: `Could not locate the submitted Zendesk ticket from "${linked.caseId}" matching subject "${expectedSubject ?? ""}".`,
    };
  }

  const ticketUrl = `${apiOrigin}/api/v2/tickets/${encodeURIComponent(ticketId)}.json?include=slas`;
  const ticketRes = await fetchJsonWithAuth(ticketUrl, activeHeaders);
  if (ticketRes.unauthorized) {
    return {
      ok: false,
      reason: `Zendesk API on ${targetHost} rejected authentication while reading Ticket #${ticketId}.`,
    };
  }
  if (!ticketRes.ok || !ticketRes.data || typeof ticketRes.data !== "object") {
    return {
      ok: false,
      reason: `Unable to fetch Ticket #${ticketId} from ${targetHost} (HTTP ${ticketRes.status}).`,
    };
  }

  const ticketObj = (ticketRes.data as { ticket?: Record<string, unknown> }).ticket;
  const resolvedSubject =
    (typeof ticketObj?.subject === "string" && ticketObj.subject.trim())
    || expectedSubject
    || "";

  return {
    ok: true,
    ticketId,
    ticketSubject: resolvedSubject,
    cachedResponse: {
      url: ticketUrl,
      status: ticketRes.status,
      bodyText: ticketRes.bodyText,
    },
  };
}
