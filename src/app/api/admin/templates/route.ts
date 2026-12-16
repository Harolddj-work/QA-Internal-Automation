import { createSupabaseAdminClient } from "@/infrastructure/supabase/admin";
import { isValidUuid } from "@/infrastructure/supabase/api-auth-core";
import { requireApiAdminUser } from "@/infrastructure/supabase/require-api-user";
import { isRecord } from "@/modules/reviews/services/qa-workflow";
import { parseTemplateDefinition } from "@/modules/test-cases/services/qa-case-templates";

const headers = { "Cache-Control": "private, no-store" };
const problem = (error: string, status: number) => Response.json({ error }, { status, headers });

function missingAdminTemplateSchema(code: string) {
  return code === "PGRST202" || code === "42883" || code === "42P01";
}

function templateSetupRequired() {
  return problem("Admin templates aren’t set up in this database yet. Apply Supabase migration 20261216000002_admin_team_case_templates.sql, then try again.", 503);
}

export async function GET() {
  const auth = await requireApiAdminUser();
  if (!auth.ok) return auth.response;

  const { data, error } = await auth.supabase.rpc("qa_admin_list_team_case_templates");
  if (error?.code === "42501") return problem("Administrator access required.", 403);
  if (error && missingAdminTemplateSchema(error.code)) return templateSetupRequired();
  if (error) return problem("Unable to load team templates.", 500);
  return Response.json(data, { headers });
}

export async function POST(request: Request) {
  const auth = await requireApiAdminUser();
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
    if (definition.scope !== "team") return problem("Choose a team template.", 400);
  }

  try {
    const { error } = await createSupabaseAdminClient().rpc("qa_admin_write_team_case_template", {
      actor: auth.user.id,
      target: id,
      next_name: definition?.name ?? null,
      next_content: definition?.content ?? null,
      retire,
    });
    if (error?.code === "42501") return problem("Administrator access required.", 403);
    if (error?.code === "P0002") return problem("Team template not found.", 404);
    if (error && missingAdminTemplateSchema(error.code)) return templateSetupRequired();
    if (error) return problem("Unable to save the template change.", 500);
    return Response.json({ ok: true }, { headers });
  } catch {
    return problem("Unable to save the template change.", 500);
  }
}
