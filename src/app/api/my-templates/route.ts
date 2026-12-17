import { createSupabaseAdminClient } from "@/infrastructure/supabase/admin";
import { isValidUuid } from "@/infrastructure/supabase/api-auth-core";
import { requireApiUser } from "@/infrastructure/supabase/require-api-user";
import { isRecord } from "@/modules/reviews/services/qa-workflow";
import { parseTemplateDefinition } from "@/modules/test-cases/services/qa-case-templates";

const headers = { "Cache-Control": "private, no-store" };
const problem = (error: string, status: number) => Response.json({ error }, { status, headers });

function templateSetupRequired(code: string) {
  return code === "PGRST202" || code === "42883" || code === "42P01"
    ? problem("Apply Supabase migration 20261217000002_my_templates.sql to enable My Templates.", 503)
    : null;
}

export async function GET() {
  const auth = await requireApiUser();
  if (!auth.ok) return auth.response;

  const { data, error } = await auth.supabase.rpc("qa_list_personal_case_templates");
  if (error?.code === "42501") return problem("An active account is required.", 403);
  if (error) return templateSetupRequired(error.code) ?? problem("Unable to load your templates.", 500);
  return Response.json(data, { headers });
}

export async function POST(request: Request) {
  const auth = await requireApiUser();
  if (!auth.ok) return auth.response;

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
    if (definition.scope !== "personal") return problem("Choose a personal template.", 400);
  }

  try {
    const { error } = await createSupabaseAdminClient().rpc("qa_write_personal_case_template", {
      actor: auth.user.id,
      target: id,
      next_name: definition?.name ?? null,
      next_content: definition?.content ?? null,
      retire,
    });
    if (error?.code === "42501") return problem("An active account is required.", 403);
    if (error?.code === "P0002") return problem("Personal template not found.", 404);
    if (error?.code === "22023") return problem(error.message, 400);
    if (error) return templateSetupRequired(error.code) ?? problem("Unable to save the template change.", 500);
    return Response.json({ ok: true }, { headers });
  } catch {
    return problem("Unable to save the template change.", 500);
  }
}
