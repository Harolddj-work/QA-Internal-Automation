import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import type { Page } from "playwright";
import { convertPipelineData } from "../../conversion/processors/conversion.processor.js";
import { runDynamicWorkflow } from "../dynamic-workflow.js";
import {
  bindDynamicTicket,
  dynamicLink,
  orderCasesBySubmissionDependency,
  substituteRuntimeTokensInCase,
} from "../ticket-chaining.js";
import type { InstructionCase, RunnerOptions } from "../runner.js";

function makeZendeskStorageState(cookieValue: string) {
  return JSON.stringify({
    cookies: [
      {
        name: "_zendesk_session",
        value: cookieValue,
        domain: "demo.zendesk.com",
        path: "/",
        httpOnly: true,
        secure: true,
      },
    ],
    origins: [],
  });
}

function createMockPage(
  routes: Map<string, (method: string, headers: Record<string, string>, data?: unknown) => { status?: number; body: unknown }>,
  initialUrl = "https://demo.zendesk.com/agent/",
): { page: Page; requests: Array<{ method: string; url: string; headers: Record<string, string>; data?: unknown }> } {
  const requests: Array<{ method: string; url: string; headers: Record<string, string>; data?: unknown }> = [];
  let currentUrl = initialUrl;

  const makeLocator = (visible = true) => {
    const loc: Record<string, unknown> = {
      filter: () => loc,
      first: () => loc,
      last: () => loc,
      nth: () => loc,
      or: () => loc,
      and: () => loc,
      locator: () => loc,
      count: async () => (visible ? 1 : 0),
      isVisible: async () => visible,
      waitFor: async () => undefined,
      click: async () => undefined,
      fill: async () => undefined,
      press: async () => undefined,
      selectOption: async () => undefined,
      getAttribute: async () => null,
      evaluate: async () => "input",
      evaluateAll: async () => -1,
      innerText: async () => "Submitted",
      inputValue: async () => "Submitted",
      scrollIntoViewIfNeeded: async () => undefined,
    };
    return loc;
  };

  const handleRequest = async (
    method: string,
    url: string,
    opts?: { headers?: Record<string, string>; data?: unknown },
  ) => {
    const headers = opts?.headers ?? {};
    requests.push({ method, url, headers, data: opts?.data });
    const parsed = new URL(url);
    const key = `${method} ${parsed.pathname}`;
    const handler = routes.get(key) ?? routes.get(parsed.pathname);
    const res = handler ? handler(method, headers, opts?.data) : { status: 404, body: {} };
    const status = res.status ?? 200;
    return {
      ok: () => status >= 200 && status < 300,
      status: () => status,
      json: async () => res.body,
      dispose: async () => undefined,
    };
  };

  const page = {
    url: () => currentUrl,
    goto: async (url: string) => {
      currentUrl = url;
    },
    locator: () => makeLocator(true),
    getByRole: () => makeLocator(true),
    getByLabel: () => makeLocator(true),
    getByPlaceholder: () => makeLocator(true),
    getByText: () => makeLocator(true),
    context: () => ({
      browser: () => null,
      newPage: async () => page,
      close: async () => undefined,
    }),
    request: {
      get: (url: string, opts?: { headers?: Record<string, string> }) => handleRequest("GET", url, opts),
      put: (url: string, opts?: { headers?: Record<string, string>; data?: unknown }) => handleRequest("PUT", url, opts),
    },
  } as unknown as Page;

  return { page, requests };
}

