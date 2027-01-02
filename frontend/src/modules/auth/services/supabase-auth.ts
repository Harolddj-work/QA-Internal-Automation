import type { AuthError, SupabaseClient, User } from "@supabase/supabase-js";
import { getSupabasePublicConfig } from "@/config/env";
import {
  mapAuthErrorDetails,
  resolveProfileFromSupabaseDeps,
} from "@/infrastructure/supabase/auth-flow-core";
import { createSupabaseBrowserClient } from "@/infrastructure/supabase/client";
import type { AuthErrorCode, AuthProfile, AuthUser } from "@/shared/types";

export type ProfileResolution =
  | {
      status: "authenticated";
      user: AuthUser;
      profile: AuthProfile;
    }
  | {
      status: "inactive";
      message: string;
    }
  | {
      status: "error";
      code: AuthErrorCode;
      message: string;
    };

export function isSupabaseAuthConfigured(): boolean {
  try {
    getSupabasePublicConfig();
    return true;
  } catch {
    return false;
  }
}

export function getSupabaseBrowserClientSafe():
  | { ok: true; client: SupabaseClient }
  | { ok: false; code: AuthErrorCode; message: string } {
  try {
    return { ok: true, client: createSupabaseBrowserClient() };
  } catch (error) {
    const message =
      error instanceof Error && error.message.startsWith("Supabase configuration error:")
        ? error.message
        : "Authentication service is not configured for this environment.";
    return {
      ok: false,
      code: "NOT_CONFIGURED",
      message,
    };
  }
}

export function mapSupabaseAuthError(error: AuthError | Error | unknown): {
  code: AuthErrorCode;
  message: string;
} {
  return mapAuthErrorDetails(error);
}

/**
 * Loads the caller's row from `public.profiles` using the publishable-key browser client
 * (subject to RLS), signs the user out if their profile is missing or inactive (`is_active = false`),
 * and never falls back to client-controlled auth metadata for role or activation state.
 */
export async function resolveUserProfile(
  supabase: SupabaseClient,
  authUser: Pick<User, "id" | "email">,
): Promise<ProfileResolution> {
  const resolution = await resolveProfileFromSupabaseDeps({
    authUser: { id: authUser.id, email: authUser.email },
    fetchProfile: async (userId) => {
      const { data, error } = await supabase
        .from("profiles")
        .select("id, email, display_name, role, is_active")
        .eq("id", userId)
        .maybeSingle();
      return { data, error };
    },
    signOut: () => supabase.auth.signOut(),
  });

  if (resolution.status !== "authenticated") {
    return resolution;
  }

  const profile: AuthProfile = resolution.profile;

  const user: AuthUser = {
    id: profile.id,
    identifier: profile.email || profile.id,
    displayName: profile.display_name ?? undefined,
    email: profile.email || undefined,
    role: profile.role,
    isActive: true,
  };

  return {
    status: "authenticated",
    user,
    profile,
  };
}
