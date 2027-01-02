import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { BACKEND_ROOT, REPO_ROOT } from "../../../platform/paths.ts";
import {
  buildEffectiveClassificationMap,
  filterCasesByFailureCategory,
  resolveCaseFailureClassification,
  summarizeFailureClassifications,
  UNCLASSIFIED_CATEGORY,
  type ClassifiableCaseLike,
} from "../services/failure-classification.ts";
import { classifyCaseFailureDeterministically } from "@/engine/qa/failure-classifier";
import type {
  AutoFailureClassification,
  FailureClassificationOverrideRecord,
} from "@qa/backend/contracts/qa/contracts";
import type { CaseResult } from "@qa/backend/contracts/execution/results";

function makeAutoClassification(
  overrides: Partial<AutoFailureClassification> = {},
): AutoFailureClassification {
  return {
    category: "Environment",
    source: "auto_deterministic",
    reason: "Target environment, network, or authentication service issue observed: 503 Service Unavailable",
    evidenceRefs: ["attempt:1/error:1"],
    classifierVersion: "def02-auto.v1",
    classifiedAt: "2026-12-22T10:00:00.000Z",
    selectionRule: "single_attempt",
    ...overrides,
  };
}

test("automatic classifications populate summary counts and filters without manual intervention", () => {
  const cases: ClassifiableCaseLike[] = [
    {
      caseId: "c1",
      status: "FAIL",
      autoFailureClassification: makeAutoClassification({
        category: "Product",
        reason: "Chatbot returned an incorrect refund policy.",
        evidenceRefs: ["attempt:1/turn:1/reply:contains"],
      }),
    },
    {
      caseId: "c2",
      status: "ERROR",
      autoFailureClassification: makeAutoClassification({
        category: "Environment",
        reason: "502 Bad Gateway from staging API.",
      }),
    },
    {
      caseId: "c3",
      status: "FLAKY",
      autoFailureClassification: makeAutoClassification({
        category: "AI Variance",
        reason: "Diverging chatbot replies across retries for identical input.",
      }),
    },
    {
      caseId: "c4",
      status: "FAIL",
      autoFailureClassification: makeAutoClassification({
        category: "Unclassified",
        reason: "Insufficient evidence to assign a specific category.",
      }),
    },
    {
      caseId: "c5",
      status: "PASS",
      // Even if stray metadata existed, PASS must remain excluded from failure counts
      autoFailureClassification: makeAutoClassification({ category: "Product" }),
    },
  ];

  const effectiveMap = buildEffectiveClassificationMap(cases, {});
  assert.deepEqual(effectiveMap, {
    c1: "Product",
    c2: "Environment",
    c3: "AI Variance",
  });

  const summary = summarizeFailureClassifications(cases, effectiveMap);
  assert.equal(summary.totalFailures, 4);
  assert.equal(summary.classifiedCount, 3);
  assert.equal(summary.unclassifiedCount, 1);
  assert.equal(summary.percentClassified, 75);
  assert.equal(
    summary.categories.find((entry) => entry.category === "Product")?.count,
    1,
  );
  assert.equal(
    summary.categories.find((entry) => entry.category === "Environment")?.count,
    1,
  );
  assert.equal(
    summary.categories.find((entry) => entry.category === "AI Variance")?.count,
    1,
  );

  // Filter uses effective map cleanly
  assert.deepEqual(
    filterCasesByFailureCategory(cases, effectiveMap, "Environment").map((c) => c.caseId),
    ["c2"],
  );
  assert.deepEqual(
    filterCasesByFailureCategory(cases, effectiveMap, UNCLASSIFIED_CATEGORY).map((c) => c.caseId),
    ["c4"],
  );
});

