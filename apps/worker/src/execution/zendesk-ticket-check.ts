import { setTimeout as delay } from "node:timers/promises";
import type { Locator, Page } from "playwright";
import type { PlannedAction, PlannedAssertion } from "../conversion/types/conversion.types.js";
import { ticketCheckFields, ticketCheckResource } from "../conversion/utils/zendesk-ticket-check.js";
import { assertApprovedUrl, type Observation } from "./browser.js";
import { readZendeskCookiesFromStorageState } from "./api-validation.js";
import { isZendeskSignInRedirectUrl } from "./oauth.js";
import type { RunnerOptions } from "./runner.js";
import { SubmittedTicketLookupError } from "./zendesk-api.js";

type RecordData = Record<string, unknown>;
type TicketCheck = Extract<PlannedAssertion, { type: "external" }>;

export interface ResolvedView {
  id: number;
  title: string;
}

const VIEW_TABLE_SELECTOR = '#views_views-ticket-table, [data-test-id="views_views-ticket-table"], table[data-garden-id="tables.table"], [role="grid"], table';
const VIEW_EMPTY_TEXT = /\b(?:0\s+tickets|no\s+tickets|your\s+view\s+is\s+empty|no\s+results)\b/i;
const NEXT_PAGE_SELECTOR = [
  'button[aria-label*="Next" i]:not([disabled])',
  'a[aria-label*="Next" i]:not([aria-disabled="true"])',
  '[data-test-id*="pagination-next"]:not([disabled])',
  '[data-garden-id="pagination.next"]:not([disabled])',
].join(", ");
const REFRESH_VIEW_SELECTOR = 'button[data-test-id="views_views-list_header-refresh"]:not([disabled]), button[aria-label*="Refresh" i]:not([disabled])';

export function isTicketCheckAssertion(assertion: PlannedAssertion): assertion is TicketCheck & { resource: typeof ticketCheckResource } {
  return assertion.type === "external" && assertion.target === "zendesk_api" && assertion.resource === ticketCheckResource;
}

export function ticketCheckPreflight(actions: PlannedAction[], assertions: PlannedAssertion[], options: RunnerOptions) {
  const nav = actions[0];
  const check = assertions[0];
  if (actions.length !== 1 || nav?.type !== "navigate" || assertions.length !== 1 || !check || !isTicketCheckAssertion(check)) {
    return "A Zendesk ticket check requires one navigation and one read-only assertion.";
  }
  const url = URL.parse(nav.url);
  if (!url) return "Enter a valid Zendesk workspace URL.";
  const view = /^view(?::[1-9]\d*)?$/.test(check.field ?? "");
  const allowedPaths = view ? [url.origin + "/agent/"] : [url.origin + "/agent/", url.origin + "/api/v2/users/me.json"];
  if (!/^https:\/\/[a-z0-9-]+\.zendesk\.com$/.test(url.origin) || !allowedPaths.includes(url.href)
    || (options.zendeskSubdomain && url.hostname !== options.zendeskSubdomain.toLowerCase() + ".zendesk.com")) {
    return "Use the approved Zendesk account for this ticket check.";
  }
  if (!check.expected?.trim() || check.operation !== "equals" || !/^(?:ticket:[1-9]\d*|case:.+)$/.test(check.correlation ?? "")
    || (!view && !ticketCheckFields.some(field => field === check.field))) {
    return "Provide a supported Zendesk ticket check and one ticket ID or source case.";
  }
  if (!options.storageState && (view || url.href === url.origin + "/agent/" || !options.zendeskOAuthToken)) {
    return "Connect the Zendesk agent account for this ticket check.";
  }
  return null;
}

function requireValue(value: unknown, message: string): asserts value {
  if (!value) throw new SubmittedTicketLookupError(message);
}

