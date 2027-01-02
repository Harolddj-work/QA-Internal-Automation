import type { AuthIdentifierMode } from "../contracts/shared/types/auth.ts";
import type { ExecutionMode } from "../contracts/shared/types/automation.ts";

export interface PublicAppConfig {
  appName: string;
  executionMode: ExecutionMode;
  isSimulated: boolean;
}

export interface AuthServiceConfig {
  apiBaseUrl: string;
  isConfigured: boolean;
  identifierMode: AuthIdentifierMode;
}

export interface SupabasePublicConfig {
  url: string;
  publishableKey: string;
}

export interface SupabaseServerConfig extends SupabasePublicConfig {
  secretKey: string;
}

/**
 * Returns non-sensitive client-safe runtime configuration.
 * Secrets, credentials, and session tokens must never be read or stored here.
 */
export function getPublicAppConfig(): PublicAppConfig {
  const appName =
    process.env.NEXT_PUBLIC_APP_NAME?.trim() || "QA Automation Workbench";

  const rawMode = process.env.NEXT_PUBLIC_EXECUTION_MODE?.trim();
  const executionMode: ExecutionMode =
    rawMode === "playwright-worker" ? "playwright-worker" : "simulated";

  return {
    appName,
    executionMode,
    isSimulated: executionMode === "simulated",
  };
}

/**
 * Returns client-safe authentication endpoint configuration without secrets.
 */
export function getAuthServiceConfig(): AuthServiceConfig {
  const rawBase = process.env.NEXT_PUBLIC_AUTH_API_BASE_URL?.trim() ?? "";
  const apiBaseUrl = rawBase.replace(/\/+$/, "");

  const rawIdentifierMode =
    process.env.NEXT_PUBLIC_AUTH_IDENTIFIER_MODE?.trim();
  const identifierMode: AuthIdentifierMode =
    rawIdentifierMode === "email" ? "email" : "email-or-username";

  return {
    apiBaseUrl,
    isConfigured: apiBaseUrl.length > 0,
    identifierMode,
  };
}

/**
 * Returns validated public Supabase URL and publishable key for browser and server SSR clients.
 * Throws explicit configuration errors when required variables are missing or invalid without
 * exposing actual environment values.
 */
export function getSupabasePublicConfig(): SupabasePublicConfig {
  // Static NEXT_PUBLIC_* property access is required so Next.js inlines values into browser bundles.
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() ?? "";
  if (!url) {
    throw new Error(
      "Supabase configuration error: missing required environment variable NEXT_PUBLIC_SUPABASE_URL.",
    );
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(url);
  } catch {
    throw new Error(
      "Supabase configuration error: NEXT_PUBLIC_SUPABASE_URL must be a valid HTTP(S) URL.",
    );
  }
  if (!["http:", "https:"].includes(parsedUrl.protocol)) {
    throw new Error(
      "Supabase configuration error: NEXT_PUBLIC_SUPABASE_URL must use the HTTP or HTTPS protocol.",
    );
  }

  const publishableKey =
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim() ?? "";
  if (!publishableKey) {
    throw new Error(
      "Supabase configuration error: missing required environment variable NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY.",
    );
  }

  return {
    url: parsedUrl.toString().replace(/\/+$/, ""),
    publishableKey,
  };
}

/**
 * Returns server-only Supabase configuration including SUPABASE_SECRET_KEY.
 * Must only be invoked in server-side runtime contexts.
 */
export function getSupabaseServerConfig(): SupabaseServerConfig {
  if (typeof window !== "undefined") {
    throw new Error(
      "Supabase configuration error: server secret configuration cannot be accessed in a browser context.",
    );
  }

  const { url, publishableKey } = getSupabasePublicConfig();
  const secretKey = process.env.SUPABASE_SECRET_KEY?.trim() ?? "";
  if (!secretKey) {
    throw new Error(
      "Supabase configuration error: missing required server environment variable SUPABASE_SECRET_KEY.",
    );
  }

  return {
    url,
    publishableKey,
    secretKey,
  };
}

/**
 * Resolves the post-invite redirect URL strictly from server-configured env vars
 * (`APP_URL` or `NEXT_PUBLIC_APP_URL`), never from untrusted request headers.
 * Returns `undefined` when unset so Supabase uses the Dashboard-configured Site URL.
 */
export function getConfiguredInviteRedirectUrl(): string | undefined {
  if (typeof window !== "undefined") {
    throw new Error(
      "Supabase configuration error: invite redirect URL resolution is server-only.",
    );
  }

  const rawAppUrl =
    process.env.APP_URL?.trim() ||
    process.env.NEXT_PUBLIC_APP_URL?.trim() ||
    "";

  if (!rawAppUrl) {
    return undefined;
  }

  let parsed: URL;
  try {
    parsed = new URL(rawAppUrl);
  } catch {
    throw new Error(
      "Application configuration error: APP_URL / NEXT_PUBLIC_APP_URL must be a valid HTTP(S) URL.",
    );
  }

  if (
    !["http:", "https:"].includes(parsed.protocol) ||
    !parsed.hostname ||
    parsed.username ||
    parsed.password
  ) {
    throw new Error(
      "Application configuration error: APP_URL / NEXT_PUBLIC_APP_URL must be an HTTP(S) origin without credentials.",
    );
  }

  return `${parsed.origin}/auth/confirm`;
}
