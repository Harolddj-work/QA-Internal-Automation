import { isValidUuid } from "@/infrastructure/supabase/api-auth-core";
import { requireApiUser } from "@/infrastructure/supabase/require-api-user";
import {
  computeProjectPolicyHash,
  derivePolicyVersion,
  getProjectQaPolicy,
  isPolicyMigrationMissingError,
  parseProjectQaPolicy,
} from "@/modules/projects/services/project-qa-policy";
import { isRecord } from "@/modules/reviews/services/qa-workflow";
import { invalidateProjectAnalysisCache } from "@/modules/test-cases/services/case-analysis-cache";

export const runtime = "nodejs";

const privateHeaders = { "Cache-Control": "private, no-store" };
const problem = (error: string, status = 400) =>
  Response.json({ error }, { status, headers: privateHeaders });

const MIGRATION_REQUIRED_MESSAGE =
  "Apply Supabase migration 20261222000001_project_qa_policies.sql before saving or deleting project QA policies.";

export async function GET(
  _request: Request,
  context: { params: Promise<{ projectId: string }> },
) {
  const auth = await requireApiUser();
  if (!auth.ok) return auth.response;
  const { projectId } = await context.params;
  if (!isValidUuid(projectId)) return problem("Project not found.", 404);
  const { data: access, error: accessError } = await auth.supabase.rpc("qa_project_member", {
    project: projectId,
  });
  if (accessError) return problem("Unable to verify project membership.", 500);
  if (!access) return problem("Project membership is required.", 403);

  const result = await getProjectQaPolicy(auth.supabase, projectId);
  return Response.json({ data: result }, { headers: privateHeaders });
}

export async function PUT(
  request: Request,
  context: { params: Promise<{ projectId: string }> },
) {
  const auth = await requireApiUser();
  if (!auth.ok) return auth.response;
  const { projectId } = await context.params;
  if (!isValidUuid(projectId)) return problem("Project not found.", 404);
  const { data: access, error: accessError } = await auth.supabase.rpc("qa_project_member", {
    project: projectId,
  });
  if (accessError) return problem("Unable to verify project membership.", 500);
  if (!access) return problem("Project membership is required.", 403);

  const body: unknown = await request.json().catch(() => null);
  if (!isRecord(body)) {
    return problem("Enter a valid project QA policy payload.");
  }

  const rawPolicy =
    "policy" in body && Object.keys(body).length === 1 && isRecord(body.policy)
      ? body.policy
      : body;

  let policy: ReturnType<typeof parseProjectQaPolicy>;
  try {
    policy = parseProjectQaPolicy(rawPolicy);
  } catch (error) {
    return problem(
      error instanceof Error ? error.message : "Enter a valid project QA policy.",
      400,
    );
  }

  const policyHash = computeProjectPolicyHash(policy);
  const policyVersion = derivePolicyVersion(policyHash);

  const { data, error } = await auth.supabase.rpc("qa_save_project_policy", {
    project: projectId,
    next_policy: policy,
    next_version: policyVersion,
    next_hash: policyHash,
  });

  if (error) {
    if (error.code === "42501") {
      return problem("Only the project owner or an administrator can manage project policies.", 403);
    }
    if (isPolicyMigrationMissingError(error)) {
      return problem(MIGRATION_REQUIRED_MESSAGE, 503);
    }
    if (error.code === "22023") {
      return problem(error.message || "Enter a valid project QA policy.", 400);
    }
    return problem("Unable to save the project QA policy.", 500);
  }

  invalidateProjectAnalysisCache(projectId);

  const updatedAt =
    isRecord(data) && typeof data.updatedAt === "string"
      ? data.updatedAt
      : new Date().toISOString();

  return Response.json(
    {
      data: {
        policy,
        policyVersion,
        policyHash,
        updatedAt,
        migrationPending: false,
      },
    },
    { headers: privateHeaders },
  );
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ projectId: string }> },
) {
  const auth = await requireApiUser();
  if (!auth.ok) return auth.response;
  const { projectId } = await context.params;
  if (!isValidUuid(projectId)) return problem("Project not found.", 404);
  const { data: access, error: accessError } = await auth.supabase.rpc("qa_project_member", {
    project: projectId,
  });
  if (accessError) return problem("Unable to verify project membership.", 500);
  if (!access) return problem("Project membership is required.", 403);

  const { error } = await auth.supabase.rpc("qa_delete_project_policy", {
    project: projectId,
  });

  if (error) {
    if (error.code === "42501") {
      return problem("Only the project owner or an administrator can manage project policies.", 403);
    }
    if (isPolicyMigrationMissingError(error)) {
      return problem(MIGRATION_REQUIRED_MESSAGE, 503);
    }
    return problem("Unable to delete the project QA policy.", 500);
  }

  invalidateProjectAnalysisCache(projectId);

  return Response.json(
    {
      data: {
        policy: {},
        policyVersion: undefined,
        policyHash: undefined,
        updatedAt: null,
        migrationPending: false,
      },
      deleted: true,
    },
    { headers: privateHeaders },
  );
}
