import "server-only";

import { createHash, randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  decryptOAuthSecret,
  encryptOAuthSecret,
} from "@/modules/oauth-library/services/oauth-crypto";
import { isValidZendeskSubdomain } from "@/modules/workbooks/services/zendesk-oauth-store";
import {
  buildDomainScopedCookieHeader,
  isAgentWorkspaceReadyUrl,
  probeZendeskSessionLive,
  type ZendeskSessionValidationOutcome,
  type ZendeskSessionVerificationState,
} from "@/modules/workbooks/services/zendesk-session-core";

export interface ZendeskAccountSessionSummary {
  signedIn: true;
  identityKey?: string;
  subdomain: string;
  accountName: string | null;
  accountEmail: string | null;
  role: string | null;
  signedInAt: string;
  expiresAt: string;
  lastVerifiedAt: string | null;
  verificationState: Exclude<ZendeskSessionVerificationState, "verifying" | "disconnected">;
}

export type ZendeskAccountSessionStatus =
  | ZendeskAccountSessionSummary
  | {
      signedIn: false;
      verificationState?: "expired" | "disconnected";
      subdomain?: string;
      reason?: string;
    };

export interface ZendeskSessionValidationResponse {
  outcome: ZendeskSessionValidationOutcome | "disconnected";
  session: ZendeskAccountSessionSummary | null;
  subdomain: string | null;
  reason?: string;
  httpStatus?: number;
}

export interface MaterializedZendeskStorageState {
  statePath: string;
  subdomain: string;
  sessionRevision: string;
  accountEmail: string | null;
}

interface StoredEncryptedZendeskSession {
  version: 1;
  userId: string;
  identityKey?: string;
  sessionRevision?: string;
  subdomain: string;
  accountName: string | null;
  accountEmail: string | null;
  role: string | null;
  signedInAt: string;
  expiresAt: string;
  lastVerifiedAt?: string | null;
  verificationState?: Exclude<ZendeskSessionVerificationState, "verifying" | "disconnected">;
  storageStateEncrypted: string;
}

const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours local retention policy (not proof of live auth)
const RECENT_VERIFICATION_WINDOW_MS = 30 * 1000; // Avoid redundant live probes within 30s
const INTERACTIVE_LOGIN_TIMEOUT_MS = 3 * 60 * 1000; // 3 minutes
const WORKSPACE_SETTLE_TIMEOUT_MS = 15_000; // Bounded wait for /agent workspace readiness
const SESSION_DIR = path.join(os.tmpdir(), "qa-zendesk-account-sessions");
const CACHE_SYMBOL = Symbol.for("qa.zendesk.account.session.cache");
const LOCK_SYMBOL = Symbol.for("qa.zendesk.account.login.locks");
const WRITE_LOCK_SYMBOL = Symbol.for("qa.zendesk.account.write.locks");

function getCache(): Map<string, StoredEncryptedZendeskSession> {
  const globalRecord = globalThis as Record<
    symbol,
    Map<string, StoredEncryptedZendeskSession> | undefined
  >;
  let map = globalRecord[CACHE_SYMBOL];
  if (!map) {
    map = new Map();
    globalRecord[CACHE_SYMBOL] = map;
  }
  return map;
}

function getLoginLocks(): Set<string> {
  const globalRecord = globalThis as Record<symbol, Set<string> | undefined>;
  let locks = globalRecord[LOCK_SYMBOL];
  if (!locks) {
    locks = new Set();
    globalRecord[LOCK_SYMBOL] = locks;
  }
  return locks;
}

function getWriteLocks(): Map<string, Promise<void>> {
  const globalRecord = globalThis as Record<symbol, Map<string, Promise<void>> | undefined>;
  let locks = globalRecord[WRITE_LOCK_SYMBOL];
  if (!locks) {
    locks = new Map();
    globalRecord[WRITE_LOCK_SYMBOL] = locks;
  }
  return locks;
}

