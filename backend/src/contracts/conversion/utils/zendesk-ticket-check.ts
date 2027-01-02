import type { BrowserAuthoringQuestion, BrowserAuthoringSource } from "./browser-authoring.js";
import { zendeskOrigin } from "./social-authoring.js";
import { socialSearchReference } from "./social-ticket.js";

export const ticketCheckResource = "zendesk_ticket_check";
export const ticketCheckPrecondition = "A Zendesk test account can access the ticket and the requested view or field.";
export const ticketCheckFields = ["view", "brand", "group", "form", "status", "priority", "assignee_id", "requester_id", "channel"] as const;
type Field = typeof ticketCheckFields[number];

export function isTicketCheck(expected?: string | null) {
  return /^Zendesk ticket check: /m.test(expected ?? "");
}

function checkFor(steps: string[], expected: string): { field: Field; value: string } | undefined {
  const [first, second] = steps;
  const view = first?.match(/^(?:agent )?(?:opens?|navigates? to|go(?:es)? to) (?:the )?(.+?)(?: view)?$/i);
  const membership = expected.match(/^(?:the )?ticket (?:should be in (?:this |the )?|appears in (?:the )?)(.+?)(?: view)?$/i);
  if (view && membership && (steps.length === 1 || (steps.length === 2 && /^locate the created .+ ticket$/i.test(second!)))) {
    const name = view[1]!.trim();
    if (name.toLowerCase() === membership[1]!.trim().toLowerCase()) return { field: "view", value: name };
    if (name.toLowerCase() === membership[1]!.trim().toLowerCase() + " group") return { field: "view", value: name };
  }
  const body = steps.length === 2 && /^(?:agent )?opens? (?:an? |the )?(?:assigned )?ticket$/i.test(first!) ? second : steps.length === 1 ? first : undefined;
  if (!body) return;
  const panel = /^(?:agent )?checks? (?:the )?left panel fields$/i.test(body);
  const brand = expected.match(/^brand should be (.+)$/i);
  if (brand && (panel || /^check the brand field in the left panel$/i.test(body))) return { field: "brand", value: brand[1]! };
  const group = expected.match(/^ticket is automatically assigned to (?:the )?(.+?) group$/i);
  if (group && panel) return { field: "group", value: group[1]! };
  const form = expected.match(/^ticket form should be:?\s+(.+)$/i);
  if (form && (panel || /^check the ticket form in the left panel$/i.test(body))) return { field: "form", value: form[1]! };
  const status = expected.match(/^(?:ticket )?status (?:should be|is|=) (new|open|pending|on hold|hold|solved|closed)$/i);
  if (status && /^(?:agent )?(?:reviews?|checks?|verifies) (?:the )?(?:ticket )?status$/i.test(body)) {
    return { field: "status", value: status[1]!.toLowerCase().replace("on hold", "hold") };
  }
  const priority = expected.match(/^(?:ticket )?priority (?:should be|is|=) (low|normal|high|urgent)$/i);
  if (priority && /^(?:agent )?(?:reviews?|checks?|verifies) (?:the )?(?:ticket )?priority$/i.test(body)) {
    return { field: "priority", value: priority[1]!.toLowerCase() };
  }
  const identity = expected.match(/^(assignee|requester) ID (?:should be|is|=) ([1-9]\d*)$/i);
  if (identity && new RegExp("^(?:agent )?(?:reviews?|checks?|verifies) (?:the )?" + identity[1] + "(?: ID)?$", "i").test(body)) {
    return { field: identity[1]!.toLowerCase() === "assignee" ? "assignee_id" : "requester_id", value: identity[2]! };
  }
  if (/^(?:agent checks? (?:a )?reflected channel under ticket subject|check channel\/source under ticket subject or conversation header)$/i.test(body)
    && /^(?:automatically populated to: via email|channel\/source should show email)$/i.test(expected)) {
    return { field: "channel", value: "email" };
  }
}

export function resolveZendeskTicketCheck(source: BrowserAuthoringSource, fields: Map<string, string>) {
  const steps = (source.testSteps ?? "").split(/\r?\n/).map(line => line.trim().replace(/^(?:\d+[.)]\s*)+/, "").replace(/\.$/, "")).filter(Boolean);
  if (/^(?:(?:the )?agent )?(?:log(?:s)? ?in|sign(?:s)? ?in)(?: (?:to|into) zendesk)?(?: as (?:an? |the )?agent)?$/i.test(steps[0] ?? "")) steps.shift();
  const check = checkFor(steps, (source.expectedOutput ?? "").trim().replace(/\.$/, ""));
  if (!check) return;
  const ticket = fields.get("ticketid");
  const linked = fields.get("ticketsourcecase") || fields.get("socialsourcecase") || fields.get("submissioncase");
  if (!ticket && !fields.has("ticketsourcecase") && check.field !== "view" && /^facebook (?:post|message|messenger)$/i.test(source.channel?.trim() ?? "")
    && ["brand", "group", "form"].includes(check.field)) return;
  const questions: BrowserAuthoringQuestion[] = [];
  const search = fields.get("zendesksearch") ?? "";
  const configured = fields.get("zendeskurl") || fields.get("zendesksubdomain");
  const url = fields.get("url") ?? "";
  const origin = configured ? zendeskOrigin(configured) : socialSearchReference(search) ? new URL(search).origin :
    zendeskOrigin(url.replace(/\/(?:agent\/?|api\/v2\/users\/me\.json)$/i, ""));
  if (!origin) questions.push({ field: "Zendesk URL", prompt: "Which Zendesk test account contains this ticket? Enter its subdomain or account URL." });
  if ((!ticket && !linked) || (ticket && (linked || !/^[1-9]\d*$/.test(ticket) || !Number.isSafeInteger(Number(ticket))))) {
    questions.push({ field: "Ticket reference", prompt: "Enter the Zendesk ticket ID or select the case that created it." });
  }
  const viewId = fields.get("viewid");
  if (check.field === "view" && viewId && (!/^[1-9]\d*$/.test(viewId) || !Number.isSafeInteger(Number(viewId)))) {
    questions.push({ field: "View ID", prompt: "Enter the numeric Zendesk view ID." });
  }
  const target = origin ? origin + (check.field === "view" ? "/agent/" : "/api/v2/users/me.json") : "";
  const data = ["URL: " + target, ticket ? "Ticket ID: " + ticket : "Ticket source case: " + (linked ?? "")];
  if (viewId && check.field === "view") data.push("View ID: " + viewId);
  return {
    testSteps: "1. Navigate to the URL in Test Data",
    expectedOutput: "Zendesk ticket check: " + check.field + " = " + check.value,
    testData: data.join("\n"), questions, executionChannel: "Browser",
    sessionProvider: check.field === "view" ? "zendesk" as const : undefined,
  };
}
