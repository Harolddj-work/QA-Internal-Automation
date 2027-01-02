import type { z } from "zod";
import type { InstructionCaseSchema } from "../../conversion/schemas/instruction.schema.ts";
import {
  DEFAULT_RETRY_DELAY_MS,
  type AttemptNumber,
} from "@qa/backend/contracts/execution/attempt-policy";
import {
  ProcedureFieldError,
  ProcedureSaveError,
  RENDERED_MESSAGE_VERSION,
  TierCapacityError,
  TopicSaveError,
} from "../browser.ts";
import { ZendeskDmViewError } from "../zendesk-dm-view.ts";
import {
  isDirectZendeskApiCase,
  MissingZendeskAccountSessionError,
  MissingZendeskOAuthError,
  normalizeZendeskOAuthToken,
  ZendeskAccountSessionExpiredError,
  ZendeskOAuthAccessError,
} from "@qa/backend/contracts/execution/oauth";
import {
  browserAccountProviderIds,
  browserAccountProviders,
  browserAccountStateVariable,
  type BrowserAccountProvider,
} from "@qa/backend/contracts/execution/browser-account-session";
import {
  SubmittedTicketLookupError,
  ZendeskApiAuthError,
} from "../zendesk-api.ts";
import {
  EmailRecipientBlockedError,
  EmailThreadNotFoundError,
  MissingEmailConnectionError,
  readEmailConfigFromEnv,
  RecentEmailNotFoundError,
  type EmailConnectionConfig,
} from "../email.ts";
import type { AsyncAdapterRegistry } from "../async-verification-runner.ts";
import type { DependencyScope } from "../dependency-run.ts";
import {
  resolveTargetMetadata,
  type TargetEnvironmentMetadata,
} from "@qa/backend/contracts/execution/evidence";
import type { IntentAlignmentEvaluator } from "../../qa/intent-alignment.ts";
import type { SemanticEvaluator } from "../../qa/matching.ts";
import type { EnvironmentLogin } from "@qa/backend/contracts/qa/project-environment";
import type { IdentitySessionDescriptor } from "@qa/backend/contracts/qa/identities";
import type {
  HandoverPlatformEvidence,
  NluCaptureSourceConfig,
  QaCaseContent,
} from "@qa/backend/contracts/qa/contracts";
import { parseNluCaptureSourcesFromEnv } from "../nlu-capture.ts";
import {
  DEFAULT_TWO_FACTOR_TIMEOUT_MS,
  TwoFactorCancelledError,
  TwoFactorTimeoutError,
} from "../two-factor.ts";

export type InstructionCase = z.infer<typeof InstructionCaseSchema>;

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
        || error instanceof ZendeskDmViewError
        || error instanceof MissingEmailConnectionError
        || error instanceof EmailRecipientBlockedError
        || error instanceof EmailThreadNotFoundError
        || error instanceof RecentEmailNotFoundError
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
export class BrowserAccountSignInRequiredError extends Error {
    constructor(provider: BrowserAccountProvider) {
        const label = browserAccountProviders[provider].label;
        super(`${label} needs sign-in or verification. Reconnect ${label} in Connections and retry.`);
    }
}
export class MessengerThreadMismatchError extends Error {
    constructor() { super("Messenger did not open the requested conversation. Check the direct conversation URL and the saved Facebook account."); }
}

export function needsBrowserPage(item: InstructionCase, options: RunnerOptions): boolean {
    return Boolean(options.caseValidation?.get(item.testCaseId)?.conversation)
        || item.actions.some(action => action.type !== "sendEmail" && action.type !== "replyToEmail" && action.type !== "waitForEmailReply" && action.type !== "checkRecentEmail")
        || item.assertions.some(assertion => assertion.type !== "emailReply");
}