async function withUserSessionLock<T>(userId: string, fn: () => Promise<T>): Promise<T> {
  const locks = getWriteLocks();
  const previous = locks.get(userId) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  locks.set(userId, previous.then(() => current));
  await previous;
  try {
    return await fn();
  } finally {
    release();
    if (locks.get(userId) === current) {
      locks.delete(userId);
    }
  }
}

function normalizeIdentityKey(identityKey?: string | null): string {
  const trimmed = identityKey?.trim().toLowerCase();
  if (!trimmed || trimmed === "default") return "default";
  if (!/^[a-z][a-z0-9_-]{0,47}$/.test(trimmed)) {
    throw new Error("Invalid identity alias.");
  }
  return trimmed;
}

function cacheKeyFor(userId: string, identityKey?: string | null): string {
  const normalized = normalizeIdentityKey(identityKey);
  return normalized === "default" ? userId : `${userId}::${normalized}`;
}

function sessionFilePath(userId: string, identityKey?: string | null): string {
  const key = cacheKeyFor(userId, identityKey);
  const hash = createHash("sha256").update(key).digest("hex");
  return path.join(SESSION_DIR, `${hash}.json`);
}

function normalizeSubdomain(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//i, "")
    .split("/")[0]!
    .replace(/\.zendesk\.com$/i, "")
    .trim();
}

function toSummary(record: StoredEncryptedZendeskSession): ZendeskAccountSessionSummary {
  const lastVerifiedAt = record.lastVerifiedAt ?? null;
  const verificationState = record.verificationState
    ?? (lastVerifiedAt ? "verified" : "saved");
  return {
    signedIn: true,
    ...(record.identityKey && record.identityKey !== "default" ? { identityKey: record.identityKey } : {}),
    subdomain: record.subdomain,
    accountName: record.accountName,
    accountEmail: record.accountEmail,
    role: record.role,
    signedInAt: record.signedInAt,
    expiresAt: record.expiresAt,
    lastVerifiedAt,
    verificationState,
  };
}

async function readStoredSession(
  userId: string,
  identityKey?: string | null,
): Promise<StoredEncryptedZendeskSession | null> {
  const normalizedIdentity = normalizeIdentityKey(identityKey);
  const cKey = cacheKeyFor(userId, normalizedIdentity);
  const cache = getCache();
  const cached = cache.get(cKey);
  if (cached) {
    if (Date.parse(cached.expiresAt) > Date.now()) {
      return cached;
    }
    cache.delete(cKey);
  }

  try {
    const raw = await readFile(sessionFilePath(userId, normalizedIdentity), "utf8");
    const parsed = JSON.parse(raw) as Partial<StoredEncryptedZendeskSession>;
    const storedIdentity = normalizeIdentityKey(parsed.identityKey);
    if (
      parsed.version !== 1
      || parsed.userId !== userId
      || storedIdentity !== normalizedIdentity
      || typeof parsed.subdomain !== "string"
      || typeof parsed.storageStateEncrypted !== "string"
      || typeof parsed.expiresAt !== "string"
      || Date.parse(parsed.expiresAt) <= Date.now()
    ) {
      await rm(sessionFilePath(userId, normalizedIdentity), { force: true }).catch(() => undefined);
      return null;
    }
    const valid: StoredEncryptedZendeskSession = {
      ...(parsed as StoredEncryptedZendeskSession),
      identityKey: normalizedIdentity,
      sessionRevision: parsed.sessionRevision || parsed.signedInAt || "legacy",
      lastVerifiedAt: parsed.lastVerifiedAt ?? null,
      verificationState: parsed.verificationState ?? "saved",
    };
    cache.set(cKey, valid);
    return valid;
  } catch {
    return null;
  }
}

async function writeStoredSessionAtomically(
  record: StoredEncryptedZendeskSession,
): Promise<void> {
  await mkdir(SESSION_DIR, { recursive: true, mode: 0o700 });
  const normalizedIdentity = normalizeIdentityKey(record.identityKey);
  const target = sessionFilePath(record.userId, normalizedIdentity);
  const tmpTarget = `${target}.${process.pid}.${randomUUID()}.tmp`;
  const normalizedRecord: StoredEncryptedZendeskSession = {
    ...record,
    identityKey: normalizedIdentity,
  };
  await writeFile(tmpTarget, JSON.stringify(normalizedRecord), {
    encoding: "utf8",
    mode: 0o600,
  });
  await rename(tmpTarget, target);
  getCache().set(cacheKeyFor(record.userId, normalizedIdentity), normalizedRecord);
}

