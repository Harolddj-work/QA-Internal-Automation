import { isValidUuid } from "@/infrastructure/supabase/api-auth-core";
import { requireApiUser } from "@/infrastructure/supabase/require-api-user";
import { parseBaseUrl } from "@/modules/projects/services/project-environment-settings";
import { MAX_PROJECT_NAME_LENGTH } from "@/modules/projects/services/validation";

export async function POST(request: Request, { params }: { params: Promise<{ projectId: string }> }) {
  const auth = await requireApiUser();
  if (!auth.ok) return auth.response;
  const { projectId } = await params;
  if (!isValidUuid(projectId)) return Response.json({ error: "Project not found." }, { status: 404 });
  const body = await request.json().catch(() => null);
  const name = typeof body?.name === "string" ? body.name.trim() : "";
  if (!name || name.length > MAX_PROJECT_NAME_LENGTH) {
    return Response.json({ error: `Enter a project name of 1 to ${MAX_PROJECT_NAME_LENGTH} characters.` }, { status: 400 });
  }
  let sourceBaseUrl: string | null = null;
  try {
    if (body.sourceBaseUrl) sourceBaseUrl = parseBaseUrl(body.sourceBaseUrl);
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Enter a valid original Base URL." }, { status: 400 });
  }
  const { data, error } = await auth.supabase.rpc("qa_duplicate_project", {
    source: projectId,
    project_name: name,
    original_base_url: sourceBaseUrl,
  });
  if (error?.code === "42501") return Response.json({ error: error.message }, { status: 403 });
  if (error?.code === "22023") return Response.json({ error: error.message }, { status: 400 });
  if (error?.code === "23505") return Response.json({ error: "You already have a project with that name." }, { status: 409 });
  if (error || typeof data !== "string") return Response.json({ error: "Unable to duplicate the project." }, { status: 500 });
  return Response.json({ projectId: data }, { status: 201 });
}
