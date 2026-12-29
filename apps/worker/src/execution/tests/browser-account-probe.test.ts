import assert from "node:assert/strict";
import test from "node:test";
import { chromium, type Browser } from "playwright";
import { probeBrowserAccount } from "../browser-account-probe.js";
import { browserAccountProviders, type BrowserAccountProvider } from "../browser-account-session.js";

function savedState(provider: BrowserAccountProvider) {
    const config = browserAccountProviders[provider];
    return {
        origins: [],
        cookies: [{
            name: config.authCookies[0]!, value: "fixture-session", domain: `.${config.cookieDomains[0]}`, path: "/",
            expires: -1, httpOnly: true, secure: true, sameSite: "Lax" as const,
        }],
    };
}

test("live account checks revalidate the same saved session on each run", async () => {
    const chromiumBrowser = await chromium.launch();
    let revoked = false;
    let visits = 0;
    const fixture = {
        newContext: async (options: Parameters<Browser["newContext"]>[0]) => {
            const context = await chromiumBrowser.newContext(options);
            await context.route("**/*", route => {
                const { pathname } = new URL(route.request().url());
                if (pathname === "/direct/inbox/") {
                    visits += 1;
                    if (revoked) return route.fulfill({
                        contentType: "text/html",
                        body: '<script>history.replaceState(null, "", "/accounts/login/")</script><main>Sign in</main>',
                    });
                }
                return route.fulfill({ contentType: "text/html", body: "<main>Test account page</main>" });
            });
            return context;
        },
    } as Browser;
    try {
        const state = savedState("instagram");
        assert.equal(await probeBrowserAccount(fixture, "instagram", state), "valid");
        revoked = true;
        assert.equal(await probeBrowserAccount(fixture, "instagram", state), "reconnect");
        assert.equal(visits, 2);
        assert.equal(chromiumBrowser.contexts().length, 0);
    } finally {
        await chromiumBrowser.close();
    }
});

test("connection probes distinguish a valid Facebook or Gmail session, a TikTok login prompt, and an outage", async () => {
    const chromiumBrowser = await chromium.launch();
    const fixture = {
        newContext: async (options: Parameters<Browser["newContext"]>[0]) => {
            const context = await chromiumBrowser.newContext(options);
            await context.route("**/*", route => {
                const url = new URL(route.request().url());
                if (url.hostname === "www.facebook.com" && url.pathname === "/me") {
                    return route.fulfill({
                        contentType: "text/html",
                        body: '<script>history.replaceState(null, "", "/profile.php?id=123")</script><main>Test profile</main>',
                    });
                }
                if (url.hostname === "www.instagram.com") return route.fulfill({ status: 503, body: "Unavailable" });
                return route.fulfill({
                    contentType: "text/html",
                    body: url.hostname === "www.tiktok.com" ? '<div role="dialog"><h1>Log in to TikTok</h1></div>' : "<main>Test account page</main>",
                });
            });
            return context;
        },
    } as Browser;
    try {
        assert.equal(await probeBrowserAccount(fixture, "facebook", savedState("facebook")), "valid");
        assert.equal(await probeBrowserAccount(fixture, "gmail", savedState("gmail")), "valid");
        assert.equal(await probeBrowserAccount(fixture, "tiktok", savedState("tiktok")), "reconnect");
        assert.equal(await probeBrowserAccount(fixture, "instagram", savedState("instagram")), "unavailable");
        assert.equal(await probeBrowserAccount(fixture, "facebook", { ...savedState("facebook"), cookies: [] }), "reconnect");
    } finally {
        await chromiumBrowser.close();
    }
});
