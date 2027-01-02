import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { parseIdentityConfig, resolveAuthorizedIdentityState } from "../../qa/identities.ts";
import { projectEnvironmentRuntime } from "../../qa/project-environment.ts";
import type { QaCaseContent } from "../../qa/contracts.ts";
import { optionsFromEnv, runBrowserCases, type InstructionCase, type RunnerOptions } from "../runner.ts";
import { dependencyScope } from "../dependency-run.ts";

function makeCase(
  testCaseId: string,
  url: string,
  expectedText: string,
): InstructionCase {
  return {
    testCaseId,
    sourceSheet: "Regression",
    sourceRow: 2,
    status: "READY",
    defaultAssertionApplied: false,
    verificationRequirements: [],
    unmappableSteps: [],
    clarificationQuestions: [],
    requiredAdapters: ["playwright"],
    executionProfile: { mode: "browser", conversationTransport: null },
    actions: [
      {
        type: "navigate",
        url,
        sourceStep: `Navigate to ${url}`,
        mappingSource: "deterministic",
      },
    ],
    assertions: [
      {
        type: "text",
        locator: { strategy: "css", value: "#workspace-banner" },
        expected: expectedText,
        match: "contains",
        mappingSource: "deterministic",
      },
    ],
  } as unknown as InstructionCase;
}

function makeContent(title: string, identity?: QaCaseContent["identity"]): QaCaseContent {
  return {
    title,
    precondition: "Authenticated workspace",
    testData: "",
    steps: "Open workspace",
    expected: "Workspace loads",
    method: "contains",
    assertionMethods: {},
    draft: false,
    ...(identity ? { identity } : {}),
  };
}

function storageStateJson(cookieName: string, cookieValue: string, host: string): string {
  return JSON.stringify({
    cookies: [
      {
        name: cookieName,
        value: cookieValue,
        domain: host,
        path: "/",
        expires: Math.floor(Date.now() / 1000) + 3600,
        httpOnly: false,
        secure: false,
        sameSite: "Lax",
      },
    ],
    origins: [],
  });
}

test("G3: parseIdentityConfig validates aliases, forbids secrets, and enforces distinct primary/observer", () => {
  const valid = parseIdentityConfig({
    primary: "admin_creator",
    observer: "elite_observer",
    domain: "example.zendesk.com",
    observerCheck: {
      url: "https://example.zendesk.com/agent/filters",
      locator: { strategy: "text", value: "Private Filter QA-1" },
      expect: "absent",
      workspaceReadySelector: "#workspace-root",
    },
  });
  assert.equal(valid.primary, "admin_creator");
  assert.equal(valid.observer, "elite_observer");

  assert.throws(() => parseIdentityConfig({ primary: "my_password_account" }), /credential-related/i);
  assert.throws(() => parseIdentityConfig({ primary: "same_user", observer: "SAME_USER" }), /distinct/i);
  assert.throws(
    () =>
      parseIdentityConfig({
        primary: "admin",
        observerCheck: {
          url: "https://example.zendesk.com/agent/filters",
          locator: { strategy: "text", value: "Private" },
          expect: "absent",
          workspaceReadySelector: "#root",
        },
      }),
    /explicit observer identity/i,
  );
});

test("G3: resolveAuthorizedIdentityState enforces fail-closed isolation across alias, domain, user, project, and environment", () => {
  // Backward-compatible single-account default fallback
  const singleDefault = resolveAuthorizedIdentityState({
    defaultStorageState: "/tmp/default-state.json",
  });
  assert.equal(singleDefault.ok, true);
  if (singleDefault.ok) {
    assert.equal(singleDefault.alias, "default");
    assert.equal(singleDefault.storageStatePath, "/tmp/default-state.json");
  }

  // Explicit missing alias fails closed — never substitutes default
  const missing = resolveAuthorizedIdentityState({
    requestedAlias: "observer_b",
    defaultStorageState: "/tmp/default-state.json",
    identityStates: {
      creator_a: { alias: "creator_a", storageStatePath: "/tmp/a.json", domain: "tenant.zendesk.com" },
    },
  });
  assert.equal(missing.ok, false);
  if (!missing.ok) assert.equal(missing.code, "MISSING_IDENTITY");

  // Domain mismatch fails closed
  const domainMismatch = resolveAuthorizedIdentityState({
    requestedAlias: "creator_a",
    expectedDomain: "other.zendesk.com",
    identityStates: {
      creator_a: { alias: "creator_a", storageStatePath: "/tmp/a.json", domain: "tenant.zendesk.com" },
    },
  });
  assert.equal(domainMismatch.ok, false);
  if (!domainMismatch.ok) assert.equal(domainMismatch.code, "DOMAIN_MISMATCH");

  // Cross-user and cross-project scope mismatch fail closed
  const crossUser = resolveAuthorizedIdentityState({
    requestedAlias: "creator_a",
    expectedUserId: "user-2",
    identityStates: {
      creator_a: { alias: "creator_a", storageStatePath: "/tmp/a.json", userId: "user-1", projectId: "proj-1" },
    },
  });
  assert.equal(crossUser.ok, false);
  if (!crossUser.ok) assert.equal(crossUser.code, "SCOPE_MISMATCH");

  const crossProject = resolveAuthorizedIdentityState({
    requestedAlias: "creator_a",
    expectedProjectId: "proj-2",
    identityStates: {
      creator_a: { alias: "creator_a", storageStatePath: "/tmp/a.json", userId: "user-1", projectId: "proj-1" },
    },
  });
  assert.equal(crossProject.ok, false);
  if (!crossProject.ok) assert.equal(crossProject.code, "SCOPE_MISMATCH");
});