export async function zendeskClient(page: Page, origin: string, options: RunnerOptions, useAgent = false, isolateSession = false) {
  assertApprovedUrl(origin, options.origins);
  const headers: Record<string, string> = { Accept: "application/json" };
  if (!useAgent && options.zendeskOAuthToken) {
    headers.Authorization = "Bearer " + options.zendeskOAuthToken;
  } else {
    const { cookieHeader } = await readZendeskCookiesFromStorageState(options.storageState, new URL(origin).hostname);
    requireValue(cookieHeader, "The saved Zendesk session has no valid cookies for this account.");
    headers.Cookie = cookieHeader;
  }
  // When running 2 agents simultaneously in a real browser, use Node fetch so Agent A and Agent B
  // never collide in Playwright's shared page.request cookie jar (while keeping mocked page.request in unit tests).
  const useIsolatedFetch = isolateSession && Boolean(typeof page.context === "function" && page.context()?.browser?.());
  const doRequest = async (method: "GET" | "PUT", url: string, reqHeaders: Record<string, string>, body?: unknown): Promise<{ ok: boolean; status: number; data: unknown }> => {
    if (useIsolatedFetch) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), options.timeout);
      const onOuterAbort = () => controller.abort();
      options.signal?.addEventListener("abort", onOuterAbort, { once: true });
      try {
        const res = await fetch(url, {
          method,
          headers: reqHeaders,
          ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
          redirect: "manual",
          signal: controller.signal,
        });
        const data = res.ok ? await res.json().catch(() => null) : null;
        return { ok: res.ok, status: res.status, data };
      } finally {
        clearTimeout(timer);
        options.signal?.removeEventListener("abort", onOuterAbort);
      }
    }
    const request = { headers: reqHeaders, maxRedirects: 0, timeout: options.timeout };
    const response = method === "GET"
      ? await page.request.get(url, request)
      : await page.request.put(url, { ...request, data: body });
    try {
      let data: unknown = null;
      if (response.ok()) {
        try {
          data = await response.json();
        } catch {
          data = null;
        }
      }
      return {
        ok: response.ok(),
        status: typeof response.status === "function" ? response.status() : (response.ok() ? 200 : 500),
        data,
      };
    } finally {
      await response.dispose();
    }
  };
  let csrfToken: string | undefined;
  return async (path: string, statusId?: number) => {
    options.signal?.throwIfAborted();
    const target = new URL(path, origin);
    requireValue(target.origin === origin && !target.username && !target.password && target.pathname.startsWith("/api/v2/"), "Invalid Zendesk request.");
    const availability = target.pathname.startsWith("/api/v2/agent_availabilities/");
    if (statusId !== undefined) {
      requireValue(useAgent && target.pathname === "/api/v2/agent_availabilities/agent_statuses/agents/me"
        && Number.isSafeInteger(statusId) && statusId > 0, "Only the signed-in agent's availability can be changed.");
      if (!csrfToken && headers.Cookie) {
        const meRes = await doRequest("GET", new URL("/api/v2/users/me.json", origin).href, headers);
        if (meRes.ok) {
          const meData = meRes.data as { user?: { authenticity_token?: unknown } } | null;
          if (typeof meData?.user?.authenticity_token === "string" && meData.user.authenticity_token.trim()) {
            csrfToken = meData.user.authenticity_token.trim();
          }
        }
      }
    }
    const reqHeaders: Record<string, string> = {
      ...headers,
      ...(availability ? { "Zendesk-Api-Version": "2023-02-01" } : {}),
      ...(statusId !== undefined ? { "Content-Type": "application/json", ...(csrfToken ? { "X-CSRF-Token": csrfToken } : {}) } : {}),
    };
    const res = statusId === undefined
      ? await doRequest("GET", target.href, reqHeaders)
      : await doRequest("PUT", target.href, reqHeaders, { id: statusId });
    if (!res.ok) throw new SubmittedTicketLookupError("Zendesk returned HTTP " + res.status + " during ticket verification.");
    requireValue(res.data && typeof res.data === "object", "Zendesk returned an invalid response.");
    return res.data as RecordData;
  };
}

type Client = Awaited<ReturnType<typeof zendeskClient>>;

