import "server-only";

import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { Browser } from "playwright";
import { decryptOAuthSecret, encryptOAuthSecret } from "@/modules/oauth-library/services/oauth-crypto";
import {
  browserAccountProviderForUrl,
  browserAccountProviderIds,
  browserAccountProviders,
  browserAccountStateVariable,
  isBrowserAccountSignInUrl,
  type BrowserAccountProvider,
} from "../../../../apps/worker/src/execution/browser-account-session";
import { probeBrowserAccount, type BrowserAccountProbeOutcome } from "../../../../apps/worker/src/execution/browser-account-probe";
import { browserAccountForAuthoringSource, type BrowserAuthoringSource } from "../../../../apps/worker/src/conversion/utils/browser-authoring";

const sessionDurationMs = 12 * 60 * 60 * 1000;
const loginTimeoutMs = 3 * 60 * 1000;
const lockKey = Symbol.for("qa.browser.account.login.locks");
const loginState = globalThis as typeof globalThis & { [lockKey]?: Set<string> };
const loginLocks = loginState[lockKey] ??= new Set<string>();

type SavedSession = { expiresAt: string; encryptedState: string };
type LoginResult = { ok: true; expiresAt: string } | { ok: false; status: number; error: string };

function sessionPath(provider: BrowserAccountProvider, userId: string) {
  const key = createHash("sha256").update(userId).digest("hex");
  return path.join(os.tmpdir(), `qa-${provider}-account-sessions`, `${key}.json`);
}

async function readSession(provider: BrowserAccountProvider, userId: string): Promise<SavedSession | null> {
  try {
    const value = JSON.parse(await readFile(sessionPath(provider, userId), "utf8")) as Partial<SavedSession> | null;
    if (typeof value?.encryptedState !== "string" || typeof value.expiresAt !== "string" || !(Date.parse(value.expiresAt) > Date.now())) return null;
    return { expiresAt: value.expiresAt, encryptedState: value.encryptedState };
  } catch {
    return null;
  }
}

export async function getBrowserAccountSessionStatus(provider: BrowserAccountProvider, userId: string) {
  const session = await readSession(provider, userId);
  return session ? { signedIn: true, expiresAt: session.expiresAt } : { signedIn: false };
}

export async function verifyBrowserAccountSessions(
  userId: string,
  providers: Iterable<BrowserAccountProvider>,
  signal?: AbortSignal,
  materialized?: Readonly<Record<string, string | undefined>>,
): Promise<{ provider: BrowserAccountProvider; outcome: BrowserAccountProbeOutcome }[]> {
  type StorageState = NonNullable<Parameters<Browser["newContext"]>[0]>["storageState"];
  const entries = await Promise.all(Array.from(new Set(providers), async provider => {
    let state: StorageState;
    if (materialized) {
      state = materialized[browserAccountStateVariable(provider)];
    } else {
      const saved = await readSession(provider, userId);
      if (saved) {
        try {
          state = JSON.parse(decryptOAuthSecret(saved.encryptedState)) as StorageState;
        } catch {
          state = undefined;
        }
      }
    }
    return { provider, state };
  }));
  signal?.throwIfAborted();
  if (!entries.some(entry => entry.state)) return entries.map(({ provider }) => ({ provider, outcome: "reconnect" }));

  let browser: Browser | undefined;
  try {
    const { chromium } = await import("playwright");
    const launched = await chromium.launch({ headless: true, timeout: 10_000 });
    browser = launched;
    signal?.throwIfAborted();
    return await Promise.all(entries.map(async ({ provider, state }) => ({
      provider,
      outcome: await probeBrowserAccount(launched, provider, state, signal),
    })));
  } catch {
    signal?.throwIfAborted();
    return entries.map(({ provider, state }) => ({ provider, outcome: state ? "unavailable" : "reconnect" }));
  } finally {
    await browser?.close().catch(() => undefined);
  }
}

export async function requireVerifiedBrowserAccounts(
  userId: string, sources: readonly BrowserAuthoringSource[],
  materialized: Readonly<Record<string, string | undefined>>, signal?: AbortSignal,
): Promise<void> {
  const providers = sources.flatMap(source => {
    const provider = browserAccountForAuthoringSource(source);
    return provider ? [provider] : [];
  });
  const checks = await verifyBrowserAccountSessions(userId, providers, signal, materialized);
  const namesFor = (outcome: BrowserAccountProbeOutcome) => checks
    .filter(check => check.outcome === outcome).map(check => browserAccountProviders[check.provider].label);
  const missing = namesFor("reconnect");
  if (missing.length) throw new Error(`Complete sign-in in Connections before starting this run. Required accounts: ${missing.join(", ")}.`);
  const unavailable = namesFor("unavailable");
  if (unavailable.length) {
    throw new Error(`Workbench couldn't verify the saved sign-in for ${unavailable.join(", ")}. Retry the run when the connection is available.`);
  }
}

