import { setTimeout as delay } from "node:timers/promises";
import type { Locator, Page } from "playwright";
import type { PlannedAction, PlannedAssertion } from "../conversion/types/conversion.types.js";
import {
  browserAccountForDynamicChannel,
  dynamicChannelLabel,
  type DynamicChannel,
  type DynamicCheckKind,
  type DynamicStep,
} from "../conversion/utils/dynamic-workflow.js";
import { assertApprovedUrl, type Observation } from "./browser.js";
import { sendCustomerInteraction, submitCustomerCsat, verifyCustomerReply } from "./channel-adapters.js";
import { facebookPost } from "./facebook-page.js";
import { facebookMessagesUrl, facebookMessengerThreadId } from "./browser-account-session.js";
import type { RunnerOptions } from "./runner.js";
import { SubmittedTicketLookupError } from "./zendesk-api.js";
import {
  findMatchingViewForTicket,
  openTicketEventsInZendeskUi,
  openTicketInZendeskUi,
  openView,
  ticketInView,
  zendeskClient,
} from "./zendesk-ticket-check.js";

type DynamicAction = Extract<PlannedAction, { type: "dynamicWorkflow" }>;
type DynamicCheck = Extract<PlannedAssertion, { type: "dynamicCheck" }>;
type RecordData = Record<string, unknown>;
type Client = Awaited<ReturnType<typeof zendeskClient>>;
type ReportProgress = (message: string) => Promise<void>;

interface TicketSnapshot {
  id: number;
  base: string;
  ticket: RecordData;
  comments: RecordData[];
  audits: RecordData[];
}

interface RoutingContext {
  agentAId: number;
  agentAName?: string;
  agentAStatus: string;
  agentALoad: number;
  agentACapacity: number | null;
  agentAGroups: number[];
  agentASkills: string[];
  agentBId?: number;
  agentBName?: string;
  agentBStatus?: string;
  agentBAssigned: boolean;
}

export interface DynamicWorkflowRunResult {
  id?: number;
  requesterName?: string;
  outcomes: Observation[];
  detail: string;
}

function ensure(condition: unknown, message: string): asserts condition {
  if (!condition) throw new SubmittedTicketLookupError(message);
}

function asRecord(value: unknown): RecordData {
  return value && typeof value === "object" ? value as RecordData : {};
}

function asRecords(value: unknown): RecordData[] {
  return Array.isArray(value) ? value.map(asRecord) : [];
}

function positiveId(value: unknown, label = "record"): number {
  const id = Number(value);
  ensure(Number.isSafeInteger(id) && id > 0, `Zendesk did not provide a valid ${label} ID.`);
  return id;
}

function normalizeText(value: string): string {
  return value.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase();
}

function normalizeAgentStatusName(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\btransfers\s+only\b/g, "transfer only")
    .trim();
}

function resolveZendeskOrigin(action: DynamicAction, navUrl: string | undefined, options: RunnerOptions): string | undefined {
  const candidates = [action.zendeskOrigin, navUrl];
  for (const candidate of candidates) {
    if (!candidate) continue;
    const parsed = URL.parse(candidate);
    if (parsed && /^https:\/\/[a-z0-9-]+\.zendesk\.com$/i.test(parsed.origin)) {
      return parsed.origin;
    }
  }
  if (options.zendeskSubdomain) {
    return `https://${options.zendeskSubdomain.trim().toLowerCase()}.zendesk.com`;
  }
  for (const origin of options.origins) {
    if (/^https:\/\/[a-z0-9-]+\.zendesk\.com$/i.test(origin)) return origin;
  }
  return undefined;
}

function availabilityChannelFor(channel: DynamicChannel): "messaging" | "support" | "email" {
  if (channel === "facebook_messenger" || channel === "instagram_dm" || channel === "web_chat") {
    return "messaging";
  }
  if (channel === "email") return "email";
  return "support";
}

function needsAgentUi(steps: readonly DynamicStep[]): boolean {
  return steps.some(step =>
    step.op === "setAgentStatus"
    || step.op === "observeOffer"
    || step.op === "openTicket"
    || step.op === "openTicketEvents"
    || step.op === "openView"
    || step.op === "switchForm"
    || step.op === "applyMacro"
    || step.op === "fillRequiredFields"
    || step.op === "setField"
    || step.op === "sendPublicReply"
    || step.op === "setStatus"
    || step.op === "endSession"
  );
}

export function dynamicWorkflowPreflight(
  action: DynamicAction,
  navUrl: string | undefined,
  options: RunnerOptions,
  _checks: readonly DynamicCheck[],
): void {
  ensure(action.steps.length > 0, "Dynamic workflow requires at least one step.");

  if (action.usesZendesk) {
    const origin = resolveZendeskOrigin(action, navUrl, options);
    ensure(origin, "Connect a Zendesk account before running this Zendesk workflow.");
    assertApprovedUrl(origin, options.origins);
    if (options.zendeskSubdomain) {
      ensure(
        new URL(origin).hostname === `${options.zendeskSubdomain.trim().toLowerCase()}.zendesk.com`,
        "The Zendesk connection and workflow target must use the same Zendesk account.",
      );
    }
    const requiresUi = needsAgentUi(action.steps);
    if (requiresUi) {
      ensure(options.storageState, "Connect the Zendesk agent account in Workbook → Connections before running this workflow.");
    } else {
      ensure(options.storageState || options.zendeskOAuthToken, "Connect the Zendesk test account before running this workflow.");
    }
    const needsAgentB = Boolean(action.requiresTransferAgent)
      || action.steps.some(step => step.op === "setAgentStatus" && step.actor === "agent_b");
    if (needsAgentB) {
      ensure(
        options.transferStorageState,
        "Connect the Transfer Only Zendesk Agent (Agent B) in Workbook → Connections before running this 2-agent routing test.",
      );
    }
  }

  for (const step of action.steps) {
    if (step.op === "navigate") {
      assertApprovedUrl(step.url, options.origins);
    }
    if (step.op === "customerSend" || step.op === "customerVerifyReply" || step.op === "customerSubmitCsat") {
      const channel = step.channel;
      if (channel === "email") {
        ensure(options.emailConfig, "Connect your test mailbox in Workbook → Connections → Email (SMTP / IMAP) before running email workflows.");
      } else {
        const provider = browserAccountForDynamicChannel(channel);
        if (provider) {
          const label = provider.charAt(0).toUpperCase() + provider.slice(1);
          ensure(options.browserAccountStorageStates?.[provider], `Connect the ${label} test customer account in Connections before running this workflow.`);
        }
        const rawUrl = (step.op === "customerSend" ? step.destinationUrl : undefined) || action.customerUrl;
        ensure(rawUrl, `Provide a test destination URL for ${dynamicChannelLabel(channel)}.`);
        const normalizedUrl = channel === "facebook_messenger" ? facebookMessagesUrl(rawUrl, options.origins) : rawUrl;
        assertApprovedUrl(normalizedUrl, options.origins);
        if (channel === "facebook_post") {
          ensure(facebookPost(normalizedUrl), "Enter a direct Facebook post permalink.");
        }
        if (channel === "facebook_messenger") {
          ensure(facebookMessengerThreadId(normalizedUrl), "Enter a direct Facebook Messenger conversation URL.");
        }
      }
    }
  }
}

async function resolveAgentStatus(
  client: Client,
  requestedLabel: string,
  channel: "messaging" | "support" | "email",
  actorLabel = "Zendesk agent",
): Promise<{ statusId: number; statusName: string; currentStatusId?: number; currentStatusName?: string; agentId: number; agentName?: string }> {
  const me = asRecord((await client("/api/v2/users/me.json")).user);
  const rawId = Number(me.id);
  const role = String(me.role ?? "").toLowerCase();
  if (!Number.isSafeInteger(rawId) || rawId <= 0 || role === "anonymous") {
    throw new SubmittedTicketLookupError(
      `The saved ${actorLabel} Zendesk session is signed out or expired (returned anonymous user). Reconnect ${actorLabel} in Workbook → Connections and retry.`,
    );
  }
  const agentId = rawId;
  const agentName = typeof me.name === "string" && me.name.trim() ? me.name.trim() : undefined;
  const resp = await client("/api/v2/agent_availabilities/agent_statuses/me");
  const rawStatuses = [
    ...asRecords(resp.default_statuses),
    ...asRecords(resp.custom_statuses),
    ...asRecords(resp.agent_statuses),
    ...asRecords(resp.data),
  ];

  interface ParsedStatus {
    id: number;
    name: string;
    channelState: string;
  }
  const statuses: ParsedStatus[] = [];
  for (const item of rawStatuses) {
    const id = Number(item.id);
    if (!Number.isSafeInteger(id) || id <= 0) continue;
    const attrs = asRecord(item.attributes);
    const name = String(attrs.name ?? item.name ?? "").trim();
    const channels = asRecord(attrs.channels ?? item.channels);
    const channelState = String(channels[channel] ?? channels.support ?? channels.messaging ?? "").trim().toLowerCase();
    if (name) statuses.push({ id, name, channelState });
  }

  const wantedNorm = normalizeAgentStatusName(requestedLabel);
  const wantedChannelState = wantedNorm === "transfer only"
    ? "transfers_only"
    : wantedNorm === "online"
      ? "online"
      : wantedNorm === "away"
        ? "away"
        : wantedNorm === "offline"
          ? "offline"
          : "";

  let matched = statuses.filter(s => normalizeAgentStatusName(s.name) === wantedNorm);
  if (matched.length === 0 && wantedChannelState) {
    matched = statuses.filter(s => s.channelState === wantedChannelState);
  }
  if (matched.length !== 1) {
    const available = statuses.map(s => `${s.name} (#${s.id})`).join(", ") || "none";
    throw new SubmittedTicketLookupError(
      `Cannot uniquely identify the requested agent status (${requestedLabel}) for agent #${agentId}. Available statuses: ${available}.`,
    );
  }

  let currentStatusId: number | undefined;
  let currentStatusName: string | undefined;
  try {
    const avail = await client(`/api/v2/agent_availabilities/${agentId}`);
    const data = asRecord(avail.data);
    const attrs = asRecord(data.attributes);
    const curId = Number(attrs.agent_status_id ?? asRecord(attrs.agent_status).id);
    if (Number.isSafeInteger(curId) && curId > 0) {
      currentStatusId = curId;
      currentStatusName = statuses.find(s => s.id === curId)?.name;
    }
  } catch {
    // Some Zendesk plans omit current status until queried; proceed safely.
  }

  return {
    statusId: matched[0]!.id,
    statusName: matched[0]!.name,
    ...(currentStatusId !== undefined ? { currentStatusId } : {}),
    ...(currentStatusName !== undefined ? { currentStatusName } : {}),
    agentId,
    ...(agentName ? { agentName } : {}),
  };
}

async function inspectAgentAvailability(
  client: Client,
  agentId: number,
  channel: "messaging" | "support" | "email",
): Promise<{ status: string; workItems: number; maxCapacity: number | null; groups: number[]; skills: string[] }> {
  let status = "unknown";
  let workItems = 0;
  let maxCapacity: number | null = null;
  let groups: number[] = [];
  let skills: string[] = [];

  try {
    const avail = await client(`/api/v2/agent_availabilities/${agentId}`);
    const data = asRecord(avail.data);
    const attrs = asRecord(data.attributes);
    if (typeof attrs.agent_status_name === "string") status = attrs.agent_status_name.toLowerCase();
    if (Array.isArray(attrs.group_ids)) {
      groups = attrs.group_ids.map(Number).filter(n => Number.isSafeInteger(n) && n > 0);
    }
    const included = asRecords(avail.included);
    const chanItem = included.find(item => {
      const a = asRecord(item.attributes);
      return String(a.name ?? item.id ?? "").toLowerCase() === channel;
    }) ?? included.find(item => {
      const a = asRecord(item.attributes);
      return String(a.name ?? "").toLowerCase() === "support";
    });
    if (chanItem) {
      const a = asRecord(chanItem.attributes);
      if (typeof a.status === "string" && a.status.trim()) status = a.status.trim().toLowerCase();
      if (typeof a.work_item_count === "number") workItems = a.work_item_count;
      if (typeof a.max_capacity === "number" && Number.isFinite(a.max_capacity)) {
        maxCapacity = a.max_capacity;
      } else {
        maxCapacity = null;
      }
    }
  } catch {
    // Fallback below
  }

  if (groups.length === 0) {
    try {
      const mem = await client(`/api/v2/users/${agentId}/group_memberships.json`);
      groups = asRecords(mem.group_memberships)
        .map(m => Number(m.group_id))
        .filter(n => Number.isSafeInteger(n) && n > 0);
    } catch {
      // ignore
    }
  }

  try {
    const attrsResp = await client(`/api/v2/routing/agents/${agentId}/instance_values.json`);
    skills = asRecords(attrsResp.attribute_values)
      .map(v => String(v.name ?? v.id ?? "").trim())
      .filter(Boolean);
  } catch {
    // Skills-based routing may not be enabled on this sandbox
  }

  return { status, workItems, maxCapacity, groups, skills };
}

