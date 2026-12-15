import "server-only";

import { cache } from "react";
import type { User } from "@supabase/supabase-js";
import { redirect } from "next/navigation";
import { APP_ROUTES } from "@/shared/constants/constants";
import { evaluateServerPageAccess } from "@/infrastructure/supabase/route-access-core";
import { createSupabaseServerClient } from "@/infrastructure/supabase/server";
import type { AuthProfile, UserRole } from "@/shared/types";

export interface AuthenticatedUserContext {
  user: User;
  profile: AuthProfile;
  mustChangePassword: boolean;
}

export type VerifiedSessionLookup =
  | {
      status: "authenticated";
      user: User;
      profile: AuthProfile;
      mustChangePassword: boolean;
    }
  | {
      status: "unauthenticated";
    }
  | {
      status: "inactive";
    }
  | {
      status: "profile-missing";
    }
  | {
      status: "error";
    };

function buildVerifiedProfile(
  row: {
    id: string;
    email: unknown;
    display_name: unknown;
    role: unknown;
    is_active: unknown;
  },
  authUser: User,
): AuthProfile {
  const email =
    typeof row.email === "string" && row.email.trim().length > 0
      ? row.email.trim()
      : authUser.email?.trim() ?? "";
  const displayName =
    typeof row.display_name === "string" && row.display_name.trim().length > 0
      ? row.display_name.trim()
      : null;
  const role: UserRole = row.role === "admin" ? "admin" : "user";

  return {
    id: row.id,
    email,
    display_name: displayName,
    role,
    is_active: Boolean(row.is_active),
  };
}

/**
 * Verifies the current Supabase Auth user and fetches their corresponding
 * `public.profiles` row on the server without redirecting.
 * Never derives role or activation status from auth metadata or client state.
 */
export const getVerifiedUserContext = cache(async (): Promise<VerifiedSessionLookup> => {
  let supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>;
  try {
    supabase = await createSupabaseServerClient();
  } catch {
    return { status: "error" };
  }

  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();

  if (userError || !user) {
    return { status: "unauthenticated" };
  }

  const { data: profileRow, error: profileError } = await supabase
    .from("profiles")
    .select("id, email, display_name, role, is_active, must_change_password")
    .eq("id", user.id)
    .maybeSingle();

  if (profileError) {
    return { status: "error" };
  }

  if (!profileRow) {
    await supabase.auth.signOut().catch(() => undefined);
    return { status: "profile-missing" };
  }

  const profile = buildVerifiedProfile(profileRow, user);

  if (!profile.is_active) {
    await supabase.auth.signOut().catch(() => undefined);
    return { status: "inactive" };
  }

  return {
    status: "authenticated",
    user,
    profile,
    mustChangePassword: profileRow.must_change_password === true,
  };
});

/**
 * Enforces authenticated + active-profile access inside Server Components and layouts.
 * Optionally enforces `role === 'admin'`, redirecting non-admins to `/dashboard`.
 */
export async function requireUser(options?: {
  requireAdmin?: boolean;
  allowPasswordSetup?: boolean;
}): Promise<AuthenticatedUserContext> {
  const result = await getVerifiedUserContext();

  const decision = evaluateServerPageAccess({
    status: result.status,
    role: result.status === "authenticated" ? result.profile.role : null,
    requireAdmin: options?.requireAdmin,
    mustChangePassword: result.status === "authenticated" && result.mustChangePassword,
    allowPasswordSetup: options?.allowPasswordSetup,
  });

  if (!decision.allow) {
    redirect(decision.redirectTo);
  }

  if (result.status !== "authenticated") {
    redirect(APP_ROUTES.login);
  }

  return {
    user: result.user,
    profile: result.profile,
    mustChangePassword: result.mustChangePassword,
  };
}

/**
 * Convenience guard for admin-only Server Components.
 */
export async function requireAdminUser(): Promise<AuthenticatedUserContext> {
  return requireUser({ requireAdmin: true });
}
