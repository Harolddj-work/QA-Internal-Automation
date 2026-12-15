import "server-only";

import { getSupabaseServerConfig } from "@/config/env";
import { createSupabaseAdminClient } from "@/infrastructure/supabase/admin";
import {
  collectVaultTokenIdsFromFields,
  extractCredentialsFromText,
  hydrateVaultTokensInText,
  type ExtractedCredential,
} from "./qa-credentials";
import { decryptCaseCredential, encryptCaseCredential } from "./qa-credential-crypto";
import type { QaCaseContent } from "../../modules/reviews/services/qa-workflow";

const CREDENTIAL_FIELDS = [
  "title",
  "precondition",
  "testData",
  "steps",
  "expected",
  "loginGroup",
  "skipReason",
] as const;

export interface VaultedCredentialRecord {
  token: string;
  label: string;
  value: string;
}

function getVaultMasterSecret(): string {
  const dedicated = process.env.QA_CREDENTIAL_ENCRYPTION_KEY?.trim();
  if (dedicated && dedicated.length >= 16) return dedicated;
  return getSupabaseServerConfig().secretKey;
}

function buildAad(projectId: string, token: string): string {
  return `qa-case-credential:${projectId}:${token.toLowerCase()}`;
}

function isMissingTableError(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  return (
    error.code === "42P01"
    || error.code === "PGRST205"
    || /qa_case_credentials/i.test(error.message ?? "") && /does not exist|schema cache/i.test(error.message ?? "")
  );
}

/**
 * Extracts all inline credentials from a case content object, replacing them
 * with `{{VAULT_CRED_<hex>}}` placeholders so plaintext never touches
 * `qa_case_versions` or `qa_cases`.
 */
export function extractCredentialsFromCaseContent<T extends Record<string, unknown>>(
  rawContent: T,
): { sanitized: T; extracted: ExtractedCredential[] } {
  const sanitized: Record<string, unknown> = { ...rawContent };
  const extracted: ExtractedCredential[] = [];

  for (const field of CREDENTIAL_FIELDS) {
    const value = sanitized[field];
    if (typeof value !== "string" || !value) continue;
    const result = extractCredentialsFromText(value);
    sanitized[field] = result.text;
    if (result.extracted.length > 0) {
      extracted.push(...result.extracted);
    }
  }

  return { sanitized: sanitized as T, extracted };
}

/**
 * Encrypts and stores extracted credentials into the separate
 * `public.qa_case_credentials` table using AES-256-GCM.
 */
export async function storeVaultCredentials(input: {
  projectId: string;
  caseId?: string | null;
  userId: string;
  credentials: readonly ExtractedCredential[];
}): Promise<void> {
  if (input.credentials.length === 0) return;

  const masterSecret = getVaultMasterSecret();
  const rows = input.credentials.map((cred) => ({
    project_id: input.projectId,
    case_id: input.caseId ?? null,
    token: cred.token.toLowerCase(),
    label: cred.label,
    encrypted_value: encryptCaseCredential(
      cred.value,
      masterSecret,
      buildAad(input.projectId, cred.token),
    ),
    created_by: input.userId,
  }));

  const admin = createSupabaseAdminClient();
  const { error } = await admin
    .from("qa_case_credentials")
    .upsert(rows, { onConflict: "token" });

  if (error) {
    if (isMissingTableError(error)) {
      throw new Error(
        "The encrypted credentials table (qa_case_credentials) is not installed in Supabase yet. Apply migration 20261211000001_qa_case_credentials.sql and try again.",
      );
    }
    throw new Error("Unable to store encrypted test-case credentials.");
  }
}

/**
 * Associates stored credential tokens with their saved `case_id` after
 * `qa_save_case` or `qa_import_cases` commits so deleting a case cascades.
 */
export async function linkVaultCredentialsToCase(
  projectId: string,
  caseId: string,
  tokens: readonly string[],
): Promise<void> {
  if (tokens.length === 0) return;
  const admin = createSupabaseAdminClient();
  await admin
    .from("qa_case_credentials")
    .update({ case_id: caseId, updated_at: new Date().toISOString() })
    .eq("project_id", projectId)
    .in("token", tokens.map((t) => t.toLowerCase()));
}