test("AI dynamic compiler fallback converts novel custom web & Instagram Comment modules without selectors", async () => {
  const { instructions } = await convertPipelineData(
    {
      cases: [
        {
          sourceSheet: "CustomPortal",
          sourceRow: 2,
          testCaseId: "PORTAL-001",
          channel: "Generic Web",
          testScenario: "Approve a pending invoice in the internal billing portal",
          preCondition: "User is signed into billing portal",
          testData: "URL: https://billing.example.test/invoices",
          testSteps: "1. Open the billing portal invoices page.\n2. Filter by Pending.\n3. Click Approve on the top invoice.",
          expectedOutput: "The invoice status displays Approved.",
          classification: "READY_FOR_PLANNING",
        },
      ],
    },
    undefined,
    undefined,
    undefined,
    {
      browserMode: "strict",
      env: { ...process.env, CONVERSION_AI_MODE: "assisted", QA_AI_PLAN_CACHE: "off" },
      dynamicAiRequest: async () => ({
        channel: "generic_web",
        usesZendesk: false,
        independent: true,
        requiresTransferAgent: false,
        steps: [
          { op: "navigate", url: "https://billing.example.test/invoices" },
          { op: "selectSemantic", target: "Status Filter", option: "Pending" },
          { op: "clickSemantic", target: "Approve", role: "button" },
        ],
        checks: [
          { kind: "text_visible", expected: "Approved", target: "Approved" },
        ],
        params: {},
        clarificationQuestions: [],
      }),
    },
  );

  assert.equal(instructions.length, 1);
  const [plan] = instructions;
  assert.equal(plan?.status, "READY", JSON.stringify(plan?.clarificationQuestions));
  const dyn = plan.actions.find(a => a.type === "dynamicWorkflow");
  assert.ok(dyn && dyn.type === "dynamicWorkflow");
  assert.equal(dyn.channel, "generic_web");
  assert.equal(dyn.usesZendesk, false);
  assert.equal(dyn.steps.length, 3);
  assert.equal(plan.assertions[0]?.type, "dynamicCheck");
});

