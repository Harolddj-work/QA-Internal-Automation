import { validatePasswordSetup } from "../../modules/auth/services/auth-validation.ts";
import { WORKBENCH_ROUTE_PATHS } from "./route-access-core.ts";

export type CoreAuthErrorCode =
  | "NOT_CONFIGURED"
  | "INVALID_CREDENTIALS"
  | "ACCOUNT_INACTIVE"
  | "PROFILE_MISSING"
  | "SESSION_EXPIRED"
  | "NETWORK_ERROR"
  | "SERVICE_UNAVAILABLE"
  | "VALIDATION_ERROR"
  | "UNEXPECTED_ERROR";

export interface CoreAuthProfile {
  id: string;
  email: string;
  display_name: string | null;
  role: "admin" | "user";
  is_active: boolean;
}

export type CoreProfileResolution =
  | {
      status: "authenticated";
      profile: CoreAuthProfile;
    }
  | {
      status: "inactive";
      message: string;
    }
  | {
      status: "error";
      code: CoreAuthErrorCode;
      message: string;
    };

export function mapAuthErrorDetails(error: unknown): {
  code: CoreAuthErrorCode;
  message: string;
} {
  const rawMessage =
    error && typeof error === "object" && "message" in error && typeof error.message === "string"
      ? error.message
      : "";
  const lower = rawMessage.toLowerCase();
  const status =
    error && typeof error === "object" && "status" in error && typeof error.status === "number"
      ? error.status
      : undefined;
  const authCode =
    error && typeof error === "object" && "code" in error && typeof error.code === "string"
      ? error.code.toLowerCase()
      : "";

  if (lower.startsWith("supabase configuration error:")) {
    return { code: "NOT_CONFIGURED", message: rawMessage };
  }

  if (
    lower.includes("failed to fetch") ||
    lower.includes("networkerror") ||
    lower.includes("network request failed") ||
    lower.includes("load failed") ||
    status === 0
  ) {
    return {
      code: "NETWORK_ERROR",
      message:
        "Unable to reach the authentication service. Check your network connection and try again.",
    };
  }

  if (
    authCode === "invalid_credentials" ||
    lower.includes("invalid login credentials") ||
    lower.includes("invalid_credentials")
  ) {
    return {
      code: "INVALID_CREDENTIALS",
      message: "Invalid email or password.",
    };
  }

  if (authCode === "user_banned" || lower.includes("user is banned")) {
    return {
      code: "ACCOUNT_INACTIVE",
      message:
        "Your account is inactive and cannot access the workbench. Contact an administrator.",
    };
  }

  if (authCode === "email_not_confirmed" || lower.includes("email not confirmed")) {
    return {
      code: "INVALID_CREDENTIALS",
      message: "Your email address is not confirmed yet. Contact an administrator.",
    };
  }

  if (
    authCode === "weak_password" ||
    lower.includes("weak_password") ||
    lower.includes("password should be at least")
  ) {
    return {
      code: "VALIDATION_ERROR",
      message:
        "Choose a stronger password that meets the minimum security requirements.",
    };
  }

  if (authCode === "same_password" || lower.includes("different from the old password")) {
    return {
      code: "VALIDATION_ERROR",
      message: "Choose a new password that is different from your previous password.",
    };
  }

  if (
    authCode === "session_not_found" ||
    lower.includes("auth session missing") ||
    lower.includes("session_not_found")
  ) {
    return {
      code: "SESSION_EXPIRED",
      message:
        "Your session has expired. Open your invitation link again or sign in.",
    };
  }

  if (status === 429 || authCode === "over_request_rate_limit" || lower.includes("rate limit")) {
    return {
      code: "SERVICE_UNAVAILABLE",
      message: "Too many authentication attempts. Wait a moment and try again.",
    };
  }

  if (status && status >= 500) {
    return {
      code: "SERVICE_UNAVAILABLE",
      message:
        "The authentication service is temporarily unavailable. Please try again shortly.",
    };
  }

  return {
    code: "UNEXPECTED_ERROR",
    message: "Authentication could not be completed. Please try again.",
  };
}

/**
 * Pure auth-and-profile resolver used by `supabase-auth.ts` so valid sign-in,
 * invalid credentials, missing/inactive profiles, and session invalidation are unit-tested.
 */
export async function resolveProfileFromSupabaseDeps(deps: {
  authUser: { id: string; email?: string | null };
  fetchProfile: (userId: string) => Promise<{
    data: {
      id: string;
      email: unknown;
      display_name: unknown;
      role: unknown;
      is_active: unknown;
    } | null;
    error: unknown;
  }>;
  signOut: () => Promise<unknown>;
}): Promise<CoreProfileResolution> {
  const { data, error } = await deps.fetchProfile(deps.authUser.id);

  if (error) {
    const mapped = mapAuthErrorDetails(error);
    return {
      status: "error",
      code: mapped.code === "NETWORK_ERROR" ? "NETWORK_ERROR" : "UNEXPECTED_ERROR",
      message:
        mapped.code === "NETWORK_ERROR"
          ? mapped.message
          : "Unable to verify your workspace profile. Please try again or contact an administrator.",
    };
  }

  if (!data) {
    await deps.signOut().catch(() => undefined);
    return {
      status: "error",
      code: "PROFILE_MISSING",
      message:
        "Your workspace profile could not be found. Contact an administrator to complete account setup.",
    };
  }

  const email =
    typeof data.email === "string" && data.email.trim().length > 0
      ? data.email.trim()
      : deps.authUser.email?.trim() ?? "";
  const displayName =
    typeof data.display_name === "string" && data.display_name.trim().length > 0
      ? data.display_name.trim()
      : null;
  const role = data.role === "admin" ? "admin" : "user";
  const isActive = Boolean(data.is_active);

  if (!isActive) {
    await deps.signOut().catch(() => undefined);
    return {
      status: "inactive",
      message:
        "Your account is inactive and cannot access the workbench. Contact an administrator.",
    };
  }

  return {
    status: "authenticated",
    profile: {
      id: data.id,
      email,
      display_name: displayName,
      role,
      is_active: true,
    },
  };
}

