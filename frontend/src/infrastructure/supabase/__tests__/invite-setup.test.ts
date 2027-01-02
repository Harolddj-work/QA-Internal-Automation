import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  PASSWORD_MIN_LENGTH,
  validatePasswordSetup,
} from "../../../modules/auth/services/auth-validation.ts";
import { executeEmployeeInvite } from "../admin-users-core.ts";
import { executePasswordSetup } from "../auth-flow-core.ts";
import { executeInviteConfirm } from "../invite-confirm-core.ts";
import {
  evaluateProxyAccess,
  evaluateServerPageAccess,
  WORKBENCH_ROUTE_PATHS,
} from "../route-access-core.ts";

const USER_ID = "33333333-3333-4333-8333-333333333333";
const ADMIN_ID = "11111111-1111-4111-8111-111111111111";

describe("Invitation Confirmation & Initial Password Setup (Task 2.8, mocked)", () => {
  it("1. confirms valid invite and recovery tokens with active profiles and redirects to /set-password", async () => {
    for (const tokenType of ["invite", "recovery"] as const) {
      let verifiedPayload: { tokenHash: string; type: string } | null = null;
      let signOutCalls = 0;

      const decision = await executeInviteConfirm(
        {
          verifyOtp: async (params) => {
            verifiedPayload = params;
            return { user: { id: USER_ID }, error: null };
          },
          getProfileByUserId: async () => ({
            profile: { id: USER_ID, is_active: true },
            error: null,
          }),
          signOut: async () => {
            signOutCalls += 1;
          },
        },
        { tokenHash: "hash_valid_123", type: tokenType },
      );

      assert.deepEqual(verifiedPayload, {
        tokenHash: "hash_valid_123",
        type: tokenType,
      });
      assert.equal(signOutCalls, 0);
      assert.deepEqual(decision, {
        ok: true,
        redirectTo: WORKBENCH_ROUTE_PATHS.setPassword,
      });
    }
  });

  it("2. rejects missing, malformed, unsupported, expired, invalid, and already-used confirmation tokens", async () => {
    let verifyCalled = 0;
    const baseDeps = {
      verifyOtp: async () => {
        verifyCalled += 1;
        return { user: null, error: { message: "Token has expired or is invalid" } };
      },
      getProfileByUserId: async () => ({ profile: null, error: null }),
      signOut: async () => undefined,
    };

    const missing = await executeInviteConfirm(baseDeps, {
      tokenHash: "",
      type: "invite",
    });
    assert.deepEqual(missing, {
      ok: false,
      reason: "invite-missing",
      redirectTo: `${WORKBENCH_ROUTE_PATHS.login}?reason=invite-missing`,
    });

    const whitespaceToken = await executeInviteConfirm(baseDeps, {
      tokenHash: "bad token with spaces",
      type: "invite",
    });
    assert.deepEqual(whitespaceToken, {
      ok: false,
      reason: "invite-missing",
      redirectTo: `${WORKBENCH_ROUTE_PATHS.login}?reason=invite-missing`,
    });

    for (const unsupportedType of ["signup", "magiclink", "email_change", ""]) {
      const unsupported = await executeInviteConfirm(baseDeps, {
        tokenHash: "hash_123",
        type: unsupportedType,
      });
      assert.deepEqual(unsupported, {
        ok: false,
        reason: "invite-unsupported",
        redirectTo: `${WORKBENCH_ROUTE_PATHS.login}?reason=invite-unsupported`,
      });
    }
    assert.equal(verifyCalled, 0);

    const expired = await executeInviteConfirm(
      {
        ...baseDeps,
        verifyOtp: async () => ({
          user: null,
          error: { code: "otp_expired", message: "Email link is invalid or has expired" },
        }),
      },
      { tokenHash: "hash_expired", type: "invite" },
    );
    assert.deepEqual(expired, {
      ok: false,
      reason: "invite-expired",
      redirectTo: `${WORKBENCH_ROUTE_PATHS.login}?reason=invite-expired`,
    });

    const alreadyUsedOrInvalid = await executeInviteConfirm(
      {
        ...baseDeps,
        verifyOtp: async () => ({
          user: null,
          error: { code: "invalid_token", message: "One-time token not found" },
        }),
      },
      { tokenHash: "hash_reused", type: "invite" },
    );
    assert.deepEqual(alreadyUsedOrInvalid, {
      ok: false,
      reason: "invite-invalid",
      redirectTo: `${WORKBENCH_ROUTE_PATHS.login}?reason=invite-invalid`,
    });
  });

  it("3. signs out and denies invitation confirmation when profile is missing or inactive", async () => {
    let signOutCalls = 0;

    const missingProfile = await executeInviteConfirm(
      {
        verifyOtp: async () => ({ user: { id: USER_ID }, error: null }),
        getProfileByUserId: async () => ({ profile: null, error: null }),
        signOut: async () => {
          signOutCalls += 1;
        },
      },
      { tokenHash: "hash_valid", type: "invite" },
    );
    assert.deepEqual(missingProfile, {
      ok: false,
      reason: "profile-missing",
      redirectTo: `${WORKBENCH_ROUTE_PATHS.login}?reason=profile-missing`,
    });

    const inactiveProfile = await executeInviteConfirm(
      {
        verifyOtp: async () => ({ user: { id: USER_ID }, error: null }),
        getProfileByUserId: async () => ({
          profile: { id: USER_ID, is_active: false },
          error: null,
        }),
        signOut: async () => {
          signOutCalls += 1;
        },
      },
      { tokenHash: "hash_valid", type: "invite" },
    );
    assert.deepEqual(inactiveProfile, {
      ok: false,
      reason: "account-disabled",
      redirectTo: `${WORKBENCH_ROUTE_PATHS.login}?reason=account-disabled`,
    });
    assert.equal(signOutCalls, 2);
  });

  it("4. validates password setup rules cleanly (empty, minimum length, mismatch, valid match)", () => {
    const empty = validatePasswordSetup({ password: "", confirmPassword: "" });
    assert.equal(empty.valid, false);
    if (!empty.valid) {
      assert.ok(empty.errors.password);
      assert.ok(empty.errors.confirmPassword);
    }

    const tooShort = validatePasswordSetup({
      password: "a".repeat(PASSWORD_MIN_LENGTH - 1),
      confirmPassword: "a".repeat(PASSWORD_MIN_LENGTH - 1),
    });
    assert.equal(tooShort.valid, false);
    if (!tooShort.valid) {
      assert.match(tooShort.errors.password ?? "", /at least/i);
    }

    const mismatch = validatePasswordSetup({
      password: "ValidPassword123!",
      confirmPassword: "DifferentPassword123!",
    });
    assert.equal(mismatch.valid, false);
    if (!mismatch.valid) {
      assert.match(mismatch.errors.confirmPassword ?? "", /do not match/i);
    }

    const valid = validatePasswordSetup({
      password: "ValidPassword123!",
      confirmPassword: "ValidPassword123!",
    });
    assert.deepEqual(valid, { valid: true });
  });

  it("5. completes password setup via Supabase updateUser, verifies active profile, preserves role, and redirects to /dashboard", async () => {
    let savedPassword = "";
    const outcome = await executePasswordSetup(
      {
        getCurrentUser: async () => ({
          user: { id: USER_ID, email: "invitee@company.example" },
          error: null,
        }),
        updateUserPassword: async (password) => {
          savedPassword = password;
          return {
            user: { id: USER_ID, email: "invitee@company.example" },
            error: null,
          };
        },
        fetchProfile: async () => ({
          data: {
            id: USER_ID,
            email: "invitee@company.example",
            display_name: "New Employee",
            role: "user",
            is_active: true,
          },
          error: null,
        }),
        signOut: async () => undefined,
      },
      {
        password: "StrongEmployeePassword!1",
        confirmPassword: "StrongEmployeePassword!1",
      },
    );

    assert.equal(savedPassword, "StrongEmployeePassword!1");
    assert.equal(outcome.ok, true);
    if (outcome.ok) {
      assert.equal(outcome.profile.role, "user");
      assert.equal(outcome.profile.is_active, true);
      assert.equal(outcome.redirectTo, WORKBENCH_ROUTE_PATHS.dashboard);
    }
  });

  it("6. blocks password setup for unauthenticated callers, inactive accounts, missing profiles, and Supabase update failures", async () => {
    let updateCalled = 0;
    let signOutCalls = 0;

    const unauth = await executePasswordSetup(
      {
        getCurrentUser: async () => ({ user: null, error: null }),
        updateUserPassword: async () => {
          updateCalled += 1;
          return { user: null, error: null };
        },
        fetchProfile: async () => ({ data: null, error: null }),
        signOut: async () => {
          signOutCalls += 1;
        },
      },
      {
        password: "StrongEmployeePassword!1",
        confirmPassword: "StrongEmployeePassword!1",
      },
    );
    assert.equal(unauth.ok, false);
    if (!unauth.ok) {
      assert.equal(unauth.status, "unauthenticated");
      assert.equal(
        unauth.redirectTo,
        `${WORKBENCH_ROUTE_PATHS.login}?reason=session-expired`,
      );
    }
    assert.equal(updateCalled, 0);

    const inactive = await executePasswordSetup(
      {
        getCurrentUser: async () => ({ user: { id: USER_ID }, error: null }),
        updateUserPassword: async () => {
          updateCalled += 1;
          return { user: { id: USER_ID }, error: null };
        },
        fetchProfile: async () => ({
          data: {
            id: USER_ID,
            email: "disabled@company.example",
            display_name: "Disabled",
            role: "user",
            is_active: false,
          },
          error: null,
        }),
        signOut: async () => {
          signOutCalls += 1;
        },
      },
      {
        password: "StrongEmployeePassword!1",
        confirmPassword: "StrongEmployeePassword!1",
      },
    );
    assert.equal(inactive.ok, false);
    if (!inactive.ok) {
      assert.equal(inactive.status, "inactive");
      assert.equal(
        inactive.redirectTo,
        `${WORKBENCH_ROUTE_PATHS.login}?reason=account-disabled`,
      );
    }
    assert.equal(updateCalled, 0);
    assert.equal(signOutCalls, 1);

    const missingProfile = await executePasswordSetup(
      {
        getCurrentUser: async () => ({ user: { id: USER_ID }, error: null }),
        updateUserPassword: async () => {
          updateCalled += 1;
          return { user: { id: USER_ID }, error: null };
        },
        fetchProfile: async () => ({ data: null, error: null }),
        signOut: async () => {
          signOutCalls += 1;
        },
      },
      {
        password: "StrongEmployeePassword!1",
        confirmPassword: "StrongEmployeePassword!1",
      },
    );
    assert.equal(missingProfile.ok, false);
    if (!missingProfile.ok) {
      assert.equal(missingProfile.status, "profile-missing");
    }
    assert.equal(signOutCalls, 2);

    const updateFailed = await executePasswordSetup(
      {
        getCurrentUser: async () => ({ user: { id: USER_ID }, error: null }),
        updateUserPassword: async () => ({
          user: null,
          error: { code: "weak_password", message: "Password should be at least 12 characters" },
        }),
        fetchProfile: async () => ({
          data: {
            id: USER_ID,
            email: "qa@company.example",
            display_name: "QA",
            role: "user",
            is_active: true,
          },
          error: null,
        }),
        signOut: async () => undefined,
      },
      {
        password: "StrongEmployeePassword!1",
        confirmPassword: "StrongEmployeePassword!1",
      },
    );
    assert.equal(updateFailed.ok, false);
    if (!updateFailed.ok) {
      assert.equal(updateFailed.status, "error");
      assert.match(updateFailed.message, /stronger password/i);
    }
  });

  it("7. enforces proxy/page protection for /auth/confirm vs /set-password and preserves /auth/confirm invite redirect", async () => {
    assert.deepEqual(
      evaluateProxyAccess({
        pathname: WORKBENCH_ROUTE_PATHS.authConfirm,
        profileStatus: "unauthenticated",
        role: null,
      }),
      { action: "next", shouldSignOut: false },
    );

    assert.deepEqual(
      evaluateProxyAccess({
        pathname: WORKBENCH_ROUTE_PATHS.setPassword,
        profileStatus: "unauthenticated",
        role: null,
      }),
      {
        action: "redirect",
        location: WORKBENCH_ROUTE_PATHS.login,
        shouldSignOut: false,
      },
    );

    assert.deepEqual(
      evaluateProxyAccess({
        pathname: WORKBENCH_ROUTE_PATHS.setPassword,
        profileStatus: "active",
        role: "user",
      }),
      { action: "next", shouldSignOut: false },
    );

    assert.deepEqual(
      evaluateServerPageAccess({
        status: "unauthenticated",
        role: null,
      }),
      { allow: false, redirectTo: WORKBENCH_ROUTE_PATHS.login },
    );

    // Admin invite forwards the /auth/confirm redirectTo and never assigns admin role from client.
    let sentRedirect: string | undefined;
    const inviteRes = await executeEmployeeInvite(
      {
        findProfileByEmail: async () => ({ profile: null, error: null }),
        inviteUserByEmail: async (_email, options) => {
          sentRedirect = options.redirectTo;
          return { userId: USER_ID, error: null };
        },
        updateProfileDisplayName: async () => ({ error: null }),
        writeAuditLog: async () => undefined,
      },
      {
        actorId: ADMIN_ID,
        body: { email: "new.hire@company.example" },
        redirectTo: "https://qa.company.example/auth/confirm",
      },
    );
    assert.deepEqual(inviteRes, {
      ok: true,
      userId: USER_ID,
      email: "new.hire@company.example",
      role: "user",
    });
    assert.equal(sentRedirect, "https://qa.company.example/auth/confirm");
  });
});
