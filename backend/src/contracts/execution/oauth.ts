export const ZENDESK_OAUTH_PLACEHOLDER_PATTERN =
  /\{\{\s*(?:ZENDESK_OAUTH_KEY|ZENDESK_OAUTH_TOKEN|OAUTH_API_KEY|OAUTH_KEY)\s*\}\}/gi;

export class MissingZendeskOAuthError extends Error {
  constructor() {
    super("Zendesk OAuth API key is required for this test step.");
    this.name = "MissingZendeskOAuthError";
  }
}

export class MissingZendeskAccountSessionError extends Error {
  constructor() {
    super(
      "This test case calls a Zendesk API directly and requires an active Zendesk Account Sign-In or Zendesk OAuth connection. Connect once in the workbench and run again.",
    );
    this.name = "MissingZendeskAccountSessionError";
  }
}

export class ZendeskAccountSessionExpiredError extends Error {
  readonly code = "ZENDESK_SESSION_EXPIRED" as const;

  constructor(
    message = "Authentication Required: Your Zendesk session is no longer valid. Reconnect your account in Connections before running these test cases.",
  ) {
    super(message);
    this.name = "ZendeskAccountSessionExpiredError";
  }
}

export class ZendeskOAuthAccessError extends Error {
  constructor(status: 401 | 403) {
    super(status === 401
      ? "Zendesk rejected the environment's OAuth token (HTTP 401). Check that the token is current and was issued for this Zendesk site."
      : "Zendesk denied access (HTTP 403). Check the OAuth token's scopes and the Zendesk test account's permissions.");
    this.name = "ZendeskOAuthAccessError";
  }
}

export function isZendeskHost(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (!["http:", "https:"].includes(parsed.protocol)) return false;
    const host = parsed.hostname.toLocaleLowerCase();
    return host === "zendesk.com" || host.endsWith(".zendesk.com");
  } catch {
    return false;
  }
}

/**
 * Returns true only for Zendesk REST API endpoints (`https://*.zendesk.com/api/...`,
 * excluding `/api/oauth/...`), avoiding injecting OAuth Bearer headers onto Help
 * Center `/hc/...` web forms or OAuth handshake endpoints.
 */
export function isZendeskApiUrl(rawUrl: string): boolean {
  if (!isZendeskHost(rawUrl)) return false;
  try {
    const parsed = new URL(rawUrl);
    const pathname = parsed.pathname.toLocaleLowerCase();
    return pathname.startsWith("/api/") && !pathname.startsWith("/api/oauth/");
  } catch {
    return false;
  }
}

/**
 * Returns true for Zendesk OAuth authorization/token URLs (`https://*.zendesk.com/oauth/...`
 * or `/api/oauth/zendesk...`), preventing OAuth handshake links from being misclassified
 * as regular UI logins or unauthenticated API calls.
 */
export function isZendeskOAuthUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    const pathname = parsed.pathname.toLocaleLowerCase();
    if (pathname.startsWith("/api/oauth/zendesk")) return true;
    return isZendeskHost(rawUrl) && (pathname === "/oauth" || pathname.startsWith("/oauth/"));
  } catch {
    return false;
  }
}

/**
 * Returns true for Zendesk Agent workspace URLs (`https://*.zendesk.com/agent/...`).
 */
export function isZendeskAgentUrl(rawUrl: string): boolean {
  if (!isZendeskHost(rawUrl)) return false;
  try {
    const parsed = new URL(rawUrl);
    const pathname = parsed.pathname.toLocaleLowerCase();
    return pathname === "/agent" || pathname.startsWith("/agent/");
  } catch {
    return false;
  }
}

export function hasOAuthPlaceholder(value: string): boolean {
  ZENDESK_OAUTH_PLACEHOLDER_PATTERN.lastIndex = 0;
  return ZENDESK_OAUTH_PLACEHOLDER_PATTERN.test(value);
}

export function normalizeZendeskOAuthToken(raw?: string): string | undefined {
  const cleaned = raw?.trim().replace(/^Bearer\s+/i, "").trim();
  return cleaned ? cleaned : undefined;
}

