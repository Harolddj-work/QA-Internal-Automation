import { randomUUID } from "node:crypto";
import { getSupabaseServerConfig } from "@/config/env";
import { isValidUuid } from "@/infrastructure/supabase/api-auth-core";
import { requireApiUser } from "@/infrastructure/supabase/require-api-user";
import { parseEnvironmentSettings } from "@/modules/projects/services/project-environment-settings";
import { isRecord } from "@/modules/reviews/services/qa-workflow";
import { sealEnvironmentCredentials } from "../../../../../../apps/worker/src/qa/project-environment-credentials.ts";

export async function POST(request: Request, { params }: { params: Promise<{ projectId: string }> }) {
  const auth = await requireApiUser();
  if (!auth.ok) return auth.response;
  const { projectId } = await params;
  if (!isValidUuid(projectId)) return Response.json({ error: "Project not found." }, { status: 404 });
  const body: unknown = await request.json().catch(() => null);
  if (!isRecord(body) || (body.id !== undefined && (typeof body.id !== "string" || !isValidUuid(body.id)))) {
    return Response.json({ error: "Enter valid environment settings." }, { status: 400 });
  }
  let settings: ReturnType<typeof parseEnvironmentSettings>;
  try {
    settings = parseEnvironmentSettings(typeof body.id === "string" ? body.id : randomUUID(), body);
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Enter valid environment settings." }, { status: 400 });
  }
  const { environment, sourceBaseUrl, credentials } = settings;
  const encrypted = credentials
    ? sealEnvironmentCredentials(credentials, getSupabaseServerConfig().secretKey, projectId, environment)
    : null;
  const { error } = await auth.supabase.rpc("qa_save_project_environment", {
    project: projectId,
    target: environment.id,
    config: environment,
    encrypted_credentials: encrypted,
    original_base_url: sourceBaseUrl,
  });
  if (error?.code === "42501") return Response.json({ error: error.message }, { status: 403 });
  if (error?.code === "22023") return Response.json({ error: error.message }, { status: 400 });
  if (error?.code === "23505") return Response.json({ error: "An environment with that name already exists." }, { status: 409 });
  if (error) return Response.json({ error: "Unable to save the project environment." }, { status: 500 });
  return Response.json({ data: environment });
}
