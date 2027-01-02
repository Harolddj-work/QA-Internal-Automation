import { facebookMessagesUrl, facebookMessengerThreadId } from "../../execution/browser-account-session.js";
import { facebookPost } from "../../execution/facebook-page.js";
import { zendeskOrigin } from "./social-authoring.js";
import { inferDynamicChannel, type DynamicChannel } from "./dynamic-workflow.js";

export interface DynamicProjectCase {
  testCaseId: string;
  sourceCaseId?: string | undefined;
  sourceFile?: string | undefined;
  sourceSheet?: string | undefined;
  channel?: string | null | undefined;
  testScenario?: string | null | undefined;
  preCondition?: string | null | undefined;
  testSteps?: string | null | undefined;
  expectedOutput?: string | null | undefined;
  testData?: string | null | undefined;
}

export interface ProjectDynamicContext {
  zendeskOrigin?: string;
  channelDestinations: Partial<Record<DynamicChannel, string>>;
  emailRecipient?: string;
  creatorsByChannel: Partial<Record<DynamicChannel, string[]>>;
  allCaseKeys: Map<string, string>;
  caseByKey: Map<string, DynamicProjectCase>;
}

const URL_REGEX = /https?:\/\/[^\s"'<>`)\]},;]+/gi;
const EMAIL_REGEX = /\b[\w.+-]+@[\w.-]+\.\w{2,}\b/g;

export function isInstagramPostUrl(value: string): boolean {
  try {
    const u = new URL(value);
    return /(?:^|\.)instagram\.com$/i.test(u.hostname) && /(?:^|\/)(?:p|reel|tv)\/[A-Za-z0-9_-]+/i.test(u.pathname);
  } catch {
    return false;
  }
}

export function isInstagramDmOrProfileUrl(value: string): boolean {
  try {
    const u = new URL(value);
    if (/(?:^|\.)ig\.me$/i.test(u.hostname)) {
      return /^\/m\/[a-z0-9._]+\/?$/i.test(u.pathname);
    }
    if (!/(?:^|\.)instagram\.com$/i.test(u.hostname)) return false;
    if (/^\/direct\/t\/[A-Za-z0-9_-]+/i.test(u.pathname)) return true;
    const profile = u.pathname.match(/^\/([a-z0-9._]+)\/?$/i)?.[1];
    return Boolean(profile && !/^(?:accounts|challenge|checkpoint|direct|explore|reels|p|reel|tv|stories)$/i.test(profile));
  } catch {
    return false;
  }
}

export function isLikelyCreatorCase(item: DynamicProjectCase): boolean {
  const steps = (item.testSteps ?? "").toLowerCase();
  const expected = (item.expectedOutput ?? "").toLowerCase();
  const scenario = (item.testScenario ?? "").toLowerCase();
  const testData = (item.testData ?? "").toLowerCase();

  // Explicit authored ticket-creation workflows
  if (/^2\. zendesk social: (?:post facebook comment|send messenger message)/im.test(item.testSteps ?? "")) return true;
  if (steps.includes("{{qa_run_id}}") && (steps.includes("{{qa_ticket_id}}") || expected.includes("ticket"))) return true;
  if (/^\s*(?:\d+\s*[.)]\s*)?send\s+email\b/im.test(steps) && /\bticket\b/i.test(`${scenario} ${expected}`)) return true;

  // Exclude routing, mutation, and pure read-only follow-up checks (regardless of channel)
  const isRoutingOrMutationTest = /\b(?:omnichannel|agent\s*[ab12]|transfer(?:s)?\s*only|online\s+agent\s+status|escalation|on[-\s]?hold|auto[-\s]?close|apply\s+macro|public\s+(?:reply|response)|end\s+session|csat|satisfaction\s+rating)\b/i.test(`${scenario} ${steps}`);
  if (isRoutingOrMutationTest) return false;

  const isPureFollowUpCheck = /^\s*(?:validate|verify|check)\s+(?:that\s+)?(?:the\s+)?(?:ticket\s+)?(?:appears\s+in|brand|group|form|view|views|skills?|priority|sla|requester|channel|source|required\s+fields?|fields?|events?|schedule|trigger|tags?|auto\s*assignment|default\s+group)\b/i.test(scenario.trim())
    || /^\s*(?:views?|brand|fields?|group|form|skills?|priority|sla|requester|channel)\s*:/i.test(scenario.trim());
  if (isPureFollowUpCheck) return false;

  // Channel-agnostic ticket creation intent:
  // Any case whose scenario/expected describes creating/generating/auto-creating a ticket
  // (works for Facebook, Instagram/IG, Email, Web Form, Web Chat, WhatsApp, TikTok, App Store, etc.)
  const createsTicket = /\b(?:auto[-\s]?(?:ticket\s+)?creat\w*|ticket\s+(?:is\s+|should\s+be\s+|gets?\s+)?(?:automatically\s+)?(?:created|generated|logged|opened|captured|received)|(?:creates?|generates?|logs?|opens?)\s+(?:a\s+|an\s+|the\s+)?(?:new\s+)?(?:zendesk\s+)?(?:support\s+)?ticket|new\s+(?:zendesk\s+)?ticket\b|ticket\s+creation\b)\b/i.test(`${scenario} ${expected} ${steps}`);

  const sendsInbound = /\b(?:customer|user|requester|caller|visitor|sender)\b[^\r\n]{0,40}\b(?:sends?|posts?|leaves?|writes?|submits?|messages?|dms?|comments?|replies?|starts?|initiates?|triggers?|creates?|fills?|emails?|calls?|reviews?|rates?|contacts?)\b/i.test(steps)
    || /\b(?:sends?|posts?|leaves?|writes?|submits?|messages?|dms?|comments?|replies?|starts?|initiates?|triggers?|creates?|fills?|emails?)\b[^\r\n]{0,80}\b(?:facebook|fb|messenger|instagram|insta|ig|dm|direct\s+message|comment|post|story|reel|email|web\s*form|contact\s+form|help\s+center|form|chat|live\s*chat|widget|whatsapp|sms|tiktok|app\s*store|play\s*store|review|social|inquiry|message|ticket)\b/i.test(steps)
    || /\b(?:via\s+(?:facebook|fb|messenger|instagram|insta|ig|email|chat|web\s*form|whatsapp|tiktok|sms)|message\s+via\s+\w+|send\s+a\s+test\s+\w+)\b/i.test(steps);

  if (createsTicket && sendsInbound) return true;

  // Fallback for direct send-only creator cases (e.g., "Send an Instagram DM" with destination URL)
  if (
    sendsInbound
    && /\b(?:send|post|submit|create|leave)\b/i.test(scenario)
    && (Boolean(testData.includes("http")) || /\b(?:instagram|insta|ig|facebook|fb|messenger|email|web\s*form|chat|whatsapp|tiktok|social)\b/i.test(`${item.channel ?? ""} ${scenario}`))
  ) {
    return true;
  }

  return false;
}