// Omitted identities use Admin. Explicit aliases still address their own
// records so managing an older "default" card cannot sign out Admin.
async function preferredIdentity(userId: string, identityKey?: string | null) {
  if (!identityKey?.trim() && await readStoredSession(userId, "admin")) return "admin";
  return normalizeIdentityKey(identityKey);
}

export function transferAgentSessionKey(userId: string): string {
  return `${userId}:transfer`;
}

export async function getZendeskAccountSessionStatus(
  userId: string,
  identityKey?: string | null,
): Promise<ZendeskAccountSessionStatus> {
  const stored = await readStoredSession(userId, await preferredIdentity(userId, identityKey));
  if (!stored) return { signedIn: false, verificationState: "disconnected" };
  return toSummary(stored);
}

/**
 * Lists all active saved Zendesk account sessions belonging strictly to `userId`
 * (including `default` and any named G3 aliases like `primary` or `observer`).
 * Never exposes encrypted storage state, cookies, or credentials.
 */
export async function listZendeskAccountSessions(
  userId: string,
): Promise<ZendeskAccountSessionSummary[]> {
  const byAlias = new Map<string, StoredEncryptedZendeskSession>();
  const now = Date.now();

  const consider = (record: StoredEncryptedZendeskSession | null | undefined) => {
    if (!record || record.version !== 1 || record.userId !== userId) return;
    const expiresAtMs = Date.parse(record.expiresAt);
    if (!Number.isFinite(expiresAtMs) || expiresAtMs <= now) return;
    let alias: string;
    try {
      alias = normalizeIdentityKey(record.identityKey);
    } catch {
      return;
    }
    const existing = byAlias.get(alias);
    if (!existing || Date.parse(record.signedInAt) >= Date.parse(existing.signedInAt)) {
      byAlias.set(alias, { ...record, identityKey: alias });
    }
  };

  for (const cached of getCache().values()) {
    consider(cached);
  }

  try {
    const entries = await readdir(SESSION_DIR);
    for (const file of entries) {
      if (!file.endsWith(".json")) continue;
      try {
        const raw = await readFile(path.join(SESSION_DIR, file), "utf8");
        const parsed = JSON.parse(raw) as StoredEncryptedZendeskSession;
        consider(parsed);
      } catch {
        // Ignore unreadable/corrupt unrelated session files
      }
    }
  } catch {
    // SESSION_DIR may not exist yet for a fresh user
  }

  return [...byAlias.entries()]
    .sort(([a], [b]) => {
      if (a === "default" && b !== "default") return -1;
      if (b === "default" && a !== "default") return 1;
      return a.localeCompare(b);
    })
    .map(([, record]) => toSummary(record));
}

export async function clearZendeskAccountSession(
  userId: string,
  identityKey?: string | null,
): Promise<void> {
  const normalizedIdentity = await preferredIdentity(userId, identityKey);
  const lockKey = cacheKeyFor(userId, normalizedIdentity);
  await withUserSessionLock(lockKey, async () => {
    getCache().delete(lockKey);
    await rm(sessionFilePath(userId, normalizedIdentity), { force: true }).catch(() => undefined);
  });
}

export async function clearZendeskAccountSessionIfMatching(
  userId: string,
  expectedRevision: string,
  identityKey?: string | null,
): Promise<boolean> {
  const normalizedIdentity = await preferredIdentity(userId, identityKey);
  const lockKey = cacheKeyFor(userId, normalizedIdentity);
  return withUserSessionLock(lockKey, async () => {
    const current = await readStoredSession(userId, normalizedIdentity);
    if (!current || current.sessionRevision !== expectedRevision) {
      return false;
    }
    getCache().delete(lockKey);
    await rm(sessionFilePath(userId, normalizedIdentity), { force: true }).catch(() => undefined);
    return true;
  });
}

