import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  classifySingleCaseAuth,
  detectCaseListAuthRequirements,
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

  it("distinguishes direct Zendesk API calls (signed-in account, no OAuth) from Help Center OAuth cases", () => {
    const apiAutomationCase = {
      title: "Automations (Haraya_Pending_48h_Reminder)",
      precondition: "1. Automation 18627462686479 is active\n2. Authenticate using Zendesk Oauth",
      testData: "URL: https://con-blinkcx1.zendesk.com/api/v2/automations/18627462686479.json",
      steps: "1. Navigate to the URL in Test Data",
      expected: 'URL is https://con-blinkcx1.zendesk.com/api/v2/automations/18627462686479.json',
    };

    const apiClassified = classifySingleCaseAuth(apiAutomationCase);
    assert.equal(apiClassified.isDirectApiCall, true);
    assert.equal(apiClassified.usesOAuth, false);
    assert.equal(apiClassified.zendeskApiSubdomain, "con-blinkcx1");

    const helpCenterOAuthCase = {
      title: "Routing (Fraud 24x7)",
      precondition: "Authenticate using Zendesk OAuth to verify created ticket.",
      testData:
        "URL: https://harayabank.zendesk.com/hc/en-us/requests/new API_VERIFY_URL: https://con-blinkcx1.zendesk.com/api/v2/tickets.json?sort_by=id&sort_order=desc&per_page=1",
      steps:
        '1. Navigate to the URL in Test Data\n2. Click button "Submit"\n3. Navigate to https://con-blinkcx1.zendesk.com/api/v2/tickets.json?sort_by=id&sort_order=desc&per_page=1',
      expected: "URL is https://con-blinkcx1.zendesk.com/api/v2/tickets.json?sort_by=id&sort_order=desc&per_page=1",
    };

    const hcClassified = classifySingleCaseAuth(helpCenterOAuthCase);
    assert.equal(hcClassified.isDirectApiCall, false);
    assert.equal(hcClassified.usesOAuth, true);

    // API-only selection must NOT require OAuth.
    const apiOnly = detectCaseListAuthRequirements([apiAutomationCase]);
    assert.equal(apiOnly.requiresZendeskAccountLogin, true);
    assert.equal(apiOnly.requiresZendeskOAuth, false);
    assert.equal(apiOnly.zendeskApiSubdomain, "con-blinkcx1");

    // Mixed selection detects both independently.
    const mixed = detectCaseListAuthRequirements([helpCenterOAuthCase, apiAutomationCase]);
    assert.equal(mixed.requiresZendeskAccountLogin, true);
    assert.equal(mixed.requiresZendeskOAuth, true);
    assert.equal(mixed.zendeskApiSubdomain, "con-blinkcx1");
  });

  it("enforces a 2-minute (120,000 ms) 2FA timeout constant", () => {
    assert.equal(TWO_FACTOR_TIMEOUT_MS, 120_000);
  });
});
