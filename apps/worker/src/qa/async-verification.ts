import { z } from "zod";

export const asyncVerificationSources = [
  "zendesk_ticket",
  "zendesk_classification",
  "event_feed",
  "custom_adapter",
] as const;
export type AsyncVerificationSource = (typeof asyncVerificationSources)[number];

export const asyncApprovedFields = [
  "status",
  "topic",
  "intent",
  "priority",
  "group_id",
  "brand_id",
  "tags",
  "record_exists",
  "workflow_state",
  "assigned_topic",
  "custom_field",
] as const;
export type AsyncApprovedField = (typeof asyncApprovedFields)[number];

export const asyncMissingDataPolicies = [
  "retry_until_timeout",
  "fail_fast",
  "blocked",
] as const;
export type AsyncMissingDataPolicy = (typeof asyncMissingDataPolicies)[number];

const SAFE_IDENTIFIER = /^[a-zA-Z][a-zA-Z0-9_.:-]{0,79}$/;
const FORBIDDEN_SECRET_TERMS =
  /password|passwd|secret|credential|token|cookie|session|authorization|apikey|api_key|bearer/i;

const safeIdentifier = (label: string) =>
  z
    .string()
    .trim()
    .regex(SAFE_IDENTIFIER, `${label} must be a valid identifier (max 80 chars).`)
    .refine((v) => !FORBIDDEN_SECRET_TERMS.test(v), `${label} must not reference credentials or secrets.`);

const stateList = z
  .array(z.string().trim().min(1).max(80))
  .max(10)
  .optional();

export const CaseAsyncVerificationConfigSchema = z
  .strictObject({
    source: z.enum(asyncVerificationSources),
    target: safeIdentifier("Verification target"),
    expectedField: z.enum(asyncApprovedFields),
    expectedState: z.string().trim().min(1, "Expected state is required.").max(160),
    match: z.enum(["exact", "contains"]).default("exact"),
    correlationInput: safeIdentifier("Correlation input").optional(),
    pollIntervalMs: z.number().int().min(100).max(30_000).default(2_000),
    maxWaitMs: z.number().int().min(500).max(120_000).default(30_000),
    maxAttempts: z.number().int().min(1).max(60).default(15),
    terminalSuccessStates: stateList,
    terminalFailureStates: stateList,
    pendingStates: stateList,
    missingDataPolicy: z.enum(asyncMissingDataPolicies).default("retry_until_timeout"),
    publishOutputAs: safeIdentifier("Published output name").optional(),
  })
  .refine(
    (cfg) => cfg.pollIntervalMs <= cfg.maxWaitMs,
    "pollIntervalMs cannot exceed maxWaitMs.",
  );

export type CaseAsyncVerificationConfig = z.infer<typeof CaseAsyncVerificationConfigSchema>;
export type CaseAsyncVerificationInput = z.input<typeof CaseAsyncVerificationConfigSchema>;

export function parseAsyncVerificationConfig(value: unknown): CaseAsyncVerificationConfig {
  const parsed = CaseAsyncVerificationConfigSchema.safeParse(value);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new Error(
      `Invalid async verification configuration${issue?.path.length ? ` at ${issue.path.join(".")}` : ""}: ${issue?.message ?? "check source, target, expectedState, and polling limits."}`,
    );
  }
  return parsed.data;
}
