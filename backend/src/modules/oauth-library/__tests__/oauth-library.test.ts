import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildStoredSecretPreview,
  decryptOAuthSecretWithKey,
  deriveOAuthEncryptionKey,
  encryptOAuthSecretWithKey,
} from "../services/oauth-crypto-core.ts";
import {
  buildPrefilledOAuthDraft,
  DEFAULT_ZENDESK_OAUTH_SCOPES,
  matchOAuthConfigForWorkbook,
  normalizeZendeskSubdomain,
  validateOAuthConfigCreate,
  validateOAuthConfigUpdate,
  type OAuthLibraryConfig,
} from "../services/oauth-library-core.ts";

function makeConfig(overrides: Partial<OAuthLibraryConfig>): OAuthLibraryConfig {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    name: "Blink CX OAuth",
    provider: "zendesk",
    subdomain: "con-blinkcx1",
    brandSubdomains: [],
    clientId: "autoqa_test_api",
    scopes: DEFAULT_ZENDESK_OAUTH_SCOPES,
    redirectUri: "http://localhost:3000/api/oauth/zendesk/callback",
    hasClientSecret: true,
    secretMaskedPreview: "ff9d6••••••••",
    isOwner: true,
    owner: { email: "owner@company.example", displayName: "Owner" },
    members: [],
    createdAt: "2026-12-15T00:00:00Z",
    updatedAt: "2026-12-15T01:00:00Z",
    ...overrides,
  };
}

describe("OAuth Library AES-256-GCM Encryption", () => {
  it("encrypts with fresh random IVs and round-trips plaintext accurately", () => {
    const key = deriveOAuthEncryptionKey("super-secret-master-key-for-tests");
    const secret = "ff9d6a1234567890abcdef9876543210";

    const envelope1 = encryptOAuthSecretWithKey(secret, key);
    const envelope2 = encryptOAuthSecretWithKey(secret, key);

    assert.notEqual(envelope1, envelope2, "Same plaintext must produce distinct ciphertexts");
    assert.equal(envelope1.startsWith("v1:"), true);
    assert.equal(envelope1.includes(secret), false, "Plaintext must never appear in ciphertext");

    assert.equal(decryptOAuthSecretWithKey(envelope1, key), secret);
    assert.equal(decryptOAuthSecretWithKey(envelope2, key), secret);
  });

  it("rejects tampered ciphertext, tampered auth tags, and wrong decryption keys", () => {
    const keyA = deriveOAuthEncryptionKey("key-alpha");
    const keyB = deriveOAuthEncryptionKey("key-beta");
    const envelope = encryptOAuthSecretWithKey("zendesk-client-secret-99999", keyA);

    assert.throws(() => decryptOAuthSecretWithKey(envelope, keyB));

    const parts = envelope.split(":");
    const corruptedCiphertext = `${parts[0]}:${parts[1]}:${parts[2]}:${parts[3]?.slice(0, -2)}AA`;
    assert.throws(() => decryptOAuthSecretWithKey(corruptedCiphertext, keyA));

    assert.throws(() => decryptOAuthSecretWithKey("v2:bad:format", keyA));
  });

  it("builds non-reversible masked previews without leaking full secrets", () => {
    assert.equal(buildStoredSecretPreview("ff9d6secretvalue"), "ff9d6••••••••");
    assert.equal(buildStoredSecretPreview("short"), "••••••••••••");
    assert.equal(buildStoredSecretPreview(""), "");
  });
});