export function buildProjectDynamicContext(
  cases: readonly DynamicProjectCase[],
  connectedZendeskSite?: string | null,
): ProjectDynamicContext {
  const zendeskOrigins = new Set<string>();
  const connected = zendeskOrigin(connectedZendeskSite ?? "");
  if (connected) zendeskOrigins.add(connected);

  const destinations: Record<DynamicChannel, Set<string>> = {
    facebook_post: new Set(),
    facebook_messenger: new Set(),
    instagram_dm: new Set(),
    instagram_comment: new Set(),
    email: new Set(),
    web_form: new Set(),
    web_chat: new Set(),
    zendesk_agent: new Set(),
    generic_web: new Set(),
  };
  const emails = new Set<string>();
  const creatorsByChannel: Partial<Record<DynamicChannel, string[]>> = {};
  const allCaseKeys = new Map<string, string>();
  const caseByKey = new Map<string, DynamicProjectCase>();

  for (const item of cases) {
    const key = item.testCaseId.trim();
    allCaseKeys.set(key.toLowerCase(), key);
    caseByKey.set(key.toLowerCase(), item);
    if (item.sourceCaseId?.trim()) {
      allCaseKeys.set(item.sourceCaseId.trim().toLowerCase(), key);
      caseByKey.set(item.sourceCaseId.trim().toLowerCase(), item);
    }

    const blob = `${item.testData ?? ""}\n${item.testSteps ?? ""}`;
    for (const rawUrl of blob.match(URL_REGEX) ?? []) {
      const cleaned = rawUrl.replace(/[.,;)]+$/, "");
      try {
        const u = new URL(cleaned);
        const zd = zendeskOrigin(u.origin);
        if (zd) {
          zendeskOrigins.add(zd);
          if (/\/hc\/[^/]+\/requests\/new/i.test(u.pathname)) {
            destinations.web_form.add(cleaned);
          }
          continue;
        }
        const fbPost = facebookPost(cleaned);
        if (fbPost) {
          destinations.facebook_post.add(fbPost.url);
          continue;
        }
        if (facebookMessengerThreadId(cleaned)) {
          destinations.facebook_messenger.add(facebookMessagesUrl(cleaned));
          continue;
        }
        if (isInstagramPostUrl(cleaned)) {
          destinations.instagram_comment.add(cleaned);
          continue;
        }
        if (isInstagramDmOrProfileUrl(cleaned)) {
          destinations.instagram_dm.add(cleaned);
          continue;
        }
        if (!/^(?:www\.)?(?:facebook|messenger|instagram)\.com$/i.test(u.hostname)) {
          destinations.generic_web.add(cleaned);
        }
      } catch {
        // ignore invalid URLs
      }
    }

    for (const addr of (item.testData ?? "").match(EMAIL_REGEX) ?? []) {
      emails.add(addr);
    }

    if (isLikelyCreatorCase(item)) {
      const ch = inferDynamicChannel(item);
      const list = creatorsByChannel[ch] ?? [];
      if (!list.includes(key)) list.push(key);
      creatorsByChannel[ch] = list;
    }
  }

  const channelDestinations: Partial<Record<DynamicChannel, string>> = {};
  for (const [ch, set] of Object.entries(destinations) as Array<[DynamicChannel, Set<string>]>) {
    if (set.size === 1) {
      channelDestinations[ch] = [...set][0]!;
    }
  }

  return {
    ...(connected ? { zendeskOrigin: connected } : zendeskOrigins.size === 1 ? { zendeskOrigin: [...zendeskOrigins][0]! } : {}),
    channelDestinations,
    ...(emails.size === 1 ? { emailRecipient: [...emails][0]! } : {}),
    creatorsByChannel,
    allCaseKeys,
    caseByKey,
  };
}