/**
 * Performs a bounded, read-only live authentication probe against Zendesk to
 * verify whether the user's saved session is still accepted. Preserves the
 * saved session on temporary network/429/5xx or 403 permission responses, and
 * clears stale credentials only when expiration/rejection is confirmed.
 */
export async function validateZendeskAccountSession(
  userId: string,
  options?: {
    expectedSubdomain?: string | null;
    forceRefresh?: boolean;
    fetchFn?: typeof fetch;
    identityKey?: string | null;
  },
): Promise<ZendeskSessionValidationResponse> {
  const normalizedIdentity = await preferredIdentity(userId, options?.identityKey);
  const stored = await readStoredSession(userId, normalizedIdentity);
  if (!stored) {
    return {
      outcome: "disconnected",
      session: null,
      subdomain: null,
      reason: "No saved Zendesk Account session found.",
    };
  }

  const expectedSubdomain = options?.expectedSubdomain
    ? normalizeSubdomain(options.expectedSubdomain)
    : null;
  if (expectedSubdomain && stored.subdomain !== expectedSubdomain) {
    return {
      outcome: "invalid",
      session: toSummary(stored),
      subdomain: stored.subdomain,
      reason: `Your saved session is for ${stored.subdomain}.zendesk.com, but this run targets ${expectedSubdomain}.zendesk.com. Reconnect in Connections.`,
    };
  }

  // Avoid redundant probes when the session was verified within the last 30s.
  if (
    !options?.forceRefresh
    && stored.verificationState === "verified"
    && stored.lastVerifiedAt
    && Date.now() - Date.parse(stored.lastVerifiedAt) < RECENT_VERIFICATION_WINDOW_MS
  ) {
    return {
      outcome: "valid",
      session: toSummary(stored),
      subdomain: stored.subdomain,
    };
  }

  let plaintextState: string;
  try {
    plaintextState = decryptOAuthSecret(stored.storageStateEncrypted);
  } catch {
    await clearZendeskAccountSessionIfMatching(userId, stored.sessionRevision ?? "", normalizedIdentity);
    return {
      outcome: "invalid",
      session: null,
      subdomain: stored.subdomain,
      reason: "The saved Zendesk session could not be decrypted. Reconnect your account in Connections.",
    };
  }

  const probe = await probeZendeskSessionLive({
    subdomain: stored.subdomain,
    storageStateJson: plaintextState,
    expectedEmail: stored.accountEmail,
    ...(options?.fetchFn ? { fetchFn: options.fetchFn } : {}),
  });

  if (probe.outcome === "valid") {
    const updated = await withUserSessionLock(cacheKeyFor(userId, normalizedIdentity), async () => {
      const current = await readStoredSession(userId, normalizedIdentity);
      if (!current || current.sessionRevision !== stored.sessionRevision) {
        return current;
      }
      const next: StoredEncryptedZendeskSession = {
        ...current,
        accountName: probe.accountName ?? current.accountName,
        accountEmail: probe.accountEmail ?? current.accountEmail,
        role: probe.role ?? current.role,
        lastVerifiedAt: probe.verifiedAt ?? new Date().toISOString(),
        verificationState: "verified",
      };
      await writeStoredSessionAtomically(next);
      return next;
    });
    return {
      outcome: "valid",
      session: updated ? toSummary(updated) : toSummary(stored),
      subdomain: stored.subdomain,
      httpStatus: probe.httpStatus,
    };
  }

  if (probe.outcome === "expired" || probe.outcome === "invalid") {
    await clearZendeskAccountSessionIfMatching(userId, stored.sessionRevision ?? "", normalizedIdentity);
    return {
      outcome: probe.outcome,
      session: null,
      subdomain: stored.subdomain,
      httpStatus: probe.httpStatus,
      reason:
        probe.reason
        ?? "Your Zendesk session is no longer valid. Reconnect your account in Connections before running these test cases.",
    };
  }

  // Temporary unavailability (network, 429, 5xx) or HTTP 403 permission denial:
  // preserve the saved session rather than deleting a potentially valid session.
  if (probe.outcome === "unavailable") {
    await withUserSessionLock(cacheKeyFor(userId, normalizedIdentity), async () => {
      const current = await readStoredSession(userId, normalizedIdentity);
      if (!current || current.sessionRevision !== stored.sessionRevision) return;
      await writeStoredSessionAtomically({
        ...current,
        verificationState: "unavailable",
      });
    });
  }

  const latest = await readStoredSession(userId, normalizedIdentity);
  return {
    outcome: probe.outcome,
    session: latest ? toSummary(latest) : toSummary(stored),
    subdomain: stored.subdomain,
    httpStatus: probe.httpStatus,
    reason: probe.reason,
  };
}

