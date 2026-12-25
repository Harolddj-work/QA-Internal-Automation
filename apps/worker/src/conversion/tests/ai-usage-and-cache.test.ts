import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import {
  buildJsonCompletionParams,
  isReasoningFamilyModel,
  resolveReasoningEffort,
} from "../ai/model-params.ts";
import {
  clearAiPlanMemoryCache,
  computeAiCacheKey,
  readAiPlanCache,
  writeAiPlanCache,
} from "../ai/plan-cache.ts";
import { extractUsageMetrics, resolveModelRates } from "../ai/usage.ts";

describe("AI usage recorder helpers", () => {
  it("resolves exact and dated-snapshot prefix model rates", () => {
    const ratesJson = JSON.stringify({
      "gpt-6-luna": { inputPerMillion: 0.1, outputPerMillion: 0.5, cachedInputPerMillion: 0.01 },
      "gpt-6": { inputPerMillion: 1.0, outputPerMillion: 4.0 },
    });

    const exact = resolveModelRates("gpt-6-luna", ratesJson);
    assert.deepEqual(exact, { inputPerMillion: 0.1, outputPerMillion: 0.5, cachedInputPerMillion: 0.01 });

    // Dated OpenAI snapshot should match longest prefix `gpt-6-luna`, not shorter `gpt-6`
    const snapshot = resolveModelRates("gpt-6-luna-2026-09-01", ratesJson);
    assert.deepEqual(snapshot, { inputPerMillion: 0.1, outputPerMillion: 0.5, cachedInputPerMillion: 0.01 });

    // Unrelated model returns undefined
    assert.equal(resolveModelRates("gpt-4o-mini", ratesJson), undefined);
  });

  it("extracts cached input tokens, reasoning tokens, and discounted cost", () => {
    const ratesJson = JSON.stringify({
      "gpt-6-luna": { inputPerMillion: 0.1, outputPerMillion: 0.5, cachedInputPerMillion: 0.01 },
    });

    const metrics = extractUsageMetrics(
      "gpt-6-luna-2026-09-01",
      {
        prompt_tokens: 2000,
        completion_tokens: 1500,
        total_tokens: 3500,
        prompt_tokens_details: { cached_tokens: 1200 },
        completion_tokens_details: { reasoning_tokens: 1300 },
      },
      ratesJson,
    );

    assert.equal(metrics.inputTokens, 2000);
    assert.equal(metrics.outputTokens, 1500);
    assert.equal(metrics.totalTokens, 3500);
    assert.equal(metrics.cachedInputTokens, 1200);
    assert.equal(metrics.reasoningTokens, 1300);
    // (800 * 0.1 + 1200 * 0.01 + 1500 * 0.5) / 1_000_000 = (80 + 12 + 750) / 1_000_000 = 0.000842
    assert.ok(metrics.estimatedCostUsd !== null);
    assert.ok(Math.abs(metrics.estimatedCostUsd - 0.000842) < 1e-9);
  });
});

describe("OpenAI reasoning model parameter helper", () => {
  it("bounds reasoning effort and omits temperature for reasoning-family models", () => {
    assert.equal(isReasoningFamilyModel("gpt-6-luna"), true);
    assert.equal(isReasoningFamilyModel("o3-mini"), true);
    assert.equal(isReasoningFamilyModel("gpt-4o-mini"), false);

    const reasoningParams = buildJsonCompletionParams({
      model: "gpt-6-luna",
      messages: [{ role: "user", content: "{}" }],
      maxCompletionTokens: 1200,
      env: {},
    }) as unknown as Record<string, unknown>;
    assert.equal(reasoningParams.temperature, undefined);
    assert.equal(reasoningParams.reasoning_effort, "low");
    assert.equal(reasoningParams.max_completion_tokens, 1200);

    const standardParams = buildJsonCompletionParams({
      model: "gpt-4o-mini",
      messages: [{ role: "user", content: "{}" }],
      maxCompletionTokens: 1200,
      env: {},
    }) as unknown as Record<string, unknown>;
    assert.equal(standardParams.temperature, 0);
    assert.equal(standardParams.reasoning_effort, undefined);
    assert.equal(standardParams.max_completion_tokens, 1200);

    assert.equal(resolveReasoningEffort({ QA_AI_REASONING_EFFORT: "minimal" }), "minimal");
    assert.equal(resolveReasoningEffort({ QA_AI_REASONING_EFFORT: "off" }), undefined);
  });
});

describe("Persistent AI plan cache", () => {
  it("produces deterministic keys regardless of property order and persists across memory clears", async () => {
    const cacheDir = await fs.mkdtemp(path.join(os.tmpdir(), "qa-ai-cache-test-"));
    try {
      const env: NodeJS.ProcessEnv = { QA_AI_CACHE_DIR: cacheDir };
      const keyA = computeAiCacheKey({ b: 2, a: 1, nested: { y: "y", x: "x" } });
      const keyB = computeAiCacheKey({ nested: { x: "x", y: "y" }, a: 1, b: 2 });
      assert.equal(keyA, keyB);

      const samplePlan = { actions: [{ type: "navigate", url: "https://example.test" }], assertions: [] };
      await writeAiPlanCache({
        cacheKey: keyA,
        kind: "planner",
        model: "gpt-6-luna",
        promptVersion: "planner.v2",
        payload: samplePlan,
        env,
      });

      // Simulate server restart / re-upload by clearing in-memory LRU cache
      clearAiPlanMemoryCache();

      const loaded = await readAiPlanCache<typeof samplePlan>({
        cacheKey: keyA,
        kind: "planner",
        env,
      });
      assert.deepEqual(loaded, samplePlan);

      // Respects QA_AI_PLAN_CACHE=off
      const disabled = await readAiPlanCache<typeof samplePlan>({
        cacheKey: keyA,
        kind: "planner",
        env: { ...env, QA_AI_PLAN_CACHE: "off" },
      });
      assert.equal(disabled, null);
    } finally {
      await fs.rm(cacheDir, { recursive: true, force: true });
    }
  });
});
