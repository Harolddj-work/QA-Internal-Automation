const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const FORBIDDEN_METADATA_KEY_PATTERN =
  /(password|secret|token|authorization|cookie|api_?key|invite_?link)/i;

export type AdminUserRole = "user" | "admin";

export interface AdminUserProfileRecord {
  id: string;
  email: string;
  display_name: string | null;
  role: AdminUserRole;
  is_active: boolean;
  must_change_password?: boolean;
  created_at: string;
  updated_at?: string;
}

export interface InviteValidationResult {
  ok: true;
  email: string;
  displayName: string | null;
}

export interface AdminErrorDecision {
  ok: false;
  status: 400 | 404 | 409 | 500;
  error: string;
}

export interface UserPatchPayload {
  role?: AdminUserRole;
  is_active?: boolean;
  display_name?: string | null;
}

export interface AuditEntryDraft {
  actor_id: string;
  action:
    | "user.invited"
    | "user.invitation_resent"
    | "user.invitation_resend_failed"
    | "user.role_changed"
    | "user.activated"
    | "user.deactivated"
    | "user.profile_updated";
  target_type: "profile";
  target_id: string;
  metadata: Record<string, unknown>;
}

export function isAdminUuid(value: string): boolean {
  return UUID_PATTERN.test(value);
}

/**
 * Strips any secret/token/password keys recursively so audit metadata never stores credentials.
 */
export function sanitizeAuditMetadata(
  input: Record<string, unknown>,
): Record<string, unknown> {
  const clean: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    if (FORBIDDEN_METADATA_KEY_PATTERN.test(key)) {
      continue;
    }
    if (value && typeof value === "object" && !Array.isArray(value)) {
      clean[key] = sanitizeAuditMetadata(value as Record<string, unknown>);
    } else {
      clean[key] = value;
    }
  }
  return clean;
}

export function validateInvitePayload(
  body: unknown,
): InviteValidationResult | AdminErrorDecision {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, status: 400, error: "Request body must be a JSON object." };
  }

  const record = body as Record<string, unknown>;

  if (record.role !== undefined) {
    return {
      ok: false,
      status: 400,
      error:
        "Role assignment is not allowed during invitation. New employees receive the 'user' role.",
    };
  }

  if (typeof record.email !== "string") {
    return { ok: false, status: 400, error: "Employee email address is required." };
  }

  const email = record.email.trim().toLowerCase();
  if (!email || email.length > 254 || !EMAIL_PATTERN.test(email)) {
    return {
      ok: false,
      status: 400,
      error: "Enter a valid company email address.",
    };
  }

  let displayName: string | null = null;
  if (record.displayName !== undefined && record.displayName !== null) {
    if (typeof record.displayName !== "string") {
      return { ok: false, status: 400, error: "Display name must be a string." };
    }
    const trimmed = record.displayName.trim();
    if (trimmed.length > 120) {
      return {
        ok: false,
        status: 400,
        error: "Display name must be 120 characters or fewer.",
      };
    }
    displayName = trimmed || null;
  }

  return { ok: true, email, displayName };
}

export function validateUserPatchPayload(
  body: unknown,
): { ok: true; patch: UserPatchPayload } | AdminErrorDecision {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, status: 400, error: "Request body must be a JSON object." };
  }

  const record = body as Record<string, unknown>;
  const patch: UserPatchPayload = {};

  if (record.role !== undefined) {
    if (record.role !== "user" && record.role !== "admin") {
      return {
        ok: false,
        status: 400,
        error: "Invalid role. Supported roles are 'user' and 'admin'.",
      };
    }
    patch.role = record.role;
  }

  if (record.is_active !== undefined) {
    if (typeof record.is_active !== "boolean") {
      return {
        ok: false,
        status: 400,
        error: "is_active must be a boolean value.",
      };
    }
    patch.is_active = record.is_active;
  }

  if (record.display_name !== undefined) {
    if (record.display_name !== null && typeof record.display_name !== "string") {
      return {
        ok: false,
        status: 400,
        error: "display_name must be a string or null.",
      };
    }
    const trimmed =
      typeof record.display_name === "string" ? record.display_name.trim() : "";
    if (trimmed.length > 120) {
      return {
        ok: false,
        status: 400,
        error: "Display name must be 120 characters or fewer.",
      };
    }
    patch.display_name = trimmed || null;
  }

  if (
    patch.role === undefined &&
    patch.is_active === undefined &&
    patch.display_name === undefined
  ) {
    return {
      ok: false,
      status: 400,
      error: "Specify at least one field to update (role, is_active, or display_name).",
    };
  }

  return { ok: true, patch };
}

