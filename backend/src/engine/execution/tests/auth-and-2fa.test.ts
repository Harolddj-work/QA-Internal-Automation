import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import {
  isDirectZendeskApiCase,
  isZendeskAgentUrl,
  isZendeskApiUrl,
  isZendeskHost,
  isZendeskOAuthUrl,
  MissingZendeskAccountSessionError,
  MissingZendeskOAuthError,
  requiresZendeskAccountSession,
  resolveOAuthPlaceholders,
} from "../oauth.js";
import {
  extractTicketIdFromUrl,
  runOptionalCaseApiValidation,
} from "../api-validation.js";
import { isTransientError } from "../attempt-policy.js";
import { classify, type AttemptResult } from "../results.js";
import {
  caseInvolvesLogin,
  DEFAULT_TWO_FACTOR_TIMEOUT_MS,
  isExplicitTwoFactorAction,
  requestTwoFactorCode,
  TwoFactorCancelledError,
  TwoFactorTimeoutError,
} from "../two-factor.js";

describe("Zendesk OAuth & 2FA Execution Helpers", () => {
  it("scopes Zendesk OAuth header injection strictly to zendesk.com /api/ endpoints", () => {
    assert.equal(isZendeskHost("https://zendesk.com/api/v2/tickets.json"), true);
    assert.equal(isZendeskHost("https://harayabank.zendesk.com/agent/tickets/1"), true);
    assert.equal(isZendeskHost("https://evil-zendesk.com/api"), false);
    assert.equal(isZendeskHost("https://example.com/?next=harayabank.zendesk.com"), false);
    assert.equal(isZendeskHost("not-a-url"), false);

    assert.equal(isZendeskApiUrl("https://con-blinkcx1.zendesk.com/api/v2/tickets.json"), true);
    assert.equal(isZendeskApiUrl("https://con-blinkcx1.zendesk.com/api/oauth/zendesk/start"), false);
    assert.equal(isZendeskOAuthUrl("https://con-blinkcx1.zendesk.com/oauth/authorizations/new?client_id=abc"), true);
    assert.equal(isZendeskOAuthUrl("https://con-blinkcx1.zendesk.com/api/v2/tickets.json"), false);
    assert.equal(isZendeskApiUrl("https://harayabank.zendesk.com/hc/en-us/requests/new"), false);
    assert.equal(isZendeskApiUrl("https://evil-zendesk.com/api/v2/tickets.json"), false);
    assert.equal(isZendeskAgentUrl("https://con-blinkcx1.zendesk.com/agent/tickets/123"), true);
    assert.equal(isZendeskAgentUrl("https://harayabank.zendesk.com/hc/en-us/requests/new"), false);
  });

  it("identifies direct Zendesk API cases so they use logged-in account session instead of OAuth", () => {
    const directApiCase = {
      actions: [
        {
          type: "navigate",
          url: "https://con-blinkcx1.zendesk.com/api/v2/automations/18627462686479.json",
          description: "Open automation endpoint",
          sourceStep: "1. Navigate to the URL in Test Data",
        },
      ],
      preCondition: "1. Automation exists\n2. Authenticate using Zendesk Oauth (Admin scope)",
      sourceTestSteps: "1. Navigate to https://con-blinkcx1.zendesk.com/api/v2/automations/18627462686479.json",
    };

    assert.equal(isDirectZendeskApiCase(directApiCase), true);
    assert.equal(requiresZendeskAccountSession(directApiCase), true);

    const helpCenterWithApiVerify = {
      actions: [
        {
          type: "navigate",
          url: "https://harayabank.zendesk.com/hc/en-us/requests/new",
          description: "Open Help Center form",
          sourceStep: "1. Navigate to the URL in Test Data",
        },
        {
          type: "navigate",
          url: "https://con-blinkcx1.zendesk.com/api/v2/tickets.json?per_page=1",
          description: "Verify ticket",
          sourceStep: "14. Navigate to API URL",
        },
      ],
      preCondition: "Authenticate using Zendesk OAuth",
    };

    assert.equal(isDirectZendeskApiCase(helpCenterWithApiVerify), false);
    assert.equal(requiresZendeskAccountSession(helpCenterWithApiVerify), false);

    const agentCase = {
      actions: [
        {
          type: "navigate",
          url: "https://con-blinkcx1.zendesk.com/agent/tickets/42",
          description: "Open ticket in Agent workspace",
        },
      ],
    };
    assert.equal(isDirectZendeskApiCase(agentCase), false);
    assert.equal(requiresZendeskAccountSession(agentCase), true);

    const explicitLoginAgentCase = {
      actions: [
        {
          type: "navigate",
          url: "https://con-blinkcx1.zendesk.com/access/normal",
          description: "Open Zendesk login page",
        },
        {
          type: "fill",
          description: "Fill Password field",
          sourceStep: '3. Enter "secret" into "Password" field',
        },
        {
          type: "navigate",
          url: "https://con-blinkcx1.zendesk.com/agent/tickets/1072639",
          description: "Open ticket after explicit login",
        },
      ],
    };
    assert.equal(isDirectZendeskApiCase(explicitLoginAgentCase), false);
    assert.equal(requiresZendeskAccountSession(explicitLoginAgentCase), false);

    assert.equal(isTransientError(new MissingZendeskAccountSessionError()), false);
  });

  it("substitutes Zendesk OAuth placeholders and throws cleanly when missing", () => {
    assert.equal(
      resolveOAuthPlaceholders("Bearer {{ZENDESK_OAUTH_KEY}}", "zndsk_secret_123"),
      "Bearer zndsk_secret_123",
    );
    assert.equal(resolveOAuthPlaceholders("plain value"), "plain value");
    assert.throws(
      () => resolveOAuthPlaceholders("{{ZENDESK_OAUTH_KEY}}"),
      MissingZendeskOAuthError,
    );
  });

  it("detects explicit 2FA actions while ignoring regular login fields", () => {
    assert.equal(
      isExplicitTwoFactorAction({
        type: "fill",
        locator: { strategy: "label", value: "Verification Code" },
        value: "{{2FA_CODE}}",
        description: "Enter 2FA code",
        sourceStep: "Enter the 2FA verification code",
        mappingSource: "DETERMINISTIC",
      }),
      true,
    );

    assert.equal(
      isExplicitTwoFactorAction({
        type: "fill",
        locator: { strategy: "label", value: "Password" },
        value: "secret_sauce",
        description: "Enter password",
        sourceStep: "Fill Password with secret_sauce",
        mappingSource: "DETERMINISTIC",
      }),
      false,
    );

    // Regression: prose mentioning "OTP" inside a Description field must NOT trigger 2FA.
    const fraudDescriptionAction = {
      type: "fill" as const,
      locator: { strategy: "xpath" as const, value: '//*[@aria-label="Description. Press Alt+0 for help."]' },
      value: "My card is still in my possession and I did not share my OTP. Please block my card.",
      description: "Fill description",
      sourceStep: '6. Fill //*[@aria-label="Description. Press Alt+0 for help."] with "My card is still in my possession and I did not share my OTP. Please block my card."',
      mappingSource: "DETERMINISTIC" as const,
    };
    assert.equal(isExplicitTwoFactorAction(fraudDescriptionAction), false);
    assert.equal(
      caseInvolvesLogin({
        scenario: "Report Fraud or Lost Card",
        preCondition: "Help Center form is open. Authenticate using Zendesk OAuth.",
        actions: [
          {
            type: "navigate",
            url: "https://harayabank.zendesk.com/hc/en-us/requests/new",
            description: "Open request form",
            sourceStep: "1. Navigate to the URL in Test Data",
            mappingSource: "DETERMINISTIC",
          },
          fraudDescriptionAction,
        ],
      }),
      false,
    );

    assert.equal(
      caseInvolvesLogin({
        scenario: "Agent signs in to Zendesk",
        preCondition: "Fresh browser context",
        actions: [
          {
            type: "navigate",
            url: "https://harayabank.zendesk.com/access/login",
            description: "Open login",
            sourceStep: "1. Navigate to login page",
            mappingSource: "DETERMINISTIC",
          },
          {
            type: "fill",
            locator: { strategy: "label", value: "Password" },
            value: "secret",
            description: "Enter password",
            sourceStep: '2. Fill "Password" with "secret"',
            mappingSource: "DETERMINISTIC",
          },
        ],
      }),
      true,
    );
  });

  it("defaults 2FA timeout to 2 minutes (120,000 ms)", () => {
    assert.equal(DEFAULT_TWO_FACTOR_TIMEOUT_MS, 120_000);
  });

  it("pauses for 2FA response, returns submitted code, and deletes temporary files", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "qa-2fa-test-"));
    try {
      const codePromise = requestTwoFactorCode({
        interactionDirectory: dir,
        timeoutMs: 5000,
        testCaseId: "TC-2FA-1",
        sourceSheet: "Login",
        sourceRow: 3,
        attempt: 1,
        pageUrl: "https://harayabank.zendesk.com/two_factor",
        prompt: "Enter 2FA code",
      });

      // Wait for challenge.json to appear and reply with response.json.
      let challengeId = "";
      for (let i = 0; i < 30; i += 1) {
        try {
          const raw = JSON.parse(await fs.readFile(path.join(dir, "challenge.json"), "utf8")) as { challengeId: string };
          challengeId = raw.challengeId;
          break;
        } catch {
          await new Promise((r) => setTimeout(r, 50));
        }
      }
      assert.ok(challengeId, "challenge.json should be written");

      await fs.writeFile(
        path.join(dir, "response.json"),
        JSON.stringify({ challengeId, code: "654321" }),
        "utf8",
      );

      const submitted = await codePromise;
      assert.equal(submitted, "654321");

      // Both challenge.json and response.json should be cleaned up immediately.
      await assert.rejects(() => fs.stat(path.join(dir, "challenge.json")));
      await assert.rejects(() => fs.stat(path.join(dir, "response.json")));
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it("times out with TwoFactorTimeoutError and cancels with TwoFactorCancelledError", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "qa-2fa-timeout-"));
    try {
      await assert.rejects(
        () =>
          requestTwoFactorCode({
            interactionDirectory: dir,
            timeoutMs: 250,
            testCaseId: "TC-2FA-2",
            sourceSheet: "Login",
            sourceRow: 4,
            attempt: 1,
            pageUrl: "https://harayabank.zendesk.com/two_factor",
            prompt: "Enter 2FA code",
          }),
        TwoFactorTimeoutError,
      );

      const cancelPromise = requestTwoFactorCode({
        interactionDirectory: dir,
        timeoutMs: 5000,
        testCaseId: "TC-2FA-3",
        sourceSheet: "Login",
        sourceRow: 5,
        attempt: 1,
        pageUrl: "https://harayabank.zendesk.com/two_factor",
        prompt: "Enter 2FA code",
      });

      let challengeId = "";
      for (let i = 0; i < 30; i += 1) {
        try {
          const raw = JSON.parse(await fs.readFile(path.join(dir, "challenge.json"), "utf8")) as { challengeId: string };
          challengeId = raw.challengeId;
          break;
        } catch {
          await new Promise((r) => setTimeout(r, 50));
        }
      }
      await fs.writeFile(
        path.join(dir, "response.json"),
        JSON.stringify({ challengeId, cancelled: true }),
        "utf8",
      );

      await assert.rejects(() => cancelPromise, TwoFactorCancelledError);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it("clears a pending 2FA challenge when the run is cancelled", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "qa-2fa-run-cancel-"));
    const controller = new AbortController();
    try {
      await assert.rejects(requestTwoFactorCode({
        interactionDirectory: dir,
        timeoutMs: 5000,
        testCaseId: "TC-2FA-4",
        sourceSheet: "Login",
        sourceRow: 6,
        attempt: 1,
        pageUrl: "https://example.test/two_factor",
        prompt: "Enter 2FA code",
        signal: controller.signal,
        progress: () => controller.abort(new Error("Run cancelled.")),
      }), /Run cancelled/);
      assert.deepEqual(await fs.readdir(dir), []);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it("extracts ticket IDs from Zendesk URLs and applies guardrails when API is not set up", async () => {
    assert.equal(
      extractTicketIdFromUrl("https://harayabank.zendesk.com/hc/en-us/requests/1072639"),
      "1072639",
    );
    assert.equal(
      extractTicketIdFromUrl("https://con-blinkcx1.zendesk.com/agent/tickets/1072639"),
      "1072639",
    );
    assert.equal(
      extractTicketIdFromUrl("https://con-blinkcx1.zendesk.com/api/v2/tickets/1072639.json"),
      "1072639",
    );

    const baseContent = {
      title: "Submit Fraud Form",
      precondition: "Form is active",
      testData: "URL: https://harayabank.zendesk.com/hc/en-us/requests/new",
      steps: '1. Navigate to the URL in Test Data\n2. Click button "Submit"',
      expected: 'The text "Your request was successfully submitted" is displayed',
      method: "exact" as const,
      assertionMethods: {},
      draft: false,
      apiValidation: {
        enabled: true,
        fields: [{ key: "brand_id" as const, expected: "18624861136399" }],
      },
    };

    // Guardrail: when API credentials are not configured, skip API validation cleanly without throwing.
    const skippedNoAuth = await runOptionalCaseApiValidation({
      caseContent: baseContent,
      caseResult: { status: "PASS", disposition: "EXECUTED" },
      captured: null,
      zendeskOAuthToken: undefined,
      storageStatePath: undefined,
    });
    assert.equal(skippedNoAuth?.status, "SKIPPED");
    assert.equal(skippedNoAuth?.beta, true);
    assert.match(skippedNoAuth?.guardrailReason ?? "", /not set up/i);

    // Disabled checkbox returns undefined (no API validation executed).
    const disabledRes = await runOptionalCaseApiValidation({
      caseContent: { ...baseContent, apiValidation: { enabled: false, fields: [] } },
      caseResult: { status: "PASS", disposition: "EXECUTED" },
      captured: null,
    });
    assert.equal(disabledRes, undefined);
  });

  it("classifies a 2FA timeout attempt as FAIL immediately", () => {
    const attempt: AttemptResult = {
      testCaseId: "TC-2FA-1",
      sourceSheet: "Login",
      sourceRow: 3,
      attempt: 1,
      startedAt: new Date().toISOString(),
      finishedAt: new Date().toISOString(),
      status: "FAIL",
      actions: [{ index: 0, status: "FAIL", detail: "2FA verification timed out after 2 minutes." }],
      assertions: [],
      runtime: { twoFactorFailed: true },
      errors: ["2FA verification timed out after 2 minutes."],
    };
    assert.equal(classify([attempt]), "FAIL");
  });
});
