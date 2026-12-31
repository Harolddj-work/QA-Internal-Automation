import { requireApiUser } from "@/infrastructure/supabase/require-api-user";
import {
  clearZendeskAccountSession,
  getZendeskAccountSessionStatus,
  startInteractiveZendeskBrowserLogin,
  transferAgentSessionKey,
  validateZendeskAccountSession,
} from "@/modules/workbooks/services/zendesk-account-session";

export const runtime = "nodejs";
export const maxDuration = 240;

const NO_STORE_HEADERS = { "Cache-Control": "private, no-store" };

function resolveSessionUserId(userId: string, agentParam: string | null | undefined): string {
  return agentParam === "transfer" ? transferAgentSessionKey(userId) : userId;
}

export async function GET(request: Request): Promise<Response> {
  const auth = await requireApiUser();
  if (!auth.ok) return auth.response;

  const url = new URL(request.url);
  const sessionUserId = resolveSessionUserId(auth.user.id, url.searchParams.get("agent"));
  const shouldVerify = url.searchParams.get("verify") === "1" || url.searchParams.get("verify") === "true";
  const expectedSubdomain = url.searchParams.get("subdomain")?.trim() || null;

  if (shouldVerify) {
    const validation = await validateZendeskAccountSession(sessionUserId, {
      expectedSubdomain,
      forceRefresh: true,
    });
    if (validation.session) {
      return Response.json(
        {
          ...validation.session,
          verificationOutcome: validation.outcome,
          ...(validation.reason ? { verificationMessage: validation.reason } : {}),
        },
        { headers: NO_STORE_HEADERS },
      );
    }
    return Response.json(
      {
        signedIn: false,
        verificationState: validation.outcome === "disconnected" ? "disconnected" : "expired",
        verificationOutcome: validation.outcome,
        ...(validation.subdomain ? { subdomain: validation.subdomain } : {}),
        ...(validation.reason ? { reason: validation.reason } : {}),
      },
      { headers: NO_STORE_HEADERS },
    );
  }

  const status = await getZendeskAccountSessionStatus(sessionUserId);
  return Response.json(status, { headers: NO_STORE_HEADERS });
}

export async function POST(request: Request): Promise<Response> {
  const auth = await requireApiUser();
  if (!auth.ok) return auth.response;

  const url = new URL(request.url);
  const body = (await request.json().catch(() => null)) as
    | { subdomain?: unknown; agent?: unknown }
    | null;
  const subdomain = typeof body?.subdomain === "string" ? body.subdomain : "";
  const agentParam = typeof body?.agent === "string" ? body.agent : url.searchParams.get("agent");
  const sessionUserId = resolveSessionUserId(auth.user.id, agentParam);

  const result = await startInteractiveZendeskBrowserLogin(
    sessionUserId,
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

export async function DELETE(request: Request): Promise<Response> {
  const auth = await requireApiUser();
  if (!auth.ok) return auth.response;

  const url = new URL(request.url);
  const sessionUserId = resolveSessionUserId(auth.user.id, url.searchParams.get("agent"));
  await clearZendeskAccountSession(sessionUserId);
  return Response.json({ signedIn: false, verificationState: "disconnected" }, { headers: NO_STORE_HEADERS });
}