export async function verifyTicketCreatedSince(get: Client, id: string, sentAfterMs: number): Promise<Observation> {
  const result = await get(`/api/v2/tickets/${id}.json`);
  const ticket = result.ticket as RecordData | undefined;
  const createdAt = typeof ticket?.created_at === "string" ? Date.parse(ticket.created_at) : NaN;
  requireValue(String(ticket?.id) === id && Number.isFinite(createdAt), `Zendesk did not return a verified creation time for ticket #${id}.`);
  // Zendesk's creation timestamps are reported to the second.
  const fresh = createdAt >= Math.floor(sentAfterMs / 1000) * 1000;
  return {
    passed: fresh,
    detail: fresh
      ? `Zendesk ticket #${id} was created for this run at ${new Date(createdAt).toISOString()}.`
      : `DM delivered to existing ticket #${id}, created at ${new Date(createdAt).toISOString()} before the linked send.`,
  };
}

async function* pages(get: Client, path: string, key: "views" | "tickets") {
  const seen = new Set<string>();
  let next = path;
  while (next) {
    requireValue(!seen.has(next) && seen.size < 100, "Zendesk pagination did not complete. The result is inconclusive.");
    seen.add(next);
    const result = await get(next);
    const rows = result[key];
    requireValue(Array.isArray(rows), "Zendesk did not return the expected " + key + " list.");
    yield rows as RecordData[];
    const meta = result.meta as RecordData | undefined;
    const links = result.links as RecordData | undefined;
    const link = meta?.has_more === false ? null : links?.next ?? result.next_page;
    requireValue(!meta?.has_more || typeof link === "string", "Zendesk indicated more results without a next page.");
    next = typeof link === "string" ? link : "";
  }
}

function viewPath(title: string) {
  return title.split("::").map(part => part.trim()).join("::");
}

type ViewResolution =
  | { kind: "single"; view: ResolvedView }
  | { kind: "folder"; folder: string; children: ResolvedView[] };

async function resolveViewCandidates(get: Client, name: string, configuredId?: string): Promise<ViewResolution> {
  const requested = viewPath(name);
  const matches = new Map<number, string>();
  const children = new Map<number, string>();
  function consider(view: RecordData) {
    if (view.active === false || typeof view.title !== "string" || !Number.isSafeInteger(view.id) || Number(view.id) < 1) return;
    const title = viewPath(view.title);
    if (title === requested || title.endsWith("::" + requested)) matches.set(Number(view.id), title);
    else if (title.startsWith(requested + "::")) children.set(Number(view.id), title);
  }
  if (configuredId) {
    requireValue(/^[1-9]\d*$/.test(configuredId), "Enter a valid View ID.");
    const view = (await get("/api/v2/views/" + configuredId + ".json")).view as RecordData | undefined;
    if (view) consider(view);
    const id = Number(configuredId);
    const title = matches.get(id) ?? children.get(id);
    requireValue(title, "The configured View ID does not match an active view named " + name + " or a view inside that folder.");
    return { kind: "single", view: { id, title } };
  }
  for await (const views of pages(get, "/api/v2/views/active.json", "views")) {
    for (const view of views) consider(view);
  }
  if (!matches.size && children.size) {
    return {
      kind: "folder",
      folder: requested,
      children: [...children].map(([id, title]) => ({ id, title })),
    };
  }
  requireValue(matches.size, "No active view named " + name + " is available to this Zendesk agent. Check the view name and agent access.");
  requireValue(matches.size === 1, "Multiple active views match " + name + ". Set View ID in Test Data.");
  const [id, title] = [...matches][0]!;
  return { kind: "single", view: { id, title } };
}

export async function resolveViewId(get: Client, name: string, configuredId?: string) {
  const resolved = await resolveViewCandidates(get, name, configuredId);
  if (resolved.kind === "folder") {
    const examples = resolved.children.slice(0, 3).map(({ id, title }) => title + " (#" + id + ")").join(", ");
    throw new SubmittedTicketLookupError(name + " is a Zendesk folder. Set View ID in Test Data for the specific view to check. "
      + "Views in this folder include " + examples + ".");
  }
  return resolved.view.id;
}

