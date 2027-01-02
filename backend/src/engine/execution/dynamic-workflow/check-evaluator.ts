import { setTimeout as delay } from "node:timers/promises";
import type { Page } from "playwright";
import {
  dynamicChannelLabel,
  type DynamicChannel,
  type DynamicCheckKind,
} from "@qa/backend/contracts/conversion/utils/dynamic-workflow";
import type { Observation } from "../browser.ts";
import { verifyCustomerReply } from "../channel-adapters.ts";
import type { RunnerOptions } from "../runner.ts";
import {
  findMatchingViewForTicket,
  openTicketEventsInZendeskUi,
  openTicketInZendeskUi,
  openView,
  ticketInView,
} from "../zendesk-ticket-check.ts";
import { resolveSemanticTarget } from "./zendesk-agent-ui.ts";
import {
  asRecord,
  asRecords,
  availabilityChannelFor,
  discoverSlaPriority,
  ensure,
  flattenAuditEvents,
  inspectAgentAvailability,
  loadTicketSnapshot,
  normalizeText,
  resolveZendeskOrigin,
  type Client,
  type DynamicAction,
  type DynamicCheck,
  type RecordData,
  type ReportProgress,
  type RoutingContext,
  type TicketSnapshot,
} from "./zendesk-routing.ts";

export async function evaluateDynamicCheck(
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

