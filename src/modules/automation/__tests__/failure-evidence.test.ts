import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import ExcelJS from "exceljs";
import {
  AttemptLogCollector,
  buildFailureEvidence,
  evaluateEvidenceCoverage,
  MAX_ATTEMPT_LOG_ENTRIES,
  redactEvidenceText,
  resolveTargetMetadata,
} from "../../../../apps/worker/src/execution/evidence.ts";
import {
  alreadyPassed,
  blocked,
  summarize,
  type AttemptResult,
  type CaseResult,
} from "../../../../apps/worker/src/execution/results.ts";
import {
  formatMissingEvidenceField,
  summarizeRunEvidenceCoverage,
} from "../services/failure-evidence.ts";
import { enrichWorkbookWithClassifications } from "../services/qa-workbook-export.ts";

const sampleIdentity = {
  testCaseId: "TC-EVID-001",
  sourceSheet: "Test Cases",
  sourceRow: 2,
};

function makeAttempt(overrides: Partial<AttemptResult> = {}): AttemptResult {
  return {
    ...sampleIdentity,
    attempt: 1,
    startedAt: "2026-12-16T07:00:00.000Z",
    finishedAt: "2026-12-16T07:00:05.000Z",
    status: "FAIL",
    actions: [{ index: 0, status: "PASS", detail: "Action 1 (navigate) completed." }],
    assertions: [
      {
        index: 0,
        status: "FAIL",
        detail: "Assertion 1 (text): Expected 'Order Confirmed' but observed 'Payment Failed'.",
        evidence: "Expected 'Order Confirmed' but observed 'Payment Failed'.",
        validation: {
          method: "contains",
          expected: "Order Confirmed",
          observed: "Payment Failed",
          explanation: "Observed text did not contain expected confirmation.",
        },
      },
    ],
    runtime: {},
    errors: [],
    logs: [
      {
        timestamp: "2026-12-16T07:00:03.000Z",
        level: "error",
        source: "console",
        message: "POST /api/checkout returned 500",
        stepIndex: 0,
      },
      {
        timestamp: "2026-12-16T07:00:04.000Z",
        level: "error",
        source: "pageerror",
        message: "TypeError: Cannot read properties of undefined",
        stepIndex: 0,
      },
    ],
    pageOrigin: "https://staging.example.test",
    ...overrides,
  };
}

test("assertion failure captures complete evidence with step, expected vs actual, screenshot, logs, environment, and build", () => {
  const attempt = makeAttempt({
    screenshot: {
      attempt: 1,
      status: "FAIL",
      filename: "TC-EVID-001--attempt1--FAIL.png",
      sha256: "a".repeat(64),
    },
  });
  const baseCase: CaseResult = {
    ...summarize(sampleIdentity, [attempt, makeAttempt({ attempt: 2 }), makeAttempt({ attempt: 3 })]),
    screenshots: [attempt.screenshot!],
  };

  const evidence = buildFailureEvidence({
    item: sampleIdentity,
    result: baseCase,
    expectedOutput: "Order Confirmed",
    metadata: {
      environment: "staging",
      applicationBuild: "2026.12.16-rc4",
      targetOrigin: "https://staging.example.test",
    },
    runId: "run-123",
  });

  assert.ok(evidence);
  assert.equal(evidence.runId, "run-123");
  assert.equal(evidence.testCaseId, "TC-EVID-001");
  assert.equal(evidence.attempt, 3);
  assert.equal(evidence.failedStep.phase, "assertion");
  assert.equal(evidence.failedStep.index, 0);
  assert.equal(evidence.expectedResult, "Order Confirmed");
  assert.equal(evidence.actualResult, "Payment Failed");
  assert.equal(evidence.visualOrTranscript.kind, "screenshot");
  assert.deepEqual(evidence.visualOrTranscript.screenshotFilenames, ["TC-EVID-001--attempt1--FAIL.png"]);
  assert.equal(evidence.logs.length, 2);
  assert.equal(evidence.environment, "staging");
  assert.equal(evidence.applicationBuild, "2026.12.16-rc4");
  assert.equal(evidence.targetOrigin, "https://staging.example.test");
  assert.equal(evidence.availability.complete, true);
  assert.deepEqual(evidence.availability.missingFields, []);
  assert.deepEqual(evidence.availability.captureErrors, []);
});

