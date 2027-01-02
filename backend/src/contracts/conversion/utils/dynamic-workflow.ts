import { z } from "zod";

/**
 * Universal, channel-agnostic Capability IR for dynamic QA automation.
 *
 * Every module (Facebook Post/Messenger, Instagram DM/Comment, Email, Web Form,
 * Web Chat, Zendesk Agent/Admin, Generic Web UI, or future channels) compiles
 * into an ordered sequence of high-level steps and verifiable checks. Concrete
 * Zendesk IDs, form layouts, macros, views, SLA policies, agent statuses, and
 * UI locators are discovered dynamically at runtime—never required from QA.
 */
export const dynamicChannels = [
  "facebook_post",
  "facebook_messenger",
  "instagram_dm",
  "instagram_comment",
  "email",
  "web_form",
  "web_chat",
  "zendesk_agent",
  "generic_web",
] as const;

export type DynamicChannel = (typeof dynamicChannels)[number];

export const DynamicStepSchema = z.discriminatedUnion("op", [
  z.object({
    op: z.literal("setAgentStatus"),
    actor: z.enum(["agent_a", "agent_b"]),
    status: z.string().trim().min(1).max(100),
  }).strict(),
  z.object({
    op: z.literal("customerSend"),
    channel: z.enum(dynamicChannels),
    text: z.string().trim().min(1).max(1500).optional(),
    destinationUrl: z.string().trim().min(1).max(1500).optional(),
    recipient: z.string().trim().min(1).max(320).optional(),
    subject: z.string().trim().min(1).max(300).optional(),
  }).strict(),
  z.object({
    op: z.literal("correlateTicket"),
    strategy: z.enum(["search_reference", "linked_case", "ticket_id"]),
    sourceCase: z.string().trim().min(1).max(120).optional(),
    ticketId: z.string().trim().regex(/^[1-9]\d*$/).optional(),
  }).strict(),
  z.object({
    op: z.literal("observeOffer"),
    accept: z.boolean().default(true),
  }).strict(),
  z.object({
    op: z.literal("openTicket"),
  }).strict(),
  z.object({
    op: z.literal("openTicketEvents"),
  }).strict(),
  z.object({
    op: z.literal("openView"),
    viewName: z.string().trim().min(1).max(200),
  }).strict(),
  z.object({
    op: z.literal("switchForm"),
    formName: z.string().trim().min(1).max(200),
  }).strict(),
  z.object({
    op: z.literal("applyMacro"),
    macroQuery: z.string().trim().min(1).max(200).optional(),
    category: z.string().trim().min(1).max(200).optional(),
  }).strict(),
  z.object({
    op: z.literal("fillRequiredFields"),
    overrides: z.record(z.string(), z.string()).optional(),
  }).strict(),
  z.object({
    op: z.literal("setField"),
    fieldName: z.string().trim().min(1).max(200),
    value: z.string().trim().min(1).max(500).optional(),
  }).strict(),
  z.object({
    op: z.literal("sendPublicReply"),
    text: z.string().trim().min(1).max(1500).optional(),
  }).strict(),
  z.object({
    op: z.literal("setStatus"),
    status: z.enum(["new", "open", "pending", "hold", "solved", "closed"]),
  }).strict(),
  z.object({
    op: z.literal("endSession"),
  }).strict(),
  z.object({
    op: z.literal("customerVerifyReply"),
    channel: z.enum(dynamicChannels),
    expectedText: z.string().trim().min(1).max(1500).optional(),
  }).strict(),
  z.object({
    op: z.literal("customerSubmitCsat"),
    channel: z.enum(dynamicChannels),
    rating: z.enum(["good", "bad"]).default("good"),
    comment: z.string().trim().min(1).max(1000).optional(),
  }).strict(),
  z.object({
    op: z.literal("navigate"),
    url: z.string().trim().min(1).max(1500),
  }).strict(),
  z.object({
    op: z.literal("clickSemantic"),
    target: z.string().trim().min(1).max(300),
    role: z.enum(["button", "link", "tab", "menuitem", "option", "checkbox"]).optional(),
  }).strict(),
  z.object({
    op: z.literal("fillSemantic"),
    target: z.string().trim().min(1).max(300),
    value: z.string().max(1500),
  }).strict(),
  z.object({
    op: z.literal("selectSemantic"),
    target: z.string().trim().min(1).max(300),
    option: z.string().trim().min(1).max(300),
  }).strict(),
  z.object({
    op: z.literal("waitVisible"),
    target: z.string().trim().min(1).max(300),
  }).strict(),
]);

