import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { mapStrictBrowserCase } from "../../conversion/utils/strict-browser.registry.ts";
import { validatePlan } from "../../conversion/validators/instruction.validator.ts";
import { convertPipelineData } from "../../conversion/processors/conversion.processor.ts";
import type { PlannerResult } from "../../conversion/types/conversion.types.ts";
import type { QaCaseContent } from "../../qa/contracts.ts";
import { createMutationLedger } from "../mutation-ledger.ts";
import { dependencyScope } from "../dependency-run.ts";
import { runBrowserCases, type InstructionCase, type RunnerOptions } from "../runner.ts";

function compileStrict(input: {
  testCaseId: string;
  testData?: string;
  testSteps: string;
  expectedOutput: string;
}): InstructionCase {
  const mapped = mapStrictBrowserCase(input);
  assert.equal(mapped.clarificationQuestions.length, 0, `Unexpected clarifications: ${mapped.clarificationQuestions.join("; ")}`);
  const plan: PlannerResult = {
    actions: mapped.actions as PlannerResult["actions"],
    assertions: mapped.assertions as PlannerResult["assertions"],
    verificationRequirements: [],
    unmappableSteps: mapped.unmappableSteps,
    clarificationQuestions: mapped.clarificationQuestions,
    notes: mapped.notes,
  };
  const validation = validatePlan(plan, input.expectedOutput, "Web");
  assert.equal(validation.status, "READY", `Expected READY, got ${validation.status}: ${validation.issues.join("; ")}`);
  return {
    testCaseId: input.testCaseId,
    sourceSheet: "Sprint5",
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

test("G5: strict browser registry compiles scoped roles, comboboxes, dialogs, reload, absence, and safe extract deterministically", () => {
  const compiled = compileStrict({
    testCaseId: "G5-PARSE-001",
    testData: "URL: https://example.test/admin",
    testSteps: [
      "1. Navigate to the URL in Test Data",
      '2. Click treeitem "Operations" in #hierarchy-tree',
      '3. Click button "Edit" in #row-2',
      '4. Select "Escalated" in combobox "Priority"',
      '5. Check radio "Private" in #visibility-group',
      '6. Wait for dialog "Confirm Save" to be visible',
      '7. Click button "Confirm" in #confirm-dialog',
      "8. Reload the page",
      '9. Extract "createdRecordName" from #record-name',
    ].join("\n"),
    expectedOutput: [
      'The "Operations" treeitem in #hierarchy-tree is visible',
      'The text "Deleted Placeholder" is not displayed',
      '#record-status displays "Saved"',
    ].join("\n"),
  });

  assert.equal(compiled.actions.length, 9);
  assert.equal(compiled.assertions.length, 3);
  assert.equal(compiled.actions[7]?.type, "reload");
  assert.equal(compiled.actions[8]?.type, "extract");
});

test("G5: strict registry rejects credential extraction names and unsupported prose instructions", () => {
  const secretExtract = mapStrictBrowserCase({
    testSteps: [
      "1. Navigate to https://example.test/admin",
      '2. Extract "user_password" from #pwd',
    ].join("\n"),
    expectedOutput: '#status displays "ok"',
  });
  assert.ok(secretExtract.clarificationQuestions.some((q) => /credential or authentication/i.test(q)));

  const unsupportedProse = mapStrictBrowserCase({
    testSteps: [
      "1. Navigate to https://example.test/admin",
      "2. Magically verify the whole page works",
    ].join("\n"),
    expectedOutput: '#status displays "ok"',
  });
  assert.ok(unsupportedProse.unmappableSteps.length > 0);
});

test("G5: REG-S5-001/002 deterministic root-cause style cases remain READY via convertPipelineData", async () => {
  const converted = await convertPipelineData(
    {
      cases: [
        {
          testCaseId: "REG-S5-001",
          sourceSheet: "Sprint5",
          sourceRow: 2,
          classification: "READY_FOR_PLANNING",
          channel: "Web",
          actorRole: "Admin",
          scenario: "Root cause verification",
          preCondition: "Authenticated session",
          testData: "URL: https://example.test/agent/qa/root-causes",
          testSteps: [
            "1. Navigate to the URL in Test Data",
            '2. Wait for heading "Root causes" to be visible',
          ].join("\n"),
          expectedOutput: 'The "Root causes" heading is visible',
          actualResult: null,
          status: null,
          remarks: null,
        },
      ],
    },
    undefined,
    undefined,
    undefined,
    { deterministicOnly: true, browserMode: "strict" },
  );
  const firstCase = converted.instructions[0];
  assert.equal(firstCase?.status, "READY");
  assert.deepEqual(firstCase?.requiredAdapters, ["playwright"]);
});

test("G5 + E2E Integration: producer creates owned record -> extracts dynamic fact -> consumer binds output -> observer verifies privacy -> reload persistence -> deferred cleanup", async () => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "qa-g5-e2e-"));
  const state = {
    records: new Map<string, { id: string; name: string; status: string; dateStart: string; dateEnd: string; private: boolean }>(),
  };

  const server = createServer((req, res) => {
    const cookie = req.headers.cookie ?? "";
    const reqUrl = new URL(req.url ?? "/", "http://127.0.0.1");

    if (reqUrl.pathname === "/api/save" && req.method === "POST") {
      let body = "";
      req.on("data", (chunk) => { body += chunk; });
      req.on("end", () => {
        const payload = JSON.parse(body || "{}") as {
          id?: string; name: string; status: string; dateStart: string; dateEnd: string; private: boolean;
        };
        const id = payload.id ?? `rec_${state.records.size + 1}`;
        state.records.set(id, {
          id,
          name: payload.name,
          status: payload.status,
          dateStart: payload.dateStart,
          dateEnd: payload.dateEnd,
          private: payload.private,
        });
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ id, name: payload.name, status: payload.status }));
      });
      return;
    }

    const isObserver = cookie.includes("qa_role=observer");
    const visibleRecords = [...state.records.values()].filter((r) => !isObserver || !r.private);
    const latest = visibleRecords.at(-1);

    res.writeHead(200, { "content-type": "text/html" });
    res.end(`<!doctype html>
      <html>
        <body>
          <main id="workspace-root">
            <h1>Filter Administration</h1>
            <div id="hierarchy-tree" role="tree">
              <button role="treeitem" aria-expanded="false" onclick="document.getElementById('child-node').style.display='block'">Root Category</button>
              <div id="child-node" style="display:none"><span id="nested-leaf">Child Leaf Ready</span></div>
            </div>

            <section id="create-section">
              <label for="rec-name">Record Name</label>
              <input id="rec-name" type="text" value="${latest?.name ?? ""}" />
              <label for="date-start">Start Date</label>
              <input id="date-start" type="date" value="${latest?.dateStart ?? ""}" />
              <label for="date-end">End Date</label>
              <input id="date-end" type="date" value="${latest?.dateEnd ?? ""}" />

              <button id="status-combo" role="combobox" aria-label="Status" onclick="document.getElementById('status-menu').style.display='block'">${latest?.status ?? "Draft"}</button>
              <div id="status-menu" role="listbox" style="display:none">
                <div role="option" onclick="window.__status='Published';document.getElementById('status-combo').textContent='Published';document.getElementById('status-menu').style.display='none'">Published</div>
                <div role="option" onclick="window.__status='Updated';document.getElementById('status-combo').textContent='Updated';document.getElementById('status-menu').style.display='none'">Updated</div>
              </div>

              <div id="vis-group">
                <label><input type="radio" name="vis" value="private" checked /> Private</label>
              </div>

              <button id="open-save" onclick="document.getElementById('save-dialog').style.display='block'">Save Record</button>
            </section>

            <div id="save-dialog" role="dialog" aria-label="Confirm Save" style="display:none">
              <button onclick="fetch('/api/save',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({id:'rec_1',name:document.getElementById('rec-name').value,status:window.__status||'Published',dateStart:document.getElementById('date-start').value,dateEnd:document.getElementById('date-end').value,private:true})}).then(r=>r.json()).then(d=>{document.getElementById('saved-name').textContent=d.name;document.getElementById('saved-status').textContent=d.status;document.getElementById('save-dialog').style.display='none';})">Confirm</button>
            </div>

            <div id="saved-name">${latest?.name ?? ""}</div>
            <div id="saved-status">${latest?.status ?? "None"}</div>

            <div class="dup-target">A</div>
            <div class="dup-target">B</div>
            <input id="secret-input" type="password" value="top-secret" />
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
      projectId: "proj-e2e",
      environmentId: null,
      runId: "run-e2e",
      runToken: "QA-E2E001",
    });
    const uniqueFilterName = ledger.generateUniqueFixtureName("PRIV_FILTER", "E2E-PRODUCER");

    // 1. Producer creates owned record, expands nested hierarchy, uses combobox + date range + dialog + reload + extract, AND observer confirms privacy
    const producerCase = compileStrict({
      testCaseId: "E2E-PRODUCER",
      testData: `URL: ${baseUrl}/admin`,
      testSteps: [
        "1. Navigate to the URL in Test Data",
        '2. Click treeitem "Root Category" in #hierarchy-tree',
        '3. Fill "Record Name" field with ' + JSON.stringify(uniqueFilterName),
        '4. Fill "Start Date" field with "2026-01-01"',
        '5. Fill "End Date" field with "2026-01-31"',
        '6. Select "Published" in combobox "Status"',
        '7. Check radio "Private" in #vis-group',
        '8. Click button "Save Record" in #create-section',
        '9. Wait for dialog "Confirm Save" to be visible',
        '10. Click button "Confirm" in #save-dialog',
        '11. Wait for "Published" to be visible',
        "12. Reload the page",
        '13. Extract "createdRecordName" from #saved-name',
      ].join("\n"),
      expectedOutput: [
        '#nested-leaf is hidden',
        `#saved-name displays ${JSON.stringify(uniqueFilterName)}`,
        '#saved-status displays "Published"',
        'The text "Nonexistent Ghost Record" is not displayed',
      ].join("\n"),
    });

    // 2. Dependent consumer receives typed extracted output via G2, updates status to "Updated", reloads, and verifies persistence
    const consumerCase = compileStrict({
      testCaseId: "E2E-CONSUMER",
      testData: `URL: ${baseUrl}/admin`,
      testSteps: [
        "1. Navigate to the URL in Test Data",
        '2. Select "Updated" in combobox "Status"',
        '3. Click button "Save Record" in #create-section',
        '4. Wait for dialog "Confirm Save" to be visible',
        '5. Click button "Confirm" in #save-dialog',
        '6. Wait for "Updated" to be visible',
        "7. Reload the page",
      ].join("\n"),
      expectedOutput: [
        '#saved-name displays "createdRecordName"',
        '#saved-status displays "Updated"',
      ].join("\n"),
    });

    // 3. Ambiguous extraction locator -> must ERROR (not pick first silently)
    const ambiguousExtractCase = compileStrict({
      testCaseId: "E2E-AMBIGUOUS",
      testData: `URL: ${baseUrl}/admin`,
      testSteps: [
        "1. Navigate to the URL in Test Data",
        '2. Extract "ambigName" from .dup-target',
      ].join("\n"),
      expectedOutput: '#workspace-root is visible',
    });

    // 4. Sensitive password input extraction -> must ERROR
    const sensitiveExtractCase = compileStrict({
      testCaseId: "E2E-SENSITIVE",
      testData: `URL: ${baseUrl}/admin`,
      testSteps: [
        "1. Navigate to the URL in Test Data",
        '2. Extract value "capturedVal" from #secret-input',
      ].join("\n"),
      expectedOutput: '#workspace-root is visible',
    });

    // 5. Independent case continues cleanly after unrelated failures
    const independentCase = compileStrict({
      testCaseId: "E2E-INDEPENDENT",
      testData: `URL: ${baseUrl}/admin`,
      testSteps: ["1. Navigate to the URL in Test Data"].join("\n"),
      expectedOutput: 'The "Filter Administration" heading is visible',
    });

    const caseValidation = new Map<string, QaCaseContent>([
      [
        "E2E-PRODUCER",
        {
          title: "Producer creates private filter",
          precondition: "Creator signed in",
          testData: "",
          steps: "Create and reload",
          expected: "Saved and private",
          method: "exact",
          assertionMethods: {},
          draft: false,
          dependencies: {
            outputs: [{ name: "createdRecordName", type: "string", source: "extractedValue" }],
          },
          identity: {
            primary: "creator",
            observer: "observer",
            observerCheck: {
              url: `${baseUrl}/admin`,
              locator: { strategy: "text", value: uniqueFilterName },
              expect: "absent",
              workspaceReadySelector: "#workspace-root",
            },
          },
          mutation: {
            mode: "create",
            resourceType: "private_filter",
            uniqueNamePrefix: "PRIV_FILTER",
            cleanup: { policy: "defer_until_dependents_complete" },
          },
        },
      ],
      [
        "E2E-CONSUMER",
        {
          title: "Consumer updates owned filter",
          precondition: "Producer succeeded",
          testData: "",
          steps: "Update and reload",
          expected: "Updated",
          method: "exact",
          assertionMethods: {},
          draft: false,
          dependencies: {
            requires: [
              {
                caseKey: "E2E-PRODUCER",
                version: 1,
                inputs: [{ output: "createdRecordName", type: "string", assertion: 1 }],
              },
            ],
          },
          identity: { primary: "creator" },
          mutation: {
            mode: "update",
            resourceType: "private_filter",
            requiresOwnershipVerification: true,
          },
        },
      ],
      [
        "E2E-AMBIGUOUS",
        {
          title: "Ambiguous extract",
          precondition: "Open",
          testData: "",
          steps: "Extract",
          expected: "Visible",
          method: "exact",
          assertionMethods: {},
          draft: false,
        },
      ],
      [
        "E2E-SENSITIVE",
        {
          title: "Sensitive extract",
          precondition: "Open",
          testData: "",
          steps: "Extract",
          expected: "Visible",
          method: "exact",
          assertionMethods: {},
          draft: false,
        },
      ],
      [
        "E2E-INDEPENDENT",
        {
          title: "Independent case",
          precondition: "Open",
          testData: "",
          steps: "Navigate",
          expected: "Heading visible",
          method: "exact",
          assertionMethods: {},
          draft: false,
        },
      ],
    ]);

    const scope = dependencyScope("proj-e2e", null, "run-e2e", [
      { key: "E2E-PRODUCER", version: 1, caseId: "c1" },
      { key: "E2E-CONSUMER", version: 1, caseId: "c2" },
      { key: "E2E-AMBIGUOUS", version: 1, caseId: "c3" },
      { key: "E2E-SENSITIVE", version: 1, caseId: "c4" },
      { key: "E2E-INDEPENDENT", version: 1, caseId: "c5" },
    ]);

    const options: RunnerOptions = {
      origins: new Set([baseUrl]),
      timeout: 5000,
      assertionTimeout: 3000,
      headless: true,
      allowRepeat: true,
      captureText: false,
      retryDelayMs: 0,
      dependencyScope: scope,
      caseValidation,
      identityStates: {
        creator: { alias: "creator", storageStatePath: creatorState, projectId: "proj-e2e", environmentId: null },
        observer: { alias: "observer", storageStatePath: observerState, projectId: "proj-e2e", environmentId: null },
      },
    };

    // Pass consumer BEFORE producer to also verify topological dependency ordering
    const results = await runBrowserCases(
      [consumerCase, producerCase, ambiguousExtractCase, sensitiveExtractCase, independentCase],
      options,
    );

    const byId = new Map(results.map((r) => [r.testCaseId, r]));

    assert.equal(byId.get("E2E-PRODUCER")?.status, "PASS");
    assert.equal(
      (byId.get("E2E-PRODUCER")?.attempts[0]?.runtime.observerVerification as { classification?: string })?.classification,
      "confirmed_absent",
    );
    assert.equal(byId.get("E2E-CONSUMER")?.status, "PASS");
    assert.equal(byId.get("E2E-AMBIGUOUS")?.status, "CANNOT RUN");
    assert.equal(byId.get("E2E-AMBIGUOUS")?.attempts[0]?.status, "ERROR");
    assert.equal(byId.get("E2E-SENSITIVE")?.status, "CANNOT RUN");
    assert.equal(byId.get("E2E-SENSITIVE")?.attempts[0]?.status, "ERROR");
    assert.equal(byId.get("E2E-INDEPENDENT")?.status, "PASS");

    // Register owned fixture and verify deferred cleanup removes it after final dependent
    ledger.registerCreated({
      fixtureId: "rec_1",
      fixtureName: uniqueFilterName,
      resourceType: "private_filter",
      producerCaseKey: "E2E-PRODUCER",
    });
    ledger.scheduleDeferredCleanup({
      id: "cleanup-rec-1",
      producerCaseKey: "E2E-PRODUCER",
      dependentCaseKeys: ["E2E-CONSUMER"],
      fixtureId: "rec_1",
      actionLabel: "Remove synthetic private filter",
      executeFn: async () => {
        state.records.delete("rec_1");
        return { ok: true, detail: "Deleted rec_1" };
      },
    });
    assert.equal((await ledger.markCaseCompleted("E2E-PRODUCER")).length, 0);
    assert.equal(state.records.has("rec_1"), true);
    const cleaned = await ledger.markCaseCompleted("E2E-CONSUMER");
    assert.equal(cleaned.length, 1);
    assert.equal(cleaned[0]?.status, "CLEANED");
    assert.equal(state.records.has("rec_1"), false);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(tempDir, { recursive: true, force: true });
  }
});
