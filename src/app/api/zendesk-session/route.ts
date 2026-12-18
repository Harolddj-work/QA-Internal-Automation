import { requireApiUser } from "@/infrastructure/supabase/require-api-user";
import {
  clearZendeskAccountSession,
  getZendeskAccountSessionStatus,
  startInteractiveZendeskBrowserLogin,
} from "@/modules/workbooks/services/zendesk-account-session";

export const runtime = "nodejs";
export const maxDuration = 240;

const NO_STORE_HEADERS = { "Cache-Control": "private, no-store" };

export async function GET(): Promise<Response> {
  const auth = await requireApiUser();
  if (!auth.ok) return auth.response;

  const status = await getZendeskAccountSessionStatus(auth.user.id);
  return Response.json(status, { headers: NO_STORE_HEADERS });
}

export async function POST(request: Request): Promise<Response> {
  const auth = await requireApiUser();
  if (!auth.ok) return auth.response;

  const body = (await request.json().catch(() => null)) as
    | { subdomain?: unknown }
    | null;
  const subdomain = typeof body?.subdomain === "string" ? body.subdomain : "";

  const result = await startInteractiveZendeskBrowserLogin(
    auth.user.id,
    subdomain,
  );
  if (!result.ok) {
    return Response.json(
      { error: result.error },
      { status: result.status, headers: NO_STORE_HEADERS },
    );
  }

  return Response.json(result.session, { headers: NO_STORE_HEADERS });
}

export async function DELETE(): Promise<Response> {
  const auth = await requireApiUser();
  if (!auth.ok) return auth.response;

  await clearZendeskAccountSession(auth.user.id);
  return Response.json({ signedIn: false }, { headers: NO_STORE_HEADERS });
}
