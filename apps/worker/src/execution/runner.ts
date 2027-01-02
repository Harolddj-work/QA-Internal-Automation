import { runSocialTicket, socialPreflight } from "./social-ticket.js";
import { dynamicWorkflowPreflight, runDynamicWorkflow } from "./dynamic-workflow.js";
import { bindComparisons, createDependencyRun, type DependencyScope } from "./dependency-run.ts";
import { normalizeIdentityAlias, resolveAuthorizedIdentityState, type IdentitySessionDescriptor } from "../qa/identities.ts";
import { isMutatingMode } from "../qa/mutations.ts";
import { createMutationLedger } from "./mutation-ledger.ts";
import { executeObserverVisibilityCheck } from "./identity-run.ts";
import { runAsyncVerification, type AsyncAdapterRegistry } from "./async-verification-runner.ts";
import { resolveEmailTopicCheck } from "../qa/async-verification.ts";
import { evaluateBrowserContentHybrid } from "../qa/browser-semantic.ts";
import { assertUniqueCaseIds } from "../pipeline/workbook-integrity.ts";
import { setTimeout as delay } from "node:timers/promises";
import { captureCheckedValues, capturePage, captureWithScreenshotRetry, captureZendeskTicketHighlight, captureZendeskUatPage, saveScreenshot, retainScreenshots, ScreenshotWithheld } from "./screenshots.js";
import { randomUUID } from "node:crypto";
import {
    ATTEMPT_NUMBERS,
    DEFAULT_RETRY_DELAY_MS,
    isTransientError,
    MAX_ATTEMPTS,
    retryBackoffMs,
    shouldRetryAttempt,
    type AttemptNumber,
} from "./attempt-policy.js";
import type { Browser, BrowserContext, ConsoleMessage, Locator, Page, Request, Route } from "playwright";
import type { z } from "zod";
import type { InstructionCaseSchema } from "../conversion/schemas/instruction.schema.js";
import { SUBMITTED_TICKET_ID, SUBMITTED_TICKET_RESOURCE, SUBMITTED_TICKET_SUBJECT, TICKET_RUN_ID } from "../conversion/utils/submitted-ticket.js";
import { assertApprovedUrl, BROWSER_ACTIONS, BROWSER_ASSERTIONS, captureBoundedSemanticText, extractSafeBrowserValue, ProcedureFieldError, ProcedureSaveError, TierCapacityError, TopicSaveError, resolveLocator, resolveProcedureAction, restoreProcedureName, runAction, runAssertion, RENDERED_MESSAGE_VERSION } from "./browser.js";
import { findInstagramDmInConversation, locateInstagramTicketMessage, zendeskTicketId, ZendeskDmViewError } from "./zendesk-dm-view.ts";
import { ZendeskTicketActionError } from "./zendesk-ticket-actions.ts";
import { instagramTicketCreatedResource } from "../conversion/utils/instagram-ticket-created.js";
import { InstagramCommentUnconfirmedError, waitForPostedInstagramComment } from "./instagram-post-evidence.ts";
import { SocialFcrError, submitInstagramFcrReply, verifyClosedZendeskTicket, verifyInstagramFcrReply, waitForClosedZendeskConversation, type InstagramFcrReply } from "./social-fcr.ts";
import { scrollZendeskEventStep, zendeskChannelExpectation, zendeskEventExpectation, zendeskEventField } from "../conversion/utils/zendesk-events.ts";
import { isTopicExample, isTopicTicket, ticketUrl } from "../conversion/utils/custom-topic.js";
import {
    browserAccountProviderForCase, browserAccountProviderForUrl, browserAccountProviderIds,
    browserAccountProviders, browserAccountStateVariable, facebookMessagesUrl, facebookMessengerThreadId, isBrowserAccountSignInUrl, isInstagramPostUrl,
    requiresBrowserAccountSignIn, type BrowserAccountProvider,
} from "./browser-account-session.js";
import {
    hasOAuthPlaceholder,
    isDirectZendeskApiCase,
    isExplicitLoginUrl,
    isZendeskAgentUrl,
    isZendeskApiUrl,
    isZendeskHost,
    isZendeskSignInRedirectUrl,
    MissingZendeskAccountSessionError,
    MissingZendeskOAuthError,
    normalizeZendeskOAuthToken,
    requiresZendeskAccountSession,
    ZendeskAccountSessionExpiredError,
    ZendeskOAuthAccessError,
} from "./oauth.js";
import {
    isSupportedZendeskExternalAssertion,
    isZendeskExternalAssertion,
    evaluateZendeskApiPayload,
    findSubmittedZendeskTicket,
    resolveZendeskExternalAssertionUrl,
    runZendeskExternalAssertion,
    SubmittedTicketLookupError,
    verifySubmittedZendeskSubject,
    ZendeskApiAuthError,
    type CachedApiResponse,
} from "./zendesk-api.js";
import {
    evaluateEmailReplyAssertion,
    MissingEmailConnectionError,
    readEmailConfigFromEnv,
    sendEmailViaSmtp,
    waitForEmailReplyViaImap,
    type EmailConnectionConfig,
    type ReceivedEmailReply,
    type SentEmailRecord,
} from "./email.js";
import {
    readZendeskCookiesFromStorageState,
    runOptionalCaseApiValidation,
    TicketCaptureTracker,
    type CapturedTicketContext,
} from "./api-validation.js";
import {
    bindLinkedInstagramComment,
    generateQaRunId,
    bindDynamicTicket,
    bindSocialTicket,
    dynamicLink,
    ticketCheckSource,
    socialLink,
    orderCasesBySubmissionDependency,
    parseSubmissionCaseDependency,
    resolveLinkedSubmittedTicket,
    substituteRuntimeTokensInCase,
    type LinkedSubmissionRecord,
} from "./ticket-chaining.js";
import { isTicketCheckAssertion, runTicketCheck, ticketCheckPreflight, verifyTicketCreatedSince, zendeskClient } from "./zendesk-ticket-check.js";
import { blocked, extractAttemptFailureReason, identity, sourceKey, summarize, type AttemptResult, type CaseResult } from "./results.js";
import {
    AttemptLogCollector,
    buildFailureEvidence,
    redactEvidenceValue,
    resolveTargetMetadata,
    sanitizeOrigin,
    type TargetEnvironmentMetadata,
} from "./evidence.ts";
import { writeWorkflowProgress } from "../workflow/progress.js";
import { browserChatSetupRequired, qaOutcome, type HandoverPlatformEvidence, type IntentAlignmentResult, type NluCaptureSourceConfig, type QaCaseContent } from "../qa/contracts.ts";
import { formatTurnBehaviorSummary } from "../qa/behavior-validation.ts";
import { formatTurnIntentAlignmentSummary, type IntentAlignmentEvaluator } from "../qa/intent-alignment.ts";
import type { SemanticEvaluator } from "../qa/matching.ts";
import { formatTurnNluSummary, planTurnResults, runBrowserConversation } from "./browser-conversation.ts";
import { formatTurnBranchSummary } from "./conversation-branching.ts";
import { formatTurnContextSummary } from "./conversation-context.ts";
import { parseNluCaptureSourcesFromEnv } from "./nlu-capture.ts";
import { environmentLoginField, type EnvironmentLogin } from "../qa/project-environment.ts";
import {
    caseInvolvesLogin,
    DEFAULT_TWO_FACTOR_TIMEOUT_MS,
    detectLiveTwoFactorInput,
    fillAndSubmitDetectedTwoFactor,
    isExplicitTwoFactorAction,
    requestTwoFactorCode,
    TwoFactorCancelledError,
    TwoFactorTimeoutError,
} from "./two-factor.js";
export type InstructionCase = z.infer<typeof InstructionCaseSchema>;
function submittedTicketNavigation(item: InstructionCase) {
    return item.actions.find((action): action is Extract<InstructionCase["actions"][number], { type: "navigate" }> =>
        action.type === "navigate" && action.url.includes(SUBMITTED_TICKET_ID));
}
function substituteRunTokenInLocator<T extends { value: string; name?: string | undefined; rowText?: string | undefined }>(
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

function substituteRunTokenInCase(item: InstructionCase, runToken: string): InstructionCase {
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

function ticketSubjectCandidates(item: InstructionCase) {
    const example = item.testCaseId === "REG-S5-007" || isTopicTicket(item);
    return item.actions.filter((action): action is Extract<InstructionCase["actions"][number], { type: "fill" }> =>
        action.type === "fill" && action.value.includes(TICKET_RUN_ID) && !(example && isTopicExample(action.value)) &&
        !(action.locator.strategy === "css" && /^\[data-testid="(?:add-(?:tier|sub-tier|root-cause)-input|input_ticket_example_input_name)"\]$/.test(action.locator.value)));
}
function ticketSubjectFill(item: InstructionCase) {
    return ticketSubjectCandidates(item)[0];
}

interface TicketSubmission {
    subject: string;
    requesterEmail?: string | undefined;
}

interface TicketCaseHandoff {
    submission?: TicketSubmission;
    recordSubmission?: (submission: TicketSubmission) => void;
}
interface LinkedInstagramTicket {
    url?: string;
    session?: {
        context: BrowserContext;
        page: Page;
        detach: () => Promise<void>;
        eventsOpen: boolean;
    };
}

function isMatchedInstagramTicket(rawUrl: string, ticketUrl: string): boolean {
    const current = new URL(rawUrl);
    const ticket = new URL(ticketUrl);
    const id = zendeskTicketId(ticket);
    return Boolean(id && current.origin === ticket.origin && zendeskTicketId(current) === id);
}
export interface RunnerOptions {
    origins: ReadonlySet<string>;
    conversationOrigins?: ReadonlySet<string>;
    timeout: number;
    assertionTimeout: number;
    headless: boolean;
    storageState?: string;
    transferStorageState?: string;
    identityStates?: Readonly<Record<string, IdentitySessionDescriptor | string | undefined>>;
    browserAccountStorageStates?: Partial<Record<BrowserAccountProvider, string>>;
    captureText: boolean;
    allowRepeat: boolean;
    screenshotDirectory?: string;
    ticketSubmissionCases?: ReadonlyMap<string, string>;
    instagramSendCases?: ReadonlyMap<string, string>;
    selectedCaseIds?: ReadonlySet<string>;
    evidenceSecrets?: readonly string[];
    zendeskOAuthToken?: string;
    zendeskSubdomain?: string;
    emailConfig?: EmailConnectionConfig;
    allowedEmailRecipients?: string;
    environmentLogin?: EnvironmentLogin;
    managedEnvironment?: boolean;
    interactionDirectory?: string;
    twoFactorTimeoutMs?: number;
    retryDelayMs?: number;
    dependencyScope?: DependencyScope;
    asyncAdapters?: AsyncAdapterRegistry | undefined;
    caseValidation?: ReadonlyMap<string, QaCaseContent>;
    semantic?: SemanticEvaluator;
    intentAlignmentEvaluator?: IntentAlignmentEvaluator | undefined;
    nluCaptureSources?: readonly NluCaptureSourceConfig[] | undefined;
    now?: (() => Date) | undefined;
    handoverEvidence?: HandoverPlatformEvidence | undefined;
    signal?: AbortSignal;
    targetEnvironment?: string;
    targetBuild?: string;
}
export function optionsFromEnv(env: NodeJS.ProcessEnv = process.env): RunnerOptions {
    const origins = new Set((env.QA_ALLOWED_ORIGINS ?? "").split(",").map(s => s.trim()).filter(Boolean).map(s => {
        const u = new URL(s);
        if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password || u.pathname !== "/" || u.search || u.hash)
            throw new Error("QA_ALLOWED_ORIGINS must contain HTTP(S) origins only.");
        return u.origin;
    }));
    const timeout = (name: string, fallback: number) => { const v = Number(env[name] ?? fallback); if (!Number.isInteger(v) || v < 100 || v > 120000)
        throw new Error(`${name} must be 100–120000 milliseconds.`); return v; };
    const twoFactorTimeoutRaw = env.QA_2FA_TIMEOUT_MS ? Number(env.QA_2FA_TIMEOUT_MS) : DEFAULT_TWO_FACTOR_TIMEOUT_MS;
    if (!Number.isInteger(twoFactorTimeoutRaw) || twoFactorTimeoutRaw < 1000 || twoFactorTimeoutRaw > 600000) {
        throw new Error("QA_2FA_TIMEOUT_MS must be 1000–600000 milliseconds.");
    }
    const retryDelayRaw = env.QA_RETRY_DELAY_MS ? Number(env.QA_RETRY_DELAY_MS) : DEFAULT_RETRY_DELAY_MS;
    if (!Number.isInteger(retryDelayRaw) || retryDelayRaw < 0 || retryDelayRaw > 15000) {
        throw new Error("QA_RETRY_DELAY_MS must be 0–15000 milliseconds.");
    }
    const zendeskOAuthToken = normalizeZendeskOAuthToken(env.QA_ZENDESK_OAUTH_TOKEN);
    const zendeskSubdomain = env.QA_ZENDESK_SUBDOMAIN?.trim() || undefined;
    const emailConfig = readEmailConfigFromEnv(env);
    const allowedEmailRecipients = env.QA_ALLOWED_EMAIL_RECIPIENTS?.trim() || undefined;
    const interactionDirectory = env.QA_INTERACTION_DIR?.trim() || undefined;
    const nluCaptureSources = env.QA_NLU_CAPTURE_SOURCES?.trim()
        ? parseNluCaptureSourcesFromEnv(env.QA_NLU_CAPTURE_SOURCES)
        : undefined;
    const targetMetadata = resolveTargetMetadata(env);
    let identityStates: Record<string, IdentitySessionDescriptor | string> | undefined;
    if (env.QA_IDENTITY_STORAGE_STATES?.trim()) {
        try {
            const parsed = JSON.parse(env.QA_IDENTITY_STORAGE_STATES) as unknown;
            if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
                identityStates = parsed as Record<string, IdentitySessionDescriptor | string>;
            }
        } catch {
            throw new Error("QA_IDENTITY_STORAGE_STATES must be valid JSON.");
        }
    }
    return {
        origins,
        timeout: timeout("QA_ACTION_TIMEOUT_MS", 15000),
        assertionTimeout: timeout("QA_ASSERTION_TIMEOUT_MS", 10000),
        headless: env.QA_HEADLESS !== "false",
        ...(env.QA_STORAGE_STATE ? { storageState: env.QA_STORAGE_STATE } : {}),
        ...(env.QA_ZENDESK_TRANSFER_STORAGE_STATE ? { transferStorageState: env.QA_ZENDESK_TRANSFER_STORAGE_STATE } : {}),
        ...(identityStates ? { identityStates } : {}),
        browserAccountStorageStates: Object.fromEntries(browserAccountProviderIds.map(provider => [provider, env[browserAccountStateVariable(provider)]])),
        captureText: env.QA_CAPTURE_OBSERVED_TEXT === "1",
        allowRepeat: env.QA_ALLOW_REPEAT === "1",
        ...(zendeskOAuthToken ? { zendeskOAuthToken } : {}),
        ...(zendeskSubdomain ? { zendeskSubdomain } : {}),
        ...(emailConfig ? { emailConfig } : {}),
        ...(allowedEmailRecipients ? { allowedEmailRecipients } : {}),
        ...(interactionDirectory ? { interactionDirectory } : {}),
        ...(nluCaptureSources ? { nluCaptureSources } : {}),
        twoFactorTimeoutMs: twoFactorTimeoutRaw,
        retryDelayMs: retryDelayRaw,
        ...(targetMetadata.environment ? { targetEnvironment: targetMetadata.environment } : {}),
        ...(targetMetadata.applicationBuild ? { targetBuild: targetMetadata.applicationBuild } : {}),
    };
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
    const usesEmail = item.actions.some(a => a.type === "sendEmail" || a.type === "waitForEmailReply")
        || item.assertions.some(a => a.type === "emailReply");
    const usesBrowserNavigation = item.actions.some(a => a.type === "navigate");
    const instagramViewCheck = item.actions.find(action => action.type === "openInstagramDmInZendesk");
    if (item.assertions.some(assertion => assertion.type === "external" && assertion.resource === instagramTicketCreatedResource)
        && (!instagramViewCheck || instagramViewCheck.interaction === "comment")) {
        return "The Instagram DM ticket creation check requires a linked Instagram DM lookup.";
    }
    if (instagramViewCheck && (item.actions[0]?.type !== "navigate" || !isZendeskAgentUrl(item.actions[0].url) || !options.storageState)) {
        return `Use the general Zendesk Agent Workspace URL and complete Zendesk Account Sign-In before checking New (${instagramViewCheck.interaction === "comment" ? "Comment" : "DM"}).`;
    }
    if (usesEmail && !options.emailConfig) {
        return "Connect your test mailbox in Workbook → Connections → Email (SMTP / IMAP) before running email test cases.";
    }
    if (!options.allowRepeat && !ticketNavigation && !subjectFills.length && !usesEmail)
        return `Set QA_ALLOW_REPEAT=1 only after authorizing up to ${MAX_ATTEMPTS} total attempts in a test environment.`;
    if (usesBrowserNavigation && !origins.size)
        return "No approved browser origins configured (QA_ALLOWED_ORIGINS).";
    if (item.actions[0]?.type !== "navigate" && item.actions[0]?.type !== "sendEmail" && item.actions[0]?.type !== "dynamicWorkflow")
        return "A fresh browser context requires an explicit initial Navigate or Send email action; no URL is inferred from preconditions.";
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
export function errorKind(error: unknown): string {
    if (
        error instanceof ProcedureFieldError
        || error instanceof TopicSaveError
        || error instanceof TierCapacityError
        || error instanceof ProcedureSaveError
        || error instanceof TwoFactorTimeoutError
        || error instanceof TwoFactorCancelledError
        || error instanceof MissingZendeskOAuthError
        || error instanceof MissingZendeskAccountSessionError
        || error instanceof ZendeskAccountSessionExpiredError
        || error instanceof ZendeskApiAuthError
        || error instanceof SubmittedTicketLookupError
        || error instanceof ZendeskOAuthAccessError
        || error instanceof BrowserAccountSignInRequiredError
        || error instanceof MessengerThreadMismatchError
        || error instanceof InstagramCommentUnconfirmedError
        || error instanceof SocialFcrError
        || error instanceof ZendeskDmViewError
        || error instanceof ZendeskTicketActionError
    ) {
        return error.message;
    }
    const message = error instanceof Error ? error.message : "";
    if (message.startsWith(`${RENDERED_MESSAGE_VERSION}: `)) return message;
    if (/Multiple pages are not supported/i.test(message)) return "Multiple browser pages are not supported by the current adapter.";
    if (/strict mode violation|more than one element/i.test(message))
        return "Ambiguous locator (multiple matches).";
    if (/timeout|timed out/i.test(message))
        return "Operation timed out; review locator, page state or environment.";
    if (/outside the configured|unapproved|unauthorized/i.test(message))
        return "Navigation violated the approved-origin policy.";
    if (/target.*closed|browser.*closed|crash/i.test(message))
        return "Browser/page closed or crashed.";
    if (/net::|network/i.test(message))
        return "Browser network/navigation error.";
    return "Browser operation or setup failed; inspect locally in a secured development environment.";
}
class BrowserAccountSignInRequiredError extends Error {
    constructor(provider: BrowserAccountProvider) {
        const label = browserAccountProviders[provider].label;
        super(`${label} needs sign-in or verification. Reconnect ${label} in Connections and retry.`);
    }
}
class MessengerThreadMismatchError extends Error {
    constructor() { super("Messenger did not open the requested conversation. Check the direct conversation URL and the saved Facebook account."); }
}
async function waitForMessengerThread(page: Page, thread: string, timeout: number, checkPage: () => void, signal?: AbortSignal) {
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

const capturedTicketByAttempt = new WeakMap<AttemptResult, CapturedTicketContext>();

function needsBrowserPage(item: InstructionCase, options: RunnerOptions): boolean {
    return Boolean(options.caseValidation?.get(item.testCaseId)?.conversation)
        || item.actions.some(action => action.type !== "sendEmail" && action.type !== "waitForEmailReply")
        || item.assertions.some(assertion => assertion.type !== "emailReply");
}

export async function executeAttempt(
    browser: Browser | undefined,
    item: InstructionCase,
    attempt: AttemptNumber,
    options: RunnerOptions,
    progress?: (message: string) => void,
    extra?: TicketCaseHandoff & {
        reportSocialProgress?: (message: string) => Promise<void>;
        recordSocialRequesterName?: (name: string) => void;
        trackTicket?: boolean;
        initialApiCache?: ReadonlyMap<string, CachedApiResponse>;
        linkedAgentTicket?: { url: string; subject: string };
        instagramTicket?: LinkedInstagramTicket;
        instagramPostUrl?: string;
        linkedInstagramDmSentAfter?: number;
        linkedFcrReply?: InstagramFcrReply;
        recordFcrReply?: (record: InstagramFcrReply) => void;
        semanticCache?: Map<string, Awaited<ReturnType<SemanticEvaluator>>>;
        intentCache?: Map<string, IntentAlignmentResult>;
        emailSubmissions?: Map<string, {
            correlationId: string;
            status: "not_attempted" | "in_progress" | "confirmed" | "uncertain";
            subject: string;
            sentAtMs?: number;
        }>;
        runToken?: string;
        verifiedTopic?: string;
    },
): Promise<AttemptResult> {
    const result: AttemptResult = { ...identity(item), attempt, startedAt: new Date().toISOString(), finishedAt: "", status: "ERROR", actions: [], assertions: [], runtime: {}, errors: [] };
    let context: BrowserContext | undefined;
    let page: Page | undefined;
    const instagramTicket = extra?.instagramTicket;
    let detachSession: (() => Promise<void>) | undefined;
    let eventsOpen = false;
    const start = item.actions[0];
    const postIndex = start?.type === "navigate" && isInstagramPostUrl(start.url)
        ? item.actions.findIndex(action => action.type === "click" && /^post$/i.test(action.locator.name ?? action.locator.value))
        : -1;
    const commentFill = postIndex >= 0 ? item.actions.slice(0, postIndex).findLast(action => action.type === "fill") : undefined;
    const dmDraftIndex = start?.type === "navigate" && browserAccountProviderForCase(item.actions) === "instagram" && !isInstagramPostUrl(start.url)
        ? item.actions.findLastIndex(action => action.type === "fill")
        : -1;
    let postedComment: Locator | undefined;
    let matchedInstagramDmTicket: string | undefined;
    let socialFcrEvidence: { locator: Locator; value: string; field: string; center?: boolean }[] = [];
    const verifyClosure = item.actions.some(action => action.type === "verifyLinkedInstagramClosed");
    let blockedNavigation: { origin: string | null; signInRedirect: boolean } | undefined;
    let crashed = false;
    const validation = options.caseValidation?.get(item.testCaseId);
    const requiresBrowser = needsBrowserPage(item, options);
    const ticketNavigation = submittedTicketNavigation(item);
    const subjectFill = ticketSubjectFill(item);
    const submittedSubject = subjectFill ? subjectFill.value.replaceAll(TICKET_RUN_ID, `QA-${randomUUID()}`) : extra?.submission?.subject;
    const emailFill = subjectFill ? item.actions.find(action => action.type === "fill" &&
        /\be-?mail\b/i.test(`${action.locator.name ?? ""} ${action.locator.value}`) && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(action.value)) : undefined;
    const requesterEmail = emailFill?.type === "fill" ? emailFill.value : extra?.submission?.requesterEmail;
    let submittedTicket: Awaited<ReturnType<typeof findSubmittedZendeskTicket>> | undefined;
    let openedSubmittedTicket = false;
    let verifiedZendeskTicketId: number | undefined;
    let agentTicket = extra?.linkedAgentTicket;
const checksZendeskView = item.assertions.some(a => isTicketCheckAssertion(a) && a.field?.startsWith("view")) ||
        item.actions.some(action => action.type === "openInstagramDmInZendesk") ||
        (item.actions[0]?.type === "navigate" && isZendeskAgentUrl(item.actions[0].url) &&
        item.actions.slice(1).every(action => action.type === "click" || action.type === "waitFor") &&
        item.assertions.every(assertion => BROWSER_ASSERTIONS.has(assertion.type)) &&
        item.assertions.some(assertion => assertion.type === "url" && isZendeskAgentUrl(assertion.expected) &&
            new URL(assertion.expected).pathname.startsWith("/agent/filters/")));
    const ticketTracker =
        validation?.apiValidation?.enabled || extra?.trackTicket
            ? new TicketCaptureTracker(validation)
            : null;
    const origins = validation?.conversation ? options.conversationOrigins ?? options.origins : options.origins;
    const isDirectApiCase = isDirectZendeskApiCase(item);
    const usesZendeskAccountSession = requiresZendeskAccountSession(item);
    const explicitPrimaryIdentity = validation?.identity?.primary;
    const primaryIdentityAlias = normalizeIdentityAlias(explicitPrimaryIdentity);
    const primaryIdentityResolution = explicitPrimaryIdentity || usesZendeskAccountSession
        ? resolveAuthorizedIdentityState({
            requestedAlias: explicitPrimaryIdentity,
            expectedDomain: validation?.identity?.domain ?? null,
            expectedProjectId: options.dependencyScope?.projectId ?? null,
            expectedEnvironmentId: options.dependencyScope?.environmentId ?? null,
            identityStates: options.identityStates,
            defaultStorageState: options.storageState,
        })
        : null;
    // Prevent double login: direct API cases prefer an active Zendesk Account browser
    // session when available, or seamlessly fall back to a connected OAuth token without
    // forcing a second login. When both exist, use one cleanly to avoid header conflicts.
    const effectiveStorageState = primaryIdentityResolution?.ok
        ? primaryIdentityResolution.storageStatePath
        : (usesZendeskAccountSession ? options.storageState : undefined);
    const browserAccountProvider = browserAccountProviderForCase(item.actions);
    const browserAccountStorageState = browserAccountProvider ? options.browserAccountStorageStates?.[browserAccountProvider] : undefined;
    const effectiveOAuthToken = isDirectApiCase
        ? (effectiveStorageState ? undefined : options.zendeskOAuthToken)
        : options.zendeskOAuthToken;
    const runtimeSecrets = { zendeskOAuthToken: effectiveOAuthToken, managedEnvironment: options.managedEnvironment, signal: options.signal };
    const sensitiveValues = [...(options.evidenceSecrets ?? [])];
    const screenshotSecrets = [...sensitiveValues];
    if (effectiveOAuthToken) {
        sensitiveValues.push(effectiveOAuthToken);
        screenshotSecrets.push(effectiveOAuthToken);
    }
    if (options.emailConfig?.password) {
        sensitiveValues.push(options.emailConfig.password);
        screenshotSecrets.push(options.emailConfig.password);
    }
    if (options.environmentLogin) {
        sensitiveValues.push(options.environmentLogin.username, options.environmentLogin.password);
        screenshotSecrets.push(options.environmentLogin.password);
    }
    let usedEnvironmentLogin = false;
    for (const action of item.actions) {
        if (action.type === "fill" && typeof action.value === "string" && action.value.trim()) {
            const hint = `${action.description ?? ""} ${action.sourceStep ?? ""} ${JSON.stringify(action.locator ?? "")}`;
            if (/(?:password|passphrase|passwd|pwd|secret|token|otp|passcode|verification[\s_-]*code|\bpin\b|api.?key)/i.test(hint)) {
                screenshotSecrets.push(action.value);
                sensitiveValues.push(action.value);
            } else if (/username|e.?mail/i.test(hint)) {
                sensitiveValues.push(action.value);
            }
        }
    }
    const logCollector = new AttemptLogCollector(sensitiveValues);
    if (validation?.conversation) result.turns = planTurnResults(validation.conversation, sensitiveValues);
    let activeStepIndex: number | undefined;
    let suppliedTwoFactor = false;
    const twoFactorTimeoutMs = options.twoFactorTimeoutMs ?? DEFAULT_TWO_FACTOR_TIMEOUT_MS;
    const recordBlockedNavigation = (url: string | undefined) => {
        if (blockedNavigation) return;
        const origin = sanitizeOrigin(url);
        blockedNavigation = {
            origin: origin ? redactEvidenceValue(origin, sensitiveValues) : null,
            signInRedirect: Boolean(browserAccountProvider && url && isBrowserAccountSignInUrl(browserAccountProvider, url)),
        };
    };
    const isZendeskBackgroundFrame = (request: Request): boolean => {
        if (!page) return false;
        const isZendeskHub = /^https:\/\/www\.zndsk\.com\/hub\.html(?:[?#]|$)/.test(request.url());
        // A read-only view check uses the approved main page and excludes child-frame content from its evidence.
        if (!isZendeskHub && !checksZendeskView && !ticketNavigation && !agentTicket) return false;
        try {
            const frame = request.frame();
            return frame.page() === page && frame.parentFrame() !== null && isZendeskAgentUrl(page.url()) &&
                options.origins.has(sanitizeOrigin(page.url()) ?? "");
        } catch {
            return false;
        }
    };
    const checkPage = () => { options.signal?.throwIfAborted(); if (!page || page.isClosed() || crashed)
        throw new Error("Browser page closed or crashed."); if (blockedNavigation)
        throw new Error("Unauthorized navigation."); if (context!.pages().length !== 1)
        throw new Error("Multiple pages are not supported by v4 browser adapter."); assertApprovedUrl(page.url(), origins); };
    const openBrowserPage = async (storageState?: RunnerOptions["storageState"]) => {
        if (!browser) throw new Error("Chromium is required for this case.");
        const previous = instagramTicket?.session;
        const reusable = previous && !previous.page.isClosed() && instagramTicket?.url &&
            isMatchedInstagramTicket(previous.page.url(), instagramTicket.url) ? previous : undefined;
        if (previous && !reusable) await previous.context.close().catch(() => undefined);
        if (instagramTicket) delete instagramTicket.session;
        const nextContext = reusable?.context ?? await browser.newContext({ serviceWorkers: "block", ...(storageState ? { storageState } : {}) });
        const intercept = async (route: Route) => {
            const request = route.request();
            let isMainFrame = true;
            try {
                isMainFrame = request.frame().parentFrame() === null;
            } catch {
                isMainFrame = false;
            }
            if (request.isNavigationRequest()) {
                try {
                    assertApprovedUrl(request.url(), origins);
                }
                catch {
                    const blockedOrigin = sanitizeOrigin(request.url()) ?? "unknown origin";
                    if (isMainFrame) {
                        recordBlockedNavigation(request.url());
                        logCollector.push("error", "runner", `Blocked unapproved main-frame navigation (${blockedOrigin}).`, activeStepIndex);
                    } else if (!isZendeskBackgroundFrame(request)) {
                        logCollector.push("warn", "runner", `Aborted unapproved background iframe navigation (${blockedOrigin}).`, activeStepIndex);
                    }
                    await route.abort();
                    return;
                }
            }
            if (effectiveOAuthToken && request.isNavigationRequest() && isZendeskApiUrl(request.url())) {
                const headers = { ...request.headers(), authorization: `Bearer ${effectiveOAuthToken}` };
                if (options.managedEnvironment) {
                    // Keep the bearer header on the selected host's request, including when it redirects.
                    const response = await route.fetch({ headers, maxRedirects: 0 });
                    const location = response.headers().location;
                    if (location && response.status() >= 300 && response.status() < 400) {
                        let redirectUrl: string | undefined;
                        try {
                            redirectUrl = new URL(location, request.url()).href;
                            assertApprovedUrl(redirectUrl, origins);
                        } catch {
                            if (isMainFrame) {
                                recordBlockedNavigation(redirectUrl ?? request.url());
                            }
                            await route.abort();
                            return;
                        }
                    }
                    await route.fulfill({ response });
                } else {
                    await route.continue({ headers });
                }
                return;
            }
            if (!effectiveOAuthToken && !storageState && options.storageState && request.isNavigationRequest() && isZendeskApiUrl(request.url())) {
                // Help Center form case whose final step navigates to /api/v2/... while the user
                // is signed in via Zendesk Account Sign-In: Chromium strips manual `cookie` headers
                // in `route.continue()`, so fetch via Node with the saved session cookies and
                // fulfill the navigation response directly without polluting `/hc/` cookies.
                const host = (() => {
                    try {
                        return new URL(request.url()).hostname;
                    } catch {
                        return undefined;
                    }
                })();
                const { cookieHeader } = await readZendeskCookiesFromStorageState(options.storageState, host);
                if (cookieHeader) {
                    try {
                        const apiRes = await fetch(request.url(), {
                            method: request.method(),
                            headers: {
                                Accept: "application/json",
                                Cookie: cookieHeader,
                            },
                            redirect: "manual",
                            signal: AbortSignal.timeout(options.timeout),
                        });
                        const location = apiRes.headers.get("location");
                        if (location && apiRes.status >= 300 && apiRes.status < 400) {
                            let redirectUrl: string | undefined;
                            try {
                                redirectUrl = new URL(location, request.url()).href;
                                assertApprovedUrl(redirectUrl, options.origins);
                            } catch {
                                if (isMainFrame) recordBlockedNavigation(redirectUrl ?? request.url());
                                await route.abort();
                                return;
                            }
                        }
                        const body = Buffer.from(await apiRes.arrayBuffer());
                        await route.fulfill({
                            status: apiRes.status,
                            contentType: apiRes.headers.get("content-type") ?? "application/json; charset=utf-8",
                            body,
                        });
                        return;
                    } catch {
                        // Fall through to default route handling if Node fetch fails.
                    }
                }
            }
            await route.fallback();
        };
        await nextContext.route("**/*", intercept);
        await reusable?.detach();
        const nextPage = reusable?.page ?? await nextContext.newPage();
        eventsOpen = reusable?.eventsOpen ?? false;
        ticketTracker?.attachToPage(nextPage);
        const onCrash = () => {
            crashed = true;
            logCollector.push("error", "runner", "Browser page crashed.", activeStepIndex);
        };
        const onConsole = (msg: ConsoleMessage) => {
            const type = msg.type();
            if (type === "error" || type === "warning") {
                logCollector.push(type === "error" ? "error" : "warn", "console", msg.text(), activeStepIndex);
            }
        };
        const onPageError = (pageErr: Error) => {
            logCollector.push("error", "pageerror", pageErr instanceof Error ? pageErr.message : String(pageErr), activeStepIndex);
        };
        nextPage.on("crash", onCrash);
        nextPage.on("console", onConsole);
        nextPage.on("pageerror", onPageError);
        detachSession = async () => {
            nextPage.off("crash", onCrash);
            nextPage.off("console", onConsole);
            nextPage.off("pageerror", onPageError);
            await nextContext.unroute("**/*", intercept);
        };
        nextPage.setDefaultTimeout(options.timeout);
        nextPage.setDefaultNavigationTimeout(options.timeout);
        return { context: nextContext, page: nextPage };
    };
    try {
        if (explicitPrimaryIdentity && primaryIdentityResolution && !primaryIdentityResolution.ok) {
            result.runtime.authFailure = true;
            result.runtime.authProvider = "zendesk_account";
            result.runtime.authIdentity = primaryIdentityResolution.alias;
            throw new ZendeskAccountSessionExpiredError(primaryIdentityResolution.reason);
        }
        if (explicitPrimaryIdentity) {
            result.runtime.authIdentity = primaryIdentityAlias;
        }
        if (ticketNavigation && !effectiveStorageState) throw new MissingZendeskAccountSessionError();
        if (isDirectApiCase && !effectiveStorageState && !effectiveOAuthToken) throw new MissingZendeskAccountSessionError();
        if (usesZendeskAccountSession || isDirectApiCase || ticketNavigation) {
            result.runtime.authMode = effectiveStorageState ? "zendesk_account_session" : "zendesk_oauth";
        }
        if (ticketNavigation && !submittedSubject) throw new SubmittedTicketLookupError("Run the linked submission case in the same run before confirming its Zendesk ticket.");
        if (requiresBrowser) {
            ({ context, page } = await openBrowserPage(browserAccountProvider ? browserAccountStorageState : subjectFill ? undefined : effectiveStorageState));
        }
        const loginFlowDetected = caseInvolvesLogin(item);
        let handledLiveTwoFactorSignature: string | null = null;
        let messengerThread: string | undefined;
        let lastSentEmail: SentEmailRecord | undefined;
        let lastEmailReply: ReceivedEmailReply | undefined;
        const apiResponseCache = new Map<string, CachedApiResponse>(extra?.initialApiCache ?? []);
        let socialResult: Awaited<ReturnType<typeof runSocialTicket>> | undefined;
        let dynamicResult: Awaited<ReturnType<typeof runDynamicWorkflow>> | undefined;
        for (const [index, plannedAction] of item.actions.entries()) {
            const resolvedAction = resolveProcedureAction(item.testCaseId, plannedAction);
            const directTicket = instagramTicket?.url ?? (verifyClosure ? extra?.linkedFcrReply?.ticketUrl : undefined);
            const action = index === 0 && resolvedAction.type === "navigate" && directTicket
                ? { ...resolvedAction, url: directTicket }
                : resolvedAction;
            activeStepIndex = index;
            if (isMutatingMode(validation?.mutation?.mode) && action.type !== "navigate" && action.type !== "waitFor") {
                result.runtime.mutationAttempted = true;
            }
            try {
                options.signal?.throwIfAborted();
                if (action.type === "sendEmail") {
                    if (!options.emailConfig) throw new MissingEmailConnectionError();
                    const submissionKey = `${item.testCaseId}::${index}`;
                    const submissionStore = extra?.emailSubmissions;
                    let submission = submissionStore?.get(submissionKey);
                    if (!submission) {
                        const runPrefix = (options.dependencyScope?.runId ?? randomUUID()).replace(/[^a-zA-Z0-9]/g, "").slice(0, 6).toUpperCase() || "RUN";
                        const tokenSuffix = randomUUID().replace(/-/g, "").slice(0, 6).toUpperCase();
                        const correlationId = `QA-${runPrefix}-${tokenSuffix}`;
                        const correlatedSubject = action.subject.includes(correlationId)
                            ? action.subject
                            : `${action.subject} [${correlationId}]`;
                        submission = {
                            correlationId,
                            status: "not_attempted",
                            subject: correlatedSubject,
                        };
                        submissionStore?.set(submissionKey, submission);
                    }
                    result.runtime.emailCorrelationId = submission.correlationId;
                    if (submission.status === "confirmed" || submission.status === "uncertain") {
                        result.runtime.emailSubmissionState = submission.status;
                        result.actions.push({
                            index,
                            status: "PASS",
                            detail: `Action ${index + 1} (sendEmail) duplicate-send prevented (${submission.status}); reusing correlation "${submission.correlationId}" for ticket discovery.`,
                        });
                        continue;
                    }
                    submission.status = "in_progress";
                    result.runtime.emailSubmissionState = "in_progress";
                    progress?.(`Sending email via SMTP (${options.emailConfig.email}) to ${action.to} [${submission.correlationId}]...`);
                    let attemptedSend = false;
                    try {
                        lastSentEmail = await sendEmailViaSmtp(options.emailConfig, {
                            to: action.to,
                            subject: submission.subject,
                            body: action.body,
                            ...(options.allowedEmailRecipients !== undefined ? { allowedRecipientsCsv: options.allowedEmailRecipients } : {}),
                            onSendAttempt: () => {
                                attemptedSend = true;
                                result.runtime.emailSendAttempted = true;
                            },
                        });
                        submission.status = "confirmed";
                        submission.sentAtMs = lastSentEmail.sentAtMs;
                        result.runtime.emailSubmissionState = "confirmed";
                    } catch (sendErr) {
                        submission.status = attemptedSend ? "uncertain" : "not_attempted";
                        result.runtime.emailSubmissionState = submission.status;
                        throw sendErr;
                    }
                    result.actions.push({
                        index,
                        status: "PASS",
                        detail: `Action ${index + 1} (sendEmail) sent email to ${action.to} with subject "${submission.subject}".`,
                    });
                    continue;
                }
                if (action.type === "waitForEmailReply") {
                    if (!options.emailConfig) throw new MissingEmailConnectionError();
                    const matchSubject = action.subject || lastSentEmail?.subject || "";
                    const sentAfterMs = lastSentEmail?.sentAtMs ?? Date.parse(result.startedAt);
                    lastEmailReply = await waitForEmailReplyViaImap(options.emailConfig, {
                        subject: matchSubject,
                        sentAfterMs,
                        ...(action.timeoutMs !== undefined ? { timeoutMs: action.timeoutMs } : {}),
                        ...(options.signal ? { signal: options.signal } : {}),
                        ...(progress ? { progress } : {}),
                    });
                    result.actions.push({
                        index,
                        status: "PASS",
                        detail: `Action ${index + 1} (waitForEmailReply) received reply from ${lastEmailReply.from} ("${lastEmailReply.subject}").`,
                    });
                    continue;
                }
                if (!page || !context) throw new Error("Browser page closed or crashed.");
                if (instagramTicket?.url && isMatchedInstagramTicket(page.url(), instagramTicket.url)
                    && (index === 0 || action.type === "openInstagramDmInZendesk" || (eventsOpen && action.type === "openZendeskTicketEvents"))) {
                    checkPage();
                    if (action.type === "openInstagramDmInZendesk" && action.interaction !== "comment") {
                        matchedInstagramDmTicket = instagramTicket.url;
                    }
                    result.actions.push({ index, status: "PASS", detail: "Reused the matched Zendesk ticket from this run." });
                    continue;
                }
                if (messengerThread && action.type !== "navigate" && facebookMessengerThreadId(page.url()) !== messengerThread) {
                    throw new MessengerThreadMismatchError();
                }
                if (action.type === "socialTicket") {
                    const checks = item.assertions.filter(assertion => assertion.type === "socialCheck");
                    const preboundId = Number(action.data["ticket id"]);
                    if (Number.isSafeInteger(preboundId) && preboundId > 0) verifiedZendeskTicketId = preboundId;
                    progress?.("Checking the correlated Zendesk ticket and Facebook conversation.");
                    socialResult = await runSocialTicket(page, action, checks, options, async message => {
                        progress?.(message);
                        logCollector.push("info", "runner", message, index);
                        await extra?.reportSocialProgress?.(message);
                    });
                    result.runtime.submittedTicketId = socialResult.id;
                    if (socialResult.requesterName) extra?.recordSocialRequesterName?.(socialResult.requesterName);
                    if (isZendeskAgentUrl(page.url())) verifiedZendeskTicketId = socialResult.id;
                    result.actions.push({ index, status: "PASS", detail: "Matched Zendesk ticket #" + socialResult.id + "." });
                    continue;
                }
                if (action.type === "dynamicWorkflow") {
                    const checks = item.assertions.filter(assertion => assertion.type === "dynamicCheck");
                    const preboundId = Number(action.ticketId);
                    if (Number.isSafeInteger(preboundId) && preboundId > 0) verifiedZendeskTicketId = preboundId;
                    progress?.(action.description || "Running dynamic workflow.");
                    dynamicResult = await runDynamicWorkflow(page, action, checks, options, async message => {
                        progress?.(message);
                        logCollector.push("info", "runner", message, index);
                        await extra?.reportSocialProgress?.(message);
                    });
                    if (dynamicResult.id) {
                        result.runtime.submittedTicketId = dynamicResult.id;
                        if (isZendeskAgentUrl(page.url())) verifiedZendeskTicketId = dynamicResult.id;
                    }
                    if (dynamicResult.requesterName) extra?.recordSocialRequesterName?.(dynamicResult.requesterName);
                    result.actions.push({ index, status: "PASS", detail: dynamicResult.detail });
                    continue;
                }
                if (action === ticketNavigation && submittedSubject) {
                    if (subjectFill) {
                        await context.close();
                        ({ context, page } = await openBrowserPage(effectiveStorageState));
                    }
                    const target = new URL(action.url);
                    progress?.("Waiting for Zendesk to return the exact subject submitted in this run.");
                    submittedTicket = await findSubmittedZendeskTicket(page, target.origin, submittedSubject, {
                        origins: options.origins, timeout: Math.max(options.timeout, 60000),
                        oauthToken: effectiveOAuthToken, signal: options.signal,
                    });
                    result.runtime.submittedTicketId = submittedTicket.id;
                    const ticketUrl = action.url.replace(SUBMITTED_TICKET_ID, String(submittedTicket.id));
                    await runAction(page, { ...action, url: ticketUrl }, options.origins, options.timeout);
                    checkPage();
                    const current = new URL(page.url());
                    if (current.origin !== target.origin || current.pathname !== new URL(ticketUrl).pathname) {
                        throw new SubmittedTicketLookupError("Agent Workspace did not open the matched ticket URL. Verify the saved agent session and ticket access.");
                    }
                    openedSubmittedTicket = true;
                    agentTicket = { url: ticketUrl, subject: submittedSubject };
                    result.actions.push({ index, status: "PASS", detail: `Opened the submitted Zendesk ticket #${submittedTicket.id} in Agent Workspace.` });
                    continue;
                }
                if (action.type === "extract") {
                    const extracted = await extractSafeBrowserValue(page, action, options.timeout);
                    const bucket = (result.runtime.extractedValues && typeof result.runtime.extractedValues === "object"
                        ? result.runtime.extractedValues
                        : {}) as Record<string, string>;
                    bucket[action.outputName] = extracted;
                    result.runtime.extractedValues = bucket;
                    result.actions.push({
                        index,
                        status: "PASS",
                        detail: `Action ${index + 1} (extract) captured "${action.outputName}".`,
                    });
                    continue;
                }
                if (isExplicitTwoFactorAction(action)) {
                    const code = await requestTwoFactorCode({
                        interactionDirectory: options.interactionDirectory,
                        timeoutMs: twoFactorTimeoutMs,
                        testCaseId: item.testCaseId,
                        sourceSheet: item.sourceSheet,
                        sourceRow: item.sourceRow,
                        attempt,
                        pageUrl: validation ? new URL(page.url()).origin : page.url(),
                        prompt: action.description || "Enter the 2FA verification code to continue automation.",
                        signal: options.signal,
                        progress,
                    });
                    suppliedTwoFactor = true;
                    sensitiveValues.push(code);
                    screenshotSecrets.push(code);
                    if (action.type === "fill" || action.type === "select") {
                        await runAction(page, action, options.origins, options.timeout, {
                            ...runtimeSecrets,
                            overrideValue: code,
                        });
                    } else {
                        const detected = await detectLiveTwoFactorInput(page);
                        if (detected) {
                            await fillAndSubmitDetectedTwoFactor(page, detected, code, options.timeout);
                        } else {
                            await runAction(page, action, options.origins, options.timeout, runtimeSecrets);
                        }
                    }
                    handledLiveTwoFactorSignature = `${page.url()}::explicit`;
                    checkPage();
                    result.actions.push({ index, status: "PASS", detail: `Action ${index + 1} (${action.type}) completed after 2FA verification.` });
                    continue;
                }

                const loginField = action.type === "fill" ? environmentLoginField(action.value) : undefined;
                if (loginField) {
                    checkPage();
                    if (!options.environmentLogin) throw new Error("An environment login is required for this step.");
                    usedEnvironmentLogin = true;
                }
                ticketTracker?.recordAction(action);
                const urlBeforeAction = page.url();
                const maybeHandleLiveTwoFactor = async () => {
                    const detected = await detectLiveTwoFactorInput(page!);
                    const signature = detected ? `${page!.url()}::${detected.selector}` : null;
                    if (detected && signature && signature !== handledLiveTwoFactorSignature) {
                        const code = await requestTwoFactorCode({
                            interactionDirectory: options.interactionDirectory,
                            timeoutMs: twoFactorTimeoutMs,
                            testCaseId: item.testCaseId,
                            sourceSheet: item.sourceSheet,
                            sourceRow: item.sourceRow,
                            attempt,
                            pageUrl: validation ? new URL(page!.url()).origin : page!.url(),
                            prompt: detected.promptHint
                                ?? "A 2FA verification prompt was detected during login. Enter the verification code to continue.",
                            signal: options.signal,
                            progress,
                        });
                        suppliedTwoFactor = true;
                        sensitiveValues.push(code);
                        screenshotSecrets.push(code);
                        await fillAndSubmitDetectedTwoFactor(page!, detected, code, options.timeout);
                        handledLiveTwoFactorSignature = signature;
                        checkPage();
                    }
                };
                try {
                    const target = action.type === "navigate" && item.actions[index + 1]?.type === "socialTicket"
                        ? { ...action, url: facebookMessagesUrl(action.url, origins) }
                        : action;
                    if (index === postIndex && start?.type === "navigate") {
                        if (commentFill?.type !== "fill" || !commentFill.value.trim()) throw new InstagramCommentUnconfirmedError();
                        if (!isInstagramPostUrl(page.url()) || new URL(start.url).pathname.replace(/\/$/, "") !== new URL(page.url()).pathname.replace(/\/$/, "")) {
                            throw new ZendeskDmViewError("Instagram did not open the intended post. Verify the post URL and saved Instagram sign-in.");
                        }
                        result.runtime.instagramCommentAttempted = true;
                    }
                    if (dmDraftIndex >= 0 && index > dmDraftIndex && result.runtime.instagramDmSentAfter === undefined
                        && ((action.type === "press" && action.key === "Enter")
                            || (action.type === "click" && /^(?:send|send message)$/i.test(action.locator.name ?? action.locator.value)))) {
                        result.runtime.instagramDmSentAfter = Date.now();
                    }
                    if (action.type === "submitInstagramFcrReply") {
                        const source = item.actions.find(step => step.type === "openInstagramDmInZendesk" && step.interaction === "comment");
                        if (!instagramTicket?.url || source?.type !== "openInstagramDmInZendesk" || !extra?.instagramPostUrl || !extra.recordFcrReply) {
                            throw new SocialFcrError("The public reply requires a confirmed Instagram comment ticket from this run.");
                        }
                        const reply = await submitInstagramFcrReply(page, instagramTicket.url, action.macro, options.timeout, () => {
                            result.runtime.instagramFcrReplyAttempted = true;
                        }, () => {
                            result.runtime.instagramFcrMacroAttempted = true;
                        }, options.signal, action.ticketFields);
                        socialFcrEvidence = [{ locator: locateInstagramTicketMessage(page, reply, "comment"), value: reply, field: "public Instagram reply" }];
                        extra.recordFcrReply({ ticketUrl: instagramTicket.url, postUrl: extra.instagramPostUrl, comment: source.message, reply });
                    } else if (action.type === "verifyLinkedInstagramReply") {
                        if (!extra?.linkedFcrReply) throw new SocialFcrError("The linked public reply has not been confirmed yet.");
                        const evidence = await verifyInstagramFcrReply(page, extra.linkedFcrReply, options.timeout, options.signal);
                        socialFcrEvidence = [{ locator: evidence.reply, value: extra.linkedFcrReply.reply, field: "received reply", center: true }];
                    } else if (action.type === "verifyLinkedInstagramClosed") {
                        if (!extra?.linkedFcrReply) throw new SocialFcrError("The linked public reply has not been confirmed yet.");
                        const status = await verifyClosedZendeskTicket(page, extra.linkedFcrReply.ticketUrl, options.timeout);
                        socialFcrEvidence = [{ locator: status, value: await status.innerText({ timeout: options.timeout }), field: "Closed status" }];
                    } else await runAction(page, target, options.origins, options.timeout, {
                        ...runtimeSecrets,
                        zendeskOAuthToken: effectiveOAuthToken,
                        ...(loginField ? { overrideValue: options.environmentLogin?.[loginField] } : {}),
                    });
                    await restoreProcedureName(page, item.actions[index - 1], action, options.timeout);
                    if (extra?.verifiedTopic && action === item.actions.at(-1)) {
                        await page.waitForURL(url => url.origin === new URL(ticketUrl).origin
                            && /^\/agent\/tickets\/[1-9]\d*\/?$/.test(url.pathname),
                            { timeout: options.timeout, waitUntil: "domcontentloaded" });
                        result.runtime.submittedTicketId = Number(new URL(page.url()).pathname.split("/")[3]);
                    }
                } catch (navError) {
                    // During login/2FA flows, an in-flight auth redirect can interrupt an immediate
                    // page.goto() with ERR_ABORTED / navigation interrupted. Wait for the redirect
                    // (and any 2FA challenge) to settle, then retry the navigation once cleanly.
                    const navMsg = navError instanceof Error ? navError.message : "";
                    if (
                        loginFlowDetected
                        && action.type === "navigate"
                        && /ERR_ABORTED|interrupted by another navigation/i.test(navMsg)
                    ) {
                        await page.waitForLoadState("domcontentloaded", { timeout: Math.min(options.timeout, 5000) }).catch(() => undefined);
                        await page.waitForTimeout(800).catch(() => undefined);
                        checkPage();
                        await maybeHandleLiveTwoFactor();
                        await runAction(page, action, options.origins, options.timeout, {
                            ...runtimeSecrets,
                            zendeskOAuthToken: effectiveOAuthToken,
                            ...(loginField ? { overrideValue: options.environmentLogin?.[loginField] } : {}),
                        });
                    } else {
                        throw navError;
                    }
                }
                checkPage();
                if (index === postIndex && commentFill?.type === "fill") {
                    postedComment = await waitForPostedInstagramComment(
                        page, resolveLocator(page, commentFill.locator), commentFill.value, options.timeout, options.signal,
                    );
                    result.runtime.instagramCommentPublished = true;
                }
                if (action.type === "openInstagramDmInZendesk") {
                    const current = new URL(page.url());
                    const id = zendeskTicketId(current);
                    if (id) {
                        const ticketUrl = new URL(`/agent/tickets/${id}`, current.origin).href;
                        if (instagramTicket) instagramTicket.url = ticketUrl;
                        if (action.interaction !== "comment") matchedInstagramDmTicket = ticketUrl;
                    }
                }
                if (action.type === "openZendeskTicketEvents") eventsOpen = true;
                if (usesZendeskAccountSession && effectiveStorageState && (
                    isZendeskSignInRedirectUrl(page.url()) ||
                    (isZendeskHost(page.url()) && await page.locator('#user_email, input[type="password"]').first().isVisible().catch(() => false))
                )) {
                    result.runtime.authFailure = true;
                    result.runtime.authProvider = "zendesk_account";
                    result.runtime.authIdentity = primaryIdentityAlias;
                    throw new ZendeskAccountSessionExpiredError();
                }
                const requestedThread = action.type === "navigate" ? facebookMessengerThreadId(action.url) : undefined;
                const nextSocialAction = item.actions[index + 1];
                if (requestedThread && browserAccountStorageState && nextSocialAction?.type === "socialTicket"
                    && nextSocialAction.operation === "Send Messenger message") {
                    await waitForMessengerThread(page, requestedThread, options.timeout, checkPage, options.signal);
                    checkPage();
                } else if (browserAccountProvider && browserAccountStorageState && (
                    isBrowserAccountSignInUrl(browserAccountProvider, page.url()) ||
                    (browserAccountProviderForUrl(page.url()) === browserAccountProvider && await page.locator('input[type="password"]').first().isVisible())
                )) throw new BrowserAccountSignInRequiredError(browserAccountProvider);
                if (action.type === "navigate") {
                    messengerThread = requestedThread;
                    if (messengerThread && facebookMessengerThreadId(page.url()) !== messengerThread) {
                        throw new MessengerThreadMismatchError();
                    }
                }
                if (action.type === "navigate" && isZendeskApiUrl(action.url)) {
                    const preText = await page.locator("pre").first().textContent({ timeout: 2000 }).catch(() => null);
                    if (preText) {
                        const trimmed = preText.trim();
                        try {
                            JSON.parse(trimmed);
                            const entry: CachedApiResponse = {
                                url: action.url,
                                status: 200,
                                bodyText: trimmed,
                            };
                            apiResponseCache.set(action.url, entry);
                            if (page.url() !== action.url) {
                                apiResponseCache.set(page.url(), entry);
                            }
                        } catch {
                            // Not valid JSON; let external assertions fetch live status/body via page.request.
                        }
                    }
                }
                const nextAction = item.actions[index + 1];
                const nextIsExplicitTwoFactor = nextAction ? isExplicitTwoFactorAction(nextAction) : false;
                if (
                    loginFlowDetected
                    && !nextIsExplicitTwoFactor
                    && (action.type === "click" || action.type === "press" || action.type === "navigate")
                ) {
                    const submittedFromLoginPage = (action.type === "click" || action.type === "press") && isExplicitLoginUrl(urlBeforeAction);
                    if (submittedFromLoginPage) {
                        // Wait for the login POST to redirect away from /access/normal (to either
                        // a 2FA challenge or the authenticated app) before inspecting the DOM.
                        await page
                            .waitForURL((url) => url.toString() !== urlBeforeAction, { timeout: Math.min(options.timeout, 8000) })
                            .catch(() => undefined);
                    }
                    if (action.type === "click" || action.type === "press") {
                        await page.waitForLoadState("domcontentloaded", { timeout: Math.min(options.timeout, 3000) }).catch(() => undefined);
                        await page.waitForTimeout(700).catch(() => undefined);
                    }
                    await maybeHandleLiveTwoFactor();
                    if (submittedFromLoginPage && nextAction?.type === "navigate" && isExplicitLoginUrl(page.url())) {
                        await page
                            .waitForURL((url) => !isExplicitLoginUrl(url.toString()), { timeout: Math.min(options.timeout, 10000) })
                            .catch(() => undefined);
                        await page.waitForLoadState("domcontentloaded", { timeout: Math.min(options.timeout, 3000) }).catch(() => undefined);
                        checkPage();
                        await maybeHandleLiveTwoFactor();
                    }
                }
                result.actions.push({ index, status: "PASS", detail: `Action ${index + 1} (${action.type}) completed.` });
            }
            catch (error) {
                const eventField = action.type === "scroll"
                    ? action.sourceStep?.trim().replace(/^\d+[.)]\s+/, "").match(scrollZendeskEventStep)?.[1]
                    : undefined;
                if (eventField && matchedInstagramDmTicket && eventsOpen && page && !page.isClosed()
                    && isMatchedInstagramTicket(page.url(), matchedInstagramDmTicket)
                    && error instanceof Error && error.name === "TimeoutError"
                    && !await resolveLocator(page, zendeskEventField(eventField)).filter({ visible: true }).first().isVisible()
                    && await resolveLocator(page, zendeskEventField("Brand"))
                        .or(resolveLocator(page, zendeskEventField("Requester")))
                        .or(resolveLocator(page, zendeskEventField("Form"))).filter({ visible: true }).first().isVisible()) {
                    const id = zendeskTicketId(new URL(matchedInstagramDmTicket));
                    error = new ZendeskDmViewError(`Zendesk Events did not expose the "${eventField}" field on verified ticket #${id}. Check the sandbox's ticket routing and event configuration.`);
                }
                if (error instanceof TwoFactorTimeoutError || error instanceof TwoFactorCancelledError) {
                    logCollector.push("error", "runner", `Action ${index + 1} (${action.type}): ${error.message}`, index);
                    result.actions.push({ index, status: "FAIL", detail: `Action ${index + 1} (${action.type}): ${error.message}` });
                    throw error;
                }
                let kind = browserAccountProvider && blockedNavigation?.signInRedirect
                    ? errorKind(new BrowserAccountSignInRequiredError(browserAccountProvider))
                    : errorKind(error);
                if (checksZendeskView && (action.type === "click" || action.type === "waitFor") &&
                    error instanceof Error && error.name === "TimeoutError" && page && !page.isClosed()) {
                    const currentUrl = page.url();
                    if (!effectiveStorageState) kind += " The worker did not load a saved Zendesk sign-in session.";
                    if (!isZendeskAgentUrl(currentUrl) || !options.origins.has(sanitizeOrigin(currentUrl) ?? "")) {
                        kind += " The browser was outside the approved Zendesk Agent Workspace at timeout.";
                    } else {
                        const target = action.type === "click" ? "click locator" : "wait locator";
                        const matches = await resolveLocator(page, action.locator).count().catch(() => null);
                        if (matches === 0) kind += ` The browser was on an Agent Workspace URL, but no element matched the ${target} at timeout.`;
                        if (matches === 1) kind += ` The ${target} matched one element, but the action did not complete.`;
                        if (matches !== null && matches > 1) kind += ` Multiple elements matched the ${target} at timeout.`;
                        const viewsLink = await page.getByRole("link", { name: "Views", exact: true }).filter({ visible: true }).count().catch(() => null);
                        const viewsButton = await page.getByRole("button", { name: "Views", exact: true }).filter({ visible: true }).count().catch(() => null);
                        if (viewsLink || viewsButton) kind += ` Visible controls named Views at timeout: ${viewsLink ?? 0} link(s), ${viewsButton ?? 0} button(s).`;
                    }
                }
                if (
                    usesZendeskAccountSession
                    && effectiveStorageState
                    && !(error instanceof ZendeskAccountSessionExpiredError)
                    && page
                    && !page.isClosed()
                    && !crashed
                    && (
                        isZendeskSignInRedirectUrl(page.url())
                        || (isZendeskHost(page.url()) && await page.locator('#user_email, input[type="password"]').first().isVisible().catch(() => false))
                    )
                ) {
                    const authError = new ZendeskAccountSessionExpiredError();
                    result.runtime.authFailure = true;
                    result.runtime.authProvider = "zendesk_account";
                    result.runtime.authIdentity = primaryIdentityAlias;
                    logCollector.push("error", "runner", `Action ${index + 1} (${action.type}): ${authError.message}`, index);
                    result.actions.push({ index, status: "ERROR", detail: `Action ${index + 1} (${action.type}): ${authError.message}` });
                    throw authError;
                }
                logCollector.push("error", "runner", `Action ${index + 1} (${action.type}): ${kind}`, index);
                result.actions.push({ index, status: "ERROR", detail: `Action ${index + 1} (${action.type}): ${kind}` });
                throw error;
            }
        }
        if (page && validation && suppliedTwoFactor && await detectLiveTwoFactorInput(page)) {
            const verificationDeadline = Date.now() + Math.min(options.assertionTimeout, 3000);
            while (await detectLiveTwoFactorInput(page) && Date.now() < verificationDeadline) {
                await new Promise<void>(resolve => setTimeout(resolve, 150));
                checkPage();
            }
            if (await detectLiveTwoFactorInput(page)) {
                result.runtime.twoFactorFailed = true;
                result.errors.push("The verification challenge remained open after submitting the code.");
                return result;
            }
        }
        if (page && validation?.conversation && result.turns) {
            const conversationTrace = await runBrowserConversation(page, validation.conversation, result.turns, {
                replyTimeout: options.assertionTimeout,
                sensitiveValues,
                checkPage,
                semantic: options.semantic,
                ...(options.intentAlignmentEvaluator ? { intentAlignmentEvaluator: options.intentAlignmentEvaluator } : {}),
                allowedOrigins: origins,
                ...(options.nluCaptureSources ? { nluCaptureSources: options.nluCaptureSources } : {}),
                ...(options.now ? { now: options.now } : {}),
                ...(options.handoverEvidence ? { handoverEvidence: options.handoverEvidence } : {}),
                ...(extra?.semanticCache ? { semanticCache: extra.semanticCache } : {}),
                ...(extra?.intentCache ? { intentCache: extra.intentCache } : {}),
            });
            if (conversationTrace) {
                result.conversationTrace = conversationTrace;
                const traceLevel = conversationTrace.terminatedReason === "branch_error" || conversationTrace.terminatedReason === "loop_limit"
                    ? "error"
                    : conversationTrace.terminatedReason === "turn_error"
                        ? "warn"
                        : "info";
                const pathSummary = conversationTrace.executedTurnIds.length > 0
                    ? conversationTrace.executedTurnIds.join(" -> ")
                    : "none";
                logCollector.push(
                    traceLevel,
                    "runner",
                    `Conversation path: ${pathSummary} (${conversationTrace.executedTurnCount}/${conversationTrace.maxExecutedTurns} turns, terminated: ${conversationTrace.terminatedReason}).`,
                );
                if (conversationTrace.initialGreetingValidation) {
                    const igv = conversationTrace.initialGreetingValidation;
                    const igvLevel = igv.status === "FAIL"
                        ? "error"
                        : igv.status === "REVIEW" || igv.status === "UNAVAILABLE"
                            ? "warn"
                            : "info";
                    logCollector.push(
                        igvLevel,
                        "runner",
                        redactEvidenceValue(`Initial greeting ${formatTurnBehaviorSummary(igv)}`, sensitiveValues),
                    );
                }
            }
            for (const turn of result.turns) {
                if (turn.status === "NOT_RUN") continue;
                const detail = `Turn ${turn.number}. ${turn.explanation}`;
                const status = turn.status === "REVIEW" ? "ERROR" : turn.status;
                result.assertions.push({ index: turn.number - 1, status, detail, evidence: detail, validation: {
                    method: turn.method,
                    expected: turn.expected.join("\n"),
                    observed: turn.actual ?? "",
                    explanation: turn.explanation,
                    ...(turn.score !== undefined ? { score: turn.score } : {}),
                    ...(turn.matchedAnswer ? { matchedAnswer: turn.matchedAnswer } : {}),
                    ...(turn.thresholdBand ? { thresholdBand: turn.thresholdBand } : {}),
                    ...(turn.appliedThresholds ? { appliedThresholds: turn.appliedThresholds } : {}),
                    ...(turn.modelVersion ? { modelVersion: turn.modelVersion } : {}),
                } });
                if (status !== "PASS") logCollector.push(status === "ERROR" ? "warn" : "error", "runner", detail, turn.number - 1);
                if (turn.nluValidation) {
                    const level = turn.nluValidation.status === "FAIL"
                        ? "error"
                        : turn.nluValidation.status === "UNAVAILABLE"
                            ? "warn"
                            : "info";
                    logCollector.push(level, "runner", `Turn ${turn.number} ${formatTurnNluSummary(turn.nluValidation)}`, turn.number - 1);
                }
                if (turn.branchDecision) {
                    logCollector.push(
                        turn.branchDecision.ambiguous ? "warn" : "info",
                        "runner",
                        `Turn ${turn.number} ${formatTurnBranchSummary(turn.branchDecision)}`,
                        turn.number - 1,
                    );
                }
                if (turn.contextValidation) {
                    const level = turn.contextValidation.status === "FAIL"
                        ? "error"
                        : turn.contextValidation.status === "REVIEW"
                            ? "warn"
                            : "info";
                    logCollector.push(
                        level,
                        "runner",
                        `Turn ${turn.number} ${formatTurnContextSummary(turn.contextValidation)}`,
                        turn.number - 1,
                    );
                }
                if (turn.behaviorValidation) {
                    const level = turn.behaviorValidation.status === "FAIL"
                        ? "error"
                        : turn.behaviorValidation.status === "REVIEW" || turn.behaviorValidation.status === "UNAVAILABLE"
                            ? "warn"
                            : "info";
                    logCollector.push(
                        level,
                        "runner",
                        redactEvidenceValue(`Turn ${turn.number} ${formatTurnBehaviorSummary(turn.behaviorValidation)}`, sensitiveValues),
                        turn.number - 1,
                    );
                }
                if (turn.intentAlignment && turn.intentAlignment.decision !== "not_applicable") {
                    const level = turn.intentAlignment.controlsVerdict && turn.intentAlignment.decision === "misaligned"
                        ? "error"
                        : turn.intentAlignment.decision === "misaligned"
                            || turn.intentAlignment.decision === "uncertain"
                            || turn.intentAlignment.decision === "unavailable"
                            ? "warn"
                            : "info";
                    logCollector.push(
                        level,
                        "runner",
                        redactEvidenceValue(`Turn ${turn.number} ${formatTurnIntentAlignmentSummary(turn.intentAlignment)}`, sensitiveValues),
                        turn.number - 1,
                    );
                }
            }
            const decisiveTurn = result.turns.find(turn => turn.status === "ERROR")
                ?? result.turns.find(turn => turn.status === "FAIL")
                ?? result.turns.find(turn => turn.status === "REVIEW");
            result.status = decisiveTurn ? decisiveTurn.status === "FAIL" ? "FAIL" : "ERROR" : "PASS";
            if (decisiveTurn) {
                const reason = `Turn ${decisiveTurn.number}. ${decisiveTurn.explanation}`;
                result.failureReason = reason;
                if (result.status === "ERROR") result.errors.push(reason);
                if (decisiveTurn.status === "REVIEW") {
                    result.runtime.reviewRequired = true;
                    if (decisiveTurn.needsReviewBand === true) {
                        result.runtime.needsReview = true;
                    }
                }
            }
            const igv = conversationTrace?.initialGreetingValidation;
            if (igv) {
                const hasErrorTurn = result.turns.some(turn => turn.status === "ERROR");
                const hasFailTurn = result.turns.some(turn => turn.status === "FAIL");
                const igvReason = redactEvidenceValue(`Initial greeting. ${formatTurnBehaviorSummary(igv)}`, sensitiveValues);
                if (igv.hardFailure && !hasErrorTurn) {
                    result.status = "FAIL";
                    if (!result.failureReason) {
                        result.failureReason = igvReason;
                    }
                } else if (igv.requiresReview && !hasErrorTurn && !hasFailTurn) {
                    result.status = "ERROR";
                    result.runtime.reviewRequired = true;
                    result.errors.push(igvReason);
                    if (!result.failureReason) {
                        result.failureReason = igvReason;
                    }
                }
            }
            return result;
        }
        let agentReadiness: Awaited<ReturnType<typeof verifySubmittedZendeskSubject>> | undefined;
        for (const [index, assertion] of item.assertions.entries()) {
            activeStepIndex = index;
            try {
                if (assertion.type === "socialCheck") {
                    const outcome = socialResult?.outcomes[index];
                    if (!outcome) throw new Error("Missing social ticket evidence.");
                    result.assertions.push({ index, status: outcome.passed ? "PASS" : "FAIL", detail: outcome.detail, evidence: outcome.detail });
                    continue;
                }
                if (assertion.type === "dynamicCheck") {
                    const outcome = dynamicResult?.outcomes[index];
                    if (!outcome) throw new Error("Missing dynamic workflow check evidence.");
                    if (!outcome.passed) {
                        logCollector.push("error", "runner", `Assertion ${index + 1} (dynamicCheck:${assertion.kind}): ${outcome.detail}`, index);
                    }
                    result.assertions.push({ index, status: outcome.passed ? "PASS" : "FAIL", detail: outcome.detail, evidence: outcome.detail });
                    continue;
                }
                if (assertion.type === "emailReply") {
                    const outcome = evaluateEmailReplyAssertion(lastEmailReply, assertion, sensitiveValues);
                    if (!outcome.passed) {
                        logCollector.push("error", "runner", `Assertion ${index + 1} (emailReply): ${outcome.detail}`, index);
                    }
                    result.assertions.push({
                        index,
                        status: outcome.passed ? "PASS" : "FAIL",
                        detail: `Assertion ${index + 1} (emailReply): ${outcome.detail}`,
                        evidence: outcome.detail,
                        ...(outcome.structured ? { validation: outcome.structured } : {}),
                    });
                    continue;
                }
                checkPage();
                if (!page) throw new Error("Browser page closed or crashed.");
                if (assertion.type === "external" && assertion.resource === instagramTicketCreatedResource) {
                    const current = new URL(page.url());
                    const id = zendeskTicketId(current);
                    const sentAfter = extra?.linkedInstagramDmSentAfter;
                    if (!id || !matchedInstagramDmTicket || !isMatchedInstagramTicket(current.href, matchedInstagramDmTicket) || sentAfter === undefined) {
                        throw new ZendeskDmViewError("The creation check needs a confirmed DM from its linked sender and the matched Zendesk ticket.");
                    }
                    const outcome = await verifyTicketCreatedSince(await zendeskClient(page, current.origin, options, true), id, sentAfter);
                    result.assertions.push({ index, status: outcome.passed ? "PASS" : "FAIL", detail: outcome.detail, evidence: outcome.detail });
                    if (!outcome.passed) result.runtime.instagramExistingTicket = true;
                    continue;
                }
                const agentUiAssertion = agentTicket?.subject && "locator" in assertion && BROWSER_ASSERTIONS.has(assertion.type);
                if (agentTicket && agentUiAssertion && !agentReadiness) {
                    progress?.("Waiting for the submitted ticket details to render in Zendesk Agent Workspace.");
                    agentReadiness = await verifySubmittedZendeskSubject(page, agentTicket, 10_000, options.signal);
                    checkPage();
                }
                const checksSubmittedSubject = agentUiAssertion && assertion.type === "visible" && assertion.locator.strategy === "text" &&
                    (assertion.locator.value === SUBMITTED_TICKET_SUBJECT || assertion.locator.value === agentTicket?.subject);
                const ticketCheckId = isTicketCheckAssertion(assertion)
                    ? Number(assertion.correlation?.match(/^ticket:([1-9]\d*)$/)?.[1])
                    : undefined;
                if (ticketCheckId && Number.isSafeInteger(ticketCheckId) && ticketCheckId > 0) {
                    verifiedZendeskTicketId = ticketCheckId;
                }
                const outcome = isTicketCheckAssertion(assertion)
                    ? await runTicketCheck(page, assertion, options, item.actions)
                    : agentUiAssertion && agentReadiness && (!agentReadiness.passed || checksSubmittedSubject)
                    ? agentReadiness
                    : submittedTicket && isZendeskExternalAssertion(assertion) && assertion.resource === SUBMITTED_TICKET_RESOURCE
                    ? evaluateZendeskApiPayload(assertion, 200, JSON.stringify({ ticket: submittedTicket }), sensitiveValues)
                    : submittedTicket && assertion.type === "url" && assertion.expected.includes(SUBMITTED_TICKET_ID)
                    ? await runAssertion(page, { ...assertion, expected: assertion.expected.replaceAll(SUBMITTED_TICKET_ID, String(submittedTicket.id)) }, options.assertionTimeout)
                    : isSupportedZendeskExternalAssertion(assertion, item.actions, options.origins)
                    ? await runZendeskExternalAssertion({
                        page,
                        assertion,
                        actions: item.actions,
                        origins: options.origins,
                        timeout: options.assertionTimeout,
                        responseCache: apiResponseCache,
                        oauthToken: effectiveOAuthToken,
                        sensitiveValues,
                    })
                    : await runAssertion(page, assertion, options.assertionTimeout, options.captureText, validation ? {
                        method: validation.assertionMethods[String(index + 1)]
                            ?? (
                                validation.method === "exact"
                                && (assertion.type === "url" || assertion.type === "text")
                                && assertion.match === "contains"
                                    ? "contains"
                                    : validation.method
                            ),
                        sensitiveValues,
                        semantic: options.semantic,
                    } : undefined);
                checkPage();
                if (!outcome.passed || outcome.reviewRequired) {
                    logCollector.push(outcome.reviewRequired ? "warn" : "error", "runner", `Assertion ${index + 1} (${assertion.type}): ${outcome.detail}`, index);
                }
                result.assertions.push({ index, status: outcome.reviewRequired ? "ERROR" : outcome.passed ? "PASS" : "FAIL", detail: `Assertion ${index + 1} (${assertion.type}): ${outcome.detail}`, evidence: outcome.detail, ...(outcome.structured ? { validation: outcome.structured } : {}) });
                if (outcome.reviewRequired) {
                    result.runtime.reviewRequired = true;
                    if (outcome.needsReview === true) {
                        result.runtime.needsReview = true;
                    }
                    result.errors.push(outcome.detail);
                    return result;
                }
            }
            catch (error) {
                const kind = errorKind(error);
                logCollector.push("error", "runner", `Assertion ${index + 1} (${assertion.type}): ${kind}`, index);
                result.assertions.push({ index, status: "ERROR", detail: `Assertion ${index + 1} (${assertion.type}): ${kind}` });
                throw error;
            }
        }
        if (!result.assertions.some(a => a.status === "FAIL") && validation?.asyncVerification) {
            const baseAsyncCfg = extra?.verifiedTopic
                ? { ...validation.asyncVerification, expectedState: extra.verifiedTopic, match: "exact" as const,
                    terminalSuccessStates: [], correlationInput: undefined }
                : item.actions.length === 1 && item.actions[0]?.type === "sendEmail"
                ? resolveEmailTopicCheck(validation.expected, validation.asyncVerification) ?? validation.asyncVerification
                : validation.asyncVerification;
            const asyncCfg = extra?.runToken
                ? { ...baseAsyncCfg, expectedState: baseAsyncCfg.expectedState.replaceAll(TICKET_RUN_ID, extra.runToken) }
                : baseAsyncCfg;
            const extractedMap = (result.runtime.extractedValues && typeof result.runtime.extractedValues === "object"
                ? result.runtime.extractedValues
                : {}) as Record<string, string>;
            const currentPageUrl = page && !page.isClosed() ? page.url() : "";
            const urlTicketId = currentPageUrl.match(/\/agent\/tickets\/(\d+)(?:[/?#]|$)/i)?.[1] ?? null;
            const correlationId = (asyncCfg.correlationInput && extractedMap[asyncCfg.correlationInput])
                ?? (typeof result.runtime.submittedTicketId === "number" ? String(result.runtime.submittedTicketId) : null)
                ?? (typeof result.runtime.emailCorrelationId === "string" ? result.runtime.emailCorrelationId : null)
                ?? urlTicketId
                ?? (typeof result.runtime.fixtureId === "string" ? result.runtime.fixtureId : null)
                ?? asyncCfg.correlationInput
                ?? null;
            const asyncOutcome = await runAsyncVerification({
                config: asyncCfg,
                matchTopicLeaf: Boolean(extra?.verifiedTopic),
                registry: options.asyncAdapters,
                projectId: options.dependencyScope?.projectId ?? "default",
                environmentId: options.dependencyScope?.environmentId ?? null,
                runId: options.dependencyScope?.runId ?? "run",
                correlationId,
                sensitiveValues,
                signal: options.signal,
            });
            result.runtime.asyncVerification = asyncOutcome.evidence;
            if (asyncOutcome.observedValue !== null) {
                result.runtime.asyncObservedState = asyncOutcome.observedValue;
                if (asyncCfg.publishOutputAs) {
                    const bucket = (result.runtime.extractedValues && typeof result.runtime.extractedValues === "object"
                        ? result.runtime.extractedValues
                        : {}) as Record<string, string>;
                    bucket[asyncCfg.publishOutputAs] = asyncOutcome.observedValue;
                    result.runtime.extractedValues = bucket;
                }
            }
            if (asyncOutcome.authFailure) {
                result.runtime.authFailure = true;
                result.runtime.authProvider = "zendesk_account";
                throw new ZendeskAccountSessionExpiredError(asyncOutcome.evidence.detail);
            }
            const asyncIdx = result.assertions.length;
            result.assertions.push({
                index: asyncIdx,
                status: asyncOutcome.reviewRequired ? "ERROR" : asyncOutcome.passed ? "PASS" : "FAIL",
                detail: `Async verification (${asyncCfg.source}/${asyncCfg.target}): ${asyncOutcome.evidence.detail}`,
                evidence: asyncOutcome.evidence.detail,
            });
            if (asyncOutcome.reviewRequired) {
                result.runtime.reviewRequired = true;
                result.errors.push(asyncOutcome.evidence.detail);
                return result;
            }
        }
        if (!result.assertions.some(a => a.status === "FAIL") && page && validation?.semanticEvaluation?.enabled) {
            const semCfg = validation.semanticEvaluation;
            const capturedText = await captureBoundedSemanticText(page, semCfg.locator, semCfg.maxCaptureChars, options.assertionTimeout);
            const semEvidence = await evaluateBrowserContentHybrid({
                config: semCfg,
                capturedText,
                semanticEvaluator: options.semantic,
                sensitiveValues,
            });
            result.runtime.semanticEvaluation = semEvidence;
            const semIdx = result.assertions.length;
            const semStatus = semEvidence.reviewRequired ? "ERROR" : semEvidence.verdict === "PASS" ? "PASS" : "FAIL";
            result.assertions.push({
                index: semIdx,
                status: semStatus,
                detail: `Semantic evaluation (${semCfg.method}): ${semEvidence.reason}`,
                evidence: semEvidence.reason,
                validation: {
                    method: semCfg.method === "hybrid" ? "semantic" : semCfg.method,
                    expected: semEvidence.expected,
                    observed: semEvidence.observed,
                    explanation: semEvidence.reason,
                    ...(semEvidence.score !== undefined ? { score: semEvidence.score } : {}),
                    ...(semEvidence.thresholdBand ? { thresholdBand: semEvidence.thresholdBand } : {}),
                    ...(semEvidence.appliedThresholds ? { appliedThresholds: semEvidence.appliedThresholds } : {}),
                    ...(semEvidence.modelVersion ? { modelVersion: semEvidence.modelVersion } : {}),
                },
            });
            if (semEvidence.reviewRequired) {
                result.runtime.reviewRequired = true;
                if (semEvidence.needsReview) result.runtime.needsReview = true;
                result.errors.push(semEvidence.reason);
                return result;
            }
        }
        if (!result.assertions.some(a => a.status === "FAIL") && validation?.identity?.observerCheck && validation?.identity?.observer) {
            const observerAlias = normalizeIdentityAlias(validation.identity.observer);
            const observerResolution = resolveAuthorizedIdentityState({
                requestedAlias: validation.identity.observer,
                expectedDomain: validation.identity.domain ?? null,
                expectedProjectId: options.dependencyScope?.projectId ?? null,
                expectedEnvironmentId: options.dependencyScope?.environmentId ?? null,
                identityStates: options.identityStates,
            });
            if (!observerResolution.ok) {
                result.runtime.authFailure = true;
                result.runtime.authProvider = "zendesk_account";
                result.runtime.authIdentity = observerResolution.alias;
                throw new ZendeskAccountSessionExpiredError(observerResolution.reason);
            }
            if (!browser) {
                throw new Error("Chromium is required for observer visibility verification.");
            }
            const observerCheckWithToken = extra?.runToken
                ? {
                    ...validation.identity.observerCheck,
                    locator: {
                        ...validation.identity.observerCheck.locator,
                        value: validation.identity.observerCheck.locator.value.replaceAll(TICKET_RUN_ID, extra.runToken),
                        ...(validation.identity.observerCheck.locator.name !== undefined
                            ? { name: validation.identity.observerCheck.locator.name.replaceAll(TICKET_RUN_ID, extra.runToken) }
                            : {}),
                    },
                }
                : validation.identity.observerCheck;
            const observerOutcome = await executeObserverVisibilityCheck({
                browser,
                observerAlias,
                storageStatePath: observerResolution.storageStatePath,
                check: observerCheckWithToken,
                origins,
                timeout: options.assertionTimeout,
                signal: options.signal,
            });
            result.runtime.observerVerification = {
                observerAlias,
                classification: observerOutcome.classification,
                passed: observerOutcome.passed,
            };
            if (observerOutcome.authFailure) {
                result.runtime.authFailure = true;
                result.runtime.authProvider = "zendesk_account";
                result.runtime.authIdentity = observerAlias;
                throw new ZendeskAccountSessionExpiredError(observerOutcome.detail);
            }
            const observerIdx = result.assertions.length;
            result.assertions.push({
                index: observerIdx,
                status: observerOutcome.passed ? "PASS" : "FAIL",
                detail: `Observer (${observerAlias}): ${observerOutcome.detail}`,
                evidence: observerOutcome.detail,
            });
            if (!observerOutcome.passed) {
                logCollector.push("error", "runner", `Observer (${observerAlias}): ${observerOutcome.detail}`, observerIdx);
            }
        }
        result.status = result.assertions.some(a => a.status === "FAIL") ? "FAIL" : "PASS";
        if (result.status === "FAIL") {
            result.failureReason = extractAttemptFailureReason(result);
        }
    }
    catch (error) {
        if (error instanceof TwoFactorTimeoutError || error instanceof TwoFactorCancelledError) {
            result.status = validation ? "ERROR" : "FAIL";
            result.runtime.twoFactorFailed = true;
            result.errors.push(error.message);
            result.failureReason = error.message;
        } else {
            const reason = errorKind(error);
            const transient = isTransientError(error, reason);
            result.status = "ERROR";
            result.errors.push(reason);
            result.failureReason = extractAttemptFailureReason(result);
            if (transient) {
                result.transientError = true;
                result.runtime.transientError = true;
            }
        }
    }
    finally {
        let screenshot: Awaited<ReturnType<typeof capturePage>> | undefined;
        if (page && !page.isClosed() && !crashed) {
            const origin = sanitizeOrigin(page.url());
            if (origin) result.pageOrigin = origin;
        }
        const isSubmissionOnly = Boolean(subjectFill && !ticketNavigation);
        if (options.screenshotDirectory && requiresBrowser && (!isSubmissionOnly || result.status === "PASS") && (!ticketNavigation || openedSubmittedTicket)) {
            try {
                // Never capture an unapproved page or a closed/crashed browser.
                checkPage();
                if (verifyClosure && extra?.linkedFcrReply && socialFcrEvidence.length > 0) {
                    // The Closed badge renders before the conversation on a reopened ticket.
                    await waitForClosedZendeskConversation(page!, extra.linkedFcrReply.reply, options.timeout).catch(() => {
                        throw new ScreenshotWithheld("Screenshot withheld: the closed Zendesk ticket's conversation did not finish loading.");
                    });
                    checkPage();
                }
                screenshot = await captureWithScreenshotRetry(page!, options.timeout, async (timeout) => {
                    checkPage();
                    if (postIndex >= 0 && (!postedComment || !(await postedComment.isVisible()))) {
                        throw new ScreenshotWithheld("Screenshot withheld: Instagram did not display a confirmed posted comment.");
                    }
                    if (usedEnvironmentLogin) throw new ScreenshotWithheld("Screenshot withheld for an environment login.");
                    if ((validation && suppliedTwoFactor) || await detectLiveTwoFactorInput(page!)) {
                        throw new ScreenshotWithheld("Screenshot withheld for a verification challenge.");
                    }
                    const checkedValues: { locator: Locator; field: string; value: string; center?: boolean }[] = result.assertions.flatMap(outcome => {
                        const assertion = item.assertions[outcome.index];
                        if (outcome.status !== "PASS" || assertion?.type !== "visible") return [];
                        const match = assertion.sourceStep?.trim().match(zendeskEventExpectation);
                        return match ? [{
                            locator: resolveLocator(page!, assertion.locator),
                            field: match[1]!,
                            value: JSON.parse(match[2]!) as string,
                        }] : [];
                    });
                    checkedValues.push(...socialFcrEvidence);
                    const compareChannel = item.assertions.find((assertion, index) =>
                        assertion.type === "text" && zendeskChannelExpectation.test(assertion.sourceStep?.trim() ?? "") &&
                        result.assertions.some(outcome => outcome.index === index && ["PASS", "FAIL"].includes(outcome.status)),
                    );
                    if (compareChannel?.type === "text") {
                        const locator = resolveLocator(page!, compareChannel.locator).filter({ visible: true });
                        if (await locator.count() === 1) {
                            checkedValues.push({ locator, field: "ticket channel", value: await locator.innerText({ timeout }) });
                        }
                    }
                    if (postedComment && commentFill?.type === "fill") {
                        checkedValues.push({ locator: postedComment, field: "posted comment", value: commentFill.value });
                    } else if (checkedValues.length === 0 && !eventsOpen) {
                        const lookup = item.actions.findIndex(action => action.type === "openInstagramDmInZendesk");
                        const match = item.actions[lookup];
                        if (match?.type === "openInstagramDmInZendesk" && result.actions.some(action => action.index === lookup && action.status === "PASS")) {
                            const locator = match.interaction === "comment"
                                ? locateInstagramTicketMessage(page!, match.message, "comment")
                                : matchedInstagramDmTicket && isMatchedInstagramTicket(page!.url(), matchedInstagramDmTicket)
                                    ? await findInstagramDmInConversation(page!, match.message, Math.min(timeout, 2000), options.signal)
                                    : undefined;
                            if (locator && await locator.isVisible()) {
                                checkedValues.push({
                                    locator,
                                    field: match.interaction === "comment" ? "matched comment" : "matched DM",
                                    value: await locator.innerText({ timeout }),
                                    center: true,
                                });
                            } else if (match.interaction !== "comment" && matchedInstagramDmTicket
                                && isMatchedInstagramTicket(page!.url(), matchedInstagramDmTicket)) {
                                result.screenshotIssue = "Screenshot captured. The matched DM was no longer visible for highlighting.";
                            }
                        }
                    }
                    if (checkedValues.length > 0) {
                        const capture = await captureCheckedValues(page!, timeout, screenshotSecrets, checkedValues);
                        if (capture.missingHighlights.length) {
                            result.screenshotIssue = `Screenshot captured. Could not highlight ${capture.missingHighlights.join(", ")}.`;
                        }
                        return capture;
                    }
                    if (openedSubmittedTicket && submittedTicket) {
                        const requesterId = submittedTicket.requester_id;
                        const capture = await captureZendeskUatPage(page!, timeout, {
                            id: submittedTicket.id,
                            ...(typeof requesterId === "number" && Number.isSafeInteger(requesterId) && requesterId > 0 ? { requesterId } : {}),
                            ...(requesterEmail ? { requesterEmail } : {}),
                        }, screenshotSecrets);
                        if (capture.missingHighlights.length) {
                            result.screenshotIssue = `Screenshot captured. Could not locate a visible box target for ${capture.missingHighlights.join(" and ")}.`;
                            logCollector.push("warn", "runner", result.screenshotIssue, activeStepIndex);
                        }
                        return capture;
                    }
                    if (verifiedZendeskTicketId && isZendeskAgentUrl(page!.url())) {
                        return captureZendeskTicketHighlight(page!, timeout, verifiedZendeskTicketId, screenshotSecrets);
                    }
                    return isSubmissionOnly
                        ? captureZendeskUatPage(page!, timeout, undefined, screenshotSecrets)
                        : capturePage(page!, timeout, screenshotSecrets);
                }, options.signal);
                checkPage();
            } catch (error) {
                screenshot = undefined;
                result.screenshotIssue = error instanceof ScreenshotWithheld ? error.message
                    : !page ? "Screenshot unavailable: the browser page was never opened."
                        : page.isClosed() || crashed ? "Screenshot unavailable: the browser page closed or crashed."
                            : blockedNavigation ? `Screenshot withheld: the page navigation was blocked${blockedNavigation.origin ? ` (${blockedNavigation.origin})` : ""}.`
                                : options.signal?.aborted ? "Screenshot unavailable: execution was cancelled."
                                    : errorKind(error).startsWith("Operation timed out") ? "Screenshot unavailable: capture timed out."
                                        : "Screenshot unavailable: browser evidence could not be captured.";
                logCollector.push("warn", "runner", result.screenshotIssue, activeStepIndex);
            }
        }
        if (ticketTracker) {
            const captured = await ticketTracker.finalizeFromPage(page);
            capturedTicketByAttempt.set(result, captured);
        }
        if (context) {
            if (
                result.status === "PASS"
                && usesZendeskAccountSession
                && effectiveStorageState
                && result.runtime.authFailure !== true
                && page
                && !page.isClosed()
                && !crashed
                && !isZendeskSignInRedirectUrl(page.url())
            ) {
                await context.storageState({ path: effectiveStorageState }).catch(() => undefined);
            }
            if (instagramTicket?.url && page && detachSession && !page.isClosed() && !crashed && !blockedNavigation
                && !options.signal?.aborted && result.runtime.authFailure !== true
                && isMatchedInstagramTicket(page.url(), instagramTicket.url)) {
                instagramTicket.session = { context, page, detach: detachSession, eventsOpen };
            } else try {
                await context.close();
            }
            catch {
                result.status = "ERROR";
                result.errors.push("Browser context cleanup failed.");
                logCollector.push("error", "runner", "Browser context cleanup failed.");
            }
        }
        if (screenshot && options.screenshotDirectory) {
            try { result.screenshot = await saveScreenshot(options.screenshotDirectory, result, screenshot.bytes, screenshot.maskedCategories); }
            catch {
                result.screenshotIssue = "Screenshot could not be saved.";
                logCollector.push("warn", "runner", result.screenshotIssue, activeStepIndex);
            }
        }
        const logSnapshot = logCollector.snapshot();
        if (logSnapshot.logs.length > 0) {
            result.logs = logSnapshot.logs;
            if (logSnapshot.logsTruncated > 0) result.logsTruncated = logSnapshot.logsTruncated;
        }
        result.finishedAt = new Date().toISOString();
    }
    if (result.status === "PASS" && subjectFill && !ticketNavigation && submittedSubject) extra?.recordSubmission?.({ subject: submittedSubject, requesterEmail });
    return result;
}
export async function runBrowserCases(items: readonly InstructionCase[], options: RunnerOptions, progress: (message: string) => void = () => { }): Promise<CaseResult[]> {
    assertUniqueCaseIds(items);
    const runToken = generateQaRunId();
    const dependencies = options.caseValidation && items.some(item => options.caseValidation?.get(item.testCaseId)?.dependencies !== undefined)
        ? createDependencyRun(items, options.caseValidation, options.dependencyScope, runToken, options.origins, options.signal)
        : undefined;
    const hasMutatingCases = Boolean(
        options.caseValidation && items.some(item => isMutatingMode(options.caseValidation?.get(item.testCaseId)?.mutation?.mode)),
    );
    const mutationLedger = hasMutatingCases
        ? createMutationLedger({
            projectId: options.dependencyScope?.projectId ?? "default",
            environmentId: options.dependencyScope?.environmentId ?? null,
            runId: options.dependencyScope?.runId ?? runToken,
            runToken,
        })
        : undefined;
    const results: CaseResult[] = [];
    const blockedLoginGroups = new Set<string>();
    let invalidZendeskSession = false;
    const invalidIdentities = new Set<string>();
    const producers = new Map<string, InstructionCase | null>();
    for (const item of items) {
        if (ticketSubjectFill(item) && !submittedTicketNavigation(item)) {
            const id = item.testCaseId.trim().toLowerCase();
            producers.set(id, producers.has(id) ? null : item);
        }
    }
    const submissionFor = (item: InstructionCase) => {
        const caseId = options.ticketSubmissionCases?.get(sourceKey(item));
        return caseId ? producers.get(caseId.trim().toLowerCase()) ?? undefined : undefined;
    };
    const runOrder = new Set<InstructionCase>();
    for (const item of items) {
        const submission = submissionFor(item);
        if (submission) runOrder.add(submission);
        runOrder.add(item);
    }
    const submittedRequests = new Map<InstructionCase, TicketSubmission>();
    let browser: Browser | undefined;
    let launchFailed = false;
    const ensureBrowser = async (): Promise<Browser | undefined> => {
        if (browser && !browser.isConnected()) {
            await browser.close().catch(() => { });
            browser = undefined;
            launchFailed = false;
        }
        if (!browser && !launchFailed) {
            try {
                const { chromium } = await import("playwright");

                if (process.env.VERCEL === "1") {
                    const { default: serverlessChromium } =
                        await import("@sparticuz/chromium");

                    browser = await chromium.launch({
                        args: serverlessChromium.args,
                        executablePath: await serverlessChromium.executablePath(),
                        headless: true,
                        timeout: options.timeout
                    });
                } else {
                    browser = await chromium.launch({
                        headless: options.headless,
                        timeout: Math.max(options.timeout, 15000)
                    });
                }
            }
            catch {
                launchFailed = true;
            }
        }
        return browser;
    };

    let closingBrowser: Promise<void> | undefined;
    const closeBrowserOnAbort = () => {
        closingBrowser = browser?.close().catch(() => undefined);
    };
    options.signal?.addEventListener("abort", closeBrowserOnAbort, { once: true });
    try {
        options.signal?.throwIfAborted();
        const orderedItems = dependencies?.ordered ?? orderCasesBySubmissionDependency(items, options.caseValidation, options.instagramSendCases);
        const runToken = generateQaRunId();
        const instagramTickets = new Map<string, LinkedInstagramTicket>();
        const fcrReplies = new Map<string, InstagramFcrReply>();
        const referencedSubmissionIds = new Set<string>();
        for (const candidate of orderedItems) {
            const dep = parseSubmissionCaseDependency(
                options.caseValidation?.get(candidate.testCaseId),
                candidate,
            );
            if (dep) referencedSubmissionIds.add(dep.trim().toLowerCase());
        }
        const submissionResults = new Map<string, LinkedSubmissionRecord>();
        const verifiedTickets = new Map<string, { id: number; origin: string }>();
        const dynamicTickets = new Map<string, { id: number; requesterName?: string }>();
        const socialResults = new Map<string, {
            action: Extract<InstructionCase["actions"][number], { type: "socialTicket" }>;
            id?: number;
            requesterName?: string;
        }>();
        const completedTestCaseIds: string[] = [];
        const markCaseCompleted = (testCaseId: string) => {
            if (!completedTestCaseIds.includes(testCaseId)) {
                completedTestCaseIds.push(testCaseId);
            }
        };
        const liveCounts = () => {
            let passedCases = 0;
            let failedCases = 0;
            let reviewCases = 0;
            for (const entry of results) {
                const outcome = qaOutcome(entry);
                if (outcome === "PASS") passedCases += 1;
                else if (outcome === "NEEDS_REVIEW" || outcome === "FLAKY") reviewCases += 1;
                else if (outcome === "FAIL" || outcome === "ERROR" || outcome === "BLOCKED") failedCases += 1;
            }
            return { passedCases, failedCases, reviewCases };
        };

        for (const [caseIdx, item] of orderedItems.entries()) {
            options.signal?.throwIfAborted();
            const firstNavAction = item.actions.find(a => a.type === "navigate");
            const caseOrigin = sanitizeOrigin(firstNavAction?.type === "navigate" ? firstNavAction.url : undefined)
                ?? [...options.origins][0]
                ?? null;
            const caseMetadata: TargetEnvironmentMetadata = {
                environment: options.targetEnvironment ?? null,
                applicationBuild: options.targetBuild ?? null,
                targetOrigin: caseOrigin,
            };
            const caseContent = options.caseValidation?.get(item.testCaseId);
            const caseExpected = caseContent?.expected ?? null;
            const evidenceContext = { expectedOutput: caseExpected, metadata: caseMetadata, sensitiveValues: options.evidenceSecrets ?? [] };
            const caseNumber = caseIdx + 1;
            const totalCases = orderedItems.length;
            const basePercent = totalCases > 0 ? 38 + Math.round((caseIdx / totalCases) * 50) : 60;
            const loginGroup = caseContent?.loginGroup;
            const isReferencedSubmission = referencedSubmissionIds.has(item.testCaseId.trim().toLowerCase());
            const submissionDep = parseSubmissionCaseDependency(caseContent, item);
            const attachApiValidation = async (target: CaseResult, captured: CapturedTicketContext | null) => {
                if (!caseContent?.apiValidation?.enabled) return target;
                const apiResult = await runOptionalCaseApiValidation({
                    caseContent,
                    caseResult: target,
                    captured,
                    zendeskOAuthToken: options.zendeskOAuthToken,
                    storageStatePath: options.storageState,
                    envSubdomain: options.zendeskSubdomain,
                    sensitiveValues: options.evidenceSecrets ?? [],
                });
                if (apiResult) {
                    target.apiValidation = apiResult;
                }
                return target;
            };
            try {
                const inputs = dependencies?.resolve(item);
                if (inputs && "error" in inputs) {
                    results.push(blocked(item, "PREFLIGHT_BLOCKED", inputs.error, evidenceContext));
                    markCaseCompleted(item.testCaseId);
                    continue;
                }
                let linkedInstagramComment: string | undefined;
                let reusableInstagramTicket: LinkedInstagramTicket | undefined;
                let instagramPostUrl: string | undefined;
                let linkedInstagramDmSentAfter: number | undefined;
                let linkedFcrReply: InstagramFcrReply | undefined;
                let completedFcrReply: InstagramFcrReply | undefined;
                const instagramCheck = item.actions.find(action => action.type === "openInstagramDmInZendesk");
                const fcrSubmission = item.actions.find(action => action.type === "submitInstagramFcrReply");
                const replyCheck = item.actions.find(action => action.type === "verifyLinkedInstagramReply" || action.type === "verifyLinkedInstagramClosed");
                if (replyCheck) {
                    const linkedCases = orderedItems.filter(candidate => candidate.testCaseId.trim().toLowerCase() === replyCheck.replyCaseId.trim().toLowerCase());
                    const linked = linkedCases[0];
                    linkedFcrReply = linkedCases.length === 1 && linked ? fcrReplies.get(sourceKey(linked)) : undefined;
                    if (!linkedFcrReply) {
                        results.push(blocked(item, "PREFLIGHT_BLOCKED", `The linked Zendesk reply case "${replyCheck.replyCaseId}" must confirm the public reply in this run first.`, evidenceContext));
                        markCaseCompleted(item.testCaseId);
                        continue;
                    }
                }
                const declaredSendId = options.instagramSendCases?.get(sourceKey(item))?.trim().toLowerCase();
                if (declaredSendId && declaredSendId !== instagramCheck?.sendCaseId.trim().toLowerCase()) {
                    results.push(blocked(item, "PREFLIGHT_BLOCKED", "Prepare the Zendesk verification case again with the step to open the matching Instagram ticket in Zendesk Views.", evidenceContext));
                    markCaseCompleted(item.testCaseId);
                    continue;
                }
                if (loginGroup && blockedLoginGroups.has(loginGroup)) {
                    results.push(await attachApiValidation(blocked(item, "PREFLIGHT_BLOCKED", `This case depends on a login that did not complete (${loginGroup}).`, evidenceContext), null));
                    markCaseCompleted(item.testCaseId);
                    continue;
                }
                const requiredIdentityAliases = [
                    ...(caseContent?.identity?.primary ? [normalizeIdentityAlias(caseContent.identity.primary)] : []),
                    ...(caseContent?.identity?.observer ? [normalizeIdentityAlias(caseContent.identity.observer)] : []),
                ];
                const blockedIdentity = requiredIdentityAliases.find((alias) => invalidIdentities.has(alias));
                if (blockedIdentity) {
                    results.push(await attachApiValidation(blocked(item, "PREFLIGHT_BLOCKED", `Authentication Required: Authorized identity "${blockedIdentity}" failed authentication earlier in this run. Reconnect "${blockedIdentity}" in Connections.`, evidenceContext), null));
                    markCaseCompleted(item.testCaseId);
                    continue;
                }
                if (invalidZendeskSession && !caseContent?.identity?.primary && requiresZendeskAccountSession(item)) {
                    results.push(await attachApiValidation(blocked(item, "PREFLIGHT_BLOCKED", new ZendeskAccountSessionExpiredError().message, evidenceContext), null));
                    markCaseCompleted(item.testCaseId);
                    continue;
                }
                let verifiedTopic: string | undefined;
                if (isTopicTicket(item)) {
                    const creation = results.find(r => r.testCaseId === "REG-S5-007" && (r.status === "PASS" || r.status === "FLAKY"));
                    const extracted = creation?.attempts.at(-1)?.runtime.extractedValues as Record<string, unknown> | undefined;
                    const name = extracted?.createdTopicName;
                    if (typeof name !== "string" || !name.trim() || caseContent?.asyncVerification?.source !== "zendesk_classification"
                        || caseContent.asyncVerification.expectedField !== "assigned_topic") {
                        results.push(blocked(item, "PREFLIGHT_BLOCKED", "Run REG-S5-007 first in this selection to verify the topic before submitting a ticket for classification.", evidenceContext));
                        markCaseCompleted(item.testCaseId);
                        continue;
                    }
                    verifiedTopic = name;
                }
                const reason = preflight(item, options);
                if (reason) {
                    results.push(await attachApiValidation(blocked(item, "PREFLIGHT_BLOCKED", reason, evidenceContext), null));
                    markCaseCompleted(item.testCaseId);
                    continue;
                }
                if (instagramCheck) {
                    const sendId = instagramCheck.sendCaseId.trim().toLowerCase();
                    const matchingCases = orderedItems.filter(candidate => candidate.testCaseId.trim().toLowerCase() === sendId);
                    const sendCase = matchingCases[0];
                    const interaction = instagramCheck.interaction === "comment" ? "post comment" : "DM";
                    if (matchingCases.length !== 1 || !sendCase || sendCase === item) {
                        results.push(blocked(item, "PREFLIGHT_BLOCKED", `Select exactly one Instagram ${interaction} sender with Test Case ID "${instagramCheck.sendCaseId}" in the same run. Use the sender ID shown in Workbench.`, evidenceContext));
                        markCaseCompleted(item.testCaseId);
                        continue;
                    }
                    const sendStart = sendCase.actions[0];
                    const isPost = sendStart?.type === "navigate" && isInstagramPostUrl(sendStart.url);
                    if (isPost && instagramCheck.interaction === "comment") {
                        instagramPostUrl = sendStart.url;
                        const comments = sendCase.actions.filter(action => action.type === "fill" && /\{\{\s*QA_RUN_ID\s*\}\}/i.test(action.value));
                        if (comments.length === 1 && comments[0]?.type === "fill") linkedInstagramComment = comments[0].value;
                    }
                    const sendResult = results.find(result => sourceKey(result) === sourceKey(sendCase)
                        && result.disposition === "EXECUTED" && ["PASS", "FLAKY"].includes(result.status));
                    const sent = browserAccountProviderForCase(sendCase.actions) === "instagram"
                        && (instagramCheck.interaction === "comment" ? isPost : !isPost)
                        && (isPost
                            ? linkedInstagramComment !== undefined
                            : sendCase.actions.some(action => action.type === "fill" && action.value === instagramCheck.message))
                        && sendResult && (!isPost || sendResult.attempts.some(attempt => attempt.status === "PASS" && attempt.runtime.instagramCommentPublished === true));
                    if (!sent) {
                        const messageRequirement = instagramCheck.interaction === "comment" ? "one comment containing {{QA_RUN_ID}}" : "the same Message text";
                        results.push(blocked(item, "PREFLIGHT_BLOCKED", `The linked Instagram ${interaction} case "${sendCase.testCaseId}" must pass with ${messageRequirement} before checking Zendesk Views.`, evidenceContext));
                        markCaseCompleted(item.testCaseId);
                        continue;
                    }
                    if (!isPost) {
                        const recordedSend = sendResult.attempts.find(attempt => typeof attempt.runtime.instagramDmSentAfter === "number")?.runtime.instagramDmSentAfter;
                        if (typeof recordedSend === "number") linkedInstagramDmSentAfter = recordedSend;
                        else if (item.assertions.some(assertion => assertion.type === "external" && assertion.resource === instagramTicketCreatedResource)) {
                            results.push(blocked(item, "PREFLIGHT_BLOCKED",
                                "The linked sender did not record when it sent the DM. Use a Send action or press Enter after filling the message, then run both cases together.", evidenceContext));
                            markCaseCompleted(item.testCaseId);
                            continue;
                        }
                    }
                    if (firstNavAction?.type === "navigate" && !caseContent?.conversation && !loginGroup
                        && item.actions[1] === instagramCheck
                        && item.actions.slice(2).every(action => action.type === "openZendeskTicketEvents" || action.type === "scroll"
                            || (isPost && (action.type === "applyZendeskMacro" || action.type === "submitZendeskTicket" || action.type === "submitInstagramFcrReply")))) {
                        const key = JSON.stringify([sourceKey(sendCase), new URL(firstNavAction.url).origin,
                            isPost ? "comment" : instagramCheck.viewPath ?? []]);
                        reusableInstagramTicket = instagramTickets.get(key) ?? {};
                        instagramTickets.set(key, reusableInstagramTicket);
                    }
                    if (isPost && !reusableInstagramTicket?.url) {
                        const detail = "Waiting 10 seconds for the Instagram comment to create a Zendesk ticket...";
                        progress(`${item.sourceSheet}:${item.sourceRow} ${detail}`);
                        await writeWorkflowProgress(options.interactionDirectory, {
                            phase: "execution",
                            phaseLabel: "Waiting for Zendesk Ticket",
                            detail,
                            percent: basePercent,
                            currentCaseIndex: caseNumber,
                            totalCases,
                            currentTestCaseId: item.testCaseId,
                            completedTestCaseIds: [...completedTestCaseIds],
                            ...liveCounts(),
                        });
                        await delay(10_000, undefined, { signal: options.signal });
                    }
                }
                const boundItem = linkedInstagramComment === undefined ? item : bindLinkedInstagramComment(item, linkedInstagramComment);
                let runnableItem = substituteRuntimeTokensInCase(boundItem, { runId: runToken });
                const ticketSource = ticketCheckSource(item);
                if (ticketSource) {
                    const linked = verifiedTickets.get(ticketSource.toLowerCase());
                    const nav = runnableItem.actions[0];
                    if (!linked || nav?.type !== "navigate" || new URL(nav.url).origin !== linked.origin) {
                        const ticketSourceLower = ticketSource.toLowerCase();
                        const included = items.some(entry => entry.testCaseId.toLowerCase() === ticketSourceLower)
                            || Boolean(options.selectedCaseIds?.has(ticketSourceLower));
                        const reason = !included
                            ? "Select the ticket creation case " + ticketSource + " in the same run."
                            : "Case " + ticketSource + " did not pass with a verified ticket for this Zendesk account.";
                        results.push(blocked(item, "PREFLIGHT_BLOCKED", reason, evidenceContext));
                        markCaseCompleted(item.testCaseId);
                        continue;
                    }
                    runnableItem = { ...runnableItem, assertions: runnableItem.assertions.map(assertion =>
                        isTicketCheckAssertion(assertion) ? { ...assertion, correlation: "ticket:" + linked.id } : assertion) };
                    progress("Using verified Zendesk ticket #" + linked.id + " from " + ticketSource + ".");
                }
                const socialSource = socialLink(item, items);
                if (socialSource) {
                    const linked = socialResults.get(socialSource.toLowerCase());
                    const bound = linked?.id ? bindSocialTicket(runnableItem, linked.action, linked.id, linked.requesterName) : undefined;
                    if (!bound) {
                        const socialSourceLower = socialSource.toLowerCase();
                        const included = items.some(entry => entry.testCaseId.toLowerCase() === socialSourceLower)
                            || Boolean(options.selectedCaseIds?.has(socialSourceLower));
                        const reason = !included
                            ? "Select the ticket creation case " + socialSource + " in the same run."
                            : !linked?.id
                                ? "Ticket creation case " + socialSource + " did not pass with a verified Zendesk ticket."
                                : "The message, platform or Zendesk search differs from " + socialSource + ". Update the linked setup.";
                        results.push(blocked(item, "PREFLIGHT_BLOCKED", reason, evidenceContext));
                        markCaseCompleted(item.testCaseId);
                        continue;
                    }
                    runnableItem = bound;
                    progress("Using verified Zendesk ticket #" + linked!.id + " from " + socialSource + ".");
                }
                const dynamicSource = dynamicLink(runnableItem);
                if (dynamicSource) {
                    const sourceKeyLower = dynamicSource.toLowerCase();
                    const dynRecord = dynamicTickets.get(sourceKeyLower);
                    const socialRecord = socialResults.get(sourceKeyLower);
                    const linkedId = dynRecord?.id
                        ?? verifiedTickets.get(sourceKeyLower)?.id
                        ?? socialRecord?.id;
                    const linkedRequesterName = dynRecord?.requesterName ?? socialRecord?.requesterName;
                    const bound = linkedId ? bindDynamicTicket(runnableItem, linkedId, linkedRequesterName) : undefined;
                    if (!bound) {
                        const included = items.some(entry => entry.testCaseId.toLowerCase() === sourceKeyLower)
                            || Boolean(options.selectedCaseIds?.has(sourceKeyLower));
                        const reason = !included
                            ? "Select the ticket creation case " + dynamicSource + " in the same run."
                            : "Ticket creation case " + dynamicSource + " did not pass with a verified Zendesk ticket.";
                        results.push(blocked(item, "PREFLIGHT_BLOCKED", reason, evidenceContext));
                        markCaseCompleted(item.testCaseId);
                        continue;
                    }
                    runnableItem = bound;
                    progress("Using verified Zendesk ticket #" + linkedId + " from " + dynamicSource + ".");
                }
                let initialApiCache: Map<string, CachedApiResponse> | undefined;
                let linkedAgentTicket: { url: string; subject: string } | undefined;
                if (submissionDep) {
                    const linked = submissionResults.get(submissionDep.trim().toLowerCase());
                    if (!linked) {
                        results.push(await attachApiValidation(blocked(item, "PREFLIGHT_BLOCKED", `Linked submission case "${submissionDep}" must be selected in the same run.`, evidenceContext), null));
                        markCaseCompleted(item.testCaseId);
                        continue;
                    }
                    progress(`${item.sourceSheet}:${item.sourceRow} resolving ticket submitted by ${submissionDep}...`);
                    const resolved = await resolveLinkedSubmittedTicket({
                        item: runnableItem,
                        linked,
                        origins: options.origins,
                        zendeskOAuthToken: options.zendeskOAuthToken,
                        storageStatePath: options.storageState,
                        envSubdomain: options.zendeskSubdomain,
                    });
                    if (!resolved.ok) {
                        results.push(await attachApiValidation(blocked(item, "PREFLIGHT_BLOCKED", resolved.reason, evidenceContext), null));
                        markCaseCompleted(item.testCaseId);
                        continue;
                    }
                    runnableItem = substituteRuntimeTokensInCase(runnableItem, {
                        runId: runToken,
                        ticketId: resolved.ticketId,
                        ticketSubject: resolved.ticketSubject,
                    });
                    const agentNavigation = submittedTicketNavigation(item);
                    if (agentNavigation && resolved.ticketSubject) {
                        linkedAgentTicket = {
                            url: agentNavigation.url.replaceAll(SUBMITTED_TICKET_ID, resolved.ticketId),
                            subject: resolved.ticketSubject,
                        };
                    }
                    initialApiCache = new Map([[resolved.cachedResponse.url, resolved.cachedResponse]]);
                }
                if (inputs) runnableItem = bindComparisons(runnableItem, inputs.values);
                runnableItem = substituteRunTokenInCase(runnableItem, runToken);
                const requiresBrowser = needsBrowserPage(runnableItem, options);
                if (requiresBrowser && !(await ensureBrowser())) {
                    results.push(await attachApiValidation(blocked(item, "PREFLIGHT_BLOCKED", "Chromium failed to launch. Install Playwright browsers and verify worker environment.", evidenceContext), null));
                    markCaseCompleted(item.testCaseId);
                    continue;
                }
                const attempts: AttemptResult[] = [];
                // A retry can duplicate a public comment, message, reply or rating.
                const maxAttempts = item.actions.some(action => action.type === "socialTicket") ? 1 : MAX_ATTEMPTS;
                const caseSemanticCache = new Map<string, Awaited<ReturnType<SemanticEvaluator>>>();
                const caseIntentCache = new Map<string, IntentAlignmentResult>();
                let lastSocialRequesterName: string | undefined;
                const caseEmailSubmissions = new Map<string, {
                    correlationId: string;
                    status: "not_attempted" | "in_progress" | "confirmed" | "uncertain";
                    subject: string;
                    sentAtMs?: number;
                }>();
                for (const n of ATTEMPT_NUMBERS) {
                    options.signal?.throwIfAborted();
                    const activeBrowser = requiresBrowser ? await ensureBrowser() : undefined;
                    options.signal?.throwIfAborted();
                    if (requiresBrowser && !activeBrowser) {
                        const launchError = "Chromium failed to relaunch for retry attempt.";
                        attempts.push({
                            ...identity(item),
                            attempt: n,
                            startedAt: new Date().toISOString(),
                            finishedAt: new Date().toISOString(),
                            status: "ERROR",
                            actions: [],
                            assertions: [],
                            runtime: {},
                            errors: [launchError],
                            failureReason: launchError,
                            screenshotIssue: "Screenshot unavailable: Chromium could not relaunch for the final attempt.",
                        });
                        break;
                    }
                    const isRetry = n > 1;
                    const previousFailure = isRetry ? attempts.at(-1)?.failureReason : undefined;
                    progress(
                        isRetry
                            ? `${item.sourceSheet}:${item.sourceRow} retry attempt ${n}/${MAX_ATTEMPTS}${previousFailure ? ` (previous failure: ${previousFailure})` : ""}`
                            : `${item.sourceSheet}:${item.sourceRow} attempt ${n}/${maxAttempts}`,
                    );
                    const attemptProgress = {
                        phase: "execution" as const,
                        phaseLabel: isRetry ? "Retrying Test Case" : "Browser Execution",
                        detail: isRetry
                            ? `Retrying ${item.testCaseId} (Case ${caseNumber}/${totalCases} · Attempt ${n}/${MAX_ATTEMPTS})${previousFailure ? ` after: ${previousFailure}` : ""}...`
                            : `Running ${item.testCaseId} (Case ${caseNumber}/${totalCases} · Attempt ${n}/${maxAttempts})...`,
                        percent: basePercent,
                        currentCaseIndex: caseNumber,
                        totalCases,
                        currentTestCaseId: item.testCaseId,
                        completedTestCaseIds: [...completedTestCaseIds],
                        ...liveCounts(),
                        currentAttempt: n,
                        maxAttempts,
                        retrying: isRetry,
                        ...(previousFailure ? { retryReason: previousFailure } : {}),
                        retryCount: n - 1,
                    };
                    await writeWorkflowProgress(options.interactionDirectory, attemptProgress);
                    const result = await executeAttempt(activeBrowser, runnableItem, n, options, progress, {
                        reportSocialProgress: detail => writeWorkflowProgress(options.interactionDirectory, {
                            ...attemptProgress, phaseLabel: "Zendesk verification", detail,
                        }),
                        trackTicket: isReferencedSubmission || dependencies?.needsTicket(item) === true,
                        recordSocialRequesterName: (name: string) => { lastSocialRequesterName = name; },
                        ...(initialApiCache ? { initialApiCache } : {}),
                        ...(linkedAgentTicket ? { linkedAgentTicket } : {}),
                        ...(reusableInstagramTicket ? { instagramTicket: reusableInstagramTicket } : {}),
                        ...(instagramPostUrl ? { instagramPostUrl } : {}),
                        ...(linkedInstagramDmSentAfter !== undefined ? { linkedInstagramDmSentAfter } : {}),
                        ...(linkedFcrReply ? { linkedFcrReply } : {}),
                        ...(fcrSubmission ? { recordFcrReply: (record: InstagramFcrReply) => { completedFcrReply = record; } } : {}),
                        semanticCache: caseSemanticCache,
                        intentCache: caseIntentCache,
                        emailSubmissions: caseEmailSubmissions,
                        ...(verifiedTopic ? { verifiedTopic } : {}),
                        runToken,
                    });
                    attempts.push(result);
                    if (result.status === "PASS" && completedFcrReply) fcrReplies.set(sourceKey(item), completedFcrReply);
                    if (verifiedTopic || n >= maxAttempts || !shouldRetryAttempt(result, n)) {
                        break;
                    }
                    const failReason = extractAttemptFailureReason(result);
                    const nextAttempt = n + 1;
                    const errorLabel = result.transientError ? "transient error" : "failed attempt";
                    progress(
                        `${item.sourceSheet}:${item.sourceRow} attempt ${n} ${result.status} (${errorLabel}: ${failReason}) — scheduling visible retry ${nextAttempt}/${MAX_ATTEMPTS}`,
                    );
                    await writeWorkflowProgress(options.interactionDirectory, {
                        phase: "execution",
                        phaseLabel: "Retrying Test Case",
                        detail: `${item.testCaseId} hit a ${errorLabel} on Attempt ${n} (${failReason}) — retrying Attempt ${nextAttempt}/${MAX_ATTEMPTS}...`,
                        percent: basePercent,
                        currentCaseIndex: caseNumber,
                        totalCases,
                        currentTestCaseId: item.testCaseId,
                        completedTestCaseIds: [...completedTestCaseIds],
                        ...liveCounts(),
                        currentAttempt: nextAttempt,
                        maxAttempts: MAX_ATTEMPTS,
                        retrying: true,
                        retryReason: failReason,
                        retryCount: n,
                    });
                    const waitMs = retryBackoffMs(n, options.retryDelayMs);
                    if (waitMs > 0) {
                        await delay(waitMs, undefined, { signal: options.signal });
                    }
                }
                const summary = summarize(item, attempts, evidenceContext);
                if (loginGroup && attempts.some(attempt => attempt.runtime.twoFactorFailed === true)) blockedLoginGroups.add(loginGroup);
                for (const attempt of attempts) {
                    if (attempt.runtime.authFailure === true && attempt.runtime.authProvider === "zendesk_account") {
                        const failedAlias = typeof attempt.runtime.authIdentity === "string" && attempt.runtime.authIdentity.trim()
                            ? normalizeIdentityAlias(attempt.runtime.authIdentity)
                            : "default";
                        invalidIdentities.add(failedAlias);
                        if (failedAlias === "default") invalidZendeskSession = true;
                    }
                }
                if (options.screenshotDirectory) {
                    await retainScreenshots(options.screenshotDirectory, summary);
                    const refreshedEvidence = buildFailureEvidence({
                        item,
                        result: summary,
                        expectedOutput: evidenceContext.expectedOutput,
                        metadata: evidenceContext.metadata,
                        sensitiveValues: evidenceContext.sensitiveValues,
                    });
                    if (refreshedEvidence) summary.failureEvidence = refreshedEvidence;
                }
                const lastAttempt = attempts.at(-1);
                const capturedTicket = lastAttempt ? (capturedTicketByAttempt.get(lastAttempt) ?? null) : null;
                if (isReferencedSubmission) {
                    submissionResults.set(item.testCaseId.trim().toLowerCase(), {
                        caseId: item.testCaseId,
                        passed: summary.status === "PASS" || summary.status === "FLAKY",
                        captured: capturedTicket,
                    });
                }
                const creator = runnableItem.actions.find(action => action.type === "socialTicket"
                    && (action.operation === "Send Messenger message" || action.operation === "Post Facebook comment"));
                if (creator?.type === "socialTicket") {
                    const id = lastAttempt?.runtime.submittedTicketId;
                    socialResults.set(item.testCaseId.trim().toLowerCase(), {
                        action: creator,
                        ...(summary.status === "PASS" && typeof id === "number" ? { id } : {}),
                        ...(summary.status === "PASS" && lastSocialRequesterName ? { requesterName: lastSocialRequesterName } : {}),
                    });
                }
                const verifiedId = lastAttempt?.runtime.submittedTicketId;
                if (summary.status === "PASS" && typeof verifiedId === "number" && Number.isSafeInteger(verifiedId) && verifiedId > 0) {
                    dynamicTickets.set(item.testCaseId.trim().toLowerCase(), {
                        id: verifiedId,
                        ...(lastSocialRequesterName ? { requesterName: lastSocialRequesterName } : {}),
                    });
                    const nav = runnableItem.actions.find(action => action.type === "navigate" && isZendeskAgentUrl(action.url));
                    const dynAct = runnableItem.actions.find(action => action.type === "dynamicWorkflow");
                    const origin = creator?.type === "socialTicket" ? new URL(creator.searchUrl).origin :
                        dynAct?.type === "dynamicWorkflow" && dynAct.zendeskOrigin ? dynAct.zendeskOrigin :
                        nav?.type === "navigate" && ticketSubjectFill(item) ? new URL(nav.url).origin :
                        options.zendeskSubdomain ? `https://${options.zendeskSubdomain.trim().toLowerCase()}.zendesk.com` : undefined;
                    if (origin) verifiedTickets.set(item.testCaseId.trim().toLowerCase(), { id: verifiedId, origin });
                }
                await attachApiValidation(summary, capturedTicket);
                dependencies?.commit(item, summary, capturedTicket);
                if (mutationLedger) {
                    const lastAttemptRef = summary.attempts.at(-1);
                    if (isMutatingMode(caseContent?.mutation?.mode) && (summary.status === "PASS" || summary.status === "FLAKY")) {
                        const extracted = (lastAttemptRef?.runtime.extractedValues && typeof lastAttemptRef.runtime.extractedValues === "object"
                            ? lastAttemptRef.runtime.extractedValues
                            : {}) as Record<string, string>;
                        const fixtureId = (typeof lastAttemptRef?.runtime.fixtureId === "string" && lastAttemptRef.runtime.fixtureId)
                            || extracted.createdId
                            || extracted.fixtureId
                            || `${item.testCaseId}-${runToken}`;
                        const fixtureName = (typeof lastAttemptRef?.runtime.fixtureName === "string" && lastAttemptRef.runtime.fixtureName)
                            || extracted.createdName
                            || extracted.createdRecordName
                            || extracted.createdTierName
                            || extracted.createdTopicName
                            || `${caseContent?.mutation?.uniqueNamePrefix ?? "QA"}-${runToken}`;
                        if (caseContent?.mutation?.mode === "create" || caseContent?.mutation?.mode === "publish") {
                            mutationLedger.registerCreated({
                                fixtureId,
                                fixtureName,
                                resourceType: caseContent.mutation.resourceType ?? "record",
                                producerCaseKey: item.testCaseId,
                            });
                        }
                    }
                    const cleaned = await mutationLedger.markCaseCompleted(item.testCaseId);
                    if (lastAttemptRef) {
                        lastAttemptRef.runtime.mutationLedgerSummary = mutationLedger.getSummary();
                        if (cleaned.length > 0) lastAttemptRef.runtime.cleanupRecords = cleaned;
                    }
                }
                results.push(summary);
                markCaseCompleted(item.testCaseId);
                const completionStatus = summary.passedAfterRetry
                    ? `Passed after retry (Attempt ${attempts.at(-1)?.attempt ?? attempts.length}/${attempts.length})`
                    : summary.status;
                await writeWorkflowProgress(options.interactionDirectory, {
                    phase: "execution",
                    phaseLabel: "Browser Execution",
                    detail: `Finished ${item.testCaseId}: ${completionStatus} (${caseNumber}/${totalCases})`,
                    percent: totalCases > 0 ? 38 + Math.round((caseNumber / totalCases) * 50) : 88,
                    currentCaseIndex: caseNumber,
                    totalCases,
                    currentTestCaseId: item.testCaseId,
                    completedTestCaseIds: [...completedTestCaseIds],
                    ...liveCounts(),
                    currentAttempt: attempts.length,
                    maxAttempts: MAX_ATTEMPTS,
                    retrying: false,
                    retryCount: summary.retryCount ?? 0,
                });
            }
            catch (caseError) {
                // EXE-03 isolation: only abort the batch if the entire run was cancelled;
                // otherwise isolate this case failure and continue executing remaining cases.
                if (options.signal?.aborted) {
                    throw caseError;
                }
                const isolatedReason = errorKind(caseError);
                const nowIso = new Date().toISOString();
                const isolatedAttempt: AttemptResult = {
                    ...identity(item),
                    attempt: 1,
                    startedAt: nowIso,
                    finishedAt: nowIso,
                    status: "ERROR",
                    actions: [],
                    assertions: [],
                    runtime: { isolatedCaseError: true },
                    errors: [isolatedReason],
                    failureReason: isolatedReason,
                    ...(options.screenshotDirectory ? { screenshotIssue: "Screenshot unavailable: " + isolatedReason } : {}),
                };
                const isolatedSummary = summarize(item, [isolatedAttempt], evidenceContext);
                if (isolatedAttempt.screenshotIssue) isolatedSummary.screenshotWarnings = [isolatedAttempt.screenshotIssue];
                await attachApiValidation(isolatedSummary, null);
                results.push(isolatedSummary);
                markCaseCompleted(item.testCaseId);
                progress(`${item.sourceSheet}:${item.sourceRow} isolated unexpected failure (${isolatedReason}); continuing remaining test cases.`);
                await writeWorkflowProgress(options.interactionDirectory, {
                    phase: "execution",
                    phaseLabel: "Browser Execution",
                    detail: `Isolated error on ${item.testCaseId} (${isolatedReason}) — continuing to remaining cases (${caseNumber}/${totalCases})`,
                    percent: totalCases > 0 ? 38 + Math.round((caseNumber / totalCases) * 50) : 88,
                    currentCaseIndex: caseNumber,
                    totalCases,
                    completedTestCaseIds: [...completedTestCaseIds],
                    ...liveCounts(),
                    currentTestCaseId: item.testCaseId,
                });
            }
        }
    }
    finally {
        if (mutationLedger) {
            const flushReason = options.signal?.aborted
                ? "run_cancelled"
                : results.some((r) => r.status === "FAIL" || r.status === "CANNOT RUN")
                    ? "run_failed"
                    : "run_complete";
            await mutationLedger.flushPendingCleanups(flushReason).catch(() => undefined);
        }
        dependencies?.clear();
        options.signal?.removeEventListener("abort", closeBrowserOnAbort);
        if (closingBrowser) await closingBrowser;
        else if (browser)
            await browser.close().catch(() => { progress("Browser shutdown warning; completed attempt results retained."); });
    }
    options.signal?.throwIfAborted();
    return results;
}
