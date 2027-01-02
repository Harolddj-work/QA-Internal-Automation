import type { Page } from "playwright";
import { setTimeout as delay } from "node:timers/promises";
import {
  SUBMITTED_TICKET_ID,
  SUBMITTED_TICKET_RESOURCE,
  SUBMITTED_TICKET_SUBJECT,
  TICKET_RUN_ID,
} from "../../conversion/utils/submitted-ticket.ts";
import { assertApprovedUrl, BROWSER_ACTIONS, BROWSER_ASSERTIONS } from "../browser.ts";
import { isTopicExample, isTopicTicket, ticketUrl } from "../../conversion/utils/custom-topic.ts";
import {
  browserAccountProviderForCase,
  browserAccountProviderForUrl,
  browserAccountProviders,
  browserAccountStateVariable,
  facebookMessagesUrl,
  facebookMessengerThreadId,
  isBrowserAccountSignInUrl,
  requiresBrowserAccountSignIn,
} from "@qa/backend/contracts/execution/browser-account-session";
import {
  hasOAuthPlaceholder,
  isDirectZendeskApiCase,
  isZendeskAgentUrl,
  isZendeskApiUrl,
  isZendeskHost,
  requiresZendeskAccountSession,
} from "@qa/backend/contracts/execution/oauth";
import {
  isSupportedZendeskExternalAssertion,
  isZendeskExternalAssertion,
  resolveZendeskExternalAssertionUrl,
  SubmittedTicketLookupError,
} from "../zendesk-api.ts";
import { MAX_ATTEMPTS } from "@qa/backend/contracts/execution/attempt-policy";
import { browserChatSetupRequired } from "@qa/backend/contracts/qa/contracts";
import { resolveEmailTopicCheck } from "@qa/backend/contracts/qa/async-verification";
import { sourceKey, type AttemptResult } from "@qa/backend/contracts/execution/results";
import type { CapturedTicketContext } from "../api-validation.ts";
import { readEmailConfigFromEnv } from "../email.ts";
import { isTicketCheckAssertion, ticketCheckPreflight } from "../zendesk-ticket-check.ts";
import { socialPreflight } from "../social-ticket.ts";
import { dynamicWorkflowPreflight } from "../dynamic-workflow.ts";
import { environmentLoginField } from "@qa/backend/contracts/qa/project-environment";
import { parseSubmissionCaseDependency } from "../ticket-chaining.ts";
import {
  BrowserAccountSignInRequiredError,
  errorKind,
  MessengerThreadMismatchError,
  type InstructionCase,
  type RunnerOptions,
} from "./options.ts";

export function submittedTicketNavigation(item: InstructionCase) {
    return item.actions.find((action): action is Extract<InstructionCase["actions"][number], { type: "navigate" }> =>
        action.type === "navigate" && action.url.includes(SUBMITTED_TICKET_ID));
}
export function substituteRunTokenInLocator<T extends { value: string; name?: string | undefined; rowText?: string | undefined }>(
    loc: T,
    runToken: string,
): T {
    return {
        ...loc,
        value: loc.value.replaceAll(TICKET_RUN_ID, runToken),
        ...(loc.name !== undefined ? { name: loc.name.replaceAll(TICKET_RUN_ID, runToken) } : {}),
        ...(loc.rowText !== undefined ? { rowText: loc.rowText.replaceAll(TICKET_RUN_ID, runToken) } : {}),
    };
}

export function substituteRunTokenInCase(item: InstructionCase, runToken: string): InstructionCase {
    const hasTicketChaining = Boolean(submittedTicketNavigation(item))
        || item.assertions.some(a => a.type === "external" && a.resource === SUBMITTED_TICKET_RESOURCE);
    if (hasTicketChaining) return item;
    return {
        ...item,
        actions: item.actions.map((action) => {
            if (action.type === "fill") {
                return {
                    ...action,
                    value: action.value.replaceAll(TICKET_RUN_ID, runToken),
                    locator: substituteRunTokenInLocator(action.locator, runToken),
                };
            }
            if (action.type === "ensureVisible") {
                return {
                    ...action,
                    locator: substituteRunTokenInLocator(action.locator, runToken),
                    trigger: substituteRunTokenInLocator(action.trigger, runToken),
                };
            }
            if ("locator" in action) {
                return { ...action, locator: substituteRunTokenInLocator(action.locator, runToken) };
            }
            return action;
        }),
        assertions: item.assertions.map((assertion) => {
            const withLoc = "locator" in assertion
                ? { ...assertion, locator: substituteRunTokenInLocator(assertion.locator, runToken) }
                : assertion;
            if ((withLoc.type === "text" || withLoc.type === "value") && typeof withLoc.expected === "string") {
                return { ...withLoc, expected: withLoc.expected.replaceAll(TICKET_RUN_ID, runToken) };
            }
            return withLoc;
        }),
    };
}

