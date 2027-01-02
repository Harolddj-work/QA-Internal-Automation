import { jsonError } from "@/infrastructure/http/api-response";
import { createSupabaseAdminClient } from "@/infrastructure/supabase/admin";
import type { ApiAuthGuardResult } from "@/infrastructure/supabase/require-api-user";
import { credentialReviewMarker } from "@/infrastructure/security/qa-credentials";
import { rollbackVaultCredentials } from "@/infrastructure/security/qa-credential-vault";
import type { LibraryCase } from "@/shared/qa/qa-workflow";

export type AuthenticatedApiContext = Extract<ApiAuthGuardResult, { ok: true }>;

export interface ProjectQaContext {
  auth: AuthenticatedApiContext;
  projectId: string;
  signal: AbortSignal;
}

export const projectQaProblem = (error: string, status = 400): Response =>
  jsonError(error, status);

export function isPromotableImportedDraft(item: LibraryCase): boolean {
  if (!item.content.draft) return false;
  if (!item.content.sourceFile?.trim()) return false;
  if (!item.content.steps.trim() || !item.content.expected.trim()) return false;
  const fields = [
    item.content.title,
    item.content.precondition,
    item.content.testData,
    item.content.steps,
    item.content.expected,
    item.content.loginGroup ?? "",
    item.content.skipReason ?? "",
  ];
  return !fields.some((field) => field.includes(credentialReviewMarker));
}

export async function promoteReadyImportedDrafts(cases: readonly LibraryCase[]): Promise<void> {
  const candidates = cases.filter(isPromotableImportedDraft);
  if (candidates.length === 0) return;
  const admin = createSupabaseAdminClient();
  await Promise.all(
    candidates.map(async (item) => {
      await admin
        .from("qa_case_versions")
        .update({ content: { ...item.content, draft: false } })
        .eq("case_id", item.id)
        .eq("version", item.current_version);
    }),
  );
}

export interface RpcErrorLike {
  code?: string;
  message: string;
}

export function mapProjectQaRpcError(
  rpc: string,
  args: Record<string, unknown>,
  error: RpcErrorLike,
): Response {
  if (rpc === "qa_restore_case" && (error.code === "PGRST202" || error.code === "42883")) {
    return projectQaProblem(
      "This database is missing Unretire. Apply 20261210000003_project_review.sql in the Supabase project used by the workbench.",
      503,
    );
  }
  if (rpc === "qa_retire_cases" && (error.code === "PGRST202" || error.code === "42883")) {
    return projectQaProblem(
      "Apply the bulk case retirement migration before retiring multiple cases.",
      503,
    );
  }
  if (rpc === "qa_apply_template_to_case" && (error.code === "PGRST202" || error.code === "42883")) {
    return projectQaProblem(
      "Apply Supabase migration 20261217000001_apply_templates_to_existing_cases.sql before applying a template to an existing case.",
      503,
    );
  }
  if (rpc === "qa_save_case_from_template" && (error.code === "PGRST202" || error.code === "42883")) {
    return projectQaProblem(
      "Apply the template activity migration before saving cases from a template.",
      503,
    );
  }
  if (
    rpc === "qa_enqueue"
    && !args.target_environment
    && !args.previous
    && error.code === "22023"
    && /Select a project environment before preparing or running cases\./i.test(error.message)
  ) {
    return projectQaProblem(
      "Apply Supabase migration 20261221000001_optional_environment_when_no_variables.sql to run cases without an environment on projects that have environments configured.",
      503,
    );
  }
  if (error.code === "23505") return projectQaProblem("That case ID already exists in this project.", 409);
  if (error.code === "40001") return projectQaProblem(error.message, 409);
  if (error.code === "22023") return projectQaProblem(error.message);
  if (error.code === "42501") return projectQaProblem("Project membership is required.", 403);
  return projectQaProblem("Unable to save the project change.", 500);
}

export async function runProjectQaRpc(
  ctx: ProjectQaContext,
  rpc: string,
  args: Record<string, unknown>,
  newlyStoredTokens: readonly string[] = [],
): Promise<{ ok: true; data: unknown } | { ok: false; response: Response }> {
  const { data, error } = await ctx.auth.supabase.rpc(rpc, args);
  if (error) {
    if (newlyStoredTokens.length > 0) {
      await rollbackVaultCredentials(ctx.projectId, [...newlyStoredTokens]).catch(() => undefined);
    }
    return { ok: false, response: mapProjectQaRpcError(rpc, args, error) };
  }
  return { ok: true, data };
}
