import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createAsyncAdapterRegistry, runAsyncVerification } from "../async-verification-runner.ts";
import { createZendeskAsyncAdapters } from "../zendesk-async-adapter.ts";
import { parseAsyncVerificationConfig } from "../../qa/async-verification.ts";

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

test("Zendesk async adapter dynamically resolves Intelligent Triage Topic via ticket_fields + ticket API", async () => {
  const requests: Array<{ url: string; auth: string | null; redirect: string | undefined }> = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input);
    const hdrs = new Headers(init?.headers);
    requests.push({ url, auth: hdrs.get("authorization"), redirect: init?.redirect });
    if (url.endsWith("/api/v2/ticket_fields.json")) {
      return jsonResponse({
        ticket_fields: [
          {
            id: 9001,
            type: "tagger",
            title: "Topic",
            active: true,
            custom_field_options: [
              { name: "FCR::Credit Card::Activate Card", value: "topic__credit_card__activate" },
            ],
          },
        ],
      });
    }
    if (url.endsWith("/api/v2/tickets/402.json")) {
      return jsonResponse({
        ticket: {
          id: 402,
          status: "open",
          tags: [],
          custom_fields: [{ id: 9001, value: "topic__credit_card__activate" }],
        },
      });
    }
    return jsonResponse({}, 404);
  };

  const registry = createAsyncAdapterRegistry(
    createZendeskAsyncAdapters({
      subdomain: "demo-sandbox",
      projectId: "proj-1",
      environmentId: null,
      oauthToken: "tok_test_123",
      fetchImpl,
    }),
  );

  const config = parseAsyncVerificationConfig({
    source: "zendesk_classification",
    target: "ticket:402",
    expectedField: "topic",
    expectedState: "Credit Card",
    match: "contains",
    pollIntervalMs: 100,
    maxWaitMs: 2000,
    maxAttempts: 3,
  });

  const result = await runAsyncVerification({
    config,
    registry,
    projectId: "proj-1",
    environmentId: null,
    runId: "run-1",
    correlationId: "402",
  });

  assert.equal(result.passed, true);
  assert.equal(result.classification, "confirmed_expected");
  assert.match(result.observedValue ?? "", /FCR::Credit Card::Activate Card/);
  assert.equal(requests.every((r) => r.redirect === "manual"), true);
  assert.equal(requests.every((r) => r.auth === "Bearer tok_test_123"), true);
});

test("Zendesk async adapter correlates delayed email ticket by subject token and waits for pending topic", async () => {
  let searchCalls = 0;
  const fetchImpl: typeof fetch = async (input) => {
    const url = String(input);
    if (url.endsWith("/api/v2/ticket_fields.json")) {
      return jsonResponse({
        ticket_fields: [
          {
            id: 77,
            type: "tagger",
            title: "Topic",
            active: true,
            custom_field_options: [
              { name: "FCR::Financing::Apply for financing", value: "topic__financing__apply" },
            ],
          },
        ],
      });
    }
    if (url.includes("/api/v2/search.json")) {
      searchCalls += 1;
      if (searchCalls === 1) {
        return jsonResponse({ results: [] }); // email not yet ingested
      }
      if (searchCalls === 2) {
        return jsonResponse({ results: [{ id: 888, status: "new", custom_fields: [{ id: 77, value: null }] }] }); // topic pending
      }
      return jsonResponse({
        results: [{ id: 888, status: "new", custom_fields: [{ id: 77, value: "topic__financing__apply" }] }],
      });
    }
    return jsonResponse({}, 404);
  };

  const registry = createAsyncAdapterRegistry(
    createZendeskAsyncAdapters({
      subdomain: "demo-sandbox",
      projectId: "proj-1",
      environmentId: "env-a",
      oauthToken: "tok_test_123",
      fetchImpl,
    }),
  );

  const config = parseAsyncVerificationConfig({
    source: "zendesk_classification",
    target: "email_triage_ticket",
    expectedField: "topic",
    expectedState: "Financing",
    match: "contains",
    pollIntervalMs: 100,
    maxWaitMs: 3000,
    maxAttempts: 5,
    missingDataPolicy: "retry_until_timeout",
  });

  const result = await runAsyncVerification({
    config,
    registry,
    projectId: "proj-1",
    environmentId: "env-a",
    runId: "run-2",
    correlationId: "QA-CORR-999",
  });

  assert.equal(result.passed, true);
  assert.equal(result.classification, "confirmed_expected");
  assert.equal(searchCalls, 3);
  assert.match(result.observedValue ?? "", /Financing/);
});

test("Zendesk async adapter uses domain-scoped cookies from storageState and fails closed on 401/429", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "zd-async-test-"));
  const statePath = path.join(dir, "state.json");
  await writeFile(
    statePath,
    JSON.stringify({
      cookies: [
        { name: "_zendesk_session", value: "valid_cookie", domain: ".demo-sandbox.zendesk.com", expires: Date.now() / 1000 + 3600 },
        { name: "other_site", value: "must_not_send", domain: ".evil.example.com", expires: Date.now() / 1000 + 3600 },
      ],
    }),
    "utf8",
  );

  try {
    let seenCookie = "";
    const fetch401: typeof fetch = async (_input, init) => {
      seenCookie = new Headers(init?.headers).get("cookie") ?? "";
      return jsonResponse({ error: "Couldn't authenticate you" }, 401);
    };
    const registry = createAsyncAdapterRegistry(
      createZendeskAsyncAdapters({
        subdomain: "demo-sandbox",
        projectId: "proj-1",
        environmentId: null,
        storageStatePath: statePath,
        fetchImpl: fetch401,
      }),
    );

    const config = parseAsyncVerificationConfig({
      source: "zendesk_ticket",
      target: "ticket:402",
      expectedField: "status",
      expectedState: "open",
      pollIntervalMs: 100,
      maxWaitMs: 2000,
      maxAttempts: 3,
    });

    const res = await runAsyncVerification({
      config,
      registry,
      projectId: "proj-1",
      environmentId: null,
      runId: "run-3",
      correlationId: "402",
    });

    assert.equal(res.passed, false);
    assert.equal(res.classification, "auth_failed");
    assert.equal(res.authFailure, true);
    assert.equal(res.evidence.attempts, 1);
    assert.match(seenCookie, /_zendesk_session=valid_cookie/);
    assert.doesNotMatch(seenCookie, /must_not_send/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
