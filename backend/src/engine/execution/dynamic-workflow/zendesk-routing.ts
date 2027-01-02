import { setTimeout as delay } from "node:timers/promises";
import type { PlannedAction, PlannedAssertion } from "@qa/backend/contracts/conversion/types/conversion.types";
import {
  browserAccountForDynamicChannel,
  dynamicChannelLabel,
  type DynamicChannel,
  type DynamicStep,
} from "@qa/backend/contracts/conversion/utils/dynamic-workflow";
import { assertApprovedUrl, type Observation } from "../browser.ts";
import { facebookPost } from "@qa/backend/contracts/execution/facebook-page";
import { facebookMessagesUrl, facebookMessengerThreadId } from "@qa/backend/contracts/execution/browser-account-session";
import type { RunnerOptions } from "../runner.ts";
import { SubmittedTicketLookupError } from "../zendesk-api.ts";
import type { zendeskClient } from "../zendesk-ticket-check.ts";

export type DynamicAction = Extract<PlannedAction, { type: "dynamicWorkflow" }>;
export type DynamicCheck = Extract<PlannedAssertion, { type: "dynamicCheck" }>;
export type RecordData = Record<string, unknown>;
export type Client = Awaited<ReturnType<typeof zendeskClient>>;
export type ReportProgress = (message: string) => Promise<void>;

export interface TicketSnapshot {
  id: number;
  base: string;
  ticket: RecordData;
  comments: RecordData[];
  audits: RecordData[];
}

export interface RoutingContext {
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

export function ensure(condition: unknown, message: string): asserts condition {
  if (!condition) throw new SubmittedTicketLookupError(message);
}

export function asRecord(value: unknown): RecordData {
  return value && typeof value === "object" ? value as RecordData : {};
}

export function asRecords(value: unknown): RecordData[] {
  return Array.isArray(value) ? value.map(asRecord) : [];
}

export function positiveId(value: unknown, label = "record"): number {
  const id = Number(value);
  ensure(Number.isSafeInteger(id) && id > 0, `Zendesk did not provide a valid ${label} ID.`);
  return id;
}

export function normalizeText(value: string): string {
  return value.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase();
}

export function normalizeAgentStatusName(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\btransfers\s+only\b/g, "transfer only")
    .trim();
}

export function resolveZendeskOrigin(action: DynamicAction, navUrl: string | undefined, options: RunnerOptions): string | undefined {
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

export function availabilityChannelFor(channel: DynamicChannel): "messaging" | "support" | "email" {
  if (channel === "facebook_messenger" || channel === "instagram_dm" || channel === "web_chat") {
    return "messaging";
  }
  if (channel === "email") return "email";
  return "support";
}

export function needsAgentUi(steps: readonly DynamicStep[]): boolean {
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

export async function resolveAgentStatus(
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

export async function inspectAgentAvailability(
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

export async function loadTicketSnapshot(client: Client, ticketId: number): Promise<TicketSnapshot> {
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

export function flattenAuditEvents(audits: readonly RecordData[]): RecordData[] {
  return audits.flatMap(audit =>
    asRecords(audit.events).map(event => ({
      ...event,
      time: String(audit.created_at ?? ""),
      actor: audit.author_id,
      via: audit.via,
    })),
  );
}

export async function correlateZendeskTicket(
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


export async function discoverSlaPriority(client: Client): Promise<string | undefined> {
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

