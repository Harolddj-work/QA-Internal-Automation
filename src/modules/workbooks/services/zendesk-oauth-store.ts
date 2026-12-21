import "server-only";

import { createHash, randomBytes, randomUUID } from "node:crypto";
import {
  maskSecretKeepPrefix,
  PROTECTED_KEY_VISIBLE_PREFIX,
} from "@/modules/workbooks/services/auth-requirements";

const STATE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const SESSION_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours
const SUBDOMAIN_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;

export interface ZendeskOAuthPendingState {
  state: string;
  userId: string;
  subdomain: string;
  clientId: string;
  clientSecret: string | null;
  redirectUri: string;
  scope: string;
  codeVerifier: string;
  expiresAt: number;
}

export interface ZendeskOAuthSession {
  sessionId: string;
  userId: string;
  subdomain: string;
  scope: string;
  accessToken: string;
  maskedPreview: string;
  expiresAt: number;
}

export interface ZendeskOAuthServerConfig {
  configured: boolean;
  clientId: string;
  clientSecret: string;
  defaultSubdomain: string;
  defaultScope: string;
  configuredRedirectUri: string;
}

const STATE_SYMBOL = Symbol.for("qa.zendesk.oauth.states");
const SESSION_SYMBOL = Symbol.for("qa.zendesk.oauth.sessions");

function getStateMap(): Map<string, ZendeskOAuthPendingState> {
  const g = globalThis as Record<symbol, Map<string, ZendeskOAuthPendingState> | undefined>;
  let map = g[STATE_SYMBOL];
  if (!map) {
    map = new Map();
    g[STATE_SYMBOL] = map;
  }
  return map;
}

function getSessionMap(): Map<string, ZendeskOAuthSession> {
  const g = globalThis as Record<symbol, Map<string, ZendeskOAuthSession> | undefined>;
  let map = g[SESSION_SYMBOL];
  if (!map) {
    map = new Map();
    g[SESSION_SYMBOL] = map;
  }
  return map;
}

function pruneExpired(): void {
  const now = Date.now();
  for (const [key, entry] of getStateMap()) {
    if (entry.expiresAt <= now) getStateMap().delete(key);
  }
  for (const [key, entry] of getSessionMap()) {
    if (entry.expiresAt <= now) getSessionMap().delete(key);
  }
}

export function isValidZendeskSubdomain(value: string): boolean {
  return SUBDOMAIN_PATTERN.test(value.trim());
}

export function getZendeskOAuthServerConfig(): ZendeskOAuthServerConfig {
  const clientId = process.env.ZENDESK_OAUTH_CLIENT_ID?.trim() ?? "";
  const clientSecret = process.env.ZENDESK_OAUTH_CLIENT_SECRET?.trim() ?? "";
  const defaultSubdomain = process.env.ZENDESK_OAUTH_SUBDOMAIN?.trim().toLowerCase() ?? "";
  const defaultScope = process.env.ZENDESK_OAUTH_SCOPES?.trim() || "read";
  const configuredRedirectUri = process.env.ZENDESK_OAUTH_REDIRECT_URI?.trim() ?? "";

  return {
    configured: clientId.length > 0,
    clientId,
    clientSecret,
    defaultSubdomain,
    defaultScope,
    configuredRedirectUri,
  };
}

export function createPkcePair(): { codeVerifier: string; codeChallenge: string } {
  const codeVerifier = randomBytes(32).toString("base64url");
  const codeChallenge = createHash("sha256").update(codeVerifier).digest("base64url");
  return { codeVerifier, codeChallenge };
}

export function createZendeskOAuthState(input: {
  userId: string;
  subdomain: string;
  clientId: string;
  clientSecret?: string | null;
  redirectUri: string;
  scope: string;
}): { pending: ZendeskOAuthPendingState; codeChallenge: string } {
  pruneExpired();
  const { codeVerifier, codeChallenge } = createPkcePair();
  const pending: ZendeskOAuthPendingState = {
    state: randomUUID(),
    userId: input.userId,
    subdomain: input.subdomain.toLowerCase(),
    clientId: input.clientId.trim(),
    clientSecret: input.clientSecret?.trim() || null,
    redirectUri: input.redirectUri,
    scope: input.scope.trim() || "read",
    codeVerifier,
    expiresAt: Date.now() + STATE_TTL_MS,
  };
  getStateMap().set(pending.state, pending);
  return { pending, codeChallenge };
}

export function consumeZendeskOAuthState(
  state: string,
  userId: string,
): ZendeskOAuthPendingState | null {
  pruneExpired();
  const entry = getStateMap().get(state);
  if (!entry) return null;
  getStateMap().delete(state);
  if (entry.userId !== userId || entry.expiresAt <= Date.now()) {
    return null;
  }
  return entry;
}

export function saveZendeskOAuthSession(input: {
  userId: string;
  subdomain: string;
  scope: string;
  accessToken: string;
}): Omit<ZendeskOAuthSession, "accessToken"> {
  pruneExpired();
  const sessionId = randomUUID();
  const maskedPreview = maskSecretKeepPrefix(
    input.accessToken,
    PROTECTED_KEY_VISIBLE_PREFIX,
  );
  const entry: ZendeskOAuthSession = {
    sessionId,
    userId: input.userId,
    subdomain: input.subdomain.toLowerCase(),
    scope: input.scope,
    accessToken: input.accessToken,
    maskedPreview,
    expiresAt: Date.now() + SESSION_TTL_MS,
  };
  getSessionMap().set(sessionId, entry);
  return {
    sessionId: entry.sessionId,
    userId: entry.userId,
    subdomain: entry.subdomain,
    scope: entry.scope,
    maskedPreview: entry.maskedPreview,
    expiresAt: entry.expiresAt,
  };
}

export function getZendeskOAuthSession(
  sessionId: string,
  userId: string,
): ZendeskOAuthSession | null {
  pruneExpired();
  const entry = getSessionMap().get(sessionId);
  if (!entry || entry.userId !== userId || entry.expiresAt <= Date.now()) {
    return null;
  }
  return entry;
}

export function getZendeskOAuthSessionToken(
  sessionId: string,
  userId: string,
): string | null {
  return getZendeskOAuthSession(sessionId, userId)?.accessToken ?? null;
}

export function deleteZendeskOAuthSession(
  sessionId: string,
  userId: string,
): void {
  const entry = getSessionMap().get(sessionId);
  if (entry && entry.userId === userId) {
    getSessionMap().delete(sessionId);
  }
}
