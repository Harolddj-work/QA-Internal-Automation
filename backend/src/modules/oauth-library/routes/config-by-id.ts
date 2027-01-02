import { isValidUuid } from "@/infrastructure/supabase/api-auth-core";
import { requireApiUser } from "@/infrastructure/supabase/require-api-user";
import { validateOAuthConfigUpdate } from "@/modules/oauth-library/services/oauth-library-core";
import {
  deleteOAuthConfig,
  getAccessibleOAuthConfig,
  updateOAuthConfig,
} from "@/modules/oauth-library/services/oauth-library-server";

export const runtime = "nodejs";

const NO_STORE_HEADERS = { "Cache-Control": "private, no-store" };

export async function GET(
  _request: Request,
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

  const result = await getAccessibleOAuthConfig(auth.supabase, configId, auth.user.id);
  if (!result.ok) {
    return Response.json(
      { error: "Unable to load OAuth configuration." },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }
  if (!result.config) {
    return Response.json(
      { error: "OAuth configuration not found." },
      { status: 404, headers: NO_STORE_HEADERS },
    );
  }

  return Response.json({ config: result.config }, { headers: NO_STORE_HEADERS });
}

export async function PATCH(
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
  const validated = validateOAuthConfigUpdate(body);
  if (!validated.ok) {
    return Response.json(
      { error: validated.error },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const updated = await updateOAuthConfig(
    auth.supabase,
    configId,
    auth.user.id,
    validated.data,
  );
  if (!updated.ok) {
    return Response.json(
      { error: updated.error },
      { status: updated.status, headers: NO_STORE_HEADERS },
    );
  }

  return Response.json({ config: updated.config }, { headers: NO_STORE_HEADERS });
}

export async function DELETE(
  _request: Request,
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

  const deleted = await deleteOAuthConfig(auth.supabase, configId, auth.user.id);
  if (!deleted.ok) {
    return Response.json(
      { error: deleted.error },
      { status: deleted.status, headers: NO_STORE_HEADERS },
    );
  }

  return new Response(null, { status: 204, headers: NO_STORE_HEADERS });
}
