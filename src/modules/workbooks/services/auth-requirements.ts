import type { ParsedWorkbookResult } from "@/shared/types";
import { resolveBrowserAuthoring } from "../../../../apps/worker/src/conversion/utils/browser-authoring.js";
import { isTicketCheck } from "../../../../apps/worker/src/conversion/utils/zendesk-ticket-check.js";
import { isSocialWorkflow } from "../../../../apps/worker/src/conversion/utils/social-ticket.js";
import { inferDynamicChannel } from "../../../../apps/worker/src/conversion/utils/dynamic-workflow.js";

export const TWO_FACTOR_TIMEOUT_MS = 120_000;
export const PROTECTED_KEY_VISIBLE_PREFIX = 5;

const ZENDESK_OAUTH_PATTERNS: Array<{ pattern: RegExp; label: string }> = [
  {
    pattern: /zendesk[\s_-]*(?:oauth|o-auth)/i,
    label: "Zendesk OAuth mentioned in workbook",
  },
  {
    pattern: /(?:oauth|o-auth)[\s_-]*(?:api[\s_-]*key|access[\s_-]*token|token|bearer)[\s\S]{0,60}zendesk|zendesk[\s\S]{0,60}(?:oauth|o-auth)[\s_-]*(?:api[\s_-]*key|access[\s_-]*token|token|bearer)/i,
    label: "Zendesk OAuth token/API key reference",
  },
  {
    pattern: /\{\{\s*(?:ZENDESK_OAUTH_KEY|ZENDESK_OAUTH_TOKEN|OAUTH_API_KEY|OAUTH_KEY)\s*\}\}/i,
    label: "Zendesk OAuth key placeholder",
  },
  {
    pattern: /\buse\s+(?:the\s+)?zendesk\s+oauth\b|\bvia\s+zendesk\s+oauth\b|\bauthenticate\s+(?:with|using)\s+zendesk\s+oauth\b/i,
    label: "Zendesk OAuth authentication step",
  },
  {
    pattern: /https?:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.zendesk\.com\/oauth\/|\/api\/oauth\/zendesk\b/i,
    label: "Zendesk OAuth authorization link",
  },
];

