export type OAuthProvider = "zendesk";

export interface OAuthLibraryPerson {
  userId?: string;
  email: string;
  displayName: string | null;
}

export interface OAuthLibraryConfig {
  id: string;
  name: string;
  provider: OAuthProvider;
  subdomain: string;
  brandSubdomains: string[];
  clientId: string;
  scopes: string;
  redirectUri: string | null;
  hasClientSecret: boolean;
  secretMaskedPreview: string | null;
  isOwner: boolean;
  owner: OAuthLibraryPerson | null;
  members: OAuthLibraryPerson[];
  createdAt: string;
  updatedAt: string;
}

export type OAuthSecretAction = "keep" | "replace" | "clear";

export interface OAuthConfigCreateInput {
  name: string;
  provider?: OAuthProvider;
  subdomain: string;
  brandSubdomains?: string[] | string;
  clientId: string;
  clientSecret?: string | null;
  scopes?: string;
  redirectUri?: string | null;
  memberEmails?: string[];
}

export interface OAuthConfigUpdateInput {
  name?: string;
  subdomain?: string;
  brandSubdomains?: string[] | string;
  clientId?: string;
  scopes?: string;
  redirectUri?: string | null;
  secretAction?: OAuthSecretAction;
  clientSecret?: string | null;
}

export interface ValidatedOAuthConfigCreate {
  name: string;
  provider: OAuthProvider;
  subdomain: string;
  brandSubdomains: string[];
  clientId: string;
  clientSecret: string | null;
  scopes: string;
  redirectUri: string | null;
  memberEmails: string[];
}

export interface ValidatedOAuthConfigUpdate {
  name?: string;
  subdomain?: string;
  brandSubdomains?: string[];
  clientId?: string;
  scopes?: string;
  redirectUri?: string | null;
  secretAction: OAuthSecretAction;
  clientSecret: string | null;
}

export const DEFAULT_ZENDESK_OAUTH_SCOPES = "tickets:read read";

const SUBDOMAIN_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normalizeZendeskSubdomain(raw: string): string {
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return "";

  const withoutProtocol = trimmed.replace(/^https?:\/\//i, "");
  const hostOnly = withoutProtocol.split("/")[0]?.split("?")[0]?.split("#")[0] ?? "";
  return hostOnly.replace(/\.zendesk\.com$/i, "").trim();
}

export function isValidOAuthSubdomain(value: string): boolean {
  return SUBDOMAIN_PATTERN.test(value);
}

export function parseBrandSubdomains(
  input: string | string[] | null | undefined,
  primarySubdomain?: string,
): { ok: true; values: string[] } | { ok: false; error: string } {
  const rawList = Array.isArray(input)
    ? input
    : typeof input === "string"
      ? input.split(/[\s,;]+/)
      : [];

  const normalizedPrimary = primarySubdomain ? normalizeZendeskSubdomain(primarySubdomain) : "";
  const seen = new Set<string>();
  const values: string[] = [];

  for (const item of rawList) {
    if (typeof item !== "string") continue;
    const cleaned = normalizeZendeskSubdomain(item);
    if (!cleaned) continue;
    if (!isValidOAuthSubdomain(cleaned)) {
      return {
        ok: false,
        error: `Invalid brand/matched subdomain "${item.trim()}". Use letters, numbers, and hyphens only.`,
      };
    }
    if (cleaned === normalizedPrimary || seen.has(cleaned)) continue;
    seen.add(cleaned);
    values.push(cleaned);
    if (values.length > 15) {
      return {
        ok: false,
        error: "You can add at most 15 associated brand subdomains per OAuth configuration.",
      };
    }
  }

  return { ok: true, values };
}

export function parseRedirectUri(
  raw: string | null | undefined,
): { ok: true; value: string | null } | { ok: false; error: string } {
  if (raw === undefined || raw === null) return { ok: true, value: null };
  const trimmed = raw.trim();
  if (!trimmed) return { ok: true, value: null };

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: "Redirect URL must be a valid HTTP or HTTPS URL." };
  }

  if (!["http:", "https:"].includes(parsed.protocol) || parsed.username || parsed.password) {
    return {
      ok: false,
      error: "Redirect URL must be an HTTP(S) URL without embedded credentials.",
    };
  }

  return { ok: true, value: parsed.toString() };
}

