import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { beforeEach, describe, it } from "node:test";
import {
  analyzeConversationCase,
  buildEffectiveRunConfigSnapshot,
  DETERMINISTIC_ANALYZER_VERSION,
  sanitizeConversationForSnapshot,
} from "../../../../apps/worker/src/qa/case-analyzer.ts";
import type {
  BrowserConversation,
  CaseAnalysisSummary,
  EffectiveRunConfigSnapshot,
  QaCaseContent,
  QaCaseSnapshot,
} from "../../../../apps/worker/src/qa/contracts.ts";
import { writeQaWorkbook } from "../../../../apps/worker/src/qa/workbook.ts";
import { runWorkflow } from "../../../../apps/worker/src/workflow/workflow.ts";
import { credentialReviewMarker } from "../../../infrastructure/security/qa-credentials.ts";
import type { LibraryCase } from "../../reviews/services/qa-workflow.ts";
import {
  clearAllAnalysisCaches,
  computeAnalysisCacheKey,
  getAnalysisCacheStats,
  getOrComputeCaseAnalysis,
  invalidateProjectAnalysisCache,
} from "../services/case-analysis-cache.ts";
import { prepareLibraryCases } from "../services/qa-preparation.ts";

function makeChatContent(overrides: Partial<QaCaseContent> = {}): QaCaseContent {
  return {
    title: "Order status inquiry",
    precondition: "Chatbot is online",
    testData: "Chat URL: https://shop.example.test/chat",
    steps: "Send chat message: Hi, check order ORD-9001\nSend chat message: What is the status?",
    expected: "Chat reply 1 [any]: Any reply\nChat reply 2 [contains]: ORD-9001",
    method: "contains",
    assertionMethods: {},
    draft: false,
    ...overrides,
  };
}

function makeConversation(overrides: Partial<BrowserConversation> = {}): BrowserConversation {
  return {
    url: "https://shop.example.test/chat",
    inputSelector: '[data-qa-chat="input"]',
    sendSelector: '[data-qa-chat="send"]',
    replySelector: '[data-qa-chat="reply"]',
    turns: [
      {
        id: "t1",
        input: "Hi, my email is alice@example.test and order is ORD-9001",
        method: "contains",
        answers: ["Thanks"],
        setupTurn: true,
      },
      {
        id: "t2",
        input: "What is the status of my order?",
        method: "contains",
        answers: ["ORD-9001"],
      },
    ],
    ...overrides,
  };
}

function makeSampleSummary(overrides: Partial<CaseAnalysisSummary> = {}): CaseAnalysisSummary {
  return {
    analyzerVersion: DETERMINISTIC_ANALYZER_VERSION,
    mode: "deterministic",
    readiness: "auto_ready",
    provenance: [
      {
        field: "behaviorChecks.empty_response",
        source: "system_safeguard",
        summary: "Enabled mandatory empty_response check.",
      },
    ],
    extractedCustomerDetails: [],
    derivedRecallAssertions: [],
    derivedBehaviorCheckTypes: ["empty_response"],
    effectiveConversation: makeConversation(),
    warnings: [],
    missingRequirements: [],
    requiredUnavailableChecks: [],
    optionalUnavailableChecks: [],
    manualOverridePreserved: false,
    ...overrides,
  };
}

