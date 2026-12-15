import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  detectWorkbookAuthRequirementsFromTexts,
  maskSecretKeepPrefix,
  TWO_FACTOR_TIMEOUT_MS,
} from "../services/auth-requirements.ts";

describe("Workbook Auth Requirements & Key Masking", () => {
  it("keeps only the first 5 characters visible when masking keys", () => {
    assert.equal(maskSecretKeepPrefix(""), "");
    assert.equal(maskSecretKeepPrefix("abc"), "abc");
    assert.equal(maskSecretKeepPrefix("abcde"), "abcde");
    assert.equal(maskSecretKeepPrefix("abcde12345"), "abcde•••••");
    assert.equal(
      maskSecretKeepPrefix("zndsk_live_secret_token_98765"),
      "zndsk••••••••••••••••••••••••",
    );
  });

  it("detects Zendesk OAuth requirements in workbook steps and placeholders", () => {
    const direct = detectWorkbookAuthRequirementsFromTexts([
      "1. Authenticate using Zendesk OAuth API key",
      "URL: https://harayabank.zendesk.com/api/v2/users/me.json",
    ]);
    assert.equal(direct.requiresZendeskOAuth, true);
    assert.equal(direct.zendeskSubdomain, "harayabank");
    assert.ok(direct.matchedSignals.length > 0);

    const placeholder = detectWorkbookAuthRequirementsFromTexts([
      "Fill Token field with {{ZENDESK_OAUTH_KEY}}",
    ]);
    assert.equal(placeholder.requiresZendeskOAuth, true);

    const standard = detectWorkbookAuthRequirementsFromTexts([
      "Navigate to https://www.saucedemo.com",
      "Enter username and password and click Login",
    ]);
    assert.equal(standard.requiresZendeskOAuth, false);
    assert.deepEqual(standard.matchedSignals, []);
  });

  it("enforces a 2-minute (120,000 ms) 2FA timeout constant", () => {
    assert.equal(TWO_FACTOR_TIMEOUT_MS, 120_000);
  });
});