export function ticketSubjectCandidates(item: InstructionCase) {
    const example = item.testCaseId === "REG-S5-007" || isTopicTicket(item);
    return item.actions.filter((action): action is Extract<InstructionCase["actions"][number], { type: "fill" }> =>
        action.type === "fill" && action.value.includes(TICKET_RUN_ID) && !(example && isTopicExample(action.value)) &&
        !(action.locator.strategy === "css" && /^\[data-testid="(?:add-(?:tier|sub-tier|root-cause)-input|input_ticket_example_input_name)"\]$/.test(action.locator.value)));
}
export function ticketSubjectFill(item: InstructionCase) {
    return ticketSubjectCandidates(item)[0];
}

export interface TicketSubmission {
    subject: string;
    requesterEmail?: string | undefined;
}

export interface TicketCaseHandoff {
    submission?: TicketSubmission;
    recordSubmission?: (submission: TicketSubmission) => void;
}

export function preflight(item: InstructionCase, options: RunnerOptions): string | null {
    const content = options.caseValidation?.get(item.testCaseId);
    const conversation = content?.conversation;
    const topicCheck = item.actions.length === 1 && item.actions[0]?.type === "sendEmail"
        && resolveEmailTopicCheck(content?.expected, content?.asyncVerification);
    const origins = conversation ? options.conversationOrigins ?? options.origins : options.origins;
    if (item.status !== "READY" || item.defaultAssertionApplied !== false || item.verificationRequirements.length || item.unmappableSteps.length || item.clarificationQuestions.length)
        return "Plan is not an unblocked READY instruction.";
    if (topicCheck && !options.asyncAdapters?.has("zendesk_classification"))
        return "Connect Zendesk for ticket topic verification before sending email.";
    if (!item.actions.length || (!item.assertions.length && !conversation?.turns.length && !topicCheck) || item.actions.some(a => !a.sourceStep || !a.mappingSource) || item.assertions.some(a => !a.mappingSource))
        return "Missing executable actions, assertions or source provenance.";
    if (item.executionProfile.mode !== "browser" || item.executionProfile.conversationTransport !== null)
        return options.caseValidation && item.executionProfile.conversationTransport !== "webrtc"
            ? browserChatSetupRequired : "Conversation/hybrid adapter is not implemented.";
    const social = item.actions.find(action => action.type === "socialTicket");
    if (social || item.assertions.some(assertion => assertion.type === "socialCheck")) {
        const first = item.actions[0];
        if (!social || first?.type !== "navigate" || item.actions.length !== 2 ||
            item.assertions.some(assertion => assertion.type !== "socialCheck")) {
            return "Social workflows require one navigation, one social action and social checks.";
        }
        try {
            socialPreflight(social, first.url, options, item.assertions.filter(assertion => assertion.type === "socialCheck"));
        } catch (error) {
            return errorKind(error);
        }
    }
    const dynamicAction = item.actions.find(action => action.type === "dynamicWorkflow");
    if (dynamicAction || item.assertions.some(assertion => assertion.type === "dynamicCheck")) {
        if (!dynamicAction || item.assertions.some(assertion => assertion.type !== "dynamicCheck")) {
            return "Dynamic workflows require a dynamicWorkflow action and dynamicCheck assertions.";
        }
        const firstNav = item.actions[0]?.type === "navigate" ? item.actions[0].url : undefined;
        try {
            dynamicWorkflowPreflight(
                dynamicAction,
                firstNav,
                options,
                item.assertions.filter(assertion => assertion.type === "dynamicCheck"),
            );
        } catch (error) {
            return errorKind(error);
        }
    }
    const ticketCheck = item.assertions.some(isTicketCheckAssertion);
    if (ticketCheck) {
        const problem = ticketCheckPreflight(item.actions, item.assertions, options);
        if (problem) return problem;
    }
    const ticketNavigation = submittedTicketNavigation(item);
    const subjectFills = ticketSubjectCandidates(item);
    const submissionCase = ticketCheck ? null : options.ticketSubmissionCases?.get(sourceKey(item))
        ?? parseSubmissionCaseDependency(options.caseValidation?.get(item.testCaseId), item);
    const verifiesSubmittedTicket = item.assertions.some(assertion =>
        (assertion.type === "external" && assertion.resource === SUBMITTED_TICKET_RESOURCE) ||
        (assertion.type === "url" && assertion.expected.includes(SUBMITTED_TICKET_ID)) ||
        (assertion.type === "visible" && assertion.locator.value === SUBMITTED_TICKET_SUBJECT));
    if (subjectFills.length > 1 || (submissionCase && subjectFills.length)) {
        return "Use one subject fill containing {{QA_RUN_ID}} in the submission case and reference that case only in Agent Workspace confirmation.";
    }
    if (ticketNavigation || verifiesSubmittedTicket || submissionCase) {
        if (!ticketNavigation || ticketNavigation !== item.actions.at(-1) || !isZendeskAgentUrl(ticketNavigation.url) ||
            new URL(ticketNavigation.url.replace(SUBMITTED_TICKET_ID, "1")).pathname !== "/agent/tickets/1" ||
            new URL(ticketNavigation.url).protocol !== "https:" || /[?#]/.test(ticketNavigation.url)) {
            return "Confirm the submitted ticket with a final Navigate step to the approved Zendesk /agent/tickets/{{QA_TICKET_ID}} URL.";
        }
        if (!subjectFills.length && (!submissionCase || item.actions.length !== 1)) return "A separate confirmation case needs a Submission case in Test Data and one Navigate step to the submitted ticket.";
        if (!options.storageState) return "Complete Zendesk Account Sign-In before running a case that opens the submitted ticket in Agent Workspace.";
    }
    const usesBrowserZendeskApi = item.actions.some(
        (action) => action.type === "navigate" && isZendeskApiUrl(action.url),
    );
    const hasZendeskExternalAssertion = item.assertions.some(
        (assertion) => assertion.type === "external" && assertion.target === "zendesk_api",
    );
    const unavailable = item.requiredAdapters.filter((adapter) => {
        if (adapter === "playwright") return false;
        if (adapter === "zendesk_api" && (usesBrowserZendeskApi || hasZendeskExternalAssertion || social || dynamicAction?.usesZendesk)) return false;
        return true;
    });
    if (unavailable.length)
        return `Required adapter(s) unavailable: ${unavailable.join(", ")}.`;
    const isSupportedAssertion = (assertion: InstructionCase["assertions"][number]): boolean =>
        BROWSER_ASSERTIONS.has(assertion.type)
        || (assertion.type === "external" && assertion.target === "zendesk_api");
    if (!item.requiredAdapters.includes("playwright") || item.actions.some(a => !BROWSER_ACTIONS.has(a.type)) || item.assertions.some(a => !isSupportedAssertion(a)))
        return "Plan requires an unavailable or undeclared execution capability.";
    const usesEmail = item.actions.some(a => a.type === "sendEmail" || a.type === "replyToEmail" || a.type === "waitForEmailReply" || a.type === "checkRecentEmail")
        || item.assertions.some(a => a.type === "emailReply");
    const usesBrowserNavigation = item.actions.some(a => a.type === "navigate");
    const checksInstagramDmView = item.actions.some(action => action.type === "openInstagramDmInZendesk");
    if (checksInstagramDmView && (item.actions[0]?.type !== "navigate" || !isZendeskAgentUrl(item.actions[0].url) || !options.storageState)) {
        return "Use the general Zendesk Agent Workspace URL and complete Zendesk Account Sign-In before checking New (DM).";
    }
    if (usesEmail && !options.emailConfig) {
        return "Connect your test mailbox in Workbook → Connections → Email (SMTP / IMAP) before running email test cases.";
    }
    if (!options.allowRepeat && !ticketNavigation && !subjectFills.length && !usesEmail)
        return `Set QA_ALLOW_REPEAT=1 only after authorizing up to ${MAX_ATTEMPTS} total attempts in a test environment.`;
    if (usesBrowserNavigation && !origins.size)
        return "No approved browser origins configured (QA_ALLOWED_ORIGINS).";
    if (item.actions[0]?.type !== "navigate" && item.actions[0]?.type !== "sendEmail" && item.actions[0]?.type !== "replyToEmail" && item.actions[0]?.type !== "checkRecentEmail" && item.actions[0]?.type !== "dynamicWorkflow")
        return "A fresh browser context requires an explicit initial Navigate, Send email, Reply to email, Check recent email, or dynamic workflow action; no URL is inferred from preconditions.";
    if (!options.environmentLogin && item.actions.some(action => action.type === "fill" && environmentLoginField(action.value)))
        return "Configure a browser login for the selected project environment.";
    if (options.managedEnvironment && item.actions.some(action => action.type === "navigate" && hasOAuthPlaceholder(action.url)))
        return "Use the environment's Zendesk OAuth authorization instead of embedding access tokens in navigation URLs.";
    try {
        for (const action of item.actions)
            if (action.type === "navigate")
                assertApprovedUrl(action.url, origins);
    }
    catch {
        return "Invalid or unapproved navigation URL.";
    }
    const accountProvider = browserAccountProviderForCase(item.actions);
    if (accountProvider && !options.browserAccountStorageStates?.[accountProvider] && requiresBrowserAccountSignIn(accountProvider, item.actions)) {
        return `Sign in to ${browserAccountProviders[accountProvider].label} in Connections before running this case.`;
    }
    for (const assertion of item.assertions) {
        if (isZendeskExternalAssertion(assertion)) {
            if (isTicketCheckAssertion(assertion) || (ticketNavigation && assertion.resource === SUBMITTED_TICKET_RESOURCE)) continue;
            if (!resolveZendeskExternalAssertionUrl(assertion, item.actions, options.origins)) {
                return "Invalid or unapproved Zendesk API assertion target.";
            }
        }
    }
    return null;
}
// Error output is deliberately limited; raw Playwright logs may contain secrets and input values.

export async function waitForMessengerThread(page: Page, thread: string, timeout: number, checkPage: () => void, signal?: AbortSignal) {
    const deadline = Date.now() + timeout;
    const composer = page.locator('[contenteditable="true"][role="textbox"]:visible');
    const continueAs = page.getByRole("button", { name: /^Continue as\s+\S/i })
        .or(page.getByRole("link", { name: /^Continue as\s+\S/i })).filter({ visible: true });
    let continued = false;
    // The loading shell can briefly render a password field or redirect through a login URL.
    while (Date.now() < deadline) {
        checkPage();
        const current = facebookMessengerThreadId(page.url());
        if (current && current !== thread) throw new MessengerThreadMismatchError();
        if (current === thread && await composer.count() === 1 && facebookMessengerThreadId(page.url()) === thread) return;
        const url = new URL(page.url());
        const onMessenger = browserAccountProviderForUrl(url.href) === "facebook"
            && (url.hostname.endsWith("messenger.com") || url.pathname.startsWith("/messages/"));
        if (onMessenger && !continued) {
            const choices = await continueAs.count();
            if (choices > 1) throw new SubmittedTicketLookupError("Messenger displayed multiple accounts. Select the test account in Connections before retrying.");
            if (choices === 1) {
                checkPage();
                await continueAs.click({ timeout: Math.max(1, deadline - Date.now()) });
                continued = true;
            }
        }
        await delay(150, undefined, { signal });
    }
    if (await continueAs.count()) {
        throw new SubmittedTicketLookupError("Messenger is waiting for account confirmation. The requested conversation did not open.");
    }
    if (isBrowserAccountSignInUrl("facebook", page.url()) || await page.locator('input[type="password"]:visible').count()) {
        throw new BrowserAccountSignInRequiredError("facebook");
    }
    if (facebookMessengerThreadId(page.url()) !== thread) throw new MessengerThreadMismatchError();
    throw new SubmittedTicketLookupError("Messenger did not finish loading a single message box for this conversation. Check the thread URL or a pending Messenger verification prompt.");
}

export const capturedTicketByAttempt = new WeakMap<AttemptResult, CapturedTicketContext>();

