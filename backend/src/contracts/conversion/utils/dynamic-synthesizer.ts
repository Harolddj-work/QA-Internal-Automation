import { z } from "zod";
import type { BrowserAuthoringQuestion } from "./browser-authoring.js";
import {
  DynamicStepSchema,
  dynamicChannels,
  dynamicCheckKinds,
  dynamicChannelLabel,
  inferDynamicChannel,
  type DynamicChannel,
  type DynamicStep,
} from "./dynamic-workflow.js";
import {
  resolveRootSourceCase,
  type DynamicProjectCase,
  type ProjectDynamicContext,
} from "./project-context.js";

export const DynamicCheckDraftSchema = z.object({
  kind: z.enum(dynamicCheckKinds),
  expected: z.string().trim().min(1).max(1500),
  target: z.string().trim().min(1).max(300).optional(),
  fields: z.array(z.string().trim().min(1).max(200)).optional(),
}).strict();

export const DynamicDraftSchema = z.object({
  channel: z.enum(dynamicChannels),
  usesZendesk: z.boolean(),
  independent: z.boolean(),
  requiresTransferAgent: z.boolean().optional(),
  steps: z.array(DynamicStepSchema).min(1).max(40),
  checks: z.array(DynamicCheckDraftSchema).min(1).max(25),
  params: z.record(z.string(), z.string()).optional(),
  clarificationQuestions: z.array(z.string().trim().min(1)).optional(),
}).strict();

export type DynamicDraft = z.infer<typeof DynamicDraftSchema>;
export type DynamicCheckDraft = z.infer<typeof DynamicCheckDraftSchema>;

export interface DynamicCompileSource extends DynamicProjectCase {
  actorRole?: string | null | undefined;
}

export function parseDataFields(raw: string | null | undefined): Map<string, string> {
  const result = new Map<string, string>();
  for (const line of (raw ?? "").split(/\r?\n/)) {
    const colon = line.indexOf(":");
    if (colon < 0) continue;
    const key = line.slice(0, colon).trim().toLowerCase().replace(/[^a-z0-9]+/g, "");
    const value = line.slice(colon + 1).trim();
    if (key && value) result.set(key, value);
  }
  return result;
}

function normalizeClause(raw: string): string {
  return raw
    .trim()
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, "-")
    .replace(/^(?:step\s*\d+\s*[:.)-]?\s*|\d+\s*[.)]\s*|[-*•]\s*)+/i, "")
    .replace(/[.!]+$/, "")
    .replace(/\s+/g, " ")
    .trim();
}

function extractQuotedAfter(text: string, pattern: RegExp): string | undefined {
  const match = text.match(pattern);
  const val = match?.[1]?.trim();
  return val && val.length <= 200 ? val : undefined;
}

function extractViewName(text: string): string | undefined {
  const match = text.match(/\b(?:in|under|within)\s+(?:this\s+|the\s+)?["“]?([A-Za-z][A-Za-z0-9 >:/&-]{1,80}?)["”]?\s+view\b/i);
  const name = match?.[1]?.trim();
  if (!name || /^(?:correct|applicable|assigned|appropriate|expected|relevant|right|same|ticket)$/i.test(name)) return undefined;
  return name;
}

function extractExpectedSkill(expected: string, explicitField?: string): string {
  if (explicitField?.trim()) return explicitField.trim();
  const genericWords = /^(?:auto(?:matically)?\s+)?(?:added|assigned|applied|populated|tagged|attached|present|displayed|shown|visible|selected|set|configured|correct|updated|matching|routing|applicable|required|based\s+on)\b/i;

  // Subject-first phrasing: "Social Media skill is automatically added.", "The 'Social Media' skill should be applied."
  const beforeSkill = expected.match(
    /(?:^|[.\r\n;:]\s*)(?:the\s+)?["“]?([A-Za-z][A-Za-z0-9 &/_-]{1,50}?)["”]?\s+skills?\s+(?:is|are|should\s+be|will\s+be|gets?|was)\s+(?:auto(?:matically)?\s+)?(?:added|assigned|applied|populated|tagged|attached|present|displayed|shown|visible|selected|set)\b/i,
  )?.[1]?.trim();
  if (beforeSkill && !/^(?:a|an|the|correct|expected|configured|applicable|routing|matching|required|relevant|appropriate)$/i.test(beforeSkill)) {
    return beforeSkill;
  }

  // Value-after phrasing: "Skills field is populated with Social Media", "Skill should be: Social Media"
  const afterSkill = expected.match(
    /\bskills?\s+(?:field\s+)?(?:is\s+populated\s+with|is\s+set\s+to|contains?|includes?|shows?|displays?|=|:|should\s+be|is)\s+["“]?([A-Za-z][A-Za-z0-9 &/_-]{1,50}?)["”]?(?:[.,;\r\n]|$)/i,
  )?.[1]?.trim();
  if (afterSkill && !genericWords.test(afterSkill)) {
    return afterSkill;
  }

  return "configured routing skills";
}

function extractTransferStatus(text: string): string | undefined {
  const match = text.match(/\b(?:agent\s*[b2]|second\s+agent|other\s+agent|transfer\s+agent)\b[^;\r\n]*?\b(transfers?\s*only|away|offline|unavailable)\b/i);
  if (!match?.[1]) return undefined;
  const raw = match[1].trim().toLowerCase().replace(/\s+/g, " ");
  if (/^transfers?\s*only$/.test(raw)) return "Transfers Only";
  return raw.charAt(0).toUpperCase() + raw.slice(1);
}