export async function ticketInView(get: Client, viewId: number, id: number) {
  for await (const tickets of pages(get, "/api/v2/views/" + viewId + "/tickets.json?page%5Bsize%5D=100", "tickets")) {
    if (tickets.some(ticket => ticket.id === id)) return true;
  }
  return false;
}

function rankFolderViews(children: readonly ResolvedView[], ticket?: RecordData): ResolvedView[] {
  const status = typeof ticket?.status === "string" ? ticket.status.toLowerCase() : "";
  const channel = typeof (ticket?.via as RecordData | undefined)?.channel === "string"
    ? String((ticket?.via as RecordData).channel).toLowerCase()
    : "";
  const isMessaging = ticket?.from_messaging_channel === true || channel.includes("messenger") || channel.includes("instagram") || channel.includes("whatsapp") || channel.includes("sunshine");
  const isSocial = isMessaging || channel === "facebook" || channel === "twitter";
  const isComment = channel === "facebook" && !isMessaging;

  const score = (title: string) => {
    const lower = title.toLowerCase();
    let points = 0;
    if (status && new RegExp("\\b" + status.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\b").test(lower)) points += 4;
    if (isComment && /\b(?:comment|post)\b/.test(lower)) points += 4;
    if (isMessaging && /\b(?:dm|message|messaging|messenger|chat)\b/.test(lower)) points += 4;
    if (isSocial && /\bsocial\b/.test(lower)) points += 2;
    if (channel === "email" && /\bemail\b/.test(lower)) points += 3;
    return points;
  };
  return [...children].sort((a, b) => score(b.title) - score(a.title));
}

export async function findMatchingViewForTicket(
  get: Client,
  name: string,
  ticketId: number,
  configuredId?: string,
  signal?: AbortSignal,
): Promise<{ view: ResolvedView; matchedInFolder: boolean; folderChildren?: ResolvedView[] }> {
  const resolved = await resolveViewCandidates(get, name, configuredId);
  if (resolved.kind === "single") {
    return { view: resolved.view, matchedInFolder: false };
  }
  let ticket: RecordData | undefined;
  try {
    ticket = (await get("/api/v2/tickets/" + ticketId + ".json")).ticket as RecordData | undefined;
  } catch {
    ticket = undefined;
  }
  const ordered = rankFolderViews(resolved.children, ticket);
  for (let attempt = 0; attempt < 2; attempt++) {
    for (const candidate of ordered) {
      signal?.throwIfAborted();
      if (await ticketInView(get, candidate.id, ticketId)) {
        return { view: candidate, matchedInFolder: true, folderChildren: ordered };
      }
    }
    if (attempt === 0) await delay(2000, undefined, { signal });
  }
  return { view: ordered[0]!, matchedInFolder: false, folderChildren: ordered };
}

async function openViewsSidebar(page: Page, origin: string, timeout: number, signal?: AbortSignal) {
  const deadline = Date.now() + timeout;
  const remaining = () => Math.max(1, deadline - Date.now());
  const viewsControl = page.getByRole("link", { name: "Views", exact: true })
    .or(page.getByRole("button", { name: "Views", exact: true }))
    .filter({ visible: true });

  const isOnFilters = () => {
    const parsed = URL.parse(page.url());
    return Boolean(parsed && parsed.origin === origin && parsed.pathname.startsWith("/agent/filters"));
  };

  // Wait for Zendesk Agent Workspace shell to finish booting (avoid capturing a blank SPA shell).
  while (Date.now() < deadline) {
    signal?.throwIfAborted();
    if (isZendeskSignInRedirectUrl(page.url())) {
      throw new SubmittedTicketLookupError("Zendesk redirected to sign-in. Reconnect the Zendesk agent account before retrying.");
    }
    if (isOnFilters() && await page.locator(VIEW_TABLE_SELECTOR).first().isVisible().catch(() => false)) {
      return;
    }
    if (await viewsControl.first().isVisible().catch(() => false)) {
      if (!isOnFilters()) {
        await viewsControl.first().click({ timeout: remaining() });
      }
      return;
    }
    await delay(Math.min(200, remaining()), undefined, { signal });
  }
  throw new SubmittedTicketLookupError("Zendesk Agent Workspace Views navigation did not load in time.");
}

async function waitForViewTableReady(page: Page, timeout: number, signal?: AbortSignal) {
  const deadline = Date.now() + timeout;
  const remaining = () => Math.max(1, deadline - Date.now());
  const table = page.locator(VIEW_TABLE_SELECTOR).first();
  const empty = page.getByText(VIEW_EMPTY_TEXT).filter({ visible: true }).first();
  await table.or(empty).first().waitFor({ state: "visible", timeout: remaining() }).catch(() => undefined);
  const rows = page.locator('tr[aria-describedby^="generic-table-row-"], a[href^="/agent/tickets/"], tbody tr, [role="row"]:not([aria-rowindex="1"])');
  const rowWait = Math.min(5000, remaining());
  if (rowWait > 0) {
    await rows.first().or(empty).first().waitFor({ state: "visible", timeout: rowWait }).catch(() => undefined);
  }
  // Brief settle if a Zendesk progress bar is still active.
  const spinner = page.locator('[role="progressbar"]:visible').first();
  if (await spinner.isVisible().catch(() => false)) {
    await spinner.waitFor({ state: "hidden", timeout: Math.min(3000, remaining()) }).catch(() => undefined);
  }
  signal?.throwIfAborted();
}

export async function openView(page: Page, name: string, id: number, origin: string, timeout: number, signal?: AbortSignal) {
  const deadline = Date.now() + timeout;
  const remaining = () => Math.max(1, deadline - Date.now());
  const expectedPath = "/agent/filters/" + id;
  const atTarget = () => {
    const parsed = URL.parse(page.url());
    return Boolean(parsed && parsed.origin === origin && parsed.pathname.replace(/\/$/, "") === expectedPath);
  };

  await openViewsSidebar(page, origin, remaining(), signal);

  if (!atTarget()) {
    const link = page.locator(`a[href$="${expectedPath}"], a[href*="${expectedPath}?"], [data-view-id="${id}"]`).filter({ visible: true });
    const parts = name.split("::").map(part => part.trim()).filter(Boolean);
    const leafName = parts.at(-1) ?? name;
    const leaf = page.getByText(leafName, { exact: true })
      .and(page.locator(':visible:not(h1):not(h2):not(h3):not(h4):not([role="heading"])'));

    let clickedSidebar = false;
    try {
      for (const folder of parts.slice(0, -1)) {
        signal?.throwIfAborted();
        if (await link.count() === 1) break;
        const label = page.getByText(folder, { exact: true }).filter({ visible: true }).first();
        await label.or(link.first()).first().waitFor({ state: "visible", timeout: Math.min(4000, remaining()) }).catch(() => undefined);
        if (await link.count() === 1) break;
        if (await label.count() === 0) continue;
        const toggle = label.locator("xpath=ancestor-or-self::*[@aria-expanded][1]");
        if (await toggle.count() === 1) {
          if (await toggle.getAttribute("aria-expanded") !== "true") {
            await toggle.click({ timeout: Math.min(4000, remaining()) });
          }
        } else {
          await label.click({ timeout: Math.min(4000, remaining()) });
        }
      }

      if (await link.count() === 0 && await leaf.count() === 0) {
        const more = page.getByRole("button", { name: /^more$/i })
          .or(page.getByRole("link", { name: /^more$/i }))
          .filter({ visible: true });
        if (await more.count() === 1) {
          await more.click({ timeout: Math.min(3000, remaining()) });
        }
      }

      await link.first().or(leaf.first()).first().waitFor({ state: "visible", timeout: Math.min(4000, remaining()) }).catch(() => undefined);
      if (await link.count() === 1) {
        await link.click({ timeout: Math.min(4000, remaining()) });
        clickedSidebar = true;
      } else if (await leaf.count() === 1) {
        await leaf.click({ timeout: Math.min(4000, remaining()) });
        clickedSidebar = true;
      }
      if (clickedSidebar) {
        await page.waitForURL(current => current.origin === origin && current.pathname.replace(/\/$/, "") === expectedPath, {
          timeout: Math.min(8000, remaining()),
        });
      }
    } catch {
      clickedSidebar = false;
    }

    if (!atTarget()) {
      // Fallback when Zendesk virtualizes/truncates a long Views sidebar list: open the exact Agent Workspace view directly.
      await page.goto(origin + expectedPath, { waitUntil: "domcontentloaded", timeout: remaining() });
      if (!atTarget()) {
        throw new SubmittedTicketLookupError("Could not open " + name + " through Views in Zendesk Agent Workspace. Verify this agent's access and the view name.");
      }
    }
  }

  await waitForViewTableReady(page, remaining(), signal);
}

async function locateTicketRowInCurrentViewPage(page: Page, ticketId: number): Promise<Locator | null> {
  const direct = page.locator([
    `tr[aria-describedby="generic-table-row-${ticketId}"]`,
    `tr[data-ticket-id="${ticketId}"]`,
    `[role="row"][data-ticket-id="${ticketId}"]`,
    `a[href="/agent/tickets/${ticketId}"]`,
    `a[href^="/agent/tickets/${ticketId}?"]`,
    `a[href^="/agent/tickets/${ticketId}#"]`,
  ].join(", ")).filter({ visible: true });
  if (await direct.count() > 0) return direct.first();

  const tableRows = page.locator(`${VIEW_TABLE_SELECTOR}`).locator('tr, [role="row"]').filter({ visible: true });
  const matchedIndex = await tableRows.evaluateAll((rows, id) => {
    const hashPattern = new RegExp(`(^|[^\\d#])#\\s*${id}(?!\\d)`);
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i]!;
      const text = (row.textContent ?? "").trim();
      if (hashPattern.test(text)) return i;
      const cells = row.querySelectorAll('td, [role="gridcell"]');
      for (const cell of cells) {
        const cellText = (cell.textContent ?? "").trim();
        if (cellText === String(id) || cellText === `#${id}`) return i;
      }
    }
    return -1;
  }, ticketId).catch(() => -1);
  if (matchedIndex >= 0) return tableRows.nth(matchedIndex);
  return null;
}

