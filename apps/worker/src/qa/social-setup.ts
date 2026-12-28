import { z } from "zod";
import type { QaCaseContent } from "./contracts.ts";
import { facebookMessengerThreadId, facebookMessagesUrl } from "../execution/browser-account-session.js";
import { isFacebookPostDestination } from "../execution/facebook-page.js";
import { zendeskOrigin } from "../conversion/utils/social-authoring.js";
import { resolveBrowserAuthoring } from "../conversion/utils/browser-authoring.js";
import { isTicketCheck, ticketCheckPrecondition } from "../conversion/utils/zendesk-ticket-check.js";
import { socialSearchReference } from "../conversion/utils/social-ticket.js";

const value = z.string().trim().min(1).max(1500).refine(text => !/[\r\n]/.test(text));
const setup = z.object({
  url: value.refine(text => isFacebookPostDestination(text) || Boolean(facebookMessengerThreadId(text))).optional(),
  zendeskUrl: value.refine(text => zendeskOrigin(text) === text).optional(),
  message: value.optional(),
  sourceCase: value.optional(),
  search: value.refine(text => Boolean(socialSearchReference(text))).optional(),
}).strict().refine(s => !s.sourceCase || (s.search && s.message && s.message.includes(socialSearchReference(s.search)!)));

export const socialSetupSchema = z.record(z.string().regex(/^(?:default|[a-f0-9-]{36})$/i), setup);
export type SocialSetup = z.infer<typeof setup>;
export type SocialSetupByEnvironment = z.infer<typeof socialSetupSchema>;

export function applySocialSetup(content: QaCaseContent, environmentId?: string): QaCaseContent {
  const settings = content.socialSetup?.[environmentId || "default"];
  if (!settings || content.skipReason || content.conversation) return content;
  let data = content.testData;
  const add = (key: string, text: string | undefined) => {
    if (text && !data.split(/\r?\n/).some(line => line.split(":")[0]?.trim().toLowerCase() === key.toLowerCase())) {
      data = [data.trim(), key + ": " + text].filter(Boolean).join("\n");
    }
  };
  if (!/^\s*customer url\s*:/im.test(data)) add("URL", settings.url);
  if (!/^\s*zendesk (?:subdomain|search)\s*:/im.test(data)) add("Zendesk URL", settings.zendeskUrl);
  add("Message text", settings.message);
  add("Zendesk search", settings.search);
  add("Social source case", settings.sourceCase);
  return { ...content, testData: data };
}

export function socialPlan(content: QaCaseContent, environmentId?: string) {
  const effective = applySocialSetup(content, environmentId);
  const result = resolveBrowserAuthoring({
    channel: effective.channel, testSteps: effective.steps, expectedOutput: effective.expected, testData: effective.testData,
  });
  const viewCheck = isTicketCheck(result.expectedOutput) && result.expectedOutput.startsWith("Zendesk ticket check: view = ");
  const operation = viewCheck ? "Find social ticket" : result.testSteps.match(/^2\. Zendesk social: (.+)$/m)?.[1];
  const data = new Map((result.testData ?? "").split(/\r?\n/).flatMap(line => {
    const colon = line.indexOf(":");
    return colon < 0 ? [] : [[line.slice(0, colon).trim().toLowerCase(), line.slice(colon + 1).trim()] as const];
  }));
  if (viewCheck) {
    const platform = /^facebook post$/i.test(effective.channel ?? "") ? "Facebook Post"
      : /^facebook (?:message|messenger)$/i.test(effective.channel ?? "") ? "Facebook Messenger" : undefined;
    if (!platform || data.has("ticket id") || /^\s*ticket source case\s*:/im.test(content.testData)) return;
    for (const line of effective.testData.split(/\r?\n/)) {
      const match = line.match(/^\s*(message text|zendesk search|social source case)\s*:\s*(.+)$/i);
      if (match) data.set(match[1]!.toLowerCase(), match[2]!.trim());
    }
    return { operation: "Find social ticket", platform, data, questions: result.questions };
  }
  const platform = data.get("platform");
  if (!operation || !platform || !["Send Messenger message", "Post Facebook comment", "Find social ticket"].includes(operation)) return undefined;
  if (operation === "Find social ticket" && (data.has("ticket id") || data.get("dedicated ticket") === "yes"
    || !result.expectedOutput.split(/\r?\n/).every(line => /^Zendesk social check: (?:Brand|Form|Requester|Channel|Group) = .+$/.test(line)))) return undefined;
  return { operation, platform, data, questions: result.questions };
}