test("runDynamicWorkflow executes 2-agent Omnichannel routing, matches plural 'Transfers Only', sends CSRF, and restores statuses", async t => {
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), "qa-dyn-routing-"));
  t.after(() => rm(tmpDir, { recursive: true, force: true }));
  const agentAState = path.join(tmpDir, "agent-a.json");
  const agentBState = path.join(tmpDir, "agent-b.json");
  await writeFile(agentAState, makeZendeskStorageState("agent-a-cookie"), "utf8");
  await writeFile(agentBState, makeZendeskStorageState("agent-b-cookie"), "utf8");

  const statusUpdates: Array<{ cookie: string; id: number; csrf?: string | undefined }> = [];
  const routes = new Map<string, (m: string, h: Record<string, string>, d?: unknown) => { status?: number; body: unknown }>([
    ["GET /api/v2/users/me.json", (_m, h) => {
      const isB = (h.Cookie ?? "").includes("agent-b-cookie");
      return {
        body: {
          user: {
            id: isB ? 2002 : 1001,
            name: isB ? "Agent B" : "Agent A",
            role: "agent",
            authenticity_token: isB ? "csrf-b" : "csrf-a",
          },
        },
      };
    }],
    ["GET /api/v2/agent_availabilities/agent_statuses/me", () => ({
      body: {
        default_statuses: [
          { id: 1, attributes: { name: "Online", channels: { support: "online", messaging: "online" } } },
          { id: 2, attributes: { name: "Away", channels: { support: "away", messaging: "away" } } },
          { id: 3, attributes: { name: "Transfers Only", channels: { support: "transfers_only", messaging: "transfers_only" } } },
        ],
      },
    })],
    ["GET /api/v2/agent_availabilities/1001", () => ({
      body: {
        data: { attributes: { agent_status_id: 2, group_ids: [501] } },
        included: [{ id: "support", attributes: { name: "support", status: "online", work_item_count: 1, max_capacity: null } }],
      },
    })],
    ["GET /api/v2/agent_availabilities/2002", () => ({
      body: {
        data: { attributes: { agent_status_id: 1, group_ids: [501] } },
        included: [{ id: "support", attributes: { name: "support", status: "transfers_only", work_item_count: 0, max_capacity: 5 } }],
      },
    })],
    ["PUT /api/v2/agent_availabilities/agent_statuses/agents/me", (_m, h, d) => {
      statusUpdates.push({
        cookie: h.Cookie ?? "",
        id: Number((d as { id?: number })?.id),
        csrf: h["X-CSRF-Token"],
      });
      return { body: { data: { id: (d as { id?: number })?.id } } };
    }],
    ["GET /api/v2/routing/agents/1001/instance_values.json", () => ({
      body: { attribute_values: [{ id: "sk1", name: "Social Media" }] },
    })],
    ["GET /api/v2/tickets/555.json", () => ({
      body: {
        ticket: {
          id: 555,
          subject: "QA social ticket",
          status: "open",
          assignee_id: 1001,
          group_id: 501,
          requester_id: 9001,
          priority: "normal",
          tags: ["non-voice", "auto-routing"],
          via: { channel: "facebook" },
        },
      },
    })],
    ["GET /api/v2/tickets/555/comments.json", () => ({
      body: { comments: [{ id: 1, author_id: 9001, public: true, body: "Hello QA" }] },
    })],
    ["GET /api/v2/tickets/555/audits.json", () => ({
      body: {
        audits: [
          {
            created_at: "2026-12-29T00:00:00Z",
            author_id: -1,
            via: { channel: "rule", source: { from: { title: "Assign tickets from Non-Voice Interaction" } } },
            events: [
              { field_name: "assignee_id", value: "1001" },
              { field_name: "schedule_id", value: "700" },
            ],
          },
        ],
      },
    })],
    ["GET /api/v2/business_hours/schedules/700.json", () => ({
      body: { schedule: { id: 700, name: "Non Voice Interaction" } },
    })],
    ["GET /api/v2/users/9001.json", () => ({
      body: { user: { id: 9001, name: "Kalix Cenex" } },
    })],
  ]);

  const { page } = createMockPage(routes);
  const options: RunnerOptions = {
    origins: new Set(["https://demo.zendesk.com"]),
    timeout: 5000,
    assertionTimeout: 5000,
    headless: true,
    storageState: agentAState,
    transferStorageState: agentBState,
    captureText: false,
    allowRepeat: true,
    zendeskSubdomain: "demo",
  };

  const result = await runDynamicWorkflow(
    page,
    {
      type: "dynamicWorkflow",
      channel: "facebook_post",
      zendeskOrigin: "https://demo.zendesk.com",
      ticketId: "555",
      requiresTransferAgent: true,
      usesZendesk: true,
      steps: [
        { op: "setAgentStatus", actor: "agent_a", status: "Online" },
        { op: "setAgentStatus", actor: "agent_b", status: "Transfer only" },
        { op: "correlateTicket", strategy: "ticket_id", ticketId: "555" },
        { op: "openTicketEvents" },
      ],
      params: {},
      description: "2-agent Omnichannel routing + Ticket Events",
      mappingSource: "DETERMINISTIC",
    },
    [
      { type: "dynamicCheck", kind: "routing", expected: "Assigned to Agent A", description: "Routing", mappingSource: "DETERMINISTIC" },
      { type: "dynamicCheck", kind: "schedule", expected: "Non Voice Interaction", description: "Schedule", mappingSource: "DETERMINISTIC" },
      { type: "dynamicCheck", kind: "trigger", expected: "Assign tickets from Non-Voice Interaction", description: "Trigger", mappingSource: "DETERMINISTIC" },
      { type: "dynamicCheck", kind: "tags", expected: "non-voice, auto-routing", description: "Tags", mappingSource: "DETERMINISTIC" },
    ],
    options,
  );

  assert.equal(result.id, 555);
  assert.deepEqual(result.outcomes.map(o => o.passed), [true, true, true, true], JSON.stringify(result.outcomes));
  // Verify Agent A set to Online (1) with csrf-a, Agent B set to Transfers Only (3) with csrf-b, then BOTH restored!
  assert.equal(statusUpdates.length, 4);
  assert.equal(statusUpdates[0]?.id, 1);
  assert.equal(statusUpdates[0]?.csrf, "csrf-a");
  assert.equal(statusUpdates[1]?.id, 3);
  assert.equal(statusUpdates[1]?.csrf, "csrf-b");
  // Restorers ran in reverse order (Agent B -> 1, Agent A -> 2)
  assert.equal(statusUpdates[2]?.id, 1);
  assert.equal(statusUpdates[3]?.id, 2);
});

