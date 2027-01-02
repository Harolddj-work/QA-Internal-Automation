/** Strict browser authoring contract v1; independent of the legacy heuristics. */
import type { DeterministicMapping } from "./deterministic.mapper.js";
import { instagramTicketCreatedAssertion, instagramTicketCreatedPattern } from "./instagram-ticket-created.js";
import { ticketCheckFields, ticketCheckResource } from "./zendesk-ticket-check.js";
import { socialActionFields, socialCheckFields } from "./social-ticket.js";
import { submittedTicketField, SUBMITTED_TICKET_ID, SUBMITTED_TICKET_SUBJECT, TICKET_RUN_ID } from "./submitted-ticket.js";
import { isInstagramPostUrl } from "../../execution/browser-account-session.ts";
import { instagramCommentActions, instagramCommentStep, instagramPostNavigation, linkedInstagramCommentStep } from "./instagram-comment.ts";
import { openZendeskEventsStep, scrollZendeskEventStep, zendeskChannelExpectation, zendeskEventExpectation, zendeskEventField, zendeskTicketChannel } from "./zendesk-events.ts";
import { socialFcrTicketFields, submitInstagramReplyStep, verifyInstagramReplyStep, verifyInstagramClosedStep } from "./social-fcr.ts";
import { applyZendeskMacroFromDataStep, applyZendeskMacroLiteralStep, splitZendeskMacroPath, submitZendeskTicketStep, zendeskMacroDataKeys } from "./zendesk-ticket-actions.ts";

