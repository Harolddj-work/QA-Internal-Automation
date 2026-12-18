export const ZENDESK_OAUTH_PLACEHOLDER_PATTERN =
  /\{\{\s*(?:ZENDESK_OAUTH_KEY|ZENDESK_OAUTH_TOKEN|OAUTH_API_KEY|OAUTH_KEY)\s*\}\}/gi;

export class MissingZendeskOAuthError extends Error {
  constructor() {
    super("Zendesk OAuth API key is required for this test step.");
    this.name = "MissingZendeskOAuthError";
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
 * Returns true only for Zendesk REST API endpoints (`https://*.zendesk.com/api/...`),
 * avoiding injecting OAuth Bearer headers onto Help Center `/hc/...` web forms.
 */
export function isZendeskApiUrl(rawUrl: string): boolean {
  if (!isZendeskHost(rawUrl)) return false;
  try {
    const parsed = new URL(rawUrl);
    return parsed.pathname.toLocaleLowerCase().startsWith("/api/");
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