test("runDynamicWorkflow reports a clear QA failure (not execution error) when Agent A is at full Zendesk capacity", async t => {
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), "qa-dyn-cap-"));
  t.after(() => rm(tmpDir, { recursive: true, force: true }));
  const agentAState = path.join(tmpDir, "agent-a.json");
  await writeFile(agentAState, makeZendeskStorageState("agent-a-cookie"), "utf8");

  const routes = new Map<string, (m: string, h: Record<string, string>, d?: unknown) => { status?: number; body: unknown }>([
    ["GET /api/v2/users/me.json", () => ({
      body: { user: { id: 1001, name: "Agent A", role: "agent", authenticity_token: "csrf-a" } },
    })],
    ["GET /api/v2/agent_availabilities/agent_statuses/me", () => ({
      body: {
        default_statuses: [{ id: 1, attributes: { name: "Online", channels: { support: "online" } } }],
      },
    })],
    ["GET /api/v2/agent_availabilities/1001", () => ({
      body: {
        data: { attributes: { agent_status_id: 1, group_ids: [501] } },
        included: [{ id: "support", attributes: { name: "support", status: "online", work_item_count: 5, max_capacity: 5 } }],
      },
    })],
    ["PUT /api/v2/agent_availabilities/agent_statuses/agents/me", () => ({ body: { data: { id: 1 } } })],
  ]);

  const { page } = createMockPage(routes);
  const res = await runDynamicWorkflow(
    page,
    {
      type: "dynamicWorkflow",
      channel: "facebook_post",
      zendeskOrigin: "https://demo.zendesk.com",
      ticketId: "555",
      usesZendesk: true,
      steps: [
        { op: "setAgentStatus", actor: "agent_a", status: "Online" },
        { op: "correlateTicket", strategy: "ticket_id", ticketId: "555" },
      ],
      params: {},
      description: "Capacity check",
      mappingSource: "DETERMINISTIC",
    },
    [{ type: "dynamicCheck", kind: "routing", expected: "Online", description: "Routing", mappingSource: "DETERMINISTIC" }],
    {
      origins: new Set(["https://demo.zendesk.com"]),
      timeout: 5000,
      assertionTimeout: 5000,
      headless: true,
      storageState: agentAState,
      captureText: false,
      allowRepeat: true,
      zendeskSubdomain: "demo",
    },
  );
  assert.equal(res.outcomes.length, 1);
  assert.equal(res.outcomes[0]?.passed, false);
  assert.match(res.outcomes[0]?.detail ?? "", /already at full capacity \(5 of 5 active tickets\)/i);
});

test("dynamic ticket chaining orders producer before dependent case and binds live ticket ID", () => {
  const dependent = {
    sourceSheet: "Instagram",
    sourceRow: 3,
    testCaseId: "IG-002",
    sourceTestSteps: "Check Brand field",
    scenario: "Validate Brand",
    preCondition: "Ticket created in IG-001",
    channel: "Instagram DM",
    actorRole: "Agent",
    status: "READY",
    executionProfile: { mode: "browser", conversationTransport: null },
    actions: [
      {
        type: "dynamicWorkflow",
        channel: "instagram_dm",
        zendeskOrigin: "https://demo.zendesk.com",
        sourceCaseKey: "IG-001",
        usesZendesk: true,
        steps: [
          { op: "correlateTicket", strategy: "linked_case", sourceCase: "IG-001" },
          { op: "openTicket" },
        ],
        params: { note: "Run {{QA_RUN_ID}}" },
        description: "Check Brand",
        mappingSource: "DETERMINISTIC",
      },
    ],
    assertions: [
      { type: "dynamicCheck", kind: "brand", expected: "Bank Islam", description: "Brand", mappingSource: "DETERMINISTIC" },
    ],
    verificationRequirements: [],
    unmappableSteps: [],
    clarificationQuestions: [],
    notes: [],
    defaultAssertionApplied: false,
    requiredAdapters: ["playwright", "zendesk_api"],
  } as unknown as InstructionCase;

  const creator = {
    ...dependent,
    sourceRow: 2,
    testCaseId: "IG-001",
    actions: [
      {
        type: "dynamicWorkflow",
        channel: "instagram_dm",
        zendeskOrigin: "https://demo.zendesk.com",
        customerUrl: "https://www.instagram.com/bimb_test/",
        reference: "IG-{{QA_RUN_ID}}",
        message: "Test DM IG-{{QA_RUN_ID}}",
        usesZendesk: true,
        steps: [
          { op: "customerSend", channel: "instagram_dm", text: "Test DM IG-{{QA_RUN_ID}}" },
          { op: "correlateTicket", strategy: "search_reference" },
        ],
        params: {},
        description: "Create IG ticket",
        mappingSource: "DETERMINISTIC",
      },
    ],
  } as unknown as InstructionCase;

  assert.equal(dynamicLink(dependent), "IG-001");
  assert.equal(dynamicLink(creator), undefined);

  const ordered = orderCasesBySubmissionDependency([dependent, creator]);
  assert.deepEqual(ordered.map(c => c.testCaseId), ["IG-001", "IG-002"]);

  const subbed = substituteRuntimeTokensInCase(creator, { runId: "QA-ABC123" });
  const subAct = subbed.actions[0];
  assert.ok(subAct && subAct.type === "dynamicWorkflow");
  assert.equal(subAct.reference, "IG-QA-ABC123");
  assert.equal(subAct.message, "Test DM IG-QA-ABC123");

  const bound = bindDynamicTicket(dependent, 9876, "Kalix Cenex");
  assert.ok(bound);
  const boundAct = bound.actions[0];
  assert.ok(boundAct && boundAct.type === "dynamicWorkflow");
  assert.equal(boundAct.ticketId, "9876");
  assert.equal(boundAct.params["requester name"], "Kalix Cenex");
});

