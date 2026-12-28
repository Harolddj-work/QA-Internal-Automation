import { browserAccountProviderForUrl, facebookMessagesUrl, facebookMessengerThreadId } from "../../execution/browser-account-session.js";
import { facebookPost, isSameFacebookPost } from "../../execution/facebook-page.js";
import type { BrowserAuthoringQuestion, BrowserAuthoringSource } from "./browser-authoring.js";
import { socialSearchReference } from "./social-ticket.js";

const messenger = /^(?:message via (?:facebook )?messenger|(?:customer )?sends? (?:a )?(?:test )?message (?:via|on|through|in) (?:facebook )?messenger)$/i;
const comment = /^(?:customer )?(?:leaves?|posts?|writes?|sends?) (?:a )?(?:test )?(?:comment|message) on (?:a |the )?(?:(?:.+ )?facebook )?(?:page(?: post)?|post)$/i;
const ticketResult = /^ticket is automatically created with correct requester\/(?:facebook profile|social handle), correct (?:source\/channel|channel\/source), and unique ticket id$/i;
const navigation = /^(?:go to|navigate to|open|visit) (?:the )?(.+)$/i;

export function facebookTestMessage(reference?: string) {
  return reference ? "test " + reference : "test";
}

export const facebookPostQuestion: BrowserAuthoringQuestion = {
  field: "URL",
  prompt: "Paste the direct Facebook post permalink. Open the post’s timestamp and copy the URL from the address bar.",
  sharedKey: "facebook post permalink",
};

export function isRequesterId(value: string | undefined): boolean {
  return Boolean(value && /^[1-9]\d*$/.test(value) && Number.isSafeInteger(Number(value)));
}