test("execution errors and preflight/auth blocked cases capture fallback evidence and mark incomplete explicitly", () => {
  const preflightBlocked = blocked(
    sampleIdentity,
    "PREFLIGHT_BLOCKED",
    "This case depends on a login that did not complete (agent-login).",
    {
      expectedOutput: "Agent lands on dashboard",
      metadata: {
        environment: "uat",
        applicationBuild: "build-991",
        targetOrigin: "https://uat.example.test",
      },
    },
  );

  assert.ok(preflightBlocked.failureEvidence);
  assert.equal(preflightBlocked.failureEvidence.attempt, null);
  assert.equal(preflightBlocked.failureEvidence.failedStep.phase, "preflight");
  assert.equal(preflightBlocked.failureEvidence.visualOrTranscript.kind, "fallback");
  assert.ok(preflightBlocked.failureEvidence.visualOrTranscript.fallbackSummary?.includes("PREFLIGHT_BLOCKED"));
  assert.equal(preflightBlocked.failureEvidence.logs.length, 1);
  // Fallback is NOT a real screenshot or transcript, so complete must remain false.
  assert.equal(preflightBlocked.failureEvidence.availability.visualOrTranscript, false);
  assert.equal(preflightBlocked.failureEvidence.availability.complete, false);
  assert.ok(preflightBlocked.failureEvidence.availability.missingFields.includes("visualOrTranscript"));

  const runtimeErrorAttempt = makeAttempt({
    status: "ERROR",
    actions: [{ index: 1, status: "ERROR", detail: "Action 2 (click): Operation timed out." }],
    assertions: [],
    errors: ["Operation timed out."],
    screenshotIssue: "Screenshot unavailable: page invalid, closed, or capture failed.",
  });
  const errorCase = summarize(sampleIdentity, [runtimeErrorAttempt], {
    expectedOutput: "Button opens modal",
    metadata: { environment: "uat", applicationBuild: "build-991", targetOrigin: "https://uat.example.test" },
  });
  assert.ok(errorCase.failureEvidence);
  assert.equal(errorCase.failureEvidence.failedStep.phase, "action");
  assert.equal(errorCase.failureEvidence.failedStep.index, 1);
  assert.equal(errorCase.failureEvidence.visualOrTranscript.kind, "fallback");
  assert.ok(errorCase.failureEvidence.visualOrTranscript.captureError?.includes("Screenshot unavailable"));
  assert.equal(errorCase.failureEvidence.availability.complete, false);
});

test("failed screenshot capture records captureError explicitly and does not mark evidence complete", () => {
  const attempt = makeAttempt({
    screenshotIssue: "Screenshot withheld for a verification challenge.",
  });
  const caseResult: CaseResult = {
    ...summarize(sampleIdentity, [attempt]),
    screenshots: [],
    screenshotWarnings: ["Attempt 1: Screenshot withheld for a verification challenge."],
  };

  const evidence = buildFailureEvidence({
    item: sampleIdentity,
    result: caseResult,
    expectedOutput: "Order Confirmed",
    metadata: {
      environment: "staging",
      applicationBuild: "2026.12.16-rc4",
      targetOrigin: "https://staging.example.test",
    },
  });

  assert.ok(evidence);
  assert.equal(evidence.visualOrTranscript.kind, "transcript");
  assert.equal(evidence.visualOrTranscript.screenshotFilenames.length, 0);
  assert.ok(evidence.availability.captureErrors.length >= 1);
  // Capture error prevents marking evidence complete.
  assert.equal(evidence.availability.complete, false);
});

