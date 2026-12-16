import { requireApiUser } from "@/infrastructure/supabase/require-api-user";
import { validateOAuthConfigCreate } from "@/modules/oauth-library/services/oauth-library-core";
import {
  createOAuthConfig,
  listAccessibleOAuthConfigs,
} from "@/modules/oauth-library/services/oauth-library-server";

export const runtime = "nodejs";

const NO_STORE_HEADERS = { "Cache-Control": "private, no-store" };

export async function GET(): Promise<Response> {
  const auth = await requireApiUser();
  if (!auth.ok) return auth.response;

  const result = await listAccessibleOAuthConfigs(auth.supabase, auth.user.id);
  if (!result.ok) {
    const missingSchema =
      result.code === "42P01"
      || result.code === "PGRST205"
      || /oauth_configs/i.test(result.error);
    return Response.json(
      {
        error: missingSchema
          ? "OAuth Library tables are not yet provisioned. Apply migration 20261215000002_oauth_library.sql."
          : "Unable to load OAuth Library configurations.",
      },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }

  return Response.json(
    { configs: result.configs },
    { headers: NO_STORE_HEADERS },
  );
}

export async function POST(request: Request): Promise<Response> {
  const auth = await requireApiUser();
  if (!auth.ok) return auth.response;

  const body = await request.json().catch(() => null);
  const validated = validateOAuthConfigCreate(body);
  if (!validated.ok) {
    return Response.json(
      { error: validated.error },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const created = await createOAuthConfig(
    auth.supabase,
    auth.user.id,
    validated.data,
  );
  if (!created.ok) {
    return Response.json(
      { error: created.error },
      { status: created.status, headers: NO_STORE_HEADERS },
    );
  }

  return Response.json(
    { config: created.config },
    { status: 201, headers: NO_STORE_HEADERS },
  );
}
