import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  classifySingleCaseAuth,
  detectCaseListAuthRequirements,
  detectWorkbookAuthRequirementsFromTexts,
  detectWorkbookConnections,
  maskSecretKeepPrefix,
  resolveMissingAuthPrompts,
  TWO_FACTOR_TIMEOUT_MS,
} from "../services/auth-requirements.ts";

describe("Workbook Auth Requirements & Key Masking", () => {
  it("keeps the staff browser sign-in site separate from an API site in the same run", () => {
    const requirements = detectCaseListAuthRequirements([
      { steps: "Navigate to https://api-sandbox.zendesk.com/api/v2/tickets.json" },
      {
        precondition: "See https://docs-sandbox.zendesk.com/agent for reference.",
        steps: "Navigate to https://support-sandbox.zendesk.com/agent/tickets/42",
      },
    ]);
    assert.equal(requirements.zendeskApiSubdomain, "api-sandbox");
    assert.equal(requirements.zendeskStaffSubdomain, "support-sandbox");
  });

  it("requires a browser session for Zendesk Admin Center and QA pages, even with OAuth connected", () => {
    for (const pathname of ["/admin/ai", "/qa/conversations"]) {
      const requirements = detectCaseListAuthRequirements([{ steps: `Navigate to https://demo.zendesk.com${pathname}` }]);
      assert.equal(requirements.zendeskApiSubdomain, "demo");
      assert.equal(requirements.requiresStrictBrowserSession, true);
      assert.deepEqual(resolveMissingAuthPrompts(requirements, { hasOAuthConnection: true, hasAccountSession: false }), {
        needsAccountLogin: true, needsOAuth: false,
      });
    }
  });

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

  it("recognizes OAuth and API links and prevents double login across OAuth and Account Sign-In", () => {
    const oauthLinkCase = {
      title: "OAuth authorize flow",
      steps: "1. Navigate to https://con-blinkcx1.zendesk.com/oauth/authorizations/new?client_id=test",
      expected: "URL contains con-blinkcx1.zendesk.com",
    };
    const oauthClassified = classifySingleCaseAuth(oauthLinkCase);
    assert.equal(oauthClassified.hasOAuthLink, true);
    assert.equal(oauthClassified.isDirectApiCall, false);
    assert.equal(oauthClassified.usesOAuth, true);

    // Explicit UI login + /agent/... must NOT trigger pre-run Account Sign-In (prevents double login)
    const explicitAgentLoginCase = {
      title: "Agent login and open ticket",
      steps: [
        "1. Navigate to https://con-blinkcx1.zendesk.com/access/normal",
        '2. Enter "agent@example.com" into "Email" field',
        '3. Enter "secret" into "Password" field',
        '4. Click button "Sign in"',
        "5. Navigate to https://con-blinkcx1.zendesk.com/agent/tickets/1072639",
      ].join("\n"),
      expected: 'URL contains "con-blinkcx1.zendesk.com/agent/tickets/1072639"',
    };
    const explicitClassified = classifySingleCaseAuth(explicitAgentLoginCase);
    assert.equal(explicitClassified.performsOwnUiLogin, true);
    assert.equal(explicitClassified.isAgentUiCase, false);

    // When OAuth is already connected, direct /api/v2/... cases do NOT prompt for Account Sign-In
    const apiCaseReq = detectCaseListAuthRequirements([
      {
        testData: "URL: https://con-blinkcx1.zendesk.com/api/v2/tickets.json?per_page=1",
        steps: "1. Navigate to the URL in Test Data",
      },
    ]);
    assert.deepEqual(
      resolveMissingAuthPrompts(apiCaseReq, { hasOAuthConnection: true, hasAccountSession: false }),
      { needsAccountLogin: false, needsOAuth: false },
    );

    // When Account Sign-In is already active, Help Center + API verify does NOT prompt for OAuth
    const hcApiReq = detectCaseListAuthRequirements([
      {
        precondition: "Authenticate using Zendesk OAuth",
        testData: "URL: https://harayabank.zendesk.com/hc/en-us/requests/new",
        steps: "1. Navigate to the URL in Test Data\n2. Navigate to https://con-blinkcx1.zendesk.com/api/v2/tickets.json",
      },
    ]);
    assert.deepEqual(
      resolveMissingAuthPrompts(hcApiReq, { hasOAuthConnection: false, hasAccountSession: true }),
      { needsAccountLogin: false, needsOAuth: false },
    );

    // When neither is connected on a mixed suite, prompt at most ONE modal (never double-prompt)
    const mixedPrompts = resolveMissingAuthPrompts(
      {
        requiresZendeskOAuth: true,
        matchedSignals: ["Zendesk OAuth"],
        zendeskSubdomain: "con-blinkcx1",
        requiresZendeskAccountLogin: true,
        apiCallSignals: ["Direct Zendesk API call"],
        zendeskApiSubdomain: "con-blinkcx1",
      },
      { hasOAuthConnection: false, hasAccountSession: false },
    );
    assert.equal(Number(mixedPrompts.needsAccountLogin) + Number(mixedPrompts.needsOAuth), 1);
  });

  it("enforces a 2-minute (120,000 ms) 2FA timeout constant", () => {
    assert.equal(TWO_FACTOR_TIMEOUT_MS, 120_000);
  });

  it("auto-detects all supported workbook connection types with accurate case counts", () => {
    const detected = detectWorkbookConnections([
      {
        title: "Open Zendesk Agent ticket",
        testData: "URL: https://con-blinkcx1.zendesk.com/agent/tickets/1234",
        steps: "1. Navigate to the URL in Test Data",
      },
      {
        title: "Gmail browser email check",
        testData: "URL: https://mail.google.com/mail/u/0/#inbox",
        steps: "1. Open URL https://mail.google.com/mail/u/0/#inbox\n2. Click Compose",
      },
      {
        title: "SMTP/IMAP auto-ack test",
        steps:
          '1. Send email to "support@example.com" with subject "Help" and body "Saya perlukan bantuan"\n2. Wait for email reply',
        expected: 'Email reply contains "Terima kasih"',
      },
      {
        title: "Facebook Messenger test",
        testData: "URL: https://www.messenger.com/t/12345",
        steps: "1. Navigate to the URL in Test Data",
      },
      {
        title: "Instagram DM test",
        testData: "URL: https://www.instagram.com/direct/inbox/",
        steps: "1. Navigate to the URL in Test Data",
      },
      {
        title: "TikTok inbox test",
        testData: "URL: https://www.tiktok.com/messages",
        steps: "1. Navigate to the URL in Test Data",
      },
      {
        title: "Plain public website check",
        testData: "URL: https://www.saucedemo.com",
        steps: "1. Navigate to the URL in Test Data",
      },
    ]);

    assert.equal(detected.zendesk_account.detected, true);
    assert.equal(detected.zendesk_account.caseCount, 1);
    assert.equal(detected.zendesk_oauth.detected, false);
    assert.equal(detected.gmail.detected, true);
    assert.equal(detected.gmail.caseCount, 1);
    assert.equal(detected.email_smtp.detected, true);
    assert.equal(detected.email_smtp.caseCount, 1);
    assert.equal(detected.facebook.detected, true);
    assert.equal(detected.facebook.caseCount, 1);
    assert.equal(detected.instagram.detected, true);
    assert.equal(detected.instagram.caseCount, 1);
    assert.equal(detected.tiktok.detected, true);
    assert.equal(detected.tiktok.caseCount, 1);

    const empty = detectWorkbookConnections([
      {
        title: "Public Help Center",
        testData: "URL: https://www.saucedemo.com",
        steps: "1. Navigate to the URL in Test Data",
      },
    ]);
    for (const entry of Object.values(empty)) {
      assert.equal(entry.detected, false);
      assert.equal(entry.caseCount, 0);
    }
  });

  it("does not detect Gmail connection when a @gmail.com address is only used in Test Data", () => {
    const detected = detectWorkbookConnections([
      {
        title: "REG-S1-3-005 Verify requester details",
        testData: [
          "URL: https://bimb-sandbox.zendesk.com/agent/tickets/402",
          "Requester Name: Test Customer",
          "Requester Email: customer.test@gmail.com",
        ].join("\n"),
        steps: "1. Navigate to the URL in Test Data",
        expected: 'The text "Test Customer" is displayed',
      },
    ]);

    assert.equal(detected.zendesk_account.detected, true);
    assert.equal(detected.zendesk_account.caseCount, 1);
    assert.equal(detected.gmail.detected, false);
    assert.equal(detected.gmail.caseCount, 0);
    assert.equal(detected.email_smtp.detected, false);
  });

  it("does not detect Gmail connection when a @gmail.com address appears in Expected Result", () => {
    const detected = detectWorkbookConnections([
      {
        title: "Verify requester email in ticket",
        testData: "URL: https://bimb-sandbox.zendesk.com/agent/tickets/402",
        steps: "1. Navigate to the URL in Test Data",
        expected: 'The text "customer.test@gmail.com" is displayed',
      },
    ]);

    assert.equal(detected.zendesk_account.detected, true);
    assert.equal(detected.zendesk_account.caseCount, 1);
    assert.equal(detected.gmail.detected, false);
    assert.equal(detected.gmail.caseCount, 0);
  });

  it("does not detect Gmail connection when a @gmail.com address appears in a Zendesk validation instruction", () => {
    const detected = detectWorkbookConnections([
      {
        title: "Verify requester email inside Zendesk",
        testData: "URL: https://bimb-sandbox.zendesk.com/agent/tickets/402",
        steps: [
          "1. Navigate to the URL in Test Data",
          '2. Fill [name="requester_email"] with "customer.test@gmail.com"',
        ].join("\n"),
        expected: '[data-test-id="requester-email"] displays "customer.test@gmail.com"',
      },
    ]);

    assert.equal(detected.zendesk_account.detected, true);
    assert.equal(detected.zendesk_account.caseCount, 1);
    assert.equal(detected.gmail.detected, false);
    assert.equal(detected.gmail.caseCount, 0);
  });

  it("detects Gmail connection for actual Gmail navigation targets", () => {
    const detected = detectWorkbookConnections([
      {
        title: "Navigate to mail.google.com via Test Data",
        testData: "URL: https://mail.google.com/mail/u/0/#inbox",
        steps: "1. Navigate to the URL in Test Data",
      },
      {
        title: "Navigate to https://gmail.com in step",
        steps: "1. Navigate to https://gmail.com",
      },
      {
        title: "Navigate to www.gmail.com in step",
        steps: "1. Go to www.gmail.com",
      },
      {
        title: "Navigate to Gmail by name",
        steps: "1. Navigate to Gmail",
      },
    ]);

    assert.equal(detected.gmail.detected, true);
    assert.equal(detected.gmail.caseCount, 4);
    assert.equal(detected.email_smtp.detected, false);
  });

  it("detects Gmail connection for Gmail inbox operations", () => {
    const detected = detectWorkbookConnections([
      {
        title: "Open Gmail inbox and search",
        steps: [
          "1. Open Gmail inbox",
          '2. Search for "Ticket #402"',
        ].join("\n"),
        expected: 'The text "Ticket #402" is displayed',
      },
      {
        title: "Compose email in Gmail",
        steps: [
          "1. Sign in to Gmail",
          '2. Click "Compose" in Gmail',
        ].join("\n"),
      },
      {
        title: "Verify reply in Gmail inbox",
        steps: "1. Check Gmail inbox for auto-acknowledgement",
        expected: 'The text "Terima kasih" is displayed in Gmail inbox',
      },
    ]);

    assert.equal(detected.gmail.detected, true);
    assert.equal(detected.gmail.caseCount, 3);
    assert.equal(detected.email_smtp.detected, false);
  });

  it("retains SMTP and IMAP connection detection even when using @gmail.com addresses", () => {
    const detected = detectWorkbookConnections([
      {
        title: "SMTP send and IMAP reply wait",
        testData: [
          "TO: support@example.com",
          "FROM: sender.qa@gmail.com",
          "SUBJECT: BIMB Inquiry",
        ].join("\n"),
        steps: [
          "1. Send email using Test Data",
          "2. Wait for email reply",
        ].join("\n"),
        expected: 'Email reply contains "Terima kasih"',
      },
    ]);

    assert.equal(detected.email_smtp.detected, true);
    assert.equal(detected.email_smtp.caseCount, 1);
    assert.equal(detected.gmail.detected, false);
    assert.equal(detected.gmail.caseCount, 0);
  });

  it("detects SMTP/IMAP connection for Reply to email steps without triggering Gmail", () => {
    const detected = detectWorkbookConnections([
      {
        title: "REG-CC-007 Customer replies while Pending",
        testData: [
          "TICKET_ID: 482",
          "BODY: Here are my last 4 digits: 4829",
          "URL: https://bankislamsupport1796967976.zendesk.com/agent/tickets/482",
        ].join("\n"),
        steps: [
          "1. Reply to email using Test Data",
          "2. Navigate to the URL in Test Data",
        ].join("\n"),
        expected: 'The text "Open" is visible',
      },
    ]);

    assert.equal(detected.email_smtp.detected, true);
    assert.equal(detected.email_smtp.caseCount, 1);
    assert.equal(detected.zendesk_account.detected, true);
    assert.equal(detected.zendesk_account.caseCount, 1);
    assert.equal(detected.gmail.detected, false);
  });

  it("detects SMTP/IMAP connection for Check recent email steps without triggering Gmail", () => {
    const detected = detectWorkbookConnections([
      {
        title: "REG-CC-005 Verify CSAT email",
        testData: "TICKET_ID: 595",
        steps: "1. Check recent email using Test Data",
        expected: 'Recent email contains "How would you rate"',
      },
    ]);

    assert.equal(detected.email_smtp.detected, true);
    assert.equal(detected.email_smtp.caseCount, 1);
    assert.equal(detected.gmail.detected, false);
  });

  it("accurately distinguishes mixed Zendesk and Gmail workflows", () => {
    const detected = detectWorkbookConnections([
      {
        title: "Zendesk-only case with Gmail requester data",
        testData: [
          "URL: https://bimb-sandbox.zendesk.com/agent/tickets/402",
          "Requester Email: customer.test@gmail.com",
        ].join("\n"),
        steps: "1. Navigate to the URL in Test Data",
        expected: 'The text "customer.test@gmail.com" is displayed',
      },
      {
        title: "Combined Gmail + Zendesk workflow",
        steps: [
          "1. Open https://mail.google.com/mail/u/0/#inbox",
          "2. Navigate to https://bimb-sandbox.zendesk.com/agent/tickets/402",
        ].join("\n"),
        expected: 'The text "Bank Islam" is displayed',
      },
      {
        title: "Gmail-only inbox verification",
        steps: "1. Open Gmail inbox",
        expected: 'The text "Bank Islam" is displayed',
      },
    ]);

    assert.equal(detected.zendesk_account.detected, true);
    assert.equal(detected.zendesk_account.caseCount, 2);
    assert.equal(detected.gmail.detected, true);
    assert.equal(detected.gmail.caseCount, 2);
    assert.equal(detected.email_smtp.detected, false);
  });
});