test("retry evidence preservation associates flaky and retried failures with the decisive failing attempt", () => {
  const attempt1 = makeAttempt({
    attempt: 1,
    status: "FAIL",
    screenshot: {
      attempt: 1,
      status: "FAIL",
      filename: "TC-EVID-001--attempt1--FAIL.png",
      sha256: "b".repeat(64),
    },
  });
  const attempt2 = makeAttempt({
    attempt: 2,
    status: "PASS",
    assertions: [{ index: 0, status: "PASS", detail: "Assertion 1 (text): Passed." }],
    logs: [],
    screenshot: {
      attempt: 2,
      status: "PASS",
      filename: "TC-EVID-001--attempt2--PASS.png",
      sha256: "c".repeat(64),
    },
  });

  const flakyCase: CaseResult = {
    ...summarize(sampleIdentity, [attempt1, attempt2]),
    screenshots: [attempt1.screenshot!, attempt2.screenshot!],
  };
  const evidence = buildFailureEvidence({
    item: sampleIdentity,
    result: flakyCase,
    expectedOutput: "Order Confirmed",
    metadata: {
      environment: "staging",
      applicationBuild: "2026.12.16-rc4",
      targetOrigin: "https://staging.example.test",
    },
  });

  assert.equal(flakyCase.status, "FLAKY");
  assert.ok(evidence);
  assert.equal(evidence.attempt, 1); // Decisive failing attempt preserved even though attempt 2 passed
  assert.deepEqual(evidence.visualOrTranscript.screenshotFilenames, [
    "TC-EVID-001--attempt1--FAIL.png",
    "TC-EVID-001--attempt2--PASS.png",
  ]);
});

test("environment and build metadata resolves target env vars only and handles missing metadata without fabrication", () => {
  const configured = resolveTargetMetadata(
    {
      QA_TARGET_ENVIRONMENT: "staging-eu",
      QA_TARGET_BUILD: "app-v4.12.0+abc123",
      npm_package_version: "1.0.0",
      VERCEL_GIT_COMMIT_SHA: "workbench-sha-should-not-be-used",
    },
    "https://staging-eu.example.test/checkout?token=secret123",
  );
  assert.equal(configured.environment, "staging-eu");
  assert.equal(configured.applicationBuild, "app-v4.12.0+abc123");
  assert.equal(configured.targetOrigin, "https://staging-eu.example.test");

  const missing = resolveTargetMetadata({
    npm_package_version: "1.0.0",
    VERCEL_GIT_COMMIT_SHA: "workbench-sha-should-not-be-used",
  });
  assert.equal(missing.environment, null);
  assert.equal(missing.applicationBuild, null);
  assert.equal(missing.targetOrigin, null);

  const attempt = makeAttempt({
    screenshot: {
      attempt: 1,
      status: "FAIL",
      filename: "TC-EVID-001--attempt1--FAIL.png",
      sha256: "d".repeat(64),
    },
  });
  const baseCase: CaseResult = {
    ...summarize(sampleIdentity, [attempt]),
    screenshots: [attempt.screenshot!],
  };
  const evidence = buildFailureEvidence({
    item: sampleIdentity,
    result: baseCase,
    expectedOutput: "Order Confirmed",
    metadata: missing,
  });

  assert.ok(evidence);
  assert.equal(evidence.environment, null);
  assert.equal(evidence.applicationBuild, null);
  assert.equal(evidence.availability.environment, false);
  assert.equal(evidence.availability.build, false);
  assert.equal(evidence.availability.complete, false);
  assert.ok(evidence.availability.missingFields.includes("environment"));
  assert.ok(evidence.availability.missingFields.includes("build"));
});

