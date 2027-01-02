import { requireApiUser } from "@/infrastructure/supabase/require-api-user";
import { MAX_PROJECT_DESCRIPTION_LENGTH, MAX_PROJECT_NAME_LENGTH, parseProjectEmails } from "@/modules/projects/services/validation";

export async function POST(request: Request) {
  const auth = await requireApiUser();
  if (!auth.ok) return auth.response;

  const body = await request.json().catch(() => null);
  const name = typeof body?.name === "string" ? body.name.trim() : "";
  const description = typeof body?.description === "string" ? body.description.trim() : "";
  const emails = parseProjectEmails(body?.members ?? "");
  if (!name || name.length > MAX_PROJECT_NAME_LENGTH) {
    return Response.json({ error: `Enter a project name of 1–${MAX_PROJECT_NAME_LENGTH} characters.` }, { status: 400 });
  }
  if (description.length > MAX_PROJECT_DESCRIPTION_LENGTH) {
    return Response.json({ error: `Keep the description within ${MAX_PROJECT_DESCRIPTION_LENGTH} characters.` }, { status: 400 });
  }
  if (!emails) return Response.json({ error: "Enter valid email addresses for project members." }, { status: 400 });

  const { data, error } = await auth.supabase.rpc("create_project", {
    project_name: name, project_description: description, member_emails: emails,
  });
  if (error?.code === "22023") return Response.json({ error: error.message }, { status: 400 });
  if (error?.code === "23505") return Response.json({ error: "You already have a project with this name." }, { status: 409 });
  if (error || typeof data !== "string") {
    return Response.json({ error: "Unable to create the project." }, { status: 500 });
  }
  return Response.json({ projectId: data }, { status: 201 });
}
