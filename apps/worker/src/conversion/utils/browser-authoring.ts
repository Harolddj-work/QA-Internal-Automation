import { isExplicitLoginUrl, isZendeskHost, isZendeskStaffUrl } from "../../execution/oauth.js";
import { browserAccountProviders, type BrowserAccountProvider, browserAccountProviderForUrl, facebookMessengerThreadId, isBrowserAccountSignInUrl, isInstagramPostUrl } from "../../execution/browser-account-session.js";
import { resolveZendeskTicketCheck } from "./zendesk-ticket-check.js";
import { facebookPostQuestion, facebookTestMessage, isRequesterId, resolveSocialAuthoring, zendeskOrigin } from "./social-authoring.js";
import { facebookPost } from "../../execution/facebook-page.js";
import { needsFacebookCustomerSession, socialSearchReference } from "./social-ticket.js";
import { instagramCommentStep, instagramPostNavigation } from "./instagram-comment.ts";

export interface BrowserAuthoringQuestion {
  field: "Requester ID" | "Ticket reference" | "Ticket source case" | "Ticket ID" | "Agent ID" | "Transfer agent ID" | "Offer event" | "Skills field ID" | "View ID" | "SLA policy" | "SLA minutes" | "Priority" | "Field values" | "Escalation form" | "Submit control" | "Public composer" | "Public reply" | "Macro" | "Rating control" | "Feedback" | "Feedback control" | "Rating submit" | "Session event" | "CSAT event" | "Automation ID" | `Field ${number}` | "URL" | "Platform" | "Zendesk URL" | "Zendesk search" | "Message text" | "Ticket subject" | "Expected text" | "Expected reply" | "Recipient" | "Email subject" | "Email body";
  prompt: string;
  sharedKey?: string;
}

export interface BrowserAuthoringSource {
  channel?: string | null | undefined;
  testData?: string | null | undefined;
  testSteps?: string | null | undefined;
  expectedOutput?: string | null | undefined;
}

const controls = /^[\p{L}\p{N}][\p{L}\p{N} ()&'/_-]{0,119}$/u;
const fieldInput = /^(?:type|enter) (?:the )?(test message|message|ticket subject|subject) (?:in|into) (?:the )?["“]([^"”]+)["”] field$/i;
const visibleValue = /^(?:(?:verify|confirm|check) (?:that )?)?(?:the )?(sent message|test message|message|ticket subject|subject) (?:is visible|is displayed|appears on (?:the )?screen)$/i;
const sendDm = /^send (?:an? |the )?(?:test )?(?:(?:instagram|facebook|messenger) )?(?:dm|direct message|(?:test )?message)(?: (?:to|on|in) (?:the )?(.+))?$/i;
const needsNavigation = /^(?:open|go to|navigate to|visit|access) (?:the )?(.+)$/i;
const existingTicket = /^open (?:(?:the )?same ticket|(?:the )?ticket from the previous test|(?:the )?escalated ticket|any ticket|a ticket that has a few messages)$/i;
const zendeskPage = /^go to (.+?)\s+\((https?:\/\/[^\s)]+)\)$/i;
const sendEmail = /^(?:the customer\s+|customer\s+)?sends?\s+(?:a|an|the|new)\s+(?:[^.]{0,45}\s+)?email\b/i;
const strictSmtpSend = /^send\s+email(?:\s+(?:using|from|with)\s+test\s+data|\s+to\s+")/i;
const emailAddress = /\b[\w.+-]+@[\w.-]+\.\w{2,}\b/;
const browserChannel = /^(?:web(?: form| browser| ui)?|browser(?: ui)?|ui)$/i;
const stripNumber = (line: string) => line.replace(/^\s*\d+[.)]\s+/, "").trim();
const dataKey = (value: string) => value.trim().toLowerCase().replace(/[^a-z0-9]+/g, "");
const compoundInstruction = /\b(?:then|followed by|and (?:send|open|verify|click|check))\b/i;
const isDmStep = (step: string) => sendDm.test(step.replace(/[.]$/, "")) && !compoundInstruction.test(step);

function xpathText(value: string): string {
  if (!value.includes("'")) return `'${value}'`;
  if (!value.includes('"')) return `"${value}"`;
  return `concat(${value.split("'").map(part => `'${part}'`).join(`, "'", `)})`;
}

function fields(data: string | null | undefined) {
  const result = new Map<string, string>();
  for (const line of (data ?? "").split(/\r?\n/)) {
    const colon = line.indexOf(":");
    if (colon >= 0) result.set(dataKey(line.slice(0, colon)), line.slice(colon + 1).trim());
  }
  return result;
}