describe("AUTO-1B Project-Isolated Content-Hash Cache & Immutable Run Snapshots", () => {
  beforeEach(() => {
    clearAllAnalysisCaches();
  });

  it("does not cache cancelled preparation or interrupt a concurrent request for the same case", async () => {
    const controller = new AbortController();
    const params = {
      projectId: "proj-cancel", caseId: "case-1", caseVersion: 1, content: makeChatContent(),
    };
    const cancelled = getOrComputeCaseAnalysis({
      ...params,
      signal: controller.signal,
      compute: async () => {
        controller.abort();
        return makeSampleSummary();
      },
    });
    const retry = getOrComputeCaseAnalysis({ ...params, compute: () => makeSampleSummary() });
    await assert.rejects(cancelled, { name: "AbortError" });
    assert.equal((await retry).cacheHit, false);
    assert.equal(getAnalysisCacheStats().totalEntries, 1);
    await assert.rejects(prepareLibraryCases([], "proj-cancel", undefined, { signal: controller.signal }), { name: "AbortError" });
  });

  it("returns a cache hit on unchanged case and invokes compute callback only once", async () => {
    const content = makeChatContent();
    let computeCalls = 0;

    const first = await getOrComputeCaseAnalysis({
      projectId: "proj-1",
      caseId: "case-1",
      caseVersion: 1,
      content,
      policyVersion: "v1",
      policyHash: "hash-a",
      environmentId: "env-staging",
      availableNluSources: ["nlu-http"],
      compute: () => {
        computeCalls += 1;
        return makeSampleSummary();
      },
    });

    assert.equal(computeCalls, 1);
    assert.equal(first.cacheHit, false);
    assert.ok(first.cacheKey && first.cacheKey.length === 64);

    // Mutate returned summary to verify cache stores isolated clones
    first.warnings.push("mutated-by-caller");
    if (first.effectiveConversation?.turns[0]) {
      first.effectiveConversation.turns[0].input = "MUTATED";
    }

    const second = await getOrComputeCaseAnalysis({
      projectId: "proj-1",
      caseId: "case-1",
      caseVersion: 1,
      content,
      policyVersion: "v1",
      policyHash: "hash-a",
      environmentId: "env-staging",
      availableNluSources: ["nlu-http"],
      compute: () => {
        computeCalls += 1;
        return makeSampleSummary();
      },
    });

    assert.equal(computeCalls, 1);
    assert.equal(second.cacheHit, true);
    assert.equal(second.cacheKey, first.cacheKey);
    assert.deepEqual(second.warnings, []);
    assert.notEqual(second.effectiveConversation?.turns[0]?.input, "MUTATED");

    const stats = getAnalysisCacheStats();
    assert.equal(stats.hits, 1);
    assert.equal(stats.misses, 1);
    assert.equal(stats.totalEntries, 1);
  });

  it("invalidates cache on content edit, version bump, policyHash, environmentId, availableNluSources, and explicit project invalidation", async () => {
    const base = {
      projectId: "proj-inv",
      caseId: "case-inv",
      caseVersion: 1,
      content: makeChatContent(),
      policyVersion: "v1",
      policyHash: "policy-hash-1",
      environmentId: "env-1",
      availableNluSources: ["source-b", "source-a"],
    };

    const baseKey = computeAnalysisCacheKey(base);
    // Order of availableNluSources must not change the cache key
    assert.equal(
      computeAnalysisCacheKey({ ...base, availableNluSources: ["source-a", "source-b"] }),
      baseKey,
    );

    // Each mutation produces a distinct cache key
    const editedContentKey = computeAnalysisCacheKey({
      ...base,
      content: makeChatContent({ expected: "Chat reply 1 [any]: Any\nChat reply 2 [contains]: UPDATED" }),
    });
    const bumpedVersionKey = computeAnalysisCacheKey({ ...base, caseVersion: 2 });
    const policyHashChangedKey = computeAnalysisCacheKey({ ...base, policyHash: "policy-hash-2" });
    const envChangedKey = computeAnalysisCacheKey({ ...base, environmentId: "env-2" });
    const nluChangedKey = computeAnalysisCacheKey({
      ...base,
      availableNluSources: ["source-a", "source-c"],
    });

    const distinctKeys = new Set([
      baseKey,
      editedContentKey,
      bumpedVersionKey,
      policyHashChangedKey,
      envChangedKey,
      nluChangedKey,
    ]);
    assert.equal(distinctKeys.size, 6);

    let computeCalls = 0;
    const run = (overrides: Partial<typeof base> = {}) =>
      getOrComputeCaseAnalysis({
        ...base,
        ...overrides,
        compute: () => {
          computeCalls += 1;
          return makeSampleSummary();
        },
      });

    await run();
    assert.equal(computeCalls, 1);
    await run({ content: makeChatContent({ title: "Edited title" }) });
    assert.equal(computeCalls, 2);
    await run({ caseVersion: 2 });
    assert.equal(computeCalls, 3);
    await run({ policyHash: "policy-hash-2" });
    assert.equal(computeCalls, 4);
    await run({ environmentId: "env-2" });
    assert.equal(computeCalls, 5);
    await run({ availableNluSources: ["source-c"] });
    assert.equal(computeCalls, 6);

    // Explicit project invalidation forces recomputation of base entry
    invalidateProjectAnalysisCache("proj-inv");
    const afterInvalidation = await run();
    assert.equal(afterInvalidation.cacheHit, false);
    assert.equal(computeCalls, 7);
  });

  it("enforces strict cross-project cache isolation", async () => {
    const content = makeChatContent();
    let computeCalls = 0;

    const projA = await getOrComputeCaseAnalysis({
      projectId: "project-a",
      caseId: "shared-case-id",
      caseVersion: 1,
      content,
      compute: () => {
        computeCalls += 1;
        return makeSampleSummary({ warnings: ["from-project-a"] });
      },
    });

    const projB = await getOrComputeCaseAnalysis({
      projectId: "project-b",
      caseId: "shared-case-id",
      caseVersion: 1,
      content,
      compute: () => {
        computeCalls += 1;
        return makeSampleSummary({ warnings: ["from-project-b"] });
      },
    });

    assert.equal(computeCalls, 2);
    assert.notEqual(projA.cacheKey, projB.cacheKey);
    assert.deepEqual(projA.warnings, ["from-project-a"]);
    assert.deepEqual(projB.warnings, ["from-project-b"]);

    // Invalidating project-a must not evict project-b
    invalidateProjectAnalysisCache("project-a");
    const projBAgain = await getOrComputeCaseAnalysis({
      projectId: "project-b",
      caseId: "shared-case-id",
      caseVersion: 1,
      content,
      compute: () => {
        computeCalls += 1;
        return makeSampleSummary({ warnings: ["recomputed-b"] });
      },
    });
    assert.equal(projBAgain.cacheHit, true);
    assert.equal(computeCalls, 2);
    assert.deepEqual(projBAgain.warnings, ["from-project-b"]);
  });

  it("deduplicates concurrent in-flight analysis requests for identical inputs", async () => {
    const content = makeChatContent();
    let computeCalls = 0;

    const [r1, r2, r3] = await Promise.all(
      [0, 1, 2].map(() =>
        getOrComputeCaseAnalysis({
          projectId: "proj-concurrent",
          caseId: "case-concurrent",
          caseVersion: 1,
          content,
          compute: async () => {
            computeCalls += 1;
            await new Promise((resolve) => setTimeout(resolve, 25));
            return makeSampleSummary();
          },
        }),
      ),
    );

    assert.equal(computeCalls, 1);
    assert.ok(r1 && r2 && r3);
    assert.equal(r1.cacheKey, r2.cacheKey);
    assert.equal(r2.cacheKey, r3.cacheKey);
    // Returned objects are distinct clones
    assert.notEqual(r1, r2);
    assert.notEqual(r2, r3);
    assert.equal(getAnalysisCacheStats().inFlightCount, 0);
  });

  it("refuses to cache credential-review or invalid entries and enforces bounded per-project LRU", async () => {
    let invalidComputeCalls = 0;
    const credContent = makeChatContent({
      testData: `Chat URL: https://shop.example.test/chat\n${credentialReviewMarker}`,
    });

    for (let i = 0; i < 2; i += 1) {
      const res = await getOrComputeCaseAnalysis({
        projectId: "proj-sec",
        caseId: "case-cred",
        caseVersion: 1,
        content: credContent,
        compute: () => {
          invalidComputeCalls += 1;
          return makeSampleSummary({
            readiness: "invalid",
            missingRequirements: [
              {
                code: "CREDENTIAL_REVIEW_REQUIRED",
                field: "content",
                message: "Resolve credentials",
                severity: "blocking",
              },
            ],
          });
        },
      });
      assert.equal(res.cacheHit, false);
    }
    assert.equal(invalidComputeCalls, 2);

    // Bounded LRU test with maxEntriesPerProject = 2
    let lruCalls = 0;
    const computeLru = (caseId: string) =>
      getOrComputeCaseAnalysis({
        projectId: "proj-lru",
        caseId,
        caseVersion: 1,
        content: makeChatContent({ title: caseId }),
        maxEntriesPerProject: 2,
        compute: () => {
          lruCalls += 1;
          return makeSampleSummary();
        },
      });

    await computeLru("c1");
    await computeLru("c2");
    await computeLru("c3"); // evicts c1
    assert.equal(getAnalysisCacheStats().byProject["proj-lru"], 2);
    const c2Hit = await computeLru("c2");
    assert.equal(c2Hit.cacheHit, true);
    const c1Miss = await computeLru("c1");
    assert.equal(c1Miss.cacheHit, false);
    assert.equal(lruCalls, 4);
  });

  it("buildEffectiveRunConfigSnapshot and sanitizeConversationForSnapshot redact sensitive slots and preserve metadata", () => {
    const content = makeChatContent({
      title: "Customer email recall check",
      steps:
        "Send chat message: My email is alice.customer@example.test for order ORD-7788\nSend chat message: Please confirm my order details",
      expected: "Chat reply 1 [any]: Any reply\nChat reply 2 [contains]: ORD-7788",
    });
    const conversation: BrowserConversation = {
      url: "https://shop.example.test/chat",
      inputSelector: '[data-qa-chat="input"]',
      sendSelector: '[data-qa-chat="send"]',
      replySelector: '[data-qa-chat="reply"]',
      turns: [
        {
          id: "t1",
          input: "My email is alice.customer@example.test for order ORD-7788",
          method: "contains",
          answers: ["Got it"],
          setupTurn: true,
        },
        {
          id: "t2",
          input: "Please confirm my order details",
          method: "contains",
          answers: ["ORD-7788"],
        },
      ],
    };

    const analysis = analyzeConversationCase({ content, conversation });
    assert.ok(analysis.effectiveConversation);

    const sanitized = sanitizeConversationForSnapshot(analysis.effectiveConversation, [
      "vault-secret-xyz",
    ]);
    const emailSupply = sanitized.turns[0]?.suppliesContext?.find(
      (item) => item.slot === "customer_email",
    );
    assert.equal(emailSupply?.value, "[redacted]");
    assert.equal(emailSupply?.sensitive, true);
    assert.equal(sanitized.turns[0]?.input.includes("alice.customer@example.test"), false);

    const orderSupply = sanitized.turns[0]?.suppliesContext?.find(
      (item) => item.slot === "order_id",
    );
    assert.equal(orderSupply?.value, "ORD-7788");

    const snapshot = buildEffectiveRunConfigSnapshot({
      caseVersion: 3,
      analysis,
      policyVersion: "pol-v2",
      policyHash: "sha256-pol-v2",
      sensitiveValues: ["vault-secret-xyz"],
      capturedAt: "2026-12-22T08:00:00.000Z",
    });

    assert.equal(snapshot.snapshotVersion, 1);
    assert.equal(snapshot.caseVersion, 3);
    assert.equal(snapshot.capturedAt, "2026-12-22T08:00:00.000Z");
    assert.equal(snapshot.analyzerVersion, DETERMINISTIC_ANALYZER_VERSION);
    assert.equal(snapshot.policyVersion, "pol-v2");
    assert.equal(snapshot.policyHash, "sha256-pol-v2");
    assert.ok(snapshot.provenance.length > 0);
    assert.match(snapshot.reproducibilityNote, /validation configuration/i);
    assert.ok(snapshot.effectiveConversation);
    assert.equal(
      JSON.stringify(snapshot).includes("alice.customer@example.test"),
      false,
    );
  });

  it("prepareLibraryCases populates cacheKey and returns cacheHit: true on repeated preparation", async () => {
    const libraryCase: LibraryCase = {
      id: "prep-cache-1",
      case_key: "CACHE-001",
      current_version: 1,
      retired: false,
      content: makeChatContent(),
    };

    const [first] = await prepareLibraryCases([libraryCase], "proj-prep", undefined, {
      policyVersion: "p1",
      policyHash: "h1",
      environmentId: "env-a",
    });
    const [second] = await prepareLibraryCases([libraryCase], "proj-prep", undefined, {
      policyVersion: "p1",
      policyHash: "h1",
      environmentId: "env-a",
    });

    assert.equal(first?.status, "READY");
    assert.equal(first?.analysis?.cacheHit, false);
    assert.ok(first?.analysis?.cacheKey);
    assert.equal(first?.analysis?.policyVersion, "p1");
    assert.equal(first?.analysis?.policyHash, "h1");

    assert.equal(second?.status, "READY");
    assert.equal(second?.analysis?.cacheHit, true);
    assert.equal(second?.analysis?.cacheKey, first?.analysis?.cacheKey);

    // Changing policyHash invalidates cache
    const [third] = await prepareLibraryCases([libraryCase], "proj-prep", undefined, {
      policyVersion: "p2",
      policyHash: "h2",
      environmentId: "env-a",
    });
    assert.equal(third?.analysis?.cacheHit, false);
    assert.notEqual(third?.analysis?.cacheKey, first?.analysis?.cacheKey);
  });

  it("runWorkflow executes a frozen EffectiveRunConfigSnapshot unchanged without silently re-resolving raw content", async () => {
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "auto1b-snapshot-run-"));
    try {
      const workbookPath = path.join(tempDir, "snapshot-test.xlsx");
      const outputDir = path.join(tempDir, "out");

      // Raw content has a resolved URL, while the frozen snapshot has an unresolved {{BASE_URL}} URL.
      // If runWorkflow honors the frozen snapshot directly (without falling back to raw content),
      // it must surface the frozen snapshot's unresolved URL error and block before launching Chromium.
      const rawContent = makeChatContent({
        testData: "Chat URL: https://raw-content-should-not-win.example.test/chat",
      });
      const frozenSnapshot: EffectiveRunConfigSnapshot = {
        snapshotVersion: 1,
        caseVersion: 1,
        capturedAt: "2026-12-22T08:00:00.000Z",
        analyzerVersion: DETERMINISTIC_ANALYZER_VERSION,
        mode: "deterministic",
        readiness: "auto_ready",
        configSource: "auto_derived",
        provenance: [],
        effectiveConversation: makeConversation({
          url: "{{BASE_URL}}/frozen-snapshot-chat",
        }),
        requiredUnavailableChecks: [],
        optionalUnavailableChecks: [],
        warnings: [],
        missingRequirements: [],
        reproducibilityNote: "Frozen snapshot test",
      };

      const selection: QaCaseSnapshot[] = [
        {
          caseId: "case-snap-1",
          key: "SNAP-001",
          version: 1,
          content: rawContent,
          effectiveConfigSnapshot: frozenSnapshot,
        },
      ];

      await writeQaWorkbook(workbookPath, selection);

      const output = await runWorkflow({
        original: workbookPath,
        outputDir,
        env: {
          ...process.env,
          QA_ALLOWED_ORIGINS: "https://raw-content-should-not-win.example.test",
        },
        validation: {
          caseValidation: new Map([[selection[0]!.key, selection[0]!.content]]),
          caseSnapshots: new Map([[selection[0]!.key, frozenSnapshot]]),
        },
      });

      const executionResults = JSON.parse(
        await fs.readFile(output.executionResults, "utf8"),
      ) as {
        cases: Array<{ testCaseId: string; disposition: string; remarks: string }>;
      };

      assert.equal(executionResults.cases.length, 1);
      assert.equal(executionResults.cases[0]?.testCaseId, "SNAP-001");
      assert.equal(executionResults.cases[0]?.disposition, "CONVERSION_BLOCKED");
      assert.match(
        executionResults.cases[0]?.remarks ?? "",
        /Select a project environment to resolve the Chat URL\./,
      );
    } finally {
      await fs.rm(tempDir, { recursive: true, force: true });
    }
  });
});
