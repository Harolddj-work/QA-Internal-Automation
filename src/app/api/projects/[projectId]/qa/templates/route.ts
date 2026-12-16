import { createSupabaseAdminClient } from "@/infrastructure/supabase/admin";
import { isValidUuid } from "@/infrastructure/supabase/api-auth-core";
import { requireApiUser } from "@/infrastructure/supabase/require-api-user";
import { isRecord } from "@/modules/reviews/services/qa-workflow";
import { parseTemplateDefinition } from "@/modules/test-cases/services/qa-case-templates";

const headers = { "Cache-Control": "private, no-store" };
const problem = (error: string, status: number) => Response.json({ error }, { status, headers });
type Context = { params: Promise<{ projectId: string }> };

export async function GET(_request: Request, { params }: Context) {
  const auth = await requireApiUser();
  if (!auth.ok) return auth.response;
  const { projectId } = await params;
  if (!isValidUuid(projectId)) return problem("Project not found.", 404);

  const { data, error } = await auth.supabase.rpc("qa_list_case_templates", { project: projectId });
  if (error?.code === "42501") return problem("Project membership required.", 403);
  if (error) return problem("Unable to load case templates.", 500);
  return Response.json(data, { headers });
}

export async function POST(request: Request, { params }: Context) {
  const auth = await requireApiUser();
  if (!auth.ok) return auth.response;
  const { projectId } = await params;
  if (!isValidUuid(projectId)) return problem("Project not found.", 404);

  const body: unknown = await request.json().catch(() => null);
  if (!isRecord(body) || (body.action !== "save" && body.action !== "retire")) {
    return problem("Choose a template action.", 400);
  }
  const retire = body.action === "retire";
  const id = typeof body.id === "string" && isValidUuid(body.id) ? body.id : null;
  if ((retire || body.id !== undefined) && !id) return problem("Choose a valid template.", 400);
  let definition;
  if (!retire) {
    try {
      definition = parseTemplateDefinition(body.definition);
    } catch (error) {
      return problem(error instanceof Error ? error.message : "Invalid template details.", 400);
    }
  }

  try {
    const { error } = await createSupabaseAdminClient().rpc("qa_write_case_template", {
      actor: auth.user.id,
      project: projectId,
      target: id,
      next_scope: definition?.scope ?? null,
      next_name: definition?.name ?? null,
      next_content: definition?.content ?? null,
      retire,
    });
    if (error?.code === "42501") return problem(error.message, 403);
    if (error?.code === "22023") return problem(error.message, 400);
    if (error) return problem("Unable to save the template change.", 500);
    return Response.json({ ok: true }, { headers });
  } catch {
    return problem("Unable to save the template change.", 500);
  }
}
