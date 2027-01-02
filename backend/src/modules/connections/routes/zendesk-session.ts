import { requireApiUser } from "@/infrastructure/supabase/require-api-user";
import {
  clearZendeskAccountSession,
  getZendeskAccountSessionStatus,
  listZendeskAccountSessions,
  startInteractiveZendeskBrowserLogin,
  transferAgentSessionKey,
  validateZendeskAccountSession,
} from "@/modules/connections/services/zendesk-account-session";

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
  const shouldList = url.searchParams.get("list") === "1" || url.searchParams.get("list") === "true";
  const sessionUserId = resolveSessionUserId(auth.user.id, url.searchParams.get("agent"));
  const shouldVerify = url.searchParams.get("verify") === "1" || url.searchParams.get("verify") === "true";
  const expectedSubdomain = url.searchParams.get("subdomain")?.trim() || null;
  const identityKey = url.searchParams.get("identityKey")?.trim() || null;

  if (shouldList) {
    const accounts = await listZendeskAccountSessions(auth.user.id);
    return Response.json({ accounts }, { headers: NO_STORE_HEADERS });
  }

  if (shouldVerify) {
    const validation = await validateZendeskAccountSession(sessionUserId, {
      expectedSubdomain,
      forceRefresh: true,
      identityKey,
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

  const status = await getZendeskAccountSessionStatus(sessionUserId, identityKey);
  return Response.json(status, { headers: NO_STORE_HEADERS });
}

export async function POST(request: Request): Promise<Response> {
  const auth = await requireApiUser();
  if (!auth.ok) return auth.response;

  const url = new URL(request.url);
  const body = (await request.json().catch(() => null)) as
    | { subdomain?: unknown; agent?: unknown; identityKey?: unknown; replace?: unknown }
    | null;
  const subdomain = typeof body?.subdomain === "string" ? body.subdomain : "";
  const agentParam = typeof body?.agent === "string" ? body.agent : url.searchParams.get("agent");
  const sessionUserId = resolveSessionUserId(auth.user.id, agentParam);
  const identityKey = typeof body?.identityKey === "string" ? body.identityKey : "admin";
  const replace = body?.replace === true;

  if (!replace) {
    try {
      const existing = await getZendeskAccountSessionStatus(sessionUserId, identityKey);
      if (existing.signedIn) {
        const displayAlias = identityKey.trim().toLowerCase() || "default";
        return Response.json({ error: `Identity alias "${displayAlias}" is already connected (${existing.accountEmail ?? existing.subdomain}). Choose a different alias or explicitly replace the existing connection.`, code: "DUPLICATE_ALIAS", existingAlias: displayAlias }, { status: 409, headers: NO_STORE_HEADERS });
      }
    } catch {
      // Let startInteractiveZendeskBrowserLogin surface the alias validation error.
    }
  }

  const result = await startInteractiveZendeskBrowserLogin(
    sessionUserId,
    subdomain,
    identityKey,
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
  const identityKey = url.searchParams.get("identityKey")?.trim() || null;
  const sessionUserId = resolveSessionUserId(auth.user.id, url.searchParams.get("agent"));
  await clearZendeskAccountSession(sessionUserId, identityKey);
  return Response.json({ signedIn: false, verificationState: "disconnected" }, { headers: NO_STORE_HEADERS });
}