export async function clearBrowserAccountSession(provider: BrowserAccountProvider, userId: string): Promise<boolean> {
  if (loginLocks.has(`${provider}:${userId}`)) return false;
  await rm(sessionPath(provider, userId), { force: true });
  return true;
}

async function materializeStorageState(provider: BrowserAccountProvider, userId: string, directory: string): Promise<string | null> {
  const session = await readSession(provider, userId);
  if (!session) return null;
  let plaintext: string;
  try {
    plaintext = decryptOAuthSecret(session.encryptedState);
  } catch {
    return null;
  }
  const filename = path.join(directory, `${provider}-storage-state.json`);
  await writeFile(filename, plaintext, { encoding: "utf8", mode: 0o600, flag: "wx" });
  return filename;
}

export async function materializeBrowserAccountSessions(userId: string, directory: string): Promise<Record<string, string | undefined>> {
  const entries = await Promise.all(browserAccountProviderIds.map(async provider => {
    const file = await materializeStorageState(provider, userId, directory);
    return [browserAccountStateVariable(provider), file ?? undefined] as const;
  }));
  return Object.fromEntries(entries);
}

export async function startBrowserAccountLogin(provider: BrowserAccountProvider, userId: string, signal: AbortSignal): Promise<LoginResult> {
  const config = browserAccountProviders[provider];
  const lock = `${provider}:${userId}`;
  if (loginLocks.has(lock)) return { ok: false, status: 409, error: `A ${config.label} sign-in window is already open.` };
  loginLocks.add(lock);
  const savePath = sessionPath(provider, userId);
  const pendingPath = `${savePath}.${randomUUID()}.tmp`;
  let browser: Browser | undefined;
  try {
    const { chromium } = await import("playwright");
    browser = await chromium.launch({ headless: false, timeout: 20_000 });
    signal.throwIfAborted();
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto(config.loginUrl, { waitUntil: "domcontentloaded", timeout: 25_000 }).catch(() => undefined);
    const deadline = Date.now() + loginTimeoutMs;
    while (Date.now() < deadline) {
      signal.throwIfAborted();
      if (page.isClosed() || !browser.isConnected()) {
        return { ok: false, status: 400, error: `The ${config.label} window closed before sign-in finished.` };
      }
      const currentUrl = page.url();
      if (browserAccountProviderForUrl(currentUrl) === provider && !isBrowserAccountSignInUrl(provider, currentUrl)) {
        const cookies = await context.cookies(currentUrl);
        const signedIn = cookies.some(cookie => config.authCookies.includes(cookie.name) && cookie.value);
        const appReady = provider !== "gmail" || (new URL(currentUrl).pathname.startsWith("/mail/") && await page.getByRole("main").first().isVisible());
        if (signedIn && appReady && !await page.locator('input[type="password"]').first().isVisible() && currentUrl === page.url()) {
          const state = await context.storageState({ indexedDB: true });
          const accountState = {
            cookies: state.cookies.filter(cookie => config.cookieDomains.includes(cookie.domain.toLowerCase().replace(/^\./, ""))),
            origins: state.origins.filter(entry => browserAccountProviderForUrl(entry.origin) === provider),
          };
          if (accountState.cookies.some(cookie => config.authCookies.includes(cookie.name) && cookie.value)) {
            const expiresAt = new Date(Date.now() + sessionDurationMs).toISOString();
            const { encrypted } = encryptOAuthSecret(JSON.stringify(accountState));
            signal.throwIfAborted();
            await mkdir(path.dirname(savePath), { recursive: true, mode: 0o700 });
            await writeFile(pendingPath, JSON.stringify({ expiresAt, encryptedState: encrypted }), { encoding: "utf8", mode: 0o600, flag: "wx" });
            await rename(pendingPath, savePath);
            return { ok: true, expiresAt };
          }
        }
      }
      await delay(1000, undefined, { signal });
    }
    return { ok: false, status: 408, error: `${config.label} sign-in timed out. Reopen the sign-in window and try again.` };
  } catch {
    return { ok: false, status: 500, error: `Unable to save ${config.label} sign-in. Complete sign-in in the local browser and try again.` };
  } finally {
    await browser?.close().catch(() => undefined);
    await rm(pendingPath, { force: true }).catch(() => undefined);
    loginLocks.delete(lock);
  }
}
