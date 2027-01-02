import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { encryptOAuthSecret } from "@/modules/oauth-library/services/oauth-crypto";
import {
  clearZendeskAccountSession,
  getZendeskAccountSessionStatus,
  listZendeskAccountSessions,
  validateZendeskAccountSession,
} from "../zendesk-account-session";

const SESSION_DIR = path.join(os.tmpdir(), "qa-zendesk-account-sessions");
process.env.OAUTH_ENCRYPTION_KEY ??= "s5-d3c-unit-test-encryption-key-not-production";

async function seedTestSession(params: {
  userId: string;
  identityKey: string;
  subdomain: string;
  accountName: string;
  accountEmail: string;
  role: string;
}) {
  await mkdir(SESSION_DIR, { recursive: true });
  const cacheKey = params.identityKey === "default" ? params.userId : `${params.userId}::${params.identityKey}`;
  const hash = createHash("sha256").update(cacheKey).digest("hex");
  const now = Date.now();
  const payload = {
    version: 1,
    userId: params.userId,
    identityKey: params.identityKey,
    sessionRevision: `rev-${params.identityKey}`,
    subdomain: params.subdomain,
    accountName: params.accountName,
    accountEmail: params.accountEmail,
    role: params.role,
    signedInAt: new Date(now).toISOString(),
    expiresAt: new Date(now + 60 * 60 * 1000).toISOString(),
    lastVerifiedAt: null,
    verificationState: "saved",
    storageStateEncrypted: encryptOAuthSecret(
      JSON.stringify({
        cookies: [
          {
            name: "_zendesk_session",
            value: `cookie-${params.identityKey}`,
            domain: `.${params.subdomain}.zendesk.com`,
            expires: Math.floor(now / 1000) + 3600,
          },
        ],
        origins: [],
      }),
    ).encrypted,
  };
  await writeFile(path.join(SESSION_DIR, `${hash}.json`), JSON.stringify(payload), "utf8");
}

test("listZendeskAccountSessions returns all user-scoped identities simultaneously without leaking other users or secrets", async () => {
  const userA = `test-multi-a-${Date.now()}`;
  const userB = `test-multi-b-${Date.now()}`;

  try {
    await seedTestSession({
      userId: userA,
      identityKey: "default",
      subdomain: "acme-sandbox",
      accountName: "Default Admin",
      accountEmail: "default@acme.example",
      role: "admin",
    });
    await seedTestSession({
      userId: userA,
      identityKey: "primary",
      subdomain: "acme-sandbox",
      accountName: "Primary Admin",
      accountEmail: "primary@acme.example",
      role: "admin",
    });
    await seedTestSession({
      userId: userA,
      identityKey: "observer",
      subdomain: "acme-sandbox",
      accountName: "Observer Admin",
      accountEmail: "observer@acme.example",
      role: "admin",
    });
    await seedTestSession({
      userId: userB,
      identityKey: "primary",
      subdomain: "other-sandbox",
      accountName: "Other User",
      accountEmail: "other@other.example",
      role: "agent",
    });

    const listA = await listZendeskAccountSessions(userA);
    assert.equal(listA.length, 3);
    assert.deepEqual(
      listA.map((s) => s.identityKey ?? "default"),
      ["default", "observer", "primary"],
    );
    // Ensure no encrypted session or cookies are leaked
    const serialized = JSON.stringify(listA);
    assert.doesNotMatch(serialized, /storageStateEncrypted|_zendesk_session|cookie-/);
    assert.doesNotMatch(serialized, /other@other\.example/);

    // Verify independent live validation targets only the requested identity alias
    const verifyObserver = await validateZendeskAccountSession(userA, {
      identityKey: "observer",
      forceRefresh: true,
      fetchFn: async () =>
        new Response(
          JSON.stringify({
            user: { id: 202, name: "Observer Admin", email: "observer@acme.example", role: "admin", active: true },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
    });
    assert.equal(verifyObserver.outcome, "valid", JSON.stringify(verifyObserver));
    assert.equal(verifyObserver.session?.accountEmail, "observer@acme.example");
    assert.equal(verifyObserver.session?.verificationState, "verified");

    // Primary remains untouched ("saved") after verifying observer
    const primaryStatus = await getZendeskAccountSessionStatus(userA, "primary");
    assert.equal(primaryStatus.signedIn, true);
    if (primaryStatus.signedIn) {
      assert.equal(primaryStatus.verificationState, "saved");
    }

    // Removing observer does NOT affect default or primary
    await clearZendeskAccountSession(userA, "observer");
    const afterRemove = await listZendeskAccountSessions(userA);
    await seedTestSession({ userId: userA, identityKey: "admin", subdomain: "acme",
      accountName: "Admin", accountEmail: "admin@acme.example", role: "admin" });
    const preferred = await getZendeskAccountSessionStatus(userA);
    const legacy = await getZendeskAccountSessionStatus(userA, "default");
    assert.ok(preferred.signedIn && legacy.signedIn);
    assert.equal(preferred.identityKey, "admin");
    assert.equal(legacy.accountEmail, "default@acme.example");
    assert.deepEqual(
      afterRemove.map((s) => s.identityKey ?? "default"),
      ["default", "primary"],
    );
  } finally {
    await clearZendeskAccountSession(userA, "admin");
    await clearZendeskAccountSession(userA, "default");
    await clearZendeskAccountSession(userA, "primary");
    await clearZendeskAccountSession(userA, "observer");
    await clearZendeskAccountSession(userB, "primary");
    // Ensure no leftover files
    await rm(path.join(SESSION_DIR, "nonexistent"), { force: true }).catch(() => undefined);
  }
});