test("runDynamicWorkflow passes requester, group, priority, and skills checks with generic synthesizer expectations and bound requester name", async t => {
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), "qa-dyn-checks-"));
  t.after(() => rm(tmpDir, { recursive: true, force: true }));
  const agentAState = path.join(tmpDir, "agent-a.json");
  await writeFile(agentAState, makeZendeskStorageState("agent-a-cookie"), "utf8");

  const routes = new Map<string, (m: string, h: Record<string, string>, d?: unknown) => { status?: number; body: unknown }>([
    ["GET /api/v2/tickets/570.json", () => ({
      body: {
        ticket: {
          id: 570,
          subject: "Social comment",
          status: "new",
          group_id: 501,
          requester_id: 18921546098703,
          priority: "normal",
          via: { channel: "facebook" },
          custom_fields: [],
        },
      },
    })],
    ["GET /api/v2/tickets/570/comments.json", () => ({
      body: { comments: [{ id: 1, author_id: 18921546098703, public: true, body: "Hello" }] },
    })],
    ["GET /api/v2/tickets/570/audits.json", () => ({ body: { audits: [] } })],
    ["GET /api/v2/users/18921546098703.json", () => ({
      body: { user: { id: 18921546098703, name: "Kalix Cenex", role: "end-user" } },
    })],
    ["GET /api/v2/groups/501.json", () => ({
      body: { group: { id: 501, name: "Customer Care" } },
    })],
    ["GET /api/v2/ticket_fields.json", () => ({ body: { ticket_fields: [] } })],
    ["GET /api/v2/routing/tickets/570/attribute_values.json", () => ({
      body: { attribute_values: [{ id: "1", name: "Social Media" }] },
    })],
  ]);

  const { page } = createMockPage(routes);
  const res = await runDynamicWorkflow(
    page,
    {
      type: "dynamicWorkflow",
      channel: "facebook_post",
      zendeskOrigin: "https://demo.zendesk.com",
      ticketId: "570",
      usesZendesk: true,
      steps: [{ op: "correlateTicket", strategy: "ticket_id", ticketId: "570" }],
      params: { "requester name": "Kalix Cenex" },
      description: "Verify requester, group, priority, and skills",
      mappingSource: "DETERMINISTIC",
    },
    [
      { type: "dynamicCheck", kind: "requester", expected: "Test customer", description: "Requester", mappingSource: "DETERMINISTIC" },
      { type: "dynamicCheck", kind: "group", expected: "configured default group", description: "Group", mappingSource: "DETERMINISTIC" },
      { type: "dynamicCheck", kind: "priority", expected: "configured priority", description: "Priority", mappingSource: "DETERMINISTIC" },
      { type: "dynamicCheck", kind: "skills", expected: "configured routing skills", description: "Skills", mappingSource: "DETERMINISTIC" },
    ],
    {
      origins: new Set(["https://demo.zendesk.com"]),
      timeout: 5000,
      assertionTimeout: 5000,
      headless: true,
      storageState: agentAState,
      captureText: false,
      allowRepeat: true,
      zendeskSubdomain: "demo",
    },
  );

  assert.deepEqual(res.outcomes.map(o => o.passed), [true, true, true, true], JSON.stringify(res.outcomes));
  assert.match(res.outcomes[0]?.detail ?? "", /Expected "Kalix Cenex" · Observed "Kalix Cenex"/);
});

