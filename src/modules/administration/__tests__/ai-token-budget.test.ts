import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DEFAULT_OVERALL_TOKEN_LIMIT,
  DEFAULT_PROJECT_TOKEN_THRESHOLD,
  DEFAULT_WARNING_PERCENT,
  evaluateTokenBudget,
  readAiTokenBudgetConfig,
  resolveProjectTokenThreshold,
} from "../services/ai-token-budget.ts";

describe("ai-token-budget", () => {
  it("reads defaults when env variables are unset and parses custom env values", () => {
    const defaults = readAiTokenBudgetConfig({});
    assert.equal(defaults.overallTokenLimit, DEFAULT_OVERALL_TOKEN_LIMIT);
    assert.equal(defaults.defaultProjectThreshold, DEFAULT_PROJECT_TOKEN_THRESHOLD);
    assert.equal(defaults.warningPercent, DEFAULT_WARNING_PERCENT);
    assert.deepEqual(defaults.projectThresholds, {});

    const custom = readAiTokenBudgetConfig({
      QA_AI_TOKEN_LIMIT: "10,000,000",
      QA_AI_PROJECT_TOKEN_THRESHOLD: "2500000",
      QA_AI_WARNING_PERCENT: "75",
      QA_AI_PROJECT_THRESHOLDS_JSON: '{"proj-1": 500000, "proj-2": -5}',
    });
    assert.equal(custom.overallTokenLimit, 10_000_000);
    assert.equal(custom.defaultProjectThreshold, 2_500_000);
    assert.equal(custom.warningPercent, 75);
    assert.deepEqual(custom.projectThresholds, { "proj-1": 500_000 });
  });

  it("computes used, remaining, overBy, and soft warning/exceeded statuses without blocking", () => {
    const ok = evaluateTokenBudget(250_000, 1_000_000, 80);
    assert.equal(ok.used, 250_000);
    assert.equal(ok.remaining, 750_000);
    assert.equal(ok.overBy, 0);
    assert.equal(ok.percentUsed, 25);
    assert.equal(ok.status, "ok");

    const warn = evaluateTokenBudget(850_000, 1_000_000, 80);
    assert.equal(warn.remaining, 150_000);
    assert.equal(warn.overBy, 0);
    assert.equal(warn.status, "warning");

    const exceeded = evaluateTokenBudget(1_250_000, 1_000_000, 80);
    assert.equal(exceeded.remaining, 0);
    assert.equal(exceeded.overBy, 250_000);
    assert.equal(exceeded.percentUsed, 125);
    assert.equal(exceeded.barPercent, 100);
    assert.equal(exceeded.status, "exceeded");
  });

  it("resolves per-project thresholds with UI override > env map > default priority", () => {
    const config = {
      defaultProjectThreshold: 1_000_000,
      projectThresholds: { "proj-a": 600_000 },
    };
    assert.equal(resolveProjectTokenThreshold("proj-a", config, { "proj-a": 750_000 }), 750_000);
    assert.equal(resolveProjectTokenThreshold("proj-a", config), 600_000);
    assert.equal(resolveProjectTokenThreshold("proj-b", config), 1_000_000);
  });
});