/**
 * Decrypts the user's saved Zendesk browser session (`storageState`) into a
 * temporary `0o600` JSON file inside the run's scratch directory along with
 * revision metadata for safe post-run refresh or invalidation.
 */
export async function materializeZendeskStorageStateWithMeta(
  userId: string,
  targetDirectory: string,
  identityKey?: string | null,
): Promise<MaterializedZendeskStorageState | null> {
  const normalizedIdentity = await preferredIdentity(userId, identityKey);
  const stored = await readStoredSession(userId, normalizedIdentity);
  if (!stored) return null;

  let plaintextState: string;
  try {
    plaintextState = decryptOAuthSecret(stored.storageStateEncrypted);
  } catch {
    await clearZendeskAccountSessionIfMatching(userId, stored.sessionRevision ?? "", normalizedIdentity);
    return null;
  }

  await mkdir(targetDirectory, { recursive: true, mode: 0o700 });
  const suffix = normalizedIdentity === "default" ? "" : `-${normalizedIdentity}`;
  const statePath = path.join(targetDirectory, `zendesk-storage-state${suffix}.json`);
  await writeFile(statePath, plaintextState, { encoding: "utf8", mode: 0o600 });
  return {
    statePath,
    subdomain: stored.subdomain,
    sessionRevision: stored.sessionRevision ?? stored.signedInAt,
    accountEmail: stored.accountEmail,
  };
}

/**
 * Materializes multiple explicitly requested authorized identity sessions into
 * isolated `0o600` files inside `targetDirectory`. Missing identities are
 * omitted (fail-closed in runner) rather than substituting another account.
 */
export async function materializeZendeskIdentityStorageStates(
  userId: string,
  targetDirectory: string,
  requestedAliases: Iterable<string>,
): Promise<Record<string, MaterializedZendeskStorageState>> {
  const materialized: Record<string, MaterializedZendeskStorageState> = {};
  const uniqueAliases = new Set<string>();
  for (const raw of requestedAliases) {
    uniqueAliases.add(normalizeIdentityKey(raw));
  }
  for (const alias of uniqueAliases) {
    const meta = await materializeZendeskStorageStateWithMeta(userId, targetDirectory, alias === "default" ? undefined : alias);
    if (meta) {
      materialized[alias] = meta;
    }
  }
  return materialized;
}

export async function materializeZendeskStorageStateFile(
  userId: string,
  targetDirectory: string,
): Promise<string | null> {
  const materialized = await materializeZendeskStorageStateWithMeta(userId, targetDirectory);
  return materialized?.statePath ?? null;
}

/**
 * Securely persists rotated session cookies captured during an execution run.
 * Guards against stale runs overwriting a newer session and refuses to restore
 * a session that the user explicitly disconnected during the run.
 */
