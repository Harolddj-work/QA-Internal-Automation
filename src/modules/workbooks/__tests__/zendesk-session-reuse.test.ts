import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildDomainScopedCookieHeader,
  isAgentWorkspaceReadyUrl,
  isZendeskAuthChallengeUrl,
  probeZendeskSessionLive,
  resolveZendeskConnectionBadge,
} from "../services/zendesk-session-core.ts";
import {
  isTransientError,
  shouldRetryAttempt,
} from "../../../../apps/worker/src/execution/attempt-policy.ts";
import {
  isZendeskSignInRedirectUrl,
  requiresZendeskAccountSession,
  ZendeskAccountSessionExpiredError,
} from "../../../../apps/worker/src/execution/oauth.ts";
import { projectEnvironmentRuntime } from "../../../../apps/worker/src/qa/project-environment.ts";
import { detectWorkbookConnections } from "../services/auth-requirements.ts";

function makeStorageState(cookies: Array<{ name: string; value: string; domain: string; expires?: number }>): string {
  return JSON.stringify({ cookies, origins: [] });
}

describe("Package 1G — Zendesk Authentication Session Persistence & Reuse", () => {
  it("1 & 2. distinguishes workspace readiness from sign-in/auth challenge pages during session capture", () => {
    assert.equal(isAgentWorkspaceReadyUrl("https://demo.zendesk.com/auth/v2/login/signin", "demo"), false);
    assert.equal(isAgentWorkspaceReadyUrl("https://demo.zendesk.com/auth/v3/signin", "demo"), false);
    assert.equal(isAgentWorkspaceReadyUrl("https://demo.zendesk.com/access/unauthenticated", "demo"), false);
    assert.equal(isAgentWorkspaceReadyUrl("https://other.zendesk.com/agent/tickets/1", "demo"), false);
    assert.equal(isAgentWorkspaceReadyUrl("http://demo.zendesk.com/agent/tickets/1", "demo"), false);

    assert.equal(isAgentWorkspaceReadyUrl("https://demo.zendesk.com/agent", "demo"), true);
    assert.equal(isAgentWorkspaceReadyUrl("https://demo.zendesk.com/agent/tickets/402", "demo"), true);
    assert.equal(isAgentWorkspaceReadyUrl("https://demo.zendesk.com/agent/filters/12345", "demo"), true);
  });

  it("3. verifies a valid saved session via read-only live probe and records verifiedAt", async () => {
    const state = makeStorageState([
      { name: "_zendesk_session", value: "session_tok", domain: "demo.zendesk.com", expires: -1 },
      { name: "unrelated", value: "secret_other", domain: "evil.example.com", expires: -1 },
    ]);

    let seenCookieHeader = "";
    const result = await probeZendeskSessionLive({
      subdomain: "demo",
      storageStateJson: state,
      expectedEmail: "agent@example.com",
      fetchFn: async (_url, init) => {
        seenCookieHeader = new Headers(init?.headers).get("cookie") ?? "";
        return new Response(
          JSON.stringify({ user: { id: 101, name: "QA Agent", email: "agent@example.com", role: "admin" } }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      },
    });

    assert.equal(result.outcome, "valid");
    assert.ok(result.verifiedAt);
    assert.equal(result.accountEmail, "agent@example.com");
    assert.equal(seenCookieHeader, "_zendesk_session=session_tok");
    assert.doesNotMatch(seenCookieHeader, /secret_other/);
  });

  it("4 & 5. detects expired and revoked sessions (expired cookies, 302 to /auth/v3/signin or /access/unauthenticated)", async () => {
    const expiredCookies = makeStorageState([
      { name: "_zendesk_session", value: "old", domain: "demo.zendesk.com", expires: 1000 },
    ]);
    const expiredRes = await probeZendeskSessionLive({
      subdomain: "demo",
      storageStateJson: expiredCookies,
      nowEpochSeconds: 2000,
    });
    assert.equal(expiredRes.outcome, "expired");

    const activeCookie = makeStorageState([
      { name: "_zendesk_session", value: "revoked", domain: "demo.zendesk.com", expires: -1 },
    ]);
    for (const loc of ["/auth/v3/signin", "/auth/v2/login/signin", "/access/unauthenticated"]) {
      const redirectRes = await probeZendeskSessionLive({
        subdomain: "demo",
        storageStateJson: activeCookie,
        fetchFn: async () => new Response(null, { status: 302, headers: { location: loc } }),
      });
      assert.equal(redirectRes.outcome, "expired");
    }
  });

  it("6. rejects anonymous or mismatched authenticated user identity", async () => {
    const state = makeStorageState([
      { name: "_zendesk_session", value: "tok", domain: "demo.zendesk.com", expires: -1 },
    ]);

    const anon = await probeZendeskSessionLive({
      subdomain: "demo",
      storageStateJson: state,
      fetchFn: async () =>
        new Response(JSON.stringify({ user: { id: null, role: "anonymous" } }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    });
    assert.equal(anon.outcome, "expired");

    const mismatch = await probeZendeskSessionLive({
      subdomain: "demo",
      storageStateJson: state,
      expectedEmail: "expected@example.com",
      fetchFn: async () =>
        new Response(
          JSON.stringify({ user: { id: 55, email: "other@example.com", role: "agent" } }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
    });
    assert.equal(mismatch.outcome, "invalid");
  });

  it("7, 8, 9 & 10. distinguishes HTTP 401 (expired), HTTP 403 (permission_denied), HTTP 429 (unavailable), and 5xx/network failures (unavailable)", async () => {
    const state = makeStorageState([
      { name: "_zendesk_session", value: "tok", domain: "demo.zendesk.com", expires: -1 },
    ]);

    const r401 = await probeZendeskSessionLive({
      subdomain: "demo",
      storageStateJson: state,
      fetchFn: async () => new Response("Unauthorized", { status: 401 }),
    });
    assert.equal(r401.outcome, "expired");

    const r403 = await probeZendeskSessionLive({
      subdomain: "demo",
      storageStateJson: state,
      fetchFn: async () => new Response("Forbidden", { status: 403 }),
    });
    assert.equal(r403.outcome, "permission_denied");

    const r429 = await probeZendeskSessionLive({
      subdomain: "demo",
      storageStateJson: state,
      fetchFn: async () => new Response("Rate limited", { status: 429 }),
    });
    assert.equal(r429.outcome, "unavailable");

    const r503 = await probeZendeskSessionLive({
      subdomain: "demo",
      storageStateJson: state,
      fetchFn: async () => new Response("Service Unavailable", { status: 503 }),
    });
    assert.equal(r503.outcome, "unavailable");

    const rNet = await probeZendeskSessionLive({
      subdomain: "demo",
      storageStateJson: state,
      fetchFn: async () => {
        throw new Error("ECONNRESET");
      },
    });
    assert.equal(rNet.outcome, "unavailable");
  });

  it("11, 12, 13 & 14. detects Zendesk sign-in redirects (/auth/v3/signin, /auth/v2/login/signin, /access/unauthenticated) as non-transient with zero retries", () => {
    assert.equal(isZendeskSignInRedirectUrl("https://demo.zendesk.com/auth/v3/signin"), true);
    assert.equal(isZendeskSignInRedirectUrl("https://demo.zendesk.com/auth/v2/login/signin?return_to=%2Fagent"), true);
    assert.equal(isZendeskSignInRedirectUrl("https://demo.zendesk.com/access/unauthenticated"), true);
    assert.equal(isZendeskAuthChallengeUrl("https://demo.zendesk.com/auth/v3/signin"), true);
    assert.equal(isZendeskSignInRedirectUrl("https://demo.zendesk.com/agent/tickets/402"), false);

    const err = new ZendeskAccountSessionExpiredError();
    assert.equal(err.code, "ZENDESK_SESSION_EXPIRED");
    assert.match(err.message, /Authentication Required/i);
    assert.equal(isTransientError(err, err.message), false);

    // Zero retries when authFailure is flagged on Attempt 1
    assert.equal(
      shouldRetryAttempt({ status: "ERROR", runtime: { authFailure: true }, transientError: false }, 1),
      false,
    );
    // Genuine transient errors still retry
    assert.equal(
      shouldRetryAttempt({ status: "ERROR", runtime: { transientError: true }, transientError: true }, 1),
      true,
    );
  });

  it("15 & 16. identifies Zendesk staff cases requiring session reuse while leaving public/unrelated cases independent", () => {
    assert.equal(
      requiresZendeskAccountSession({
        actions: [{ type: "navigate", url: "https://demo.zendesk.com/agent/filters/18733985745039" }],
      }),
      true,
    );
    assert.equal(
      requiresZendeskAccountSession({
        actions: [{ type: "navigate", url: "https://demo.zendesk.com/agent/tickets/402" }],
      }),
      true,
    );
    assert.equal(
      requiresZendeskAccountSession({
        actions: [{ type: "navigate", url: "https://www.saucedemo.com" }],
      }),
      false,
    );
  });

  it("20 & 21. enforces cross-domain cookie isolation and blocks untrusted redirect origins", async () => {
    const state = makeStorageState([
      { name: "a", value: "1", domain: "site-a.zendesk.com", expires: -1 },
      { name: "b", value: "2", domain: "site-b.zendesk.com", expires: -1 },
      { name: "shared", value: "3", domain: ".zendesk.com", expires: -1 },
    ]);
    const forA = buildDomainScopedCookieHeader(state, "site-a.zendesk.com");
    assert.equal(forA.matchedCookieCount, 2);
    assert.match(forA.cookieHeader, /a=1/);
    assert.match(forA.cookieHeader, /shared=3/);
    assert.doesNotMatch(forA.cookieHeader, /b=2/);

    const untrustedRedirect = await probeZendeskSessionLive({
      subdomain: "site-a",
      storageStateJson: state,
      fetchFn: async () =>
        new Response(null, { status: 302, headers: { location: "https://evil.example.com/steal" } }),
    });
    assert.equal(untrustedRedirect.outcome, "invalid");
  });

  it("22. preserves Project Environment isolation by clearing QA_STORAGE_STATE", () => {
    const runtime = projectEnvironmentRuntime(
      {
        id: "env-1",
        name: "Sandbox",
        base_url: "https://sandbox.example.com",
        sourceBaseUrl: "https://sandbox.example.com",
        auth_mode: "none",
        ticket_forms: {},
      },
      {},
      {
        NODE_ENV: "test",
        QA_ALLOWED_ORIGINS: "https://sandbox.example.com",
        QA_STORAGE_STATE: "/tmp/zendesk-storage-state.json",
      },
    );
    assert.equal(runtime.QA_STORAGE_STATE, undefined);
  });

  it("23. maps all 6 Connections UI status states to concise labels", () => {
    assert.equal(resolveZendeskConnectionBadge("saved").label, "Saved");
    assert.equal(resolveZendeskConnectionBadge("verifying").label, "Verifying");
    assert.equal(resolveZendeskConnectionBadge("verified").label, "Verified");
    assert.equal(resolveZendeskConnectionBadge("expired").label, "Expired");
    assert.equal(resolveZendeskConnectionBadge("unavailable").label, "Unavailable");
    assert.equal(resolveZendeskConnectionBadge("disconnected").label, "Disconnected");
  });

  it("24 & 25. preserves unrelated browser connection types and Package 1A Gmail detection behavior", () => {
    const detected = detectWorkbookConnections([
      {
        title: "Zendesk requester with @gmail.com",
        testData: "URL: https://demo.zendesk.com/agent/tickets/402\nRequester Email: cenexkalix@gmail.com",
        steps: "1. Navigate to the URL in Test Data",
        expected: 'The text "cenexkalix@gmail.com" is displayed',
      },
      {
        title: "Instagram DM",
        testData: "URL: https://www.instagram.com/direct/inbox/",
        steps: "1. Navigate to the URL in Test Data",
      },
      {
        title: "SMTP / IMAP",
        steps: '1. Send email to "support@example.com" with subject "S" and body "B"\n2. Wait for email reply',
        expected: 'Email reply contains "Thanks"',
      },
    ]);
    assert.equal(detected.zendesk_account.detected, true);
    assert.equal(detected.gmail.detected, false);
    assert.equal(detected.instagram.detected, true);
    assert.equal(detected.email_smtp.detected, true);
  });
});
