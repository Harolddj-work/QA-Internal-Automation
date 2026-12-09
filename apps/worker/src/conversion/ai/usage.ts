import { createClient } from "@supabase/supabase-js";
import type { ChatCompletion } from "openai/resources/chat/completions";

type ModelRates = {
  inputPerMillion: number;
  outputPerMillion: number;
  cachedInputPerMillion?: number;
};

function getModelRates(model: string): ModelRates | undefined {
  const configured = process.env.QA_AI_MODEL_RATES_USD;
  if (!configured) return undefined;
  try {
    const rates = (JSON.parse(configured) as Record<string, ModelRates>)[model];
    if (rates && [rates.inputPerMillion, rates.outputPerMillion, rates.cachedInputPerMillion ?? 0]
      .every((value) => Number.isFinite(value) && value >= 0)) return rates;
  } catch {
    console.warn("Invalid QA_AI_MODEL_RATES_USD configuration. AI cost estimates are unavailable.");
  }
  return undefined;
}

export function createUsageRecorder(): (response: ChatCompletion) => Promise<void> {
  const projectId = process.env.QA_USAGE_PROJECT_ID;
  if (!projectId) return async () => {};

  const activity = process.env.QA_USAGE_ACTIVITY;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const secret = process.env.SUPABASE_SECRET_KEY;
  if (!url || !secret || (activity !== "Workbook preparation" && activity !== "Automation planning")) {
    throw new Error("AI usage recording is missing project or Supabase configuration.");
  }
  const supabase = createClient(url, secret, { auth: { persistSession: false, autoRefreshToken: false } });

  return async ({ id, model, usage }) => {
    if (!usage) return;
    const rates = getModelRates(model);
    const cached = Math.min(usage.prompt_tokens, usage.prompt_tokens_details?.cached_tokens ?? 0);
    const estimate = rates ? (
      (usage.prompt_tokens - cached) * rates.inputPerMillion
      + cached * (rates.cachedInputPerMillion ?? rates.inputPerMillion)
      + usage.completion_tokens * rates.outputPerMillion
    ) / 1_000_000 : null;

    const { error } = await supabase.from("ai_usage_events").upsert({
      response_id: id,
      project_id: projectId,
      activity,
      model,
      input_tokens: usage.prompt_tokens,
      output_tokens: usage.completion_tokens,
      total_tokens: usage.total_tokens,
      estimated_cost_usd: estimate,
    }, { onConflict: "response_id", ignoreDuplicates: true });
    if (error) throw new Error(`Unable to record AI usage (${error.code}).`);
  };
}