/**
 * Pure, browser-safe channel-agnostic deterministic synthesizer for Zendesk & multi-channel QA workflows.
 * Works identically for Facebook Post, Facebook Messenger, Instagram DM, Instagram Comment,
 * Email, Web Form, Web Chat, and Zendesk Agent Workspace without any Node.js dependencies.
 */
export function synthesizeDynamicWorkflowDeterministically(
  source: DynamicCompileSource,
  context: ProjectDynamicContext,
): DynamicDraft | undefined {
  const channel = inferDynamicChannel(source);
  const combined = [
    source.channel,
    source.sourceSheet,
    source.testScenario,
    source.preCondition,
    source.testSteps,
    source.expectedOutput,
    source.testData,
  ].join(" ");
  const usesZendesk = channel !== "generic_web"
    || /\bzendesk\b|\bticket\b|\bomnichannel\b|\bcsat\b|\bsla\b|\bfcr\b|\bescalation\b|\binteraction\s+code\b|\bleft\s+panel\b|\bcontext\s+panel\b|\bskills?\s+field\b|\bgroup\/assignee\b|\bdefault\s+group\b|\bmacro\b|\bpublic\s+reply\b|\binternal\s+note\b/i.test(combined);
  if (!usesZendesk) return undefined;

  const rawClauses = (source.testSteps ?? "")
    .split(/\r?\n/)
    .flatMap(line => normalizeClause(line).split(/\s*;\s*/).map(s => s.trim()).filter(Boolean));
  if (!rawClauses.length) return undefined;

  const clean = (clause: string) => {
    const lower = clause.toLowerCase();
    if (/^(?:(?:set|switch|change|put|keep|ensure)\s+)?(?:agent\s*[b2]|second\s+agent|other\s+agent|transfer\s+agent)\b/.test(lower)) return lower;
    if (/^customer\s+(?:sends?|posts?|leaves?|writes?|submits?)\b/.test(lower)) return lower;
    return lower
      .replace(/"/g, "")
      .replace(/(^|\s)'|'(?=\s|$)/g, "$1")
      .replace(/\s+/g, " ")
      .trim()
      .replace(/^(?:the\s+)?(?:agents?|qa\s+worker|tester|team\s+lead|supervisor|user|customer)\s+(?=(?:is\s+)?(?:log|sign|trigger|validate|verify|check|determine|decide|identify|classify|fill|complete|populate|set|put|change|update|switch|move|open|view|access|send|post|type|enter|write|compose|select|choose|pick|apply|click|tap|press|hit|wait|accept|answer|claim|end|close|terminate|submit|add|leave|review|inspect|confirm|observe|mark|solve|resolve))/, "")
      .replace(/^(logs|signs|triggers|validates|verifies|checks|determines|decides|identifies|classifies|fills|completes|populates|sets|puts|changes|updates|switches|moves|opens|views|accesses|sends|posts|types|enters|writes|composes|selects|chooses|picks|applies|clicks|taps|presses|hits|waits|accepts|answers|claims|ends|closes|terminates|submits|adds|leaves|reviews|inspects|confirms|observes|marks|solves|resolves)\s+/, v => {
        if (v.startsWith("verifies")) return "verify ";
        if (v.startsWith("classifies")) return "classify ";
        if (v.startsWith("applies")) return "apply ";
        if (v.startsWith("switches")) return "switch ";
        if (v.startsWith("presses")) return "press ";
        if (v.startsWith("accesses")) return "access ";
        return v.replace(/s\s+$/, " ");
      });
  };

  type Signal =
    | "ignore" | "online" | "agent_b" | "customer_send" | "offer" | "accept" | "open_ticket" | "open_events" | "open_view"
    | "check_ticket_created" | "check_assignment" | "check_group" | "check_skills" | "check_sla" | "check_priority"
    | "check_fields" | "check_brand" | "check_form" | "check_requester" | "check_channel" | "check_view"
    | "check_schedule" | "check_trigger" | "check_tags"
    | "macro" | "category" | "type_reply" | "complete_fields" | "send_reply" | "verify_delivery" | "resolve"
    | "non_fcr" | "escalation" | "hold" | "pending" | "wait_days"
    | "end_session" | "csat_received" | "csat_open" | "csat_rate" | "csat_comment" | "csat_visible";

  const rules: Array<{ signal: Signal; re: RegExp }> = [
    { signal: "ignore", re: /^(?:(?:is\s+)?(?:log(?:ged)?|sign(?:ed)?)\s*in(?:to)?\b|(?:navigate\s+to|go\s+to|visit|access|launch|open)\s+(?:the\s+)?(?:url\s+in\s+test\s+data|https?:\/\/\S+|zendesk(?:\s+support)?(?:\s+agent)?(?:\s+workspace)?|agent\s+workspace|support\s+portal|dashboard|inbox|facebook(?:\s+(?:page|post|messenger))?|messenger|instagram(?:\s+(?:app|dm|direct|page|post|account|profile))?|(?:[^.;]{0,60}\b)?(?:facebook|fb|messenger|instagram|insta|ig|whatsapp|tiktok|social|help\s+center|web\s*form|web\s*chat)\b[^.;]{0,40}\b(?:page|account|profile|post|reel|story|app|dm|direct(?:\s+message)?|inbox|chat|widget|form|portal|channel))$|(?:click|tap|open|expand)\s+(?:on\s+)?(?:the\s+)?(?:three\s+dots|ellipsis|overflow|more|actions?|options?|ticket|conversation)\s*(?:icon|button|menu|dropdown)?$|confirm(?:\s+(?:end\s+session|action|dialog|modal|popup))?$)/ },
    { signal: "agent_b", re: /^(?:(?:set|switch|change|put|keep|ensure)\s+)?(?:agent\s*[b2]|second\s+agent|other\s+agent|transfer\s+agent)\b.*\b(?:transfers?\s*only|away|offline|unavailable|online)\b/ },
    { signal: "online", re: /^(?:set|switch|change|put|update|make|ensure)\s+(?:the\s+)?(?:agent(?:\s*[a1])?(?:'s)?\s+)?(?:availability|status|agent(?:\s*[a1])?(?:\s+status)?)\s+(?:to\s+|as\s+|is\s+)?online\b/ },
    { signal: "customer_send", re: /^(?:(?:trigger|create|generate|initiate|simulate|send|post|submit|leave|write)\s+(?:a\s+|an\s+|the\s+)?(?:new\s+)?(?:test\s+)?(?:social|facebook|messenger|instagram|ig|dm|direct\s+message|email|web\s*form|contact\s+form|chat|support)?\s*(?:ticket|message|comment|post|dm|direct\s+message|email|interaction|conversation|inquiry|form)\b|(?:customer\s+)?(?:sends?|posts?|leaves?|writes?|submits?|triggers?)\s+(?:a\s+|an\s+|the\s+)?(?:new\s+)?(?:test\s+)?(?:facebook\s+(?:messenger\s+|post\s+|page\s+)?|messenger\s+|instagram\s+(?:dm\s+|direct\s+message\s+|post\s+|comment\s+)?|ig\s+|social\s+|web\s*form\s+|contact\s+form\s+|help\s+center\s+)?(?:message|comment|dm|direct\s+message|email|ticket|inquiry|form)\b|(?:customer\s+)?(?:messages?|dms?|comments?|emails?)\s+(?:via|on|in|to|through|using)\s+(?:the\s+)?(?:[^.;]{0,50}\b)?(?:facebook|fb|messenger|instagram|insta|ig|dm|direct\s+message|post|reel|comment|email|chat|web\s*form|form|whatsapp|tiktok|social)\b)/ },
    { signal: "offer", re: /^(?:wait\s+(?:for\s+)?|observe\s+|check\s+(?:for\s+)?)?(?:the\s+)?(?:incoming\s+)?(?:omnichannel|routing|assignment)\s+(?:notification|offer|alert|popup|pop-up|toast|banner)\b/ },
    { signal: "accept", re: /^(?:(?:click|tap|press|select|hit)\s+(?:on\s+)?(?:the\s+)?(?:button\s+)?)?(?:accept|answer|claim|take\s+it)(?:\s+(?:the\s+|incoming\s+|omnichannel\s+|button|link|option|offer|notification|ticket|conversation|assignment|chat|message|alert|request|work\s+item|on|for|from|in|to)\b.*)?$/ },
    { signal: "csat_visible", re: /^(?:check|verify|validate|inspect|review|confirm|view|observe)\s+(?:the\s+)?(?:satisfaction(?:\/csat)?|csat(?:\/satisfaction)?)\s+(?:section|rating|result|score|comment|feedback|events?|audit|history)(?:\s+or\s+(?:ticket\s+)?events?)?/ },
    { signal: "csat_open", re: /^(?:open|view|access|click|check)\s+(?:on\s+)?(?:the\s+)?(?:csat|satisfaction(?:\s+survey)?)\s+(?:request|survey|prompt|link|message)\b/ },
    { signal: "csat_rate", re: /^(?:submit|select|click|choose|give|provide|rate)\s+(?:on\s+)?(?:a\s+|the\s+)?(?:positive\s+|good\s+|bad\s+|negative\s+)?(?:satisfaction|csat)\s+(?:rating|score|response|survey)\b/ },
    { signal: "csat_comment", re: /^(?:add|enter|type|write|provide|leave|submit)\s+(?:a\s+|the\s+)?(?:csat\s+|satisfaction\s+)?(?:comment|feedback|reason|note)\b/ },
    { signal: "csat_received", re: /^(?:(?:check|verify|validate|confirm|ensure|observe|wait\s+for)\s+(?:that\s+)?)?(?:customer\s+(?:receives?|gets?)\s+)?(?:the\s+)?(?:csat|satisfaction(?:\s+survey)?)\s*(?:is\s+|was\s+)?(?:received|sent|triggered|delivered|offered|prompted|dispatched)\b/ },
    { signal: "end_session", re: /(?:^|>\s*|\b(?:click|tap|press|select|hit|trigger|validate|verify|check|confirm|observe|wait\s+for)\s+(?:on\s+)?(?:the\s+)?(?:button\s+|option\s+|link\s+)?)(?:(?:end|close|terminate)s?\s+(?:the\s+)?(?:messaging\s+|chat\s+|active\s+)?(?:session|conversation|chat)|(?:messaging\s+|chat\s+)?(?:session|conversation)\s+(?:is\s+|has\s+|was\s+)?(?:ended|closed|terminated|ends|to\s+end)|session\s+termination)\b|^(?:click|tap|press|select|hit)\s+(?:on\s+)?(?:the\s+)?(?:button\s+)?end(?:\s+(?:button|link|option|control))?$/ },
    { signal: "non_fcr", re: /^(?:determine|identify|classify|confirm|mark|tag|note)\s+(?:that\s+)?(?:the\s+)?(?:ticket|interaction|case|issue)?\s*(?:is\s+|as\s+)?non[-\s]?fcr\b|^(?:determine|decide)\s+(?:ticket\s+)?(?:requires?|needs?)\s+escalation\b/ },
    { signal: "escalation", re: /^(?:(?:open|select|switch\s+to|choose|fill(?:\s+out|\s+in)?|complete|populate|enter)\s+)+(?:the\s+|all\s+)?(?:required\s+)?escalation(?:\s+form)?(?:\s+fields?)?\b/ },
    { signal: "hold", re: /^(?:set|change|update|put|move|switch|mark)\s+(?:the\s+)?(?:ticket\s+)?(?:status\s+)?(?:to\s+|in\s+|into\s+|as\s+)?on[-\s]?hold\b/ },
    { signal: "pending", re: /^(?:set|change|update|put|move|switch|mark)\s+(?:the\s+)?(?:ticket\s+)?(?:status\s+)?(?:to\s+|in\s+|into\s+|as\s+)?pending\b/ },
    { signal: "wait_days", re: /^(?:no\s+customer\s+(?:response|reply)|(?:wait|after|let)\s+(?:for\s+)?\d+\s+(?:working|business|calendar)?\s*days?\b|auto[-\s]?close\s+after\s+\d+\s+(?:working|business|calendar)?\s*days?)/ },
    { signal: "macro", re: /^(?:open|apply|select|choose|use)\s+(?:the\s+|an?\s+)?(?:applicable\s+|fcr\s+)?(?:macro(?:\/interaction\s+code|\/template)?|interaction\s+code(?:\s+macro)?|template)\b/ },
    { signal: "category", re: /^(?:choose|select|pick|set)\s+(?:the\s+|an?\s+)?(?:applicable\s+|any\s+|appropriate\s+)?(?:interaction\s+code\s+)?(?:category|sub-?category|disposition|classification)\b/ },
    { signal: "complete_fields", re: /^(?:complete|fill(?:\s+out|\s+in)?|populate|enter|select)\s+(?:all\s+|the\s+)?(?:required|mandatory|fcr|ticket)\s+(?:dropdown\s+)?fields?\b/ },
    { signal: "type_reply", re: /^(?:type|enter|write|compose|input|draft)\s+(?:a\s+|an\s+|the\s+)?(?:custom\s+|first\s+)?(?:public\s+)?(?:reply|response|message|comment)\b/ },
    { signal: "verify_delivery", re: /^(?:check|verify|validate|inspect|open|confirm)\s+(?:the\s+)?(?:customer(?:'?s)?\s+)?(?:(?:facebook|instagram|ig)\s+)?(?:messenger\s+conversation|messenger\s+thread|dm(?:\s+thread|\s+conversation)?|direct\s+message|facebook\s+post|instagram\s+post|inbox|customer\s+(?:conversation|side|inbox))\b/ },
    { signal: "send_reply", re: /^(?:send|submit|post|deliver|publish)\s+(?:the\s+|a\s+|an\s+)?(?:first\s+|custom\s+)?(?:public\s+)?(?:reply|response|message|comment)\b/ },
    { signal: "resolve", re: /^(?:(?:set|change|update|mark|move|submit)\s+(?:the\s+)?(?:ticket\s+)?(?:status\s+)?(?:to\s+|as\s+)?(?:solved\/closed|closed\/solved|solved|closed)\b|(?:solve|close|resolve)\s+(?:the\s+)?(?:assigned\s+)?ticket\b)/ },
    { signal: "check_ticket_created", re: /^(?:check|verify|validate|confirm)\s+(?:zendesk\s+)?ticket\s+creation\b/ },
    { signal: "check_assignment", re: /^(?:check|verify|validate|confirm|inspect|review)\s+(?:for\s+)?(?:the\s+)?(?:ticket\s+(?:that\s+has\s+been\s+|is\s+)?automatically\s+(?:opened|assigned|routed)|auto(?:matic)?\s*assignment|assigned\s+agent)\b/ },
    { signal: "check_group", re: /^(?:check|verify|validate|confirm|inspect|review)\s+(?:the\s+)?(?:default\s+)?group(?:\/assignee)?(?:\s+assignment|\s+field)?(?:\s+in\s+(?:the\s+)?left\s+(?:panel|sidebar))?\b/ },
    { signal: "check_skills", re: /^(?:check|verify|validate|confirm|inspect|review)\s+(?:the\s+)?skills?(?:\s+(?:field|tag|tags|routing|section))?(?:\s+in\s+(?:the\s+)?left\s+(?:panel|sidebar))?\b/ },
    { signal: "check_sla", re: /^(?:check|verify|validate|confirm|inspect|review)\s+(?:the\s+)?(?:applied\s+)?sla(?:\s+(?:policy|policies|timer|timers|badge|metric|metrics|target))?\b/ },
    { signal: "check_priority", re: /^(?:check|verify|validate|confirm|inspect|review)\s+(?:the\s+)?priority(?:\s+(?:dropdown|field|value|level|auto[-\s]?population))?(?:\s+in\s+(?:the\s+)?left\s+(?:panel|sidebar))?\b/ },
    { signal: "check_brand", re: /^(?:check|verify|validate|confirm|inspect|review)\s+(?:the\s+)?brand(?:\s+field)?(?:\s+in\s+(?:the\s+)?left\s+(?:panel|sidebar))?\b/ },
    { signal: "check_form", re: /^(?:check|verify|validate|confirm|inspect|review)\s+(?:the\s+)?(?:ticket\s+)?form(?:\s+field)?(?:\s+in\s+(?:the\s+)?left\s+(?:panel|sidebar))?\b/ },
    { signal: "check_requester", re: /^(?:check|verify|validate|confirm|inspect|review)\s+(?:the\s+)?(?:requester(?:\s+details|\s+name|\s+profile)?|customer\s+profile(?:\s+section)?(?:\s+in\s+(?:the\s+)?context\s+panel)?)\b/ },
    { signal: "check_channel", re: /^(?:check|verify|validate|confirm|inspect|review)\s+(?:the\s+)?(?:reflected\s+)?(?:channel(?:\/source)?|source(?:\/channel)?)(?:\s+under\s+.*)?\b/ },
    { signal: "check_fields", re: /^(?:check|verify|validate|confirm|inspect|review)\s+(?:all\s+|the\s+)?(?:left\s+panel|required|mandatory|fcr|dropdown|product|ticket)\s+(?:dropdown\s+)?fields?\b/ },
    { signal: "check_schedule", re: /^(?:check|verify|validate|confirm|inspect|review)\s+(?:the\s+)?(?:business\s+hours?\s+)?schedule\b/ },
    { signal: "check_tags", re: /^(?:check|verify|validate|confirm|inspect|review)\s+(?:the\s+)?(?:ticket\s+|routing\s+)?tags?\b/ },
    { signal: "check_trigger", re: /^(?:check|verify|validate|confirm|inspect|review)\s+(?:the\s+)?(?:applied\s+|fired\s+)?triggers?\b/ },
    { signal: "open_events", re: /^(?:(?:click|open|view|select|check|verify|validate|confirm|inspect|review)\s+(?:on\s+)?(?:the\s+)?)?(?:ticket\s+)?(?:audit|events?(?:\s+(?:button|tab|panel|log|view))?|history|log)\b/ },
    { signal: "check_view", re: /^(?:check|verify|validate|confirm|locate|find)\s+(?:that\s+)?(?:the\s+)?(?:created\s+.+\s+)?(?:(?:facebook|instagram|ig|social|email|messenger|dm|new|assigned)\s+)?ticket(?:\s+(?:appears|is|shows|exists)\s+in\s+(?:the\s+)?.*view)?\b|^(?:check|verify|validate|confirm)\s+(?:the\s+)?.+\s+view\b/ },
    { signal: "open_view", re: /^(?:open|navigate\s+to|go\s+to|view|click|select)\s+(?:the\s+)?(?:views?(?:\s+section|\s+panel|\s+tab|\s+sidebar)?|.+?\s+view)\b/ },
    { signal: "open_ticket", re: /^(?:open|view|select|access|click|go\s+to|return\s+to|switch\s+to)\s+(?:the\s+)?(?:newly\s+)?(?:assigned|related|corresponding|linked|associated|original|created|existing|new|opened|social|facebook|messenger|instagram|same|zendesk)?\s*(?:zendesk\s+)?(?:conversation\/)?ticket\b/ },
  ];

  const signals: Signal[] = [];
  let unmatched = 0;
  for (const clause of rawClauses) {
    const cleaned = clean(clause);
    const hit = rules.find(r => r.re.test(cleaned))?.signal;
    if (!hit) {
      unmatched++;
      continue;
    }
    if (hit !== "ignore") signals.push(hit);
  }

  const scenario = source.testScenario ?? "";
  const expected = source.expectedOutput ?? "";
  const fields = parseDataFields(source.testData);

  if ((unmatched > 0 || !signals.length) && /\bend\s+session\b/i.test(scenario)
    && !/\b(?:delete|remove|private|internal\s+note|invalid|error|fail)\b/i.test(rawClauses.join(" "))) {
    signals.push("end_session");
    unmatched = 0;
  }

  if (unmatched > 0 || !signals.length) return undefined;

  const has = (s: Signal) => signals.includes(s);
  const steps: DynamicStep[] = [];
  const checks: DynamicCheckDraft[] = [];
  const params: Record<string, string> = {};

  const sourceCaseKey = resolveRootSourceCase(source, context, channel);
  const ticketId = fields.get("ticketid");
  const isRouting = has("online") || has("agent_b") || (has("customer_send") && (has("offer") || has("accept")));
  const isEscalation = has("escalation") || has("non_fcr") || (has("hold") && /\bescalat/i.test(`${scenario} ${expected}`));
  const isAutoClose = has("wait_days") || (has("pending") && /\bauto[-\s]?close|\bworking\s+days?/i.test(`${scenario} ${expected}`));
  const isMacro = has("macro") || has("category");
  const isResolve = !isMacro && (has("type_reply") || has("send_reply")) && (has("complete_fields") || has("resolve"));
  const isReply = !isMacro && !isResolve && (has("type_reply") || has("send_reply") || has("verify_delivery"));
  const isCsatSubmit = has("csat_open") || has("csat_rate");
  const isEndSession = has("end_session") || (has("resolve") && /\b(?:end\s+session|csat|satisfaction)\b/i.test(`${scenario} ${expected}`));
  const isTicketCreateOnly = has("customer_send") && !isRouting && !isMacro && !isResolve && !isReply && !isEscalation && !isAutoClose;

  const isReadOnlyCheck = !isTicketCreateOnly && !isRouting && !isEscalation && !isAutoClose && !isMacro && !isResolve && !isReply && !isEndSession && !isCsatSubmit;
  const requiresTransferAgent = has("agent_b") || /\b(?:agent\s*[b2]|second\s+agent|transfers?\s*only)\b/i.test(`${source.testSteps ?? ""}\n${expected}`);
  const independent = Boolean(
    isTicketCreateOnly || isRouting || isEscalation || isAutoClose || isMacro || isResolve || isReply
    || (!isReadOnlyCheck && !sourceCaseKey && !ticketId),
  );

  if (isRouting) {
    if (requiresTransferAgent) {
      steps.push({
        op: "setAgentStatus",
        actor: "agent_b",
        status: fields.get("transferstatus") || extractTransferStatus(`${source.testSteps ?? ""}\n${expected}`) || "Transfers Only",
      });
    }
    steps.push({ op: "setAgentStatus", actor: "agent_a", status: "Online" });
  }

  if (independent && !ticketId) {
    steps.push({
      op: "customerSend",
      channel,
      ...(fields.get("messagetext") ? { text: fields.get("messagetext")! } : {}),
      ...(fields.get("recipient") ? { recipient: fields.get("recipient")! } : {}),
      ...(fields.get("emailsubject") || fields.get("subject") ? { subject: fields.get("emailsubject") || fields.get("subject")! } : {}),
    });
    steps.push({ op: "correlateTicket", strategy: "search_reference" });
  } else if (ticketId) {
    steps.push({ op: "correlateTicket", strategy: "ticket_id", ticketId });
  } else if (sourceCaseKey) {
    steps.push({ op: "correlateTicket", strategy: "linked_case", sourceCase: sourceCaseKey });
  } else if (isReadOnlyCheck) {
    steps.push({ op: "correlateTicket", strategy: "linked_case" });
  } else {
    steps.push({ op: "correlateTicket", strategy: "search_reference" });
  }

  if (isRouting && (has("offer") || has("accept"))) {
    steps.push({ op: "observeOffer", accept: has("accept") || /\baccept\b/i.test(source.testSteps ?? "") });
  }

  if (isTicketCreateOnly) {
    checks.push({ kind: "ticket_created", expected: "1" });
    if (/\brequester|profile|handle\b/i.test(expected)) checks.push({ kind: "requester", expected: "Test customer" });
    if (/\bchannel|source\b/i.test(expected)) checks.push({ kind: "channel", expected: dynamicChannelLabel(channel) });
  }

  if (isRouting) {
    steps.push({ op: "openTicket" });
    checks.push({ kind: "routing", expected: "eligible online agent, capacity, skills and assignment" });
    const viewName = fields.get("view") || extractViewName(expected);
    checks.push({ kind: "view", expected: viewName || "assigned ticket" });
  }

  if (isEscalation) {
    steps.push({ op: "openTicket" });
    const formName = fields.get("escalationform")
      || extractQuotedAfter(`${source.testSteps ?? ""}\n${expected}`, /\bform\s*["“]([^"”]+)["”]/i)
      || "Escalation";
    steps.push({ op: "switchForm", formName });
    steps.push({ op: "fillRequiredFields" });
    steps.push({ op: "setStatus", status: "hold" });
    checks.push({ kind: "escalation", expected: formName });
    checks.push({ kind: "status", expected: "hold" });
  }

  if (isAutoClose) {
    const days = fields.get("workingdays") || `${source.testSteps ?? ""} ${expected}`.match(/\b(\d+)\s+(?:working|business|calendar)\s+days?\b/i)?.[1] || "3";
    params["working days"] = days;
    steps.push({ op: "openTicket" });
    steps.push({ op: "setStatus", status: "pending" });
    steps.push({ op: "openTicketEvents" });
    checks.push({ kind: "status", expected: "pending" });
    checks.push({ kind: "auto_close", expected: `${days} working days without a customer reply` });
  }

  if (isMacro) {
    steps.push({ op: "openTicket" });
    const macroQuery = fields.get("macro")
      || extractQuotedAfter(source.testSteps ?? "", /\bmacro\s*["“]([^"”]+)["”]/i)
      || "Interaction Code";
    const category = fields.get("category")
      || extractQuotedAfter(`${source.testSteps ?? ""}\n${expected}`, /\b(?:category|interaction\s+code)\s*(?:is|=|:|should\s+be)?\s*["“]([^"”]+)["”]/i)
      || "any";
    steps.push({ op: "applyMacro", macroQuery, category });
    steps.push({ op: "fillRequiredFields" });
    const reply = fields.get("publicreply")
      || extractQuotedAfter(source.testSteps ?? "", /\b(?:public\s+)?(?:reply|response)\s*(?:with|saying|:|=)?\s*["“]([^"”]+)["”]/i);
    if (has("send_reply") || has("type_reply") || /\breply|response\b/i.test(expected)) {
      steps.push({ op: "sendPublicReply", ...(reply ? { text: reply } : {}) });
    }
    const wantsSolvedOnly = /\bsolved\b/i.test(`${source.testSteps ?? ""}\n${expected}`) && !/\bclosed\b/i.test(`${source.testSteps ?? ""}\n${expected}`);
    const targetStatus = wantsSolvedOnly ? "solved" : "closed";
    if (has("resolve") || /\bsolved|closed\b/i.test(expected)) {
      steps.push({ op: "setStatus", status: targetStatus });
    }
    if (has("send_reply") || has("type_reply") || /\bcustomer\s+receives?\b/i.test(expected)) {
      steps.push({ op: "customerVerifyReply", channel });
      checks.push({ kind: "public_reply", expected: reply || "delivered to customer" });
    }
    checks.push({ kind: "interaction_code", expected: category });
    checks.push({ kind: "required_fields", expected: "populated on the ticket form" });
    if (/\bproduct|customer\s+journey|customer\s+issue\b/i.test(expected)) {
      checks.push({
        kind: "named_fields",
        expected: "populated",
        fields: ["Product", "Type of Product", "Customer Journey", "Customer Issue"],
      });
    }
    if (/\bpriority\b/i.test(expected)) checks.push({ kind: "priority", expected: "configured priority" });
    if (has("resolve") || /\bsolved|closed\b/i.test(expected)) checks.push({ kind: "status", expected: targetStatus });
  }

  if (isResolve) {
    steps.push({ op: "openTicket" });
    steps.push({ op: "fillRequiredFields" });
    const reply = fields.get("publicreply")
      || extractQuotedAfter(source.testSteps ?? "", /\b(?:public\s+)?(?:reply|response)\s*(?:with|saying|:|=)?\s*["“]([^"”]+)["”]/i);
    steps.push({ op: "sendPublicReply", ...(reply ? { text: reply } : {}) });
    const wantsSolvedOnly = /\bsolved\b/i.test(`${source.testSteps ?? ""}\n${expected}`) && !/\bclosed\b/i.test(`${source.testSteps ?? ""}\n${expected}`);
    const targetStatus = wantsSolvedOnly ? "solved" : "closed";
    steps.push({ op: "setStatus", status: targetStatus });
    steps.push({ op: "customerVerifyReply", channel });
    checks.push({ kind: "required_fields", expected: "populated on the ticket form" });
    checks.push({ kind: "public_reply", expected: reply || "delivered to customer" });
    checks.push({ kind: "status", expected: targetStatus });
    const viewName = fields.get("view") || extractViewName(expected) || "Closed";
    checks.push({ kind: "view", expected: viewName });
  }

  if (isReply) {
    steps.push({ op: "openTicket" });
    const reply = fields.get("publicreply")
      || extractQuotedAfter(source.testSteps ?? "", /\b(?:public\s+)?(?:reply|response)\s*(?:with|saying|:|=)?\s*["“]([^"”]+)["”]/i);
    steps.push({ op: "sendPublicReply", ...(reply ? { text: reply } : {}) });
    steps.push({ op: "customerVerifyReply", channel });
    checks.push({ kind: "public_reply", expected: reply || "delivered to customer" });
  }

  if (isEndSession) {
    steps.push({ op: "openTicket" });
    steps.push({ op: "endSession" });
    steps.push({ op: "openTicketEvents" });
    checks.push({ kind: "session_ended", expected: "ended" });
    if (/\bcsat|satisfaction|survey\b/i.test(`${scenario} ${expected}`)) {
      checks.push({ kind: "csat_sent", expected: "customer received survey" });
    }
  }

  if (has("csat_received") && !isEndSession) {
    steps.push({ op: "openTicket" });
    steps.push({ op: "openTicketEvents" });
    checks.push({ kind: "csat_sent", expected: "customer received survey" });
  }

  if (isCsatSubmit) {
    const rating: "good" | "bad" = /\b(?:negative|bad\s+rating|unsatisfied|thumbs\s*down)\b/i.test(combined) ? "bad" : "good";
    const comment = fields.get("feedback")
      || extractQuotedAfter(source.testSteps ?? "", /\b(?:comment|feedback)\s*(?:with|saying|:|=)?\s*["“]([^"”]+)["”]/i);
    steps.push({ op: "customerSubmitCsat", channel, rating, ...(comment ? { comment } : {}) });
    steps.push({ op: "openTicket" });
    steps.push({ op: "openTicketEvents" });
    checks.push({ kind: "csat_rating", expected: rating });
    checks.push({ kind: "csat_feedback", expected: comment || "saved customer feedback" });
  }

  if (has("csat_visible") && !isCsatSubmit) {
    const rating = /\b(?:negative|bad\s+rating|unsatisfied)\b/i.test(combined) ? "bad" : "good";
    steps.push({ op: "openTicket" });
    steps.push({ op: "openTicketEvents" });
    checks.push({ kind: "csat_rating", expected: rating, target: "ticket_ui" });
  }

  if (has("check_assignment")) {
    steps.push({ op: "openTicket" }, { op: "openTicketEvents" });
    checks.push({ kind: "assignment", expected: "automatic assignment to signed-in agent" });
  }
  if (has("check_group") || (has("check_fields") && /\bgroup\b/i.test(expected) && !/\bproduct|journey|issue|priority|sla|skill\b/i.test(expected))) {
    const groupName = fields.get("group")
      || expected.match(/\b(?:assigned\s+to|default\s+group\s+(?:is|should\s+be|=|:)|group\s+(?:is|should\s+be|=|:))\s+(?:the\s+)?(?:default\s+)?["“]?([A-Za-z][A-Za-z0-9 &/_-]{1,60}?)["”]?(?:\s+group\b|[.,;\r\n]|$)/i)?.[1]?.trim();
    steps.push({ op: "openTicket" }, { op: "openTicketEvents" });
    checks.push({ kind: "group", expected: groupName && !/^(?:default|configured|correct)$/i.test(groupName) ? groupName : "configured default group" });
  }
  if (has("check_brand") || (has("check_fields") && /\bbrand\b/i.test(expected))) {
    const brandName = expected.match(/\bbrand\s+(?:should\s+be|is|=|:)\s+["“]?([A-Za-z0-9 &/_-]{1,60}?)["”]?(?:[.,;\r\n]|$)/i)?.[1]?.trim() || "configured brand";
    steps.push({ op: "openTicket" });
    checks.push({ kind: "brand", expected: brandName });
  }
  if (has("check_form") || (has("check_fields") && /\bticket\s+form\b/i.test(expected))) {
    const formName = expected.match(/\bform\s+(?:should\s+be|is|=|:)\s*:?\s*["“]?([A-Za-z0-9 &/_-]{1,60}?)["”]?(?:[.,;\r\n]|$)/i)?.[1]?.trim() || "FCR";
    steps.push({ op: "openTicket" });
    checks.push({ kind: "form", expected: formName });
  }
  if (has("check_requester")) {
    steps.push({ op: "openTicket" });
    checks.push({ kind: "requester", expected: "Test customer" });
  }
  if (has("check_channel")) {
    steps.push({ op: "openTicket" });
    checks.push({ kind: "channel", expected: dynamicChannelLabel(channel) });
  }
  if (has("check_skills") || (has("check_fields") && /\bskills?\b/i.test(`${scenario} ${expected}`) && !/\bproduct|journey|issue\b/i.test(expected))) {
    const skillName = extractExpectedSkill(expected, fields.get("skills"));
    steps.push({ op: "openTicket" }, { op: "openTicketEvents" });
    checks.push({ kind: "skills", expected: skillName });
  }
  if (has("check_sla") || has("check_priority") || (has("check_fields") && /\b(?:priority|sla)\b/i.test(`${scenario} ${expected}`) && !/\bproduct|journey|issue\b/i.test(expected))) {
    const autoPriority = /\b(?:assigned\s+automatically|auto(?:matically)?\s+(?:assigned|populated|set))\b/i.test(expected);
    if (autoPriority) params["auto priority"] = "yes";
    steps.push({ op: "openTicket" });
    if (!autoPriority) steps.push({ op: "setField", fieldName: "Priority" });
    steps.push({ op: "openTicketEvents" });
    checks.push({ kind: "priority", expected: fields.get("priority") || "configured priority" });
    checks.push({ kind: "sla", expected: "matching policy and active timers" });
  }
  if (has("check_fields") && !checks.length) {
    steps.push({ op: "openTicket" });
    if (/\bproduct|customer\s+journey|customer\s+issue\b/i.test(`${scenario} ${expected}`)) {
      checks.push({
        kind: "named_fields",
        expected: "populated",
        fields: ["Product", "Type of Product", "Customer Journey", "Customer Issue"],
      });
    } else {
      checks.push({ kind: "required_fields", expected: "populated on the ticket form" });
    }
  }
  if (has("open_view") || has("check_view")) {
    const viewName = fields.get("view") || extractViewName(`${source.testSteps ?? ""}\n${expected}`) || "Customer Care";
    steps.push({ op: "openView", viewName });
    checks.push({ kind: "view", expected: viewName });
  }
  if (has("check_schedule") || has("check_tags") || has("check_trigger") || (has("open_events") && !checks.length)) {
    steps.push({ op: "openTicket" }, { op: "openTicketEvents" });
    const schedule = fields.get("schedule") || extractQuotedAfter(expected, /\bschedule\s*(?:is|should\s+be|=|:)?\s*["“]([^"”]+)["”]/i);
    const trigger = fields.get("trigger") || extractQuotedAfter(expected, /\btrigger\s*(?:is|should\s+be|=|:)?\s*["“]([^"”]+)["”]/i);
    const tags = fields.get("tags") || extractQuotedAfter(expected, /\btags?\s*(?:include|contain|are|is|=|:)?\s*["“]([^"”]+)["”]/i);
    if (schedule) checks.push({ kind: "schedule", expected: schedule });
    if (trigger) checks.push({ kind: "trigger", expected: trigger });
    if (tags) checks.push({ kind: "tags", expected: tags });
    if (!schedule && !trigger && !tags) checks.push({ kind: "events", expected: "ticket events recorded" });
  }

  if (!checks.length) return undefined;

  return {
    channel,
    usesZendesk: true,
    independent,
    requiresTransferAgent,
    steps,
    checks,
    params,
    clarificationQuestions: [],
  };
}

function channelKeyFromLabel(label: string): DynamicChannel | undefined {
  const normalized = label.trim().toLowerCase();
  for (const ch of dynamicChannels) {
    if (dynamicChannelLabel(ch).toLowerCase() === normalized) return ch;
  }
  return undefined;
}

/**
 * Converts missing-input clarification prompts emitted by the dynamic workflow
 * compiler into interactive BrowserAuthoringQuestion inputs so Resolve Setup
 * always renders the right field (URL, Recipient, Zendesk URL) for any channel.
 */
export function dynamicQuestionsFromClarifications(
  prompts: readonly string[],
): BrowserAuthoringQuestion[] {
  const questions: BrowserAuthoringQuestion[] = [];
  const seen = new Set<BrowserAuthoringQuestion["field"]>();
  const add = (question: BrowserAuthoringQuestion) => {
    if (seen.has(question.field)) return;
    seen.add(question.field);
    questions.push(question);
  };

  for (const raw of prompts) {
    const prompt = raw.trim();
    if (!prompt) continue;
    const destMatch = prompt.match(/^Enter the test destination URL for (.+?)\.$/i);
    if (destMatch) {
      const ch = channelKeyFromLabel(destMatch[1]!);
      const slug = ch ?? destMatch[1]!.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_");
      add({ field: "URL", prompt, sharedKey: `channel:${slug}` });
      continue;
    }
    if (/^Enter the starting page URL in Test Data\.$/i.test(prompt)) {
      add({ field: "URL", prompt });
      continue;
    }
    if (/^Connect the Zendesk test account or enter its subdomain\.$/i.test(prompt)) {
      add({ field: "Zendesk URL", prompt });
      continue;
    }
    if (/^Enter the test recipient email address in Test Data\.$/i.test(prompt)) {
      add({ field: "Recipient", prompt });
      continue;
    }
    if (/^Enter the Zendesk ticket ID or select the case that created it\.$/i.test(prompt)) {
      add({ field: "Ticket reference", prompt });
      continue;
    }
  }
  return questions;
}
