import { createClient } from "@supabase/supabase-js";
import type { ChatCompletion } from "openai/resources/chat/completions";

export type ModelRates = {
  inputPerMillion: number;
  outputPerMillion: number;
  cachedInputPerMillion?: number;
};

export interface ExtractedUsageMetrics {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  cachedInputTokens: number;
  reasoningTokens: number;
  estimatedCostUsd: number | null;
}

export interface CreateUsageRecorderOptions {
  projectId?: string | undefined;
  activity?: "Workbook preparation" | "Automation planning" | string | undefined;
  env?: NodeJS.ProcessEnv | undefined;
}

function isValidRates(rates: unknown): rates is ModelRates {
  if (!rates || typeof rates !== "object" || Array.isArray(rates)) return false;
  const candidate = rates as ModelRates;
  return [
    candidate.inputPerMillion,
    candidate.outputPerMillion,
    candidate.cachedInputPerMillion ?? 0,
  ].every((value) => typeof value === "number" && Number.isFinite(value) && value >= 0);
}

/**
 * Resolves per-million token rates for a model name.
 * Supports exact matches first and falls back to longest-prefix matches for dated
 * OpenAI model snapshots (e.g. `gpt-6-luna-2026-09-01` -> `gpt-6-luna`).
 */
export function resolveModelRates(
  model: string,
  configuredRatesJson?: string | undefined,
): ModelRates | undefined {
  if (!configuredRatesJson) return undefined;
  const normalizedModel = model.trim().toLowerCase();
  if (!normalizedModel) return undefined;

  try {
    const parsed = JSON.parse(configuredRatesJson) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return undefined;

    if (isValidRates(parsed[model])) return parsed[model];

    let bestPrefixMatch: { keyLength: number; rates: ModelRates } | undefined;
    for (const [key, value] of Object.entries(parsed)) {
      if (!isValidRates(value)) continue;
      const normalizedKey = key.trim().toLowerCase();
      if (!normalizedKey) continue;
      if (normalizedKey === normalizedModel) return value;
      if (
        normalizedModel.startsWith(`${normalizedKey}-`)
        || normalizedModel.startsWith(`${normalizedKey}:`)
      ) {
        if (!bestPrefixMatch || normalizedKey.length > bestPrefixMatch.keyLength) {
          bestPrefixMatch = { keyLength: normalizedKey.length, rates: value };
        }
      }
    }
    return bestPrefixMatch?.rates;
  } catch {
    console.warn("Invalid QA_AI_MODEL_RATES_USD configuration. AI cost estimates are unavailable.");
    return undefined;
  }
}

export function extractUsageMetrics(
  model: string,
  usage: NonNullable<ChatCompletion["usage"]>,
  configuredRatesJson?: string | undefined,
): ExtractedUsageMetrics {
  const inputTokens = Math.max(0, Math.round(usage.prompt_tokens ?? 0));
  const outputTokens = Math.max(0, Math.round(usage.completion_tokens ?? 0));
  const totalTokens = Math.max(0, Math.round(usage.total_tokens ?? (inputTokens + outputTokens)));
  const cachedInputTokens = Math.min(
    inputTokens,
    Math.max(0, Math.round(usage.prompt_tokens_details?.cached_tokens ?? 0)),
  );
  const reasoningTokens = Math.min(
    outputTokens,
    Math.max(0, Math.round(usage.completion_tokens_details?.reasoning_tokens ?? 0)),
  );

  const rates = resolveModelRates(model, configuredRatesJson);
  const estimatedCostUsd = rates
    ? (
        (inputTokens - cachedInputTokens) * rates.inputPerMillion
        + cachedInputTokens * (rates.cachedInputPerMillion ?? rates.inputPerMillion)
        + outputTokens * rates.outputPerMillion
      ) / 1_000_000
    : null;

  return {
    inputTokens,
    outputTokens,
    totalTokens,
    cachedInputTokens,
    reasoningTokens,
    estimatedCostUsd,
  };
}

export function createUsageRecorder(
  options?: CreateUsageRecorderOptions,
): (response: ChatCompletion) => Promise<void> {
  const env = options?.env ?? process.env;
  const projectId = options?.projectId ?? env.QA_USAGE_PROJECT_ID;
  if (!projectId) return async () => {};

  const activity = options?.activity ?? env.QA_USAGE_ACTIVITY;
  const url = env.NEXT_PUBLIC_SUPABASE_URL;
  const secret = env.SUPABASE_SECRET_KEY;
  if (!url || !secret || (activity !== "Workbook preparation" && activity !== "Automation planning")) {
    throw new Error("AI usage recording is missing project or Supabase configuration.");
  }
  const supabase = createClient(url, secret, { auth: { persistSession: false, autoRefreshToken: false } });
  const ratesJson = env.QA_AI_MODEL_RATES_USD;

  return async ({ id, model, usage }) => {
    if (!usage) return;
    const metrics = extractUsageMetrics(model, usage, ratesJson);
    const baseRow = {
      response_id: id,
      project_id: projectId,
      activity,
      model,
      input_tokens: metrics.inputTokens,
      output_tokens: metrics.outputTokens,
      total_tokens: metrics.totalTokens,
      estimated_cost_usd: metrics.estimatedCostUsd,
    };

    const { error } = await supabase.from("ai_usage_events").upsert(
      {
        ...baseRow,
        cached_input_tokens: metrics.cachedInputTokens,
        reasoning_tokens: metrics.reasoningTokens,
      },
      { onConflict: "response_id", ignoreDuplicates: true },
    );

    if (error && (error.code === "42703" || error.code === "PGRST204")) {
      // Migration 20261224000001 not yet applied — retry with base columns only.
      const fallback = await supabase.from("ai_usage_events").upsert(
        baseRow,
        { onConflict: "response_id", ignoreDuplicates: true },
      );
      if (fallback.error) throw new Error(`Unable to record AI usage (${fallback.error.code}).`);
      return;
    }

    if (error) throw new Error(`Unable to record AI usage (${error.code}).`);
  };
}
