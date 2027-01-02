import assert from "node:assert/strict";
import path from "node:path";
import { describe, it } from "node:test";
import {
  authorizeApiCaller,
  buildUserScopedArtifactBase,
  verifyRunOwnership,
  verifyWorkbookOwnership,
} from "../api-auth-core.ts";

const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "22222222-2222-4222-8222-222222222222";
const RUN_ID = "33333333-3333-4333-8333-333333333333";
const WORKBOOK_ID = "44444444-4444-4444-8444-444444444444";

describe("API Route Authentication, Authorization, and Ownership Helpers (Task 2.5)", () => {
  it("blocks API access while the temporary password is still in use", async () => {
    for (const role of ["user", "admin"]) {
      const decision = await authorizeApiCaller({
        getUser: async () => ({ user: { id: USER_A }, error: null }),
        getProfile: async () => ({
          profile: { id: USER_A, email: "qa@example.com", display_name: null, role,
            is_active: true, must_change_password: true },
          error: null,
        }),
      });
      assert.deepEqual(decision, { ok: false, status: 403, error: "Change your temporary password before continuing." });
    }
  });
  it("1. returns 401 when caller has no authenticated user or missing session", async () => {
    const noUser = await authorizeApiCaller({
      getUser: async () => ({ user: null, error: null }),
      getProfile: async () => {
        throw new Error("should not fetch profile");
      },
    });
    assert.deepEqual(noUser, {
      ok: false,
      status: 401,
      error: "Authentication required.",
    });

    const missingSession = await authorizeApiCaller({
      getUser: async () => ({
        user: null,
        error: { message: "Auth session missing!", status: 400 },
      }),
      getProfile: async () => {
        throw new Error("should not fetch profile");
      },
    });
    assert.deepEqual(missingSession, {
      ok: false,
      status: 401,
      error: "Authentication required.",
    });
  });

  it("2. returns 403 when user profile is missing or inactive", async () => {
    const missingProfile = await authorizeApiCaller({
      getUser: async () => ({ user: { id: USER_A, email: "qa@company.com" }, error: null }),
      getProfile: async () => ({ profile: null, error: null }),
    });
    assert.deepEqual(missingProfile, {
      ok: false,
      status: 403,
      error: "Workspace profile not found.",
    });

    const inactive = await authorizeApiCaller({
      getUser: async () => ({ user: { id: USER_A, email: "qa@company.com" }, error: null }),
      getProfile: async () => ({
        profile: {
          id: USER_A,
          email: "qa@company.com",
          display_name: "QA User",
          role: "user",
          is_active: false,
        },
        error: null,
      }),
    });
    assert.deepEqual(inactive, {
      ok: false,
      status: 403,
      error: "Account is inactive.",
    });
  });

  it("3. returns 500 when auth or profile query fails unexpectedly", async () => {
    const profileDbFail = await authorizeApiCaller({
      getUser: async () => ({ user: { id: USER_A, email: "qa@company.com" }, error: null }),
      getProfile: async () => ({ profile: null, error: { message: "connection lost" } }),
    });
    assert.deepEqual(profileDbFail, {
      ok: false,
      status: 500,
      error: "Unable to verify user profile.",
    });
  });

  it("4. enforces admin role for admin-only endpoints while allowing active users on standard endpoints", async () => {
    const nonAdminDenied = await authorizeApiCaller(
      {
        getUser: async () => ({ user: { id: USER_A, email: "qa@company.com" }, error: null }),
        getProfile: async () => ({
          profile: {
            id: USER_A,
            email: "qa@company.com",
            display_name: "QA User",
            role: "user",
            is_active: true,
          },
          error: null,
        }),
      },
      { requireAdmin: true },
    );
    assert.deepEqual(nonAdminDenied, {
      ok: false,
      status: 403,
      error: "Administrator access required.",
    });

    const activeAdmin = await authorizeApiCaller(
      {
        getUser: async () => ({ user: { id: USER_B, email: "admin@company.com" }, error: null }),
        getProfile: async () => ({
          profile: {
            id: USER_B,
            email: "admin@company.com",
            display_name: "Admin",
            role: "admin",
            is_active: true,
          },
          error: null,
        }),
      },
      { requireAdmin: true },
    );
    assert.equal(activeAdmin.ok, true);
    if (activeAdmin.ok) {
      assert.equal(activeAdmin.profile.role, "admin");
    }
  });

  it("5. rejects cross-user workbook and execution run ownership", async () => {
    const wrongWorkbookOwner = await verifyWorkbookOwnership(
      async () => ({
        workbook: { id: WORKBOOK_ID, user_id: USER_B },
        error: null,
      }),
      { workbookId: WORKBOOK_ID, userId: USER_A },
    );
    assert.deepEqual(wrongWorkbookOwner, {
      ok: false,
      status: 404,
      error: "Workbook not found.",
    });

    const wrongRunOwner = await verifyRunOwnership(
      {
        getRun: async () => ({
          run: { id: RUN_ID, user_id: USER_B, workbook_id: null },
          error: null,
        }),
        getWorkbook: async () => ({ workbook: null, error: null }),
      },
      { runId: RUN_ID, userId: USER_A },
    );
    assert.deepEqual(wrongRunOwner, {
      ok: false,
      status: 404,
      error: "Workbook not found.",
    });

    const mismatchedAssociatedWorkbook = await verifyRunOwnership(
      {
        getRun: async () => ({
          run: { id: RUN_ID, user_id: USER_A, workbook_id: WORKBOOK_ID },
          error: null,
        }),
        getWorkbook: async () => ({
          workbook: { id: WORKBOOK_ID, user_id: USER_B },
          error: null,
        }),
      },
      { runId: RUN_ID, userId: USER_A },
    );
    assert.deepEqual(mismatchedAssociatedWorkbook, {
      ok: false,
      status: 404,
      error: "Workbook not found.",
    });

    const validOwner = await verifyRunOwnership(
      {
        getRun: async () => ({
          run: { id: RUN_ID, user_id: USER_A, workbook_id: WORKBOOK_ID },
          error: null,
        }),
        getWorkbook: async () => ({
          workbook: { id: WORKBOOK_ID, user_id: USER_A },
          error: null,
        }),
      },
      { runId: RUN_ID, userId: USER_A },
    );
    assert.equal(validOwner.ok, true);
  });

  it("6. isolates per-user artifact paths and rejects path-traversal identifiers", () => {
    const workerDir = path.join("C:", "repo", "apps", "worker");
    const pathA = buildUserScopedArtifactBase(workerDir, "conversions", USER_A, RUN_ID);
    const pathB = buildUserScopedArtifactBase(workerDir, "conversions", USER_B, RUN_ID);
    assert.notEqual(pathA, pathB);
    assert.ok(pathA.includes(`user-${USER_A}`));

    assert.throws(
      () => buildUserScopedArtifactBase(workerDir, "workflow", "../escape", RUN_ID),
      /valid UUIDs/i,
    );
  });
});
