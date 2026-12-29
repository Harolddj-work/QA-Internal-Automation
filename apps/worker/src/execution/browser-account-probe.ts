import type { Browser, BrowserContext, Page } from "playwright";
import { browserAccountProviderForUrl, browserAccountProviders, isBrowserAccountSignInUrl, type BrowserAccountProvider } from "./browser-account-session.js";

export type BrowserAccountProbeOutcome = "valid" | "reconnect" | "unavailable";
type StorageState = NonNullable<Parameters<Browser["newContext"]>[0]>["storageState"];

const protectedPages: Record<BrowserAccountProvider, string> = {
    instagram: "https://www.instagram.com/direct/inbox/",
    facebook: "https://www.facebook.com/me",
    tiktok: "https://www.tiktok.com/messages",
    gmail: "https://mail.google.com/mail/u/0/",
};

async function hasAuthCookie(context: BrowserContext, provider: BrowserAccountProvider, url: string) {
    const { authCookies } = browserAccountProviders[provider];
    return (await context.cookies(url)).some(cookie => authCookies.includes(cookie.name) && cookie.value);
}

function isProtectedDestination(provider: BrowserAccountProvider, url: URL): boolean {
    switch (provider) {
        case "facebook": return /^\/(?:profile\.php|[\w.]+)\/?$/i.test(url.pathname)
            && !/^\/(?:me|home\.php|help|unsupportedbrowser)\/?$/i.test(url.pathname);
        case "instagram": return /^\/direct\/inbox\/?$/i.test(url.pathname);
        case "tiktok": return /^\/messages\/?$/i.test(url.pathname);
        case "gmail": return /^\/mail\//i.test(url.pathname);
    }
}

async function hasLoginPrompt(page: Page): Promise<boolean> {
    const login = /^(?:log|sign)\s*in(?: to (?:Instagram|Facebook|TikTok|Gmail))?$/i;
    const dialog = page.getByRole("dialog");
    return page.locator('input[type="password"]').filter({ visible: true })
        .or(page.getByRole("main").getByRole("button", { name: login }))
        .or(dialog.getByRole("button", { name: login }))
        .or(dialog.getByRole("heading", { name: login })).filter({ visible: true }).first().isVisible();
}

export async function probeBrowserAccount(
    browser: Browser, provider: BrowserAccountProvider, storageState: StorageState, signal?: AbortSignal,
): Promise<BrowserAccountProbeOutcome> {
    if (!storageState) return "reconnect";
    signal?.throwIfAborted();
    const url = protectedPages[provider];
    const context = await browser.newContext({ storageState, serviceWorkers: "block" });
    const abort = () => void context.close().catch(() => undefined);
    signal?.addEventListener("abort", abort, { once: true });
    try {
        signal?.throwIfAborted();
        if (!await hasAuthCookie(context, provider, url)) return "reconnect";
        const page = await context.newPage();
        const response = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 10_000 });
        if (response?.status() === 401) return "reconnect";
        if (!response?.ok()) return "unavailable";
        await page.waitForLoadState("load", { timeout: 3000 }).catch(() => undefined);
        if (isBrowserAccountSignInUrl(provider, page.url())) return "reconnect";
        if (browserAccountProviderForUrl(page.url()) !== provider) return "unavailable";
        if (!await hasAuthCookie(context, provider, url) || await hasLoginPrompt(page)) return "reconnect";
        if (await page.getByRole("heading", { name: /^(?:security check|verify (?:your identity|you are human)|captcha|just a moment|access denied)[.!…]*$/i })
            .filter({ visible: true }).first().isVisible()) return "unavailable";
        return isProtectedDestination(provider, new URL(page.url())) ? "valid" : "unavailable";
    } catch {
        signal?.throwIfAborted();
        return "unavailable";
    } finally {
        signal?.removeEventListener("abort", abort);
        await context.close().catch(() => undefined);
    }
}
