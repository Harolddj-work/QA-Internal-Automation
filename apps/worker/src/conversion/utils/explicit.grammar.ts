import type { z } from "zod";
import { instagramTicketCreatedAssertion, instagramTicketCreatedPattern } from "./instagram-ticket-created.js";
import type { PipelineCaseSchema } from "../schemas/instruction.schema.js";
import { submittedTicketField, SUBMITTED_TICKET_ID, SUBMITTED_TICKET_SUBJECT, TICKET_RUN_ID } from "./submitted-ticket.js";
import { isInstagramPostUrl } from "../../execution/browser-account-session.ts";
import { instagramCommentActions, instagramCommentStep, instagramPostNavigation, linkedInstagramCommentStep } from "./instagram-comment.ts";
import { openZendeskEventsStep, scrollZendeskEventStep, zendeskChannelExpectation, zendeskEventExpectation, zendeskEventField, zendeskTicketChannel } from "./zendesk-events.ts";
import { socialFcrTicketFields, submitInstagramReplyStep, verifyInstagramReplyStep, verifyInstagramClosedStep } from "./social-fcr.ts";
import { applyZendeskMacroFromDataStep, applyZendeskMacroLiteralStep, splitZendeskMacroPath, submitZendeskTicketStep } from "./zendesk-ticket-actions.ts";

/**
 * Explicit-source grammar (deterministic, no AI).
 *
 * Everything produced here is *grounded*: every selector, value, URL and expected
 * string is supplied by the case or a registered browser flow.
 * Anything the grammar cannot classify is reported as UNKNOWN so the
 * existing AI fallback (or a clarification) handles it exactly as before.
 */

type PipelineCase = z.infer<typeof PipelineCaseSchema>;
type JsonRecord = Record<string, unknown>;

/* ------------------------------------------------------------------ */
/* Policy                                                              */
/* ------------------------------------------------------------------ */

/**
 * CONVERSION_STRICT_QUALIFIERS=true makes descriptive qualifiers (for example
 * "... is visible with an authentication error message") and page-identity
 * statements (for example "the cart page is displayed") blocking instead of
 * advisory. Default: advisory, recorded in notes, never silently dropped.
 */
export function strictQualifiers(): boolean {
  return (process.env.CONVERSION_STRICT_QUALIFIERS ?? "").trim().toLowerCase() === "true";
}

/* ------------------------------------------------------------------ */
/* Selector parsing                                                    */
/* ------------------------------------------------------------------ */

export interface ParsedSelector {
  strategy: "css" | "xpath";
  value: string;
}

function topLevelTokens(value: string): string[] {
  const tokens: string[] = [];
  let current = "";
  let bracket = 0;
  let paren = 0;
  let quote: string | null = null;
  for (const ch of value) {
    if (quote) {
      current += ch;
      if (ch === quote) quote = null;
      continue;
    }
    if ((ch === "'" || ch === '"') && bracket > 0) {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === "[") bracket += 1;
    if (ch === "]") bracket = Math.max(0, bracket - 1);
    if (ch === "(") paren += 1;
    if (ch === ")") paren = Math.max(0, paren - 1);
    if (/\s/.test(ch) && bracket === 0 && paren === 0) {
      if (current) tokens.push(current);
      current = "";
      continue;
    }
    current += ch;
  }
  if (current) tokens.push(current);
  return tokens;
}

