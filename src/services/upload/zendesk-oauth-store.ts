import "server-only";

import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from "node:crypto";
import {
  maskSecretKeepPrefix,
  PROTECTED_KEY_VISIBLE_PREFIX,
} from "@/services/upload/auth-requirements";

import { createSupabaseAdminClient } from "@/lib/supabase/admin";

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

const useSharedStore = process.env.VERCEL === "1";
const TABLE = "zendesk_oauth_entries";
type EntryKind = "state" | "session";

function encryptionKey() {
  const secret = process.env.SUPABASE_SECRET_KEY?.trim();
  if (!secret) throw new Error("Zendesk OAuth storage is not configured.");
  return createHash("sha256").update("zendesk-oauth-storage:").update(secret).digest();
}

async function storeEntry(kind: EntryKind, id: string, entry: { userId: string; expiresAt: number }) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(entry), "utf8"), cipher.final()]);
  const payload = Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString("base64");
  const db = createSupabaseAdminClient();
  const { error: cleanupError } = await db.from(TABLE).delete().lte("expires_at", new Date().toISOString());
  if (cleanupError) throw new Error("Unable to clean up Zendesk OAuth storage.");
  const { error } = await db.from(TABLE).insert({
    id, kind, user_id: entry.userId, expires_at: new Date(entry.expiresAt).toISOString(), payload,
  });
  if (error) throw new Error("Unable to save Zendesk OAuth data.");
}

async function readEntry<T>(kind: EntryKind, id: string, userId: string, consume = false): Promise<T | null> {
  const db = createSupabaseAdminClient();
  const query = consume ? db.from(TABLE).delete().select("payload") : db.from(TABLE).select("payload");
  const { data, error } = await query.eq("kind", kind).eq("id", id).eq("user_id", userId)
    .gt("expires_at", new Date().toISOString()).maybeSingle();
  if (error) throw new Error("Unable to retrieve Zendesk OAuth data.");
  if (!data) return null;
  const payload = Buffer.from(data.payload, "base64");
  const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), payload.subarray(0, 12));
  decipher.setAuthTag(payload.subarray(12, 28));
  return JSON.parse(Buffer.concat([decipher.update(payload.subarray(28)), decipher.final()]).toString("utf8")) as T;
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

export async function createZendeskOAuthState(input: {
  userId: string;
  subdomain: string;
  clientId: string;
  clientSecret?: string | null;
  redirectUri: string;
  scope: string;
}): Promise<{ pending: ZendeskOAuthPendingState; codeChallenge: string }> {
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
  if (useSharedStore) await storeEntry("state", pending.state, pending);
  else getStateMap().set(pending.state, pending);
  return { pending, codeChallenge };
}

export async function consumeZendeskOAuthState(
  state: string,
  userId: string,
): Promise<ZendeskOAuthPendingState | null> {
  if (useSharedStore) return readEntry("state", state, userId, true);
  pruneExpired();
  const entry = getStateMap().get(state);
  if (!entry) return null;
  getStateMap().delete(state);
  if (entry.userId !== userId || entry.expiresAt <= Date.now()) {
    return null;
  }
  return entry;
}

export async function saveZendeskOAuthSession(input: {
  userId: string;
  subdomain: string;
  scope: string;
  accessToken: string;
}): Promise<Omit<ZendeskOAuthSession, "accessToken">> {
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
  if (useSharedStore) await storeEntry("session", sessionId, entry);
  else getSessionMap().set(sessionId, entry);
  return {
    sessionId: entry.sessionId,
    userId: entry.userId,
    subdomain: entry.subdomain,
    scope: entry.scope,
    maskedPreview: entry.maskedPreview,
    expiresAt: entry.expiresAt,
  };
}

export async function getZendeskOAuthSessionToken(
  sessionId: string,
  userId: string,
): Promise<string | null> {
  if (useSharedStore) {
    const entry = await readEntry<ZendeskOAuthSession>("session", sessionId, userId);
    return entry?.accessToken ?? null;
  }
  pruneExpired();
  const entry = getSessionMap().get(sessionId);
  if (!entry || entry.userId !== userId || entry.expiresAt <= Date.now()) {
    return null;
  }
  return entry.accessToken;
}

export async function deleteZendeskOAuthSession(
  sessionId: string,
  userId: string,
): Promise<void> {
  if (useSharedStore) {
    const { error } = await createSupabaseAdminClient().from(TABLE).delete()
      .eq("kind", "session").eq("id", sessionId).eq("user_id", userId);
    if (error) throw new Error("Unable to disconnect Zendesk OAuth.");
    return;
  }
  const entry = getSessionMap().get(sessionId);
  if (entry && entry.userId === userId) {
    getSessionMap().delete(sessionId);
  }
}