test("manual override replaces effective category while preserving originalCategory, systemReason, evidenceRefs, and overrideReason", () => {
  const auto = makeAutoClassification({
    category: "Automation",
    reason: "Playwright locator timeout waiting for chat reply.",
    evidenceRefs: ["attempt:1/action:2"],
    attemptClassifications: [
      {
        attempt: 1,
        category: "Automation",
        source: "auto_deterministic",
        reason: "Playwright locator timeout waiting for chat reply.",
        evidenceRefs: ["attempt:1/action:2"],
      },
    ],
  });
  const item: ClassifiableCaseLike = {
    caseId: "c-override",
    status: "FAIL",
    autoFailureClassification: auto,
  };
  const overrideRecord: FailureClassificationOverrideRecord = {
    effectiveCategory: "Product",
    originalCategory: "Automation",
    source: "manual_override",
    reason: "Backend chat API hung after widget refactor, confirmed product regression.",
    actorId: "user-123",
    actorEmail: "qa.lead@example.com",
    updatedAt: "2026-12-22T10:15:00.000Z",
    action: "override",
  };

  const resolved = resolveCaseFailureClassification(item, "Product", overrideRecord);
  assert.equal(resolved.effectiveCategory, "Product");
  assert.equal(resolved.originalCategory, "Automation");
  assert.equal(resolved.source, "manual_override");
  assert.equal(resolved.isOverridden, true);
  assert.equal(resolved.systemReason, auto.reason);
  assert.deepEqual(resolved.evidenceRefs, ["attempt:1/action:2"]);
  assert.equal(resolved.overrideReason, overrideRecord.reason);
  assert.equal(resolved.overrideActorId, "user-123");
  assert.equal(resolved.overrideActorEmail, "qa.lead@example.com");
  assert.equal(resolved.overriddenAt, "2026-12-22T10:15:00.000Z");
  assert.equal(resolved.classifierVersion, "def02-auto.v1");
  assert.equal(resolved.attemptClassifications.length, 1);

  // Manual override wins in buildEffectiveClassificationMap
  const effectiveMap = buildEffectiveClassificationMap([item], {
    "c-override": "Product",
  });
  assert.equal(effectiveMap["c-override"], "Product");
});

test("resetting a manual override restores the automatic category and non-overridden provenance", () => {
  const auto = makeAutoClassification({
    category: "Data",
    reason: "Unresolved test data placeholder {{ACCOUNT_ID}}.",
    evidenceRefs: ["attempt:1/error:1"],
  });
  const item: ClassifiableCaseLike = {
    caseId: "c-reset",
    status: "BLOCKED",
    autoFailureClassification: auto,
  };
  const resetRecord: FailureClassificationOverrideRecord = {
    effectiveCategory: "Data",
    originalCategory: "Data",
    source: "auto_deterministic",
    reason: "Confirmed missing test seed; restoring automatic Data classification.",
    actorId: "user-456",
    actorEmail: "qa.senior@example.com",
    updatedAt: "2026-12-22T10:30:00.000Z",
    action: "reset",
  };

  // After reset deletes qa_failure_classifications row (manualCategory = null)
  const resolved = resolveCaseFailureClassification(item, null, resetRecord);
  assert.equal(resolved.effectiveCategory, "Data");
  assert.equal(resolved.originalCategory, "Data");
  assert.equal(resolved.source, "auto_deterministic");
  assert.equal(resolved.isOverridden, false);
  assert.equal(resolved.systemReason, auto.reason);
  assert.deepEqual(resolved.evidenceRefs, ["attempt:1/error:1"]);
  assert.equal(resolved.overrideReason, null);

  const effectiveMap = buildEffectiveClassificationMap([item], {});
  assert.equal(effectiveMap["c-reset"], "Data");
});

test("historical runs without autoFailureClassification report source 'historical' and never fabricate provenance", () => {
  const historicalClassified: ClassifiableCaseLike = {
    caseId: "c-hist-1",
    status: "FAIL",
  };
  const resolvedClassified = resolveCaseFailureClassification(
    historicalClassified,
    "Product",
    null,
  );
  assert.equal(resolvedClassified.effectiveCategory, "Product");
  assert.equal(resolvedClassified.originalCategory, null);
  assert.equal(resolvedClassified.source, "historical");
  assert.equal(resolvedClassified.isOverridden, false);
  assert.equal(resolvedClassified.systemReason, null);
  assert.deepEqual(resolvedClassified.evidenceRefs, []);
  assert.equal(resolvedClassified.classifierVersion, null);

  const historicalUnclassified: ClassifiableCaseLike = {
    caseId: "c-hist-2",
    status: "FAIL",
  };
  const resolvedUnclassified = resolveCaseFailureClassification(
    historicalUnclassified,
    null,
    null,
  );
  assert.equal(resolvedUnclassified.effectiveCategory, UNCLASSIFIED_CATEGORY);
  assert.equal(resolvedUnclassified.originalCategory, null);
  assert.equal(resolvedUnclassified.source, "unclassified");
  assert.equal(resolvedUnclassified.isOverridden, false);
  assert.equal(resolvedUnclassified.systemReason, null);
});