test("sensitive information redaction strips passwords, tokens, OTPs, URL credentials, and vault tokens from logs", () => {
  const collector = new AttemptLogCollector(["MySuperSecretPass!", "849201"]);
  collector.push(
    "error",
    "console",
    "Failed auth for https://alice:hunter2@app.test/cb?access_token=tok_live_999&otp=849201 Authorization: Bearer eyJhbGciOi.payload.sig password=MySuperSecretPass! VAULT_CRED_abc123",
    0,
  );
  collector.push("warn", "pageerror", 'Payload {"api_key":"sk-live-secret","token":"xyz987"} Basic dXNlcjpwYXNz');

  // Verify bounded log capacity
  for (let i = 0; i < MAX_ATTEMPT_LOG_ENTRIES + 10; i += 1) {
    collector.push("info", "runner", `Log line ${i}`);
  }

  const snap = collector.snapshot();
  assert.equal(snap.logs.length, MAX_ATTEMPT_LOG_ENTRIES);
  assert.equal(snap.logsTruncated, 12);

  const combined = snap.logs.map((l) => l.message).join("\n");
  for (const forbidden of [
    "MySuperSecretPass!",
    "849201",
    "alice:hunter2",
    "tok_live_999",
    "eyJhbGciOi",
    "VAULT_CRED_abc123",
    "sk-live-secret",
    "xyz987",
    "dXNlcjpwYXNz",
  ]) {
    assert.ok(!combined.includes(forbidden), `Expected secret '${forbidden}' to be redacted`);
  }

  assert.ok(!redactEvidenceText("secret=topsecret123").includes("topsecret123"));
});

test("evidence coverage validation audits 20 synthetic failures (AC-08) and preserves backward compatibility", () => {
  const cases: CaseResult[] = [];
  for (let i = 1; i <= 20; i += 1) {
    const id = { testCaseId: `TC-AUD-${String(i).padStart(3, "0")}`, sourceSheet: "Test Cases", sourceRow: i + 1 };
    if (i <= 15) {
      const attempt = makeAttempt({
        ...id,
        screenshot: { attempt: 1, status: "FAIL", filename: `shot-${i}.png`, sha256: "e".repeat(64) },
      });
      const res: CaseResult = { ...summarize(id, [attempt]), screenshots: [attempt.screenshot!] };
      res.failureEvidence = buildFailureEvidence({
        item: id,
        result: res,
        expectedOutput: "Order Confirmed",
        metadata: { environment: "staging", applicationBuild: "v2.5.0", targetOrigin: "https://staging.example.test" },
      });
      cases.push(res);
    } else {
      // 5 preflight blocked failures (have fallback evidence, incomplete because no screenshot)
      cases.push(
        blocked(id, "PREFLIGHT_BLOCKED", "Origin not allowed", {
          expectedOutput: "Page loads",
          metadata: { environment: "staging", applicationBuild: "v2.5.0", targetOrigin: null },
        }),
      );
    }
  }

  // Add non-failure and legacy cases for backward compatibility check
  cases.push(alreadyPassed({ testCaseId: "TC-PASS-1", sourceSheet: "Test Cases", sourceRow: 50 }));
  const legacyNoEvidence: CaseResult = {
    testCaseId: "TC-LEGACY-1",
    sourceSheet: "Test Cases",
    sourceRow: 51,
    status: "FAIL",
    attempts: [],
    actualResult: "Failed",
    remarks: "Legacy run before DEF-01A",
    disposition: "EXECUTED",
  };

  const ac08Coverage = evaluateEvidenceCoverage(cases);
  assert.equal(ac08Coverage.totalFailures, 20);
  assert.equal(ac08Coverage.withEvidenceCount, 20);
  assert.equal(ac08Coverage.coveragePercent, 100);
  assert.equal(ac08Coverage.completeEvidenceCount, 15);
  assert.equal(ac08Coverage.incompleteEvidenceCount, 5);
  assert.equal(ac08Coverage.missingByField.visualOrTranscript, 5);

  const mixedCoverage = evaluateEvidenceCoverage([...cases, legacyNoEvidence]);
  assert.equal(mixedCoverage.totalFailures, 21);
  assert.equal(mixedCoverage.withEvidenceCount, 20);
  assert.equal(mixedCoverage.missingByField.failureEvidence, 1);

  // Passing cases produce no failureEvidence
  const passAttempt = makeAttempt({
    status: "PASS",
    assertions: [{ index: 0, status: "PASS", detail: "Passed" }],
  });
  const passCase = summarize(sampleIdentity, [passAttempt]);
  assert.equal(passCase.failureEvidence, undefined);
});

