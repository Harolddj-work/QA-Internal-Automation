export type ZendeskSessionVerificationState =
  | "saved"
  | "verifying"
  | "verified"
  | "expired"
  | "unavailable"
  | "disconnected";

export type ZendeskSessionValidationOutcome =
  | "valid"
  | "expired"
  | "permission_denied"
  | "invalid"
  | "unavailable";

export interface ZendeskSessionProbeResult {
  outcome: ZendeskSessionValidationOutcome;
  httpStatus?: number;
  verifiedAt?: string;
  accountName?: string | null;
  accountEmail?: string | null;
  role?: string | null;
  reason?: string;
}

interface StorageStateCookie {
  name?: unknown;
  value?: unknown;
  domain?: unknown;
  path?: unknown;
  expires?: unknown;
  secure?: unknown;
}

interface StorageStateShape {
  cookies?: unknown;
  origins?: unknown;
}

const ZENDESK_AUTH_PATH_PATTERN =
  /^\/(?:access\/(?:normal|login|unauthenticated|two_factor|sso|jwt|return_to)|auth\/v[23]\/(?:login|signin)|verification\/|login|signin|sign-in)(?:\/|$|\?)/i;

export function isZendeskAuthChallengeUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();
    if (host !== "zendesk.com" && !host.endsWith(".zendesk.com")) return false;
    return ZENDESK_AUTH_PATH_PATTERN.test(parsed.pathname);
  } catch {
    return false;
  }
}

/**
 * Confirms the browser has completed sign-in redirects and landed inside the
 * expected Zendesk Agent Workspace host and path (not on any auth/login route).
 */
export function isAgentWorkspaceReadyUrl(rawUrl: string, expectedSubdomain: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:") return false;
    const expectedHost = `${expectedSubdomain.trim().toLowerCase()}.zendesk.com`;
    if (parsed.hostname.toLowerCase() !== expectedHost) return false;
    if (ZENDESK_AUTH_PATH_PATTERN.test(parsed.pathname)) return false;
    return parsed.pathname === "/agent" || parsed.pathname.startsWith("/agent/");
  } catch {
    return false;
  }
}

function cookieMatchesHost(cookieDomain: string, targetHost: string): boolean {
  const domain = cookieDomain.trim().toLowerCase();
  const host = targetHost.trim().toLowerCase();
  if (!domain || !host) return false;
  if (domain.startsWith(".")) {
    const bare = domain.slice(1);
    return host === bare || host.endsWith(`.${bare}`);
  }
  return host === domain;
}

/**
 * Extracts a domain-scoped HTTP Cookie header from a Playwright storageState JSON
 * string for `targetHost` only, omitting unrelated domains and expired cookies.
 */
export function buildDomainScopedCookieHeader(
  storageStateJson: string,
  targetHost: string,
  nowEpochSeconds: number = Math.floor(Date.now() / 1000),
): { cookieHeader: string; matchedCookieCount: number } {
  let parsed: StorageStateShape;
  try {
    parsed = JSON.parse(storageStateJson) as StorageStateShape;
  } catch {
    return { cookieHeader: "", matchedCookieCount: 0 };
  }
  if (!Array.isArray(parsed.cookies)) {
    return { cookieHeader: "", matchedCookieCount: 0 };
  }

  const pairs: string[] = [];
  for (const raw of parsed.cookies as StorageStateCookie[]) {
    if (
      typeof raw?.name !== "string"
      || !raw.name
      || typeof raw.value !== "string"
      || typeof raw.domain !== "string"
    ) {
      continue;
    }
    if (!cookieMatchesHost(raw.domain, targetHost)) continue;
    // Playwright uses expires = -1 for session cookies; positive values are epoch seconds.
    if (typeof raw.expires === "number" && raw.expires > 0 && raw.expires <= nowEpochSeconds) {
      continue;
    }
    pairs.push(`${raw.name}=${raw.value}`);
  }

  return {
    cookieHeader: pairs.join("; "),
    matchedCookieCount: pairs.length,
  };
}

/**
 * Performs a bounded, read-only authentication probe against
 * `https://<subdomain>.zendesk.com/api/v2/users/me.json` using domain-scoped
 * cookies from `storageStateJson`, without following redirects to untrusted origins.
 */