export type DynamicStep = z.infer<typeof DynamicStepSchema>;

export const dynamicCheckKinds = [
  "ticket_created",
  "channel",
  "requester",
  "routing",
  "assignment",
  "view",
  "brand",
  "group",
  "form",
  "skills",
  "priority",
  "sla",
  "required_fields",
  "named_fields",
  "interaction_code",
  "public_reply",
  "status",
  "escalation",
  "auto_close",
  "session_ended",
  "csat_sent",
  "csat_rating",
  "csat_feedback",
  "schedule",
  "trigger",
  "tags",
  "events",
  "text_visible",
  "url_matches",
  "field_value",
] as const;

export type DynamicCheckKind = (typeof dynamicCheckKinds)[number];

export const dynamicWorkflowActionFields = {
  type: z.literal("dynamicWorkflow"),
  channel: z.enum(dynamicChannels),
  zendeskOrigin: z.string().url().optional(),
  customerUrl: z.string().url().optional(),
  reference: z.string().min(1).max(120).optional(),
  message: z.string().min(1).max(1500).optional(),
  sourceCaseKey: z.string().min(1).max(120).optional(),
  ticketId: z.string().regex(/^[1-9]\d*$/).optional(),
  requiresTransferAgent: z.boolean().optional(),
  usesZendesk: z.boolean(),
  steps: z.array(DynamicStepSchema).min(1).max(40),
  params: z.record(z.string(), z.string()),
};

export const dynamicCheckAssertionFields = {
  type: z.literal("dynamicCheck"),
  kind: z.enum(dynamicCheckKinds),
  expected: z.string().min(1).max(1500),
  target: z.string().min(1).max(300).optional(),
  fields: z.array(z.string().min(1).max(200)).optional(),
};