const COMPOUND_SELECTOR = /^(?:[a-z][\w-]*|\*)?(?:(?:[#.][A-Za-z_-][\w-]*)|(?:\[[^\]]+\])|(?::{1,2}[\w-]+(?:\([^)]*\))?))+$/;
const TAG_SELECTOR = /^(?:a|button|input|select|option|textarea|form|div|span|p|label|ul|ol|li|table|thead|tbody|tr|td|th|main|section|article|header|footer|nav|h[1-6]|img|svg|path|fieldset|legend|details|summary|dialog|\*)$/i;
const COMBINATORS = new Set([">", "+", "~"]);

function unwrap(value: string): string {
  const trimmed = value.trim();
  const wrapped = trimmed.match(/^(["“'`])([\s\S]*)(["”'`])$/);
  if (wrapped?.[2] !== undefined && wrapped[1] !== undefined && wrapped[3] !== undefined) {
    const open = wrapped[1];
    const close = wrapped[3];
    const pairs: Record<string, string> = { '"': '"', "“": "”", "'": "'", "`": "`" };
    if (pairs[open] === close) return wrapped[2].trim();
  }
  return trimmed;
}

/** Returns a selector only when the whole string is unmistakably a selector. */
export function parseSelector(raw: string): ParsedSelector | null {
  let value = unwrap(raw);
  value = value.replace(/[.,;]+$/, "").trim();
  if (!value) return null;

  if (/^xpath\s*=/i.test(value)) {
    const xpath = value.replace(/^xpath\s*=\s*/i, "").trim();
    return xpath ? { strategy: "xpath", value: xpath } : null;
  }
  if (/^\(?\/\/\S/.test(value)) return { strategy: "xpath", value };
  if (/^css\s*=/i.test(value)) value = value.replace(/^css\s*=\s*/i, "").trim();

  const tokens = topLevelTokens(value);
  if (tokens.length === 0) return null;
  let expectCompound = true;
  let hasQualifiedSelector = false;
  for (const token of tokens) {
    if (COMBINATORS.has(token)) {
      if (expectCompound) return null;
      expectCompound = true;
      continue;
    }
    if (COMPOUND_SELECTOR.test(token)) hasQualifiedSelector = true;
    else if (!TAG_SELECTOR.test(token)) return null;
    expectCompound = false;
  }
  if (expectCompound || !hasQualifiedSelector) return null;
  return { strategy: "css", value };
}

function locatorFrom(selector: ParsedSelector): JsonRecord {
  return { strategy: selector.strategy, value: selector.value };
}

/* ------------------------------------------------------------------ */
/* Test Data                                                           */
/* ------------------------------------------------------------------ */

export interface TestDataEntry {
  key: string;
  value: string;
}

export function parseTestData(testData: string | null | undefined): TestDataEntry[] {
  if (!testData?.trim()) return [];
  const lines = /[\r\n]/.test(testData.trim()) ? testData.split(/\r?\n/) : testData.split(/;/);
  const entries: TestDataEntry[] = [];
  for (const line of lines) {
    const match = line.match(/^\s*([^:=]+?)\s*[:=]\s*(.+?)\s*$/);
    if (match?.[1] && match[2]) entries.push({ key: match[1].trim(), value: match[2].trim() });
  }
  return entries;
}

function words(value: string): string[] {
  return value.toLocaleLowerCase().replace(/[^a-z0-9$.\s]/g, " ").split(/\s+/).filter(Boolean);
}

function testDataValue(testData: string | null | undefined, wantedKey: RegExp): string | null {
  const entry = parseTestData(testData).find((item) => wantedKey.test(item.key.trim()));
  return entry?.value ?? null;
}

interface SelectorEntry {
  words: string[];
  selector: ParsedSelector;
}

function selectorEntries(testData: string | null | undefined): SelectorEntry[] {
  const entries: SelectorEntry[] = [];
  for (const entry of parseTestData(testData)) {
    if (!/\b(?:selector|locator)\b/i.test(entry.key)) continue;
    const selector = parseSelector(entry.value);
    if (!selector) continue;
    const keyWords = words(entry.key.replace(/\b(?:selector|locator)\b/gi, " "));
    if (keyWords.length > 0) entries.push({ words: keyWords, selector });
  }
  return entries;
}

/* ------------------------------------------------------------------ */
/* Step grammar                                                        */
/* ------------------------------------------------------------------ */

function stripPrefix(value: string): string {
  return value.trim().replace(/^(?:\d+\s*[.)]?\s+|[-*•]\s*)/, "").trim();
}

function cleanValue(raw: string, testData: string | null | undefined): string | null {
  let value = raw.trim();
  const wrapped = unwrap(value);
  if (wrapped !== value) return wrapped || null;
  value = value.replace(/[.,;]$/, "").trim();
  const reference = value.match(/^(?:the\s+)?(.+?)\s+(?:from|in)\s+test data$/i);
  if (reference?.[1]) {
    const wanted = reference[1].toLocaleLowerCase().replace(/[^a-z0-9]/g, "");
    const found = parseTestData(testData).find((entry) => entry.key.toLocaleLowerCase().replace(/[^a-z0-9]/g, "") === wanted);
    return found?.value ?? null;
  }
  return value || null;
}

export function findNavigateUrls(testSteps: string | null | undefined): string[] {
  const urls: string[] = [];
  for (const line of (testSteps ?? "").split(/\r?\n/)) {
    const step = stripPrefix(line).replace(/[.]$/, "");
    const match = step.match(/^(?:navigate to|go to|open|visit)\s+(https?:\/\/\S+)$/i);
    if (match?.[1]) urls.push(match[1]);
  }
  return urls;
}

/**
 * Maps a step whose target is an *explicit selector* (CSS/XPath) or an explicit
 * Test Data reference. Returns null when the step is not of that form so the
 * existing rules (and then AI) keep their current behavior.
 */
export function mapExplicitStep(sourceStep: string, testCase: PipelineCase): JsonRecord[] | null {
  const step = stripPrefix(sourceStep).replace(/[.]$/, "");
  const testData = testCase.testData;
  let match: RegExpMatchArray | null;

  const submitFcr = step.match(submitInstagramReplyStep);
  if (submitFcr) {
    const macro = testDataValue(testData, /^instagram\s+reply\s+macro$/i)?.split(">").map(part => part.trim());
    const data = parseTestData(testData);
    const ticketFields = socialFcrTicketFields.flatMap(field => {
      const value = data.find(entry => entry.key.toLowerCase() === field.toLowerCase())?.value;
      return value ? [{ field, value }] : [];
    });
    if (submitFcr[1] && ticketFields.length !== socialFcrTicketFields.length) return null;
    return macro?.every(part => part && !findPlaceholder(part)) && ticketFields.every(entry => !findPlaceholder(entry.value))
      ? [{ type: "submitInstagramFcrReply", macro, ...(ticketFields.length ? { ticketFields } : {}),
        description: "Send one public Instagram reply and submit the ticket as Closed.", sourceStep }]
      : null;
  }
  const verifiesReply = verifyInstagramReplyStep.test(step);
  if (verifiesReply || verifyInstagramClosedStep.test(step)) {
    const replyCaseId = testDataValue(testData, /^zendesk\s+reply\s+case$/i);
    return replyCaseId && !findPlaceholder(replyCaseId)
      ? [{ type: verifiesReply ? "verifyLinkedInstagramReply" : "verifyLinkedInstagramClosed", replyCaseId,
        description: verifiesReply ? "Verify the exact public reply on the original Instagram comment." : "Verify the linked ticket is Closed.", sourceStep }]
      : null;
  }
  if (openZendeskEventsStep.test(step)) {
    return [{ type: "openZendeskTicketEvents", description: "Open the Events view on the Zendesk ticket.", sourceStep }];
  }
  const applyMacroLiteral = step.match(applyZendeskMacroLiteralStep);
  if (applyMacroLiteral) {
    try {
      const raw = JSON.parse(applyMacroLiteral[1]!) as string;
      const macro = splitZendeskMacroPath(raw);
      return macro.length && macro.every(part => !findPlaceholder(part))
        ? [{ type: "applyZendeskMacro", macro, description: `Apply Zendesk macro ${macro.join(" > ")}.`, sourceStep }]
        : null;
    } catch {
      return null;
    }
  }
  if (applyZendeskMacroFromDataStep.test(step)) {
    const raw = testDataValue(testData, /^(?:escalation\s+|zendesk\s+)?macro$/i);
    const macro = raw ? splitZendeskMacroPath(raw) : [];
    return macro.length && macro.every(part => !findPlaceholder(part))
      ? [{ type: "applyZendeskMacro", macro, description: `Apply Zendesk macro ${macro.join(" > ")}.`, sourceStep }]
      : null;
  }
  const submitTicket = step.match(submitZendeskTicketStep);
  if (submitTicket) {
    try {
      const status = (JSON.parse(submitTicket[1]!) as string).trim();
      return status && !findPlaceholder(status)
        ? [{ type: "submitZendeskTicket", status, description: `Submit the Zendesk ticket as ${status}.`, sourceStep }]
        : null;
    } catch {
      return null;
    }
  }
  const scrollEvent = step.match(scrollZendeskEventStep);
  if (scrollEvent) {
    return [{ type: "scroll", locator: zendeskEventField(scrollEvent[1]!), description: "Scroll to the ticket event field.", sourceStep }];
  }
  if (instagramPostNavigation.test(step)) {
    const target = testDataValue(testData, /^url$/i);
    return target && isInstagramPostUrl(target)
      ? [{ type: "navigate", url: target, description: "Open the Instagram post from Test Data.", sourceStep }]
      : null;
  }
  const comment = step.match(instagramCommentStep);
  if (comment) {
    const target = testDataValue(testData, /^url$/i);
    const start = (testCase.testSteps ?? "").split(/\r?\n/).find(line => line.trim());
    if (!target || !isInstagramPostUrl(target) || !instagramPostNavigation.test(stripPrefix(start ?? ""))) return null;
    let message: string | null;
    try {
      message = comment[1] ? JSON.parse(comment[1]) as string : testDataValue(testData, /^message\s+text$/i);
    } catch {
      return null;
    }
    return message?.trim() && !findPlaceholder(message)
      ? instagramCommentActions(message).map(action => ({ ...action, sourceStep }))
      : null;
  }

  const instagramView = step.match(/^Open matching Instagram (DM|post comment) ticket in Zendesk Views using Message text from Test Data$/i);
  const linkedComment = linkedInstagramCommentStep.test(step);
  if (instagramView || linkedComment) {
    const message = linkedComment ? TICKET_RUN_ID : testDataValue(testData, /^message\s*text$/i);
    const sendCaseId = testDataValue(testData, /^instagram\s+send\s+case$/i);
    const rawView = testDataValue(testData, /^(?:zendesk\s+)?view$/i);
    const viewPath = rawView && !findPlaceholder(rawView) ? splitZendeskMacroPath(rawView) : [];
    if (message?.includes("{{QA_RUN_ID}}") && sendCaseId) {
      const isComment = linkedComment || instagramView?.[1]?.toLowerCase() === "post comment";
      const viewLabel = viewPath.length ? viewPath.join(" > ") : `New (${isComment ? "Comment" : "DM"})`;
      return [{ type: "openInstagramDmInZendesk", message, sendCaseId,
        ...(isComment ? { interaction: "comment" } : {}),
        ...(viewPath.length ? { viewPath } : {}),
        description: `Open the matching Instagram ticket in ${viewLabel}.`, sourceStep }];
    }
    return null;
  }

  // Navigate to "the URL in Test Data" (including "Open the ticket URL in Test Data").
  match = step.match(/^(?:navigate to|go to|open|visit)\s+(?:the\s+)?(?:ticket\s+)?(?:url|site|page|application|app|link|ticket)?\s*(?:from|in|given in|specified in)\s+test data$/i);
  if (match) {
    const url = testDataValue(testData, /^(?:base\s*|ticket(?:_ui)?\s*)?(?:url|site|link)$/i);
    if (url && /^https?:\/\/\S+$/i.test(url)) {
      return [{ type: "navigate", url, description: "Navigate to the URL supplied in Test Data.", sourceStep }];
    }
    return null;
  }

  // Plain-English Zendesk Agent Workspace Event Logs toggle:
  // "Open the Event logs", "Click Event logs", "Open Events", "Click the Event logs button"
  if (/^(?:open|click|view|show)\s+(?:the\s+)?(?:ticket\s+)?event(?:\s*logs?)?(?:\s+(?:button|icon|panel|tab))?$/i.test(step)) {
    const eventLogsLocator = {
      strategy: "xpath",
      value: "//button[contains(translate(@aria-label,'EVENT','event'),'event') or contains(translate(@data-test-id,'EVENT','event'),'event')]",
    };
    return [
      {
        type: "waitFor",
        locator: eventLogsLocator,
        state: "visible",
        description: "Wait for the Zendesk ticket Event logs button to be visible.",
        sourceStep,
      },
      {
        type: "click",
        locator: eventLogsLocator,
        description: "Open the Zendesk ticket Event logs panel.",
        sourceStep,
      },
    ];
  }

  // Send email using Test Data / Send email to "TO" with subject "SUBJECT" and body "BODY"
  if (/^send\s+email(?:\s+(?:using|from|with)\s+test\s+data)?$/i.test(step)) {
    const to = testDataValue(testData, /^(?:to|recipient|email_to|support_email)$/i);
    const subject = testDataValue(testData, /^(?:subject|email_subject)$/i);
    const body = testDataValue(testData, /^(?:body|message|email_body|content)$/i) ?? subject;
    if (to && subject && !findPlaceholder(to) && !findPlaceholder(subject) && !findPlaceholder(body ?? "")) {
      return [{
        type: "sendEmail",
        to,
        subject,
        body: body ?? subject,
        description: `Send email via SMTP to ${to} with subject "${subject}".`,
        sourceStep,
      }];
    }
    return null;
  }
  match = step.match(/^send\s+email\s+to\s+["“]([^"”]+)["”]\s+with\s+subject\s+["“]([^"”]+)["”]\s+and\s+body\s+["“]([^"”]+)["”]$/i);
  if (match?.[1] && match[2] && match[3] && !findPlaceholder(match[1]) && !findPlaceholder(match[2]) && !findPlaceholder(match[3])) {
    return [{
      type: "sendEmail",
      to: match[1].trim(),
      subject: match[2].trim(),
      body: match[3].trim(),
      description: `Send email via SMTP to ${match[1].trim()} with subject "${match[2].trim()}".`,
      sourceStep,
    }];
  }

  // Wait for email reply [with subject "SUBJECT"]
  match = step.match(/^wait\s+for\s+(?:the\s+)?email\s+reply(?:\s+(?:with\s+subject|matching)\s+["“]([^"”]+)["”])?$/i);
  if (match) {
    const subject = match[1]?.trim() || testDataValue(testData, /^(?:subject|email_subject)$/i);
    if (subject && !findPlaceholder(subject)) {
      return [{
        type: "waitForEmailReply",
        subject,
        description: `Wait via IMAP for an email reply matching subject "${subject}".`,
        sourceStep,
      }];
    }
    return null;
  }

  match = step.match(/^wait for heading "(.+?)" to be visible$/i);
  if (match?.[1]) return [{
    type: "waitFor", locator: { strategy: "role", value: "heading", name: match[1], exact: true }, state: "visible",
    description: `Wait for the "${match[1]}" heading to be visible.`, sourceStep,
  }];

  // Wait for <selector> to be visible|hidden|attached|detached
  // Also supports quoted visible text: Wait for "Your request was successfully submitted" to be visible
  match = step.match(/^wait (?:for|until)\s+(?:the\s+)?(?:text\s+|message\s+)?(.+?)\s+(?:is|to be|to become)\s+(visible|hidden|attached|detached)$/i);
  if (match?.[1] && match[2]) {
    const selector = parseSelector(match[1]);
    if (selector) return [{
      type: "waitFor", locator: locatorFrom(selector), state: match[2].toLocaleLowerCase(),
      description: `Wait for the explicitly identified element to become ${match[2].toLocaleLowerCase()}.`, sourceStep,
    }];
    const quotedText = match[1].trim().match(/^["“](.+?)["”]$/);
    if (quotedText?.[1]) return [{
      type: "waitFor",
      locator: { strategy: "text", value: quotedText[1], exact: false },
      state: match[2].toLocaleLowerCase(),
      description: `Wait for the explicitly quoted text "${quotedText[1]}" to become ${match[2].toLocaleLowerCase()}.`,
      sourceStep,
    }];
  }

  // Press <key> in <selector>
  match = step.match(/^press\s+(\S+)\s+(?:in|on)\s+(?:the\s+)?(.+)$/i);
  if (match?.[1] && match[2]) {
    const selector = parseSelector(match[2]);
    if (selector) return [{
      type: "press", locator: locatorFrom(selector), key: match[1].replace(/^["'`]|["'`]$/g, ""),
      description: "Press the explicitly named key on the explicitly identified element.", sourceStep,
    }];
  }

  // Select the option with value|label X in <selector>   /   Select X from <selector>
  match = step.match(/^(?:select|choose)\s+(?:the\s+)?option\s+(?:with\s+(?:the\s+)?(?:value|label|text)\s+)?(.+?)\s+(?:in|from)\s+(?:the\s+)?(?:dropdown\s+|element\s+)?(.+)$/i)
    ?? step.match(/^(?:select|choose)\s+(.+?)\s+(?:in|from)\s+(?:the\s+)?(?:dropdown\s+|element\s+)?(.+)$/i);
  if (match?.[1] && match[2]) {
    const selector = parseSelector(match[2]);
    const value = cleanValue(match[1], testData);
    if (selector && value) return [{
      type: "select", locator: locatorFrom(selector), value,
      description: "Select the explicitly supplied option in the explicitly identified element.", sourceStep,
    }];
  }

  // Fill|Enter|Type|Input <selector> with <value>
  match = step.match(/^(?:fill|enter|type|input)\s+(?:in\s+)?(?:the\s+)?(?:field\s+|element\s+|selector\s+)?(.+?)\s+(?:with|using)\s+(.+)$/i);
  if (match?.[1] && match[2]) {
    const selector = parseSelector(match[1]);
    const value = cleanValue(match[2], testData);
    if (selector && value !== null) return [{
      type: "fill", locator: locatorFrom(selector), value,
      description: "Fill the explicitly identified element with the explicitly supplied value.", sourceStep,
    }];
  }

  // Enter|Type|Input <value> into|in <selector>
  match = step.match(/^(?:enter|type|input|fill)\s+(.+?)\s+(?:in|into)\s+(?:the\s+)?(?:field\s+|element\s+)?(.+)$/i);
  if (match?.[1] && match[2]) {
    const selector = parseSelector(match[2]);
    const value = cleanValue(match[1], testData);
    if (selector && value !== null) return [{
      type: "fill", locator: locatorFrom(selector), value,
      description: "Fill the explicitly identified element with the explicitly supplied value.", sourceStep,
    }];
  }

  // Check|Uncheck <selector>
  match = step.match(/^(check|uncheck)\s+(?:the\s+)?(?:checkbox\s+|element\s+)?(.+)$/i);
  if (match?.[1] && match[2]) {
    const selector = parseSelector(match[2]);
    if (selector) return [{
      type: match[1].toLocaleLowerCase(), locator: locatorFrom(selector),
      description: `${match[1].toLocaleLowerCase() === "check" ? "Check" : "Uncheck"} the explicitly identified element.`, sourceStep,
    }];
  }

  // Hover [over] <selector>
  match = step.match(/^hover(?:\s+over)?\s+(?:the\s+)?(?:element\s+)?(.+)$/i);
  if (match?.[1]) {
    const selector = parseSelector(match[1]);
    if (selector) return [{
      type: "hover", locator: locatorFrom(selector),
      description: "Hover over the explicitly identified element.", sourceStep,
    }];
  }

  // Scroll [down] [the ... ] until "text" [is visible|displayed|found] / Scroll to "text" or <selector>
  match = step.match(/^scroll(?:\s+down|\s+up)?(?:\s+(?:the\s+|in\s+the\s+|through\s+the\s+)?[^"'“”]+?)?\s+(?:until|till)\s+(?:the\s+text\s+)?["“]([^"”]+)["”](?:\s+(?:is|becomes)\s+(?:visible|displayed|shown|found))?\.?$/i)
    ?? step.match(/^scroll\s+(?:down\s+)?to\s+(?:the\s+text\s+)?["“]([^"”]+)["”]\.?$/i);
  if (match?.[1] && !findPlaceholder(match[1])) {
    return [{
      type: "scroll",
      locator: { strategy: "text", value: match[1].trim(), exact: false },
      description: `Scroll until "${match[1].trim()}" is visible.`,
      sourceStep,
    }];
  }
  match = step.match(/^scroll(?:\s+down|\s+up)?\s+(?:to|until|till)\s+(?:the\s+)?(?:element\s+)?(.+?)(?:\s+(?:is|becomes)\s+(?:visible|displayed|shown|found))?\.?$/i);
  if (match?.[1]) {
    const selector = parseSelector(match[1]);
    if (selector) {
      return [{
        type: "scroll",
        locator: locatorFrom(selector),
        description: "Scroll until the explicitly identified element is visible.",
        sourceStep,
      }];
    }
  }

  // Click|Tap [on] <selector>
  match = step.match(/^(?:click|tap)\s+(?:on\s+)?(?:the\s+)?(?:element\s+|selector\s+)?(.+)$/i);
  if (match?.[1]) {
    const selector = parseSelector(match[1]);
    if (selector) return [{
      type: "click", locator: locatorFrom(selector),
      description: "Click the explicitly identified element.", sourceStep,
    }];
  }

  return null;
}

/** Steps that still contain an unfilled placeholder can never be executed. */
const RUNTIME_TOKEN = /^\{\{\s*(?:ZENDESK_OAUTH_KEY|ZENDESK_OAUTH_TOKEN|OAUTH_API_KEY|OAUTH_KEY|2FA_CODE|OTP_CODE|OTP|MFA_CODE|QA_RUN_ID|QA_TICKET_ID|QA_TICKET_SUBJECT)\s*\}\}$/i;
const PLACEHOLDER = /\b(?:tbd|tba|to be (?:confirmed|determined|defined|provided)|n\/a|lorem ipsum)\b|\?\?\?|<[^<>\s][^<>]*>|\{\{[^}]*\}\}/gi;
export function findPlaceholder(text: string): string | null {
  PLACEHOLDER.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = PLACEHOLDER.exec(text)) !== null) {
    if (!RUNTIME_TOKEN.test(match[0]) && ![TICKET_RUN_ID, SUBMITTED_TICKET_ID, SUBMITTED_TICKET_SUBJECT].includes(match[0])) return match[0];
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* Expected Output grammar                                             */
/* ------------------------------------------------------------------ */

export interface ExpectedGrammarResult {
  /** MAPPED: every clause classified. UNKNOWN: at least one clause needs AI/legacy handling. */
  status: "MAPPED" | "UNKNOWN";
  assertions: JsonRecord[];
  questions: string[];
  notes: string[];
}

const VAGUE = /\b(?:correct(?:ly)?|proper(?:ly)?|appropriate(?:ly)?|as expected|works?(?:\s+(?:well|fine|properly|correctly))?|successful(?:ly)?|user[- ]friendly|smooth(?:ly)?|seamless(?:ly)?|reasonabl[ey]|acceptabl[ey]|good|nice|intuitive|fast|quick(?:ly)?|responsive|relevant|meaningful|expected (?:behaviou?r|result|output|message))\b/i;
const PAGE_IDENTITY = /^(?:the\s+)?([A-Za-z][\w &'-]*?)\s+page\s+(?:is|gets|should be)\s+(?:now\s+)?(?:displayed|shown|visible|loaded|opened)$/i;
const REMAINS_ON = /^(?:the\s+)?(?:browser|user|page|app(?:lication)?)?\s*(?:remains|stays|is still|continues)\s+on\s+(?:the\s+)?([A-Za-z][\w &'-]*?)\s+page$/i;
const NAVIGATES = /^(?:the\s+)?(?:browser|user|page|app(?:lication)?)?\s*(?:navigates|is redirected|redirects|is taken|goes)\s+to\s+(https?:\/\/[^\s,;]+?)[.,;]?$/i;
const URL_IS = /^(?:the\s+)?(?:current\s+|page\s+)?(?:url|address)\s+(?:is|equals|contains|should be|becomes)\s+(https?:\/\/[^\s,;]+?)[.,;]?$/i;
const URL_CONTAINS = /^(?:the\s+)?(?:current\s+|page\s+)?(?:url|address)\s+contains\s+(?:["“']([^"”'\s,;]+)["”']|([^\s,;]+?))[.,;]?$/i;
const ZENDESK_SUBMITTED_TICKET_FIELD = /^zendesk\s+submitted\s+ticket\s+field\s+["“']([^"”']+)["”']\s+(equals|contains)\s+["“']([^"”']*)["”']$/i;

function splitSentences(value: string): string[] {
  return value
    .split(/\r?\n|(?<=[.!?])\s+(?=[A-Z"“'\[#])/)
    .map((part) => part.trim())
    .filter(Boolean);
}

function splitClauses(sentence: string): string[] {
  // Split compound sentences only where the right-hand side starts a new clause.
  return sentence
    .split(/\s+and\s+(?=(?:the|its|it|a|an|no|both|contains?|shows?|displays?|lists?|has|is|are)\b|[\[#.])/i)
    .map((part) => part.trim().replace(/[.!]+$/, "").trim())
    .filter(Boolean);
}

function qualifierKind(rest: string): "none" | "descriptive" | "temporal" | "unknown" {
  const text = rest.trim().replace(/[.!]+$/, "").trim();
  if (!text) return "none";
  if (/^(?:before|after|when|while|once|until|then)\b/i.test(text)) return "temporal";
  if (/^(?:with|showing|containing|that|which|indicating|saying|stating|including)\b/i.test(text)) return "descriptive";
  return "unknown";
}

function stopAtQualifier(value: string): { value: string; rest: string } {
  const quoted = value.trim().match(/^(["“'`])([\s\S]*?)(["”'`])(.*)$/);
  if (quoted?.[2] !== undefined) return { value: quoted[2], rest: quoted[4] ?? "" };
  const cut = value.search(/\s+(?:before|after|when|while|once|until|then)\b|[;,]|\.(?=\s|$)/i);
  if (cut < 0) return { value: value.trim().replace(/[.]$/, ""), rest: "" };
  return { value: value.slice(0, cut).trim(), rest: value.slice(cut).trim() };
}

interface Predicate {
  kind: "visible" | "hidden" | "enabled" | "disabled" | "text";
  value?: string;
  rest: string;
}

function analysePredicate(predicate: string): Predicate | null {
  const text = predicate.trim();
  let match = text.match(/^(?:is|are|should be|becomes?)\s+(?:now\s+)?(not\s+)?(visible|displayed|shown|present|hidden|absent|removed|enabled|disabled)\b(.*)$/i);
  if (match?.[2]) {
    const negated = Boolean(match[1]);
    const state = match[2].toLocaleLowerCase();
    let kind: Predicate["kind"];
    if (state === "hidden" || state === "absent" || state === "removed") kind = negated ? "visible" : "hidden";
    else if (state === "enabled") kind = negated ? "disabled" : "enabled";
    else if (state === "disabled") kind = negated ? "enabled" : "disabled";
    else kind = negated ? "hidden" : "visible";
    return { kind, rest: match[3] ?? "" };
  }
  match = text.match(/^(?:displays?|shows?|reads?|equals?|contains?|has(?:\s+the)?\s+(?:text|value)|should (?:display|show|read|equal|contain)|is)\s+(.+)$/i);
  if (match?.[1]) {
    const { value, rest } = stopAtQualifier(match[1]);
    if (value) return { kind: "text", value, rest };
  }
  return null;
}

const NUMERIC_VALUE = /^[$€£]?\s*\d[\d.,]*%?$/;
const IMPLICIT_ATTRIBUTES = new Set(["name", "title", "label", "text"]);

function matchSelectorEntry(subjectWords: string[], contextWords: string[], value: string | null, entries: SelectorEntry[]): SelectorEntry | null {
  const pool = new Set([...subjectWords, ...contextWords]);
  const bareNonNumericValue = value !== null && !NUMERIC_VALUE.test(value);
  const matches = entries.filter((entry) => entry.words.every((word) => pool.has(word) || (bareNonNumericValue && IMPLICIT_ATTRIBUTES.has(word))));
  if (matches.length === 0) return null;
  // The entry must be anchored in the clause itself, not only in carried context.
  const anchored = matches.filter((entry) => entry.words.some((word) => subjectWords.includes(word) && !IMPLICIT_ATTRIBUTES.has(word)));
  if (anchored.length === 0) return null;
  const best = Math.max(...anchored.map((entry) => entry.words.length));
  const top = anchored.filter((entry) => entry.words.length === best);
  return top.length === 1 ? (top[0] ?? null) : null;
}

type ClauseOutcome =
  | { kind: "ASSERT"; assertions: JsonRecord[]; notes: string[]; subject: string[] }
  | { kind: "CONTEXT"; note: string; question: string }
  | { kind: "BLOCKED"; question: string }
  | { kind: "UNKNOWN" };

function qualifierHandling(rest: string, clause: string): { ok: boolean; notes: string[]; blocking?: string } {
  const kind = qualifierKind(rest);
  if (kind === "none") return { ok: true, notes: [] };
  if (kind === "unknown") return { ok: false, notes: [] };
  const trimmed = rest.trim().replace(/[.!]+$/, "");
  if (kind === "temporal") {
    return { ok: true, notes: [`Ordering qualifier not enforced by the v4 contract (assertions run after all actions): "${trimmed}" in "${clause}".`] };
  }
  const note = `Descriptive qualifier is not machine-verifiable and was not asserted: "${trimmed}" in "${clause}".`;
  if (strictQualifiers()) return { ok: true, notes: [], blocking: `What exact text or observable criterion should verify "${trimmed}"?` };
  return { ok: true, notes: [note] };
}

function classifyClause(
  clause: string,
  context: string[],
  testCase: PipelineCase,
  entries: SelectorEntry[],
  navigateUrls: string[],
): ClauseOutcome {
  const text = clause.replace(/^(?:then|also)\s+/i, "").trim();

  // 0) Zendesk submitted ticket field assertions:
  //    'Zendesk submitted ticket field "brand_id" equals "18624861136399"'
  //    'Zendesk submitted ticket field "tags" contains "auto_route"'
  let match = text.match(ZENDESK_SUBMITTED_TICKET_FIELD);
  if (match?.[1] && match[2] && match[3] !== undefined) {
    const field = match[1].trim();
    const operation = match[2].toLocaleLowerCase() === "contains" ? "contains" : "equals";
    const expectedVal = match[3];
    const fieldPlaceholder = findPlaceholder(expectedVal);
    if (fieldPlaceholder) {
      return { kind: "BLOCKED", question: `Expected Output contains an unfilled placeholder ("${fieldPlaceholder}") in "${text}". What exact value or condition should be verified?` };
    }
    const submissionCase = testDataValue(testCase.testData, /^submission\s*case$/i);
    return {
      kind: "ASSERT",
      subject: [],
      notes: [],
      assertions: [{
        type: "external",
        target: "zendesk_api",
        resource: "submitted_ticket",
        ...(submissionCase ? { correlation: submissionCase } : {}),
        operation,
        field,
        expected: expectedVal,
        description: `Verify Zendesk submitted ticket field "${field}" ${operation} "${expectedVal}".`,
      }],
    };
  }

  // 0b) Email reply assertions:
  //     'Email reply contains "Terima kasih"' / 'The email reply equals "..."'
  match = text.match(/^(?:the\s+)?email\s+reply\s+(contains|equals|displays)\s+["“]([^"”]+)["”]$/i);
  if (match?.[1] && match[2]) {
    const expectedVal = match[2].trim();
    const ph = findPlaceholder(expectedVal);
    if (ph) {
      return { kind: "BLOCKED", question: `Expected Output contains an unfilled placeholder ("${ph}") in "${text}".` };
    }
    const isExact = match[1].toLocaleLowerCase() === "equals";
    return {
      kind: "ASSERT",
      subject: [],
      notes: [],
      assertions: [{
        type: "emailReply",
        expected: expectedVal,
        match: isExact ? "exact" : "contains",
        description: `Verify email reply ${isExact ? "equals" : "contains"} "${expectedVal}".`,
      }],
    };
  }

  // 1) URL claims
  match = text.match(NAVIGATES) ?? text.match(URL_IS) ?? text.match(URL_CONTAINS);
  const matchedUrl = match?.[1] ?? match?.[2];
  if (matchedUrl) {
    const urlPlaceholder = findPlaceholder(matchedUrl);
    if (urlPlaceholder) {
      return { kind: "BLOCKED", question: `Expected Output contains an unfilled placeholder ("${urlPlaceholder}") in "${text}". What exact value or condition should be verified?` };
    }
    const isExact = /\b(?:url|address)\s+(?:is|equals|should be|becomes)\b/i.test(text);
    return { kind: "ASSERT", subject: [], notes: [], assertions: [{
      type: "url", expected: matchedUrl, match: isExact ? "exact" : "contains",
      description: "Verify the current URL against the explicitly stated expected URL.",
    }] };
  }

  // 2) "remains on the X page" -> URL unchanged from the last explicit navigate step
  match = text.match(REMAINS_ON);
  if (match) {
    const last = navigateUrls[navigateUrls.length - 1];
    if (!last) return { kind: "UNKNOWN" };
    return { kind: "ASSERT", subject: [], notes: [`"${text}" is verified as: the URL is unchanged from the last explicit navigate step (${last}).`], assertions: [{
      type: "url", expected: last, match: "exact",
      description: `Verify the browser remains on the page opened by the last navigate step (${last}).`,
    }] };
  }

  // 3) Placeholder markers can never be verified
  const placeholder = findPlaceholder(text);
  if (placeholder) {
    return { kind: "BLOCKED", question: `Expected Output contains an unfilled placeholder ("${placeholder}") in "${text}". What exact value or condition should be verified?` };
  }

  // 4) ARIA role + name: "the Products heading is visible" / "The Submit button is enabled"
  match = text.match(/^(?:the\s+)?(.+?)\s+(heading|button|link|tab|checkbox|dialog|banner|alert)\s+(is|are|should be)\s+(.+)$/i);
  if (match?.[1] && match[2] && match[3] && match[4] && !parseSelector(match[1])) {
    const predicate = analysePredicate(`${match[3]} ${match[4]}`);
    if (predicate && (predicate.kind === "visible" || predicate.kind === "hidden" || predicate.kind === "enabled" || predicate.kind === "disabled")) {
      const q = qualifierHandling(predicate.rest, text);
      if (!q.ok) return { kind: "UNKNOWN" };
      const name = unwrap(match[1]);
      const locator = { strategy: "role", value: match[2].toLocaleLowerCase(), name, exact: true };
      return q.blocking
        ? { kind: "BLOCKED", question: q.blocking }
        : { kind: "ASSERT", subject: [], notes: q.notes, assertions: [{
          type: predicate.kind, locator,
          description: `Verify the ${name} ${match[2].toLocaleLowerCase()} is ${predicate.kind}.`,
        }] };
    }
  }

  // 4b) Labeled form field validation:
  //     '"Last 4 Digits of Your Card*" field is visible|hidden|enabled|disabled'
  //     '"Last 4 Digits of Your Card*" field has value "4829"'
  match = text.match(/^(?:the\s+)?["“](.+?)["”]\s+field\s+(?:is|should be)\s+(not\s+)?(visible|displayed|shown|present|hidden|absent|removed|enabled|disabled)$/i);
  if (match?.[1] && match[3]) {
    const negated = Boolean(match[2]);
    const rawState = match[3].toLocaleLowerCase();
    let kind: "visible" | "hidden" | "enabled" | "disabled";
    if (rawState === "hidden" || rawState === "absent" || rawState === "removed") kind = negated ? "visible" : "hidden";
    else if (rawState === "enabled") kind = negated ? "disabled" : "enabled";
    else if (rawState === "disabled") kind = negated ? "enabled" : "disabled";
    else kind = negated ? "hidden" : "visible";
    const label = match[1].trim();
    return {
      kind: "ASSERT",
      subject: [],
      notes: [],
      assertions: [{
        type: kind,
        locator: { strategy: "label", value: label, exact: true },
        description: `Verify the "${label}" field is ${kind}.`,
      }],
    };
  }
  match = text.match(/^(?:the\s+)?["“](.+?)["”]\s+field\s+has(?:\s+the)?\s+value\s+["“]([\s\S]*)["”]$/i);
  if (match?.[1] && match[2] !== undefined) {
    const label = match[1].trim();
    return {
      kind: "ASSERT",
      subject: [],
      notes: [],
      assertions: [{
        type: "value",
        locator: { strategy: "label", value: label, exact: true },
        expected: match[2],
        description: `Verify the "${label}" field has value "${match[2]}".`,
      }],
    };
  }

  // 5) Explicit selector in the clause: "[data-test='error'] is visible ..."
  const tokens = topLevelTokens(text);
  const selectorIndex = tokens.findIndex((token) => parseSelector(token) !== null);
  if (selectorIndex >= 0) {
    const selector = parseSelector(tokens[selectorIndex] ?? "");
    const predicateText = tokens.slice(selectorIndex + 1).join(" ");
    const valueMatch = predicateText.match(/^has(?:\s+the)?\s+value\s+["“]([\s\S]*)["”]$/i);
    if (selector && valueMatch?.[1] !== undefined) {
      return {
        kind: "ASSERT",
        subject: [],
        notes: [],
        assertions: [{
          type: "value",
          locator: locatorFrom(selector),
          expected: valueMatch[1],
          description: "Verify the explicitly identified element has the explicitly stated input value.",
        }],
      };
    }
    const predicate = selector ? analysePredicate(predicateText) : null;
    if (selector && predicate) {
      const q = qualifierHandling(predicate.rest, text);
      if (!q.ok) return { kind: "UNKNOWN" };
      if (q.blocking) return { kind: "BLOCKED", question: q.blocking };
      const description = predicate.kind === "text"
        ? "Verify the explicitly identified element shows the explicitly stated text."
        : `Verify the explicitly identified element is ${predicate.kind}.`;
      return { kind: "ASSERT", subject: [], notes: q.notes, assertions: [
        predicate.kind === "text"
          ? { type: "text", locator: locatorFrom(selector), expected: predicate.value ?? "", match: "exact", description }
          : { type: predicate.kind, locator: locatorFrom(selector), description },
      ] };
    }
  }

  // 6) Subject bound to a Test Data "<thing> selector" entry
  const verb = text.match(/^(.*?)\s+((?:is|are|should be|becomes?|displays?|shows?|reads?|equals?|contains?|has\b.*?(?:text|value)|should (?:display|show|read|equal|contain))\b.*)$/i);
  if (verb?.[1] && verb[2] && entries.length > 0) {
    const predicate = analysePredicate(verb[2]);
    if (predicate) {
      const subjectWords = words(verb[1]);
      const entry = matchSelectorEntry(subjectWords, context, predicate.kind === "text" ? predicate.value ?? null : null, entries);
      if (entry) {
        const q = qualifierHandling(predicate.rest, text);
        if (!q.ok) return { kind: "UNKNOWN" };
        if (q.blocking) return { kind: "BLOCKED", question: q.blocking };
        const label = entry.words.join(" ");
        const description = predicate.kind === "text"
          ? `Verify the ${label} (Test Data selector) shows the explicitly stated text.`
          : `Verify the ${label} (Test Data selector) is ${predicate.kind}.`;
        return { kind: "ASSERT", subject: subjectWords, notes: q.notes, assertions: [
          predicate.kind === "text"
            ? { type: "text", locator: locatorFrom(entry.selector), expected: predicate.value ?? "", match: "exact", description }
            : { type: predicate.kind, locator: locatorFrom(entry.selector), description },
        ] };
      }
    }
  }

  // 7) Named item presence/absence: "contains the product X" / "the X item is not present"
  match = text.match(/^(?:the\s+\w+\s+page\s+)?(?:contains?|shows?|lists?|displays?)\s+(?:the\s+)?(?:product|item)\s+(.+)$/i);
  if (match?.[1]) {
    const { value, rest } = stopAtQualifier(match[1]);
    const q = qualifierHandling(rest, text);
    if (value && q.ok && !q.blocking) {
      return { kind: "ASSERT", subject: [], notes: q.notes, assertions: [{
        type: "visible", locator: { strategy: "text", value, exact: true },
        description: `Verify the explicitly named item "${value}" is visible.`,
      }] };
    }
  }
  match = text.match(/^(?:the\s+)?(.+?)\s+(?:item|product)\s+(?:is|are)\s+(not (?:present|displayed|shown|visible|in the (?:cart|list))|absent|removed|no longer (?:present|displayed|shown|visible))$/i);
  if (match?.[1]) {
    return { kind: "ASSERT", subject: [], notes: [], assertions: [{
      type: "hidden", locator: { strategy: "text", value: unwrap(match[1]), exact: true },
      description: `Verify the explicitly named item "${unwrap(match[1])}" is not visible.`,
    }] };
  }

  // 8) Quoted text that must be visible
  const jsonText = text.match(/^(?:the\s+)?(?:text|message|label|heading)?\s*("(?:[^"\\\p{Cc}]|\\["\\/bfnrt]|\\u[0-9a-fA-F]{4})+")\s+(?:is|are|should be)\s+(?:displayed|shown|visible)$/iu);
  match = text.match(/^(?:the\s+)?(?:text|message|label|heading)?\s*["“](.+?)["”]\s+(?:is|are|should be)\s+(?:displayed|shown|visible)$/i);
  if (match?.[1]) {
    return { kind: "ASSERT", subject: [], notes: [], assertions: [{
      type: "visible", locator: { strategy: "text", value: jsonText ? JSON.parse(jsonText[1]!) as string : match[1], exact: true },
      description: "Verify that the explicitly quoted text is visible.",
    }] };
  }

  // 9) Page identity without a URL/locator
  match = text.match(PAGE_IDENTITY);
  if (match?.[1]) {
    return {
      kind: "CONTEXT",
      note: `Page-identity statement is not independently verifiable and is treated as context for the other assertions: "${text}".`,
      question: `What URL or locator proves that the ${match[1].trim()} page is displayed?`,
    };
  }

  // 9b) Ordering statements ("the list is sorted by price from low to high") cannot be
  //     asserted directly by the v4 contract; they are evidenced by explicit sample values.
  match = text.match(/^(?:the\s+)?(.+?)\s+(?:is|are)\s+(?:now\s+)?(?:sorted|ordered)\s+by\s+.+$/i);
  if (match?.[1]) {
    return {
      kind: "CONTEXT",
      note: `Ordering statement is not independently assertable and is evidenced by the explicit sample values in the same Expected Output: "${text}".`,
      question: `Which explicit values (for example the first and last item) prove that "${text}"?`,
    };
  }

  // 10) Subjective / unverifiable language
  if (VAGUE.test(text)) {
    return { kind: "BLOCKED", question: `Expected Output is subjective or non-measurable: "${text}". What exact observable value, text, element or URL should be verified?` };
  }

  return { kind: "UNKNOWN" };
}

export function mapExplicitExpected(testCase: PipelineCase): ExpectedGrammarResult {
  const expected = testCase.expectedOutput?.trim() ?? "";
  if (!expected) return { status: "UNKNOWN", assertions: [], questions: [], notes: [] };
  const expectedLines = expected.split(/\r?\n/);
  const explicitLineAssertions: JsonRecord[] = [];
  const remainingExpected = expectedLines.filter(line => {
    if (instagramTicketCreatedPattern.test(line.trim())) {
      explicitLineAssertions.push({ ...instagramTicketCreatedAssertion, sourceStep: line });
      return false;
    }
    const channel = line.trim().match(zendeskChannelExpectation);
    if (channel) {
      const value = JSON.parse(channel[1]!) as string;
      if (findPlaceholder(value)) return true;
      explicitLineAssertions.push({
        type: "text", locator: zendeskTicketChannel, match: "exact", expected: value,
        description: "Verify the channel displayed under the ticket subject.", sourceStep: line,
      });
      return false;
    }
    const event = line.trim().match(zendeskEventExpectation);
    if (event) {
      const value = JSON.parse(event[2]!) as string;
      if (findPlaceholder(value)) return true;
      explicitLineAssertions.push({
        type: "visible", locator: zendeskEventField(event[1]!, value), anyMatch: true,
        description: `Verify the ${event[1]} event shows "${value}".`, sourceStep: line,
      });
      return false;
    }
    const anyVisible = line.trim().match(/^At least one element matching (.+) is visible$/i);
    const locator = anyVisible?.[1] ? parseSelector(anyVisible[1]) : null;
    if (locator && !findPlaceholder(locator.value)) {
      explicitLineAssertions.push({
        type: "visible",
        locator: locatorFrom(locator),
        anyMatch: true,
        description: "Verify at least one matching element is visible.",
      });
      return false;
    }
    const assertion = submittedTicketField(line.trim());
    if (!assertion) return true;
    explicitLineAssertions.push(assertion);
    return false;
  }).join("\n");

  // Backend/ticket/handover semantics stay with the existing rules and AI.
  // Strip explicit URLs and XPath expressions so a Zendesk hostname or JSON
  // XPath check (e.g. https://*.zendesk.com or //pre[contains(.,'"ticket"')])
  // does not falsely bail out of deterministic browser assertions.
  const proseWithoutUrlsOrXpath = remainingExpected
    .replace(/^zendesk\s+submitted\s+ticket\s+field\s+["“'][^"”']+["”']\s+(?:equals|contains)\s+["“'][^"”']*["”']$/gim, " ")
    .replace(/^(?:the\s+)?email\s+reply\s+(?:contains|equals|displays)\s+["“][^"”]+["”]$/gim, " ")
    .replace(/(?:the\s+)?(?:current\s+|page\s+)?(?:url|address)\s+(?:is|equals|contains|should be|becomes)\s+["“']?\S+["”']?/gi, " ")
    .replace(/https?:\/\/\S+/gi, " ")
    .replace(/\(?\/\/[^\s]+/g, " ");
  if (/\b(ticket|zendesk|cognigy|protected|lookup|backend|handover|hand.?off|transfer|reference number|assistance number|representative)\b/i.test(proseWithoutUrlsOrXpath)) {
    return { status: "UNKNOWN", assertions: [], questions: [], notes: [] };
  }

  const entries = selectorEntries(testCase.testData);
  const navigateUrls = findNavigateUrls(testCase.testSteps);
  const assertions: JsonRecord[] = [...explicitLineAssertions];
  const questions: string[] = [];
  const notes: string[] = [];
  const contexts: Array<{ note: string; question: string }> = [];
  let unknown = false;
  let carried: string[] = [];

  for (const sentence of splitSentences(remainingExpected)) {
    for (const clause of splitClauses(sentence)) {
      const outcome = classifyClause(clause, carried, testCase, entries, navigateUrls);
      if (outcome.kind === "ASSERT") {
        assertions.push(...outcome.assertions);
        notes.push(...outcome.notes);
        if (outcome.subject.length > 0) carried = outcome.subject;
      } else if (outcome.kind === "CONTEXT") {
        contexts.push({ note: outcome.note, question: outcome.question });
      } else if (outcome.kind === "BLOCKED") {
        questions.push(outcome.question);
      } else {
        unknown = true;
      }
    }
  }

  for (const context of contexts) {
    if (assertions.length > 0 && !strictQualifiers()) notes.push(context.note);
    else questions.push(context.question);
  }

  if (unknown) return { status: "UNKNOWN", assertions: [], questions, notes: [] };
  return { status: "MAPPED", assertions, questions: [...new Set(questions)], notes };
}