test("runDynamicWorkflow resolves Zendesk Channel Framework (any_channel) across Instagram Comments and other integrations", async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "dyn-any-channel-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const agentAState = path.join(dir, "agent-a.json");
  await writeFile(agentAState, JSON.stringify({
    cookies: [{ name: "_zendesk_session", value: "tok-a", domain: "demo.zendesk.com", path: "/" }],
  }));

  const routes = new Map<string, () => { status?: number; body: unknown }>([
    ["GET /api/v2/tickets/599.json", () => ({
      body: {
        ticket: {
          id: 599,
          subject: "[IGComments] Bank Instagram Post - @cnxdt.test test INSTAG-REGS1306",
          status: "new",
          requester_id: 9002,
          tags: ["non-voice", "auto-routing"],
          via: {
            channel: "any_channel",
            source: { from: { service_info: { name: "Instagram Comments" } }, rel: "any_channel" },
          },
        },
      },
    })],
    ["GET /api/v2/tickets/599/comments.json", () => ({
      body: { comments: [{ id: 1, author_id: 9002, public: true, body: "test INSTAG-REGS1306" }] },
    })],
    ["GET /api/v2/tickets/599/audits.json", () => ({ body: { audits: [] } })],
    ["GET /api/v2/tickets/600.json", () => ({
      body: {
        ticket: {
          id: 600,
          subject: "App review on Google Play",
          status: "new",
          requester_id: 9002,
          tags: ["play-store"],
          via: {
            channel: "any_channel",
            source: { from: { name: "Google Play Reviews" }, rel: "any_channel" },
          },
        },
      },
    })],
    ["GET /api/v2/tickets/600/comments.json", () => ({
      body: { comments: [{ id: 1, author_id: 9002, public: true, body: "Great app" }] },
    })],
    ["GET /api/v2/tickets/600/audits.json", () => ({ body: { audits: [] } })],
  ]);

  const { page } = createMockPage(routes);
  const baseOptions: RunnerOptions = {
    origins: new Set(["https://demo.zendesk.com"]),
    timeout: 5000,
    assertionTimeout: 5000,
    headless: true,
    storageState: agentAState,
    captureText: false,
    allowRepeat: true,
    zendeskSubdomain: "demo",
  };

  // Ticket #599: Instagram Comment via Zendesk Channel Framework (`any_channel`) passes for both "Instagram Comment" and "via Instagram", and fails for "Google Play"
  const igRes = await runDynamicWorkflow(
    page,
    {
      type: "dynamicWorkflow",
      channel: "instagram_comment",
      zendeskOrigin: "https://demo.zendesk.com",
      ticketId: "599",
      usesZendesk: true,
      steps: [{ op: "correlateTicket", strategy: "ticket_id", ticketId: "599" }],
      params: {},
      description: "Verify Instagram Comment any_channel",
      mappingSource: "DETERMINISTIC",
    },
    [
      { type: "dynamicCheck", kind: "channel", expected: "Instagram Comment", description: "Channel IG Comment", mappingSource: "DETERMINISTIC" },
      { type: "dynamicCheck", kind: "channel", expected: "via Instagram", description: "Channel IG generic", mappingSource: "DETERMINISTIC" },
      { type: "dynamicCheck", kind: "channel", expected: "Google Play", description: "Mismatch should fail", mappingSource: "DETERMINISTIC" },
    ],
    baseOptions,
  );
  assert.deepEqual(igRes.outcomes.map(o => o.passed), [true, true, false], JSON.stringify(igRes.outcomes));
  assert.match(igRes.outcomes[0]?.detail ?? "", /source="Instagram Comments"/);

  // Ticket #600: Future Channel Framework integration ("Google Play") passes dynamically and rejects "Instagram Comment"
  const playRes = await runDynamicWorkflow(
    page,
    {
      type: "dynamicWorkflow",
      channel: "zendesk_agent",
      zendeskOrigin: "https://demo.zendesk.com",
      ticketId: "600",
      usesZendesk: true,
      steps: [{ op: "correlateTicket", strategy: "ticket_id", ticketId: "600" }],
      params: {},
      description: "Verify Google Play any_channel",
      mappingSource: "DETERMINISTIC",
    },
    [
      { type: "dynamicCheck", kind: "channel", expected: "Google Play", description: "Channel Google Play", mappingSource: "DETERMINISTIC" },
      { type: "dynamicCheck", kind: "channel", expected: "Instagram Comment", description: "Mismatch should fail", mappingSource: "DETERMINISTIC" },
    ],
    baseOptions,
  );
  assert.deepEqual(playRes.outcomes.map(o => o.passed), [true, false], JSON.stringify(playRes.outcomes));
});