async function viewPageSignature(page: Page): Promise<string> {
  return page.locator(VIEW_TABLE_SELECTOR).first().evaluate(table => (table.textContent ?? "").slice(0, 400)).catch(() => "");
}

async function findTicketInViewUi(page: Page, ticketId: number, timeout: number, signal?: AbortSignal): Promise<boolean> {
  const deadline = Date.now() + timeout;
  const remaining = () => Math.max(1, deadline - Date.now());

  const scanPages = async (): Promise<boolean> => {
    for (let pageNum = 0; pageNum < 10; pageNum++) {
      signal?.throwIfAborted();
      const row = await locateTicketRowInCurrentViewPage(page, ticketId);
      if (row) {
        await row.scrollIntoViewIfNeeded({ timeout: Math.min(2000, remaining()) }).catch(() => undefined);
        return true;
      }
      if (Date.now() >= deadline) return false;
      const next = page.locator(NEXT_PAGE_SELECTOR).filter({ visible: true }).first();
      if (await next.count() === 0) return false;
      const before = await viewPageSignature(page);
      try {
        await next.click({ timeout: Math.min(3000, remaining()) });
      } catch {
        return false;
      }
      const changeDeadline = Math.min(deadline, Date.now() + 4000);
      while (Date.now() < changeDeadline) {
        signal?.throwIfAborted();
        if (await viewPageSignature(page) !== before) break;
        await delay(150, undefined, { signal });
      }
      await waitForViewTableReady(page, Math.min(3000, remaining()), signal);
    }
    return false;
  };

  if (await scanPages()) return true;

  // Retry once via Zendesk View Refresh in case the view list had a short cache delay after ticket creation.
  if (Date.now() < deadline) {
    const refresh = page.locator(REFRESH_VIEW_SELECTOR).filter({ visible: true }).first();
    if (await refresh.count() > 0) {
      await refresh.click({ timeout: Math.min(3000, remaining()) }).catch(() => undefined);
      await delay(Math.min(1000, remaining()), undefined, { signal });
      await waitForViewTableReady(page, Math.min(5000, remaining()), signal);
      if (await scanPages()) return true;
    }
  }
  return false;
}

