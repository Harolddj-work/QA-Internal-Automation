import "server-only";

import type { User } from "@supabase/supabase-js";
import {
  authorizeApiCaller,
  type ApiAuthProfile,
} from "@/infrastructure/supabase/api-auth-core";
import { createSupabaseServerClient } from "@/infrastructure/supabase/server";

export type ApiAuthGuardResult =
  | {
      ok: true;
      supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>;
      user: User;
      profile: ApiAuthProfile;
    }
  | {
      ok: false;
      response: Response;
    };

function apiErrorResponse(message: string, status: number): Response {
  return Response.json(
    { error: message },
    {
      status,
      headers: { "Cache-Control": "private, no-store" },
    },
  );
}

/**
 * Authenticates and authorizes Next.js Route Handler callers using the SSR
 * publishable-key Supabase client (`getUser()` + `public.profiles`), returning
 * consistent `401`, `403`, or `500` JSON responses on denial.
 */
export async function requireApiUser(options?: {
  requireAdmin?: boolean;
}): Promise<ApiAuthGuardResult> {
  let supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>;
  try {
    supabase = await createSupabaseServerClient();
  } catch {
    return {
      ok: false,
      response: apiErrorResponse("Authentication service is not configured.", 500),
    };
  }

  let verifiedUser: User | null = null;

  const decision = await authorizeApiCaller(
    {
      getUser: async () => {
        const { data, error } = await supabase.auth.getUser();
        verifiedUser = data.user ?? null;
        return {
          user: data.user ? { id: data.user.id, email: data.user.email } : null,
          error,
        };
      },
      getProfile: async (userId) => {
        const { data, error } = await supabase
          .from("profiles")
          .select("id, email, display_name, role, is_active, must_change_password")
          .eq("id", userId)
          .maybeSingle();
        return { profile: data, error };
      },
    },
    options,
  );

  if (!decision.ok) {
    return {
      ok: false,
      response: apiErrorResponse(decision.error, decision.status),
    };
  }

  if (!verifiedUser) {
    return {
      ok: false,
      response: apiErrorResponse("Authentication required.", 401),
    };
  }

  return {
    ok: true,
    supabase,
    user: verifiedUser,
    profile: decision.profile,
  };
}

export async function requireApiAdminUser(): Promise<ApiAuthGuardResult> {
  return requireApiUser({ requireAdmin: true });
}