const widgetReference = /\b(?:chatbot|chat widget|web chat widget)\b/i;
const widgetInput = /^(?:send (?:an? |the )?(?:test )?message(?: (?:to|in|through|using) (?:the )?(?:chatbot(?: widget)?|chat widget))?|ask (?:the )?chatbot (?:a |the )?(?:test )?question)$/i;
const widgetReply = /^(?:(?:check|verify|confirm) (?:that )?)?(?:the )?(?:chatbot|bot) (?:replies|responds)(?: (?:with|containing) ["“]([^"”]+)["”])?$/i;

export function resolvePlainWidgetAuthoring(source: BrowserAuthoringSource) {
  const steps = (source.testSteps ?? "").split(/\r?\n/).map(line => stripNumber(line).replace(/[.]$/, "")).filter(Boolean);
  if (!widgetReference.test(`${source.channel ?? ""} ${steps.join(" ")}`) || steps.filter(step => widgetInput.test(step)).length !== 1) return undefined;
  if (steps.some((step, index) => !widgetInput.test(step) && !widgetReply.test(step)
    && !/^(?:open|launch) (?:the )?(?:chatbot(?: widget)?|chat widget)$/i.test(step)
    && !(index === 0 && needsNavigation.test(step) && !compoundInstruction.test(step)))) return undefined;

  const expected = source.expectedOutput?.trim() ?? "";
  const replyLine = expected ? widgetReply.exec(expected.replace(/[.]$/, "")) : undefined;
  // Leave multi-turn flows and separate expected outcomes to the existing
  // conversation editor instead of collapsing them into a single reply.
  if (expected && !replyLine) return undefined;
  const data = fields(source.testData);
  const destination = steps[0]?.match(needsNavigation)?.[1] ?? "";
  const url = isBrowserAuthoringUrl(destination) ? destination : data.get("url") || data.get("chaturl") || "";
  const message = data.get("messagetext") ?? "";
  const reply = replyLine?.[1] || data.get("expectedreply") || "";
  const questions: BrowserAuthoringQuestion[] = [];
  if (!(isBrowserAuthoringUrl(url) || /^\{\{BASE_URL\}\}(?:\/|$)/.test(url)) || browserAccountProviderForUrl(url)) {
    const namedPage = controls.test(destination) && !widgetReference.test(destination) && !/\btest data\b/i.test(destination);
    questions.push({ field: "URL", prompt: "What page URL contains the chatbot widget?", ...(namedPage ? { sharedKey: destination.toLowerCase() } : {}) });
  }
  if (!message) questions.push({ field: "Message text", prompt: "What exact message should be sent to the chatbot?" });
  if (!reply) questions.push({ field: "Expected reply", prompt: "What exact phrase should the chatbot reply contain?" });
  return { url, message, reply, questions };
}

export function isBrowserAuthoringUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return /^https?:\/\//i.test(value) && !url.username && !url.password && !/\s/.test(value);
  } catch {
    return false;
  }
}

export function writeBrowserAuthoringAnswer(data: string, field: BrowserAuthoringQuestion["field"], answer: string): string {
  let value = answer.trim();
  if (field === "Requester ID" && !isRequesterId(value)) throw new Error("Enter a numeric Zendesk requester ID.");
  if (!value || /[\r\n]/.test(value) || value.length > 1500) throw new Error(`Enter one value for ${field}.`);
  if ((field.endsWith(" ID") || field === "SLA minutes") && !/^[1-9]\d*$/.test(value)) throw new Error("Enter a positive number for " + field + ".");
  if (field === "Field values") {
    const fields: unknown = JSON.parse(value);
    if (!fields || typeof fields !== "object" || Array.isArray(fields) || !Object.keys(fields).length
      || Object.entries(fields).some(([key, text]) => !/^\d+$/.test(key) || typeof text !== "string" || !text.trim())) {
      throw new Error("Enter field values as a JSON object with numeric IDs and text values.");
    }
  }
  if (field === "Platform" && !/^Facebook (?:Post|Messenger)$/i.test(value)) throw new Error("Enter Facebook Post or Facebook Messenger.");
  if (field === "Zendesk URL") {
    const origin = zendeskOrigin(value);
    if (!origin) throw new Error("Enter a Zendesk subdomain or HTTPS account URL.");
    value = origin;
  }
  if (field === "Zendesk search" && !socialSearchReference(value)) throw new Error("Enter the Zendesk ticket search URL containing the message reference.");
  if (field === "URL" && !isBrowserAuthoringUrl(value)) throw new Error("Enter a full HTTP or HTTPS page URL without credentials.");
  if (field === "Recipient" && !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(value)) throw new Error("Enter the test recipient's email address.");
  if (field === "Ticket reference") {
    const source = value.match(/^case:(.+)$/i)?.[1]?.trim();
    if (!source && !/^[1-9]\d*$/.test(value)) throw new Error("Enter a numeric ticket ID or select a source case.");
    const cleaned = data.split(/\r?\n/).filter(line => !/^\s*(?:ticket id|ticket source case|submission case|social source case)\s*:/i.test(line)).join("\n");
    return writeBrowserAuthoringAnswer(cleaned, source ? "Ticket source case" : "Ticket ID", source ?? value);
  }
  const key = dataKey(field);
  const retained = data.split(/\r?\n/).filter(line => {
    const colon = line.indexOf(":");
    return colon < 0 || dataKey(line.slice(0, colon)) !== key;
  }).join("\n").trim();
  return [retained, `${field}: ${value}`].filter(Boolean).join("\n");
}