export function parseMemberEmails(
  raw: unknown,
): { ok: true; emails: string[] } | { ok: false; error: string } {
  if (raw === undefined || raw === null) return { ok: true, emails: [] };
  if (!Array.isArray(raw)) {
    return { ok: false, error: "Member list must be an array of email addresses." };
  }

  const seen = new Set<string>();
  const emails: string[] = [];
  for (const entry of raw) {
    if (typeof entry !== "string") {
      return { ok: false, error: "Enter valid email addresses for shared members." };
    }
    const email = entry.trim().toLowerCase();
    if (!email) continue;
    if (email.length > 254 || !EMAIL_PATTERN.test(email)) {
      return { ok: false, error: `Invalid member email address: "${entry.trim()}".` };
    }
    if (!seen.has(email)) {
      seen.add(email);
      emails.push(email);
    }
  }

  if (emails.length > 50) {
    return { ok: false, error: "An OAuth configuration can be shared with at most 50 members." };
  }

  return { ok: true, emails };
}

export function validateOAuthConfigCreate(
  input: unknown,
): { ok: true; data: ValidatedOAuthConfigCreate } | { ok: false; error: string } {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return { ok: false, error: "Invalid OAuth configuration payload." };
  }
  const record = input as Record<string, unknown>;

  const name = typeof record.name === "string" ? record.name.trim() : "";
  if (name.length < 1 || name.length > 120) {
    return { ok: false, error: "Enter a name between 1 and 120 characters." };
  }

  const provider =
    record.provider === undefined || record.provider === "zendesk" ? "zendesk" : null;
  if (!provider) {
    return { ok: false, error: "Only the Zendesk OAuth provider is currently supported." };
  }

  const subdomain =
    typeof record.subdomain === "string" ? normalizeZendeskSubdomain(record.subdomain) : "";
  if (!subdomain || !isValidOAuthSubdomain(subdomain)) {
    return {
      ok: false,
      error: "Enter a valid Zendesk subdomain (for example: con-blinkcx1).",
    };
  }

  const brandResult = parseBrandSubdomains(
    record.brandSubdomains as string | string[] | null | undefined,
    subdomain,
  );
  if (!brandResult.ok) return brandResult;

  const clientId = typeof record.clientId === "string" ? record.clientId.trim() : "";
  if (clientId.length < 1 || clientId.length > 200) {
    return { ok: false, error: "Enter a valid OAuth Client ID (1 to 200 characters)." };
  }

  const rawSecret = typeof record.clientSecret === "string" ? record.clientSecret.trim() : "";
  if (rawSecret.length > 2000) {
    return { ok: false, error: "OAuth Client Secret exceeds maximum allowed length." };
  }

  const rawScopes = typeof record.scopes === "string" ? record.scopes.trim() : "";
  const scopes = rawScopes || DEFAULT_ZENDESK_OAUTH_SCOPES;
  if (scopes.length > 300) {
    return { ok: false, error: "OAuth scopes must be 300 characters or fewer." };
  }

  const redirectResult = parseRedirectUri(
    typeof record.redirectUri === "string" || record.redirectUri === null
      ? record.redirectUri
      : undefined,
  );
  if (!redirectResult.ok) return redirectResult;

  const membersResult = parseMemberEmails(record.memberEmails);
  if (!membersResult.ok) return membersResult;

  return {
    ok: true,
    data: {
      name,
      provider,
      subdomain,
      brandSubdomains: brandResult.values,
      clientId,
      clientSecret: rawSecret || null,
      scopes,
      redirectUri: redirectResult.value,
      memberEmails: membersResult.emails,
    },
  };
}