export function extractReferencedCaseId(item: DynamicProjectCase): string | undefined {
  const data = (item.testData ?? "")
    .split(/\r?\n/)
    .filter(line => !/^\s*fixture source\s*:/i.test(line))
    .join("\n");
  const explicit = data.match(/^\s*(?:social|ticket|submission)\s+source\s+case\s*:\s*(\S+)\s*$/im)?.[1]
    ?? data.match(/^\s*submission\s+case\s*:\s*(\S+)\s*$/im)?.[1]
    ?? data.match(/^\s*instagram\s+send\s+case\s*:\s*(\S+)\s*$/im)?.[1];
  if (explicit) return explicit.trim();

  const text = [item.preCondition, data, item.testSteps].join("\n");
  const explicitRef = [...text.matchAll(/\b(?:created\s+(?:by|in|from)|ticket\s+from|source\s+case|depends\s+on|(?:test\s+)?case|from|refer\s+to)\s*:?\s*([a-z][\w.-]*-\d+)\b/gi)];
  const uniqueExplicit = [...new Set(explicitRef.map(m => m[1]!.trim()))];
  if (uniqueExplicit.length === 1) return uniqueExplicit[0];

  const generic = [...text.matchAll(/\b([a-z][a-z0-9]*(?:-[a-z0-9]+)*-\d+)\b/gi)]
    .map(m => m[1]!.trim())
    .filter(id => id.toLowerCase() !== item.testCaseId.toLowerCase() && id.toLowerCase() !== item.sourceCaseId?.toLowerCase());
  const uniqueGeneric = [...new Set(generic.map(id => id.toLowerCase()))];
  if (uniqueGeneric.length === 1) return generic[0];
  return undefined;
}

/**
 * Walks upstream references transitively (e.g. REG-044 -> UAT-FB-04 -> REG-035)
 * to find the root ticket-creating case key in the project.
 */
export function resolveRootSourceCase(
  item: DynamicProjectCase,
  context: ProjectDynamicContext,
  channel: DynamicChannel,
): string | undefined {
  const seen = new Set<string>([item.testCaseId.toLowerCase()]);
  if (item.sourceCaseId) seen.add(item.sourceCaseId.toLowerCase());

  let ref = extractReferencedCaseId(item);
  let lastValidKey: string | undefined;

  while (ref) {
    const resolvedKey = context.allCaseKeys.get(ref.toLowerCase());
    if (!resolvedKey) break;
    if (seen.has(resolvedKey.toLowerCase())) break;
    seen.add(resolvedKey.toLowerCase());
    lastValidKey = resolvedKey;
    const targetCase = context.caseByKey.get(resolvedKey.toLowerCase());
    if (!targetCase || isLikelyCreatorCase(targetCase)) {
      return resolvedKey;
    }
    const nextRef = extractReferencedCaseId(targetCase);
    if (!nextRef) break;
    ref = nextRef;
  }

  if (lastValidKey) return lastValidKey;

  // Fallback to the unique creator for the same channel in this project
  const channelCreators = context.creatorsByChannel[channel] ?? [];
  const otherCreators = channelCreators.filter(key => key.toLowerCase() !== item.testCaseId.toLowerCase());
  if (otherCreators.length === 1) return otherCreators[0];
  return undefined;
}