export function zendeskOrigin(value: string) {
  const match = value.match(/^(?:https:\/\/)?([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(?:\.zendesk\.com)?\/?$/i);
  return match ? "https://" + match[1]!.toLowerCase() + ".zendesk.com" : undefined;
}

function withData(data: string, values: Record<string, string>) {
  const lines = data.split(/\r?\n/).filter(line => {
    const key = line.split(":")[0]!.trim().toLowerCase();
    return line.trim() && !Object.hasOwn(values, key);
  });
  return [...lines, ...Object.entries(values).map(([key, value]) => key + ": " + value)].join("\n");
}

function resolveTicketCheck(source: BrowserAuthoringSource, fields: Map<string, string>, steps: string[]) {
  const channel = fields.get("platform") ?? source.channel?.trim() ?? "";
  const platform = /^facebook post$/i.test(channel) ? "Facebook Post"
    : /^facebook (?:message|messenger)$/i.test(channel) ? "Facebook Messenger" : undefined;
  if (!platform) return undefined;
  const body = steps.length === 2 && /^agent opens ticket$/i.test(steps[0]!) ? steps[1] : steps.length === 1 ? steps[0] : undefined;
  if (!body) return undefined;
  const expected = (source.expectedOutput ?? "").trim().replace(/\.$/, "");
  const panel = /^agent checks left panel fields$/i.test(body);
  let check: string | undefined;
  const brand = expected.match(/^brand should be ([\p{L}\p{N} -]+)$/iu);
  if (brand && (panel || /^check the brand field in the left panel$/i.test(body))) {
    check = "Brand = " + brand[1];
  } else if ((panel || /^check the ticket form in the left panel$/i.test(body))
    && /^ticket form should be:? FCR$/i.test(expected)) {
    check = "Form = FCR";
  } else if (panel && /^ticket is automatically assigned to Customer Care group$/i.test(expected)) {
    check = "Group = Customer Care";
  } else if (/^(?:agent reviews requester details|check customer profile section in context panel)$/i.test(body)
    && /^requester name(?:\/facebook profile)? (?:should reflect|reflects) correctly(?: in zendesk)?$/i.test(expected)) {
    check = "Requester = Test customer";
  } else if (/^(?:agent checks reflected channel under ticket subject|check channel\/source under ticket subject or conversation header)$/i.test(body)
    && /^(?:automatically populated to: via Facebook|channel\/source should show Facebook or Facebook Messenger)$/i.test(expected)) {
    check = "Channel = " + platform;
  }
  if (!check) return undefined;

  const search = fields.get("zendesksearch") ?? "";
  const reference = socialSearchReference(search);
  const message = fields.get("messagetext") ?? "";
  const questions: BrowserAuthoringQuestion[] = [];
  if (!message) questions.push({ field: "Message text", prompt: "What exact customer message, including its reference, created this ticket?" });
  if (!reference || (message && !message.includes(reference))) {
    questions.push({ field: "Zendesk search", prompt: "Enter the Zendesk search URL for the same reference as the original customer message." });
  }
  const url = reference ? new URL(search).origin + "/agent/" : "";
  const legacyUrl = reference ? new URL(search).origin + "/api/v2/users/me.json" : "";
  const suppliedUrl = fields.get("url");
  if (suppliedUrl && suppliedUrl !== url && suppliedUrl !== legacyUrl) {
    questions.push({ field: "URL", prompt: "Set the Zendesk workspace URL to " + (url || "the account used by the search URL") + "." });
  }
  return {
    testSteps: "1. Navigate to the URL in Test Data\n2. Zendesk social: Find social ticket",
    expectedOutput: "Zendesk social check: " + check,
    testData: withData(source.testData ?? "", { url, platform, "message text": message, "zendesk search": search }),
    questions, executionChannel: "Browser", sessionProvider: "zendesk" as const,
  };
}

/** Only rewrite complete, recognized flows. Never remove unrelated actions or assertions. */
export function resolveSocialAuthoring(source: BrowserAuthoringSource, fields: Map<string, string>) {
  const steps = (source.testSteps ?? "").split(/\r?\n/).map(line => line.trim()
    .replace(/^(?:\d+[.)]\s*)+/, "").replace(/\.$/, "")).filter(Boolean);
  const first = steps[0]?.match(navigation)?.[1];
  const body = first ? steps.slice(1) : steps;
  const post = comment.test(body[0] ?? "") && (/\bfacebook\b/i.test(body[0]!) || /^facebook post$/i.test(source.channel?.trim() ?? ""));
  const send = messenger.test(body[0] ?? "");
  if (source.channel && !/^(?:browser|web(?: browser| ui)?|ui|facebook(?: post| message| messenger)?|messenger)$/i.test(source.channel.trim())) return undefined;
  if (!post && !send) return resolveTicketCheck(source, fields, steps);
  const expected = (source.expectedOutput ?? "").trim().replace(/\.$/, "");
  const ticket = ticketResult.test(expected) || /^(?:a |one )?(?:new )?zendesk ticket is (?:automatically )?created$/i.test(expected);
  const validate = body.length === 2 && /^agent validates zendesk ticket creation$/i.test(body[1]!);
  if (body.length !== 1 && !validate) return undefined;
  if (first && !/^(?:url in test data|(?:.+ )?facebook (?:page|post)|(?:facebook )?messenger|https:\/\/\S+)$/i.test(first)) return undefined;
  if (first && /^https:/i.test(first) && browserAccountProviderForUrl(first) !== "facebook") return undefined;

  if (!ticket && !validate && !post) return undefined;
  const questions: BrowserAuthoringQuestion[] = [];
  const platform = post ? "Facebook Post" : "Facebook Messenger";
  const valid = (value: string) => post ? Boolean(facebookPost(value)) : Boolean(facebookMessengerThreadId(value));
  const supplied = fields.get("url") || fields.get("customerurl") || "";
  const destination = first && valid(first) ? first : supplied;
  const matches = first && (post ? isSameFacebookPost(first, supplied) : facebookMessagesUrl(supplied) === facebookMessagesUrl(first));
  if (first && valid(first) && supplied && !matches) {
    questions.push({ field: "URL", prompt: "The destination in Test Steps differs from Test Data. Make both URLs match before running." });
  } else if (!valid(destination)) {
    questions.push(post ? facebookPostQuestion : {
      field: "URL", prompt: "Which Messenger conversation should receive the message? Enter the direct thread URL.",
    });
  }
  const explicitMessage = fields.get("messagetext");
  const message = explicitMessage || facebookTestMessage();

  if (!ticket) {
    questions.push({ field: "Expected text", prompt: "Specify the exact expected result for this Facebook interaction, including any Zendesk checks." });
    return { testSteps: source.testSteps ?? "", expectedOutput: source.expectedOutput ?? "", questions, executionChannel: source.channel };
  }
  if (fields.get("platform") && fields.get("platform")?.toLowerCase() !== platform.toLowerCase()) {
    questions.push({ field: "Platform", prompt: "The platform conflicts with the action. Enter " + platform + " or correct the test steps." });
  }
  const suppliedSearch = fields.get("zendesksearch");
  const account = fields.get("zendeskurl") || fields.get("zendesksubdomain") || "";
  const origin = zendeskOrigin(account);
  let search = suppliedSearch ?? "";
  let outgoing = message;
  if (suppliedSearch) {
    const reference = socialSearchReference(suppliedSearch);
    if (reference && !explicitMessage) outgoing = facebookTestMessage(reference);
    if (!reference || (outgoing && !outgoing.includes(reference)) || (account && !suppliedSearch.startsWith(origin + "/"))) {
      questions.push({ field: "Zendesk search", prompt: "Enter the Zendesk ticket search URL for the exact unique reference in the message." });
    }
  } else if (!origin) {
    questions.push({ field: "Zendesk URL", prompt: "Which Zendesk test account should receive the ticket? Enter its URL or subdomain." });
  } else {
    const reference = message.match(/[a-zA-Z0-9-]*\{\{QA_RUN_ID\}\}/)?.[0] ?? (post ? "FBPOST{{QA_RUN_ID}}" : "FBMSG{{QA_RUN_ID}}");
    if (!message.includes(reference)) {
      outgoing = explicitMessage ? message + " Reference " + reference + "." : facebookTestMessage(reference);
    }
    search = origin + "/api/v2/search.json?query=type%3Aticket%20comment%3A%22" + reference + "%22";
  }
  const checks = ["New ticket = 1"];
  if (ticketResult.test(expected)) {
    checks.push("Requester = Test customer", "Channel = " + platform);
  }
  return {
    testSteps: "1. Navigate to the URL in Test Data\n2. Zendesk social: " + (post ? "Post Facebook comment" : "Send Messenger message"),
    expectedOutput: checks.map(check => "Zendesk social check: " + check).join("\n"),
    testData: withData(source.testData ?? "", { url: facebookMessagesUrl(destination), platform, "message text": outgoing, "zendesk search": search }),
    questions, executionChannel: "Browser",
  };
}