export async function openTicketInZendeskUi(page: Page, origin: string, ticketId: number, timeout: number, signal?: AbortSignal) {
  const target = origin + "/agent/tickets/" + ticketId;
  const parsed = URL.parse(page.url());
  if (!parsed || parsed.origin !== origin || parsed.pathname.replace(/\/$/, "") !== "/agent/tickets/" + ticketId) {
    await page.goto(target, { waitUntil: "domcontentloaded", timeout });
  }
  if (isZendeskSignInRedirectUrl(page.url())) {
    throw new SubmittedTicketLookupError("Zendesk redirected to sign-in. Reconnect the Zendesk agent account before retrying.");
  }
  const deadline = Date.now() + timeout;
  const remaining = () => Math.max(1, deadline - Date.now());
  const ready = page.locator([
    '[data-test-id="omni-header-via-label"]',
    '[data-test-id="ticket-pane-subject"]',
    '[data-test-id="ticket-fields-brand"]',
    'input[aria-label="Subject"]',
    '[data-test-id="header-tab-title"]',
  ].join(", ")).or(page.getByText(new RegExp(`#${ticketId}\\b`))).filter({ visible: true }).first();
  await ready.waitFor({ state: "visible", timeout: Math.min(12000, remaining()) }).catch(() => undefined);
  const settle = Math.min(500, remaining());
  if (settle > 0) await delay(settle, undefined, { signal });
  signal?.throwIfAborted();
}