async function loadTicketSnapshot(client: Client, ticketId: number): Promise<TicketSnapshot> {
  const base = `/api/v2/tickets/${ticketId}`;
  const ticketResp = await client(`${base}.json?include=slas`);
  const ticket = asRecord(ticketResp.ticket);
  ensure(ticket.id === ticketId, `Zendesk did not return ticket #${ticketId}.`);
  const commentsResp = await client(`${base}/comments.json`).catch(() => ({ comments: [] }));
  const auditsResp = await client(`${base}/audits.json`).catch(() => ({ audits: [] }));
  return {
    id: ticketId,
    base,
    ticket,
    comments: asRecords(commentsResp.comments),
    audits: asRecords(auditsResp.audits),
  };
}

function flattenAuditEvents(audits: readonly RecordData[]): RecordData[] {
  return audits.flatMap(audit =>
    asRecords(audit.events).map(event => ({
      ...event,
      time: String(audit.created_at ?? ""),
      actor: audit.author_id,
      via: audit.via,
    })),
  );
}

async function correlateZendeskTicket(
  client: Client,
  action: DynamicAction,
  createdInRun: boolean,
  options: RunnerOptions,
  report?: ReportProgress,
): Promise<TicketSnapshot> {
  if (action.ticketId) {
    return loadTicketSnapshot(client, positiveId(action.ticketId, "ticket"));
  }
  const ref = action.reference?.trim();
  const msg = action.message?.trim();
  ensure(ref || msg, "Cannot correlate Zendesk ticket without a linked ticket ID or unique reference.");
  const needle = ref || msg!;
  const started = Date.now();
  const deadline = started + (createdInRun ? 180_000 : 15_000);
  let nextRecentCheck = 0;

  for (;;) {
    options.signal?.throwIfAborted();
    const searchQuery = encodeURIComponent(`type:ticket "${needle}"`);
    const searchResp = await client(`/api/v2/search.json?query=${searchQuery}`).catch(() => ({ results: [] }));
    const searchIds = [...new Set(asRecords(searchResp.results).map(r => Number(r.id)).filter(n => Number.isSafeInteger(n) && n > 0))];
    if (searchIds.length > 0) {
      for (const id of searchIds.slice(0, 10)) {
        const snap = await loadTicketSnapshot(client, id);
        const desc = String(snap.ticket.description ?? "");
        const subj = String(snap.ticket.subject ?? "");
        const hasMatch = desc.includes(needle)
          || subj.includes(needle)
          || snap.comments.some(c => String(c.body ?? "").includes(needle));
        if (hasMatch) return snap;
      }
    }

    if (Date.now() >= nextRecentCheck) {
      const elapsed = Math.floor((Date.now() - started) / 1000);
      await report?.(`Checking Zendesk search and recent tickets for ${needle} (${elapsed}s elapsed).`);
      const recent = await client("/api/v2/tickets.json?page%5Bsize%5D=100&sort=-id").catch(() => ({ tickets: [] }));
      const candidates = asRecords(recent.tickets).filter(t =>
        String(t.description ?? "").includes(needle) || String(t.subject ?? "").includes(needle),
      );
      if (candidates.length > 0) {
        return loadTicketSnapshot(client, positiveId(candidates[0]!.id, "ticket"));
      }
      nextRecentCheck = Date.now() + 10_000;
    }

    if (Date.now() >= deadline) {
      throw new SubmittedTicketLookupError(
        `Zendesk search and the latest 100 tickets returned no match for "${needle}". Verify that the ${dynamicChannelLabel(action.channel)} channel is connected to this Zendesk account.`,
      );
    }
    await delay(3000, undefined, { signal: options.signal });
  }
}

async function resolveSemanticTarget(page: Page, target: string, role?: string): Promise<Locator> {
  const escaped = target.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const exactRegex = new RegExp(`^${escaped}$`, "i");
  const partialRegex = new RegExp(escaped, "i");

  if (role) {
    const byRole = page.getByRole(role as Parameters<Page["getByRole"]>[0], { name: exactRegex }).filter({ visible: true });
    if (await byRole.count() > 0) return byRole.first();
    const byRolePartial = page.getByRole(role as Parameters<Page["getByRole"]>[0], { name: partialRegex }).filter({ visible: true });
    if (await byRolePartial.count() > 0) return byRolePartial.first();
  }

  const byLabel = page.getByLabel(exactRegex).filter({ visible: true });
  if (await byLabel.count() > 0) return byLabel.first();

  const byPlaceholder = page.getByPlaceholder(partialRegex).filter({ visible: true });
  if (await byPlaceholder.count() > 0) return byPlaceholder.first();

  const byButton = page.getByRole("button", { name: exactRegex })
    .or(page.getByRole("link", { name: exactRegex }))
    .or(page.getByRole("tab", { name: exactRegex }))
    .or(page.getByRole("menuitem", { name: exactRegex }))
    .filter({ visible: true });
  if (await byButton.count() > 0) return byButton.first();

  const byText = page.getByText(exactRegex).filter({ visible: true });
  if (await byText.count() > 0) return byText.first();

  return page.getByText(partialRegex).filter({ visible: true }).first();
}

async function scrollToCenter(locator: Locator): Promise<void> {
  await locator.evaluate(el => {
    el.scrollIntoView({ block: "center", inline: "nearest" });
  }).catch(() => undefined);
}

async function readZendeskFieldUiValue(control: Locator): Promise<string> {
  const tagName = await control.evaluate(el => el.tagName.toLowerCase()).catch(() => "");
  if (tagName === "input" || tagName === "textarea" || tagName === "select") {
    return ((await control.inputValue().catch(() => "")) || "").trim();
  }
  return ((await control.innerText().catch(() => "")) || "").trim();
}