test("summarizeRunEvidenceCoverage distinguishes zero-failure, historical, and recorded DEF-01 runs", () => {
  const zeroFailures = summarizeRunEvidenceCoverage([
    { caseId: "c1", status: "PASS" },
    { caseId: "c2", status: "SKIPPED" },
  ]);
  assert.equal(zeroFailures.state, "no_failures");
  assert.equal(zeroFailures.totalFailures, 0);
  assert.equal(zeroFailures.coveragePercent, 100);

  const historical = summarizeRunEvidenceCoverage([
    { caseId: "c1", status: "PASS" },
    { caseId: "c2", status: "FAIL" },
    { caseId: "c3", status: "BLOCKED" },
  ]);
  assert.equal(historical.state, "historical_unrecorded");
  assert.equal(historical.totalFailures, 2);
  assert.equal(historical.withEvidenceCount, 0);
  assert.equal(historical.coveragePercent, 0);

  const attempt = makeAttempt({
    screenshot: { attempt: 1, status: "FAIL", filename: "shot.png", sha256: "f".repeat(64) },
  });
  const completeEv = buildFailureEvidence({
    item: sampleIdentity,
    result: { ...summarize(sampleIdentity, [attempt]), screenshots: [attempt.screenshot!] },
    expectedOutput: "Order Confirmed",
    metadata: { environment: "staging", applicationBuild: "v1.2.3", targetOrigin: "https://staging.example.test" },
  });
  const incompleteEv = buildFailureEvidence({
    item: { ...sampleIdentity, testCaseId: "TC-EVID-002" },
    result: { ...summarize(sampleIdentity, [attempt]), screenshots: [] },
    expectedOutput: "Order Confirmed",
    metadata: { environment: null, applicationBuild: null, targetOrigin: null },
  });

  const recorded = summarizeRunEvidenceCoverage([
    { caseId: "c1", status: "PASS" },
    { caseId: "c2", status: "FAIL", failureEvidence: completeEv },
    { caseId: "c3", status: "ERROR", failureEvidence: incompleteEv },
  ]);
  assert.equal(recorded.state, "recorded");
  assert.equal(recorded.totalFailures, 2);
  assert.equal(recorded.completeEvidenceCount, 1);
  assert.equal(recorded.incompleteEvidenceCount, 1);
  assert.equal(recorded.coveragePercent, 100);
  assert.equal(recorded.completePercent, 50);
  assert.equal(formatMissingEvidenceField("environment"), "Target environment");
  assert.equal(formatMissingEvidenceField("build"), "Target build");
});