export function inferDynamicChannel(input: {
  channel?: string | null | undefined;
  testScenario?: string | null | undefined;
  preCondition?: string | null | undefined;
  testSteps?: string | null | undefined;
  expectedOutput?: string | null | undefined;
  testData?: string | null | undefined;
  sourceSheet?: string | null | undefined;
}): DynamicChannel {
  const explicitChannel = (input.channel ?? "").trim().toLowerCase();
  const data = input.testData ?? "";
  const combined = [
    input.channel,
    input.sourceSheet,
    input.testScenario,
    input.preCondition,
    input.testSteps,
    input.expectedOutput,
    data,
  ].join(" ");

  if (
    /\b(?:instagram|insta|uat-ig\w*)\b/i.test(explicitChannel)
    || /\b(?:instagram|insta|uat-ig\w*)\b/i.test(combined)
    || /\big\s+(?:post|comment|dm|direct|message|story|reel|page|account|profile|view|channel|ticket)\b/i.test(combined)
    || /^ig\b/i.test(explicitChannel)
  ) {
    if (/\b(?:post|comment|reel|photo|feed)\b/i.test(combined) && !/\b(?:dm|direct\s+message|messenger|messaging)\b/i.test(combined)) {
      return "instagram_comment";
    }
    if (/instagram\.com\/(?:p|reel)\//i.test(data)) return "instagram_comment";
    return "instagram_dm";
  }

  if (/\b(?:facebook|fb)\s+post\b/i.test(explicitChannel) || /\b(?:facebook|fb)\s+(?:post|comment)\b/i.test(combined) || /\buat-fb-(?!m)\d/i.test(combined)) {
    return "facebook_post";
  }
  if (/facebook\.com\/(?:permalink\.php|[^/\s]+\/posts\/)/i.test(data)) {
    return "facebook_post";
  }
  if (/\b(?:(?:facebook|fb)\s+mess(?:age|enger)|messenger)\b/i.test(explicitChannel) || /\b(?:(?:facebook|fb)\s+mess(?:age|enger)|messenger)\b/i.test(combined) || /\buat-fbm\b/i.test(combined) || /facebook\.com\/messages\/t\//i.test(data)) {
    return "facebook_messenger";
  }
  if (/\b(?:facebook|fb)\b/i.test(explicitChannel) || /\bfacebook\b/i.test(combined)) {
    return /\bcomment\b/i.test(combined) ? "facebook_post" : "facebook_messenger";
  }

  if (/\bemail\b/i.test(explicitChannel) || /\bsends?\s+(?:an?\s+)?(?:test\s+)?email\b/i.test(input.testSteps ?? "")) {
    return "email";
  }
  if (/\b(?:web\s*form|help\s*center|ticket\s*form|contact\s*form)\b/i.test(explicitChannel) || /\/hc\/[^/\s]+\/requests\/new/i.test(data)) {
    return "web_form";
  }
  if (/\b(?:chat|chatbot|live\s*chat|web\s*chat|widget|messaging)\b/i.test(explicitChannel)) {
    return "web_chat";
  }
  if (/\bzendesk\b|\bomnichannel\b|\bcsat\b|\bsla\b|\bfcr\b|\bescalation\s+form\b|\binteraction\s+code\b|\bticket\b|\bleft\s+panel\b|\bcontext\s+panel\b|\bproperties\s+panel\b|\bskills?\s+field\b|\bskills?\s+(?:is|are|should\s+be)\s+(?:auto(?:matically)?\s+)?(?:added|assigned|applied|populated)\b|\bgroup\/assignee\b|\bdefault\s+group\b|\bauto[-\s]?assignment\b|\bpublic\s+reply\b|\binternal\s+note\b|\bmacro\b/i.test(combined)) {
    return "zendesk_agent";
  }
  return "generic_web";
}

export function browserAccountForDynamicChannel(channel: DynamicChannel): "facebook" | "instagram" | undefined {
  if (channel === "facebook_post" || channel === "facebook_messenger") return "facebook";
  if (channel === "instagram_dm" || channel === "instagram_comment") return "instagram";
  return undefined;
}

export function dynamicChannelLabel(channel: DynamicChannel): string {
  switch (channel) {
    case "facebook_post": return "Facebook Post";
    case "facebook_messenger": return "Facebook Messenger";
    case "instagram_dm": return "Instagram DM";
    case "instagram_comment": return "Instagram Comment";
    case "email": return "Email";
    case "web_form": return "Web Form";
    case "web_chat": return "Web Chat";
    case "zendesk_agent": return "Zendesk Agent";
    case "generic_web": return "Web Browser";
  }
}

export function formatDynamicStep(step: DynamicStep): string {
  switch (step.op) {
    case "setAgentStatus":
      return `Set ${step.actor === "agent_a" ? "Agent A" : "Agent B"} to ${step.status}`;
    case "customerSend":
      return `Send ${dynamicChannelLabel(step.channel)} interaction`;
    case "correlateTicket":
      return step.sourceCase
        ? `Use verified ticket from ${step.sourceCase}`
        : step.ticketId
          ? `Open ticket #${step.ticketId}`
          : "Correlate Zendesk ticket";
    case "observeOffer":
      return step.accept ? "Accept Omnichannel offer" : "Observe Omnichannel offer";
    case "openTicket":
      return "Open ticket in Zendesk";
    case "openTicketEvents":
      return "Open Ticket Events panel";
    case "openView":
      return `Open view "${step.viewName}"`;
    case "switchForm":
      return `Switch to form "${step.formName}"`;
    case "applyMacro":
      return `Apply macro${step.macroQuery ? ` "${step.macroQuery}"` : ""}${step.category ? ` (${step.category})` : ""}`;
    case "fillRequiredFields":
      return "Auto-complete required ticket fields";
    case "setField":
      return `Set "${step.fieldName}"${step.value ? ` to "${step.value}"` : ""}`;
    case "sendPublicReply":
      return "Send public reply";
    case "setStatus":
      return `Set ticket status to ${step.status}`;
    case "endSession":
      return "End messaging session";
    case "customerVerifyReply":
      return `Verify reply in ${dynamicChannelLabel(step.channel)}`;
    case "customerSubmitCsat":
      return `Submit ${step.rating} CSAT rating${step.comment ? " with comment" : ""}`;
    case "navigate":
      return `Open ${step.url}`;
    case "clickSemantic":
      return `Click "${step.target}"`;
    case "fillSemantic":
      return `Fill "${step.target}"`;
    case "selectSemantic":
      return `Select "${step.option}" in "${step.target}"`;
    case "waitVisible":
      return `Wait for "${step.target}"`;
  }
}

export function isDynamicWorkflowDependent(steps: readonly DynamicStep[], sourceCaseKey?: string): boolean {
  if (!sourceCaseKey) return false;
  // If the workflow sends its own customer interaction, it is self-contained (independent).
  if (steps.some(step => step.op === "customerSend")) return false;
  return steps.some(step => step.op === "correlateTicket" && step.strategy === "linked_case");
}