export interface PasswordSetupDeps {
  getCurrentUser: () => Promise<{
    user: { id: string; email?: string | null } | null;
    error: unknown;
  }>;
  updateUserPassword: (password: string) => Promise<{
    user: { id: string; email?: string | null } | null;
    error: unknown;
  }>;
  fetchProfile: (userId: string) => Promise<{
    data: {
      id: string;
      email: unknown;
      display_name: unknown;
      role: unknown;
      is_active: unknown;
    } | null;
    error: unknown;
  }>;
  signOut: () => Promise<unknown>;
}

export type PasswordSetupOutcome =
  | {
      ok: true;
      profile: CoreAuthProfile;
      redirectTo: typeof WORKBENCH_ROUTE_PATHS.dashboard;
    }
  | {
      ok: false;
      status:
        | "validation-error"
        | "unauthenticated"
        | "inactive"
        | "profile-missing"
        | "error";
      message: string;
      fieldErrors?: { password?: string; confirmPassword?: string };
      redirectTo?: string;
    };

/**
 * Pure password-setup execution flow used by `/set-password`:
 * verifies an active Supabase session, updates the user's password via Supabase Auth,
 * re-verifies the database profile + activation state without changing role,
 * and redirects to the Workbench dashboard.
 */
export async function executePasswordSetup(
  deps: PasswordSetupDeps,
  input: { password: string; confirmPassword: string },
): Promise<PasswordSetupOutcome> {
  const validation = validatePasswordSetup(input);
  if (!validation.valid) {
    return {
      ok: false,
      status: "validation-error",
      message:
        validation.errors.password ??
        validation.errors.confirmPassword ??
        "Check the password fields and try again.",
      fieldErrors: validation.errors,
    };
  }

  const current = await deps.getCurrentUser();
  if (current.error || !current.user?.id) {
    return {
      ok: false,
      status: "unauthenticated",
      message:
        "Your invitation session is missing or has expired. Open your invitation link again or sign in.",
      redirectTo: `${WORKBENCH_ROUTE_PATHS.login}?reason=session-expired`,
    };
  }

  const preCheck = await resolveProfileFromSupabaseDeps({
    authUser: current.user,
    fetchProfile: deps.fetchProfile,
    signOut: deps.signOut,
  });

  if (preCheck.status === "inactive") {
    return {
      ok: false,
      status: "inactive",
      message: preCheck.message,
      redirectTo: `${WORKBENCH_ROUTE_PATHS.login}?reason=account-disabled`,
    };
  }
  if (preCheck.status === "error") {
    if (preCheck.code === "PROFILE_MISSING") {
      return {
        ok: false,
        status: "profile-missing",
        message: preCheck.message,
        redirectTo: `${WORKBENCH_ROUTE_PATHS.login}?reason=profile-missing`,
      };
    }
    return {
      ok: false,
      status: "error",
      message: preCheck.message,
    };
  }

  const updated = await deps.updateUserPassword(input.password);
  if (updated.error || !updated.user?.id) {
    const mapped = mapAuthErrorDetails(updated.error);
    if (mapped.code === "SESSION_EXPIRED") {
      return {
        ok: false,
        status: "unauthenticated",
        message: mapped.message,
        redirectTo: `${WORKBENCH_ROUTE_PATHS.login}?reason=session-expired`,
      };
    }
    return {
      ok: false,
      status: "error",
      message:
        mapped.code === "VALIDATION_ERROR" ||
        mapped.code === "NETWORK_ERROR" ||
        mapped.code === "SERVICE_UNAVAILABLE"
          ? mapped.message
          : "Unable to save your password right now. Please try again.",
    };
  }

  const postCheck = await resolveProfileFromSupabaseDeps({
    authUser: updated.user,
    fetchProfile: deps.fetchProfile,
    signOut: deps.signOut,
  });

  if (postCheck.status === "inactive") {
    return {
      ok: false,
      status: "inactive",
      message: postCheck.message,
      redirectTo: `${WORKBENCH_ROUTE_PATHS.login}?reason=account-disabled`,
    };
  }

  if (postCheck.status === "error") {
    return {
      ok: false,
      status:
        postCheck.code === "PROFILE_MISSING" ? "profile-missing" : "error",
      message: postCheck.message,
      redirectTo:
        postCheck.code === "PROFILE_MISSING"
          ? `${WORKBENCH_ROUTE_PATHS.login}?reason=profile-missing`
          : undefined,
    };
  }

  return {
    ok: true,
    profile: postCheck.profile,
    redirectTo: WORKBENCH_ROUTE_PATHS.dashboard,
  };
}