export async function probeZendeskSessionLive(params: {
  subdomain: string;
  storageStateJson: string;
  expectedEmail?: string | null;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
  nowEpochSeconds?: number;
}): Promise<ZendeskSessionProbeResult> {
  const subdomain = params.subdomain.trim().toLowerCase();
  const targetHost = `${subdomain}.zendesk.com`;
  const targetUrl = `https://${targetHost}/api/v2/users/me.json`;
  const fetchImpl = params.fetchFn ?? fetch;
  const timeoutMs = params.timeoutMs ?? 6000;

  const { cookieHeader, matchedCookieCount } = buildDomainScopedCookieHeader(
    params.storageStateJson,
    targetHost,
    params.nowEpochSeconds,
  );
  if (matchedCookieCount === 0 || !cookieHeader) {
    return {
      outcome: "expired",
      reason: `No active session cookies were found for ${targetHost}.`,
    };
  }

  let response: Response;
  try {
    response = await fetchImpl(targetUrl, {
      method: "GET",
      headers: {
        Accept: "application/json",
        Cookie: cookieHeader,
      },
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    return {
      outcome: "unavailable",
      reason: `Could not reach ${targetHost} to verify the saved session. Try again shortly.`,
    };
  }

  const status = response.status;

  if (status === 401) {
    return {
      outcome: "expired",
      httpStatus: status,
      reason: "Your Zendesk session is no longer valid (HTTP 401). Reconnect your account in Connections.",
    };
  }

  if (status === 403) {
    return {
      outcome: "permission_denied",
      httpStatus: status,
      reason: `Zendesk denied access to ${targetHost} (HTTP 403). Check the account's role and permissions.`,
    };
  }

  if (status === 429 || status >= 500) {
    return {
      outcome: "unavailable",
      httpStatus: status,
      reason:
        status === 429
          ? `Zendesk rate-limited session verification (HTTP 429). Wait a moment and try again.`
          : `Zendesk returned a temporary server error (HTTP ${status}) during session verification.`,
    };
  }

  if (status >= 300 && status < 400) {
    const location = response.headers.get("location") ?? "";
    if (!location) {
      return {
        outcome: "expired",
        httpStatus: status,
        reason: "Zendesk redirected the session check away from the authenticated endpoint.",
      };
    }
    try {
      const resolved = new URL(location, targetUrl);
      if (resolved.hostname.toLowerCase() !== targetHost) {
        return {
          outcome: "invalid",
          httpStatus: status,
          reason: "Zendesk redirected session verification to an untrusted or mismatched origin.",
        };
      }
      if (isZendeskAuthChallengeUrl(resolved.href)) {
        return {
          outcome: "expired",
          httpStatus: status,
          reason: "Your Zendesk session is no longer valid. Reconnect your account in Connections.",
        };
      }
    } catch {
      return {
        outcome: "invalid",
        httpStatus: status,
        reason: "Zendesk returned an invalid redirect during session verification.",
      };
    }
    return {
      outcome: "expired",
      httpStatus: status,
      reason: "Zendesk redirected the session check; sign in again to refresh your session.",
    };
  }

  if (!response.ok) {
    return {
      outcome: "unavailable",
      httpStatus: status,
      reason: `Unexpected Zendesk response (HTTP ${status}) during session verification.`,
    };
  }

  const contentType = response.headers.get("content-type") ?? "";
  if (contentType && !contentType.toLowerCase().includes("json")) {
    return {
      outcome: "expired",
      httpStatus: status,
      reason: "Zendesk returned a non-JSON response (likely a sign-in page) instead of an authenticated user payload.",
    };
  }

  const payload = (await response.json().catch(() => null)) as {
    user?: {
      id?: number | null;
      name?: string | null;
      email?: string | null;
      role?: string | null;
    };
  } | null;

  const user = payload?.user;
  if (
    !user
    || typeof user.id !== "number"
    || user.id <= 0
    || !user.role
    || user.role.toLowerCase() === "anonymous"
  ) {
    return {
      outcome: "expired",
      httpStatus: status,
      reason: "Zendesk returned an anonymous or unauthenticated session.",
    };
  }

  const observedEmail = typeof user.email === "string" ? user.email.trim() : null;
  if (
    params.expectedEmail
    && observedEmail
    && observedEmail.toLowerCase() !== params.expectedEmail.trim().toLowerCase()
  ) {
    return {
      outcome: "invalid",
      httpStatus: status,
      reason: "The authenticated Zendesk user identity does not match the saved connection.",
    };
  }

  return {
    outcome: "valid",
    httpStatus: status,
    verifiedAt: new Date().toISOString(),
    accountName: typeof user.name === "string" ? user.name : null,
    accountEmail: observedEmail,
    role: typeof user.role === "string" ? user.role : null,
  };
}

export interface ZendeskUiStatusBadge {
  label: "Saved" | "Verifying" | "Verified" | "Expired" | "Unavailable" | "Disconnected";
  tone: "emerald" | "amber" | "destructive" | "muted";
}

export function resolveZendeskConnectionBadge(
  state: ZendeskSessionVerificationState,
): ZendeskUiStatusBadge {
  switch (state) {
    case "verified":
      return { label: "Verified", tone: "emerald" };
    case "saved":
      return { label: "Saved", tone: "muted" };
    case "verifying":
      return { label: "Verifying", tone: "muted" };
    case "expired":
      return { label: "Expired", tone: "destructive" };
    case "unavailable":
      return { label: "Unavailable", tone: "amber" };
    case "disconnected":
    default:
      return { label: "Disconnected", tone: "muted" };
  }
}
