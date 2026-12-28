import type { Page } from "playwright";
import type { PlannedAction, PlannedAssertion } from "../conversion/types/conversion.types.js";
import { ticketCheckFields, ticketCheckResource } from "../conversion/utils/zendesk-ticket-check.js";
import { assertApprovedUrl, type Observation } from "./browser.js";
import { readZendeskCookiesFromStorageState } from "./api-validation.js";
import type { RunnerOptions } from "./runner.js";
import { SubmittedTicketLookupError } from "./zendesk-api.js";

type RecordData = Record<string, unknown>;
type TicketCheck = Extract<PlannedAssertion, { type: "external" }>;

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
  if (!/^https:\/\/[a-z0-9-]+\.zendesk\.com$/.test(url.origin) || url.href !== url.origin + (view ? "/agent/" : "/api/v2/users/me.json")
    || (options.zendeskSubdomain && url.hostname !== options.zendeskSubdomain.toLowerCase() + ".zendesk.com")) {
    return "Use the approved Zendesk account for this ticket check.";
  }
  if (!check.expected?.trim() || check.operation !== "equals" || !/^(?:ticket:[1-9]\d*|case:.+)$/.test(check.correlation ?? "")
    || (!view && !ticketCheckFields.some(field => field === check.field))) {
    return "Provide a supported Zendesk ticket check and one ticket ID or source case.";
  }
  if (!options.storageState && (view || !options.zendeskOAuthToken)) return "Connect the Zendesk agent account for this ticket check.";
  return null;
}

function requireValue(value: unknown, message: string): asserts value {
  if (!value) throw new SubmittedTicketLookupError(message);
}

export async function zendeskClient(page: Page, origin: string, options: RunnerOptions, useAgent = false) {
  assertApprovedUrl(origin, options.origins);
  const headers: Record<string, string> = { Accept: "application/json" };
  if (!useAgent && options.zendeskOAuthToken) {
    headers.Authorization = "Bearer " + options.zendeskOAuthToken;
  } else {
    const { cookieHeader } = await readZendeskCookiesFromStorageState(options.storageState, new URL(origin).hostname);
    requireValue(cookieHeader, "The saved Zendesk session has no valid cookies for this account.");
    headers.Cookie = cookieHeader;
  }
  return async (path: string) => {
    options.signal?.throwIfAborted();
    const target = new URL(path, origin);
    requireValue(target.origin === origin && !target.username && !target.password && target.pathname.startsWith("/api/v2/"), "Invalid Zendesk request.");
    const response = await page.request.get(target.href, { headers, maxRedirects: 0, timeout: options.timeout });
    try {
      if (!response.ok()) throw new SubmittedTicketLookupError("Zendesk returned HTTP " + response.status() + " during ticket verification.");
      const data = await response.json();
      requireValue(data && typeof data === "object", "Zendesk returned an invalid response.");
      return data as RecordData;
    } finally {
      await response.dispose();
    }
  };
}

type Client = Awaited<ReturnType<typeof zendeskClient>>;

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

export async function resolveViewId(get: Client, name: string, configuredId?: string) {
  const matches = new Set<number>();
  if (configuredId) {
    requireValue(/^[1-9]\d*$/.test(configuredId), "Enter a valid View ID.");
    const view = (await get("/api/v2/views/" + configuredId + ".json")).view as RecordData | undefined;
    requireValue(view?.title === name && view.active !== false && String(view.id) === configuredId, "The configured View ID does not match the active view " + name + ".");
    return Number(configuredId);
  }
  for await (const views of pages(get, "/api/v2/views/active.json", "views")) {
    for (const view of views) {
      if (view.title === name && view.active !== false && Number.isSafeInteger(view.id) && Number(view.id) > 0) matches.add(Number(view.id));
    }
  }
  requireValue(matches.size, "No accessible active Zendesk view named " + name + " was found for this agent.");
  requireValue(matches.size === 1, "Multiple active views are named " + name + ". Set View ID in Test Data.");
  return [...matches][0]!;
}

export async function ticketInView(get: Client, viewId: number, id: number) {
  for await (const tickets of pages(get, "/api/v2/views/" + viewId + "/tickets.json?page%5Bsize%5D=100", "tickets")) {
    if (tickets.some(ticket => ticket.id === id)) return true;
  }
  return false;
}

async function openView(page: Page, name: string, id: number, origin: string, timeout: number) {
  const control = page.getByRole("button", { name: "Views", exact: true })
    .or(page.getByRole("link", { name: "Views", exact: true })).filter({ visible: true });
  const path = "/agent/filters/" + id;
  try {
    await control.click({ timeout });
    const link = page.locator('a[href$="/agent/filters/' + id + '"]').filter({ visible: true });
    const visible = page.getByText(name, { exact: true }).filter({ visible: true });
    await (await link.count() === 1 ? link : visible).click({ timeout });
    await page.waitForURL(current => current.origin === origin && current.pathname.replace(/\/$/, "") === path, { timeout });
  } catch {
    throw new SubmittedTicketLookupError("Could not open " + name + " through Views in Zendesk Agent Workspace. Verify this agent's access and the view name.");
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
    const viewId = await resolveViewId(get, expected, field.split(":")[1]);
    await openView(page, expected, viewId, origin, options.assertionTimeout);
    passed = await ticketInView(get, viewId, id);
    return { passed, detail: "Zendesk ticket #" + id + (passed ? " is in " : " was not found in ") + expected + " (view #" + viewId + ")." };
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