export async function openTicketEventsInZendeskUi(page: Page, timeout: number, signal?: AbortSignal): Promise<boolean> {
  if (typeof page.locator !== "function" || typeof page.getByRole !== "function") return false;
  const deadline = Date.now() + Math.min(timeout, 8000);
  const remaining = () => Math.max(1, deadline - Date.now());
  try {
    const direct = page.locator([
      '[data-test-id="omni-log-events-toggle"]',
      '[data-test-id="ticket-events-button"]',
      'button[aria-label="Events" i]',
      'button[aria-label*="Show all events" i]',
      'button[data-garden-id="buttons.icon_button"][aria-label*="event" i]',
    ].join(", "))
      .or(page.getByRole("button", { name: /^(?:events|show all events|all events|event log)$/i }))
      .or(page.getByRole("tab", { name: /^(?:events|all events)$/i }))
      .filter({ visible: true })
      .first();

    let opened = false;
    if (await direct.isVisible({ timeout: Math.min(3000, remaining()) }).catch(() => false)) {
      const pressed = await direct.getAttribute("aria-pressed").catch(() => null);
      const selected = await direct.getAttribute("aria-selected").catch(() => null);
      if (pressed !== "true" && selected !== "true") {
        await direct.click({ timeout: remaining() });
      }
      opened = true;
    } else {
      const filterBtn = page.getByRole("button", { name: /^(?:conversation|all|filter conversation|view events)$/i })
        .filter({ visible: true })
        .first();
      if (await filterBtn.isVisible({ timeout: Math.min(2000, remaining()) }).catch(() => false)) {
        await filterBtn.click({ timeout: remaining() });
        const eventsItem = page.getByRole("menuitem", { name: /^(?:events|show all events|all events)$/i })
          .or(page.getByRole("option", { name: /^(?:events|show all events|all events)$/i }))
          .filter({ visible: true })
          .first();
        if (await eventsItem.isVisible({ timeout: Math.min(2000, remaining()) }).catch(() => false)) {
          await eventsItem.click({ timeout: remaining() });
          opened = true;
        }
      }
    }

    if (opened) {
      await page.getByText(/\b(?:Trigger|Schedule|Status Category|Ticket status)\b/i)
        .filter({ visible: true })
        .first()
        .waitFor({ state: "visible", timeout: Math.min(3000, remaining()) })
        .catch(() => undefined);
      const settle = Math.min(400, remaining());
      if (settle > 0) await delay(settle, undefined, { signal });
    }
    return opened;
  } catch {
    return false;
  }
}