export function evaluateAdminUserMutation(input: {
  actorId: string;
  targetProfile: AdminUserProfileRecord | null;
  activeAdminCount: number;
  patch: UserPatchPayload;
}):
  | {
      ok: true;
      updates: UserPatchPayload;
      auditEvents: AuditEntryDraft[];
    }
  | AdminErrorDecision {
  const { actorId, targetProfile, activeAdminCount, patch } = input;

  if (!targetProfile) {
    return { ok: false, status: 404, error: "Employee profile not found." };
  }

  if (targetProfile.id === actorId && patch.is_active === false) {
    return {
      ok: false,
      status: 400,
      error: "You cannot deactivate your own administrator account.",
    };
  }

  if (
    targetProfile.id === actorId &&
    targetProfile.role === "admin" &&
    patch.role === "user"
  ) {
    return {
      ok: false,
      status: 400,
      error: "You cannot remove your own administrator role.",
    };
  }

  const nextRole = patch.role ?? targetProfile.role;
  const nextIsActive = patch.is_active ?? targetProfile.is_active;
  const isCurrentlyActiveAdmin =
    targetProfile.role === "admin" && targetProfile.is_active;
  const remainsActiveAdmin = nextRole === "admin" && nextIsActive;

  if (isCurrentlyActiveAdmin && !remainsActiveAdmin && activeAdminCount <= 1) {
    return {
      ok: false,
      status: 409,
      error: "Cannot demote or deactivate the last active administrator.",
    };
  }

  const updates: UserPatchPayload = {};
  const auditEvents: AuditEntryDraft[] = [];

  if (patch.role !== undefined && patch.role !== targetProfile.role) {
    updates.role = patch.role;
    auditEvents.push({
      actor_id: actorId,
      action: "user.role_changed",
      target_type: "profile",
      target_id: targetProfile.id,
      metadata: sanitizeAuditMetadata({
        email: targetProfile.email,
        previous_role: targetProfile.role,
        new_role: patch.role,
      }),
    });
  }

  if (patch.is_active !== undefined && patch.is_active !== targetProfile.is_active) {
    updates.is_active = patch.is_active;
    auditEvents.push({
      actor_id: actorId,
      action: patch.is_active ? "user.activated" : "user.deactivated",
      target_type: "profile",
      target_id: targetProfile.id,
      metadata: sanitizeAuditMetadata({
        email: targetProfile.email,
        previous_is_active: targetProfile.is_active,
        new_is_active: patch.is_active,
      }),
    });
  }

  if (
    patch.display_name !== undefined &&
    patch.display_name !== targetProfile.display_name
  ) {
    updates.display_name = patch.display_name;
    if (auditEvents.length === 0) {
      auditEvents.push({
        actor_id: actorId,
        action: "user.profile_updated",
        target_type: "profile",
        target_id: targetProfile.id,
        metadata: sanitizeAuditMetadata({
          email: targetProfile.email,
          updated_fields: ["display_name"],
        }),
      });
    }
  }

  return { ok: true, updates, auditEvents };
}

export interface InviteWorkflowDeps {
  findProfileByEmail: (email: string) => Promise<{
    profile: AdminUserProfileRecord | null;
    error: { message?: string } | null;
  }>;
  inviteUserByEmail: (
    email: string,
    options: { data?: { display_name: string }; redirectTo?: string },
  ) => Promise<{
    userId: string | null;
    error: { message?: string; status?: number } | null;
  }>;
  updateProfileDisplayName: (
    userId: string,
    displayName: string,
  ) => Promise<{ error: { message?: string } | null }>;
  writeAuditLog: (entry: AuditEntryDraft) => Promise<void>;
}

/**
 * Pure invitation execution flow used by `/api/admin/users/invite` so security
 * checks can be verified under automated unit tests without hitting live Supabase.
 */
export async function executeEmployeeInvite(
  deps: InviteWorkflowDeps,
  input: {
    actorId: string;
    body: unknown;
    redirectTo?: string;
  },
): Promise<
  | {
      ok: true;
      userId: string;
      email: string;
      role: "user";
    }
  | AdminErrorDecision
