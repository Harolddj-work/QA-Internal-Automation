import { z } from "zod";

export const mutationModes = [
  "read_only",
  "create",
  "update",
  "configure",
  "publish",
  "delete",
] as const;
export type MutationMode = (typeof mutationModes)[number];

export const cleanupPolicies = [
  "none",
  "immediate",
  "defer_until_dependents_complete",
  "restore_original",
] as const;
export type CleanupPolicy = (typeof cleanupPolicies)[number];

const SAFE_TOKEN_REGEX = /^[a-zA-Z][a-zA-Z0-9_-]{0,47}$/;
const FORBIDDEN_MUTATION_WORDS =
  /password|passwd|secret|credential|token|cookie|session|authorization|apikey|api_key|bearer|drop_table|truncate/i;

export const CaseMutationConfigSchema = z
  .strictObject({
    mode: z.enum(mutationModes),
    resourceType: z
      .string()
      .trim()
      .regex(SAFE_TOKEN_REGEX, "Resource type must start with a letter and use letters, digits, hyphens, or underscores.")
      .refine((v) => !FORBIDDEN_MUTATION_WORDS.test(v), "Resource type contains a forbidden term.")
      .optional(),
    uniqueNamePrefix: z
      .string()
      .trim()
      .regex(SAFE_TOKEN_REGEX, "Unique name prefix must start with a letter and use letters, digits, hyphens, or underscores.")
      .refine((v) => !FORBIDDEN_MUTATION_WORDS.test(v), "Unique name prefix contains a forbidden term.")
      .optional(),
    requiresOwnershipVerification: z.boolean().optional(),
    reconcileOnUncertainOutcome: z.boolean().optional(),
    cleanup: z
      .strictObject({
        policy: z.enum(cleanupPolicies),
        verifyRestoration: z.boolean().optional(),
      })
      .optional(),
  })
  .refine(
    (cfg) => cfg.mode === "read_only" || Boolean(cfg.resourceType),
    "Mutating cases must declare a resourceType.",
  )
  .refine(
    (cfg) => !(cfg.mode === "configure" && cfg.cleanup?.policy === "restore_original" && cfg.cleanup.verifyRestoration === false),
    "Configuration restoration must verify the restored state.",
  );

export type CaseMutationConfig = z.infer<typeof CaseMutationConfigSchema>;

export function isMutatingMode(mode?: MutationMode | null): boolean {
  return Boolean(mode && mode !== "read_only");
}

export function parseMutationConfig(value: unknown): CaseMutationConfig {
  const result = CaseMutationConfigSchema.safeParse(value);
  if (!result.success) {
    const issue = result.error.issues[0];
    throw new Error(
      `Invalid mutation configuration${issue?.path.length ? ` at ${issue.path.join(".")}` : ""}: ${issue?.message ?? "check mutation mode, resourceType, and cleanup policy."}`,
    );
  }
  return result.data;
}
