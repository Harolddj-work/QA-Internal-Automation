import { isValidUuid } from "@/infrastructure/supabase/api-auth-core";
import { requireApiUser } from "@/infrastructure/supabase/require-api-user";

export const runtime = "nodejs";

const NO_STORE_HEADERS = { "Cache-Control": "private, no-store" };

export async function GET(request: Request): Promise<Response> {
  const auth = await requireApiUser();
  if (!auth.ok) return auth.response;

  const { searchParams } = new URL(request.url);
  const query = searchParams.get("q")?.trim() ?? "";
  const configId = searchParams.get("configId")?.trim() || null;

  if (configId && !isValidUuid(configId)) {
    return Response.json(
      { error: "OAuth configuration not found." },
      { status: 404, headers: NO_STORE_HEADERS },
    );
  }

  if (query.length < 2 || query.length > 120) {
    return Response.json({ people: [] }, { headers: NO_STORE_HEADERS });
  }

  const { data, error } = await auth.supabase.rpc("search_oauth_config_members", {
    search_text: query,
    target_config: configId,
  });

  if (error) {
    return Response.json(
      { error: "Unable to search for people." },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }

  return Response.json(
    { people: data ?? [] },
    { headers: NO_STORE_HEADERS },
  );
}