> {
  const validated = validateInvitePayload(input.body);
  if (!validated.ok) {
    return validated;
  }

  const existing = await deps.findProfileByEmail(validated.email);
  if (existing.error) {
    return {
      ok: false,
      status: 500,
      error: "Unable to check existing employee accounts.",
    };
  }
  if (existing.profile) {
    return {
      ok: false,
      status: 409,
      error:
        "An employee account with this email already exists. Use Resend Invite if they have not confirmed yet.",
    };
  }

  const invited = await deps.inviteUserByEmail(validated.email, {
    ...(validated.displayName ? { data: { display_name: validated.displayName } } : {}),
    ...(input.redirectTo ? { redirectTo: input.redirectTo } : {}),
  });

  if (invited.error || !invited.userId) {
    const raw = (invited.error?.message ?? "").toLowerCase();
    if (raw.includes("already been registered") || raw.includes("already exists")) {
      return {
        ok: false,
        status: 409,
        error: "An employee account with this email already exists.",
      };
    }
    if (invited.error?.status === 429 || raw.includes("rate limit")) {
      return {
        ok: false,
        status: 500,
        error: "Email invitation rate limit reached. Wait a moment and try again.",
      };
    }
    return {
      ok: false,
      status: 500,
      error: "Unable to send the invitation right now. Verify Supabase email settings.",
    };
  }

  if (validated.displayName) {
    await deps.updateProfileDisplayName(invited.userId, validated.displayName);
  }

  await deps.writeAuditLog({
    actor_id: input.actorId,
    action: "user.invited",
    target_type: "profile",
    target_id: invited.userId,
    metadata: sanitizeAuditMetadata({
      email: validated.email,
      assigned_role: "user",
    }),
  });

  return {
    ok: true,
    userId: invited.userId,
    email: validated.email,
    role: "user",
  };
}

/**
 * Serializes asynchronous tasks in-process so concurrent admin mutations
 * against a single server instance cannot interleave read-before-write checks.
 */
export function createSerializedRunner(): <T>(task: () => Promise<T>) => Promise<T> {
  let queue: Promise<void> = Promise.resolve();

  return async <T>(task: () => Promise<T>): Promise<T> => {
    const previous = queue;
    let release!: () => void;
    queue = new Promise<void>((resolve) => {
      release = resolve;
    });

    await previous;
    try {
      return await task();
    } finally {
      release();
    }
  };
}

export interface AdminUserPatchDeps {
  getTargetProfile: (userId: string) => Promise<{
    profile: AdminUserProfileRecord | null;
    error: { message?: string } | null;
  }>;
  countActiveAdmins: () => Promise<{
    count: number | null;
    error: { message?: string } | null;
  }>;
  updateProfile: (
    userId: string,
    updates: UserPatchPayload,
  ) => Promise<{
    profile: AdminUserProfileRecord | null;
    error: { message?: string } | null;
  }>;
  syncAuthBanStatus?: (
    userId: string,
    banned: boolean,
  ) => Promise<{ error: { message?: string } | null }>;
  writeAuditLog: (entries: AuditEntryDraft[]) => Promise<void>;
}

/**
 * Pure patch execution flow for `/api/admin/users/[userId]` with post-update
 * last-admin verification and rollback plus optional Auth ban synchronization.
 */
export async function executeAdminUserPatch(
  deps: AdminUserPatchDeps,
  input: {
    actorId: string;
    targetUserId: string;
    body: unknown;
  },
): Promise<
  | { ok: true; user: AdminUserProfileRecord }
  | AdminErrorDecision
> {
  if (!isAdminUuid(input.targetUserId)) {
    return { ok: false, status: 400, error: "Invalid user identifier." };
  }

  const parsedPatch = validateUserPatchPayload(input.body);
  if (!parsedPatch.ok) {
    return parsedPatch;
  }

  const [targetResult, countResult] = await Promise.all([
    deps.getTargetProfile(input.targetUserId),
    deps.countActiveAdmins(),
  ]);

  if (targetResult.error || countResult.error) {
    return {
      ok: false,
      status: 500,
      error: "Unable to verify administrator safety rules.",
    };
  }

  const targetProfile = targetResult.profile;
  if (!targetProfile) {
    return { ok: false, status: 404, error: "Employee profile not found." };
  }

  const decision = evaluateAdminUserMutation({
    actorId: input.actorId,
    targetProfile,
    activeAdminCount: countResult.count ?? 0,
    patch: parsedPatch.patch,
  });

  if (!decision.ok) {
    return decision;
  }

  if (Object.keys(decision.updates).length === 0) {
    return { ok: true, user: targetProfile };
  }

  const updatedResult = await deps.updateProfile(
    input.targetUserId,
    decision.updates,
  );
  if (updatedResult.error || !updatedResult.profile) {
    return {
      ok: false,
      status: 500,
      error: "Unable to update employee profile.",
    };
  }

  const wasActiveAdmin =
    targetProfile.role === "admin" && targetProfile.is_active;
  const removedActiveAdminStatus =
    decision.updates.role === "user" || decision.updates.is_active === false;

  if (wasActiveAdmin && removedActiveAdminStatus) {
    const postCount = await deps.countActiveAdmins();
    if (postCount.error || (postCount.count ?? 0) < 1) {
      await deps.updateProfile(input.targetUserId, {
        role: targetProfile.role,
        is_active: targetProfile.is_active,
        ...(decision.updates.display_name !== undefined
          ? { display_name: targetProfile.display_name }
          : {}),
      });
      return {
        ok: false,
        status: 409,
        error: "Cannot demote or deactivate the last active administrator.",
      };
    }
  }

  if (decision.updates.is_active !== undefined && deps.syncAuthBanStatus) {
    const banSync = await deps.syncAuthBanStatus(
      input.targetUserId,
      decision.updates.is_active === false,
    );
    if (banSync.error) {
      await deps.updateProfile(input.targetUserId, {
        role: targetProfile.role,
        is_active: targetProfile.is_active,
        ...(decision.updates.display_name !== undefined
          ? { display_name: targetProfile.display_name }
          : {}),
      });
      return {
        ok: false,
        status: 500,
        error: "Unable to synchronize employee account status.",
      };
    }
  }

  await deps.writeAuditLog(decision.auditEvents);
  return { ok: true, user: updatedResult.profile };
}