export function savedBrowserAuthoringDestination(source: BrowserAuthoringSource) {
  const url = fields(source.testData).get("url");
  if (!url || !isBrowserAuthoringUrl(url)) return undefined;
  const withoutUrl = (source.testData ?? "").split(/\r?\n/).filter(line => !/^\s*url\s*:/i.test(line)).join("\n");
  const key = resolveBrowserAuthoring({ ...source, testData: withoutUrl }).questions.find(question => question.field === "URL")?.sharedKey;
  if (key === facebookPostQuestion.sharedKey && !facebookPost(url)) return undefined;
  return key ? { key, url } : undefined;
}

export function browserAccountForAuthoringSource(source: BrowserAuthoringSource) {
  const { testSteps, expectedOutput, questions, testData, sessionProvider } = resolveBrowserAuthoring(source);
  if (sessionProvider) return sessionProvider === "zendesk" ? undefined : sessionProvider;
  if (questions.some(question => question.field === "URL")) return undefined;
  const operation = testSteps.match(/^2\. Zendesk social: (.+)$/m)?.[1]?.trim();
  if (operation) {
    const data = fields(testData);
    const checks = Array.from(expectedOutput.matchAll(/^Zendesk social check: (.+?) = /gm), match => match[1]!);
    if (needsFacebookCustomerSession(operation, checks, Boolean(data.get("requesterid") || data.get("requestername")))) return "facebook";
  }
  const startingStep = testSteps.split(/\r?\n/).map(stripNumber).find(Boolean)?.replace(/[.]$/, "") ?? "";
  const destination = startingStep.match(needsNavigation)?.[1];
  if (!destination) return undefined;
  const url = instagramPostNavigation.test(startingStep) || /\b(?:in|from|given in|specified in) test data$/i.test(destination)
    ? fields(testData).get("url")
    : destination;
  if (!url) return undefined;
  const provider = browserAccountProviderForUrl(url);
  return provider && !isBrowserAccountSignInUrl(provider, url) ? provider : undefined;
}

type SessionProvider = BrowserAccountProvider | "zendesk";

function sessionForUrl(url: string): SessionProvider | undefined {
  if (isZendeskStaffUrl(url) && isBrowserAuthoringUrl(url) && url.startsWith("https://") && !new URL(url).port) return "zendesk";
  const provider = browserAccountProviderForUrl(url);
  return provider && !isBrowserAccountSignInUrl(provider, url) ? provider : undefined;
}

function sessionForName(name: string): SessionProvider | undefined {
  if (/^facebook(?: (?:post|message|messenger|direct message))?$|^messenger$/i.test(name)) return "facebook";
  if (/^instagram(?: (?:dm|direct message))?$/i.test(name)) return "instagram";
  if (/^gmail$/i.test(name)) return "gmail";
  if (/^tik ?tok$/i.test(name)) return "tiktok";
  if (/^zendesk(?: (?:agent|staff|workspace))?$/i.test(name)) return "zendesk";
  return undefined;
}

const loginStep = /^(?:(?:the )?(?:customer|user|agent|tester) )?(?:log(?:s)? ?in|sign(?:s)? ?in)(?: ?(?:to|on) (?:the )?(facebook(?: messenger)?|messenger|instagram|gmail|tik ?tok|zendesk(?: agent)?)(?: (?:app|account|workspace|portal|platform))?)?(?: (?:as (?:an? |the )?(?:customer|user|agent|tester)|(?:using|with) (?:a |the |my )?test account))?$/i;

