import { isValidUuid } from "@/infrastructure/supabase/api-auth-core";
import { requireApiUser } from "@/infrastructure/supabase/require-api-user";
import { isRecord } from "@/shared/qa/qa-workflow";
import {
  handleBulkUpdateApiValidation,
  handleDeleteCase,
  handleRemoveCase,
  handleRestoreCase,
  handleRetireCases,
  handleRevealCredentials,
  handleSaveCase,
} from "@/modules/test-cases/services/project-qa/case-mutations-handler";
import { handleMultipartCaseImport } from "@/modules/test-cases/services/project-qa/import-handler";
import { handlePrepareOrCheckAccounts } from "@/modules/test-cases/services/project-qa/prepare-handler";
import { handleRunCases } from "@/modules/test-cases/services/project-qa/run-handler";
import {
  projectQaProblem,
  type ProjectQaContext,
} from "@/modules/test-cases/services/project-qa/shared";

export const runtime = "nodejs";
export const maxDuration = 300;

type ActionHandler = (
  ctx: ProjectQaContext,
  body: Record<string, unknown>,
  environmentId: string | undefined,
) => Promise<Response>;

const ACTION_HANDLERS: Record<string, ActionHandler> = {
  prepare: handlePrepareOrCheckAccounts,
  check_browser_accounts: handlePrepareOrCheckAccounts,
  reveal_credentials: (ctx, body) => handleRevealCredentials(ctx, body),
  delete: (ctx, body) => handleDeleteCase(ctx, body),
  bulk_update_api_validation: (ctx, body) => handleBulkUpdateApiValidation(ctx, body),
  save: (ctx, body) => handleSaveCase(ctx, body),
  remove: (ctx, body) => handleRemoveCase(ctx, body),
  retire_cases: (ctx, body) => handleRetireCases(ctx, body),
  restore: (ctx, body) => handleRestoreCase(ctx, body),
  run: handleRunCases,
};

export async function POST(
  request: Request,
  context: { params: Promise<{ projectId: string }> },
): Promise<Response> {
  const auth = await requireApiUser();
  if (!auth.ok) return auth.response;

  const { projectId } = await context.params;
  if (!isValidUuid(projectId)) return projectQaProblem("Project not found.", 404);

  const { data: access, error: accessError } = await auth.supabase.rpc("qa_project_member", {
    project: projectId,
  });
  if (accessError) return projectQaProblem("Unable to verify project membership.", 500);
  if (!access) return projectQaProblem("Project membership is required.", 403);

  const ctx: ProjectQaContext = { auth, projectId, signal: request.signal };

  try {
    if (request.headers.get("content-type")?.includes("multipart/form-data")) {
      return await handleMultipartCaseImport(ctx, request);
    }

    const body: unknown = await request.json();
    if (!isRecord(body)) return projectQaProblem("Enter a valid request.");

    const rawEnvironmentId = body.environmentId;
    if (
      rawEnvironmentId !== undefined
      && (typeof rawEnvironmentId !== "string" || !isValidUuid(rawEnvironmentId))
    ) {
      return projectQaProblem("Choose a valid project environment.");
    }

    const action = typeof body.action === "string" ? body.action : "";
    const handler = ACTION_HANDLERS[action];
    if (!handler) return projectQaProblem("Unsupported project action.");

    return await handler(ctx, body, rawEnvironmentId);
  } catch (error) {
    if (request.signal.aborted) return new Response(null, { status: 499 });
    return projectQaProblem(error instanceof Error ? error.message : "Unable to read the request.");
  }
}