test("classifyCaseFailureDeterministically returns non-null classification for failures and null for PASS", () => {
  const passCase: CaseResult = {
    testCaseId: "TC-PASS-1",
    sourceSheet: "Sheet1",
    sourceRow: 2,
    status: "PASS",
    disposition: "EXECUTED",
    actualResult: "1: PASS. 1 assertion checks passed across 1 attempt(s).",
    remarks: "",
    attempts: [
      {
        testCaseId: "TC-PASS-1",
        sourceSheet: "Sheet1",
        sourceRow: 2,
        attempt: 1,
        startedAt: "2026-12-22T10:00:00.000Z",
        finishedAt: "2026-12-22T10:00:02.000Z",
        status: "PASS",
        actions: [],
        assertions: [{ index: 1, status: "PASS", detail: "Greeting visible" }],
        runtime: {},
        errors: [],
      },
    ],
  };

  assert.equal(classifyCaseFailureDeterministically(passCase), null);

  const envFailCase: CaseResult = {
    testCaseId: "TC-ENV-1",
    sourceSheet: "Sheet1",
    sourceRow: 3,
    status: "CANNOT RUN",
    disposition: "EXECUTED",
    actualResult: "1: ERROR. 0 assertion checks passed across 1 attempt(s).",
    remarks: "Attempt 1 (ERROR): net::ERR_CONNECTION_REFUSED at https://staging.example.com",
    attempts: [
      {
        testCaseId: "TC-ENV-1",
        sourceSheet: "Sheet1",
        sourceRow: 3,
        attempt: 1,
        startedAt: "2026-12-22T10:01:00.000Z",
        finishedAt: "2026-12-22T10:01:05.000Z",
        status: "ERROR",
        actions: [],
        assertions: [],
        runtime: {},
        errors: ["page.goto: net::ERR_CONNECTION_REFUSED at https://staging.example.com"],
        failureReason: "net::ERR_CONNECTION_REFUSED",
      },
    ],
  };

  const classified = classifyCaseFailureDeterministically(envFailCase);
  assert.ok(classified !== null);
  assert.equal(classified.category, "Environment");
  assert.equal(classified.source, "auto_deterministic");
  assert.ok(classified.reason.length > 0);
  assert.ok(classified.evidenceRefs.length > 0);
});

test("runs API route enforces reason requirement, certified-run lock (409), reset action, and audit logging", async () => {
  const routePath = path.join(
    BACKEND_ROOT,
    "src",
    "modules",
    "automation",
    "routes",
    "qa-run-by-id.ts",
  );
  const source = await readFile(routePath, "utf8");

  assert.ok(
    source.includes("Provide a brief reason when changing a failure category."),
    "POST classify must require a reason when changing an existing or automatic category",
  );
  assert.ok(
    source.includes("Certified run classifications are locked and cannot be modified."),
    "POST classify/reset must block edits on certified runs with 409",
  );
  assert.ok(
    source.includes('"reset_classification"'),
    "POST must support reset_classification action",
  );
  assert.ok(
    source.includes("qa.failure_classification_overridden") &&
      source.includes("qa.failure_classification_reset"),
    "API must record and query override and reset audit_logs actions",
  );
  assert.ok(
    source.includes("effectiveClassifications") &&
      source.includes("classificationOverrides") &&
      source.includes("classificationHistory"),
    "GET must return effectiveClassifications, classificationOverrides, and classificationHistory additively",
  );
});

test("migration proposal is additive, preserves qa_classify_failure, and includes rollback plan", async () => {
  const migrationPath = path.join(
    REPO_ROOT,
    "supabase",
    "migrations",
    "20261222000002_auto_failure_classification_metadata.sql",
  );
  const sql = await readFile(migrationPath, "utf8");

  assert.ok(sql.includes("original_category"));
  assert.ok(sql.includes("classification_source"));
  assert.ok(sql.includes("override_reason"));
  assert.ok(sql.includes("overridden_at"));
  assert.ok(sql.includes("qa_classify_failure_with_reason"));
  assert.ok(sql.includes("qa_reset_failure_classification"));
  assert.ok(sql.includes("SECURITY DEFINER"));
  assert.ok(sql.includes("is_active_user()"));
  assert.ok(sql.includes("certified_with_exceptions"));
  assert.ok(sql.includes("ROLLBACK PLAN"));
  assert.ok(!sql.includes("DROP FUNCTION IF EXISTS public.qa_classify_failure("));
});