function savedSessionSteps(source: BrowserAuthoringSource) {
  const steps = (source.testSteps ?? "").split(/\r?\n/).map(line => stripNumber(line).replace(/\.$/, "")).filter(Boolean);
  const combined = steps[0]?.match(/^(.+?) (?:and|then) ((?:send|message via|open|click|tap|navigate to|go to|visit|post|leave) .+)$/i);
  if (combined && loginStep.test(combined[1]!)) steps.splice(0, 1, combined[1]!, combined[2]!);
  const firstUrl = steps[0]?.match(needsNavigation)?.[1] ?? "";
  const index = loginStep.test(steps[0] ?? "") ? 0 : firstUrl && loginStep.test(steps[1] ?? "") ? 1 : -1;
  if (index < 0) return;
  const login = steps[index]!.match(loginStep)!;
  const remaining = steps.filter((_, i) => i !== index);
  if (/\b(?:password|credentials?|invalid|incorrect|unauthorized|login|log[ -]?in|sign[ -]?in|sign[ -]?out|log[ -]?out|switch account|two.factor|2fa|otp|verification code)\b/i.test(
    [...remaining.slice(index), source.expectedOutput ?? ""].join("\n"),
  )) return;

  const data = fields(source.testData);
  const supplied = data.get("url") ?? "";
  const named = sessionForName(login[1] ?? "");
  const channelProvider = sessionForName(source.channel?.trim() ?? "");
  if (named && channelProvider && named !== channelProvider) return;
  if (index === 1 && isBrowserAuthoringUrl(firstUrl)) {
    const provider = browserAccountProviderForUrl(firstUrl);
    const loginPage = provider ? isBrowserAccountSignInUrl(provider, firstUrl) :
      isZendeskHost(firstUrl) && isExplicitLoginUrl(firstUrl);
    if (loginPage) {
      const site = provider ?? "zendesk";
      if ((named ?? channelProvider) !== site || !remaining[1]) return;
      remaining.shift();
    }
  }
  const destination = remaining[0]?.match(needsNavigation)?.[1] ?? "";
  const url = isBrowserAuthoringUrl(destination) ? destination : supplied;
  const platform = named ?? channelProvider ?? sessionForUrl(url);
  if (!platform) return;
  if (index === 1 && !isBrowserAuthoringUrl(firstUrl) && !/^url in test data$/i.test(firstUrl)) return;
  if (remaining.some(step => {
    const target = step.match(needsNavigation)?.[1] ?? "";
    return isBrowserAuthoringUrl(target) && sessionForUrl(target) !== platform;
  })) return;

  const site = platform === "zendesk" ? zendeskOrigin(data.get("zendeskurl") ?? data.get("zendesksubdomain") ?? "") : undefined;
  if (!remaining.length && !source.expectedOutput?.trim()) return;
  if (!destination && (supplied || site) && !/^(?:message via|send |(?:customer )?(?:posts?|leaves?|writes?) )/i.test(remaining[0] ?? "")) {
    remaining.unshift(site && !supplied ? "Navigate to " + site + "/agent/" : "Navigate to the URL in Test Data");
  }
  if (!destination && !supplied && platform !== "zendesk" && (!remaining.length || /^(?:click|tap|expand) /i.test(remaining[0]!))) {
    const entry = browserAccountProviders[platform].loginUrl;
    remaining.unshift("Navigate to " + (platform === "gmail" ? entry : new URL(entry).origin + "/"));
  }
  if (!remaining.length) remaining.push("Navigate to the URL in Test Data");
  const channel = channelProvider || (named && !source.channel?.trim()) ? "Web Browser" : source.channel;
  return { platform, source: { ...source, channel, testSteps: remaining.map((step, i) => (i + 1) + ". " + step).join("\n") } };
}