/**
 * Deletes newly inserted tokens if the subsequent `qa_save_case` / `qa_import_cases`
 * RPC fails, preventing orphan credential rows.
 */
export async function rollbackVaultCredentials(
  projectId: string,
  tokens: readonly string[],
): Promise<void> {
  if (tokens.length === 0) return;
  const admin = createSupabaseAdminClient();
  await admin
    .from("qa_case_credentials")
    .delete()
    .eq("project_id", projectId)
    .in("token", tokens.map((t) => t.toLowerCase()));
}

/**
 * Fetches and decrypts the requested vault tokens belonging strictly to
 * `projectId`.
 */
export async function fetchDecryptedCredentials(
  projectId: string,
  tokens: readonly string[],
): Promise<Map<string, VaultedCredentialRecord>> {
  const uniqueTokens = Array.from(
    new Set(tokens.map((t) => t.trim().toLowerCase()).filter((t) => /^[a-f0-9]{12,36}$/.test(t))),
  );
  const result = new Map<string, VaultedCredentialRecord>();
  if (uniqueTokens.length === 0) return result;

  const admin = createSupabaseAdminClient();
  const { data, error } = await admin
    .from("qa_case_credentials")
    .select("token, label, encrypted_value")
    .eq("project_id", projectId)
    .in("token", uniqueTokens);

  if (error) {
    if (isMissingTableError(error)) {
      return result;
    }
    throw new Error("Unable to load encrypted test-case credentials.");
  }

  const masterSecret = getVaultMasterSecret();
  for (const row of data ?? []) {
    const token = String(row.token).toLowerCase();
    const decrypted = decryptCaseCredential(
      String(row.encrypted_value),
      masterSecret,
      buildAad(projectId, token),
    );
    result.set(token, {
      token,
      label: typeof row.label === "string" ? row.label : "credential",
      value: decrypted,
    });
  }

  return result;
}

/**
 * Hydrates `{{VAULT_CRED_*}}` placeholders in a list of cases in memory for
 * server-side preparation or Playwright execution. Also returns the list of
 * decrypted secret strings so downstream logs/results can be scrubbed.
 */
export async function hydrateCaseContentsWithVault<
  T extends { content: QaCaseContent },
>(
  projectId: string,
  items: readonly T[],
): Promise<{ items: T[]; secretValues: string[] }> {
  const allTokens = new Set<string>();
  for (const item of items) {
    for (const token of collectVaultTokenIdsFromFields(item.content as unknown as Record<string, unknown>)) {
      allTokens.add(token);
    }
  }
  if (allTokens.size === 0) {
    return { items: [...items], secretValues: [] };
  }

  const decryptedRecords = await fetchDecryptedCredentials(projectId, Array.from(allTokens));
  const decryptedMap = new Map<string, string>();
  const secretValues: string[] = [];
  for (const [token, record] of decryptedRecords) {
    decryptedMap.set(token, record.value);
    if (record.value) secretValues.push(record.value);
  }

  const hydrated = items.map((item) => {
    const content = item.content;
    const nextContent: QaCaseContent = {
      ...content,
      title: hydrateVaultTokensInText(content.title, decryptedMap),
      precondition: hydrateVaultTokensInText(content.precondition, decryptedMap),
      testData: hydrateVaultTokensInText(content.testData, decryptedMap),
      steps: hydrateVaultTokensInText(content.steps, decryptedMap),
      expected: hydrateVaultTokensInText(content.expected, decryptedMap),
      ...(content.loginGroup !== undefined
        ? { loginGroup: hydrateVaultTokensInText(content.loginGroup, decryptedMap) }
        : {}),
      ...(content.skipReason !== undefined
        ? { skipReason: hydrateVaultTokensInText(content.skipReason, decryptedMap) }
        : {}),
    };
    return { ...item, content: nextContent };
  });

  return { items: hydrated, secretValues };
}
