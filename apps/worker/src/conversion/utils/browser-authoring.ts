import { browserAccountProviderForUrl, facebookMessengerThreadId, isBrowserAccountSignInUrl, isInstagramPostUrl } from "../../execution/browser-account-session.js";
import { instagramCommentStep, instagramPostNavigation } from "./instagram-comment.ts";

export interface BrowserAuthoringQuestion {
  field: "URL" | "Message text" | "Ticket subject" | "Expected text" | "Expected reply" | "Recipient" | "Email subject" | "Email body";
  prompt: string;
  sharedKey?: string;
}

interface BrowserAuthoringSource {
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
  const value = answer.trim();
  if (!value || /[\r\n]/.test(value) || value.length > 1500) throw new Error(`Enter one value for ${field}.`);
  if (field === "URL" && !isBrowserAuthoringUrl(value)) throw new Error("Enter a full HTTP or HTTPS page URL without credentials.");
  if (field === "Recipient" && !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(value)) throw new Error("Enter the test recipient's email address.");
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
  return key ? { key, url } : undefined;
}

export function browserAccountForAuthoringSource(source: BrowserAuthoringSource) {
  const { testSteps, questions } = resolveBrowserAuthoring(source);
  if (questions.some(question => question.field === "URL")) return undefined;
  const startingStep = testSteps.split(/\r?\n/).map(stripNumber).find(Boolean)?.replace(/[.]$/, "") ?? "";
  const destination = startingStep.match(needsNavigation)?.[1];
  if (!destination) return undefined;
  const url = instagramPostNavigation.test(startingStep) || /\b(?:in|from|given in|specified in) test data$/i.test(destination)
    ? fields(source.testData).get("url")
    : destination;
  if (!url) return undefined;
  const provider = browserAccountProviderForUrl(url);
  return provider && !isBrowserAccountSignInUrl(provider, url) ? provider : undefined;
}

export function resolveBrowserAuthoring(source: BrowserAuthoringSource) {
  const originalSteps = source.testSteps ?? "";
  const originalExpected = source.expectedOutput ?? "";
  const questions: BrowserAuthoringQuestion[] = [];
  const result = { testSteps: originalSteps, expectedOutput: originalExpected, questions, executionChannel: source.channel };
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
  const steps = originalSteps.split(/\r?\n/).filter(line => line.trim()).map(stripNumber);
  const first = steps[0] ?? "";
  const firstDestination = first.replace(/[.]$/, "").match(needsNavigation)?.[1];
  const suppliedUrl = values.get("url");
  const startsWithEmail = sendEmail.test(first);
  const emailStep = steps.find(step => sendEmail.test(step));
  if (startsWithEmail && !isBrowserAuthoringUrl(suppliedUrl ?? "") && !/^\{\{BASE_URL\}\}(?:\/|$)/.test(suppliedUrl ?? "")) {
    questions.push({ field: "URL", prompt: "What webmail URL should the test sender open?" });
  }
  if (emailStep) {
    if (!values.get("recipient") && !emailAddress.test(emailStep)) {
      questions.push({ field: "Recipient", prompt: "What test email address should receive this message?" });
    }
    if (!values.get("emailsubject") && !values.get("subject")) {
      questions.push({ field: "Email subject", prompt: "What subject should the test email use?" });
    }
    if (!values.get("emailbody") && !values.get("messagetext") && !values.get("body")) {
      questions.push({ field: "Email body", prompt: "What exact text should the test email contain, including any required keywords?" });
    }
  }
  const accountHint = `${channel ?? ""} ${originalSteps}`;
  const urlProvider = browserAccountProviderForUrl(firstDestination ?? "") ?? browserAccountProviderForUrl(suppliedUrl ?? "");
  const dmProvider = /\binstagram\b/i.test(accountHint) ? "instagram"
    : /\b(?:facebook|messenger)\b/i.test(accountHint) ? "facebook"
    : urlProvider === "instagram" || urlProvider === "facebook" ? urlProvider
    : undefined;
  const hasDmStep = steps.some(isDmStep);
  const socialDm = hasDmStep && Boolean(dmProvider);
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
    const valueType = stripNumber(line).replace(/[.]$/, "").match(visibleValue)?.[1];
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
  };
}
