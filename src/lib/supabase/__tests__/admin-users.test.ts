import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  createSerializedRunner,
  evaluateAdminUserMutation,
  executeAdminUserPatch,
  executeEmployeeInvite,
  executeResendInvite,
  sanitizeAuditMetadata,
  validateInvitePayload,
  validateUserPatchPayload,
  type AdminUserProfileRecord,
  type AuditEntryDraft,
  type UserPatchPayload,
} from "../admin-users-core.ts";
import { authorizeApiCaller } from "../api-auth-core.ts";

const ADMIN_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_ADMIN_ID = "22222222-2222-4222-8222-222222222222";
const USER_ID = "33333333-3333-4333-8333-333333333333";

function makeProfile(
  overrides: Partial<AdminUserProfileRecord>,
): AdminUserProfileRecord {
  return {
    id: USER_ID,
    email: "employee@company.example",
    display_name: "Employee",
    role: "user",
    is_active: true,
    created_at: "2026-12-08T00:00:00Z",
    ...overrides,
  };
}

describe("Admin User Management, Invitations, and Audit Security (Task 2.6, mocked)", () => {
  it("1. rejects unauthorized, inactive, and non-admin callers on admin endpoints", async () => {
    const unauth = await authorizeApiCaller(
      {
        getUser: async () => ({ user: null, error: null }),
        getProfile: async () => ({ profile: null, error: null }),
      },
      { requireAdmin: true },
    );
    assert.deepEqual(unauth, {
      ok: false,
      status: 401,
      error: "Authentication required.",
    });

    const inactiveAdmin = await authorizeApiCaller(
      {
        getUser: async () => ({ user: { id: ADMIN_ID, email: "a@company.example" }, error: null }),
        getProfile: async () => ({
          profile: {
            id: ADMIN_ID,
            email: "a@company.example",
            display_name: "Inactive Admin",
            role: "admin",
            is_active: false,
          },
          error: null,
        }),
      },
      { requireAdmin: true },
    );
    assert.equal(inactiveAdmin.ok, false);
    if (!inactiveAdmin.ok) {
      assert.equal(inactiveAdmin.status, 403);
    }

    const standardUser = await authorizeApiCaller(
      {
        getUser: async () => ({ user: { id: USER_ID, email: "u@company.example" }, error: null }),
        getProfile: async () => ({
          profile: {
            id: USER_ID,
            email: "u@company.example",
            display_name: "Standard User",
            role: "user",
            is_active: true,
          },
          error: null,
        }),
      },
      { requireAdmin: true },
    );
    assert.deepEqual(standardUser, {
      ok: false,
      status: 403,
      error: "Administrator access required.",
    });
  });

  it("2. rejects client-supplied role during employee invitation", async () => {
    let inviteCalled = false;
    const result = await executeEmployeeInvite(
      {
        findProfileByEmail: async () => ({ profile: null, error: null }),
        inviteUserByEmail: async () => {
          inviteCalled = true;
          return { userId: USER_ID, error: null };
        },
        updateProfileDisplayName: async () => ({ error: null }),
        writeAuditLog: async () => undefined,
      },
      {
        actorId: ADMIN_ID,
        body: { email: "new.hire@company.example", role: "admin" },
        redirectTo: "https://workbench.company.example/login",
      },
    );

    assert.equal(inviteCalled, false);
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.equal(result.status, 400);
    }

    const badEmail = validateInvitePayload({ email: "not-an-email" });
    assert.equal(badEmail.ok, false);
  });

  it("3. allows admin to invite a normal user and records non-secret audit entry", async () => {
    const audits: AuditEntryDraft[] = [];
    let capturedRedirect: string | undefined;

    const result = await executeEmployeeInvite(
      {
        findProfileByEmail: async () => ({ profile: null, error: null }),
        inviteUserByEmail: async (_email, options) => {
          capturedRedirect = options.redirectTo;
          return { userId: USER_ID, error: null };
        },
        updateProfileDisplayName: async () => ({ error: null }),
        writeAuditLog: async (entry) => {
          audits.push(entry);
        },
      },
      {
        actorId: ADMIN_ID,
        body: { email: "  New.QA@Company.Example  ", displayName: "New QA" },
        redirectTo: "https://workbench.company.example/login",
      },
    );

    assert.deepEqual(result, {
      ok: true,
      userId: USER_ID,
      email: "new.qa@company.example",
      role: "user",
    });
    assert.equal(capturedRedirect, "https://workbench.company.example/login");
    assert.equal(audits.length, 1);
    assert.equal(audits[0]!.action, "user.invited");
    assert.equal(audits[0]!.actor_id, ADMIN_ID);
    assert.equal(audits[0]!.target_id, USER_ID);
    assert.equal(audits[0]!.metadata.assigned_role, "user");
  });

  it("4. prevents administrator self-deactivation and self-demotion", () => {
    const adminProfile = makeProfile({
      id: ADMIN_ID,
      email: "admin@company.example",
      role: "admin",
      is_active: true,
    });

    const selfDeactivate = evaluateAdminUserMutation({
      actorId: ADMIN_ID,
      targetProfile: adminProfile,
      activeAdminCount: 2,
      patch: { is_active: false },
    });
    assert.equal(selfDeactivate.ok, false);
    if (!selfDeactivate.ok) {
      assert.equal(selfDeactivate.status, 400);
    }

    const selfDemote = evaluateAdminUserMutation({
      actorId: ADMIN_ID,
      targetProfile: adminProfile,
      activeAdminCount: 2,
      patch: { role: "user" },
    });
    assert.equal(selfDemote.ok, false);
    if (!selfDemote.ok) {
      assert.equal(selfDemote.status, 400);
    }
  });

  it("5. prevents the last active administrator from being demoted or deactivated", () => {
    const soleTargetAdmin = makeProfile({
      id: OTHER_ADMIN_ID,
      email: "sole.admin@company.example",
      role: "admin",
      is_active: true,
    });

    const demoteLast = evaluateAdminUserMutation({
      actorId: ADMIN_ID,
      targetProfile: soleTargetAdmin,
      activeAdminCount: 1,
      patch: { role: "user" },
    });
    assert.equal(demoteLast.ok, false);
    if (!demoteLast.ok) {
      assert.equal(demoteLast.status, 409);
    }

    const deactivateLast = evaluateAdminUserMutation({
      actorId: ADMIN_ID,
      targetProfile: soleTargetAdmin,
      activeAdminCount: 1,
      patch: { is_active: false },
    });
    assert.equal(deactivateLast.ok, false);
    if (!deactivateLast.ok) {
      assert.equal(deactivateLast.status, 409);
    }
  });

  it("6. validates allowed roles and produces clean role/status audit events", () => {
    const invalidRole = validateUserPatchPayload({ role: "superadmin" });
    assert.equal(invalidRole.ok, false);

    const validUpdate = evaluateAdminUserMutation({
      actorId: ADMIN_ID,
      targetProfile: makeProfile({ id: USER_ID, role: "user", is_active: true }),
      activeAdminCount: 1,
      patch: { role: "admin" },
    });
    assert.equal(validUpdate.ok, true);
    if (validUpdate.ok) {
      assert.deepEqual(validUpdate.updates, { role: "admin" });
      assert.equal(validUpdate.auditEvents[0]?.action, "user.role_changed");
      assert.equal(validUpdate.auditEvents[0]?.metadata.previous_role, "user");
      assert.equal(validUpdate.auditEvents[0]?.metadata.new_role, "admin");
    }
  });

  it("7. strips secret/token/password keys from audit metadata", () => {
    const cleaned = sanitizeAuditMetadata({
      email: "qa@company.example",
      assigned_role: "user",
      password: "do-not-store",
      secretKey: "sb_secret_123",
      access_token: "jwt-123",
      invite_link: "https://example.supabase.co/verify?token=abc",
      nested: {
        refreshToken: "rt-123",
        safeField: "ok",
      },
    });

    assert.deepEqual(cleaned, {
      email: "qa@company.example",
      assigned_role: "user",
      nested: { safeField: "ok" },
    });
  });

  it("8. serializes concurrent PATCH requests so two admins cannot simultaneously drop active admin count to zero", async () => {
    const store = new Map<string, AdminUserProfileRecord>([
      [
        ADMIN_ID,
        makeProfile({
          id: ADMIN_ID,
          email: "admin1@company.example",
          role: "admin",
          is_active: true,
        }),
      ],
      [
        OTHER_ADMIN_ID,
        makeProfile({
          id: OTHER_ADMIN_ID,
          email: "admin2@company.example",
          role: "admin",
          is_active: true,
        }),
      ],
    ]);
    const writtenAudits: AuditEntryDraft[] = [];
    const runSerialized = createSerializedRunner();

    const makePatchCall = (actorId: string, targetUserId: string, body: unknown) =>
      runSerialized(() =>
        executeAdminUserPatch(
          {
            getTargetProfile: async (id) => ({
              profile: store.get(id) ?? null,
              error: null,
            }),
            countActiveAdmins: async () => {
              // Intentional microtask yield to simulate concurrent DB timing if unlocked.
              await Promise.resolve();
              let count = 0;
              for (const row of store.values()) {
                if (row.role === "admin" && row.is_active) {
                  count += 1;
                }
              }
              return { count, error: null };
            },
            updateProfile: async (id, updates: UserPatchPayload) => {
              const current = store.get(id);
              if (!current) {
                return { profile: null, error: { message: "not found" } };
              }
              const next: AdminUserProfileRecord = {
                ...current,
                ...updates,
              };
              store.set(id, next);
              return { profile: next, error: null };
            },
            writeAuditLog: async (entries) => {
              writtenAudits.push(...entries);
            },
          },
          { actorId, targetUserId, body },
        ),
      );

    // Admin 1 tries to deactivate Admin 2 at the same moment Admin 2 tries to deactivate Admin 1.
    const [firstResult, secondResult] = await Promise.all([
      makePatchCall(ADMIN_ID, OTHER_ADMIN_ID, { is_active: false }),
      makePatchCall(OTHER_ADMIN_ID, ADMIN_ID, { role: "user" }),
    ]);

    const okCount = [firstResult, secondResult].filter((r) => r.ok).length;
    const conflictCount = [firstResult, secondResult].filter(
      (r) => !r.ok && r.status === 409,
    ).length;

    assert.equal(okCount, 1);
    assert.equal(conflictCount, 1);

    const remainingAdmins = [...store.values()].filter(
      (p) => p.role === "admin" && p.is_active,
    );
    assert.equal(remainingAdmins.length, 1);
    assert.equal(writtenAudits.length, 1);
  });

  it("9. rolls back post-update last-admin violation and writes zero audit logs if active admin count hits zero", async () => {
    let profile: AdminUserProfileRecord = makeProfile({
      id: OTHER_ADMIN_ID,
      email: "admin2@company.example",
      role: "admin",
      is_active: true,
    });
    let countReads = 0;
    const audits: AuditEntryDraft[] = [];

    const result = await executeAdminUserPatch(
      {
        getTargetProfile: async () => ({ profile, error: null }),
        countActiveAdmins: async () => {
          countReads += 1;
          // Simulate stale read=2 before write, then external concurrent demotion => 0 after write.
          return { count: countReads === 1 ? 2 : 0, error: null };
        },
        updateProfile: async (_id, updates) => {
          profile = { ...profile, ...updates };
          return { profile, error: null };
        },
        writeAuditLog: async (entries) => {
          audits.push(...entries);
        },
      },
      {
        actorId: ADMIN_ID,
        targetUserId: OTHER_ADMIN_ID,
        body: { role: "user" },
      },
    );

    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.equal(result.status, 409);
    }
    assert.equal(profile.role, "admin");
    assert.equal(profile.is_active, true);
    assert.equal(audits.length, 0);
  });

  it("10. syncs Supabase Auth ban status on deactivation and rolls back cleanly without success audit if sync fails", async () => {
    let profile = makeProfile({ id: USER_ID, role: "user", is_active: true });
    const banCalls: boolean[] = [];
    const audits: AuditEntryDraft[] = [];

    const failSync = await executeAdminUserPatch(
      {
        getTargetProfile: async () => ({ profile, error: null }),
        countActiveAdmins: async () => ({ count: 1, error: null }),
        updateProfile: async (_id, updates) => {
          profile = { ...profile, ...updates };
          return { profile, error: null };
        },
        syncAuthBanStatus: async (_id, banned) => {
          banCalls.push(banned);
          return { error: { message: "auth down" } };
        },
        writeAuditLog: async (entries) => {
          audits.push(...entries);
        },
      },
      { actorId: ADMIN_ID, targetUserId: USER_ID, body: { is_active: false } },
    );

    assert.equal(failSync.ok, false);
    if (!failSync.ok) {
      assert.equal(failSync.status, 500);
    }
    assert.deepEqual(banCalls, [true]);
    assert.equal(profile.is_active, true);
    assert.equal(audits.length, 0);

    const okSync = await executeAdminUserPatch(
      {
        getTargetProfile: async () => ({ profile, error: null }),
        countActiveAdmins: async () => ({ count: 1, error: null }),
        updateProfile: async (_id, updates) => {
          profile = { ...profile, ...updates };
          return { profile, error: null };
        },
        syncAuthBanStatus: async (_id, banned) => {
          banCalls.push(banned);
          return { error: null };
        },
        writeAuditLog: async (entries) => {
          audits.push(...entries);
        },
      },
      { actorId: ADMIN_ID, targetUserId: USER_ID, body: { is_active: false } },
    );

    assert.equal(okSync.ok, true);
    assert.deepEqual(banCalls, [true, true]);
    assert.equal(profile.is_active, false);
    assert.equal(audits[0]?.action, "user.deactivated");
  });

  it("11. enforces resend-invite rules for active pending vs confirmed vs inactive employees and failed attempts", async () => {
    const audits: AuditEntryDraft[] = [];
    let sentCount = 0;

    // Confirmed account must be rejected.
    const confirmedResult = await executeResendInvite(
      {
        findProfileById: async () => ({
          profile: makeProfile({ id: USER_ID, is_active: true }),
          error: null,
        }),
        getAuthUserById: async () => ({
          user: { id: USER_ID, email_confirmed_at: "2026-12-08T01:00:00Z" },
          error: null,
        }),
        inviteUserByEmail: async () => {
          sentCount += 1;
          return { error: null };
        },
        writeAuditLog: async (entry) => {
          audits.push(entry);
        },
      },
      { actorId: ADMIN_ID, targetUserId: USER_ID },
    );
    assert.equal(confirmedResult.ok, false);
    if (!confirmedResult.ok) {
      assert.equal(confirmedResult.status, 400);
    }
    assert.equal(sentCount, 0);

    // Inactive account must be rejected.
    const inactiveResult = await executeResendInvite(
      {
        findProfileById: async () => ({
          profile: makeProfile({ id: USER_ID, is_active: false }),
          error: null,
        }),
        getAuthUserById: async () => ({ user: { id: USER_ID }, error: null }),
        inviteUserByEmail: async () => {
          sentCount += 1;
          return { error: null };
        },
        writeAuditLog: async (entry) => {
          audits.push(entry);
        },
      },
      { actorId: ADMIN_ID, targetUserId: USER_ID },
    );
    assert.equal(inactiveResult.ok, false);
    assert.equal(sentCount, 0);

    // Provider error logs distinct failure action rather than success.
    const failResend = await executeResendInvite(
      {
        findProfileById: async () => ({
          profile: makeProfile({ id: USER_ID, is_active: true }),
          error: null,
        }),
        getAuthUserById: async () => ({
          user: { id: USER_ID, email_confirmed_at: null, confirmed_at: null },
          error: null,
        }),
        inviteUserByEmail: async () => ({
          error: { message: "SMTP error", status: 500 },
        }),
        writeAuditLog: async (entry) => {
          audits.push(entry);
        },
      },
      { actorId: ADMIN_ID, targetUserId: USER_ID },
    );
    assert.equal(failResend.ok, false);
    assert.equal(audits[0]?.action, "user.invitation_resend_failed");

    // Active unconfirmed account succeeds with redirectTo.
    let capturedRedirect: string | undefined;
    const okResend = await executeResendInvite(
      {
        findProfileById: async () => ({
          profile: makeProfile({
            id: USER_ID,
            email: "pending@company.example",
            is_active: true,
          }),
          error: null,
        }),
        getAuthUserById: async () => ({
          user: { id: USER_ID, email_confirmed_at: null, confirmed_at: null },
          error: null,
        }),
        inviteUserByEmail: async (_email, options) => {
          sentCount += 1;
          capturedRedirect = options?.redirectTo;
          return { error: null };
        },
        writeAuditLog: async (entry) => {
          audits.push(entry);
        },
      },
      {
        actorId: ADMIN_ID,
        targetUserId: USER_ID,
        redirectTo: "https://qa.company.example/login",
      },
    );
    assert.deepEqual(okResend, { ok: true, email: "pending@company.example" });
    assert.equal(sentCount, 1);
    assert.equal(capturedRedirect, "https://qa.company.example/login");
    assert.equal(audits[1]?.action, "user.invitation_resent");
  });

  it("resends a setup link while an employee still has a temporary password", async () => {
    const redirectTo = "https://qa.company.example/auth/confirm";
    const result = await executeResendInvite({
      findProfileById: async () => ({
        profile: makeProfile({ id: USER_ID, email: "pending@company.example", must_change_password: true }),
        error: null,
      }),
      getAuthUserById: async () => assert.fail("Temporary-password status controls this invitation."),
      inviteUserByEmail: async () => assert.fail("Expected the password setup email."),
      sendSetupEmail: async (email, destination) => {
        assert.equal(email, "pending@company.example");
        assert.equal(destination, redirectTo);
        return { error: null };
      },
      writeAuditLog: async (entry) => assert.equal(entry.action, "user.invitation_resent"),
    }, { actorId: ADMIN_ID, targetUserId: USER_ID, redirectTo });
    assert.deepEqual(result, { ok: true, email: "pending@company.example" });
  });
});