describe("OAuth Library Validation & Normalization", () => {
  it("normalizes Zendesk subdomains from full URLs and bare names", () => {
    assert.equal(normalizeZendeskSubdomain("https://Con-BlinkCX1.zendesk.com/agent/tickets"), "con-blinkcx1");
    assert.equal(normalizeZendeskSubdomain("harayabank.zendesk.com"), "harayabank");
    assert.equal(normalizeZendeskSubdomain("  my-org  "), "my-org");
  });

  it("validates create payloads including brand subdomains and shared member emails", () => {
    const result = validateOAuthConfigCreate({
      name: "Blink CX",
      subdomain: "https://con-blinkcx1.zendesk.com",
      brandSubdomains: "harayabank, con-blinkcx1, support-brand",
      clientId: "autoqa_test_api",
      clientSecret: "ff9d6supersecretkey",
      scopes: "tickets:read read",
      redirectUri: "http://localhost:3000/api/oauth/zendesk/callback",
      memberEmails: ["Teammate@Company.Example", "teammate@company.example"],
    });

    assert.equal(result.ok, true);
    if (result.ok) {
      assert.equal(result.data.subdomain, "con-blinkcx1");
      assert.deepEqual(result.data.brandSubdomains, ["harayabank", "support-brand"]);
      assert.deepEqual(result.data.memberEmails, ["teammate@company.example"]);
      assert.equal(result.data.clientSecret, "ff9d6supersecretkey");
    }

    const badSubdomain = validateOAuthConfigCreate({
      name: "Bad",
      subdomain: "invalid subdomain!",
      clientId: "abc",
    });
    assert.equal(badSubdomain.ok, false);

    const badEmail = validateOAuthConfigCreate({
      name: "Bad Members",
      subdomain: "con-blinkcx1",
      clientId: "abc",
      memberEmails: ["not-an-email"],
    });
    assert.equal(badEmail.ok, false);
  });

  it("handles keep, replace, and clear secret actions on update", () => {
    const keepResult = validateOAuthConfigUpdate({ name: "Renamed" });
    assert.equal(keepResult.ok, true);
    if (keepResult.ok) {
      assert.equal(keepResult.data.secretAction, "keep");
      assert.equal(keepResult.data.clientSecret, null);
    }

    const replaceResult = validateOAuthConfigUpdate({
      secretAction: "replace",
      clientSecret: "new-secret-12345",
    });
    assert.equal(replaceResult.ok, true);
    if (replaceResult.ok) {
      assert.equal(replaceResult.data.secretAction, "replace");
      assert.equal(replaceResult.data.clientSecret, "new-secret-12345");
    }

    const clearResult = validateOAuthConfigUpdate({ secretAction: "clear" });
    assert.equal(clearResult.ok, true);
    if (clearResult.ok) {
      assert.equal(clearResult.data.secretAction, "clear");
      assert.equal(clearResult.data.clientSecret, null);
    }
  });
});

describe("OAuth Library Auto-Matching & Prefill", () => {
  it("prioritizes personal configs over shared configs on primary and brand subdomain matches", () => {
    const sharedPrimary = makeConfig({
      id: "22222222-2222-4222-8222-222222222222",
      name: "Shared Blink CX",
      subdomain: "con-blinkcx1",
      isOwner: false,
    });
    const personalPrimary = makeConfig({
      id: "33333333-3333-4333-8333-333333333333",
      name: "My Blink CX",
      subdomain: "con-blinkcx1",
      brandSubdomains: ["harayabank"],
      isOwner: true,
    });

    const primaryMatch = matchOAuthConfigForWorkbook(
      [sharedPrimary, personalPrimary],
      "con-blinkcx1",
    );
    assert.equal(primaryMatch.matchReason, "primary-subdomain");
    assert.equal(primaryMatch.matched?.id, personalPrimary.id);

    const brandMatch = matchOAuthConfigForWorkbook(
      [sharedPrimary, personalPrimary],
      "harayabank",
    );
    assert.equal(brandMatch.matchReason, "brand-subdomain");
    assert.equal(brandMatch.matched?.id, personalPrimary.id);
  });

  it("auto-selects a single available config and prefills missing drafts cleanly", () => {
    const onlyConfig = makeConfig({ subdomain: "con-blinkcx1" });
    const singleMatch = matchOAuthConfigForWorkbook([onlyConfig], "otherbrand");
    assert.equal(singleMatch.matchReason, "single-available");
    assert.equal(singleMatch.matched?.id, onlyConfig.id);

    const noMatch = matchOAuthConfigForWorkbook([], "harayabank");
    assert.equal(noMatch.matchReason, "none");
    assert.equal(noMatch.matched, null);

    const draft = buildPrefilledOAuthDraft("harayabank", "http://localhost:3000");
    assert.equal(draft.name, "Zendesk (harayabank)");
    assert.equal(draft.subdomain, "harayabank");
    assert.equal(draft.scopes, DEFAULT_ZENDESK_OAUTH_SCOPES);
    assert.equal(draft.redirectUri, "http://localhost:3000/api/oauth/zendesk/callback");
  });
});