test("Excel export adds separate Failure Evidence worksheet while preserving columns A-N and DEF-02 summary", async () => {
  const wb = new ExcelJS.Workbook();
  const sheet = wb.addWorksheet("Test Cases");
  sheet.addRow([
    "Test Case ID", "Test Scenario", "Pre-Condition", "Test Data", "Test Steps",
    "Expected Output", "Actual Result", "Status", "Remarks", "Case Version",
    "Channel", "Actor/Role", "Screenshots",
  ]);
  sheet.addRow(["TC-001", "Pass case", "", "", "", "", "OK", "Passed", "", 1, "Web", "Agent", ""]);
  sheet.addRow(["TC-002", "Fail with complete evidence", "", "", "", "", "500", "Failed", "", 1, "Web", "Agent", ""]);
  sheet.addRow(["TC-003", "Fail with missing env/build & truncated logs", "", "", "", "", "Timeout", "Failed", "", 1, "Web", "Agent", ""]);
  const baseBuffer = await wb.xlsx.writeBuffer();

  const attempt = makeAttempt({
    testCaseId: "TC-002",
    screenshot: { attempt: 1, status: "FAIL", filename: "tc002.png", sha256: "1".repeat(64) },
  });
  const completeEv = buildFailureEvidence({
    item: { testCaseId: "TC-002", sourceSheet: "Test Cases", sourceRow: 3 },
    result: { ...summarize(sampleIdentity, [attempt]), screenshots: [attempt.screenshot!] },
    expectedOutput: "Order Confirmed",
    metadata: { environment: "staging", applicationBuild: "v3.1.0", targetOrigin: "https://staging.example.test" },
  });
  const incompleteEv = buildFailureEvidence({
    item: { testCaseId: "TC-003", sourceSheet: "Test Cases", sourceRow: 4 },
    result: {
      ...summarize(sampleIdentity, [makeAttempt({ testCaseId: "TC-003", logsTruncated: 7 })]),
      screenshots: [],
    },
    expectedOutput: "Modal opens",
    metadata: { environment: null, applicationBuild: null, targetOrigin: null },
  });

  const exported = await enrichWorkbookWithClassifications(
    baseBuffer,
    [
      { caseId: "c1", key: "TC-001", status: "PASS" },
      { caseId: "c2", key: "TC-002", status: "FAIL", failureEvidence: completeEv },
      { caseId: "c3", key: "TC-003", status: "FAIL", failureEvidence: incompleteEv },
    ],
    { c2: "Product" },
  );

  const parsed = new ExcelJS.Workbook();
  await parsed.xlsx.load(Buffer.from(exported) as never);

  // Columns A-N and DEF-02 summary preserved
  assert.equal(parsed.getWorksheet("Test Cases")?.getRow(1).getCell(14).value, "Failure Category");
  assert.equal(parsed.getWorksheet("Test Cases")?.getRow(3).getCell(14).value, "Product");
  assert.equal(parsed.getWorksheet("Test Cases")?.getRow(4).getCell(14).value, "Unclassified");
  assert.ok(parsed.getWorksheet("Failure Classification Summary"));

  // Separate Failure Evidence worksheet populated accurately
  const evSheet = parsed.getWorksheet("Failure Evidence");
  assert.ok(evSheet);
  assert.equal(evSheet.getRow(2).getCell(2).value, 2); // Total Eligible Failures
  assert.equal(evSheet.getRow(3).getCell(2).value, 1); // Complete
  assert.equal(evSheet.getRow(4).getCell(2).value, 1); // Incomplete
  assert.equal(evSheet.getRow(5).getCell(2).value, "100%"); // Coverage

  assert.equal(evSheet.getRow(8).getCell(1).value, "TC-002");
  assert.equal(evSheet.getRow(8).getCell(4).value, "Complete");
  assert.equal(evSheet.getRow(8).getCell(9).value, "staging");
  assert.equal(evSheet.getRow(8).getCell(10).value, "v3.1.0");

  assert.equal(evSheet.getRow(9).getCell(1).value, "TC-003");
  assert.equal(evSheet.getRow(9).getCell(4).value, "Incomplete");
  assert.equal(evSheet.getRow(9).getCell(9).value, "Not configured");
  assert.equal(evSheet.getRow(9).getCell(10).value, "Not configured");
  assert.ok(String(evSheet.getRow(9).getCell(13).value).includes("+7 more log entries"));
});

test("review page preserves RLS project authorization and excludes live evidence from certified snapshots", async () => {
  const reviewPagePath = path.join(
    process.cwd(),
    "src",
    "app",
    "(workbench)",
    "projects",
    "[projectId]",
    "reviews",
    "[reviewId]",
    "page.tsx",
  );
  const source = await readFile(reviewPagePath, "utf8");
  assert.ok(source.includes("const snapshotRunIds = !isCertifiedReview"), "Certified reviews must not load live mutable run data");
  assert.ok(source.includes('.from("qa_jobs")'), "Open reviews should query qa_jobs through user-scoped RLS client");
  assert.ok(!source.includes("createSupabaseAdminClient"), "Review page must not bypass RLS with admin client");
});
