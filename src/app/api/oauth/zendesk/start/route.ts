import { requireApiUser } from "@/infrastructure/supabase/require-api-user";
import {
  createZendeskOAuthState,
  getZendeskOAuthServerConfig,
  isValidZendeskSubdomain,
} from "@/modules/workbooks/services/zendesk-oauth-store";

export const runtime = "nodejs";

const NO_STORE_HEADERS = { "Cache-Control": "private, no-store" };

function buildAuthorizeUrl(input: {
  subdomain: string;
  clientId: string;
  redirectUri: string;
  scope: string;
  state: string;
  codeChallenge?: string | null;
}): string {
  const authorizeUrl = new URL(
    `https://${input.subdomain}.zendesk.com/oauth/authorizations/new`,
  );
  authorizeUrl.searchParams.set("response_type", "code");
  authorizeUrl.searchParams.set("redirect_uri", input.redirectUri);
  authorizeUrl.searchParams.set("client_id", input.clientId);
  authorizeUrl.searchParams.set("scope", input.scope);
  authorizeUrl.searchParams.set("state", input.state);
  if (input.codeChallenge) {
    authorizeUrl.searchParams.set("code_challenge", input.codeChallenge);
    authorizeUrl.searchParams.set("code_challenge_method", "S256");
  }
  return authorizeUrl.toString();
}

function renderPopupError(message: string): Response {
  const payload = JSON.stringify({
    type: "zendesk-oauth-complete",
    ok: false,
    error: message,
  }).replace(/</g, "\\u003c");

  const html = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Zendesk OAuth</title></head>
<body style="font-family:system-ui,sans-serif;padding:24px;background:#0f172a;color:#f8fafc;">
  <h2 style="margin:0 0 8px;">Unable to start Zendesk OAuth</h2>
  <p style="color:#cbd5e1;font-size:14px;">${message.replace(/[<>&"]/g, (ch) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" })[ch] ?? ch)}</p>
  <script>
    if (window.opener) {
      window.opener.postMessage(${payload}, window.location.origin);
    }
  </script>
</body>
</html>`;

  return new Response(html, {
    status: 400,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      ...NO_STORE_HEADERS,
    },
  });
}

/**
 * Initiates Zendesk OAuth 2.0 (Authorization Code + PKCE S256) using either
 * UI-provided OAuth client credentials (no .env changes required) or optional
 * server .env defaults.
 */
export async function POST(request: Request): Promise<Response> {
  const auth = await requireApiUser();
  if (!auth.ok) return auth.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json(
      { error: "Invalid JSON payload." },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const record =
    typeof body === "object" && body !== null && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : {};

  const cfg = getZendeskOAuthServerConfig();
  const origin = new URL(request.url).origin;

  const rawSubdomain = (
    (typeof record.subdomain === "string" ? record.subdomain : "")
    || cfg.defaultSubdomain
  )
    .trim()
    .toLowerCase()
    .replace(/\.zendesk\.com$/i, "");

  if (!rawSubdomain || !isValidZendeskSubdomain(rawSubdomain)) {
    return Response.json(
      { error: "Enter a valid Zendesk subdomain (for example: harayabank)." },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const clientId = (
    (typeof record.clientId === "string" ? record.clientId.trim() : "")
    || cfg.clientId
  );
  if (!clientId) {
    return Response.json(
      { error: "Enter your Zendesk OAuth Client Unique Identifier." },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const clientSecret =
    (typeof record.clientSecret === "string" && record.clientSecret.trim())
      ? record.clientSecret.trim()
      : (cfg.clientSecret || null);

  const scope =
    (typeof record.scope === "string" && record.scope.trim())
      ? record.scope.trim()
      : cfg.defaultScope;

  const redirectUri =
    cfg.configuredRedirectUri || `${origin}/api/oauth/zendesk/callback`;

  const { pending, codeChallenge } = createZendeskOAuthState({
    userId: auth.user.id,
    subdomain: rawSubdomain,
    clientId,
    clientSecret,
    redirectUri,
    scope,
  });

  return Response.json(
    {
      authorizeUrl: buildAuthorizeUrl({
        subdomain: pending.subdomain,
        clientId: pending.clientId,
        redirectUri: pending.redirectUri,
        scope: pending.scope,
        state: pending.state,
        codeChallenge,
      }),
      redirectUri: pending.redirectUri,
    },
    { headers: NO_STORE_HEADERS },
  );
}

/** Direct redirect fallback when server .env OAuth credentials are configured. */
export async function GET(request: Request): Promise<Response> {
  const auth = await requireApiUser();
  if (!auth.ok) {
    return renderPopupError("Sign in to the workbench before connecting Zendesk OAuth.");
  }

  const cfg = getZendeskOAuthServerConfig();
  if (!cfg.configured) {
    return renderPopupError(
      "Use the Connect Zendesk OAuth button in the workbench to enter your OAuth client details.",
    );
  }

  const url = new URL(request.url);
  const rawSubdomain =
    url.searchParams.get("subdomain")?.trim().toLowerCase() || cfg.defaultSubdomain;
  if (!rawSubdomain || !isValidZendeskSubdomain(rawSubdomain)) {
    return renderPopupError("Provide a valid Zendesk subdomain (for example: harayabank).");
  }

  const redirectUri =
    cfg.configuredRedirectUri || `${url.origin}/api/oauth/zendesk/callback`;

  const { pending, codeChallenge } = createZendeskOAuthState({
    userId: auth.user.id,
    subdomain: rawSubdomain,
    clientId: cfg.clientId,
    clientSecret: cfg.clientSecret,
    redirectUri,
    scope: cfg.defaultScope,
  });

  return Response.redirect(
    buildAuthorizeUrl({
      subdomain: pending.subdomain,
      clientId: pending.clientId,
      redirectUri: pending.redirectUri,
      scope: pending.scope,
      state: pending.state,
      codeChallenge,
    }),
    302,
  );
}