export interface ResendInviteDeps {
  findProfileById: (userId: string) => Promise<{
    profile: AdminUserProfileRecord | null;
    error: { message?: string } | null;
  }>;
  getAuthUserById: (userId: string) => Promise<{
    user: {
      id: string;
      email_confirmed_at?: string | null;
      confirmed_at?: string | null;
    } | null;
    error: { message?: string } | null;
  }>;
  inviteUserByEmail: (
    email: string,
    options?: { redirectTo?: string },
  ) => Promise<{ error: { message?: string; status?: number } | null }>;
  sendSetupEmail?: (email: string, redirectTo?: string) => Promise<{ error: { message?: string; status?: number } | null }>;
  writeAuditLog: (entry: AuditEntryDraft) => Promise<void>;
}

/**
 * Pure invitation resend workflow so pending-invite, confirmed-account,
 * inactive-account, and failure-audit rules are cleanly unit tested.
 */
export async function executeResendInvite(
  deps: ResendInviteDeps,
  input: {
    actorId: string;
    targetUserId: string;
    redirectTo?: string;
  },
): Promise<{ ok: true; email: string } | AdminErrorDecision> {
  if (!isAdminUuid(input.targetUserId)) {
    return { ok: false, status: 400, error: "Invalid user identifier." };
  }

  const profileResult = await deps.findProfileById(input.targetUserId);
  if (profileResult.error) {
    return { ok: false, status: 500, error: "Unable to load employee profile." };
  }
  const profile = profileResult.profile;
  if (!profile) {
    return { ok: false, status: 404, error: "Employee profile not found." };
  }
  if (!profile.is_active) {
    return {
      ok: false,
      status: 400,
      error: "Reactivate the account before resending an invitation.",
    };
  }

  if (!profile.must_change_password) {
    const authUserResult = await deps.getAuthUserById(input.targetUserId);
    if (authUserResult.error || !authUserResult.user) {
      return { ok: false, status: 500, error: "Unable to inspect employee authentication status." };
    }
    if (authUserResult.user.email_confirmed_at ?? authUserResult.user.confirmed_at) {
      return { ok: false, status: 400, error: "This employee has already confirmed their account." };
    }
  }

  const inviteResult = profile.must_change_password
    ? await deps.sendSetupEmail?.(profile.email, input.redirectTo) ?? { error: { message: "Setup email is not configured." } }
    : await deps.inviteUserByEmail(profile.email, input.redirectTo ? { redirectTo: input.redirectTo } : undefined);

  if (inviteResult.error) {
    await deps.writeAuditLog({
      actor_id: input.actorId,
      action: "user.invitation_resend_failed",
      target_type: "profile",
      target_id: profile.id,
      metadata: sanitizeAuditMetadata({ email: profile.email }),
    });
    const raw = (inviteResult.error.message ?? "").toLowerCase();
    if (inviteResult.error.status === 429 || raw.includes("rate limit")) {
      return {
        ok: false,
        status: 500,
        error: "Email invitation rate limit reached. Wait a moment and try again.",
      };
    }
    return {
      ok: false,
      status: 500,
      error: "Unable to resend the invitation right now.",
    };
  }

  await deps.writeAuditLog({
    actor_id: input.actorId,
    action: "user.invitation_resent",
    target_type: "profile",
    target_id: profile.id,
    metadata: sanitizeAuditMetadata({ email: profile.email }),
  });

  return { ok: true, email: profile.email };
}