export async function runTicketCheck(page: Page, check: TicketCheck, options: RunnerOptions, actions: PlannedAction[]): Promise<Observation> {
  const id = Number(check.correlation?.match(/^ticket:([1-9]\d*)$/)?.[1]);
  requireValue(Number.isSafeInteger(id) && id > 0, "A verified Zendesk ticket ID is required.");
  const origin = new URL(page.url()).origin;
  const nav = actions[0];
  requireValue(nav?.type === "navigate" && new URL(nav.url).origin === origin, "The browser left the selected Zendesk account.");
  requireValue(/^https:\/\/[a-z0-9-]+\.zendesk\.com$/.test(origin) && (!options.zendeskSubdomain || origin === "https://" + options.zendeskSubdomain.toLowerCase() + ".zendesk.com"), "The browser left the configured Zendesk account.");
  const field = check.field!;
  const expected = check.expected!;
  const view = field.split(":")[0] === "view";
  const get = await zendeskClient(page, origin, options, view);
  let passed: boolean;
  if (view) {
    const uiTimeout = Math.max(options.timeout, options.assertionTimeout);
    const configuredId = field.split(":")[1];
    // Wait for Zendesk Agent Workspace UI first so evidence always shows Zendesk UI (never a blank page).
    await openViewsSidebar(page, origin, uiTimeout, options.signal);
    const resolved = await findMatchingViewForTicket(get, expected, id, configuredId, options.signal);
    const selected = resolved.view;
    await openView(page, selected.title, selected.id, origin, uiTimeout, options.signal);
    const visibleInUi = await findTicketInViewUi(page, id, Math.min(uiTimeout, 15000), options.signal);
    if (visibleInUi) {
      return {
        passed: true,
        detail: "Zendesk ticket #" + id + " is visible in " + selected.title + " (view #" + selected.id + ") in Zendesk Agent Workspace.",
      };
    }
    if (resolved.folderChildren && !resolved.matchedInFolder) {
      const checked = resolved.folderChildren.slice(0, 3).map(v => v.title + " (#" + v.id + ")").join(", ");
      return {
        passed: false,
        detail: "Zendesk ticket #" + id + " was not found in any active view under " + expected + " in Zendesk Agent Workspace (checked " + checked + ").",
      };
    }
    return {
      passed: false,
      detail: "Zendesk ticket #" + id + " was not visible in " + selected.title + " (view #" + selected.id + ") in Zendesk Agent Workspace.",
    };
  }
  if (options.storageState && typeof page.goto === "function") {
    await openTicketInZendeskUi(page, origin, id, Math.max(options.timeout, options.assertionTimeout), options.signal);
  }
  const ticket = (await get("/api/v2/tickets/" + id + ".json")).ticket as RecordData | undefined;
  requireValue(ticket?.id === id, "Zendesk did not return the requested ticket.");
  const lookup = field === "brand" ? ["brand_id", "brands", "brand"] :
    field === "group" ? ["group_id", "groups", "group"] :
    field === "form" ? ["ticket_form_id", "ticket_forms", "ticket_form"] : undefined;
  let observed: unknown;
  if (lookup) {
    const [key, path, type] = lookup;
    const ref = ticket[key!];
    requireValue(Number.isSafeInteger(ref) && Number(ref) > 0, "The ticket has no " + field + " ID.");
    const result = (await get("/api/v2/" + path + "/" + ref + ".json"))[type!] as RecordData | undefined;
    requireValue(result?.id === ref, "Zendesk returned an unexpected " + field + " record.");
    observed = result?.name;
  } else {
    observed = field === "channel" ? (ticket.via as RecordData | undefined)?.channel : ticket[field];
  }
  passed = String(observed) === expected;
  return { passed, detail: "Zendesk ticket #" + id + " " + field + " expected " + expected + ", observed " + String(observed ?? "missing") + "." };
}