export function validateOAuthConfigUpdate(
  input: unknown,
): { ok: true; data: ValidatedOAuthConfigUpdate } | { ok: false; error: string } {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return { ok: false, error: "Invalid OAuth configuration update payload." };
  }
  const record = input as Record<string, unknown>;
  const data: ValidatedOAuthConfigUpdate = {
    secretAction: "keep",
    clientSecret: null,
  };

  if (record.name !== undefined) {
    const name = typeof record.name === "string" ? record.name.trim() : "";
    if (name.length < 1 || name.length > 120) {
      return { ok: false, error: "Enter a name between 1 and 120 characters." };
    }
    data.name = name;
  }

  if (record.subdomain !== undefined) {
    const subdomain =
      typeof record.subdomain === "string" ? normalizeZendeskSubdomain(record.subdomain) : "";
    if (!subdomain || !isValidOAuthSubdomain(subdomain)) {
      return {
        ok: false,
        error: "Enter a valid Zendesk subdomain (for example: con-blinkcx1).",
      };
    }
    data.subdomain = subdomain;
  }

  if (record.brandSubdomains !== undefined) {
    const brandResult = parseBrandSubdomains(
      record.brandSubdomains as string | string[] | null | undefined,
      data.subdomain,
    );
    if (!brandResult.ok) return brandResult;
    data.brandSubdomains = brandResult.values;
  }

  if (record.clientId !== undefined) {
    const clientId = typeof record.clientId === "string" ? record.clientId.trim() : "";
    if (clientId.length < 1 || clientId.length > 200) {
      return { ok: false, error: "Enter a valid OAuth Client ID (1 to 200 characters)." };
    }
    data.clientId = clientId;
  }

  if (record.scopes !== undefined) {
    const rawScopes = typeof record.scopes === "string" ? record.scopes.trim() : "";
    const scopes = rawScopes || DEFAULT_ZENDESK_OAUTH_SCOPES;
    if (scopes.length > 300) {
      return { ok: false, error: "OAuth scopes must be 300 characters or fewer." };
    }
    data.scopes = scopes;
  }

  if (record.redirectUri !== undefined) {
    const redirectResult = parseRedirectUri(
      typeof record.redirectUri === "string" || record.redirectUri === null
        ? record.redirectUri
        : undefined,
    );
    if (!redirectResult.ok) return redirectResult;
    data.redirectUri = redirectResult.value;
  }

  const rawAction = record.secretAction;
  const rawSecret = typeof record.clientSecret === "string" ? record.clientSecret.trim() : "";

  if (rawAction === "clear") {
    data.secretAction = "clear";
    data.clientSecret = null;
  } else if (rawAction === "replace" || rawSecret.length > 0) {
    if (!rawSecret) {
      return { ok: false, error: "Enter a new OAuth Client Secret to replace the stored one." };
    }
    if (rawSecret.length > 2000) {
      return { ok: false, error: "OAuth Client Secret exceeds maximum allowed length." };
    }
    data.secretAction = "replace";
    data.clientSecret = rawSecret;
  } else {
    data.secretAction = "keep";
    data.clientSecret = null;
  }

  return { ok: true, data };
}

export type OAuthMatchReason =
  | "primary-subdomain"
  | "brand-subdomain"
  | "single-available"
  | "none";

export interface OAuthMatchResult {
  matched: OAuthLibraryConfig | null;
  matchReason: OAuthMatchReason;
}

/**
 * Automatically selects the best matching OAuth configuration from the user's
 * accessible Library (personal configs prioritized ahead of shared configs).
 */
export function matchOAuthConfigForWorkbook(
  configs: readonly OAuthLibraryConfig[],
  detectedSubdomain: string | null,
  provider: OAuthProvider = "zendesk",
): OAuthMatchResult {
  const candidates = configs
    .filter((cfg) => cfg.provider === provider)
    .slice()
    .sort((a, b) => {
      if (a.isOwner !== b.isOwner) return a.isOwner ? -1 : 1;
      return b.updatedAt.localeCompare(a.updatedAt);
    });

  if (candidates.length === 0) {
    return { matched: null, matchReason: "none" };
  }

  const normalized = detectedSubdomain ? normalizeZendeskSubdomain(detectedSubdomain) : "";
  if (normalized) {
    const primaryMatch = candidates.find(
      (cfg) => normalizeZendeskSubdomain(cfg.subdomain) === normalized,
    );
    if (primaryMatch) {
      return { matched: primaryMatch, matchReason: "primary-subdomain" };
    }

    const brandMatch = candidates.find((cfg) =>
      cfg.brandSubdomains.some((brand) => normalizeZendeskSubdomain(brand) === normalized),
    );
    if (brandMatch) {
      return { matched: brandMatch, matchReason: "brand-subdomain" };
    }
  }

  if (candidates.length === 1) {
    return { matched: candidates[0] ?? null, matchReason: "single-available" };
  }

  return { matched: null, matchReason: "none" };
}

/**
 * Prefills OAuth form defaults when a workbook detects an OAuth step that does
 * not yet have a matching configuration in the user's OAuth Library.
 */
export function buildPrefilledOAuthDraft(
  detectedSubdomain: string | null,
  origin?: string | null,
): {
  name: string;
  subdomain: string;
  brandSubdomainsText: string;
  scopes: string;
  redirectUri: string;
} {
  const cleanedSubdomain = detectedSubdomain
    ? normalizeZendeskSubdomain(detectedSubdomain)
    : "";
  const cleanOrigin = origin?.trim().replace(/\/+$/, "") || "";

  return {
    name: cleanedSubdomain ? `Zendesk (${cleanedSubdomain})` : "Zendesk OAuth",
    subdomain: cleanedSubdomain,
    brandSubdomainsText: "",
    scopes: DEFAULT_ZENDESK_OAUTH_SCOPES,
    redirectUri: cleanOrigin ? `${cleanOrigin}/api/oauth/zendesk/callback` : "",
  };
}
