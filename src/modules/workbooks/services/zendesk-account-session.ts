import "server-only";

import { createHash } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  decryptOAuthSecret,
  encryptOAuthSecret,
} from "@/modules/oauth-library/services/oauth-crypto";
import { isValidZendeskSubdomain } from "@/modules/workbooks/services/zendesk-oauth-store";

export interface ZendeskAccountSessionSummary {
  signedIn: true;
  subdomain: string;
  accountName: string | null;
  accountEmail: string | null;
  role: string | null;
  signedInAt: string;
  expiresAt: string;
}

export type ZendeskAccountSessionStatus =
  | ZendeskAccountSessionSummary
  | { signedIn: false };

interface StoredEncryptedZendeskSession {
  version: 1;
  userId: string;
  subdomain: string;
  accountName: string | null;
  accountEmail: string | null;
  role: string | null;
  signedInAt: string;
  expiresAt: string;
  storageStateEncrypted: string;
}

const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours
const INTERACTIVE_LOGIN_TIMEOUT_MS = 3 * 60 * 1000; // 3 minutes
const SESSION_DIR = path.join(os.tmpdir(), "qa-zendesk-account-sessions");
const CACHE_SYMBOL = Symbol.for("qa.zendesk.account.session.cache");
const LOCK_SYMBOL = Symbol.for("qa.zendesk.account.login.locks");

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

function sessionFilePath(userId: string): string {
  const hash = createHash("sha256").update(userId).digest("hex");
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

async function readStoredSession(
  userId: string,
): Promise<StoredEncryptedZendeskSession | null> {
  const cache = getCache();
  const cached = cache.get(userId);
  if (cached) {
    if (Date.parse(cached.expiresAt) > Date.now()) {
      return cached;
    }
    cache.delete(userId);
  }

  try {
    const raw = await readFile(sessionFilePath(userId), "utf8");
    const parsed = JSON.parse(raw) as Partial<StoredEncryptedZendeskSession>;
    if (
      parsed.version !== 1
      || parsed.userId !== userId
      || typeof parsed.subdomain !== "string"
      || typeof parsed.storageStateEncrypted !== "string"
      || typeof parsed.expiresAt !== "string"
      || Date.parse(parsed.expiresAt) <= Date.now()
    ) {
      await rm(sessionFilePath(userId), { force: true }).catch(() => undefined);
      return null;
    }
    const valid = parsed as StoredEncryptedZendeskSession;
    cache.set(userId, valid);
    return valid;
  } catch {
    return null;
  }
}

async function writeStoredSession(
  record: StoredEncryptedZendeskSession,
): Promise<void> {
  await mkdir(SESSION_DIR, { recursive: true, mode: 0o700 });
  const target = sessionFilePath(record.userId);
  await writeFile(target, JSON.stringify(record), {
    encoding: "utf8",
    mode: 0o600,
  });
  getCache().set(record.userId, record);
}

export async function getZendeskAccountSessionStatus(
  userId: string,
): Promise<ZendeskAccountSessionStatus> {
  const stored = await readStoredSession(userId);
  if (!stored) return { signedIn: false };
  return {
    signedIn: true,
    subdomain: stored.subdomain,
    accountName: stored.accountName,
    accountEmail: stored.accountEmail,
    role: stored.role,
    signedInAt: stored.signedInAt,
    expiresAt: stored.expiresAt,
  };
}

export async function clearZendeskAccountSession(userId: string): Promise<void> {
  getCache().delete(userId);
  await rm(sessionFilePath(userId), { force: true }).catch(() => undefined);
}

/**
 * Decrypts the user's saved Zendesk browser session (`storageState`) into a
 * temporary `0o600` JSON file inside the run's scratch directory so Playwright
 * can authenticate direct Zendesk API calls without exposing cookies to the UI.
 */
export async function materializeZendeskStorageStateFile(
  userId: string,
  targetDirectory: string,
): Promise<string | null> {
  const stored = await readStoredSession(userId);
  if (!stored) return null;

  let plaintextState: string;
  try {
    plaintextState = decryptOAuthSecret(stored.storageStateEncrypted);
  } catch {
    await clearZendeskAccountSession(userId);
    return null;
  }

  await mkdir(targetDirectory, { recursive: true, mode: 0o700 });
  const statePath = path.join(targetDirectory, "zendesk-storage-state.json");
  await writeFile(statePath, plaintextState, { encoding: "utf8", mode: 0o600 });
  return statePath;
}

/**
 * Opens a visible Chromium window to `https://<subdomain>.zendesk.com/agent` so
 * a QA user can sign in normally (password, SSO, or 2FA). Automatically captures
 * and encrypts the authenticated Zendesk session as soon as login completes,
 * then closes the sign-in window.
 */
export async function startInteractiveZendeskBrowserLogin(
  userId: string,
  rawSubdomain: string,
): Promise<
  | { ok: true; session: ZendeskAccountSessionSummary }
  | { ok: false; status: number; error: string }
> {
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

    const storageState = await context.storageState();
    const sealed = encryptOAuthSecret(JSON.stringify(storageState));
    const now = new Date();
    const expiresAt = new Date(now.getTime() + SESSION_TTL_MS).toISOString();

    const record: StoredEncryptedZendeskSession = {
      version: 1,
      userId,
      subdomain,
      accountName: verifiedUser.name,
      accountEmail: verifiedUser.email,
      role: verifiedUser.role,
      signedInAt: now.toISOString(),
      expiresAt,
      storageStateEncrypted: sealed.encrypted,
    };

    await writeStoredSession(record);

    return {
      ok: true,
      session: {
        signedIn: true,
        subdomain: record.subdomain,
        accountName: record.accountName,
        accountEmail: record.accountEmail,
        role: record.role,
        signedInAt: record.signedInAt,
        expiresAt: record.expiresAt,
      },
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
