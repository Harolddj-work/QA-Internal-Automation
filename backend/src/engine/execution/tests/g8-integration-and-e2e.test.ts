import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import ExcelJS from "exceljs";
import { eligibleSheets } from "../../pipeline/workbook-integrity.ts";
import { parseOptionalWorkbookMetadata } from "../../pipeline/workbook-metadata.ts";
import { mapStrictBrowserCase } from "../../conversion/utils/strict-browser.registry.ts";
import { validatePlan } from "../../conversion/validators/instruction.validator.ts";
import type { PlannerResult } from "../../conversion/types/conversion.types.ts";
import type { QaCaseContent } from "../../qa/contracts.ts";
import { createAsyncAdapterRegistry } from "../async-verification-runner.ts";
import { createMutationLedger } from "../mutation-ledger.ts";
import { dependencyScope } from "../dependency-run.ts";
import { runBrowserCases, type InstructionCase, type RunnerOptions } from "../runner.ts";

const BASE_HEADERS = [
  "Test Case ID",
  "Channel",
  "Actor/Role",
  "Test Scenario",
  "Pre-Condition",
  "Test Data",
  "Test Steps",
  "Expected Output",
  "Actual Result",
  "Status",
  "Remarks",
];

const METADATA_HEADERS = [
  "Schema Version",
  "Test Case ID",
  "Case Version",
  "Requires (JSON)",
  "Outputs (JSON)",
  "Primary Identity",
  "Observer Identity",
  "Observer Domain",
  "Observer Check (JSON)",
  "Mutation Mode",
  "Resource Type",
  "Unique Name Prefix",
  "Cleanup Policy",
  "Async Verification (JSON)",
  "Semantic Evaluation (JSON)",
];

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

function compileStrict(input: {
  testCaseId: string;
  testData?: string;
  testSteps: string;
  expectedOutput: string;
}): InstructionCase {
  const mapped = mapStrictBrowserCase(input);
  assert.equal(mapped.clarificationQuestions.length, 0, `Clarifications: ${mapped.clarificationQuestions.join("; ")}`);
  const plan: PlannerResult = {
    actions: mapped.actions as PlannerResult["actions"],
    assertions: mapped.assertions as PlannerResult["assertions"],
    verificationRequirements: [],
    unmappableSteps: mapped.unmappableSteps,
    clarificationQuestions: mapped.clarificationQuestions,
    notes: mapped.notes,
  };
  const validation = validatePlan(plan, input.expectedOutput, "Web");
  assert.equal(validation.status, "READY");
  return {
    testCaseId: input.testCaseId,
    sourceSheet: "Test Cases",
    sourceRow: 2,
    status: "READY",
    defaultAssertionApplied: false,
    verificationRequirements: [],
    unmappableSteps: [],
    clarificationQuestions: [],
    requiredAdapters: validation.requiredAdapters,
    executionProfile: { mode: "browser", conversationTransport: null },
    actions: plan.actions,
    assertions: plan.assertions,
  } as unknown as InstructionCase;
}

