import { WORKBENCH_ROUTE_PATHS } from "./route-access-core.ts";

export const SUPPORTED_AUTH_CONFIRM_TYPES = ["invite", "recovery"] as const;
export type SupportedAuthConfirmType =
  (typeof SUPPORTED_AUTH_CONFIRM_TYPES)[number];

export interface InviteConfirmDeps {
  verifyOtp: (params: {
    tokenHash: string;
    type: SupportedAuthConfirmType;
  }) => Promise<{
    user: { id: string } | null;
    error: { code?: string; message?: string } | null;
  }>;
  getProfileByUserId: (userId: string) => Promise<{
    profile: { id: string; is_active: boolean } | null;
    error: { message?: string } | null;
  }>;
  signOut: () => Promise<unknown>;
}

export type InviteConfirmDecision =
  | {
      ok: true;
      redirectTo: typeof WORKBENCH_ROUTE_PATHS.setPassword;
    }
  | {
      ok: false;
      redirectTo: string;
      reason:
        | "invite-missing"
        | "invite-unsupported"
        | "invite-expired"
        | "invite-invalid"
        | "profile-error"
        | "profile-missing"
        | "account-disabled"
        | "auth-not-configured";
    };

export function isSupportedAuthConfirmType(
  value: string | null | undefined,
): value is SupportedAuthConfirmType {
  return value === "invite" || value === "recovery";
}

function normalizeTokenHash(value: string | null | undefined): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 512 || /\s/.test(trimmed)) {
    return null;
  }
  return trimmed;
}

function classifyVerifyOtpFailure(
  error: { code?: string; message?: string } | null,
): "invite-expired" | "invite-invalid" {
  const code = (error?.code ?? "").toLowerCase();
  const message = (error?.message ?? "").toLowerCase();

  if (code === "otp_expired" || message.includes("expired")) {
    return "invite-expired";
  }
  return "invite-invalid";
}

/**
 * Pure invitation/recovery token verification flow used by `GET /auth/confirm`.
 * Never trusts query-supplied user IDs, emails, roles, or redirect URLs,
 * and never logs token hashes, access tokens, or passwords.
 */
export async function executeInviteConfirm(
  deps: InviteConfirmDeps,
  input: {
    tokenHash: string | null | undefined;
    type: string | null | undefined;
  },
): Promise<InviteConfirmDecision> {
  const tokenHash = normalizeTokenHash(input.tokenHash);
  if (!tokenHash) {
    return {
      ok: false,
      reason: "invite-missing",
      redirectTo: `${WORKBENCH_ROUTE_PATHS.login}?reason=invite-missing`,
    };
  }

  const normalizedType =
    typeof input.type === "string" ? input.type.trim().toLowerCase() : "";

  if (!isSupportedAuthConfirmType(normalizedType)) {
    return {
      ok: false,
      reason: "invite-unsupported",
      redirectTo: `${WORKBENCH_ROUTE_PATHS.login}?reason=invite-unsupported`,
    };
  }

  const verified = await deps.verifyOtp({
    tokenHash,
    type: normalizedType,
  });

  if (verified.error || !verified.user?.id) {
    const reason = classifyVerifyOtpFailure(verified.error);
    return {
      ok: false,
      reason,
      redirectTo: `${WORKBENCH_ROUTE_PATHS.login}?reason=${reason}`,
    };
  }

  const profileResult = await deps.getProfileByUserId(verified.user.id);

  if (profileResult.error) {
    await deps.signOut().catch(() => undefined);
    return {
      ok: false,
      reason: "profile-error",
      redirectTo: `${WORKBENCH_ROUTE_PATHS.login}?reason=profile-error`,
    };
  }

  if (!profileResult.profile) {
    await deps.signOut().catch(() => undefined);
    return {
      ok: false,
      reason: "profile-missing",
      redirectTo: `${WORKBENCH_ROUTE_PATHS.login}?reason=profile-missing`,
    };
  }

  if (!profileResult.profile.is_active) {
    await deps.signOut().catch(() => undefined);
    return {
      ok: false,
      reason: "account-disabled",
      redirectTo: `${WORKBENCH_ROUTE_PATHS.login}?reason=account-disabled`,
    };
  }

  return {
    ok: true,
    redirectTo: WORKBENCH_ROUTE_PATHS.setPassword,
  };
}