export async function refreshZendeskStorageStateFromFile(
  userId: string,
  statePath: string,
  expectedSubdomain: string,
  expectedRevision: string,
  identityKey?: string | null,
): Promise<boolean> {
  const normalizedIdentity = await preferredIdentity(userId, identityKey);
  let refreshedJson: string;
  try {
    refreshedJson = await readFile(statePath, "utf8");
  } catch {
    return false;
  }

  const normalizedSubdomain = normalizeSubdomain(expectedSubdomain);
  const targetHost = `${normalizedSubdomain}.zendesk.com`;
  const { matchedCookieCount } = buildDomainScopedCookieHeader(refreshedJson, targetHost);
  if (matchedCookieCount === 0) {
    return false;
  }

  return withUserSessionLock(cacheKeyFor(userId, normalizedIdentity), async () => {
    const current = await readStoredSession(userId, normalizedIdentity);
    // Never restore a disconnected session or overwrite a newer interactive sign-in.
    if (
      !current
      || current.subdomain !== normalizedSubdomain
      || current.sessionRevision !== expectedRevision
    ) {
      return false;
    }

    const sealed = encryptOAuthSecret(refreshedJson);
    const nowIso = new Date().toISOString();
    await writeStoredSessionAtomically({
      ...current,
      storageStateEncrypted: sealed.encrypted,
      lastVerifiedAt: nowIso,
      verificationState: "verified",
    });
    return true;
  });
}

/**
 * Opens a visible Chromium window to `https://<subdomain>.zendesk.com/agent` so
 * a QA user can sign in normally (password, SSO, or 2FA). Waits until both the
 * authenticated user endpoint AND the Zendesk Agent Workspace page are ready
 * before capturing and encrypting `storageState`, then closes the window.
 */
export async function startInteractiveZendeskBrowserLogin(
  userId: string,
  rawSubdomain: string,
  identityKey?: string | null,
): Promise<
  | { ok: true; session: ZendeskAccountSessionSummary }
  | { ok: false; status: number; error: string }
