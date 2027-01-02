import { requireApiUser } from "@/infrastructure/supabase/require-api-user";
import {
  deleteZendeskOAuthSession,
  getZendeskOAuthServerConfig,
} from "@/modules/connections/services/zendesk-oauth-store";

export const runtime = "nodejs";

const NO_STORE_HEADERS = { "Cache-Control": "private, no-store" };

export async function GET(request: Request): Promise<Response> {
  const auth = await requireApiUser();
  if (!auth.ok) return auth.response;

  const cfg = getZendeskOAuthServerConfig();
  const origin = new URL(request.url).origin;
  const redirectUri =
    cfg.configuredRedirectUri || `${origin}/api/oauth/zendesk/callback`;

  return Response.json(
    {
      configured: cfg.configured,
      defaultSubdomain: cfg.defaultSubdomain || null,
      scope: cfg.defaultScope,
      redirectUri,
    },
    { headers: NO_STORE_HEADERS },
  );
}

export async function DELETE(request: Request): Promise<Response> {
  const auth = await requireApiUser();
  if (!auth.ok) return auth.response;

  const sessionId = new URL(request.url).searchParams.get("sessionId")?.trim() ?? "";
  if (sessionId) {
    deleteZendeskOAuthSession(sessionId, auth.user.id);
  }
  return Response.json({ ok: true }, { headers: NO_STORE_HEADERS });
}