test("G3: projectEnvironmentRuntime strips QA_IDENTITY_STORAGE_STATES and optionsFromEnv parses JSON safely", () => {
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
      QA_ALLOWED_ORIGINS: "https://sandbox.example.com",
      QA_STORAGE_STATE: "/tmp/local.json",
      QA_IDENTITY_STORAGE_STATES: JSON.stringify({ creator: "/tmp/creator.json" }),
    },
  );
  assert.equal(runtime.QA_STORAGE_STATE, undefined);
  assert.equal(runtime.QA_IDENTITY_STORAGE_STATES, undefined);

  const parsed = optionsFromEnv({
    QA_ALLOWED_ORIGINS: "https://sandbox.example.com",
    QA_IDENTITY_STORAGE_STATES: JSON.stringify({
      creator: { alias: "creator", storageStatePath: "/tmp/creator.json" },
    }),
  });
  assert.ok(parsed.identityStates?.creator);
});

test("G3: Playwright multi-identity execution isolates sessions, verifies creator+observer privacy, and distinguishes auth/403/loading failures", async () => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "qa-g3-test-"));
  const server = createServer((req, res) => {
    const cookie = req.headers.cookie ?? "";
    const url = req.url ?? "/";

    if (url.startsWith("/auth/v3/signin")) {
      res.writeHead(200, { "content-type": "text/html" });
      res.end(`<main><h1>Sign in</h1><input type="password" name="pwd" /></main>`);
      return;
    }

    if (url.startsWith("/filters-403")) {
      res.writeHead(403, { "content-type": "text/html" });
      res.end(`<main>Forbidden</main>`);
      return;
    }

    if (url.startsWith("/filters-incomplete")) {
      res.writeHead(200, { "content-type": "text/html" });
      res.end(`<main><div id="loading-spinner">Loading...</div></main>`);
      return;
    }

    if (cookie.includes("qa_role=expired")) {
      res.writeHead(302, { location: "/auth/v3/signin" });
      res.end();
      return;
    }

    if (cookie.includes("qa_role=creator")) {
      res.writeHead(200, { "content-type": "text/html" });
      res.end(`
        <main id="workspace-root">
          <div id="workspace-banner">Signed in as Creator</div>
          <ul id="filters"><li>Private Filter QA-100</li></ul>
        </main>
      `);
      return;
    }

    if (cookie.includes("qa_role=observer")) {
      res.writeHead(200, { "content-type": "text/html" });
      res.end(`
        <main id="workspace-root">
          <div id="workspace-banner">Signed in as Observer</div>
          <ul id="filters"><li>Shared Filter</li></ul>
        </main>
      `);
      return;
    }

    res.writeHead(200, { "content-type": "text/html" });
    res.end(`<main id="workspace-root"><div id="workspace-banner">Anonymous</div></main>`);
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    const creatorState = path.join(tempDir, "creator.json");
    const observerState = path.join(tempDir, "observer.json");
    const expiredState = path.join(tempDir, "expired.json");
    await writeFile(creatorState, storageStateJson("qa_role", "creator", "127.0.0.1"), "utf8");
    await writeFile(observerState, storageStateJson("qa_role", "observer", "127.0.0.1"), "utf8");
    await writeFile(expiredState, storageStateJson("qa_role", "expired", "127.0.0.1"), "utf8");

    const scope = dependencyScope("proj-1", null, "run-g3", []);
    const identityStates = {
      creator: { alias: "creator", storageStatePath: creatorState, projectId: "proj-1", environmentId: null },
      observer: { alias: "observer", storageStatePath: observerState, projectId: "proj-1", environmentId: null },
      expired_obs: { alias: "expired_obs", storageStatePath: expiredState, projectId: "proj-1", environmentId: null },
    };

    const baseOptions: RunnerOptions = {
      origins: new Set([baseUrl]),
      timeout: 5000,
      assertionTimeout: 3000,
      headless: true,
      allowRepeat: true,
      captureText: false,
      retryDelayMs: 0,
      dependencyScope: scope,
      identityStates,
    };

    // 1. Creator sees private filter; observer loads authenticated workspace and confirms absence
    const casePrivacyPass = makeCase("G3-001", `${baseUrl}/filters`, "Signed in as Creator");
    // 2. Observer gets HTTP 403 -> must FAIL as workspace_not_ready (NOT confirmed_absent, NOT authFailure)
    const case403 = makeCase("G3-002", `${baseUrl}/filters`, "Signed in as Creator");
    // 3. Observer page never renders workspaceReadySelector -> must FAIL (missing element alone != privacy)
    const caseIncomplete = makeCase("G3-003", `${baseUrl}/filters`, "Signed in as Creator");
    // 4. Expired secondary session -> authFailure, zero retries, blocks next case using expired_obs
    const caseExpired1 = makeCase("G3-004", `${baseUrl}/filters`, "Signed in as Creator");
    const caseExpired2 = makeCase("G3-005", `${baseUrl}/filters`, "Signed in as Creator");
    // 5. Unrelated case using valid creator+observer still runs and passes after expired_obs fails
    const caseUnrelated = makeCase("G3-006", `${baseUrl}/filters`, "Signed in as Creator");

    const caseValidation = new Map<string, QaCaseContent>([
      [
        "G3-001",
        makeContent("Creator + observer privacy pass", {
          primary: "creator",
          observer: "observer",
          observerCheck: {
            url: `${baseUrl}/filters`,
            locator: { strategy: "text", value: "Private Filter QA-100" },
            expect: "absent",
            workspaceReadySelector: "#workspace-root",
          },
        }),
      ],
      [
        "G3-002",
        makeContent("Observer 403 permission denial", {
          primary: "creator",
          observer: "observer",
          observerCheck: {
            url: `${baseUrl}/filters-403`,
            locator: { strategy: "text", value: "Private Filter QA-100" },
            expect: "absent",
            workspaceReadySelector: "#workspace-root",
          },
        }),
      ],
      [
        "G3-003",
        makeContent("Observer incomplete workspace load", {
          primary: "creator",
          observer: "observer",
          observerCheck: {
            url: `${baseUrl}/filters-incomplete`,
            locator: { strategy: "text", value: "Private Filter QA-100" },
            expect: "absent",
            workspaceReadySelector: "#workspace-root",
          },
        }),
      ],
      [
        "G3-004",
        makeContent("Expired observer identity", {
          primary: "creator",
          observer: "expired_obs",
          observerCheck: {
            url: `${baseUrl}/filters`,
            locator: { strategy: "text", value: "Private Filter QA-100" },
            expect: "absent",
            workspaceReadySelector: "#workspace-root",
          },
        }),
      ],
      [
        "G3-005",
        makeContent("Second case depending on expired observer", {
          primary: "creator",
          observer: "expired_obs",
          observerCheck: {
            url: `${baseUrl}/filters`,
            locator: { strategy: "text", value: "Private Filter QA-100" },
            expect: "absent",
            workspaceReadySelector: "#workspace-root",
          },
        }),
      ],
      [
        "G3-006",
        makeContent("Unrelated case with healthy identities", {
          primary: "creator",
          observer: "observer",
          observerCheck: {
            url: `${baseUrl}/filters`,
            locator: { strategy: "text", value: "Shared Filter" },
            expect: "visible",
            workspaceReadySelector: "#workspace-root",
          },
        }),
      ],
    ]);

    const results = await runBrowserCases(
      [casePrivacyPass, case403, caseIncomplete, caseExpired1, caseExpired2, caseUnrelated],
      { ...baseOptions, caseValidation },
    );

    const byId = new Map(results.map((r) => [r.testCaseId, r]));

    assert.equal(byId.get("G3-001")?.status, "PASS");
    assert.equal(
      (byId.get("G3-001")?.attempts[0]?.runtime.observerVerification as { classification?: string })?.classification,
      "confirmed_absent",
    );

    assert.equal(byId.get("G3-002")?.status, "FAIL");
    assert.equal(
      (byId.get("G3-002")?.attempts[0]?.runtime.observerVerification as { classification?: string })?.classification,
      "workspace_not_ready",
    );
    assert.equal(byId.get("G3-002")?.attempts[0]?.runtime.authFailure, undefined);

    assert.equal(byId.get("G3-003")?.status, "FAIL");
    assert.equal(
      (byId.get("G3-003")?.attempts[0]?.runtime.observerVerification as { classification?: string })?.classification,
      "workspace_not_ready",
    );

    // Expired secondary session: CANNOT RUN (auth failure, not product defect), zero retries (1 attempt)
    assert.equal(byId.get("G3-004")?.status, "CANNOT RUN");
    assert.equal(byId.get("G3-004")?.attempts.length, 1);
    assert.equal(byId.get("G3-004")?.attempts[0]?.runtime.authFailure, true);
    assert.equal(byId.get("G3-004")?.attempts[0]?.runtime.authIdentity, "expired_obs");

    // Second case depending on expired_obs is immediately PREFLIGHT_BLOCKED
    assert.equal(byId.get("G3-005")?.disposition, "PREFLIGHT_BLOCKED");

    // Unrelated case with healthy identities still passes!
    assert.equal(byId.get("G3-006")?.status, "PASS");
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(tempDir, { recursive: true, force: true });
  }
});