export function resolveOAuthPlaceholders(value: string, token?: string): string {
  if (!hasOAuthPlaceholder(value)) return value;
  const trimmed = normalizeZendeskOAuthToken(token);
  if (!trimmed) {
    throw new MissingZendeskOAuthError();
  }
  ZENDESK_OAUTH_PLACEHOLDER_PATTERN.lastIndex = 0;
  return value.replace(ZENDESK_OAUTH_PLACEHOLDER_PATTERN, trimmed);
}

export interface ApiCaseClassificationInput {
  actions: ReadonlyArray<{ type: string; url?: string; value?: string; description?: string; sourceStep?: string | undefined; usesZendesk?: boolean }>;
  preCondition?: string | null;
  sourceTestSteps?: string;
}

/**
 * Identifies whether a planned test case is a direct Zendesk API-call test case
 * (starts by navigating directly to `https://*.zendesk.com/api/...` without an
 * explicit `{{ZENDESK_OAUTH_KEY}}` placeholder). Even if a legacy precondition
 * mentions "Zendesk OAuth", direct Zendesk API calls bypass OAuth and instead
 * authenticate via the QA user's logged-in Zendesk account browser session.
 */
export function isDirectZendeskApiCase(item: ApiCaseClassificationInput): boolean {
  const firstAction = item.actions[0];
  if (!firstAction || firstAction.type !== "navigate" || typeof firstAction.url !== "string") {
    return false;
  }
  if (!isZendeskApiUrl(firstAction.url)) {
    return false;
  }

  const combinedText = [
    item.preCondition ?? "",
    item.sourceTestSteps ?? "",
    ...item.actions.flatMap((action) => [
      action.url ?? "",
      action.value ?? "",
      action.description ?? "",
      action.sourceStep ?? "",
    ]),
  ].join("\n");

  if (hasOAuthPlaceholder(combinedText)) {
    return false;
  }
  if (item.actions.some((action) => action.type === "navigate" && typeof action.url === "string" && isZendeskOAuthUrl(action.url))) {
    return false;
  }

  return true;
}

const LOGIN_PATH_PATTERN = /\/(?:access\/(?:normal|login|unauthenticated|two_factor|sso|jwt)|auth\/v[23]\/(?:login|signin)|verification\/|login|signin|sign-in)(?:\/|$|\?)/i;

export function isExplicitLoginUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return LOGIN_PATH_PATTERN.test(parsed.pathname);
  } catch {
    return false;
  }
}

export function isZendeskSignInRedirectUrl(rawUrl: string): boolean {
  return isZendeskHost(rawUrl) && isExplicitLoginUrl(rawUrl);
}

/**
 * Returns true if the test case itself explicitly logs in (starts on a login URL
 * such as `/access/normal` or `/login`, or fills a password field). Such cases
 * must run in a fresh unauthenticated browser context so an existing saved session
 * does not redirect past the login form.
 */
export function isExplicitLoginCase(item: ApiCaseClassificationInput): boolean {
  const firstAction = item.actions[0];
  if (firstAction?.type === "navigate" && typeof firstAction.url === "string" && isExplicitLoginUrl(firstAction.url)) {
    return true;
  }
  return item.actions.some((action) => {
    if (action.type !== "fill") return false;
    const hint = `${action.description ?? ""} ${action.sourceStep ?? ""}`;
    return /\b(?:password|passwd|pwd)\b|#user_password/i.test(hint);
  });
}

/**
 * Returns true if the test case should load the QA user's logged-in Zendesk
 * account browser session (`storageState`): either a direct Zendesk API call
 * or an Agent workspace (`/agent/...`) case that does NOT perform its own login.
 * Public Help Center forms (`/hc/...`) and explicit login flows stay in a fresh
 * anonymous context.
 */
export function requiresZendeskAccountSession(item: ApiCaseClassificationInput): boolean {
  if (isDirectZendeskApiCase(item)) {
    return true;
  }
  if (isExplicitLoginCase(item)) {
    return false;
  }
  return item.actions.some(
    (action) =>
      (action.type === "navigate" && typeof action.url === "string" && isZendeskStaffUrl(action.url))
      || (action.type === "dynamicWorkflow" && action.usesZendesk === true),
  );
}

export function isZendeskStaffUrl(rawUrl: string): boolean {
  return isZendeskHost(rawUrl) && /^\/(?:agent|admin|qa)(?:\/|$)/i.test(new URL(rawUrl).pathname);
}