export function createSocialSetup(platform: string, input: { url: string; zendeskUrl: string; message: string }) {
  const settings: SocialSetup = {};
  if (input.url) {
    const url = facebookMessagesUrl(input.url.trim());
    if (platform === "Facebook Post" ? !isFacebookPostDestination(url) : !facebookMessengerThreadId(url)) {
      throw new Error(platform === "Facebook Post" ? "Enter the Facebook test page URL." : "Enter a direct Messenger conversation URL.");
    }
    settings.url = url;
  }
  if (input.zendeskUrl) {
    const origin = zendeskOrigin(input.zendeskUrl.trim());
    if (!origin) throw new Error("Enter a valid Zendesk test subdomain or HTTPS account URL.");
    settings.zendeskUrl = origin;
  }
  if (input.message.trim()) settings.message = input.message.trim();
  return setup.parse(settings);
}

export function withSocialSetup(content: QaCaseContent, settings: SocialSetup, environmentId?: string): QaCaseContent {
  return { ...content, socialSetup: { ...content.socialSetup, [environmentId || "default"]: settings } };
}
export interface SocialSetupRequest {
  zendeskUrl: string;
  postUrl: string;
  messengerUrl: string;
  messages: Record<string, string>;
  sources: Record<string, string>;
  overrides: Record<string, { url?: string; zendeskUrl?: string }>;
}

export function buildSocialUpdates<T extends { id: string; case_key: string; content: QaCaseContent }>(
  cases: readonly T[], input: SocialSetupRequest, environmentId?: string,
) {
  const updates = new Map<string, QaCaseContent>();
  const creators = new Map<string, NonNullable<ReturnType<typeof socialPlan>>>();
  const scope = environmentId || "default";
  for (const item of cases) {
    const plan = socialPlan(item.content, environmentId);
    if (!plan || plan.operation === "Find social ticket") continue;
    const override = input.overrides[item.id];
    const data = item.content.testData;
    const settings = createSocialSetup(plan.platform, {
      url: /^\s*(?:url|customer url)\s*:/im.test(data) ? "" : override?.url || (plan.platform === "Facebook Post" ? input.postUrl : input.messengerUrl),
      zendeskUrl: /^\s*zendesk (?:url|subdomain|search)\s*:/im.test(data) ? "" : override?.zendeskUrl || input.zendeskUrl,
      message: /^\s*message text\s*:/im.test(data) ? "" : input.messages[item.id] ?? "",
    });
    const content = withSocialSetup(item.content, settings, environmentId);
    const resolved = socialPlan(content, environmentId);
    if (!resolved || resolved.questions.length) {
      throw new Error(item.case_key + " needs setup. " + (resolved?.questions[0]?.prompt ?? "Check the case instructions."));
    }
    const search = resolved.data.get("zendesk search");
    if ([...creators.values()].some(source => source.data.get("zendesk search") === search)) {
      throw new Error(item.case_key + " shares a ticket reference with another case. Add a distinct reference such as FB2{{QA_RUN_ID}} to its message.");
    }
    creators.set(item.case_key, resolved);
    if (JSON.stringify(content.socialSetup) !== JSON.stringify(item.content.socialSetup)) updates.set(item.id, content);
  }
  for (const item of cases) {
    const sourceCase = input.sources[item.id];
    if (!sourceCase) continue;
    const check = socialPlan(item.content, environmentId);
    const source = creators.get(sourceCase);
    if (!check || check.operation !== "Find social ticket" || !source || source.platform !== check.platform) {
      throw new Error("Select a creation case for the same Facebook channel as " + item.case_key + ".");
    }
    const message = source.data.get("message text");
    const search = source.data.get("zendesk search");
    if (!message || !search) throw new Error("Complete the message and Zendesk setup for " + sourceCase + ".");
    const content = withSocialSetup(item.content, setup.parse({ sourceCase, message, search }), environmentId);
    if (content.draft && content.sourceFile && !content.precondition.trim() && check.data.has("ticket source case")) {
      content.precondition = ticketCheckPrecondition;
      content.draft = false;
    }
    const linked = socialPlan(content, environmentId);
    if (!linked || linked.questions.length || linked.data.get("social source case") !== sourceCase
      || linked.data.get("message text") !== message || linked.data.get("zendesk search") !== search) {
      throw new Error(item.case_key + " already has different ticket data. Review its Test Data before linking.");
    }
    if (JSON.stringify(content.socialSetup) !== JSON.stringify(item.content.socialSetup)) updates.set(item.id, content);
  }
  return updates;
}