test("G8: QA Metadata worksheet is excluded from executable sheets and validates schema version, duplicates, references, and cycles", () => {
  assert.deepEqual(
    eligibleSheets(["Test Cases", "QA Metadata", "FAQs", "Terms Registry"], () => BASE_HEADERS),
    ["Test Cases"],
  );

  // Valid v1.0 metadata
  const validWb = new ExcelJS.Workbook();
  const meta = validWb.addWorksheet("QA Metadata");
  meta.addRow(METADATA_HEADERS);
  meta.addRow([
    "1.0",
    "CASE-001",
    "1",
    "",
    JSON.stringify([{ name: "createdName", type: "string", source: "extractedValue" }]),
    "creator",
    "observer",
    "",
    "",
    "create",
    "private_filter",
    "QA_FLT",
    "defer_until_dependents_complete",
    JSON.stringify({
      source: "zendesk_classification",
      target: "topic_job",
      expectedField: "assigned_topic",
      expectedState: "Card Replacement",
      pollIntervalMs: 500,
      maxWaitMs: 5000,
      maxAttempts: 5,
    }),
    JSON.stringify({
      enabled: true,
      locator: { strategy: "css", value: "#summary" },
      method: "hybrid",
      referenceAnswer: "Customer requested a replacement debit card.",
      requiredFacts: ["debit card"],
      thresholds: { passMin: 85, reviewMin: 65, calibrated: false },
    }),
  ]);
  const parsed = parseOptionalWorkbookMetadata(validWb, [{ key: "CASE-001", version: 1 }]);
  assert.equal(parsed.errors.length, 0);
  assert.equal(parsed.byCaseKey.size, 1);
  assert.equal(parsed.byCaseKey.get("case-001")?.identity?.primary, "creator");
  assert.equal(parsed.byCaseKey.get("case-001")?.asyncVerification?.source, "zendesk_classification");
  assert.equal(parsed.byCaseKey.get("case-001")?.semanticEvaluation?.method, "hybrid");

  // Unsupported schema version
  const badVerWb = new ExcelJS.Workbook();
  const badVerSheet = badVerWb.addWorksheet("QA Metadata");
  badVerSheet.addRow(METADATA_HEADERS);
  badVerSheet.addRow(["2.0", "CASE-001"]);
  const badVer = parseOptionalWorkbookMetadata(badVerWb, [{ key: "CASE-001", version: 1 }]);
  assert.ok(badVer.errors.some((e) => /unsupported Schema Version/i.test(e)));

  // Duplicate metadata entry
  const dupWb = new ExcelJS.Workbook();
  const dupSheet = dupWb.addWorksheet("QA Metadata");
  dupSheet.addRow(METADATA_HEADERS);
  dupSheet.addRow(["1.0", "CASE-001"]);
  dupSheet.addRow(["1.0", "CASE-001"]);
  const dup = parseOptionalWorkbookMetadata(dupWb, [{ key: "CASE-001", version: 1 }]);
  assert.ok(dup.errors.some((e) => /duplicate metadata entry/i.test(e)));

  // Missing referenced case
  const missingRefWb = new ExcelJS.Workbook();
  const missingRefSheet = missingRefWb.addWorksheet("QA Metadata");
  missingRefSheet.addRow(METADATA_HEADERS);
  missingRefSheet.addRow(["1.0", "NON_EXISTENT"]);
  const missingRef = parseOptionalWorkbookMetadata(missingRefWb, [{ key: "CASE-001", version: 1 }]);
  assert.ok(missingRef.errors.some((e) => /was not found in imported test cases/i.test(e)));

  // Dependency cycle detection
  const cycleWb = new ExcelJS.Workbook();
  const cycleSheet = cycleWb.addWorksheet("QA Metadata");
  cycleSheet.addRow(METADATA_HEADERS);
  cycleSheet.addRow(["1.0", "CASE-A", "1", JSON.stringify([{ caseKey: "CASE-B", version: 1 }])]);
  cycleSheet.addRow(["1.0", "CASE-B", "1", JSON.stringify([{ caseKey: "CASE-A", version: 1 }])]);
  const cycle = parseOptionalWorkbookMetadata(cycleWb, [
    { key: "CASE-A", version: 1 },
    { key: "CASE-B", version: 1 },
  ]);
  assert.ok(cycle.errors.some((e) => /Dependency cycle/i.test(e)));
});

