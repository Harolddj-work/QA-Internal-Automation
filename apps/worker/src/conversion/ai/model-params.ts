import type OpenAI from "openai";
import type {
  ChatCompletion,
  ChatCompletionCreateParamsNonStreaming,
  ChatCompletionMessageParam,
} from "openai/resources/chat/completions";

export type ReasoningEffortLevel = "minimal" | "low" | "medium" | "high";

const VALID_REASONING_EFFORTS = new Set<string>(["minimal", "low", "medium", "high"]);

/**
 * Reasoning / o-series and GPT-5/GPT-6 family models reject explicit `temperature=0`
 * and consume hidden reasoning tokens unless `reasoning_effort` is bounded.
 */
export function isReasoningFamilyModel(model: string): boolean {
  const normalized = model.trim().toLowerCase();
  return /^(?:o[1-9]|gpt-5|gpt-6)/i.test(normalized);
}

export function resolveReasoningEffort(
  env: NodeJS.ProcessEnv = process.env,
  fallback: ReasoningEffortLevel = "low",
): ReasoningEffortLevel | undefined {
  const raw = env.QA_AI_REASONING_EFFORT?.trim().toLowerCase();
  if (!raw) return fallback;
  if (raw === "off" || raw === "none" || raw === "default") return undefined;
  if (VALID_REASONING_EFFORTS.has(raw)) return raw as ReasoningEffortLevel;
  return fallback;
}

export interface BuildJsonCompletionParamsInput {
  model: string;
  messages: ChatCompletionMessageParam[];
  maxCompletionTokens: number;
  defaultReasoningEffort?: ReasoningEffortLevel | undefined;
  env?: NodeJS.ProcessEnv | undefined;
}

export function buildJsonCompletionParams(
  input: BuildJsonCompletionParamsInput,
): ChatCompletionCreateParamsNonStreaming {
  const env = input.env ?? process.env;
  const base: ChatCompletionCreateParamsNonStreaming = {
    model: input.model,
    response_format: { type: "json_object" },
    messages: input.messages,
    max_completion_tokens: input.maxCompletionTokens,
  };

  if (isReasoningFamilyModel(input.model)) {
    const effort = resolveReasoningEffort(env, input.defaultReasoningEffort ?? "low");
    if (effort) {
      // OpenAI SDK v7 supports reasoning_effort on ChatCompletionCreateParamsNonStreaming.
      (base as ChatCompletionCreateParamsNonStreaming & { reasoning_effort?: string }).reasoning_effort = effort;
    }
    return base;
  }

  return {
    ...base,
    temperature: 0,
  };
}

/**
 * Executes a JSON chat completion with automatic parameter downgrade if the target
 * model endpoint rejects `reasoning_effort`, `temperature`, or `max_completion_tokens`.
 */
export async function createJsonChatCompletion(
  client: OpenAI,
  input: BuildJsonCompletionParamsInput,
  requestOptions?: { signal?: AbortSignal | undefined } | undefined,
): Promise<ChatCompletion> {
  const params = buildJsonCompletionParams(input);
  const callOptions = requestOptions?.signal ? { signal: requestOptions.signal } : undefined;

  try {
    return await client.chat.completions.create(params, callOptions);
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    const status = (error as { status?: unknown })?.status;
    const isParamRejection =
      status === 400
      || /reasoning_effort|temperature|max_completion_tokens|unsupported.*parameter|unknown parameter/i.test(message);
    if (!isParamRejection) {
      throw error;
    }

    const fallback: ChatCompletionCreateParamsNonStreaming = {
      model: input.model,
      response_format: { type: "json_object" },
      messages: input.messages,
    };
    if (!/max_completion_tokens/i.test(message)) {
      fallback.max_completion_tokens = input.maxCompletionTokens;
    }
    if (
      !isReasoningFamilyModel(input.model)
      && !/temperature/i.test(message)
      && params.temperature !== undefined
    ) {
      fallback.temperature = params.temperature;
    }
    return await client.chat.completions.create(fallback, callOptions);
  }
}
