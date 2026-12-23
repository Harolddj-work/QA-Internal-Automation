import { requireApiUser } from "@/infrastructure/supabase/require-api-user";
import { clearBrowserAccountSession, getBrowserAccountSessionStatus, startBrowserAccountLogin } from "@/modules/workbooks/services/browser-account-session";
import { browserAccountProviderIds, type BrowserAccountProvider } from "../../../../../apps/worker/src/execution/browser-account-session";

export const runtime = "nodejs";
export const maxDuration = 240;

const headers = { "Cache-Control": "private, no-store" };
type Context = { params: Promise<{ provider: string }> };

async function resolveProvider(context: Context) {
  const { provider } = await context.params;
  return browserAccountProviderIds.find((key: BrowserAccountProvider) => key === provider);
}

function isLocal(request: Request) {
  return process.env.VERCEL !== "1" && ["localhost", "127.0.0.1", "[::1]"].includes(new URL(request.url).hostname);
}

export async function GET(request: Request, context: Context): Promise<Response> {
  const auth = await requireApiUser();
  if (!auth.ok) return auth.response;
  const provider = await resolveProvider(context);
  if (!provider) return Response.json({ error: "Unknown browser account provider." }, { status: 404, headers });
  const status = await getBrowserAccountSessionStatus(provider, auth.user.id);
  return Response.json({ ...status, available: isLocal(request) }, { headers });
}

export async function POST(request: Request, context: Context): Promise<Response> {
  const auth = await requireApiUser();
  if (!auth.ok) return auth.response;
  if (!isLocal(request) || request.headers.get("origin") !== new URL(request.url).origin) {
    return Response.json({ error: "Open the local Workbench to sign in." }, { status: 403, headers });
  }
  const provider = await resolveProvider(context);
  if (!provider) return Response.json({ error: "Unknown browser account provider." }, { status: 404, headers });
  const result = await startBrowserAccountLogin(provider, auth.user.id, request.signal);
  return result.ok
    ? Response.json({ signedIn: true, expiresAt: result.expiresAt, available: true }, { headers })
    : Response.json({ error: result.error }, { status: result.status, headers });
}

export async function DELETE(request: Request, context: Context): Promise<Response> {
  const auth = await requireApiUser();
  if (!auth.ok) return auth.response;
  if (!isLocal(request) || request.headers.get("origin") !== new URL(request.url).origin) {
    return Response.json({ error: "Open the local Workbench to clear the saved sign-in." }, { status: 403, headers });
  }
  const provider = await resolveProvider(context);
  if (!provider) return Response.json({ error: "Unknown browser account provider." }, { status: 404, headers });
  if (!await clearBrowserAccountSession(provider, auth.user.id)) {
    return Response.json({ error: "Close the active sign-in window first." }, { status: 409, headers });
  }
  return Response.json({ signedIn: false, available: true }, { headers });
}