type Input = {
  testSteps?: string | null | undefined;
  expectedOutput?: string | null | undefined;
  testData?: string | null | undefined;
};
type Item = Record<string, unknown>;
type Locator = { strategy: "css" | "xpath" | "role" | "label" | "text"; value: string; name?: string; exact?: boolean; scope?: string; rowSelector?: string; rowText?: string; frames?: string[] };
const quoted = '"(?:[^"\\\\\\r\\n]|\\\\["\\\\/bfnrt]|\\\\u[0-9a-fA-F]{4})*"';
const runtimeToken = /^\{\{\s*(?:ZENDESK_OAUTH_KEY|ZENDESK_OAUTH_TOKEN|OAUTH_API_KEY|OAUTH_KEY|2FA_CODE|OTP_CODE|OTP|MFA_CODE|QA_RUN_ID|QA_TICKET_ID|QA_TICKET_SUBJECT)\s*\}\}$/i;
const runtimeTokenGlobal = /\{\{\s*(?:ZENDESK_OAUTH_KEY|ZENDESK_OAUTH_TOKEN|OAUTH_API_KEY|OAUTH_KEY|2FA_CODE|OTP_CODE|OTP|MFA_CODE|QA_RUN_ID|QA_TICKET_ID|QA_TICKET_SUBJECT)\s*\}\}/gi;
const placeholder = /^(?:tbd|tba|n\/a|to be (?:confirmed|determined|defined|provided)|\?\?\?)$|\{\{[^}]*\}\}|<[^<>]+>/i;
function hasUnresolvedPlaceholder(value: string): boolean {
  const trimmed = value.trim();
  if (runtimeToken.test(trimmed)) return false;
  const withoutRuntimeTokens = trimmed.replace(runtimeTokenGlobal, "RUNTIME_TOKEN");
  return placeholder.test(withoutRuntimeTokens);
}
const keyName = /^[A-Za-z][A-Za-z0-9 _-]*$/;
const keyOf = (value: string) => value.trim().toLowerCase();
const lines = (text?: string | null) => (text ?? "").split(/\r?\n/).map(s => s.trim()).filter(s => Boolean(s) && !/^```(?:\s*\[cite:\s*[\d,\s]+\])?$/i.test(s));
const ORDINAL_INDEX: Record<string, number> = { first: 1, '1st': 1, second: 2, '2nd': 2, third: 3, '3rd': 3, fourth: 4, '4th': 4, fifth: 5, '5th': 5 };
function fail(reason: string): never { throw new Error(reason); }
function literal(raw: string): string {
  if (!new RegExp(`^${quoted}$`).test(raw)) fail('Use a double-quoted JSON string.');
  const value: string = JSON.parse(raw);
  if (hasUnresolvedPlaceholder(value)) fail('Replace the unresolved placeholder.');
  return value;
}
function dataMap(text?: string | null): Map<string, string> {
  const result = new Map<string, string>();
  for (const line of lines(text)) {
    const match = line.match(/^([^:]+):\s*(.*)$/);
    if (!match || !keyName.test(match[1]!.trim())) fail('Test Data must use KEY: VALUE on each line.');
    const key = keyOf(match[1]!);
    if (result.has(key)) fail(`Duplicate Test Data key: ${match[1]!.trim()}.`);
    result.set(key, match[2]!);
  }
  return result;
}
function dataValue(data: Map<string, string>, key: string): string {
  const value = data.get(keyOf(key));
  if (value === undefined || !value.trim() || hasUnresolvedPlaceholder(value)) fail(`Provide a concrete Test Data value for ${key}.`);
  return value.startsWith('"') ? literal(value) : value;
}
function url(raw: string): string {
  if (hasUnresolvedPlaceholder(raw) || /\s/.test(raw) || !/^https?:\/\//i.test(raw)) fail('Provide an absolute HTTP(S) URL.');
  let parsed: URL;
  try { parsed = new URL(raw); } catch { return fail('Invalid navigation or assertion URL.'); }
  if (!parsed.hostname || parsed.username || parsed.password) fail('URL must have a host and must not embed credentials.');
  return raw;
}
// Intentionally limited CSS subset. Browser preflight must still validate syntax,
// uniqueness, element type and existence. No XPath/regex/selector-engine chains.
const ident = '[A-Za-z_][A-Za-z0-9_-]*';
const attr = `\\[${ident}(?:[\\^$*~|]?=${quoted})?\\]`;
const tag = '(?:a|button|input|select|option|textarea|form|div|span|p|label|ul|ol|li|table|thead|tbody|tr|td|th|main|section|article|header|footer|nav|h[1-6]|img|svg|path|fieldset|legend|details|summary|dialog)';
const simpleAlternative = `(?:${tag}|${attr})`;
const qualifier = `(?:[#.]${ident}|${attr}|:(?:visible|first-child|last-child|nth-child\\([1-9][0-9]*\\)|is\\(${simpleAlternative}(?:,${simpleAlternative})+\\)))`;
const compound = `(?:${ident}|\\*)?(?:${qualifier})+|(?:${tag}|\\*)`;
const cssPattern = new RegExp(`^(?:${compound})(?:(?:\\s+|\\s*[>+~]\\s*)(?:${compound}))*$`);
function css(raw: string): Locator {
  const value = raw.trim();
  // Reject bare words/element chains (e.g. "login button") as ambiguous prose.
  if (!cssPattern.test(value) || !/[#.\[]/.test(value) || placeholder.test(value)) fail('Use an explicit supported CSS selector with an ID, class or attribute.');
  return { strategy: 'css', value };
}
function named(strategy: "text" | "label", raw: string): Locator {
  const value = literal(raw);
  if (!value.trim()) fail('Provide a nonempty locator name.');
  return { strategy, value, exact: true };
}
function role(value: string, rawName: string, rawScope?: string): Locator {
  const name = literal(rawName);
  if (!name.trim()) fail('Provide a nonempty accessible name.');
  if (rawScope !== undefined) {
    const scope = css(rawScope).value;
    return { strategy: 'role', value: value.toLowerCase(), name, exact: true, scope };
  }
  return { strategy: 'role', value: value.toLowerCase(), name, exact: true };
}
const extractOutputNamePattern = /^[a-zA-Z][a-zA-Z0-9_]{0,47}$/;
const forbiddenExtractName = /password|passwd|secret|credential|token|cookie|session|authorization|apikey|api_key|otp|passcode/i;
function extractName(raw: string): string {
  const name = literal(raw).trim();
  if (!extractOutputNamePattern.test(name)) fail('Extract output name must be a valid identifier (letters, digits, underscores, max 48 chars).');
  if (forbiddenExtractName.test(name)) fail('Extracting credential or authentication fields is not permitted.');
  return name;
}
function fillValue(raw: string, data: Map<string, string>): string {
  const ref = raw.match(/^([A-Za-z][A-Za-z0-9 _-]*) from Test Data$/i);
  return ref ? dataValue(data, ref[1]!) : literal(raw);
}
type Rule<Result = Item> = { syntax: string; pattern: RegExp; parse: (m: RegExpMatchArray, data: Map<string, string>) => Result };
const locAction = (type: string, locator: Locator, extra: Item = {}): Item => ({ type, locator, ...extra });
function instagramPostUrl(data: Map<string, string>): string {
  const target = url(dataValue(data, 'URL'));
  if (!isInstagramPostUrl(target)) fail('Provide an Instagram post URL in Test Data.');
  return target;
}
/** Registry is executable: full-line patterns and builders are colocated. */
export const STRICT_BROWSER_ACTIONS: Record<string, { method: string; rules: Rule<Item | Item[]>[] }> = {
  apply: { method: 'Agent Workspace', rules: [{
    syntax: 'Apply macro "A > B > C"',
    pattern: applyZendeskMacroLiteralStep,
    parse: (match) => {
      const macro = splitZendeskMacroPath(literal(match[1]!));
      if (!macro.length) fail('Provide a nonempty Zendesk macro path.');
      return { type: 'applyZendeskMacro', macro };
    },
  }, {
    syntax: 'Apply macro from Test Data',
    pattern: applyZendeskMacroFromDataStep,
    parse: (_, data) => {
      const key = zendeskMacroDataKeys.find(candidate => data.has(keyOf(candidate)));
      const raw = dataValue(data, key ?? 'Macro');
      const macro = splitZendeskMacroPath(raw);
      if (!macro.length) fail('Provide a nonempty Zendesk macro path in Test Data.');
      return { type: 'applyZendeskMacro', macro };
    },
  }] },
  submit: { method: 'Agent Workspace', rules: [{
    syntax: 'Submit ticket as "STATUS"',
    pattern: submitZendeskTicketStep,
    parse: (match) => {
      const status = literal(match[1]!).trim();
      if (!status) fail('Provide a nonempty Zendesk ticket status.');
      return { type: 'submitZendeskTicket', status };
    },
  }] },
  reply: { method: 'Agent Workspace', rules: [{
    syntax: 'Reply on Instagram using the macro in Test Data, fill the required ticket fields from Test Data, and submit as Closed',
    pattern: submitInstagramReplyStep,
    parse: (match, data) => {
      const ticketFields = socialFcrTicketFields.filter(field => match[1] || data.has(keyOf(field))).map(field => ({ field, value: dataValue(data, field) }));
      return { type: 'submitInstagramFcrReply', macro: dataValue(data, 'Instagram reply macro').split('>').map(part => part.trim()),
        ...(ticketFields.length ? { ticketFields } : {}) };
    },
  }] },
  verify: { method: 'Instagram and Zendesk', rules: [{
    syntax: 'Verify the linked Zendesk reply under the original Instagram comment',
    pattern: verifyInstagramReplyStep,
    parse: (_, data) => ({ type: 'verifyLinkedInstagramReply', replyCaseId: dataValue(data, 'Zendesk reply case') }),
  }, {
    syntax: 'Verify the linked Zendesk ticket is Closed',
    pattern: verifyInstagramClosedStep,
    parse: (_, data) => ({ type: 'verifyLinkedInstagramClosed', replyCaseId: dataValue(data, 'Zendesk reply case') }),
  }] },
  go: { method: 'page.goto', rules: [{
    syntax: 'Go to post URL',
    pattern: instagramPostNavigation,
    parse: (_, data) => ({ type: 'navigate', url: instagramPostUrl(data) }),
  }] },
  leave: { method: 'Instagram post comment', rules: [{
    syntax: 'Leave a comment "TEXT" / Leave a comment using Message text from Test Data',
    pattern: instagramCommentStep,
    parse: (match, data) => {
      instagramPostUrl(data);
      const message = match[1] ? literal(match[1]) : dataValue(data, 'Message text');
      if (!message.trim()) fail('Provide a nonempty Instagram comment.');
      return instagramCommentActions(message);
    },
  }] },
  open: { method: 'Agent Workspace', rules: [{
    syntax: 'Open ticket Events',
    pattern: openZendeskEventsStep,
    parse: () => ({ type: 'openZendeskTicketEvents' }),
  }, {
    syntax: 'Open matching Instagram post comment ticket in Zendesk Views using the linked sender',
    pattern: linkedInstagramCommentStep,
    parse: (_, data) => {
      const viewKey = ['Zendesk view', 'View'].find(key => data.has(keyOf(key)));
      const viewPath = viewKey ? splitZendeskMacroPath(dataValue(data, viewKey)) : [];
      return { type: 'openInstagramDmInZendesk', interaction: 'comment',
        message: TICKET_RUN_ID, sendCaseId: dataValue(data, 'Instagram send case'),
        ...(viewPath.length ? { viewPath } : {}) };
    },
  }, {
    syntax: 'Open matching Instagram DM or post comment ticket in Zendesk Views using Message text from Test Data',
    pattern: /^Open matching Instagram (DM|post comment) ticket in Zendesk Views using Message text from Test Data$/i,
    parse: (match, data) => {
      const message = dataValue(data, 'Message text');
      if (!message.includes('{{QA_RUN_ID}}')) fail('Include {{QA_RUN_ID}} in the shared Message text.');
      const viewKey = ['Zendesk view', 'View'].find(key => data.has(keyOf(key)));
      const viewPath = viewKey ? splitZendeskMacroPath(dataValue(data, viewKey)) : [];
      return { type: 'openInstagramDmInZendesk', message, sendCaseId: dataValue(data, 'Instagram send case'),
        ...(match[1]?.toLowerCase() === 'post comment' ? { interaction: 'comment' } : {}),
        ...(viewPath.length ? { viewPath } : {}) };
    },
  }] },
  navigate: {
    method: 'page.goto', rules: [
      { syntax: 'Navigate to the URL in Test Data', pattern: /^Navigate to the URL in Test Data$/i, parse: (_, d) => ({ type: 'navigate', url: url(dataValue(d, 'URL')) }) },
      { syntax: 'Navigate to URL', pattern: /^Navigate to (\S+)$/i, parse: m => ({ type: 'navigate', url: url(m[1]!) }) },
    ]
  },
  click: {
    method: 'locator.click', rules: [
      { syntax: 'Click the Nth dropdown menu', pattern: /^Click (?:the )?(first|second|third|fourth|fifth|1st|2nd|3rd|4th|5th) dropdown(?: menu)?$/i, parse: m => locAction('click', { strategy: 'xpath', value: `(//*[@role="combobox"])[${ORDINAL_INDEX[m[1]!.toLowerCase()] ?? 1}]` }) },
      { syntax: 'Click ROLE "NAME" in row ROW_SELECTOR matching "TEXT" in SCOPE', pattern: new RegExp(`^Click (button|link|tab|radio|menuitem|option|checkbox|combobox|treeitem) (${quoted}) in row (.+?) matching (${quoted}) in (.+)$`, 'i'), parse: m => locAction('click', { ...role(m[1]!, m[2]!, m[5]!), rowSelector: css(m[3]!).value, rowText: literal(m[4]!) }) },
      { syntax: 'Click ROLE "NAME" in row ROW_SELECTOR matching "TEXT"', pattern: new RegExp(`^Click (button|link|tab|radio|menuitem|option|checkbox|combobox|treeitem) (${quoted}) in row (.+?) matching (${quoted})$`, 'i'), parse: m => locAction('click', { ...role(m[1]!, m[2]!), rowSelector: css(m[3]!).value, rowText: literal(m[4]!) }) },
      { syntax: 'Click SELECTOR in row ROW_SELECTOR matching "TEXT" in SCOPE', pattern: new RegExp(`^Click (.+?) in row (.+?) matching (${quoted}) in (.+)$`, 'i'), parse: m => locAction('click', { ...css(m[1]!), scope: css(m[4]!).value, rowSelector: css(m[2]!).value, rowText: literal(m[3]!) }) },
      { syntax: 'Click SELECTOR in row ROW_SELECTOR matching "TEXT"', pattern: new RegExp(`^Click (.+?) in row (.+?) matching (${quoted})$`, 'i'), parse: m => locAction('click', { ...css(m[1]!), rowSelector: css(m[2]!).value, rowText: literal(m[3]!) }) },
      { syntax: 'Click ROLE "NAME" in SELECTOR', pattern: new RegExp(`^Click (button|link|tab|radio|menuitem|option|checkbox|combobox|treeitem) (${quoted}) in (.+)$`, 'i'), parse: m => locAction('click', role(m[1]!, m[2]!, m[3]!)) },
      { syntax: 'Click button "NAME"', pattern: new RegExp(`^Click (button|link|tab|radio|menuitem|option|checkbox|combobox|treeitem) (${quoted})$`, 'i'), parse: m => locAction('click', role(m[1]!, m[2]!)) },
      { syntax: 'Click "TEXT"', pattern: new RegExp(`^Click (${quoted})$`, 'i'), parse: m => locAction('click', named('text', m[1]!)) },
      { syntax: 'Click SELECTOR', pattern: /^Click (.+)$/i, parse: m => locAction('click', css(m[1]!)) },
    ]
  },
  ensure: {
    method: 'locator.ensureVisible', rules: [
      { syntax: 'Ensure SELECTOR is visible using TRIGGER_SELECTOR', pattern: /^Ensure (.+?) is visible using (.+)$/i, parse: m => ({ type: 'ensureVisible', locator: css(m[1]!), trigger: css(m[2]!) }) },
    ]
  },
  fill: {
    method: 'locator.fill', rules: [
      { syntax: 'Fill "LABEL" field with "VALUE"', pattern: new RegExp(`^Fill (${quoted}) field with (${quoted})$`, 'i'), parse: m => locAction('fill', { strategy: 'label', value: literal(m[1]!), exact: false }, { value: literal(m[2]!) }) },
      { syntax: 'Fill SELECTOR with "VALUE" / KEY from Test Data', pattern: /^Fill (.+?) with (.+)$/i, parse: (m, d) => locAction('fill', css(m[1]!), { value: fillValue(m[2]!, d) }) },
    ]
  },
  enter: {
    method: 'locator.fill', rules: [
      { syntax: 'Enter "VALUE" into "LABEL" field', pattern: new RegExp(`^Enter (${quoted}) into (${quoted}) field$`, 'i'), parse: m => locAction('fill', named('label', m[2]!), { value: literal(m[1]!) }) },
    ]
  },
  select: {
    method: 'locator.selectOption(value)', rules: [
      { syntax: 'Select the option with value VALUE in SELECTOR', pattern: new RegExp(`^Select the option with value (${quoted}|[A-Za-z0-9_-]+) in (.+)$`, 'i'), parse: m => { const value = m[1]!.startsWith('"') ? literal(m[1]!) : m[1]!; if (placeholder.test(value)) fail('Provide the actual option value.'); return locAction('select', css(m[2]!), { value, mode: 'native' }); } },
      { syntax: 'Select "OPTION" in combobox "NAME" in SELECTOR', pattern: new RegExp(`^Select (${quoted}) in combobox (${quoted}) in (.+)$`, 'i'), parse: m => locAction('select', role('combobox', m[2]!, m[3]!), { value: literal(m[1]!), mode: 'combobox' }) },
      { syntax: 'Select "OPTION" in combobox "NAME"', pattern: new RegExp(`^Select (${quoted}) in combobox (${quoted})$`, 'i'), parse: m => locAction('select', role('combobox', m[2]!), { value: literal(m[1]!), mode: 'combobox' }) },
      { syntax: 'Select "OPTION" in SELECTOR', pattern: new RegExp(`^Select (${quoted}) in (.+)$`, 'i'), parse: m => locAction('select', css(m[2]!), { value: literal(m[1]!), mode: 'combobox' }) },
    ]
  },
  check: { method: 'locator.check', rules: [
    { syntax: 'Check checkbox|radio "NAME" in SELECTOR', pattern: new RegExp(`^Check (checkbox|radio) (${quoted}) in (.+)$`, 'i'), parse: m => locAction('check', role(m[1]!, m[2]!, m[3]!)) },
    { syntax: 'Check checkbox|radio "NAME"', pattern: new RegExp(`^Check (checkbox|radio) (${quoted})$`, 'i'), parse: m => locAction('check', role(m[1]!, m[2]!)) },
    { syntax: 'Check SELECTOR', pattern: /^Check (.+)$/i, parse: m => locAction('check', css(m[1]!)) },
  ] },
  uncheck: { method: 'locator.uncheck', rules: [
    { syntax: 'Uncheck checkbox "NAME" in SELECTOR', pattern: new RegExp(`^Uncheck checkbox (${quoted}) in (.+)$`, 'i'), parse: m => locAction('uncheck', role('checkbox', m[1]!, m[2]!)) },
    { syntax: 'Uncheck checkbox "NAME"', pattern: new RegExp(`^Uncheck checkbox (${quoted})$`, 'i'), parse: m => locAction('uncheck', role('checkbox', m[1]!)) },
    { syntax: 'Uncheck SELECTOR', pattern: /^Uncheck (.+)$/i, parse: m => locAction('uncheck', css(m[1]!)) },
  ] },
  reload: { method: 'page.reload', rules: [
    { syntax: 'Reload the page', pattern: /^Reload(?: the)? page$/i, parse: () => ({ type: 'reload' }) },
  ] },
  extract: { method: 'locator.extract', rules: [
    { syntax: 'Extract "OUTPUT_NAME" from "LABEL" field', pattern: new RegExp(`^Extract (${quoted}) from (${quoted}) field$`, 'i'), parse: m => ({ type: 'extract', outputName: extractName(m[1]!), locator: named('label', m[2]!), source: 'value' }) },
    { syntax: 'Extract value "OUTPUT_NAME" from SELECTOR', pattern: new RegExp(`^Extract value (${quoted}) from (.+)$`, 'i'), parse: m => ({ type: 'extract', outputName: extractName(m[1]!), locator: css(m[2]!), source: 'value' }) },
    { syntax: 'Extract "OUTPUT_NAME" from SELECTOR', pattern: new RegExp(`^Extract (${quoted}) from (.+)$`, 'i'), parse: m => ({ type: 'extract', outputName: extractName(m[1]!), locator: css(m[2]!), source: 'text' }) },
  ] },
  hover: { method: 'locator.hover', rules: [{ syntax: 'Hover over SELECTOR', pattern: /^Hover over (.+)$/i, parse: m => locAction('hover', css(m[1]!)) }] },
  scroll: { method: 'locator.scrollIntoViewIfNeeded', rules: [
    { syntax: 'Scroll to "FIELD" in ticket Events', pattern: scrollZendeskEventStep, parse: m => locAction('scroll', zendeskEventField(m[1]!)) },
    { syntax: 'Scroll until "TEXT" is visible', pattern: new RegExp(`^Scroll(?:\\s+down|\\s+up)?(?:\\s+(?:the\\s+|in\\s+the\\s+|through\\s+the\\s+)?[^"'“”]+?)?\\s+(?:until|till)\\s+(?:the\\s+text\\s+)?(${quoted})(?:\\s+(?:is|becomes)\\s+(?:visible|displayed|shown|found))?$`, 'i'), parse: m => locAction('scroll', { strategy: 'text', value: literal(m[1]!), exact: false }) },
    { syntax: 'Scroll to "TEXT"', pattern: new RegExp(`^Scroll\\s+(?:down\\s+)?to\\s+(?:the\\s+text\\s+)?(${quoted})$`, 'i'), parse: m => locAction('scroll', { strategy: 'text', value: literal(m[1]!), exact: false }) },
    { syntax: 'Scroll to SELECTOR', pattern: /^Scroll(?:\s+down)?\s+to\s+(.+)$/i, parse: m => locAction('scroll', css(m[1]!)) },
  ] },
  press: { method: 'locator.press', rules: [{ syntax: 'Press KEY in SELECTOR', pattern: /^Press (Enter|Tab|Escape|Space|Backspace|Delete|ArrowUp|ArrowDown|ArrowLeft|ArrowRight|Home|End) in (.+)$/, parse: m => locAction('press', css(m[2]!), { key: m[1] }) }] },
  zendesk: { method: 'socialTicket', rules: [
    {
      syntax: 'Zendesk social: OPERATION',
      pattern: /^Zendesk social: (.+)$/,
      parse: (m, data) => ({
        type: 'socialTicket',
        operation: socialActionFields.operation.parse(m[1]),
        searchUrl: url(dataValue(data, 'Zendesk search')),
        message: dataValue(data, 'Message text'),
        data: Object.fromEntries(data),
      }),
    },
  ] },
  send: { method: 'smtp.sendMail', rules: [
    {
      syntax: 'Send email using Test Data',
      pattern: /^Send email(?: using| from| with)? Test Data$/i,
      parse: (_, d) => {
        const to = d.get('to')?.trim() || d.get('recipient')?.trim() || d.get('email_to')?.trim();
        if (!to || hasUnresolvedPlaceholder(to)) fail('Provide a concrete TO or RECIPIENT email address in Test Data.');
        const subject = dataValue(d, 'SUBJECT');
        const body = d.get('body')?.trim() || d.get('message')?.trim() || subject;
        if (hasUnresolvedPlaceholder(body)) fail('Provide a concrete BODY in Test Data.');
        return { type: 'sendEmail', to, subject, body };
      },
    },
    {
      syntax: 'Send email to "TO" with subject "SUBJECT" and body "BODY"',
      pattern: new RegExp(`^Send email to (${quoted}) with subject (${quoted}) and body (${quoted})$`, 'i'),
      parse: m => ({ type: 'sendEmail', to: literal(m[1]!), subject: literal(m[2]!), body: literal(m[3]!) }),
    },
  ] },
  wait: { method: 'locator.waitFor', rules: [
    {
      syntax: 'Wait for email reply',
      pattern: /^Wait for (?:the )?email reply$/i,
      parse: (_, d) => ({ type: 'waitForEmailReply', subject: dataValue(d, 'SUBJECT') }),
    },
    {
      syntax: 'Wait for email reply with subject "SUBJECT"',
      pattern: new RegExp(`^Wait for (?:the )?email reply(?: with subject| matching) (${quoted})$`, 'i'),
      parse: m => ({ type: 'waitForEmailReply', subject: literal(m[1]!) }),
    },
    { syntax: 'Wait for checked label "NAME"', pattern: new RegExp(`^Wait for checked label (${quoted})$`, 'i'),
      parse: m => locAction('waitFor', { ...named('text', m[1]!), scope: 'label:has(input[type="checkbox"]:checked)' }, { state: 'visible' }) },
    { syntax: 'Wait for scorecard selection "PATH" or "TIER"', pattern: new RegExp(`^Wait for scorecard selection (${quoted}) or (${quoted})$`, 'i'),
      parse: m => {
        const labels = [m[1]!, m[2]!].map(raw => {
          const text = literal(raw);
          if (!/^[\w :/-]+$/.test(text.replaceAll('{{QA_RUN_ID}}', 'run'))) fail('Unsupported scorecard selection label.');
          return `[data-testid="tiered-root-cause-trigger"]:text-is("${text}"):visible, [data-testid="tiered-root-cause-trigger"] :text-is("${text}"):visible`;
        });
        return locAction('waitFor', { strategy: 'css', value: labels.join(', ') }, { state: 'visible' });
      } },
    { syntax: 'Wait for ROLE "NAME" to be visible|hidden', pattern: new RegExp(`^Wait for (heading|dialog|button|alert) (${quoted}) to be (visible|hidden)$`, 'i'), parse: m => locAction('waitFor', role(m[1]!, m[2]!), { state: m[3]!.toLowerCase() }) },
    { syntax: 'Wait for "TEXT" to be visible|hidden', pattern: new RegExp(`^Wait for (${quoted}) to be (visible|hidden)$`, 'i'), parse: m => locAction('waitFor', named('text', m[1]!), { state: m[2]!.toLowerCase() }) },
    { syntax: 'Wait for SELECTOR to be STATE', pattern: /^Wait for (.+?) to be (visible|hidden|attached|detached)$/i, parse: m => locAction('waitFor', css(m[1]!), { state: m[2]!.toLowerCase() }) },
  ] },
};
export const STRICT_BROWSER_ASSERTIONS: Rule[] = [
  { syntax: "The matched Instagram DM ticket was created for this run", pattern: instagramTicketCreatedPattern, parse: () => ({ ...instagramTicketCreatedAssertion }) },
  {
    syntax: 'Zendesk ticket check: FIELD = VALUE',
    pattern: /^Zendesk ticket check: ([a-z_]+) = (.+)$/,
    parse: (m, d) => {
      const field = m[1]!;
      if (!ticketCheckFields.some(key => key === field)) fail("Unknown Zendesk ticket check.");
      const id = d.get("ticket id");
      const source = d.get("ticket source case");
      if (Boolean(id) === Boolean(source) || (id && !/^[1-9]\d*$/.test(id))) fail("Use one ticket ID or source case.");
      const viewId = d.get("view id");
      if (viewId && (field !== "view" || !/^[1-9]\d*$/.test(viewId))) fail("Use a numeric View ID for a view check.");
      return {
        type: "external", target: "zendesk_api", resource: ticketCheckResource, operation: "equals",
        correlation: id ? "ticket:" + id : "case:" + dataValue(d, "Ticket source case"),
        field: viewId ? "view:" + viewId : field, expected: m[2]!,
      };
    },
  },
  {
    syntax: 'Zendesk social check: CHECK = VALUE',
    pattern: /^Zendesk social check: ([\w -]+) = (.+)$/,
    parse: m => ({
      type: 'socialCheck',
      check: socialCheckFields.check.parse(m[1]),
      expected: m[2]!,
    }),
  },
  {
    syntax: 'Zendesk submitted ticket field "FIELD" equals|contains "VALUE"',
    pattern: new RegExp(`^Zendesk submitted ticket field (${quoted}) (equals|contains) (${quoted})$`, 'i'),
    parse: (m, d) => {
      const submissionCase = d.get('submission case')?.trim();
      return {
        type: 'external',
        target: 'zendesk_api',
        resource: 'submitted_ticket',
        ...(submissionCase ? { correlation: submissionCase } : {}),
        operation: m[2]!.toLowerCase() === 'contains' ? 'contains' : 'equals',
        field: literal(m[1]!),
        expected: literal(m[3]!),
      };
    },
  },
  {
    syntax: 'Email reply contains|equals "TEXT"',
    pattern: new RegExp(`^(?:The )?Email reply (contains|equals|displays) (${quoted})$`, 'i'),
    parse: m => ({
      type: 'emailReply',
      expected: literal(m[2]!),
      match: m[1]!.toLowerCase() === 'equals' ? 'exact' : 'contains',
    }),
  },
  { syntax: 'URL is URL / URL equals URL', pattern: /^URL (?:is|equals) (\S+)$/i, parse: m => ({ type: 'url', expected: url(m[1]!), match: 'exact' }) },
  { syntax: 'URL contains URL', pattern: /^URL contains (\S+)$/i, parse: m => ({ type: 'url', expected: url(m[1]!), match: 'contains' }) },
  { syntax: 'Ticket channel equals "VALUE"', pattern: zendeskChannelExpectation, parse: m => ({ type: 'text', locator: zendeskTicketChannel, expected: literal(m[1]!), match: 'exact' }) },
  { syntax: 'In ticket Events, "FIELD" equals "VALUE"', pattern: zendeskEventExpectation, parse: m => ({ type: 'visible', locator: zendeskEventField(m[1]!, literal(m[2]!)), anyMatch: true }) },
  { syntax: 'The text "TEXT" is not displayed|hidden', pattern: new RegExp(`^The text (${quoted}) is (?:not displayed|not visible|hidden)$`, 'i'), parse: m => locAction('hidden', named('text', m[1]!)) },
  { syntax: 'The text "TEXT" in SELECTOR is displayed', pattern: new RegExp(`^The text (${quoted}) in (.+) is (?:displayed|visible)$`, 'i'), parse: m => locAction('visible', { ...named('text', m[1]!), scope: css(m[2]!).value }) },
  { syntax: 'The text "TEXT" is displayed', pattern: new RegExp(`^The text (${quoted}) is (?:displayed|visible)$`, 'i'), parse: m => locAction('visible', named('text', m[1]!)) },
  { syntax: 'The "NAME" ROLE in SELECTOR is visible|hidden|enabled|disabled', pattern: new RegExp(`^The (${quoted}) (heading|button|link|tab|checkbox|radio|menuitem|option|combobox|treeitem|dialog|banner|alert) in (.+?) is (visible|hidden|enabled|disabled)$`, 'i'), parse: m => locAction(m[4]!.toLowerCase(), role(m[2]!, m[1]!, m[3]!)) },
  { syntax: 'The NAME ROLE is visible|hidden|enabled|disabled', pattern: new RegExp(`^The (${quoted}|[A-Za-z0-9][A-Za-z0-9 _-]*) (heading|button|link|tab|checkbox|radio|menuitem|option|combobox|treeitem|dialog|banner|alert) is (visible|hidden|enabled|disabled)$`, 'i'), parse: m => locAction(m[3]!.toLowerCase(), role(m[2]!, m[1]!.startsWith('"') ? m[1]! : JSON.stringify(m[1]!))) },
  { syntax: '"LABEL" field is visible|hidden|enabled|disabled', pattern: new RegExp(`^(?:The )?(${quoted}) field is (visible|hidden|enabled|disabled)$`, 'i'), parse: m => locAction(m[2]!.toLowerCase(), named('label', m[1]!)) },
  { syntax: '"LABEL" field has value "VALUE"', pattern: new RegExp(`^(?:The )?(${quoted}) field has value (${quoted})$`, 'i'), parse: m => locAction('value', named('label', m[1]!), { expected: literal(m[2]!) }) },
  { syntax: 'SELECTOR is visible|hidden|enabled|disabled', pattern: /^(.+?) is (visible|hidden|enabled|disabled)$/i, parse: m => locAction(m[2]!.toLowerCase(), css(m[1]!)) },
  { syntax: 'SELECTOR displays "TEXT" / SUBJECT displays "TEXT"', pattern: new RegExp(`^(.+?) (displays|contains) (${quoted})$`, 'i'), parse: (m, d) => { let locator: Locator; if (keyName.test(m[1]!)) locator = css(dataValue(d, `${m[1]} selector`)); else locator = css(m[1]!); const expected = literal(m[3]!); if (!expected.length) fail('Text assertion must be nonempty.'); return locAction('text', locator, { expected, match: m[2]!.toLowerCase() === 'contains' ? 'contains' : 'exact' }); } },
  { syntax: 'SELECTOR has value "VALUE"', pattern: new RegExp(`^(.+?) has value (${quoted})$`, 'i'), parse: m => locAction('value', css(m[1]!), { expected: literal(m[2]!) }) },
];
const MAX_NESTED_FRAMES = 4;
const framePrefixPattern = /^In frame (.+?),\s*(.+)$/i;
function extractFrameChain(rawLine: string): { frames: string[]; inner: string } {
  const frames: string[] = [];
  let remaining = rawLine.trim();
  while (true) {
    const match = remaining.match(framePrefixPattern);
    if (!match) break;
    if (frames.length >= MAX_NESTED_FRAMES) {
      fail(`Nested iframe depth cannot exceed ${MAX_NESTED_FRAMES}.`);
    }
    frames.push(css(match[1]!).value);
    remaining = match[2]!.trim();
  }
  return { frames, inner: remaining };
}
function attachFrames(item: Item, frames: string[]): Item {
  if (!frames.length) return item;
  const loc = item.locator as Locator | undefined;
  if (!loc) fail('Frame scoping ("In frame ...") can only be used with locator-based actions or assertions.');
  return { ...item, locator: { ...loc, frames } };
}
function parseRule<Result>(rules: Rule<Result>[], line: string, data: Map<string, string>): Result {
  for (const rule of rules) { const match = line.match(rule.pattern); if (match) return rule.parse(match, data); }
  return fail('Instruction does not match a registered syntax.');
}
export function mapStrictBrowserCase(input: Input, verifiedEmailTopic = false): DeterministicMapping {
  const sourceSteps = lines(input.testSteps), expectedLines = lines(input.expectedOutput);
  const actions: Item[] = [], assertions: Item[] = [], mappedSteps: string[] = [], clarificationQuestions: string[] = [], unmappableSteps: DeterministicMapping['unmappableSteps'] = [], stepDispositions: DeterministicMapping['stepDispositions'] = [];
  let data = new Map<string, string>();
  try { data = dataMap(input.testData); } catch (e) { clarificationQuestions.push(`Test Data: ${String((e as Error).message)}`); }
  const recordError = (sourceStep: string, reason: string) => { unmappableSteps.push({ step: sourceStep, reason }); clarificationQuestions.push(`Test Steps: ${sourceStep} — ${reason}`); stepDispositions.push({ sourceStep, disposition: 'NEEDS_CLARIFICATION', reason }); };
  for (const [index, sourceStep] of sourceSteps.entries()) {
    try {
      const numbered = sourceStep.match(/^(\d+)\. (.+)$/);
      if (!numbered || Number(numbered[1]) !== index + 1) fail(`Use consecutive numbering; expected ${index + 1}. Verb ...`);
      const { frames, inner: body } = extractFrameChain(numbered[2]!);
      const verb = body.split(/\s+/)[0]!.toLowerCase();
      if (!Object.hasOwn(STRICT_BROWSER_ACTIONS, verb)) fail(`Unknown or unsupported verb: ${verb}.`);
      if (verb === 'leave' && actions.filter(action => action.type === 'navigate').at(-1)?.url !== instagramPostUrl(data)) {
        fail('Open the Instagram post URL from Test Data before leaving the comment.');
      }
      const mapped = parseRule(STRICT_BROWSER_ACTIONS[verb]!.rules, body, data);
      for (const parsedAction of Array.isArray(mapped) ? mapped : [mapped]) {
        const action = attachFrames(parsedAction, frames);
        actions.push({ ...action, description: action.description ?? `Registered ${verb} action from step ${index + 1}.`, sourceStep, mappingSource: 'DETERMINISTIC' });
      }
      mappedSteps.push(sourceStep); stepDispositions.push({ sourceStep, disposition: 'MAPPED' });
    } catch (e) { recordError(sourceStep, (e as Error).message); }
  }
  if (!sourceSteps.length) clarificationQuestions.push('Provide at least one numbered Test Step.');
  if (actions[0]?.type !== 'navigate' && actions[0]?.type !== 'sendEmail') clarificationQuestions.push('Strict browser cases must begin with Navigate or Send email.');
  // Narrow compatibility with the original Golden Input's sorting case. Both
  // named selectors must be explicitly present; no heuristic subject matching.
  const sortPattern = /^The first product displayed is ([A-Za-z0-9][A-Za-z0-9 -]*) and its price is (\$\d+\.\d{2})\.$/;
  for (const [index, line] of expectedLines.entries()) {
    if (verifiedEmailTopic && expectedLines.length === 1 && actions.length === 1 && actions[0]?.type === 'sendEmail') continue;
    try {
      const { frames, inner } = extractFrameChain(line);
      const submitted = submittedTicketField(inner);
      if (submitted) {
        if (frames.length) fail('Frame scoping ("In frame ...") cannot be used with external Zendesk API assertions.');
        assertions.push({ ...submitted, mappingSource: 'DETERMINISTIC' });
        continue;
      }
      const sort = inner.match(sortPattern);
      const results = sort ? [locAction('text', css(dataValue(data, 'First product name selector')), { expected: sort[1], match: 'exact' }), locAction('text', css(dataValue(data, 'First product price selector')), { expected: sort[2], match: 'exact' })] : [parseRule(STRICT_BROWSER_ASSERTIONS, inner, data)];
      for (const item of results) assertions.push({ ...attachFrames(item, frames), description: `Registered final assertion from Expected Output line ${index + 1}.`, sourceStep: line, mappingSource: 'DETERMINISTIC' });
    } catch (e) { clarificationQuestions.push(`Expected Output line ${index + 1}: ${line} — ${(e as Error).message}`); }
  }
  if (!expectedLines.length) clarificationQuestions.push('Provide at least one measurable final Expected Output.');
  if (actions.some(action => action.type === 'socialTicket') || assertions.some(a => a.type === 'socialCheck')) {
    if (actions.length !== 2 || actions[0]?.type !== 'navigate' || actions[1]?.type !== 'socialTicket'
      || !assertions.length || assertions.some(a => a.type !== 'socialCheck')) {
      clarificationQuestions.push('Use one navigation, one Zendesk social operation and only Zendesk social checks.');
    }
  }
  return { actions, assertions, mappedSteps, stepCount: sourceSteps.length, unresolvedSteps: [], expectedOutputMapped: expectedLines.length > 0 && !clarificationQuestions.some(q => q.startsWith('Expected Output')), expectedOutputRequiresAi: false, stepDispositions, notes: ['Strict browser registry v1: full-line grammar; no AI-generated executable instructions.'], unmappableSteps, clarificationQuestions };
}
