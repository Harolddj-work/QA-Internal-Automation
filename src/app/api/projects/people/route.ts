import { isValidUuid } from "@/infrastructure/supabase/api-auth-core";
import { requireApiUser } from "@/infrastructure/supabase/require-api-user";

export async function GET(request: Request) {
  const auth = await requireApiUser();
  if (!auth.ok) return auth.response;

  const params = new URL(request.url).searchParams;
  const search = params.get("q")?.trim() ?? "";
  const projectId = params.get("projectId");
  const headers = { "Cache-Control": "private, no-store" };
  if (search.length < 2 || search.length > 120 || (projectId !== null && !isValidUuid(projectId))) {
    return Response.json({ error: "Enter a valid name or email to search." }, { status: 400, headers });
  }
  const { data, error } = await auth.supabase.rpc("search_project_members", {
    search_text: search, target_project: projectId,
  });
  if (error) return Response.json({ error: "Unable to search for people." }, { status: 500, headers });
  return Response.json({ people: data ?? [] }, { headers });
}