const ZENDESK_SUBDOMAIN_URL_PATTERN =
  /https?:\/\/([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)\.zendesk\.com\b/i;

const ZENDESK_OAUTH_URL_PATTERN =
  /https?:\/\/([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)\.zendesk\.com\/oauth\/[^\s"'<>`)\]},;]+/i;

const ZENDESK_API_URL_PATTERN =
  /https?:\/\/([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)\.zendesk\.com\/api\/(?!oauth\b)[^\s"'<>`)\]},;]+/i;

const ZENDESK_AGENT_URL_PATTERN =
  /https?:\/\/([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)\.zendesk\.com\/(?:agent|admin|qa)(?=\/|[\s?#"')\],.;]|$)/i;

const ZENDESK_EXPLICIT_LOGIN_STEP_PATTERN =
  /https?:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.zendesk\.com\/(?:access\/(?:normal|login|unauthenticated)|auth\/v2\/login|login|signin)\b|(?:enter|fill|type|input)\s+[\s\S]{1,160}?(?:into|in|with)\s+[\s\S]{0,80}?(?:"password"|#user_password|\bpassword\s+field\b)/i;

const ZENDESK_PRIMARY_API_DATA_PATTERN =
  /\bURL\s*[:=]\s*https?:\/\/([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)\.zendesk\.com\/api\//i;

const ZENDESK_STEP_FIRST_API_NAV_PATTERN =
  /^\s*(?:1\s*[.)]\s*)?(?:navigate|open|go|visit)\s+(?:to\s+)?(?:the\s+)?https?:\/\/([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)\.zendesk\.com\/api\//i;

const ZENDESK_HELP_CENTER_URL_PATTERN =
  /https?:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.zendesk\.com\/hc\//i;

export interface WorkbookAuthRequirements {
  requiresZendeskOAuth: boolean;
  matchedSignals: string[];
  zendeskSubdomain: string | null;
  requiresZendeskAccountLogin: boolean;
  apiCallSignals: string[];
  zendeskApiSubdomain: string | null;
  zendeskStaffSubdomain?: string | null;
  requiresStrictBrowserSession?: boolean;
  requiresStrictOAuthToken?: boolean;
  requiresZendeskTransferAgent?: boolean;
}

export interface CaseAuthInput {
  channel?: string | null;
  title?: string | null;
  precondition?: string | null;
  testData?: string | null;
  steps?: string | null;
  expected?: string | null;
}

function hasExplicitOAuthMention(text: string): boolean {
  return ZENDESK_OAUTH_PATTERNS.some((entry) => entry.pattern.test(text));
}

/**
 * Classifies a single test case to determine whether it is a direct Zendesk API
 * call (or Agent UI case) that requires a logged-in Zendesk account instead of
 * OAuth, or an explicit Zendesk OAuth case.
 */
export function classifySingleCaseAuth(item: CaseAuthInput): {
  isDirectApiCall: boolean;
  isAgentUiCase: boolean;
  performsOwnUiLogin: boolean;
  hasOAuthLink: boolean;
  hasApiLink: boolean;
  hasStrictOAuthTokenRequirement: boolean;
  requiresTransferAgent: boolean;
  usesOAuth: boolean;
  oauthSignals: string[];
  apiSignals: string[];
  zendeskSubdomain: string | null;
  zendeskApiSubdomain: string | null;
  zendeskStaffSubdomain: string | null;
} {
  const authored = resolveBrowserAuthoring({
    channel: item.channel, testSteps: item.steps, testData: item.testData, expectedOutput: item.expected,
  });
  if ((isSocialWorkflow(authored.testSteps) || isTicketCheck(authored.expectedOutput) || authored.sessionProvider === "zendesk") && !authored.questions.length) {
    item = { ...item, steps: authored.testSteps, testData: authored.testData ?? "", expected: authored.expectedOutput };
  }
  const fields = [
    item.title ?? "",
    item.precondition ?? "",
    item.testData ?? "",
    item.steps ?? "",
    item.expected ?? "",
  ];
  const combined = fields.join("\n");
  const testData = item.testData ?? "";
  const steps = item.steps ?? "";

  const oauthSignals: string[] = [];
  for (const entry of ZENDESK_OAUTH_PATTERNS) {
    if (entry.pattern.test(combined)) {
      oauthSignals.push(entry.label);
    }
  }

  const subMatch = combined.match(ZENDESK_SUBDOMAIN_URL_PATTERN);
  const zendeskSubdomain = subMatch?.[1]?.toLowerCase() ?? null;

  const oauthUrlMatch = combined.match(ZENDESK_OAUTH_URL_PATTERN);
  const apiMatch = combined.match(ZENDESK_API_URL_PATTERN);
  const agentMatch = `${steps}\n${testData}`.match(ZENDESK_AGENT_URL_PATTERN) ?? combined.match(ZENDESK_AGENT_URL_PATTERN);
  const primaryApiDataMatch = testData.match(ZENDESK_PRIMARY_API_DATA_PATTERN);
  const firstStepApiNavMatch = steps.match(ZENDESK_STEP_FIRST_API_NAV_PATTERN);
  const hasHelpCenterForm = ZENDESK_HELP_CENTER_URL_PATTERN.test(testData)
    || ZENDESK_HELP_CENTER_URL_PATTERN.test(steps);
  const performsOwnUiLogin = ZENDESK_EXPLICIT_LOGIN_STEP_PATTERN.test(steps);

  const hasOAuthPlaceholder =
    /\{\{\s*(?:ZENDESK_OAUTH_KEY|ZENDESK_OAUTH_TOKEN|OAUTH_API_KEY|OAUTH_KEY)\s*\}\}/i.test(
      combined,
    );
  const hasOAuthLink = Boolean(oauthUrlMatch) || /\/api\/oauth\/zendesk\b/i.test(combined);
  const hasApiLink = Boolean(apiMatch);
  const hasStrictOAuthTokenRequirement = hasOAuthPlaceholder || hasOAuthLink;

  // A case is a direct Zendesk API call when:
  // - Its primary URL in Test Data is a Zendesk `/api/...` endpoint, OR
  // - Its first step navigates directly to a Zendesk `/api/...` endpoint, OR
  // - It targets a Zendesk `/api/...` endpoint without any Help Center web form or OAuth authorization link.
  // Direct API cases do not double-prompt for OAuth unless `{{ZENDESK_OAUTH_KEY}}` or `/oauth/...` is used.
  const targetsApiDirectly =
    Boolean(primaryApiDataMatch)
    || Boolean(firstStepApiNavMatch)
    || (Boolean(apiMatch) && !hasHelpCenterForm && !hasOAuthLink);

  const isDirectApiCall = targetsApiDirectly && !hasStrictOAuthTokenRequirement;
  const requiresTransferAgent =
    /\btransfer(?:s)?\s+only\b/i.test(combined)
    && (/\bagent\s*b\b/i.test(combined) || /\bonline\b/i.test(combined));
  const looksLikeZendeskAgentWorkflow =
    !isDirectApiCall
    && !hasHelpCenterForm
    && !hasOAuthLink
    && (
      requiresTransferAgent
      || /\b(?:omnichannel|escalation\s+form|interaction\s+code|apply\s+macro|public\s+reply|on\s*hold|auto[- ]?close|end\s+session|csat|sla\s+policy)\b/i.test(combined)
    );
  // Agent UI cases that perform their own login step (/access/normal + password)
  // must NOT also ask for a pre-run Zendesk Account Sign-In (prevents double login).
  const isAgentUiCase = (Boolean(agentMatch) || looksLikeZendeskAgentWorkflow) && !performsOwnUiLogin;
  const zendeskStaffSubdomain = isAgentUiCase ? agentMatch?.[1]?.toLowerCase() ?? (looksLikeZendeskAgentWorkflow ? zendeskSubdomain : null) ?? null : null;
  const apiSignals: string[] = [];

  const zendeskApiSubdomain =
    primaryApiDataMatch?.[1]?.toLowerCase()
    ?? firstStepApiNavMatch?.[1]?.toLowerCase()
    ?? zendeskStaffSubdomain
    ?? (isDirectApiCall ? apiMatch?.[1]?.toLowerCase() ?? null : null);

  if (isDirectApiCall) {
    apiSignals.push(
      zendeskApiSubdomain
        ? `Direct Zendesk API call (${zendeskApiSubdomain}.zendesk.com/api/...)`
        : "Direct Zendesk API call detected",
    );
  }
  if (isAgentUiCase) {
    apiSignals.push(
      zendeskStaffSubdomain
        ? `Zendesk staff workspace case (${zendeskStaffSubdomain}.zendesk.com)`
        : "Zendesk staff workspace case detected",
    );
  }

  return {
    isDirectApiCall,
    isAgentUiCase,
    performsOwnUiLogin,
    hasOAuthLink,
    hasApiLink,
    hasStrictOAuthTokenRequirement,
    requiresTransferAgent,
    usesOAuth: oauthSignals.length > 0 && !isDirectApiCall,
    oauthSignals,
    apiSignals,
    zendeskSubdomain,
    zendeskApiSubdomain,
    zendeskStaffSubdomain,
  };
}

/**
 * Inspects structured test cases to distinguish OAuth cases from direct
 * Zendesk API-call cases while tracking strict vs interchangeable auth needs
 * to prevent double login across OAuth and Account Sign-In.
 */
export function detectCaseListAuthRequirements(
  cases: readonly CaseAuthInput[],
): WorkbookAuthRequirements {
  const oauthSignals = new Set<string>();
  const apiSignals = new Set<string>();
  let zendeskSubdomain: string | null = null;
  let zendeskApiSubdomain: string | null = null;
  let zendeskStaffSubdomain: string | null = null;
  let requiresOAuth = false;
  let requiresAccountLogin = false;
  let requiresStrictBrowserSession = false;
  let requiresStrictOAuthToken = false;
  let requiresZendeskTransferAgent = false;

  for (const item of cases) {
    const classified = classifySingleCaseAuth(item);
    if (!zendeskSubdomain && classified.zendeskSubdomain) {
      zendeskSubdomain = classified.zendeskSubdomain;
    }
    if (!zendeskApiSubdomain && classified.zendeskApiSubdomain) {
      zendeskApiSubdomain = classified.zendeskApiSubdomain;
    }
    zendeskStaffSubdomain ??= classified.zendeskStaffSubdomain;
    if (classified.usesOAuth) {
      requiresOAuth = true;
      for (const signal of classified.oauthSignals) oauthSignals.add(signal);
    }
    if (classified.hasStrictOAuthTokenRequirement) {
      requiresStrictOAuthToken = true;
    }
    if (classified.isDirectApiCall || classified.isAgentUiCase) {
      requiresAccountLogin = true;
      for (const signal of classified.apiSignals) apiSignals.add(signal);
    }
    if (classified.isAgentUiCase) {
      requiresStrictBrowserSession = true;
    }
    if (classified.requiresTransferAgent) {
      requiresZendeskTransferAgent = true;
    }
  }

  return {
    requiresZendeskOAuth: requiresOAuth,
    matchedSignals: Array.from(oauthSignals),
    zendeskSubdomain,
    requiresZendeskAccountLogin: requiresAccountLogin,
    apiCallSignals: Array.from(apiSignals),
    zendeskApiSubdomain,
    zendeskStaffSubdomain,
    requiresStrictBrowserSession,
    requiresStrictOAuthToken,
    requiresZendeskTransferAgent,
  };
}

/**
 * Resolves whether a pre-run auth prompt is actually needed, preventing double
 * login:
 * - An active OAuth connection satisfies `/api/...` calls without forcing a second
 *   Zendesk Account Sign-In (unless an `/agent/...` UI case without its own login
 *   truly needs browser cookies).
 * - An active Zendesk Account Sign-In satisfies `/api/...` verification links
 *   without forcing a second Zendesk OAuth login (unless a step explicitly embeds
 *   `{{ZENDESK_OAUTH_KEY}}` or `/oauth/...`).
 * - Never chains two login modals back-to-back for API calls.
 */
export function resolveMissingAuthPrompts(
  authReq: WorkbookAuthRequirements,
  connections: {
    hasOAuthConnection: boolean;
    hasAccountSession: boolean;
  },
): {
  needsAccountLogin: boolean;
  needsOAuth: boolean;
} {
  const { hasOAuthConnection, hasAccountSession } = connections;

  const strictBrowserNeeded = Boolean(authReq.requiresStrictBrowserSession) && !hasAccountSession;
  const strictOAuthNeeded = Boolean(authReq.requiresStrictOAuthToken) && !hasOAuthConnection;

  if (strictBrowserNeeded || strictOAuthNeeded) {
    return {
      needsAccountLogin: strictBrowserNeeded,
      needsOAuth: strictOAuthNeeded && !strictBrowserNeeded,
    };
  }

  // For REST API links (/api/v2/...), EITHER OAuth OR Account Sign-In is sufficient.
  if (hasOAuthConnection || hasAccountSession) {
    return {
      needsAccountLogin: false,
      needsOAuth: false,
    };
  }

  if (authReq.requiresZendeskAccountLogin && !authReq.requiresZendeskOAuth) {
    return { needsAccountLogin: true, needsOAuth: false };
  }
  if (authReq.requiresZendeskOAuth) {
    return { needsAccountLogin: false, needsOAuth: true };
  }
  return { needsAccountLogin: false, needsOAuth: false };
}

/**
 * Inspects raw workbook text blobs to determine whether test steps, pre-conditions,
 * or test data require Zendesk OAuth and/or a logged-in Zendesk account for direct API calls.
 */
export function detectWorkbookAuthRequirementsFromTexts(
  texts: Iterable<string>,
): WorkbookAuthRequirements {
  const matched = new Set<string>();
  const apiSignals = new Set<string>();
  let zendeskSubdomain: string | null = null;
  let zendeskApiSubdomain: string | null = null;
  let hasPrimaryApiCall = false;
  let hasAgentUrl = false;
  let hasAnyExplicitOAuth = false;

  for (const raw of texts) {
    if (!raw || raw.trim().length === 0) continue;
    if (!zendeskSubdomain) {
      const subMatch = raw.match(ZENDESK_SUBDOMAIN_URL_PATTERN);
      if (subMatch?.[1]) {
        zendeskSubdomain = subMatch[1].toLowerCase();
      }
    }

    const explicitOAuthInCell = hasExplicitOAuthMention(raw);
    if (explicitOAuthInCell) {
      hasAnyExplicitOAuth = true;
      for (const entry of ZENDESK_OAUTH_PATTERNS) {
        if (entry.pattern.test(raw)) {
          matched.add(entry.label);
        }
      }
    }

    const primaryApiMatch =
      raw.match(ZENDESK_PRIMARY_API_DATA_PATTERN)
      ?? raw.match(ZENDESK_STEP_FIRST_API_NAV_PATTERN);
    if (primaryApiMatch?.[1] && !explicitOAuthInCell) {
      hasPrimaryApiCall = true;
      const sub = primaryApiMatch[1].toLowerCase();
      if (!zendeskApiSubdomain) zendeskApiSubdomain = sub;
      apiSignals.add(`Direct Zendesk API call (${sub}.zendesk.com/api/...)`);
    }

    const agentMatch = raw.match(ZENDESK_AGENT_URL_PATTERN);
    if (agentMatch?.[1] && !ZENDESK_EXPLICIT_LOGIN_STEP_PATTERN.test(raw)) {
      hasAgentUrl = true;
      const sub = agentMatch[1].toLowerCase();
      if (!zendeskApiSubdomain) zendeskApiSubdomain = sub;
      apiSignals.add(`Zendesk Agent portal (${sub}.zendesk.com/agent/...)`);
    }
  }

  return {
    requiresZendeskOAuth: hasAnyExplicitOAuth && matched.size > 0,
    matchedSignals: Array.from(matched),
    zendeskSubdomain,
    requiresZendeskAccountLogin: hasPrimaryApiCall || hasAgentUrl,
    apiCallSignals: Array.from(apiSignals),
    zendeskApiSubdomain,
  };
}

export function detectWorkbookAuthRequirements(
  parsed: ParsedWorkbookResult | null,
): WorkbookAuthRequirements {
  if (!parsed) {
    return {
      requiresZendeskOAuth: false,
      matchedSignals: [],
      zendeskSubdomain: null,
      requiresZendeskAccountLogin: false,
      apiCallSignals: [],
      zendeskApiSubdomain: null,
    };
  }

  const cells: string[] = [];
  for (const worksheet of Object.values(parsed.worksheets)) {
    for (const row of worksheet.rows) {
      for (const cell of row) {
        if (typeof cell === "string" && cell.trim().length > 0) {
          cells.push(cell);
        }
      }
    }
  }

  return detectWorkbookAuthRequirementsFromTexts(cells);
}

/**
 * Masks a sensitive key so only the first `visiblePrefix` (default 5) characters
 * remain visible, replacing every remaining character with a bullet.
 */
export function maskSecretKeepPrefix(
  value: string,
  visiblePrefix: number = PROTECTED_KEY_VISIBLE_PREFIX,
): string {
  if (!value) return "";
  const safePrefix = Math.max(0, Math.floor(visiblePrefix));
  if (value.length <= safePrefix) {
    return value;
  }
  return `${value.slice(0, safePrefix)}${"•".repeat(value.length - safePrefix)}`;
}

export type WorkbookConnectionId =
  | "zendesk_account"
  | "zendesk_oauth"
  | "gmail"
  | "email_smtp"
  | "facebook"
  | "instagram"
  | "tiktok";

export const ALL_WORKBOOK_CONNECTION_IDS: readonly WorkbookConnectionId[] = [
  "zendesk_account",
  "zendesk_oauth",
  "gmail",
  "email_smtp",
  "facebook",
  "instagram",
  "tiktok",
];

export interface DetectedConnectionUsage {
  detected: boolean;
  caseCount: number;
}

const GMAIL_NAVIGATION_URL_PATTERN =
  /(?:https?:\/\/(?:www\.)?(?:mail\.google\.com|gmail\.com)|(?<![@.\w-])(?:mail\.google\.com|www\.gmail\.com))(?:\/|\b)/i;
const GMAIL_DATA_URL_PATTERN =
  /^\s*(?:base\s*|webmail\s*)?url\s*[:=]\s*(?:https?:\/\/)?(?:mail\.google\.com|(?:www\.)?gmail\.com)(?:\/|\b)/im;
const GMAIL_OPERATION_PATTERN =
  /\b(?:navigate\s+to|go\s+to|open|visit|access|launch|sign\s+in\s+to|log\s+in\s+to|login\s+to)\s+(?:the\s+)?(?:https?:\/\/)?(?:mail\.google\.com|(?:www\.)?gmail\.com|(?<![@.\w-])gmail(?:\s+(?:inbox|webmail|account|mail|portal|app|page|site))?)\b|(?<![@.\w-])gmail\s+(?:inbox|webmail|compose|account|browser|session|sign[- ]?in|log[- ]?in)\b|\b(?:check|view|search|compose|read|refresh)\b[^\r\n]{0,60}(?<![@.\w-])gmail(?:\s+(?:inbox|webmail|account|mail|tab|page))?\b(?!\.)|\bin\s+(?:the\s+)?(?<![@.\w-])gmail(?:\s+(?:inbox|webmail|account|ui|browser))?\b(?!\.)/i;
const EMAIL_SMTP_STEP_PATTERN =
  /\bsend\s+email\b|\breply\s+to\s+(?:the\s+)?email\b|\bcheck\s+(?:the\s+)?recent\s+email\b|\bwait\s+for\s+(?:the\s+)?email\s+reply\b|^(?:the\s+)?(?:email\s+reply|recent\s+email)\s+(?:contains|equals|displays)\b/im;
const FACEBOOK_URL_PATTERN = /(?:https?:\/\/)?(?:www\.)?(?:facebook\.com|messenger\.com)(?:\/|\b)/i;
const INSTAGRAM_URL_PATTERN = /(?:https?:\/\/)?(?:www\.)?instagram\.com(?:\/|\b)/i;
const TIKTOK_URL_PATTERN = /(?:https?:\/\/)?(?:www\.)?tiktok\.com(?:\/|\b)/i;

function requiresGmailBrowserConnection(item: CaseAuthInput): boolean {
  const testData = item.testData ?? "";
  const steps = item.steps ?? "";
  const expected = item.expected ?? "";
  const combined = `${testData}\n${steps}\n${expected}`;
  if (GMAIL_NAVIGATION_URL_PATTERN.test(combined) || GMAIL_DATA_URL_PATTERN.test(testData)) {
    return true;
  }
  return GMAIL_OPERATION_PATTERN.test(`${steps}\n${expected}`);
}

/**
 * Scans active test cases in a project to auto-detect which connections
 * (Zendesk Account, Zendesk OAuth, Gmail, Email SMTP/IMAP, Facebook, Instagram,
 * TikTok) are referenced, along with how many cases need each connection.
 */
export function detectWorkbookConnections(
  cases: readonly CaseAuthInput[],
): Record<WorkbookConnectionId, DetectedConnectionUsage> {
  const counts: Record<WorkbookConnectionId, number> = {
    zendesk_account: 0,
    zendesk_oauth: 0,
    gmail: 0,
    email_smtp: 0,
    facebook: 0,
    instagram: 0,
    tiktok: 0,
  };

  for (const item of cases) {
    const auth = classifySingleCaseAuth(item);
    if (auth.isDirectApiCall || auth.isAgentUiCase) {
      counts.zendesk_account += 1;
    }
    if (auth.usesOAuth) {
      counts.zendesk_oauth += 1;
    }

    const combined = [
      item.testData ?? "",
      item.steps ?? "",
      item.expected ?? "",
    ].join("\n");

    const inferred = inferDynamicChannel({
      channel: item.channel,
      testScenario: item.title,
      preCondition: item.precondition,
      testSteps: item.steps,
      expectedOutput: item.expected,
      testData: item.testData,
    });

    if (EMAIL_SMTP_STEP_PATTERN.test(combined) || inferred === "email") {
      counts.email_smtp += 1;
    } else if (requiresGmailBrowserConnection(item)) {
      counts.gmail += 1;
    }

    if (FACEBOOK_URL_PATTERN.test(combined) || inferred === "facebook_post" || inferred === "facebook_messenger") {
      counts.facebook += 1;
    }
    if (INSTAGRAM_URL_PATTERN.test(combined) || inferred === "instagram_dm" || inferred === "instagram_comment") {
      counts.instagram += 1;
    }
    if (TIKTOK_URL_PATTERN.test(combined)) {
      counts.tiktok += 1;
    }
  }

  return {
    zendesk_account: { detected: counts.zendesk_account > 0, caseCount: counts.zendesk_account },
    zendesk_oauth: { detected: counts.zendesk_oauth > 0, caseCount: counts.zendesk_oauth },
    gmail: { detected: counts.gmail > 0, caseCount: counts.gmail },
    email_smtp: { detected: counts.email_smtp > 0, caseCount: counts.email_smtp },
    facebook: { detected: counts.facebook > 0, caseCount: counts.facebook },
    instagram: { detected: counts.instagram > 0, caseCount: counts.instagram },
    tiktok: { detected: counts.tiktok > 0, caseCount: counts.tiktok },
  };
}