async function setZendeskFieldInUi(
  page: Page,
  fieldTitle: string,
  value: string,
  timeout: number,
  signal?: AbortSignal,
  opts?: { skipIfPopulated?: boolean; allowFirstOption?: boolean },
): Promise<boolean> {
  const escaped = fieldTitle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const labelRegex = new RegExp(`^${escaped}\\s*\\*?$`, "i");
  const control = page.getByLabel(labelRegex)
    .or(page.locator(`[aria-label="${fieldTitle}" i]`))
    .filter({ visible: true })
    .first();

  if (!await control.isVisible({ timeout: Math.min(timeout, 2500) }).catch(() => false)) {
    return false;
  }

  // Center the field in the scrollable left panel so the sticky bottom "Apply macro" bar never covers it
  await scrollToCenter(control);
  await delay(150, undefined, { signal });

  if (opts?.skipIfPopulated) {
    const existingUi = await readZendeskFieldUiValue(control);
    if (existingUi && existingUi !== "-" && existingUi !== "--" && !/^select\b/i.test(existingUi)) {
      return false;
    }
  }

  const tagName = await control.evaluate(el => el.tagName.toLowerCase()).catch(() => "");
  const roleAttr = (await control.getAttribute("role").catch(() => "")) ?? "";
  const inputType = (await control.getAttribute("type").catch(() => "")) ?? "";
  const hasPopup = await control.getAttribute("aria-haspopup").catch(() => null);

  if (tagName === "select") {
    await control.selectOption({ label: value }, { timeout: Math.min(timeout, 5000) }).catch(async () => {
      await control.selectOption(value, { timeout: Math.min(timeout, 5000) });
    });
    return true;
  }

  if (tagName === "input" && (inputType === "checkbox" || roleAttr === "checkbox")) {
    const desired = /^(?:true|yes|1|checked|on)$/i.test(value);
    const current = await control.isChecked().catch(() => false);
    if (desired !== current) await control.click({ timeout: Math.min(timeout, 5000) });
    return true;
  }

  const isDropdown = roleAttr === "combobox"
    || tagName === "button"
    || Boolean(hasPopup)
    || (tagName !== "input" && tagName !== "textarea");

  if (isDropdown) {
    const clicked = await control.click({ timeout: Math.min(timeout, 5000) }).then(() => true).catch(async () => {
      await scrollToCenter(control);
      return control.click({ force: true, timeout: Math.min(timeout, 4000) }).then(() => true).catch(() => false);
    });
    if (!clicked) return false;
    await delay(250, undefined, { signal });

    // Walk nested "::" Zendesk option paths segment-by-segment
    const segments = value.split("::").map(s => s.trim()).filter(Boolean);
    let selectedAny = false;
    for (const seg of segments) {
      const segRegex = new RegExp(`^${seg.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i");
      const option = page.getByRole("option", { name: segRegex })
        .or(page.getByRole("menuitem", { name: segRegex }))
        .or(page.locator('[role="listbox"] [role="option"], [role="menu"] [role="menuitem"]').filter({ hasText: segRegex }))
        .filter({ visible: true })
        .first();
      if (await option.isVisible({ timeout: 2000 }).catch(() => false)) {
        await option.click({ timeout: Math.min(timeout, 4000) });
        selectedAny = true;
        await delay(250, undefined, { signal });
      } else {
        selectedAny = false;
        break;
      }
    }

    if (selectedAny) return true;

    // Auto-pick fallback for required Zendesk dropdowns (walks nested submenus up to 4 levels)
    if (opts?.allowFirstOption) {
      for (let depth = 0; depth < 4; depth++) {
        const listbox = page.locator('[role="listbox"]:visible, [role="menu"]:visible').last();
        if (!await listbox.isVisible({ timeout: 1000 }).catch(() => false)) break;
        const candidates = listbox.locator('[role="option"]:visible, [role="menuitem"]:visible');
        const count = await candidates.count().catch(() => 0);
        let picked = false;
        for (let i = 0; i < Math.min(count, 12); i++) {
          const opt = candidates.nth(i);
          const txt = ((await opt.innerText().catch(() => "")) || "").trim();
          if (!txt || txt === "-" || txt === "--" || /^back$/i.test(txt)) continue;
          await opt.click({ timeout: Math.min(timeout, 4000) }).catch(() => undefined);
          picked = true;
          await delay(250, undefined, { signal });
          break;
        }
        if (!picked) break;
        // Stop once the dropdown closed (leaf option was selected)
        if (!await listbox.isVisible({ timeout: 400 }).catch(() => false)) {
          return true;
        }
      }
    }

    // Close menu so it never stays open blocking other controls
    await page.keyboard?.press("Escape").catch(() => undefined);
    await delay(150, undefined, { signal });
    return false;
  }

  await control.fill(value, { timeout: Math.min(timeout, 5000) });
  await delay(150, undefined, { signal });
  return true;
}

async function switchComposerToPublicReply(
  page: Page,
  timeout: number,
  signal?: AbortSignal,
): Promise<boolean> {
  // Dismiss any lingering dropdown/macro popup before touching the composer switcher
  if (await page.locator('[role="listbox"]:visible, [role="menu"]:visible').first().isVisible({ timeout: 250 }).catch(() => false)) {
    await page.keyboard?.press("Escape").catch(() => undefined);
    await delay(200, undefined, { signal });
  }

  for (let attempt = 0; attempt < 2; attempt++) {
    const switcher = page.locator([
      '[data-test-id="omnicomposer-channel-switcher-button"]',
      '[data-test-id*="channel-switcher"]',
      'button[aria-label*="Internal note" i]',
      '[role="button"][aria-label*="Internal note" i]',
    ].join(", "))
      .or(page.getByRole("button", { name: /internal\s+note/i }))
      .or(page.getByText("Internal note", { exact: true }))
      .filter({ visible: true })
      .first();

    if (!await switcher.isVisible({ timeout: 2000 }).catch(() => false)) {
      // Check legacy Zendesk "Public reply" tab button if present
      const publicTab = page.getByRole("button", { name: /public\s+reply/i })
        .or(page.getByRole("tab", { name: /public\s+reply/i }))
        .filter({ visible: true })
        .first();
      if (await publicTab.isVisible({ timeout: 1000 }).catch(() => false)) {
        await publicTab.click({ timeout: Math.min(timeout, 4000) }).catch(() => undefined);
        await delay(250, undefined, { signal });
      }
      return true;
    }

    const currentLabel = (
      (await switcher.innerText().catch(() => ""))
      || (await switcher.getAttribute("aria-label").catch(() => ""))
      || ""
    ).trim();

    // Already on a public channel (not Internal note)
    if (currentLabel && !/internal\s+note/i.test(currentLabel)) {
      return true;
    }

    await scrollToCenter(switcher);
    await switcher.click({ timeout: Math.min(timeout, 5000) });
    await delay(350, undefined, { signal });

    // Pick ANY visible dropdown item that is NOT "Internal note" (universal across all channels!)
    const menuItems = page.locator([
      '[role="menu"]:visible [role="menuitem"]:visible',
      '[role="menu"]:visible [role="menuitemradio"]:visible',
      '[role="listbox"]:visible [role="option"]:visible',
      '[data-garden-id="dropdowns.menu"]:visible [data-garden-id="dropdowns.item"]:visible',
      '[data-garden-id="dropdowns.menu"]:visible li:visible',
      '[role="menu"]:visible li:visible',
    ].join(", "));

    const count = await menuItems.count().catch(() => 0);
    let chosenIdx = -1;
    let preferredIdx = -1;
    for (let i = 0; i < Math.min(count, 20); i++) {
      const text = ((await menuItems.nth(i).innerText().catch(() => "")) || "").trim();
      if (!text || /internal\s+note/i.test(text)) continue;
      if (chosenIdx < 0) chosenIdx = i;
      if (preferredIdx < 0 && /public\s+reply|facebook|messenger|instagram|email|messaging|chat|whatsapp|sms|twitter|web/i.test(text)) {
        preferredIdx = i;
      }
    }

    const targetIdx = preferredIdx >= 0 ? preferredIdx : chosenIdx;
    if (targetIdx >= 0) {
      await menuItems.nth(targetIdx).click({ timeout: Math.min(timeout, 4000) });
      await delay(350, undefined, { signal });
      return true;
    }

    await page.keyboard?.press("Escape").catch(() => undefined);
    await delay(200, undefined, { signal });
  }
  return false;
}

async function fillVisibleAsteriskRequiredFields(
  page: Page,
  timeout: number,
  signal?: AbortSignal,
  overrides?: Record<string, string>,
): Promise<number> {
  const skipTitles = new Set(["assignee", "requester", "group", "status", "type", "subject", "description", "followers", "tags"]);
  let filled = 0;
  for (let pass = 0; pass < 3; pass++) {
    const labels = await page.locator('label:visible').evaluateAll(elements =>
      elements
        .map(el => (el.textContent ?? "").replace(/\s+/g, " ").trim())
        .filter(text => text.endsWith("*") && text.length > 1 && text.length < 80),
    ).catch(() => [] as string[]);

    let filledThisPass = 0;
    for (const rawLabel of [...new Set(labels)]) {
      const title = rawLabel.replace(/\*+$/, "").trim();
      if (!title || skipTitles.has(title.toLowerCase())) continue;
      const overrideVal = overrides?.[title];
      const changed = await setZendeskFieldInUi(
        page,
        title,
        overrideVal || "QA Automated",
        timeout,
        signal,
        { skipIfPopulated: true, allowFirstOption: !overrideVal },
      );
      if (changed) {
        filled += 1;
        filledThisPass += 1;
      }
    }
    if (filledThisPass === 0) break;
    await delay(300, undefined, { signal });
  }
  return filled;
}

async function extractMissingRequiredFieldFromBanner(page: Page): Promise<string | undefined> {
  const text = await page.locator('[role="alert"]:visible, [data-garden-id="notifications.alert"]:visible, [class*="error"]:visible, [class*="validation"]:visible')
    .evaluateAll(elements => elements.map(el => (el.textContent ?? "").replace(/\s+/g, " ").trim()).join("\n"))
    .catch(() => "");
  const match = text.match(/["“]([^"”]{1,80})["”]\s*(?:needed|is\s+required|required)/i)
    ?? text.match(/\b([A-Za-z][A-Za-z0-9 /_-]{1,60})\s+(?:is\s+required|needed)\b/i);
  if (match?.[1]?.trim()) return match[1].trim();

  // Fallback: check any visible text matching `"<Field>" needed`
  const neededBanner = page.getByText(/["“][^"”]{1,80}["”]\s*needed/i).filter({ visible: true }).first();
  if (await neededBanner.isVisible({ timeout: 400 }).catch(() => false)) {
    const bannerText = ((await neededBanner.innerText().catch(() => "")) || "").trim();
    return bannerText.match(/["“]([^"”]{1,80})["”]\s*needed/i)?.[1]?.trim();
  }
  return undefined;
}

async function submitZendeskTicketWithStatus(
  page: Page,
  desiredStatus: "new" | "open" | "pending" | "hold" | "solved" | "closed",
  timeout: number,
  signal?: AbortSignal,
): Promise<void> {
  const statusLabels: Record<typeof desiredStatus, RegExp> = {
    new: /submit as new/i,
    open: /submit as open/i,
    pending: /submit as pending/i,
    hold: /submit as on[- ]?hold/i,
    solved: /submit as solved/i,
    closed: /submit as closed/i,
  };
  const menuLabels: Record<typeof desiredStatus, RegExp> = {
    new: /^new$/i,
    open: /^open$/i,
    pending: /^pending$/i,
    hold: /^on[- ]?hold$/i,
    solved: /^solved$/i,
    closed: /^closed$/i,
  };

  const clickSubmitOnce = async () => {
    const directSubmit = page.getByRole("button", { name: statusLabels[desiredStatus] })
      .filter({ visible: true })
      .first();
    if (await directSubmit.isVisible({ timeout: 2000 }).catch(() => false)) {
      await directSubmit.click({ timeout });
      await delay(1200, undefined, { signal });
      return;
    }

    const splitToggle = page.locator([
      '[data-test-id="submit_button-menu-button"]',
      'button[aria-label*="Submit options" i]',
      'button[aria-label*="status" i][aria-haspopup="true"]',
    ].join(", "))
      .or(page.getByRole("button", { name: /submit as /i }).locator("xpath=following-sibling::button[1]"))
      .filter({ visible: true })
      .first();

    if (await splitToggle.isVisible({ timeout: 4000 }).catch(() => false)) {
      await splitToggle.click({ timeout });
      const menuItem = page.getByRole("menuitem", { name: menuLabels[desiredStatus] })
        .or(page.getByRole("option", { name: menuLabels[desiredStatus] }))
        .or(page.getByText(menuLabels[desiredStatus]))
        .filter({ visible: true })
        .first();

      if (await menuItem.isVisible({ timeout: 3000 }).catch(() => false)) {
        await menuItem.click({ timeout });
        await delay(1200, undefined, { signal });
        return;
      }

      if (desiredStatus === "closed") {
        const solvedItem = page.getByRole("menuitem", { name: /^solved$/i })
          .or(page.getByRole("option", { name: /^solved$/i }))
          .filter({ visible: true })
          .first();
        if (await solvedItem.isVisible({ timeout: 2000 }).catch(() => false)) {
          await solvedItem.click({ timeout });
          await delay(1200, undefined, { signal });
          return;
        }
      }
    }

    const fallbackSubmit = page.getByRole("button", { name: /^submit(?:\s+as\s+.+)?$/i })
      .filter({ visible: true })
      .first();
    await fallbackSubmit.waitFor({ state: "visible", timeout });
    await fallbackSubmit.click({ timeout });
    await delay(1200, undefined, { signal });
  };

  for (let submitAttempt = 0; submitAttempt < 4; submitAttempt++) {
    await clickSubmitOnce();
    const missingField = await extractMissingRequiredFieldFromBanner(page);
    if (!missingField) return;
    if (/^assignee$/i.test(missingField)) {
      const takeIt = page.getByRole("button", { name: /^take it$/i })
        .or(page.getByText("take it", { exact: true }))
        .filter({ visible: true })
        .first();
      if (await takeIt.isVisible({ timeout: 1500 }).catch(() => false)) {
        await scrollToCenter(takeIt);
        await takeIt.click({ timeout: 4000 }).catch(() => undefined);
        await delay(300, undefined, { signal });
        continue;
      }
    }
    const fixed = await setZendeskFieldInUi(page, missingField, "QA Automated", timeout, signal, {
      allowFirstOption: true,
    });
    if (!fixed) return;
  }
}

async function discoverSlaPriority(client: Client): Promise<string | undefined> {
  try {
    const resp = await client("/api/v2/slas/policies.json");
    const policies = asRecords(resp.sla_policies);
    const preferredOrder = ["normal", "high", "urgent", "low"];
    const found = new Set<string>();
    for (const policy of policies) {
      for (const metric of asRecords(policy.policy_metrics)) {
        const p = String(metric.priority ?? "").trim().toLowerCase();
        if (p) found.add(p);
      }
    }
    for (const p of preferredOrder) {
      if (found.has(p)) return p;
    }
    return [...found][0];
  } catch {
    return "normal";
  }
}

async function evaluateDynamicCheck(
  page: Page,
  client: Client | undefined,
  action: DynamicAction,
  check: DynamicCheck,
  snapshot: TicketSnapshot | undefined,
  routing: RoutingContext | undefined,
  state: {
    sentReplyText?: string;
    customerReplyVerified?: boolean;
    csatSubmittedRating?: string;
    csatSubmittedComment?: string;
    eventsOpened?: boolean;
    escalatedFormName?: string;
    appliedMacroTitle?: string;
    sessionEndedClicked?: boolean;
  },
  options: RunnerOptions,
): Promise<Observation> {
  const kind: DynamicCheckKind = check.kind;

  // Generic browser assertions (no Zendesk ticket required)
  if (kind === "text_visible") {
    const target = check.target || check.expected;
    const loc = page.getByText(target, { exact: false }).filter({ visible: true }).first();
    const visible = await loc.isVisible({ timeout: Math.min(options.assertionTimeout, 6000) }).catch(() => false);
    return {
      passed: visible,
      detail: visible
        ? `Visible text matched "${target}".`
        : `Expected visible text "${target}" was not found on the page.`,
    };
  }
  if (kind === "url_matches") {
    const currentUrl = page.url();
    const passed = currentUrl.toLowerCase().includes(check.expected.toLowerCase());
    return {
      passed,
      detail: `URL expected "${check.expected}", observed "${currentUrl}".`,
    };
  }
  if (kind === "field_value") {
    const label = check.target || check.expected;
    const loc = await resolveSemanticTarget(page, label);
    const val = (await loc.inputValue().catch(() => null)) ?? (await loc.innerText().catch(() => ""));
    const passed = normalizeText(val).includes(normalizeText(check.expected));
    return {
      passed,
      detail: `Field "${label}" expected "${check.expected}", observed "${val.trim()}".`,
    };
  }

  ensure(client && snapshot, `Check "${kind}" requires a correlated Zendesk ticket.`);
  const { id, base, ticket, comments, audits } = snapshot;
  const events = flattenAuditEvents(audits);

  switch (kind) {
    case "ticket_created": {
      const passed = id > 0 && comments.length > 0;
      return {
        passed,
        detail: `Zendesk #${id} · Ticket created · Observed subject="${String(ticket.subject ?? "")}", comments=${comments.length}.`,
      };
    }

    case "channel": {
      const via = asRecord(ticket.via);
      const viaChannel = String(via.channel ?? "").trim();
      const viaChannelLower = viaChannel.toLowerCase();
      const fromMessaging = ticket.from_messaging_channel === true;

      // Collect official Zendesk via.source metadata across ticket, first comment, and first audit
      // (covers native channels, Sunshine Conversations, and Channel Framework `any_channel` apps
      // such as Instagram Comments, App Store, Play Store, TikTok, Trustpilot, etc.).
      const sourceHints: string[] = [];
      const addHint = (raw: unknown) => {
        const text = String(raw ?? "").trim();
        if (!text || text.length > 200) return;
        if (!sourceHints.some(existing => existing.toLowerCase() === text.toLowerCase())) {
          sourceHints.push(text);
        }
      };
      const collectViaSource = (viaObj: Record<string, unknown>) => {
        if (viaObj.channel) addHint(viaObj.channel);
        const src = asRecord(viaObj.source);
        if (src.rel) addHint(src.rel);
        for (const side of [asRecord(src.from), asRecord(src.to)]) {
          for (const key of ["name", "title", "channel", "service_name", "integration_name"]) {
            if (side[key]) addHint(side[key]);
          }
          const serviceInfo = asRecord(side.service_info);
          for (const key of ["name", "title", "channel", "id"]) {
            if (serviceInfo[key]) addHint(serviceInfo[key]);
          }
        }
      };
      collectViaSource(via);
      if (comments[0]) collectViaSource(asRecord(comments[0].via));
      if (audits[0]) collectViaSource(asRecord(audits[0].via));

      // Also inspect the Zendesk Agent Workspace ticket header ("Via <Channel>") when open in the browser
      let uiViaLabel = "";
      if (typeof page.evaluate === "function") {
        uiViaLabel = await page.evaluate(() => {
          const candidates = Array.from(
            document.querySelectorAll(
              '[data-test-id*="via" i], [data-test-id*="channel" i], header span, [role="main"] span, [role="main"] div',
            ),
          );
          for (const el of candidates) {
            if (el.children.length > 1) continue;
            const text = (el.textContent ?? "").trim();
            if (/^via\s+[A-Za-z0-9][A-Za-z0-9 &/_().-]{1,60}$/i.test(text)) {
              return text;
            }
          }
          return "";
        }).catch(() => "");
        if (uiViaLabel) addHint(uiViaLabel);
      }

      // For Zendesk Channel Framework (`any_channel`), integration apps also tag the subject/tags
      // (e.g. "[IGComments] Bank Instagram Post ...", "instagram", "app_store", "google_play").
      const isAnyChannel = viaChannelLower === "any_channel";
      const subject = String(ticket.subject ?? "").trim();
      const ticketTags = Array.isArray(ticket.tags) ? ticket.tags.map(String) : [];
      const extraChannelEvidence: string[] = [...sourceHints];
      if (isAnyChannel) {
        const bracketMatch = subject.match(/^\[([^\]]{2,40})\]/);
        if (bracketMatch?.[1]) extraChannelEvidence.push(bracketMatch[1]);
        if (subject) extraChannelEvidence.push(subject.slice(0, 120));
        extraChannelEvidence.push(...ticketTags);
      }
      const combinedEvidence = extraChannelEvidence.join(" ").toLowerCase();
      const normalizedEvidence = normalizeText(combinedEvidence);

      const expectedClean = check.expected
        .replace(/^(?:automatically\s+populated\s+to|populated\s+to|channel|source)\s*:\s*/i, "")
        .replace(/^via\s+/i, "")
        .trim();
      const expected = expectedClean.toLowerCase();

      const hasIgEvidence = /\b(?:instagram|igcomments?|ig\s*comments?|ig\s*post|ig\s*dm)\b/i.test(combinedEvidence);
      const isMessagingEvidence = fromMessaging
        || /\b(?:dm|direct(?:\s+message)?|messenger|sunshine|native_messaging|messaging)\b/i.test(combinedEvidence);

      let passed = false;
      if (expected.includes("facebook") && (expected.includes("post") || expected.includes("comment"))) {
        passed = (viaChannelLower === "facebook" && !fromMessaging)
          || (isAnyChannel && /\bfacebook\b/i.test(combinedEvidence) && !/\bmessenger\b/i.test(combinedEvidence));
      } else if (expected.includes("messenger")) {
        passed = viaChannelLower.includes("messenger")
          || (viaChannelLower === "facebook" && fromMessaging)
          || /\bmessenger\b/i.test(combinedEvidence);
      } else if (expected.includes("instagram") && (expected.includes("dm") || expected.includes("direct"))) {
        passed = (viaChannelLower.includes("instagram") && isMessagingEvidence)
          || (hasIgEvidence && isMessagingEvidence);
      } else if (expected.includes("instagram") && (expected.includes("comment") || expected.includes("post"))) {
        passed = (viaChannelLower.includes("instagram") && !isMessagingEvidence)
          || (isAnyChannel && hasIgEvidence && !/\b(?:dm|direct\s+message)\b/i.test(combinedEvidence));
      } else if (expected.includes("instagram") || /^ig\b/.test(expected)) {
        passed = viaChannelLower.includes("instagram") || hasIgEvidence;
      } else if (expected.includes("facebook") || /^fb\b/.test(expected)) {
        passed = viaChannelLower.includes("facebook") || viaChannelLower.includes("messenger") || /\bfacebook\b/i.test(combinedEvidence);
      } else if (expected.includes("email")) {
        passed = viaChannelLower === "email";
      } else if (expected.includes("web") && expected.includes("form")) {
        passed = viaChannelLower === "web" || viaChannelLower === "web_form" || /\bweb\s*form|help\s*center\b/i.test(combinedEvidence);
      } else if (expected.includes("chat") || expected.includes("messaging")) {
        passed = viaChannelLower.includes("chat") || viaChannelLower.includes("messaging") || fromMessaging;
      } else {
        // Universal token matching for any other native, Sunshine, or Channel Framework integration
        // (e.g., WhatsApp, App Store, Google Play, TikTok, LINE, Voice, SMS, Trustpilot, custom apps).
        const stopWords = new Set(["via", "channel", "source", "ticket", "automatically", "populated", "to", "the", "a", "an"]);
        const expectedTokens = normalizeText(expected)
          .split(/\s+/)
          .filter(tok => tok.length > 1 && !stopWords.has(tok));
        passed = expectedTokens.length > 0
          ? expectedTokens.every(tok => normalizedEvidence.includes(tok))
          : Boolean(viaChannelLower && (viaChannelLower.includes(expected) || expected.includes(viaChannelLower)));
      }

      const sourceDetailParts: string[] = [];
      const readableSource = sourceHints.find(h => h.toLowerCase() !== viaChannelLower && !/^any_channel$/i.test(h));
      if (readableSource) sourceDetailParts.push(`source="${readableSource}"`);
      if (uiViaLabel && uiViaLabel !== readableSource) sourceDetailParts.push(`UI="${uiViaLabel}"`);
      if (fromMessaging) sourceDetailParts.push("messaging");
      const extraDesc = sourceDetailParts.length ? ` (${sourceDetailParts.join(", ")})` : "";
      return {
        passed,
        detail: `Zendesk #${id} · Channel · Expected ${check.expected} · Observed via.channel=${viaChannel || "none"}${extraDesc}.`,
      };
    }

    case "requester": {
      const requesterId = Number(ticket.requester_id);
      if (!Number.isSafeInteger(requesterId) || requesterId <= 0) {
        return { passed: false, detail: `Zendesk #${id} · Requester · Ticket has no requester_id.` };
      }
      const user = asRecord((await client(`/api/v2/users/${requesterId}.json`)).user);
      const name = String(user.name ?? "").trim();
      const boundRequesterName = action.params["requester name"]?.trim();
      const expectedRaw = check.expected.trim();
      const isGeneric = /^(?:(?:test|signed[- ]?in|matched|valid|correct|active|linked|facebook|instagram|social)\s+)*(?:customer|requester|profile|user|end[- ]?user|handle)?$/i.test(expectedRaw);
      if (boundRequesterName) {
        const passed = Boolean(name) && normalizeText(name) === normalizeText(boundRequesterName);
        return {
          passed,
          detail: `Zendesk #${id} · Requester · Expected "${boundRequesterName}" · Observed "${name || "unknown"}" (#${requesterId}).`,
        };
      }
      const passed = Boolean(name) && (isGeneric || normalizeText(name).includes(normalizeText(expectedRaw)));
      return {
        passed,
        detail: `Zendesk #${id} · Requester · Expected ${isGeneric ? "matched customer requester" : `"${expectedRaw}"`} · Observed "${name || "unknown"}" (#${requesterId}).`,
      };
    }

    case "routing": {
      const assigneeId = ticket.assignee_id ? Number(ticket.assignee_id) : null;
      const agentAId = routing?.agentAId;
      const agentBId = routing?.agentBId;
      const agentBAssigned = Boolean(agentBId && (
        assigneeId === agentBId
        || events.some(e => e.field_name === "assignee_id" && Number(e.value) === agentBId)
      ));
      const assignedToAgentA = Boolean(agentAId && assigneeId === agentAId);
      const assignedEligible = assigneeId !== null && !agentBAssigned && (!agentAId || assignedToAgentA);
      const agentALabel = routing?.agentAName ? `Agent A (${routing.agentAName})` : "Agent A";
      const agentBLabel = routing?.agentBName ? `Agent B (${routing.agentBName})` : "Agent B";
      const loadStr = routing
        ? `${routing.agentALoad} of ${routing.agentACapacity === null ? "unlimited" : routing.agentACapacity} active tickets`
        : "";
      let detail: string;
      if (assignedEligible) {
        detail = `Ticket #${id} was automatically assigned to Online ${agentALabel}${loadStr ? ` (${loadStr})` : ""}${agentBId ? ` and was not assigned to ${agentBLabel} (Transfers Only)` : ""}.`;
      } else if (agentBAssigned) {
        detail = `Ticket #${id} was assigned to ${agentBLabel} even though they were set to Transfers Only. Check Zendesk Omnichannel routing rules.`;
      } else if (assigneeId === null) {
        detail = `Ticket #${id} was created, but Zendesk did not assign it to Online ${agentALabel}${loadStr ? ` (${loadStr})` : ""} within 45 seconds. Older unassigned tickets in the queue may be waiting ahead of it, or Zendesk routing/skill rules did not match this agent.`;
      } else {
        detail = `Ticket #${id} was assigned to a different agent (#${assigneeId}) instead of Online ${agentALabel}${loadStr ? ` (${loadStr})` : ""}.`;
      }
      return { passed: assignedEligible, detail };
    }

    case "assignment": {
      const assigneeId = ticket.assignee_id ? Number(ticket.assignee_id) : null;
      const assigneeChanges = events.filter(e => e.field_name === "assignee_id" && e.value);
      const passed = assigneeId !== null && assigneeId > 0;
      return {
        passed,
        detail: `Zendesk #${id} · Assignment · Expected assigned agent · Observed assignee=#${assigneeId ?? "none"} (${assigneeChanges.length} assignment event(s)).`,
      };
    }

    case "view": {
      const viewName = (check.target || check.expected).trim();
      const isGenericView = /^(?:assigned\s+ticket|correct\s+view|applicable\s+view|any\s+view|appropriate\s+view)$/i.test(viewName);
      if (isGenericView) {
        const viewsResp = await client("/api/v2/views/active.json").catch(() => ({ views: [] }));
        const activeViews = asRecords(viewsResp.views).filter(v => Number.isSafeInteger(Number(v.id)) && Number(v.id) > 0 && typeof v.title === "string");
        let matchedView: { id: number; title: string } | undefined;
        for (const v of activeViews.slice(0, 20)) {
          const vid = Number(v.id);
          if (await ticketInView(client, vid, id).catch(() => false)) {
            matchedView = { id: vid, title: String(v.title) };
            break;
          }
        }
        if (matchedView && options.storageState && typeof page.goto === "function") {
          const origin = resolveZendeskOrigin(action, undefined, options);
          if (origin) {
            await openView(page, matchedView.title, matchedView.id, origin, Math.max(options.timeout, options.assertionTimeout), options.signal).catch(() => undefined);
          }
        }
        return {
          passed: Boolean(matchedView),
          detail: matchedView
            ? `Zendesk #${id} · View · Observed present in "${matchedView.title}" (#${matchedView.id}).`
            : `Zendesk #${id} · View · Ticket #${id} was not found in active agent views.`,
        };
      }
      const resolved = await findMatchingViewForTicket(client, viewName, id, undefined, options.signal);
      const inView = resolved.matchedInFolder ? true : await ticketInView(client, resolved.view.id, id);
      if (options.storageState && typeof page.goto === "function") {
        const origin = resolveZendeskOrigin(action, undefined, options);
        if (origin) {
          await openView(page, resolved.view.title, resolved.view.id, origin, Math.max(options.timeout, options.assertionTimeout), options.signal).catch(() => undefined);
        }
      }
      return {
        passed: inView,
        detail: `Zendesk #${id} · View · Expected "${viewName}" · Observed ${inView ? `present in "${resolved.view.title}" (#${resolved.view.id})` : `not found in "${resolved.view.title}" (#${resolved.view.id})`}.`,
      };
    }

    case "brand": {
      const brandId = Number(ticket.brand_id);
      const brand = brandId > 0 ? asRecord((await client(`/api/v2/brands/${brandId}.json`)).brand) : {};
      const observed = String(brand.name ?? "");
      const generic = /^(?:(?:configured|default|correct|applicable)\s+)*(?:brand)?$/i.test(check.expected.trim());
      const passed = Boolean(observed) && (
        generic
        || normalizeText(observed) === normalizeText(check.expected)
        || normalizeText(observed).includes(normalizeText(check.expected))
      );
      return {
        passed,
        detail: `Zendesk #${id} · Brand · Expected "${check.expected}" · Observed "${observed || "none"}".`,
      };
    }

    case "group": {
      const groupId = Number(ticket.group_id);
      const group = groupId > 0 ? asRecord((await client(`/api/v2/groups/${groupId}.json`)).group) : {};
      const observed = String(group.name ?? "");
      const generic = /^(?:(?:default|configured|assigned|eligible|correct|applicable)\s+)*(?:group)?$/i.test(check.expected.trim());
      const passed = Boolean(observed) && (
        generic
        || normalizeText(observed) === normalizeText(check.expected)
        || normalizeText(observed).includes(normalizeText(check.expected))
      );
      return {
        passed,
        detail: `Zendesk #${id} · Group · Expected "${check.expected}" · Observed "${observed || "none"}" (#${groupId || "none"}).`,
      };
    }

    case "form": {
      const formId = Number(ticket.ticket_form_id);
      const form = formId > 0 ? asRecord((await client(`/api/v2/ticket_forms/${formId}.json`)).ticket_form) : {};
      const observed = String(form.name ?? "");
      const generic = /^(?:(?:default|configured|applicable|ticket|correct)\s+)*(?:form)?$/i.test(check.expected.trim());
      const passed = Boolean(observed) && (
        generic
        || normalizeText(observed) === normalizeText(check.expected)
        || normalizeText(observed).includes(normalizeText(check.expected))
      );
      return {
        passed,
        detail: `Zendesk #${id} · Form · Expected "${check.expected}" · Observed "${observed || "none"}".`,
      };
    }

    case "skills": {
      const observedSet = new Map<string, string>();
      const addSkill = (raw: unknown) => {
        const text = String(raw ?? "").trim();
        if (!text || text === "-" || text === "--") return;
        const key = normalizeText(text);
        if (key && !observedSet.has(key)) observedSet.set(key, text);
      };

      // 1) Custom ticket fields matching "Skill(s)"
      const customFields = asRecords(ticket.custom_fields);
      const fieldsResp = await client("/api/v2/ticket_fields.json").catch(() => ({ ticket_fields: [] }));
      const skillFieldDefs = asRecords(fieldsResp.ticket_fields).filter(f => /\bskill/i.test(String(f.title ?? "")));
      for (const def of skillFieldDefs) {
        const cf = customFields.find(c => Number(c.id) === Number(def.id));
        if (cf?.value) {
          if (Array.isArray(cf.value)) cf.value.forEach(addSkill);
          else addSkill(cf.value);
        }
      }

      // 2) Zendesk Skills-Based Routing APIs: attribute_values & instance_values
      const unresolvedIds = new Set<string>();
      for (const endpoint of [
        `/api/v2/routing/tickets/${id}/attribute_values.json`,
        `/api/v2/routing/tickets/${id}/instance_values.json`,
      ]) {
        try {
          const sbr = await client(endpoint);
          const list = [
            ...asRecords(sbr.attribute_values),
            ...asRecords(sbr.instance_values),
          ];
          for (const v of list) {
            if (v.name) addSkill(v.name);
            else if (v.attribute_value_name) addSkill(v.attribute_value_name);
            else if (v.attribute_value_id) unresolvedIds.add(String(v.attribute_value_id));
            else if (v.id) unresolvedIds.add(String(v.id));
          }
        } catch {
          // SBR endpoint optional depending on Zendesk plan/permissions
        }
      }

      // Resolve any ID-only SBR entries via /api/v2/routing/attributes.json
      if (unresolvedIds.size > 0 && observedSet.size === 0) {
        try {
          const attrsResp = await client("/api/v2/routing/attributes.json");
          for (const attr of asRecords(attrsResp.attributes)) {
            const attrId = String(attr.id ?? "").trim();
            if (!attrId) continue;
            const valsResp = await client(`/api/v2/routing/attributes/${attrId}/values.json`).catch(() => ({ attribute_values: [] }));
            for (const val of asRecords(valsResp.attribute_values)) {
              if (unresolvedIds.has(String(val.id ?? "")) && val.name) {
                addSkill(val.name);
              }
            }
          }
        } catch {
          // Attribute lookup optional
        }
      }

      // 3) Live Zendesk Agent Workspace left-panel "Skills" field in the open ticket UI
      if (typeof page.evaluate === "function") {
        const uiSkills = await page.evaluate(() => {
          const found: string[] = [];
          const labels = Array.from(document.querySelectorAll("label, [data-garden-id='forms.field_label'], [data-test-id*='skill' i]"));
          for (const label of labels) {
            const text = (label.textContent ?? "").trim();
            if (!/^skills?\s*\*?$/i.test(text)) continue;
            const container = label.closest("[data-garden-id='forms.field'], [data-test-id*='skill' i], [class*='field' i]") ?? label.parentElement;
            if (!container) continue;
            const tags = Array.from(container.querySelectorAll("[data-garden-id='tags.tag_view'], [role='option'][aria-selected='true'], [data-test-id*='tag' i], [data-test-id*='pill' i], [data-test-id*='chip' i]"));
            for (const tag of tags) {
              const t = (tag.textContent ?? "").replace(/×|✕/g, "").trim();
              if (t && t !== "-" && !/^skills?\s*\*?$/i.test(t)) found.push(t);
            }
            const input = container.querySelector("input, [role='combobox']") as HTMLInputElement | null;
            if (input) {
              const val = (input.value || input.textContent || "").trim();
              if (val && val !== "-" && !/^skills?\s*\*?$/i.test(val)) found.push(val);
            }
          }
          return found;
        }).catch(() => [] as string[]);
        uiSkills.forEach(addSkill);
      }

      const observedSkills = [...observedSet.values()];
      const expected = check.expected.trim();
      const generic = /^(?:(?:configured|applicable|assigned|routing|correct)\s+)*(?:skills?)?$/i.test(expected);
      const passed = observedSkills.length > 0 && (
        generic || observedSkills.some(s => normalizeText(s).includes(normalizeText(expected)))
      );
      return {
        passed,
        detail: `Zendesk #${id} · Skills · Expected "${expected}" · Observed [${observedSkills.join(", ") || "none"}].`,
      };
    }

    case "priority": {
      const observed = String(ticket.priority ?? "").trim().toLowerCase();
      const expected = check.expected.trim().toLowerCase();
      const generic = /^(?:(?:configured|assigned|automatic|auto|non[- ]?empty|correct|applicable)\s+)*(?:priority)?$/i.test(expected);
      const passed = Boolean(observed) && (generic || observed === expected);
      return {
        passed,
        detail: `Zendesk #${id} · Priority · Expected ${check.expected} · Observed ${observed || "empty"}.`,
      };
    }

    case "sla": {
      const metricsResp = await client(`${base}/slas/policy_metrics.json`).catch(() => ({ policy_metrics: [] }));
      const activeMetrics = asRecords(metricsResp.policy_metrics);
      const slaInfo = asRecord(ticket.slas);
      const embeddedMetrics = asRecords(slaInfo.policy_metrics);
      const allMetrics = activeMetrics.length > 0 ? activeMetrics : embeddedMetrics;
      const active = allMetrics.filter(m => m.stage === "active" || typeof m.breach_at === "string");
      const priority = String(ticket.priority ?? "none");
      const passed = active.length > 0;
      const summary = active.map(m => `${String(m.metric ?? "metric")}(${String(m.stage ?? "active")})`).join(", ");
      return {
        passed,
        detail: passed
          ? `Zendesk #${id} · SLA · Active SLA timers: ${summary} (priority=${priority}).`
          : `Zendesk #${id} · SLA · Expected matching policy and active timers · Observed no active SLA policy metrics (priority=${priority}).`,
      };
    }

    case "required_fields":
    case "named_fields":
    case "interaction_code": {
      const fieldsResp = await client("/api/v2/ticket_fields.json").catch(() => ({ ticket_fields: [] }));
      const defsById = new Map<number, RecordData>();
      for (const def of asRecords(fieldsResp.ticket_fields)) {
        const fid = Number(def.id);
        if (Number.isSafeInteger(fid)) defsById.set(fid, def);
      }
      const customFields = asRecords(ticket.custom_fields);
      const targetNames = check.fields?.length
        ? check.fields
        : kind === "interaction_code"
          ? ["Interaction Code", "Category"]
          : [];

      if (targetNames.length > 0) {
        const results: string[] = [];
        const missing: string[] = [];
        for (const name of targetNames) {
          const def = [...defsById.values()].find(d => normalizeText(String(d.title ?? "")).includes(normalizeText(name)));
          if (!def) {
            missing.push(`${name}=field-not-found`);
            continue;
          }
          const val = customFields.find(c => Number(c.id) === Number(def.id))?.value;
          const empty = val === null || val === undefined || String(val).trim() === "" || String(val).trim() === "-";
          if (empty) missing.push(`${String(def.title)}=empty`);
          else results.push(`${String(def.title)}=${String(val)}`);
        }
        const passed = missing.length === 0;
        return {
          passed,
          detail: `Zendesk #${id} · Fields · ${passed ? `Verified: ${results.join(", ")}` : `Missing/empty: ${missing.join(", ")}${results.length ? ` (populated: ${results.join(", ")})` : ""}`}.`,
        };
      }

      // Check all required fields on the active ticket form
      const formId = Number(ticket.ticket_form_id);
      const formResp = formId > 0 ? await client(`/api/v2/ticket_forms/${formId}.json`).catch(() => ({} as RecordData)) : ({} as RecordData);
      const form = asRecord(formResp.ticket_form);
      const formFieldIds = Array.isArray(form.ticket_field_ids) ? form.ticket_field_ids.map(Number) : [];
      const emptyRequired: string[] = [];
      for (const fid of formFieldIds) {
        const def = defsById.get(fid);
        if (!def || def.required !== true || def.active === false) continue;
        const type = String(def.type ?? "");
        if (["subject", "description", "status", "tickettype", "priority", "group", "assignee"].includes(type)) continue;
        const val = customFields.find(c => Number(c.id) === fid)?.value;
        if (val === null || val === undefined || String(val).trim() === "") {
          emptyRequired.push(String(def.title ?? `#${fid}`));
        }
      }
      const passed = emptyRequired.length === 0;
      return {
        passed,
        detail: passed
          ? `Zendesk #${id} · Required fields · All required fields on form "${String(form.name ?? formId)}" are populated.`
          : `Zendesk #${id} · Required fields · Empty required fields: ${emptyRequired.join(", ")}.`,
      };
    }

    case "public_reply": {
      const expectedReply = state.sentReplyText || action.params["public reply"] || "";
      const agentPublic = comments.filter(c => c.public === true && c.author_id !== ticket.requester_id);
      const matched = expectedReply
        ? agentPublic.find(c => String(c.body ?? "").includes(expectedReply))
        : agentPublic.at(-1);
      const inAudit = Boolean(matched && events.some(e => e.type === "Comment" && e.public === true));
      const passed = Boolean(matched && inAudit) && (state.customerReplyVerified !== false);
      return {
        passed,
        detail: `Zendesk #${id} · Public reply · Observed ${matched ? `public agent comment (#${String(matched.id ?? "?")})` : "no public agent reply"}${
          state.customerReplyVerified === true ? ", verified on customer channel" : ""
        }.`,
      };
    }

    case "status": {
      const observed = String(ticket.status ?? "").toLowerCase();
      const expectedLower = check.expected.toLowerCase();
      const allowed = expectedLower.includes("solved") && expectedLower.includes("closed")
        ? ["solved", "closed"]
        : expectedLower.includes("hold")
          ? ["hold"]
          : expectedLower.includes("pending")
            ? ["pending"]
            : expectedLower.includes("closed")
              ? ["closed", "solved"]
              : expectedLower.includes("solved")
                ? ["solved", "closed"]
                : [expectedLower];
      const passed = allowed.includes(observed);
      return {
        passed,
        detail: `Zendesk #${id} · Status · Expected ${check.expected} · Observed ${observed || "none"}.`,
      };
    }

    case "escalation": {
      const observedStatus = String(ticket.status ?? "").toLowerCase();
      const formId = Number(ticket.ticket_form_id);
      const formResp = formId > 0 ? await client(`/api/v2/ticket_forms/${formId}.json`).catch(() => ({} as RecordData)) : ({} as RecordData);
      const form = asRecord(formResp.ticket_form);
      const formName = String(form.name ?? "");
      const passed = observedStatus === "hold";
      return {
        passed,
        detail: `Zendesk #${id} · Escalation · Expected On Hold (hold) · Observed status=${observedStatus}, form="${formName || "unknown"}".`,
      };
    }

    case "auto_close": {
      const observedStatus = String(ticket.status ?? "").toLowerCase();
      const pendingEvent = events.filter(e => e.field_name === "status" && String(e.value) === "pending").at(-1);
      const closedEvent = events.find(e => e.field_name === "status" && String(e.value) === "closed");

      // Case 1: Aged ticket already auto-closed after 3 working days
      if (pendingEvent && closedEvent && observedStatus === "closed") {
        const start = Date.parse(String(pendingEvent.time));
        const end = Date.parse(String(closedEvent.time));
        const noCustomerReply = !comments.some(c => c.author_id === ticket.requester_id && Date.parse(String(c.created_at)) > start);
        const passed = noCustomerReply && end > start;
        return {
          passed,
          detail: `Zendesk #${id} · Auto-close · Ticket transitioned pending → closed with no intervening customer reply.`,
        };
      }

      // Case 2: Live test ticket placed in Pending + active Zendesk auto-close automation + business schedule verified
      const automationsResp = await client("/api/v2/automations/active.json").catch(() => ({ automations: [] }));
      const automations = asRecords(automationsResp.automations);
      const autoCloseRule = automations.find(auto => {
        const title = String(auto.title ?? "").toLowerCase();
        const actions = asRecords(auto.actions);
        const closesOrSolves = actions.some(a => a.field === "status" && ["closed", "solved"].includes(String(a.value)));
        const conds = [...asRecords(asRecord(auto.conditions).all), ...asRecords(asRecord(auto.conditions).any)];
        const checksPending = conds.some(c => c.field === "status" && String(c.value) === "pending")
          || conds.some(c => String(c.field ?? "").includes("pending"));
        return closesOrSolves && (checksPending || /auto[- ]?close|pending/i.test(title));
      });
      const schedulesResp = await client("/api/v2/business_hours/schedules.json").catch(() => ({ schedules: [] }));
      const schedules = asRecords(schedulesResp.schedules);
      const passed = observedStatus === "pending" && Boolean(autoCloseRule);
      return {
        passed,
        detail: `Zendesk #${id} · Auto-close · Observed status=${observedStatus}, active auto-close automation=${autoCloseRule ? `"${String(autoCloseRule.title)}" (#${String(autoCloseRule.id)})` : "none"}, schedules=${schedules.length}.`,
      };
    }

    case "session_ended": {
      const endedEvent = events.find(e =>
        /session|conversation|end|messaging/i.test(String(e.type ?? ""))
        || /end_session|session_ended/i.test(String(e.value ?? "")),
      );
      const resolved = ["solved", "closed"].includes(String(ticket.status ?? "").toLowerCase());
      const passed = Boolean(endedEvent || state.sessionEndedClicked || resolved);
      return {
        passed,
        detail: `Zendesk #${id} · End Session · Observed status=${String(ticket.status ?? "unknown")}${endedEvent ? `, event=${String(endedEvent.type)}` : ""}${state.sessionEndedClicked ? ", End session action executed" : ""}.`,
      };
    }

    case "csat_sent": {
      const csatEvent = events.find(e =>
        /satisfaction|csat/i.test(String(e.type ?? ""))
        || /satisfaction|csat/i.test(String(e.field_name ?? ""))
        || /satisfaction|csat/i.test(String(e.value ?? "")),
      );
      const satScore = String(asRecord(ticket.satisfaction_rating).score ?? "").toLowerCase();
      const offered = Boolean(satScore && satScore !== "unoffered");
      const passed = Boolean(csatEvent || offered);
      return {
        passed,
        detail: `Zendesk #${id} · CSAT Sent · Observed satisfaction_rating.score=${satScore || "none"}${csatEvent ? `, event=${String(csatEvent.type ?? csatEvent.field_name)}` : ""}.`,
      };
    }

    case "csat_rating": {
      const sat = asRecord(ticket.satisfaction_rating);
      const score = String(sat.score ?? "").toLowerCase();
      const expected = check.expected.toLowerCase();
      const passed = expected.includes("bad")
        ? score === "bad" || score === "badwithcomment"
        : expected.includes("good")
          ? score === "good" || score === "goodwithcomment"
          : ["good", "goodwithcomment", "bad", "badwithcomment"].includes(score);
      return {
        passed,
        detail: `Zendesk #${id} · CSAT Rating · Expected ${check.expected} · Observed score=${score || "none"}.`,
      };
    }

    case "csat_feedback": {
      const sat = asRecord(ticket.satisfaction_rating);
      const comment = String(sat.comment ?? "").trim();
      const expected = state.csatSubmittedComment || check.expected;
      const generic = /^(?:submitted|stored|recorded|comment|feedback)/i.test(expected.trim());
      const passed = Boolean(comment) && (generic || normalizeText(comment).includes(normalizeText(expected)));
      return {
        passed,
        detail: `Zendesk #${id} · CSAT Feedback · Observed comment="${comment || "none"}".`,
      };
    }

    case "schedule": {
      const scheduleEvent = events.find(e => e.field_name === "schedule_id" || /schedule/i.test(String(e.type ?? "")));
      let scheduleName = "";
      if (scheduleEvent?.value && Number.isSafeInteger(Number(scheduleEvent.value))) {
        const schedResp = await client(`/api/v2/business_hours/schedules/${Number(scheduleEvent.value)}.json`).catch(() => ({} as RecordData));
        const sched = asRecord(schedResp.schedule);
        scheduleName = String(sched.name ?? "");
      }
      const expected = check.expected.trim();
      const generic = /^(?:configured|assigned|schedule)$/i.test(expected);
      const passed = Boolean(scheduleEvent) && (generic || !scheduleName || normalizeText(scheduleName).includes(normalizeText(expected)));
      return {
        passed,
        detail: `Zendesk #${id} · Schedule · Observed ${scheduleName || String(scheduleEvent?.value ?? "none")}.`,
      };
    }

    case "trigger": {
      const triggerEvents = audits.flatMap(a => {
        const via = asRecord(a.via);
        const source = asRecord(via.source);
        const from = asRecord(source.from);
        if (via.channel === "rule" && from.title) return [String(from.title)];
        return [];
      });
      const uniqueTriggers = [...new Set(triggerEvents)];
      const expected = check.expected.trim();
      const generic = /^(?:configured|expected|applied|trigger)$/i.test(expected);
      const passed = uniqueTriggers.length > 0 && (
        generic || uniqueTriggers.some(t => normalizeText(t).includes(normalizeText(expected)))
      );
      return {
        passed,
        detail: `Zendesk #${id} · Trigger · Observed [${uniqueTriggers.join(", ") || "none"}].`,
      };
    }

    case "tags": {
      const tags = Array.isArray(ticket.tags) ? ticket.tags.map(String) : [];
      const expected = check.expected.trim();
      const expectedTags = expected.split(/[,;]+/).map(s => s.trim().toLowerCase()).filter(Boolean);
      const generic = /^(?:configured|expected|applied|tags?)$/i.test(expected);
      const passed = tags.length > 0 && (
        generic || expectedTags.every(et => tags.some(t => t.toLowerCase() === et || t.toLowerCase().includes(et)))
      );
      return {
        passed,
        detail: `Zendesk #${id} · Tags · Expected "${expected}" · Observed [${tags.join(", ") || "none"}].`,
      };
    }

    case "events": {
      const passed = events.length > 0;
      return {
        passed,
        detail: `Zendesk #${id} · Events · Observed ${events.length} ticket audit event(s)${state.eventsOpened ? " (Events panel opened in UI)" : ""}.`,
      };
    }
  }
}

export async function runDynamicWorkflow(
  page: Page,
  action: DynamicAction,
  checks: readonly DynamicCheck[],
  options: RunnerOptions,
  report?: ReportProgress,
): Promise<DynamicWorkflowRunResult> {
  const navUrl = URL.parse(page.url())?.href;
  dynamicWorkflowPreflight(action, navUrl, options, checks);

  const zendeskOrigin = action.usesZendesk ? resolveZendeskOrigin(action, navUrl, options) : undefined;
  const zendesk = zendeskOrigin ? await zendeskClient(page, zendeskOrigin, options, Boolean(options.storageState)) : undefined;

  // Prepare Agent A / Agent B availability changes with guaranteed restoration in finally
  const statusRestorers: Array<() => Promise<void>> = [];
  let routingCtx: RoutingContext | undefined;

  const statusSteps = action.steps.filter((s): s is Extract<DynamicStep, { op: "setAgentStatus" }> => s.op === "setAgentStatus");
  const availChannel = availabilityChannelFor(action.channel);

  try {
    if (statusSteps.length > 0 && zendeskOrigin && zendesk) {
      let agentAInfo: Awaited<ReturnType<typeof resolveAgentStatus>> | undefined;
      let agentBInfo: Awaited<ReturnType<typeof resolveAgentStatus>> | undefined;

      for (const step of statusSteps) {
        if (step.actor === "agent_a") {
          const agentAClient = await zendeskClient(page, zendeskOrigin, options, true, true);
          await report?.(`Setting Agent A status to "${step.status}"...`);
          agentAInfo = await resolveAgentStatus(agentAClient, step.status, availChannel, "Agent A");
          await agentAClient("/api/v2/agent_availabilities/agent_statuses/agents/me", agentAInfo.statusId);
          const restoreId = agentAInfo.currentStatusId;
          if (restoreId && restoreId !== agentAInfo.statusId) {
            statusRestorers.push(async () => {
              await agentAClient("/api/v2/agent_availabilities/agent_statuses/agents/me", restoreId).catch(() => undefined);
            });
          }
        } else {
          ensure(options.transferStorageState, "Connect Agent B (Transfer Only) in Workbook → Connections.");
          const agentBClient = await zendeskClient(page, zendeskOrigin, { ...options, storageState: options.transferStorageState }, true, true);
          await report?.(`Setting Agent B status to "${step.status}"...`);
          agentBInfo = await resolveAgentStatus(agentBClient, step.status, availChannel, "Agent B (Transfer Only)");
          await agentBClient("/api/v2/agent_availabilities/agent_statuses/agents/me", agentBInfo.statusId);
          const restoreId = agentBInfo.currentStatusId;
          if (restoreId && restoreId !== agentBInfo.statusId) {
            statusRestorers.push(async () => {
              await agentBClient("/api/v2/agent_availabilities/agent_statuses/agents/me", restoreId).catch(() => undefined);
            });
          }
        }
      }

      if (agentAInfo && agentBInfo && agentAInfo.agentId === agentBInfo.agentId) {
        throw new SubmittedTicketLookupError(
          `Agent A and Agent B (Transfer Only) are signed in as the same Zendesk user (#${agentAInfo.agentId}). Sign in with a second, separate Zendesk agent account for Agent B in Workbook → Connections.`,
        );
      }

      if (agentAInfo) {
        const availA = await inspectAgentAvailability(zendesk, agentAInfo.agentId, availChannel);
        if (availA.maxCapacity !== null && availA.workItems >= availA.maxCapacity) {
          const agentLabel = agentAInfo.agentName ? `Agent A (${agentAInfo.agentName})` : "Agent A";
          const qaReason = `${agentLabel} is Online, but their Zendesk queue is already at full capacity (${availA.workItems} of ${availA.maxCapacity} active tickets). Zendesk cannot assign a new test ticket until existing tickets in their queue are solved/closed or unassigned backlog tickets are cleared.`;
          const outcomes: Observation[] = checks.map((check, idx) => ({
            passed: false,
            detail: idx === 0 || check.kind === "routing" || check.kind === "assignment"
              ? qaReason
              : `Not checked because ${agentLabel}'s Zendesk queue is already at full capacity (${availA.workItems} of ${availA.maxCapacity} active tickets).`,
          }));
          return {
            outcomes,
            detail: qaReason,
          };
        }
        routingCtx = {
          agentAId: agentAInfo.agentId,
          ...(agentAInfo.agentName ? { agentAName: agentAInfo.agentName } : {}),
          agentAStatus: availA.status || agentAInfo.statusName.toLowerCase(),
          agentALoad: availA.workItems,
          agentACapacity: availA.maxCapacity,
          agentAGroups: availA.groups,
          agentASkills: availA.skills,
          ...(agentBInfo
            ? {
              agentBId: agentBInfo.agentId,
              ...(agentBInfo.agentName ? { agentBName: agentBInfo.agentName } : {}),
              agentBStatus: agentBInfo.statusName.toLowerCase(),
            }
            : {}),
          agentBAssigned: false,
        };
      }
    }

    let snapshot: TicketSnapshot | undefined;
    let createdInRun = false;
    const state: {
      sentReplyText?: string;
      customerReplyVerified?: boolean;
      csatSubmittedRating?: string;
      csatSubmittedComment?: string;
      eventsOpened?: boolean;
      escalatedFormName?: string;
      appliedMacroTitle?: string;
      sessionEndedClicked?: boolean;
    } = {};

    const ensureTicketOpen = async () => {
      if (!snapshot && zendesk) {
        snapshot = await correlateZendeskTicket(zendesk, action, createdInRun, options, report);
      }
      if (snapshot && zendeskOrigin && options.storageState && typeof page.goto === "function") {
        await openTicketInZendeskUi(page, zendeskOrigin, snapshot.id, Math.max(options.timeout, options.assertionTimeout), options.signal);
      }
    };

    for (const step of action.steps) {
      options.signal?.throwIfAborted();
      try {
      switch (step.op) {
        case "setAgentStatus":
          // Already applied above with guaranteed restoration
          break;

        case "customerSend": {
          const text = step.text || action.message || `QA automated test ${action.reference ?? ""}`.trim();
          const destUrl = step.destinationUrl || action.customerUrl;
          await report?.(`Sending customer interaction via ${dynamicChannelLabel(step.channel)}...`);
          const summary = await sendCustomerInteraction(page, {
            channel: step.channel,
            url: destUrl,
            message: text,
            reference: action.reference,
            recipient: step.recipient || action.params.recipient || action.params.to,
            subject: step.subject || action.params.subject,
          }, options);
          createdInRun = true;
          await report?.(summary);
          break;
        }

        case "correlateTicket": {
          ensure(zendesk, "Zendesk client is required to correlate the ticket.");
          if (step.strategy === "linked_case" && !action.ticketId && !step.ticketId) {
            throw new SubmittedTicketLookupError(
              `Select the ticket creation case ${step.sourceCase ?? action.sourceCaseKey ?? "upstream"} in the same run.`,
            );
          }
          const effectiveAction = step.ticketId ? { ...action, ticketId: step.ticketId } : action;
          snapshot = await correlateZendeskTicket(zendesk, effectiveAction, createdInRun, options, report);
          await report?.(`Correlated Zendesk ticket #${snapshot.id}.`);
          break;
        }

        case "observeOffer": {
          ensure(zendesk && zendeskOrigin, "Zendesk is required to observe Omnichannel offer.");
          if (typeof page.goto === "function" && !page.url().startsWith(zendeskOrigin)) {
            await page.goto(`${zendeskOrigin}/agent/`, { waitUntil: "domcontentloaded", timeout: options.timeout });
          }
          const offerDeadline = Date.now() + 20_000;
          while (Date.now() < offerDeadline) {
            options.signal?.throwIfAborted();
            const acceptBtn = page.getByRole("button", { name: /^accept$/i }).filter({ visible: true }).first();
            if (step.accept && await acceptBtn.isVisible({ timeout: 500 }).catch(() => false)) {
              await acceptBtn.click({ timeout: options.timeout });
              await delay(1500, undefined, { signal: options.signal });
              break;
            }
            if (snapshot) {
              snapshot = await loadTicketSnapshot(zendesk, snapshot.id);
              if (snapshot.ticket.assignee_id) break;
            }
            await delay(1500, undefined, { signal: options.signal });
          }
          break;
        }

        case "openTicket":
          await ensureTicketOpen();
          break;

        case "openTicketEvents":
          await ensureTicketOpen();
          state.eventsOpened = await openTicketEventsInZendeskUi(page, options.timeout, options.signal);
          break;

        case "openView": {
          ensure(zendesk && zendeskOrigin, "Zendesk is required to open a view.");
          if (snapshot) {
            const resolved = await findMatchingViewForTicket(zendesk, step.viewName, snapshot.id, undefined, options.signal);
            await openView(page, resolved.view.title, resolved.view.id, zendeskOrigin, options.timeout, options.signal);
          }
          break;
        }

        case "switchForm": {
          await ensureTicketOpen();
          ensure(zendesk && snapshot, "A ticket is required to switch ticket forms.");
          const formsResp = await zendesk("/api/v2/ticket_forms.json").catch(() => ({ ticket_forms: [] }));
          const forms = asRecords(formsResp.ticket_forms).filter(f => f.active !== false);
          const wanted = normalizeText(step.formName);
          const matched = forms.find(f => normalizeText(String(f.name ?? "")) === wanted)
            ?? forms.find(f => normalizeText(String(f.name ?? "")).includes(wanted))
            ?? forms.find(f => /escalat/i.test(wanted) && /escalat|non[- ]?fcr/i.test(String(f.name ?? "")));
          if (matched?.name) {
            state.escalatedFormName = String(matched.name);
            await setZendeskFieldInUi(page, "Form", String(matched.name), options.timeout, options.signal);
          }
          break;
        }

        case "applyMacro": {
          await ensureTicketOpen();
          ensure(zendesk, "Zendesk is required to apply a macro.");
          const macrosResp = await zendesk("/api/v2/macros/active.json").catch(() => ({ macros: [] }));
          const macros = asRecords(macrosResp.macros);
          const query = normalizeText(step.macroQuery || step.category || "fcr");
          const chosen = macros.find(m => normalizeText(String(m.title ?? "")).includes(query))
            ?? macros[0];
          if (chosen?.title) {
            const fullTitle = String(chosen.title);
            const leafTitle = fullTitle.split("::").map(part => part.trim()).filter(Boolean).at(-1) ?? fullTitle;
            state.appliedMacroTitle = fullTitle;
            await report?.(`Applying Zendesk macro "${leafTitle}"...`);

            const macroTrigger = page.locator([
              '[data-test-id="ticket-footer-macro-menu-autocomplete"]',
              'button[aria-label*="Apply macro" i]',
              'input[placeholder*="Apply macro" i]',
            ].join(", "))
              .or(page.getByRole("button", { name: /apply macro/i }))
              .or(page.getByText("Apply macro", { exact: true }))
              .filter({ visible: true })
              .first();

            if (await macroTrigger.isVisible({ timeout: 5000 }).catch(() => false)) {
              await macroTrigger.click({ timeout: options.timeout });
              await delay(400, undefined, { signal: options.signal });

              // Type the leaf macro title into the active macro search input
              const searchBox = page.locator([
                '[data-test-id="ticket-footer-macro-menu-autocomplete"] input:visible',
                'input[placeholder*="Apply macro" i]:visible',
                'input[aria-label*="Apply macro" i]:visible',
                'input[aria-autocomplete="list"]:visible',
              ].join(", ")).first();
              if (await searchBox.isVisible({ timeout: 1000 }).catch(() => false)) {
                await searchBox.fill(leafTitle, { timeout: 3000 }).catch(() => undefined);
              } else {
                await page.keyboard?.type(leafTitle, { delay: 15 }).catch(() => undefined);
              }
              await delay(600, undefined, { signal: options.signal });

              const leafExact = new RegExp(`^${leafTitle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i");
              const item = page.getByRole("option", { name: leafExact })
                .or(page.getByRole("menuitem", { name: leafExact }))
                .or(page.getByText(leafTitle, { exact: true }))
                .or(page.getByText(leafTitle, { exact: false }))
                .filter({ visible: true })
                .first();
              if (await item.isVisible({ timeout: 3000 }).catch(() => false)) {
                await item.click({ timeout: Math.min(options.timeout, 5000) });
                await delay(800, undefined, { signal: options.signal });
              } else {
                // Fallback: press Enter on the top filtered match, or close via Escape
                await page.keyboard?.press("Enter").catch(() => undefined);
                await delay(500, undefined, { signal: options.signal });
                await page.keyboard?.press("Escape").catch(() => undefined);
                await delay(250, undefined, { signal: options.signal });
              }
            }
          }
          break;
        }

        case "fillRequiredFields": {
          await ensureTicketOpen();
          ensure(zendesk && snapshot, "A ticket is required to complete required fields.");

          // Ensure ticket has an assignee ("take it") since Assignee* is required before solving/closing
          if (!snapshot.ticket.assignee_id) {
            const takeIt = page.getByRole("button", { name: /^take it$/i })
              .or(page.getByText("take it", { exact: true }))
              .filter({ visible: true })
              .first();
            if (await takeIt.isVisible({ timeout: 1500 }).catch(() => false)) {
              await scrollToCenter(takeIt);
              await takeIt.click({ timeout: 4000 }).catch(() => undefined);
              await delay(300, undefined, { signal: options.signal });
            }
          }

          const formId = Number(snapshot.ticket.ticket_form_id);
          const formResp = formId > 0 ? await zendesk(`/api/v2/ticket_forms/${formId}.json`).catch(() => ({} as RecordData)) : ({} as RecordData);
          const form = asRecord(formResp.ticket_form);
          const formFieldIds = Array.isArray(form.ticket_field_ids) ? form.ticket_field_ids.map(Number) : [];
          const fieldsResp = await zendesk("/api/v2/ticket_fields.json").catch(() => ({ ticket_fields: [] }));
          const defsById = new Map<number, RecordData>();
          for (const def of asRecords(fieldsResp.ticket_fields)) {
            if (Number.isSafeInteger(Number(def.id))) defsById.set(Number(def.id), def);
          }
          const customFields = asRecords(snapshot.ticket.custom_fields);
          const systemTypes = new Set(["subject", "description", "status", "tickettype", "group", "assignee", "requester"]);
          for (const fid of formFieldIds) {
            const def = defsById.get(fid);
            if (!def || def.required !== true || def.active === false) continue;
            const fieldType = String(def.type ?? "").toLowerCase();
            if (systemTypes.has(fieldType)) continue;
            const title = String(def.title ?? "").trim();
            if (!title) continue;
            const existing = customFields.find(c => Number(c.id) === fid)?.value;
            if (existing !== null && existing !== undefined && String(existing).trim() !== "" && String(existing).trim() !== "-") continue;
            const overrideVal = step.overrides?.[title];
            const optionsList = asRecords(def.custom_field_options);
            const chosenValue = overrideVal
              || String(optionsList[0]?.name ?? optionsList[0]?.value ?? "QA Automated");
            await setZendeskFieldInUi(page, title, chosenValue, options.timeout, options.signal, {
              skipIfPopulated: true,
              allowFirstOption: !overrideVal,
            });
          }
          // Also auto-fill any conditional required fields marked with "*" in the live ticket form DOM
          await fillVisibleAsteriskRequiredFields(page, options.timeout, options.signal, step.overrides);
          break;
        }

        case "setField": {
          await ensureTicketOpen();
          ensure(zendesk && snapshot, "A ticket is required to set a ticket field.");
          let valueToSet = step.value;
          if (!valueToSet && normalizeText(step.fieldName) === "priority" && action.params["auto priority"] !== "yes") {
            const currentPriority = String(snapshot.ticket.priority ?? "").trim();
            if (!currentPriority) {
              valueToSet = await discoverSlaPriority(zendesk);
              if (valueToSet) {
                valueToSet = valueToSet.charAt(0).toUpperCase() + valueToSet.slice(1);
                await report?.(`Setting Priority to "${valueToSet}" so Zendesk attaches the matching SLA policy.`);
              }
            }
          }
          if (valueToSet) {
            const changed = await setZendeskFieldInUi(page, step.fieldName, valueToSet, options.timeout, options.signal);
            if (changed) {
              const currentStatus = String(snapshot.ticket.status ?? "open") as "new" | "open" | "pending" | "hold" | "solved" | "closed";
              await submitZendeskTicketWithStatus(page, currentStatus === "new" ? "open" : currentStatus, options.timeout, options.signal);
              snapshot = await loadTicketSnapshot(zendesk, snapshot.id);
            }
          }
          break;
        }

        case "sendPublicReply": {
          await ensureTicketOpen();
          const replyText = step.text
            || action.params["public reply"]
            || `QA automated public reply ${action.reference ?? ""}`.trim();
          state.sentReplyText = replyText;

          await switchComposerToPublicReply(page, options.timeout, options.signal);

          const composer = page.locator([
            '[data-test-id="omnicomposer-rich-text-ckeditor"][contenteditable="true"]',
            '[data-test-id="omnicomposer-rich-text-ckeditor"] [contenteditable="true"]',
            '[data-test-id="omnicomposer-rich-text-ckeditor"] .ck-content',
            '[data-test-id="omnicomposer-textarea"]',
            '[role="textbox"][aria-label*="Public reply" i]',
            '[role="textbox"][aria-label*="Reply" i]',
            '[role="textbox"][aria-label*="Comment" i]',
            '[role="textbox"][contenteditable="true"]',
            '.ck-editor__editable[contenteditable="true"]',
          ].join(", ")).filter({ visible: true }).last();
          await composer.waitFor({ state: "visible", timeout: options.timeout });
          await scrollToCenter(composer);
          await composer.click({ timeout: options.timeout });
          await composer.fill(replyText, { timeout: options.timeout }).catch(async () => {
            await page.keyboard?.insertText(replyText);
          });
          const hasExplicitStatusStep = action.steps.some(s => s.op === "setStatus");
          if (!hasExplicitStatusStep) {
            const sendBtn = page.getByRole("button", { name: /^send$/i })
              .or(page.getByRole("button", { name: /^submit(?:\s+as\s+.+)?$/i }))
              .filter({ visible: true })
              .first();
            await sendBtn.click({ timeout: options.timeout });
            await delay(1200, undefined, { signal: options.signal });
          }
          break;
        }

        case "setStatus": {
          await ensureTicketOpen();
          await submitZendeskTicketWithStatus(page, step.status, options.timeout, options.signal);
          if (zendesk && snapshot) {
            await delay(1000, undefined, { signal: options.signal });
            snapshot = await loadTicketSnapshot(zendesk, snapshot.id);
          }
          break;
        }

        case "endSession": {
          await ensureTicketOpen();
          const endBtn = page.getByRole("button", { name: /^(?:end session|end conversation|close session)$/i })
            .filter({ visible: true })
            .first();
          if (await endBtn.isVisible({ timeout: 3000 }).catch(() => false)) {
            await endBtn.click({ timeout: options.timeout });
            const confirm = page.getByRole("button", { name: /^(?:end session|confirm|yes|end)$/i }).filter({ visible: true }).last();
            if (await confirm.isVisible({ timeout: 2000 }).catch(() => false)) {
              await confirm.click({ timeout: options.timeout });
            }
            state.sessionEndedClicked = true;
            await delay(1500, undefined, { signal: options.signal });
          }
          if (zendesk && snapshot) {
            snapshot = await loadTicketSnapshot(zendesk, snapshot.id);
          }
          break;
        }

        case "customerVerifyReply": {
          const expectedReply = step.expectedText || state.sentReplyText || action.params["public reply"] || "";
          if (expectedReply) {
            await report?.(`Verifying agent reply on customer ${dynamicChannelLabel(step.channel)}...`);
            await verifyCustomerReply(page, {
              channel: step.channel,
              url: action.customerUrl,
              expectedReply,
              subject: action.params.subject,
            }, options);
            state.customerReplyVerified = true;
          }
          break;
        }

        case "customerSubmitCsat": {
          await report?.(`Submitting ${step.rating} CSAT rating via ${dynamicChannelLabel(step.channel)}...`);
          const submitted = await submitCustomerCsat(page, {
            channel: step.channel,
            url: action.customerUrl,
            rating: step.rating,
            comment: step.comment,
          }, options);
          state.csatSubmittedRating = submitted.ratingClicked;
          if (step.comment) state.csatSubmittedComment = step.comment;
          await delay(2000, undefined, { signal: options.signal });
          if (zendesk && snapshot) {
            snapshot = await loadTicketSnapshot(zendesk, snapshot.id);
          }
          break;
        }

        case "navigate": {
          assertApprovedUrl(step.url, options.origins);
          await page.goto(step.url, { waitUntil: "domcontentloaded", timeout: options.timeout });
          break;
        }

        case "clickSemantic": {
          const loc = await resolveSemanticTarget(page, step.target, step.role);
          await loc.click({ timeout: options.timeout });
          break;
        }

        case "fillSemantic": {
          const loc = await resolveSemanticTarget(page, step.target);
          await loc.fill(step.value, { timeout: options.timeout });
          break;
        }

        case "selectSemantic": {
          const loc = await resolveSemanticTarget(page, step.target);
          const tag = await loc.evaluate(el => el.tagName.toLowerCase()).catch(() => "");
          if (tag === "select") {
            await loc.selectOption({ label: step.option }, { timeout: options.timeout }).catch(async () => {
              await loc.selectOption(step.option, { timeout: options.timeout });
            });
          } else {
            await loc.click({ timeout: options.timeout });
            const opt = page.getByRole("option", { name: new RegExp(`^${step.option.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i") })
              .or(page.getByText(step.option, { exact: true }))
              .filter({ visible: true })
              .first();
            await opt.click({ timeout: options.timeout });
          }
          break;
        }

        case "waitVisible": {
          const loc = await resolveSemanticTarget(page, step.target);
          await loc.waitFor({ state: "visible", timeout: options.timeout });
          break;
        }
      }
      } catch (stepError) {
        if (stepError instanceof SubmittedTicketLookupError) throw stepError;
        const msg = stepError instanceof Error ? stepError.message.split("\n")[0] : String(stepError);
        throw new SubmittedTicketLookupError(`Step "${step.op}" failed: ${msg}`);
      }
    }

    // If routing or assignment check is requested and ticket is still unassigned, keep Agent A online up to 45s polling every 2s.
    const wantsRoutingPoll = checks.some(c => c.kind === "routing" || c.kind === "assignment");
    if (wantsRoutingPoll && zendesk && snapshot && !snapshot.ticket.assignee_id) {
      const routeDeadline = Date.now() + 45_000;
      await report?.(`Waiting up to 45s for Omnichannel routing on Zendesk ticket #${snapshot.id}...`);
      while (Date.now() < routeDeadline) {
        options.signal?.throwIfAborted();
        await delay(2000, undefined, { signal: options.signal });
        snapshot = await loadTicketSnapshot(zendesk, snapshot.id);
        if (snapshot.ticket.assignee_id) break;
      }
    } else if (zendesk && snapshot) {
      // Refresh ticket snapshot before evaluating assertions
      snapshot = await loadTicketSnapshot(zendesk, snapshot.id);
    }

    // Open ticket in Zendesk UI (and Events panel when helpful) for visual screenshot evidence
    const needsEventsPanel = checks.some(c =>
      ["events", "schedule", "trigger", "tags", "sla", "csat_sent", "csat_rating", "csat_feedback", "session_ended", "routing"].includes(c.kind),
    );
    if (snapshot && zendeskOrigin && options.storageState && typeof page.goto === "function") {
      const checksOnlyView = checks.length > 0 && checks.every(c => c.kind === "view");
      if (!checksOnlyView) {
        await openTicketInZendeskUi(page, zendeskOrigin, snapshot.id, Math.max(options.timeout, options.assertionTimeout), options.signal).catch(() => undefined);
        if (needsEventsPanel && !state.eventsOpened) {
          state.eventsOpened = await openTicketEventsInZendeskUi(page, options.timeout, options.signal);
        }
      }
    }

    const outcomes: Observation[] = [];
    for (const check of checks) {
      const outcome = await evaluateDynamicCheck(page, zendesk, action, check, snapshot, routingCtx, state, options);
      outcomes.push(outcome);
    }

    // Open Ticket Events on any failure so QA screenshot includes full trigger/schedule/tag context
    if (snapshot && zendeskOrigin && options.storageState && !state.eventsOpened && outcomes.some(o => !o.passed)) {
      await openTicketInZendeskUi(page, zendeskOrigin, snapshot.id, Math.min(options.timeout, 8000), options.signal).catch(() => undefined);
      await openTicketEventsInZendeskUi(page, Math.min(options.timeout, 5000), options.signal).catch(() => false);
    }

    let requesterName: string | undefined;
    if (zendesk && snapshot?.ticket.requester_id) {
      try {
        const u = asRecord((await zendesk(`/api/v2/users/${positiveId(snapshot.ticket.requester_id)}.json`)).user);
        if (typeof u.name === "string" && u.name.trim()) requesterName = u.name.trim();
      } catch {
        // optional
      }
    }

    return {
      ...(snapshot ? { id: snapshot.id } : {}),
      ...(requesterName ? { requesterName } : {}),
      outcomes,
      detail: snapshot ? `Completed dynamic workflow on Zendesk ticket #${snapshot.id}.` : "Completed dynamic browser workflow.",
    };
  } finally {
    for (const restore of statusRestorers.reverse()) {
      await restore().catch(() => undefined);
    }
  }
}