export function resolveBrowserAuthoring(
  source: BrowserAuthoringSource,
  options?: { hasSmtpConnection?: boolean | undefined },
) {
  const ticket = resolveZendeskTicketCheck(source, fields(source.testData));
  if (ticket) return ticket;
  const login = savedSessionSteps(source);
  const result = resolveBrowserSteps(login?.source ?? source, login?.platform, options?.hasSmtpConnection);
  if (!login) return { ...result, sessionProvider: undefined };
  const first = result.testSteps.split(/\r?\n/).map(stripNumber).find(Boolean)?.replace(/[.]$/, "") ?? "";
  const target = first.match(needsNavigation)?.[1] ?? "";
  const url = /\b(?:in|from|given in|specified in) test data$/i.test(target) ? fields(result.testData).get("url") : target;
  if (!result.questions.some(q => q.field === "URL") && (!url || sessionForUrl(url) !== login.platform)) {
    result.questions.push({
      field: "URL",
      prompt: login.platform === "zendesk" ? "Enter the Zendesk agent workspace URL for the test account." :
        "Enter the signed-in " + browserAccountProviders[login.platform].label + " page URL for this test.",
    });
  }
  return { ...result, sessionProvider: login.platform };
}

function resolveBrowserSteps(source: BrowserAuthoringSource, sessionProvider?: SessionProvider, hasSmtpConnection?: boolean) {
  const originalSteps = source.testSteps ?? "";
  const originalExpected = source.expectedOutput ?? "";
  const questions: BrowserAuthoringQuestion[] = [];
  const result = { testSteps: originalSteps, expectedOutput: originalExpected, questions, executionChannel: source.channel, testData: source.testData };
  const channel = source.channel?.trim();
  if (!originalSteps.trim() || /^(?:\s*\d+[.)]\s*)?send chat message\s*:/im.test(originalSteps) || /^\s*customer input\s+\d+\s*:/im.test(source.testData ?? "")) return result;
  const numberedSteps = originalSteps.split(/\r?\n/).map(stripNumber).filter(Boolean);
  if (instagramPostNavigation.test(numberedSteps[0] ?? "")) {
    const input = fields(source.testData);
    if (!isInstagramPostUrl(input.get("url") ?? "")) {
      questions.push({ field: "URL", prompt: "What is the direct Instagram URL of the post to comment on?" });
    }
    const messageFromData = numberedSteps.some(step => {
      const comment = step.match(instagramCommentStep);
      return comment && !comment[1];
    });
    const message = input.get("messagetext");
    if (!message && messageFromData) {
      questions.push({ field: "Message text", prompt: "What exact comment should Workbench post?" });
    }
    if (message && messageFromData) {
      result.expectedOutput = originalExpected.split(/\r?\n/).map(line =>
        /^(?:the )?(?:posted comment|sent message) is visible\.?$/i.test(stripNumber(line))
          ? `The text ${JSON.stringify(message)} is visible`
          : line,
      ).join("\n");
    }
    return result;
  }
  const widget = resolvePlainWidgetAuthoring(source);
  if (widget) return { ...result, questions: widget.questions };
  if (/^\s*chat url\s*:/im.test(source.testData ?? "")) return result;

  const values = fields(source.testData);
  if (/^2\. Zendesk social: /m.test(originalSteps)) {
    const operation = originalSteps.match(/^2\. Zendesk social: (.+)$/m)?.[1];
    const requireField = (field: BrowserAuthoringQuestion["field"], prompt?: string) => {
      if (!values.get(dataKey(field)) && !questions.some(q => q.field === field)) {
        questions.push({ field, prompt: prompt ?? "Enter the exact " + field + " for this test case." });
      }
    };
    const changes = operation && !["Send Messenger message", "Post Facebook comment", "Find social ticket"].includes(operation);
    if (operation === "Post Facebook comment" && !facebookPost(values.get("url") ?? "")) {
      questions.push(facebookPostQuestion);
    }
    if ((operation === "Post Facebook comment" || operation === "Send Messenger message") && !values.get("messagetext")) {
      const reference = socialSearchReference(values.get("zendesksearch") ?? "");
      if (reference) result.testData = writeBrowserAuthoringAnswer(source.testData ?? "", "Message text", facebookTestMessage(reference));
    }
    if (changes || values.get("dedicatedticket") === "yes") {
      requireField("Ticket ID", "Which dedicated sandbox ticket should this case use?");
      if (values.get("messagetext")?.includes("{{QA_RUN_ID}}")) {
        questions.push({ field: "Message text", prompt: "Enter the original customer message including the reference on this ticket." });
      }
      if (values.get("zendesksearch")?.includes("{{QA_RUN_ID}}")) {
        questions.push({ field: "Zendesk search", prompt: "Enter the search URL for that same reference." });
      }
    }
    if (operation === "Submit positive CSAT") {
      for (const field of ["Rating control", "Feedback control", "Feedback", "Rating submit"] as const) requireField(field);
    } else if (changes && operation !== "Accept Omnichannel offer") {
      requireField("Submit control");
      if (operation === "Escalate ticket") requireField("Escalation form");
      else {
        requireField("Public composer");
        requireField("Public reply");
      }
      if (operation === "Apply FCR macro") requireField("Macro");
      if (operation === "Escalate ticket" || operation === "Resolve with custom reply") {
        const data = values.get("fieldvalues");
        if (data) {
          try {
            for (const key of Object.keys(JSON.parse(data))) {
              if (/^\d+$/.test(key)) requireField(`Field ${Number(key)}`, "What is the label of Zendesk field " + key + "?");
            }
          } catch {
            questions.push({ field: "Field values", prompt: "Enter the field IDs and saved values as a JSON object." });
          }
        }
      }
    }
    const checks = new Set(originalExpected.split(/\r?\n/).map(line => line.match(/^Zendesk social check: (.+?) = /)?.[1]));
    if (checks.has("Assignment") || checks.has("Online offer")) requireField("Agent ID");
    if (checks.has("Assignment") && values.get("platform") === "Facebook Post") requireField("Transfer agent ID");
    if (checks.has("Online offer")) requireField("Offer event");
    if (checks.has("Skills")) requireField("Skills field ID");
    if (changes && checks.has("View")) requireField("View ID");
    if (checks.has("SLA")) {
      requireField("SLA policy", "Which Zendesk SLA policy should apply?");
      requireField("SLA minutes", "What is the target in minutes for this priority?");
    }
    if (checks.has("Priority")) requireField("Priority");
    if (checks.has("FCR fields") || checks.has("Escalation")) requireField("Field values", 'Enter the field IDs and stored values as JSON, such as {"123":"value"}.');
    if (checks.has("Session ended")) requireField("Session event");
    if (checks.has("CSAT sent")) requireField("CSAT event");
    if (checks.has("Auto-close")) requireField("Automation ID");
    return result;
  }
  const social = resolveSocialAuthoring(source, values);
  if (social) return { ...result, ...social };
  const steps = originalSteps.split(/\r?\n/).filter(line => line.trim()).map(stripNumber)
    .map(step => /^(?:message|send (?:a )?message) via (?:facebook )?messenger\.?$/i.test(step)
      ? "Send a test message on Facebook Messenger" : step);
  const first = steps[0] ?? "";
  const firstDestination = first.replace(/[.]$/, "").match(needsNavigation)?.[1];
  const suppliedUrl = values.get("url");
  const isExplicitSmtp = steps.some(step => strictSmtpSend.test(step));
  const startsWithEmail = sendEmail.test(first) && !strictSmtpSend.test(first);
  const emailStep = isExplicitSmtp ? undefined : steps.find(step => sendEmail.test(step));
  if (
    startsWithEmail
    && !hasSmtpConnection
    && !isBrowserAuthoringUrl(suppliedUrl ?? "")
    && !/^\{\{BASE_URL\}\}(?:\/|$)/.test(suppliedUrl ?? "")
  ) {
    questions.push({ field: "URL", prompt: "What webmail URL should the test sender open?" });
  }
  if (emailStep) {
    if (!values.get("recipient") && !values.get("to") && !values.get("emailto") && !emailAddress.test(emailStep)) {
      questions.push({ field: "Recipient", prompt: "What test email address should receive this message?" });
    }
    if (!values.get("emailsubject") && !values.get("subject")) {
      questions.push({ field: "Email subject", prompt: "What subject should the test email use?" });
    }
    if (!values.get("emailbody") && !values.get("messagetext") && !values.get("body")) {
      questions.push({ field: "Email body", prompt: "What exact text should the test email contain, including any required keywords?" });
    }
  }
  const accountHint = `${channel ?? ""} ${sessionProvider ?? ""} ${originalSteps}`;
  const urlProvider = browserAccountProviderForUrl(firstDestination ?? "") ?? browserAccountProviderForUrl(suppliedUrl ?? "");
  const dmProvider = /\binstagram\b/i.test(accountHint) ? "instagram"
    : /\b(?:facebook|messenger)\b/i.test(accountHint) ? "facebook"
    : urlProvider === "instagram" || urlProvider === "facebook" ? urlProvider
    : undefined;
  const hasDmStep = steps.some(isDmStep);
  const socialDm = hasDmStep && Boolean(dmProvider);
  if (socialDm && dmProvider === "facebook" && !values.get("messagetext")) {
    const message = facebookTestMessage();
    values.set("messagetext", message);
    result.testData = writeBrowserAuthoringAnswer(source.testData ?? "", "Message text", message);
  }
  const unassignedDm = !dmProvider && hasDmStep && /\b(?:dm|direct message)\b/i.test(originalSteps) && !urlProvider;
  if (channel && !browserChannel.test(channel) && !(socialDm && /^(?:instagram(?: direct message)?|facebook(?: messenger| message| direct message)?|messenger)$/i.test(channel))) return result;
  if (unassignedDm) {
    questions.push({ field: "URL", prompt: "What Instagram profile or direct Facebook Messenger conversation should receive the message?" });
    if (!values.get("messagetext")) questions.push({ field: "Message text", prompt: "What exact message should this case send or check?" });
    return result;
  }
  const isMessagingDestination = (url: string) => {
    if (dmProvider === "facebook") return Boolean(facebookMessengerThreadId(url));
    if (browserAccountProviderForUrl(url) !== "instagram") return false;
    const profile = new URL(url).pathname.match(/^\/([a-z0-9._]+)\/?$/i)?.[1];
    return Boolean(profile && !/^(?:accounts|challenge|checkpoint|direct|explore|reels|p|stories)$/i.test(profile));
  };
  let changedSteps = false;
  function neededValue(kind: string) {
    const isSubject = /subject/i.test(kind);
    const field = isSubject ? "Ticket subject" : "Message text";
    const value = values.get(dataKey(field));
    if (!value && !questions.some(question => question.field === field)) {
      questions.push({ field, prompt: isSubject ? "What exact ticket subject should this case use?" : "What exact message should this case send or check?" });
    }
    return value;
  }

  const dmDestination = socialDm ? first.replace(/[.]$/, "").match(sendDm)?.[1] : undefined;
  const namedPage = firstDestination && controls.test(firstDestination) && !/^(?:ticket|selected|assigned|link|url|dialog|dropdown|menu)\b/i.test(firstDestination)
    && (/\b(?:site|website|page|portal|workspace|help center|inbox|dashboard|profile|account)\b/i.test(firstDestination) || /^(?:Instagram|Zendesk|Gmail|Facebook|Messenger|TikTok)$/i.test(firstDestination));
  const asksForDataUrl = /^navigate to the url in test data[.]?$/i.test(first);
  const hasConcreteStart = asksForDataUrl || (firstDestination && /^(?:https?:\/\/|\{\{BASE_URL\}\})/i.test(firstDestination));
  const priorTicketStart = existingTicket.test(first.replace(/[.]$/, ""));
  const linkedPage = first.match(zendeskPage)?.[2];
  const replaceDmStart = socialDm && hasConcreteStart && !asksForDataUrl && !isMessagingDestination(firstDestination ?? "");
  const plainActionStart = /^(?:click|tap|expand) (?:the )?[\p{L}\p{N}][\p{L}\p{N} ()&'/_-]{0,119}[.]?$/iu.test(first) || fieldInput.test(first.replace(/[.]$/, "")) || (first.includes(" > ") && /^open /i.test(first));
  if (startsWithEmail && suppliedUrl && !questions.some(question => question.field === "URL")) {
    steps.unshift("Navigate to the URL in Test Data");
    changedSteps = true;
  } else if (linkedPage && isBrowserAuthoringUrl(linkedPage)) {
    steps[0] = `Navigate to ${linkedPage}`;
    changedSteps = true;
  } else if (priorTicketStart || namedPage || asksForDataUrl || replaceDmStart || (!hasConcreteStart && (plainActionStart || socialDm))) {
    if (!suppliedUrl || (socialDm
      ? !isMessagingDestination(suppliedUrl)
      : !isBrowserAuthoringUrl(suppliedUrl) && !/^\{\{BASE_URL\}\}(?:\/|$)/.test(suppliedUrl))) {
      const destination = namedPage ? firstDestination : dmDestination;
      questions.push({
        field: "URL",
        prompt: priorTicketStart ? "What is the URL of the existing Zendesk ticket this case should open?" : socialDm && dmProvider === "facebook" ? "What is the direct Messenger conversation URL for the test recipient?" : destination ? `What URL should Workbench open for ${destination}?` : socialDm ? "What Instagram profile should receive the message?" : "What URL should Workbench open before these steps?",
        ...(destination ? { sharedKey: destination.toLowerCase().replace(/\s+/g, " ") } : {}),
      });
    }
    if (priorTicketStart || namedPage || replaceDmStart) {
      steps[0] = "Navigate to the URL in Test Data";
      changedSteps = true;
    } else if (!asksForDataUrl) {
      steps.unshift("Navigate to the URL in Test Data");
      changedSteps = true;
    }
  }

  const dmUrl = !replaceDmStart && firstDestination && isBrowserAuthoringUrl(firstDestination) ? firstDestination : suppliedUrl ?? "";
  const composer = dmProvider === "facebook" ? '[contenteditable="true"][role="textbox"]:visible' : '[contenteditable="true"][role="textbox"]';
  const compiledSteps = steps.flatMap((step, index) => {
    const clean = step.replace(/[.]$/, "");
    if (socialDm && isDmStep(clean)) {
      const message = neededValue("test message");
      if (message && isMessagingDestination(dmUrl)) {
        changedSteps = true;
        const previousStep = steps[index - 1] ?? "";
        return [
          ...(dmProvider === "facebook" || /^click (?:button )?["“]?message["”]?[.]?$/i.test(previousStep) ? [] : ['Click "Message"']),
          `Wait for ${composer} to be visible`,
          `Fill ${composer} with Message text from Test Data`,
          `Press Enter in ${composer}`,
        ];
      }
    }
    const control = clean.match(/^(?:click|tap) (?:on )?(?:the )?["\u201c]?([\p{L}\p{N}][\p{L}\p{N} _-]{0,100})["\u201d]? (button|link|tab)$/iu);
    if (control && !compoundInstruction.test(clean) && !/\b(?:and|or|then|if|when)\b/i.test(control[1]!)) {
      changedSteps = true;
      return ["Click " + control[2]!.toLowerCase() + " " + JSON.stringify(control[1])];
    }
    const input = clean.match(fieldInput);
    if (input?.[1] && input[2]) {
      const value = neededValue(input[1]);
      if (value) {
        changedSteps = true;
        return [`Enter ${JSON.stringify(value)} into ${JSON.stringify(input[2])} field`];
      }
    }
    const path = clean.match(/^open (?:the )?(.+ > .+)$/i)?.[1]?.split(/\s*>\s*/);
    if (path?.every(label => controls.test(label))) {
      changedSteps = true;
      return path.map(label => `Click ${JSON.stringify(label)}`);
    }
    const target = clean.match(/^(?:click|tap|expand) (?:the )?(.+)$/i)?.[1];
    if (target && controls.test(target) && !/\b(?:button|link|tab|dropdown|menu|checkbox|icon)\b/i.test(target) && !/^(?:on |and |after )/i.test(target) && !/\b(?:and|then|if|when|until)\b/i.test(target)) {
      changedSteps = true;
      return [`Click ${JSON.stringify(target)}`];
    }
    return [step];
  });

  let expectedOutput = originalExpected.split(/\r?\n/).map(line => {
    const resultText = stripNumber(line).replace(/[.]$/, "");
    const explicitText = resultText.match(/^(?:verify|check|confirm) (?:that )?(?:the )?text ["?]([^"?]+)["?] (?:is visible|is displayed|appears on screen)$/i);
    if (explicitText) return "The text " + JSON.stringify(explicitText[1]) + " is visible";
    const valueType = resultText.match(visibleValue)?.[1];
    if (!valueType) return line;
    const value = neededValue(valueType);
    if (!value) return line;
    if (socialDm && /message/i.test(valueType)) {
      const exact = `normalize-space(.)=${xpathText(value.replace(/\s+/g, " "))}`;
      const sentMessage = `//*[${exact} and not(.//*[${exact}]) and not(ancestor-or-self::*[@contenteditable="true"]) and not(//*[@contenteditable="true" and @role="textbox" and ${exact}])]`;
      return `At least one element matching ${sentMessage} is visible`;
    }
    return `The text ${JSON.stringify(value)} is visible`;
  }).join("\n");
  if (!expectedOutput.trim() && (changedSteps || hasConcreteStart)) {
    const expectedText = values.get("expectedtext");
    if (expectedText) expectedOutput = `The text ${JSON.stringify(expectedText)} is visible`;
    else questions.push({ field: "Expected text", prompt: "What exact text should appear when this case succeeds?" });
  }
  return {
    testSteps: changedSteps ? compiledSteps.map((step, index) => `${index + 1}. ${step}`).join("\n") : originalSteps,
    expectedOutput,
    questions,
    executionChannel: socialDm ? "Web Browser" : source.channel,
    testData: result.testData,
  };
}