test("G1-G8 Full End-to-End Synthetic Lifecycle: metadata -> dependencies -> multi-identity -> mutation -> extract -> async poll -> semantic eval -> observer privacy -> deferred cleanup & restoration", async () => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "qa-g1-g8-e2e-"));
  const state = {
    createdRecord: null as { id: string; name: string; private: boolean } | null,
    classificationPolls: 0,
    scorecardHierarchy: "Original Default Hierarchy",
  };

  const server = createServer((req, res) => {
    const cookie = req.headers.cookie ?? "";
    const reqUrl = new URL(req.url ?? "/", "http://127.0.0.1");

    if (reqUrl.pathname === "/api/create" && req.method === "POST") {
      let body = "";
      req.on("data", (chunk) => { body += chunk; });
      req.on("end", () => {
        const payload = JSON.parse(body || "{}") as { name: string };
        state.createdRecord = { id: "rec_701", name: payload.name, private: true };
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify(state.createdRecord));
      });
      return;
    }

    const isObserver = cookie.includes("qa_role=observer");
    const visibleName = !isObserver && state.createdRecord ? state.createdRecord.name : "";

    res.writeHead(200, { "content-type": "text/html" });
    res.end(`<!doctype html>
      <html>
        <body>
          <main id="workspace-root">
            <h1>Sprint 5 Synthetic Suite</h1>
            <label for="rec-name">Item Name</label>
            <input id="rec-name" type="text" value="${visibleName}" />
            <button id="save-btn" onclick="fetch('/api/create',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({name:document.getElementById('rec-name').value})}).then(r=>r.json()).then(d=>{document.getElementById('record-name-out').textContent=d.name;document.getElementById('record-id-out').textContent=d.id;})">Save</button>
            <div id="record-name-out">${visibleName}</div>
            <div id="record-id-out">${!isObserver && state.createdRecord ? state.createdRecord.id : ""}</div>
            <div id="ai-summary">The customer reported a damaged debit card chip and requested a branch card replacement.</div>
          </main>
        </body>
      </html>`);
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    const creatorState = path.join(tempDir, "creator.json");
    const observerState = path.join(tempDir, "observer.json");
    await writeFile(creatorState, storageStateJson("qa_role", "creator", "127.0.0.1"), "utf8");
    await writeFile(observerState, storageStateJson("qa_role", "observer", "127.0.0.1"), "utf8");

    const ledger = createMutationLedger({
      projectId: "proj-final",
      environmentId: null,
      runId: "run-final",
      runToken: "QA-FINAL1",
    });
    const uniqueName = ledger.generateUniqueFixtureName("TOPIC", "S5-PROD");
    ledger.recordOriginalSnapshot("scorecard_cfg", { hierarchy: state.scorecardHierarchy });

    // Build a synthetic workbook with QA Metadata v1.0 and parse it
    const wb = new ExcelJS.Workbook();
    const metaSheet = wb.addWorksheet("QA Metadata");
    metaSheet.addRow(METADATA_HEADERS);
    metaSheet.addRow([
      "1.0",
      "S5-PROD",
      "1",
      "",
      JSON.stringify([
        { name: "createdName", type: "string", source: "extractedValue" },
        { name: "createdId", type: "string", source: "extractedValue" },
      ]),
      "creator",
      "observer",
      "",
      JSON.stringify({
        url: `${baseUrl}/app`,
        locator: { strategy: "text", value: uniqueName },
        expect: "absent",
        workspaceReadySelector: "#workspace-root",
      }),
      "create",
      "topic",
      "TOPIC",
      "defer_until_dependents_complete",
      "",
      "",
    ]);
    metaSheet.addRow([
      "1.0",
      "S5-CONS",
      "1",
      JSON.stringify([
        {
          caseKey: "S5-PROD",
          version: 1,
          inputs: [{ output: "createdName", type: "string", assertion: 1 }],
        },
      ]),
      "",
      "creator",
      "",
      "",
      "",
      "read_only",
      "",
      "",
      "",
      JSON.stringify({
        source: "zendesk_classification",
        target: "topic_assignment",
        expectedField: "assigned_topic",
        expectedState: uniqueName,
        pendingStates: ["classifying"],
        pollIntervalMs: 100,
        maxWaitMs: 3000,
        maxAttempts: 5,
      }),
      JSON.stringify({
        enabled: true,
        locator: { strategy: "css", value: "#ai-summary" },
        method: "hybrid",
        referenceAnswer: "Customer has a damaged debit card and needs a replacement.",
        requiredFacts: ["debit card", "replacement"],
        forbiddenClaims: ["approved loan"],
        thresholds: { passMin: 85, reviewMin: 65, calibrated: false },
      }),
    ]);

    const parsedMeta = parseOptionalWorkbookMetadata(wb, [
      { key: "S5-PROD", version: 1 },
      { key: "S5-CONS", version: 1 },
    ]);
    assert.equal(parsedMeta.errors.length, 0);

    const producer = compileStrict({
      testCaseId: "S5-PROD",
      testData: `URL: ${baseUrl}/app`,
      testSteps: [
        "1. Navigate to the URL in Test Data",
        `2. Fill "Item Name" field with ${JSON.stringify(uniqueName)}`,
        '3. Click button "Save"',
        `4. Wait for ${JSON.stringify(uniqueName)} to be visible`,
        "5. Reload the page",
        '6. Extract "createdName" from #record-name-out',
        '7. Extract "createdId" from #record-id-out',
      ].join("\n"),
      expectedOutput: `#record-name-out displays ${JSON.stringify(uniqueName)}`,
    });

    const consumer = compileStrict({
      testCaseId: "S5-CONS",
      testData: `URL: ${baseUrl}/app`,
      testSteps: ["1. Navigate to the URL in Test Data"].join("\n"),
      expectedOutput: '#record-name-out displays "createdName"',
    });

    const prodMeta = parsedMeta.byCaseKey.get("s5-prod")!;
    const consMeta = parsedMeta.byCaseKey.get("s5-cons")!;

    const caseValidation = new Map<string, QaCaseContent>([
      [
        "S5-PROD",
        {
          title: "Producer creates owned record",
          precondition: "Creator",
          testData: "",
          steps: "Create",
          expected: "Created",
          method: "exact",
          assertionMethods: {},
          draft: false,
          ...(prodMeta.dependencies ? { dependencies: prodMeta.dependencies } : {}),
          ...(prodMeta.identity ? { identity: prodMeta.identity } : {}),
          ...(prodMeta.mutation ? { mutation: prodMeta.mutation } : {}),
        },
      ],
      [
        "S5-CONS",
        {
          title: "Consumer polls async backend & runs semantic evaluation",
          precondition: "Producer done",
          testData: "",
          steps: "Verify",
          expected: "Verified",
          method: "exact",
          assertionMethods: {},
          draft: false,
          ...(consMeta.dependencies ? { dependencies: consMeta.dependencies } : {}),
          ...(consMeta.identity ? { identity: consMeta.identity } : {}),
          ...(consMeta.asyncVerification ? { asyncVerification: consMeta.asyncVerification } : {}),
          ...(consMeta.semanticEvaluation ? { semanticEvaluation: consMeta.semanticEvaluation } : {}),
        },
      ],
    ]);

    const asyncAdapters = createAsyncAdapterRegistry([
      {
        source: "zendesk_classification",
        readOnly: true,
        probe: async (ctx) => {
          state.classificationPolls += 1;
          if (state.classificationPolls < 2) {
            return { kind: "observed", recordId: ctx.correlationId, value: "classifying", state: "classifying" };
          }
          return { kind: "observed", recordId: ctx.correlationId, value: uniqueName, state: "classified" };
        },
      },
    ]);

    const options: RunnerOptions = {
      origins: new Set([baseUrl]),
      timeout: 5000,
      assertionTimeout: 3000,
      headless: true,
      allowRepeat: true,
      captureText: false,
      retryDelayMs: 0,
      dependencyScope: dependencyScope("proj-final", null, "run-final", [
        { key: "S5-PROD", version: 1, caseId: "c1" },
        { key: "S5-CONS", version: 1, caseId: "c2" },
      ]),
      caseValidation,
      identityStates: {
        creator: { alias: "creator", storageStatePath: creatorState, projectId: "proj-final", environmentId: null },
        observer: { alias: "observer", storageStatePath: observerState, projectId: "proj-final", environmentId: null },
      },
      asyncAdapters,
      semantic: async () => ({
        passed: true,
        reviewRequired: false,
        score: 94,
        explanation: "Summary accurately captures the damaged debit card replacement request.",
        modelVersion: "mock-g7-v1",
      }),
    };

    const results = await runBrowserCases([consumer, producer], options);
    const byId = new Map(results.map((r) => [r.testCaseId, r]));

    assert.equal(byId.get("S5-PROD")?.status, "PASS");
    assert.equal(byId.get("S5-CONS")?.status, "PASS");
    assert.equal(state.classificationPolls, 2);

    const consRuntime = byId.get("S5-CONS")?.attempts[0]?.runtime ?? {};
    assert.equal((consRuntime.asyncVerification as { classification?: string })?.classification, "confirmed_expected");
    assert.equal((consRuntime.semanticEvaluation as { verdict?: string })?.verdict, "PASS");

    // Deferred cleanup + verified configuration restoration
    ledger.registerCreated({
      fixtureId: "rec_701",
      fixtureName: uniqueName,
      resourceType: "topic",
      producerCaseKey: "S5-PROD",
    });
    state.scorecardHierarchy = uniqueName;
    ledger.scheduleDeferredCleanup({
      id: "cleanup-701",
      producerCaseKey: "S5-PROD",
      dependentCaseKeys: ["S5-CONS"],
      fixtureId: "rec_701",
      actionLabel: "Remove synthetic topic",
      executeFn: async () => {
        state.createdRecord = null;
        return { ok: true, detail: "Deleted rec_701" };
      },
    });
    await ledger.markCaseCompleted("S5-PROD");
    assert.notEqual(state.createdRecord, null);
    await ledger.markCaseCompleted("S5-CONS");
    assert.equal(state.createdRecord, null);

    const restored = await ledger.restoreConfiguration({
      targetKey: "scorecard_cfg",
      producerCaseKey: "S5-CONS",
      actionLabel: "Restore scorecard hierarchy",
      restoreFn: async (orig) => {
        state.scorecardHierarchy = String(orig.hierarchy);
      },
      verifyFn: async (orig) => state.scorecardHierarchy === orig.hierarchy,
    });
    assert.equal(restored.status, "RESTORED");
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(tempDir, { recursive: true, force: true });
  }
});
