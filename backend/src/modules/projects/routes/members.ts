import { isValidUuid } from "@/infrastructure/supabase/api-auth-core";
import { requireApiUser } from "@/infrastructure/supabase/require-api-user";
import { parseProjectEmails } from "@/modules/projects/services/validation";

export async function PUT(request: Request, { params }: { params: Promise<{ projectId: string }> }) {
  const auth = await requireApiUser();
  if (!auth.ok) return auth.response;

  const { projectId } = await params;
  if (!isValidUuid(projectId)) return Response.json({ error: "Project not found." }, { status: 404 });

  const body = await request.json().catch(() => null);
  const emails = parseProjectEmails(body?.members);
  if (!emails) return Response.json({ error: "Enter valid email addresses for project members." }, { status: 400 });

  const { error } = await auth.supabase.rpc("set_project_members", { target_project: projectId, member_emails: emails });
  if (error?.code === "42501") return Response.json({ error: "You cannot manage this project's access." }, { status: 403 });
  if (error?.code === "22023") return Response.json({ error: error.message }, { status: 400 });
  if (error) return Response.json({ error: "Unable to update project access." }, { status: 500 });
  return new Response(null, { status: 204 });
}