> {
  const normalizedIdentity = normalizeIdentityKey(identityKey);
  const lockKey = cacheKeyFor(userId, normalizedIdentity);
  if (process.env.VERCEL === "1") {
    return {
      ok: false,
      status: 400,
      error:
        "Interactive Zendesk browser sign-in is only available when running the workbench locally.",
    };
  }

  const subdomain = normalizeSubdomain(rawSubdomain);
  if (!subdomain || !isValidZendeskSubdomain(subdomain)) {
    return {
      ok: false,
      status: 400,
      error: "Enter a valid Zendesk site name (for example: con-blinkcx1).",
    };
  }

  const locks = getLoginLocks();
  if (locks.has(userId)) {
    return {
      ok: false,
      status: 409,
      error:
        "A Zendesk sign-in window is already open for your account. Complete or close it first.",
    };
  }

  locks.add(userId);
  let browser: import("playwright").Browser | undefined;
  try {
    const { chromium } = await import("playwright");
    browser = await chromium.launch({
      headless: false,
      timeout: 20_000,
    });

    const context = await browser.newContext({
      viewport: { width: 1120, height: 780 },
    });
    const page = await context.newPage();

    let closedByUser = false;
    page.on("close", () => {
      closedByUser = true;
    });
    browser.on("disconnected", () => {
      closedByUser = true;
    });

    await page
      .goto(`https://${subdomain}.zendesk.com/agent`, {
        waitUntil: "domcontentloaded",
        timeout: 30_000,
      })
      .catch(() => undefined);

    const deadline = Date.now() + INTERACTIVE_LOGIN_TIMEOUT_MS;
    let verifiedUser: {
      name: string | null;
      email: string | null;
      role: string | null;
    } | null = null;
    let verificationStatus: number | undefined;

    while (Date.now() < deadline) {
      if (closedByUser || !browser.isConnected()) {
        return {
          ok: false,
          status: 400,
          error: "Zendesk sign-in window was closed before login finished.",
        };
      }

      try {
        const meResponse = await context.request.get(
          `https://${subdomain}.zendesk.com/api/v2/users/me.json`,
          { timeout: 6000 },
        );
        verificationStatus = meResponse.status();
        if (meResponse.ok()) {
          const payload = (await meResponse.json().catch(() => null)) as {
            user?: {
              id?: number | null;
              name?: string | null;
              email?: string | null;
              role?: string | null;
            };
          } | null;
          const user = payload?.user;
          if (
            user
            && typeof user.id === "number"
            && user.id > 0
            && user.role
            && user.role.toLowerCase() !== "anonymous"
          ) {
            verifiedUser = {
              name: typeof user.name === "string" ? user.name : null,
              email: typeof user.email === "string" ? user.email : null,
              role: typeof user.role === "string" ? user.role : null,
            };
            break;
          }
        }
      } catch {
        // Ignore transient network errors while user completes SSO/2FA redirects.
      }

      await new Promise<void>((resolve) => setTimeout(resolve, 1200));
    }

    if (!verifiedUser) {
      const site = `${subdomain}.zendesk.com`;
      const detail = verificationStatus === 403
        ? `Zendesk denied the account check for ${site} (HTTP 403). Sign in with a test account that can access this site.`
        : `Workbench could not verify a signed-in session for ${site}. Complete sign-in and any verification prompts in the window opened by Workbench.`;
      return {
        ok: false,
        status: 408,
        error: `${detail} The sign-in window timed out after 3 minutes.`,
      };
    }

    // Wait for Agent Workspace navigation to settle (not on /auth/ or /access/ challenge)
    // before capturing storageState so workspace cookies and localStorage are complete.
    const settleDeadline = Math.min(deadline, Date.now() + WORKSPACE_SETTLE_TIMEOUT_MS);
    while (Date.now() < settleDeadline) {
      if (closedByUser || !browser.isConnected()) {
        return {
          ok: false,
          status: 400,
          error: "Zendesk sign-in window was closed before Agent Workspace finished loading.",
        };
      }
      const currentUrl = page.url();
      const loginInputVisible = await page
        .locator('#user_email, input[type="password"]')
        .first()
        .isVisible()
        .catch(() => false);
      if (isAgentWorkspaceReadyUrl(currentUrl, subdomain) && !loginInputVisible) {
        await page.waitForLoadState("domcontentloaded", { timeout: 3000 }).catch(() => undefined);
        // Brief settle pause for post-redirect workspace cookies/localStorage writes.
        await new Promise<void>((resolve) => setTimeout(resolve, 800));
        break;
      }
      await new Promise<void>((resolve) => setTimeout(resolve, 500));
    }

    if (!isAgentWorkspaceReadyUrl(page.url(), subdomain)) {
      return {
        ok: false,
        status: 408,
        error: `Zendesk authenticated the account, but Agent Workspace (${subdomain}.zendesk.com/agent) did not finish loading. Try signing in again.`,
      };
    }

    const storageState = await context.storageState();
    const serializedState = JSON.stringify(storageState);
    const { matchedCookieCount } = buildDomainScopedCookieHeader(
      serializedState,
      `${subdomain}.zendesk.com`,
    );
    if (matchedCookieCount === 0) {
      return {
        ok: false,
        status: 500,
        error: `No session cookies were captured for ${subdomain}.zendesk.com. Try signing in again.`,
      };
    }

    const sealed = encryptOAuthSecret(serializedState);
    const now = new Date();
    const nowIso = now.toISOString();
    const expiresAt = new Date(now.getTime() + SESSION_TTL_MS).toISOString();

    const record: StoredEncryptedZendeskSession = {
      version: 1,
      userId,
      identityKey: normalizedIdentity,
      sessionRevision: randomUUID(),
      subdomain,
      accountName: verifiedUser.name,
      accountEmail: verifiedUser.email,
      role: verifiedUser.role,
      signedInAt: nowIso,
      expiresAt,
      lastVerifiedAt: nowIso,
      verificationState: "verified",
      storageStateEncrypted: sealed.encrypted,
    };

    await withUserSessionLock(lockKey, () => writeStoredSessionAtomically(record));

    return {
      ok: true,
      session: toSummary(record),
    };
  } catch (error) {
    return {
      ok: false,
      status: 500,
      error:
        error instanceof Error
          ? error.message
          : "Unable to open the Zendesk sign-in browser window.",
    };
  } finally {
    locks.delete(userId);
    if (browser) {
      await browser.close().catch(() => undefined);
    }
  }
}
