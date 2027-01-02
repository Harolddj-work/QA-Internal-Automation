import { z } from "zod";

const IDENTITY_ALIAS_REGEX = /^[a-zA-Z][a-zA-Z0-9_-]{0,47}$/;
const FORBIDDEN_IDENTITY_WORDS =
  /password|passwd|secret|credential|token|cookie|session|authorization|apikey|api_key|bearer/i;

export const IdentityAliasSchema = z
  .string()
  .trim()
  .regex(IDENTITY_ALIAS_REGEX, "Identity alias must start with a letter and use letters, digits, hyphens, or underscores (max 48 chars).")
  .refine((val) => !FORBIDDEN_IDENTITY_WORDS.test(val), "Identity alias must not contain credential-related terms.");

const ObserverLocatorSchema = z.strictObject({
  strategy: z.enum(["css", "role", "text", "label"]),
  value: z.string().trim().min(1).max(300),
  name: z.string().trim().min(1).max(200).optional(),
  exact: z.boolean().optional(),
  scope: z.string().trim().min(1).max(300).optional(),
});

const ObserverCheckSchema = z.strictObject({
  url: z
    .string()
    .trim()
    .min(1)
    .max(1000)
    .refine((raw) => {
      try {
        const parsed = new URL(raw);
        return (parsed.protocol === "https:" || parsed.protocol === "http:") && !parsed.username && !parsed.password;
      } catch {
        return false;
      }
    }, "Observer check URL must be an HTTP(S) URL without embedded credentials."),
  locator: ObserverLocatorSchema,
  expect: z.enum(["absent", "visible"]),
  /** CSS selector proving the observer's workspace is authenticated and loaded before evaluating absence. */
  workspaceReadySelector: z.string().trim().min(1).max(300),
});

export const CaseIdentityConfigSchema = z
  .strictObject({
    primary: IdentityAliasSchema.optional(),
    observer: IdentityAliasSchema.optional(),
    domain: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])$/, "Domain must be a valid hostname.")
      .optional(),
    observerCheck: ObserverCheckSchema.optional(),
  })
  .refine(
    (cfg) => !(cfg.primary && cfg.observer && cfg.primary.toLowerCase() === cfg.observer.toLowerCase()),
    "Primary and observer identities must be distinct authorized accounts.",
  )
  .refine(
    (cfg) => !cfg.observerCheck || Boolean(cfg.observer),
    "An observer visibility check requires an explicit observer identity alias.",
  );

export type CaseIdentityConfig = z.infer<typeof CaseIdentityConfigSchema>;
export type ObserverCheckConfig = z.infer<typeof ObserverCheckSchema>;

export function normalizeIdentityAlias(alias?: string | null): string {
  const trimmed = alias?.trim().toLowerCase();
  return trimmed && trimmed.length > 0 ? trimmed : "default";
}

export function parseIdentityConfig(value: unknown): CaseIdentityConfig {
  const result = CaseIdentityConfigSchema.safeParse(value);
  if (!result.success) {
    const issue = result.error.issues[0];
    throw new Error(
      `Invalid identity configuration${issue?.path.length ? ` at ${issue.path.join(".")}` : ""}: ${issue?.message ?? "check aliases and observer settings."}`,
    );
  }
  return result.data;
}

export interface IdentitySessionDescriptor {
  alias: string;
  storageStatePath: string;
  domain?: string;
  userId?: string;
  projectId?: string;
  environmentId?: string | null;
}

export type IdentityResolutionResult =
  | { ok: true; alias: string; storageStatePath: string }
  | { ok: false; alias: string; code: "MISSING_IDENTITY" | "DOMAIN_MISMATCH" | "SCOPE_MISMATCH"; reason: string };

/**
 * Resolves the authorized storageState for a requested identity alias.
 * Fails closed when an explicit non-default alias is missing, domain-mismatched,
 * or out of scope — never silently substitutes another identity.
 */
export function resolveAuthorizedIdentityState(params: {
  requestedAlias?: string | null | undefined;
  expectedDomain?: string | null | undefined;
  expectedUserId?: string | null | undefined;
  expectedProjectId?: string | null | undefined;
  expectedEnvironmentId?: string | null | undefined;
  identityStates?: Readonly<Record<string, IdentitySessionDescriptor | string | undefined>> | undefined;
  defaultStorageState?: string | undefined;
}): IdentityResolutionResult {
  const alias = normalizeIdentityAlias(params.requestedAlias);
  const rawEntry = params.identityStates?.[alias];

  if (rawEntry === undefined) {
    if (alias === "default" && params.defaultStorageState) {
      return { ok: true, alias: "default", storageStatePath: params.defaultStorageState };
    }
    return {
      ok: false,
      alias,
      code: "MISSING_IDENTITY",
      reason: `Authentication Required: Authorized identity "${alias}" is not connected or has no active session. Connect "${alias}" in Connections before running.`,
    };
  }

  if (typeof rawEntry === "string") {
    if (!rawEntry.trim()) {
      return {
        ok: false,
        alias,
        code: "MISSING_IDENTITY",
        reason: `Authentication Required: Authorized identity "${alias}" has an empty session path.`,
      };
    }
    return { ok: true, alias, storageStatePath: rawEntry };
  }

  if (!rawEntry.storageStatePath.trim()) {
    return {
      ok: false,
      alias,
      code: "MISSING_IDENTITY",
      reason: `Authentication Required: Authorized identity "${alias}" has no materialized session file.`,
    };
  }

  if (
    params.expectedDomain
    && rawEntry.domain
    && rawEntry.domain.trim().toLowerCase() !== params.expectedDomain.trim().toLowerCase()
  ) {
    return {
      ok: false,
      alias,
      code: "DOMAIN_MISMATCH",
      reason: `Identity "${alias}" is bound to "${rawEntry.domain}" and cannot be used for "${params.expectedDomain}".`,
    };
  }

  if (params.expectedUserId && rawEntry.userId && rawEntry.userId !== params.expectedUserId) {
    return {
      ok: false,
      alias,
      code: "SCOPE_MISMATCH",
      reason: `Identity "${alias}" belongs to a different user and cannot be reused.`,
    };
  }

  if (params.expectedProjectId && rawEntry.projectId && rawEntry.projectId !== params.expectedProjectId) {
    return {
      ok: false,
      alias,
      code: "SCOPE_MISMATCH",
      reason: `Identity "${alias}" is scoped to a different project and cannot be reused.`,
    };
  }

  if (
    params.expectedEnvironmentId !== undefined
    && rawEntry.environmentId !== undefined
    && rawEntry.environmentId !== params.expectedEnvironmentId
  ) {
    return {
      ok: false,
      alias,
      code: "SCOPE_MISMATCH",
      reason: `Identity "${alias}" is scoped to a different environment and cannot be reused.`,
    };
  }

  return { ok: true, alias, storageStatePath: rawEntry.storageStatePath };
}
