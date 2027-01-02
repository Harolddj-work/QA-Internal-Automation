import { requireApiUser } from "@/infrastructure/supabase/require-api-user";
import {
  consumeZendeskOAuthState,
  saveZendeskOAuthSession,
} from "@/modules/connections/services/zendesk-oauth-store";

export const runtime = "nodejs";

function escapeHtml(text: string): string {
  return text.replace(/[<>&"]/g, (ch) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" })[ch] ?? ch);
}

function renderPopupResult(
  payload:
    | {
        ok: true;
        sessionId: string;
        maskedPreview: string;
        subdomain: string;
        scope: string;
      }
    | {
        ok: false;
        error: string;
      },
): Response {
  const serialized = JSON.stringify({
    type: "zendesk-oauth-complete",
    ...payload,
  }).replace(/</g, "\\u003c");

  const heading = payload.ok ? "Zendesk OAuth Connected" : "Zendesk OAuth Failed";
  const detail = payload.ok
    ? `Connected to ${payload.subdomain}.zendesk.com (${payload.maskedPreview}). You can close this window.`
    : payload.error;

  const html = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>${escapeHtml(heading)}</title></head>
<body style="font-family:system-ui,sans-serif;padding:24px;background:#0f172a;color:#f8fafc;">
  <h2 style="margin:0 0 8px;">${escapeHtml(heading)}</h2>
  <p style="color:#cbd5e1;font-size:14px;">${escapeHtml(detail)}</p>
  <script>
    if (window.opener) {
      window.opener.postMessage(${serialized}, window.location.origin);
      ${payload.ok ? "window.close();" : ""}
    }
  </script>
</body>
</html>`;

  return new Response(html, {
    status: payload.ok ? 200 : 400,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "private, no-store",
    },
  });
}

export async function GET(request: Request): Promise<Response> {
  const auth = await requireApiUser();
  if (!auth.ok) {
    return renderPopupResult({
      ok: false,
      error: "Authentication required. Sign in to the workbench and try again.",
    });
  }

  const url = new URL(request.url);
  const oauthError = url.searchParams.get("error");
  if (oauthError) {
    const desc = url.searchParams.get("error_description") || oauthError;
    return renderPopupResult({ ok: false, error: `Zendesk denied authorization: ${desc}` });
  }

  const code = url.searchParams.get("code")?.trim() ?? "";
  const state = url.searchParams.get("state")?.trim() ?? "";
  if (!code || !state) {
    return renderPopupResult({
      ok: false,
      error: "Missing OAuth authorization code or state from Zendesk.",
    });
  }

  const pending = consumeZendeskOAuthState(state, auth.user.id);
  if (!pending) {
    return renderPopupResult({
      ok: false,
      error: "OAuth session expired or invalid state. Please click Connect Zendesk OAuth again.",
    });
  }

  const tokenBody: Record<string, string> = {
    grant_type: "authorization_code",
    code,
    client_id: pending.clientId,
    redirect_uri: pending.redirectUri,
    scope: pending.scope,
    code_verifier: pending.codeVerifier,
  };
  if (pending.clientSecret) {
    tokenBody.client_secret = pending.clientSecret;
  }

  let tokenResponse: Response;
  try {
    tokenResponse = await fetch(`https://${pending.subdomain}.zendesk.com/oauth/tokens`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(tokenBody),
    });
  } catch {
    return renderPopupResult({
      ok: false,
      error: `Unable to reach https://${pending.subdomain}.zendesk.com/oauth/tokens.`,
    });
  }

  let tokenPayload: unknown = null;
  try {
    tokenPayload = await tokenResponse.json();
  } catch {
    // Non-JSON error body
  }

  const record =
    typeof tokenPayload === "object" && tokenPayload !== null && !Array.isArray(tokenPayload)
      ? (tokenPayload as Record<string, unknown>)
      : null;

  if (!tokenResponse.ok || !record || typeof record.access_token !== "string" || !record.access_token.trim()) {
    const detail =
      (typeof record?.error_description === "string" && record.error_description)
      || (typeof record?.error === "string" && record.error)
      || `HTTP ${tokenResponse.status}`;
    return renderPopupResult({
      ok: false,
      error: `Zendesk token exchange failed: ${detail}`,
    });
  }

  const saved = saveZendeskOAuthSession({
    userId: auth.user.id,
    subdomain: pending.subdomain,
    scope: typeof record.scope === "string" && record.scope.trim() ? record.scope.trim() : pending.scope,
    accessToken: record.access_token.trim(),
  });

  return renderPopupResult({
    ok: true,
    sessionId: saved.sessionId,
    maskedPreview: saved.maskedPreview,
    subdomain: saved.subdomain,
    scope: saved.scope,
  });
}
