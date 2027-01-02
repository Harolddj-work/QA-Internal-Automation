import { isValidUuid } from "@/infrastructure/supabase/api-auth-core";
import { requireApiUser } from "@/infrastructure/supabase/require-api-user";
import { parseMemberEmails } from "@/modules/oauth-library/services/oauth-library-core";
import { getAccessibleOAuthConfig } from "@/modules/oauth-library/services/oauth-library-server";

export const runtime = "nodejs";

const NO_STORE_HEADERS = { "Cache-Control": "private, no-store" };

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ configId: string }> },
): Promise<Response> {
  const auth = await requireApiUser();
  if (!auth.ok) return auth.response;

  const { configId } = await params;
  if (!isValidUuid(configId)) {
    return Response.json(
      { error: "OAuth configuration not found." },
      { status: 404, headers: NO_STORE_HEADERS },
    );
  }

  const body = await request.json().catch(() => null);
  const parsed = parseMemberEmails(body?.members);
  if (!parsed.ok) {
    return Response.json(
      { error: parsed.error },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const { error } = await auth.supabase.rpc("set_oauth_config_members", {
    target_config: configId,
    member_emails: parsed.emails,
  });

  if (error?.code === "42501") {
    return Response.json(
      { error: "Only the owner can manage member access for this OAuth configuration." },
      { status: 403, headers: NO_STORE_HEADERS },
    );
  }
  if (error?.code === "22023") {
    return Response.json(
      { error: error.message },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }
  if (error) {
    return Response.json(
      { error: "Unable to update OAuth member access." },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }

  const refreshed = await getAccessibleOAuthConfig(auth.supabase, configId, auth.user.id);
  if (!refreshed.ok || !refreshed.config) {
    return new Response(null, { status: 204, headers: NO_STORE_HEADERS });
  }

  return Response.json({ config: refreshed.config }, { headers: NO_STORE_HEADERS });
}
