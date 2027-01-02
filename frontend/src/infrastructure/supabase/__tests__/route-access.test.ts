import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  mapAuthErrorDetails,
  resolveProfileFromSupabaseDeps,
} from "../auth-flow-core.ts";
import {
  evaluateProxyAccess,
  evaluateServerPageAccess,
  isWorkbenchPage,
  selectVisibleWorkbenchNavItems,
  WORKBENCH_ROUTE_PATHS,
} from "../route-access-core.ts";

const USER_ID = "11111111-1111-4111-8111-111111111111";

const BASE_NAV_ITEMS = [
  { href: WORKBENCH_ROUTE_PATHS.dashboard, label: "Dashboard" },
  { href: WORKBENCH_ROUTE_PATHS.upload, label: "Upload" },
  { href: WORKBENCH_ROUTE_PATHS.history, label: "History" },
  { href: WORKBENCH_ROUTE_PATHS.login, label: "Login" },
] as const;

const ADMIN_NAV_ITEM = { href: WORKBENCH_ROUTE_PATHS.admin, label: "Admin" };

describe("Authentication Flow, Proxy Protection, and Role Navigation (Task 2.7, mocked)", () => {
  it("limits refresh-only routing to workbench pages and their descendants", () => {
    for (const pathname of ["/dashboard", "/upload", "/history/run-123", "/projects", "/projects/project-123/upload", "/oauth-library", "/my-templates", "/settings", "/admin"]) {
      assert.equal(isWorkbenchPage(pathname), true, pathname);
    }
    for (const pathname of ["/", "/login", "/auth/confirm/setup", "/set-password", "/projects-archive", "/api/projects"]) {
      assert.equal(isWorkbenchPage(pathname), false, pathname);
    }
  });

  it("redirects pending users to password setup without redirecting the setup page itself", () => {
    const pending = { profileStatus: "active", role: "user", mustChangePassword: true } as const;
    for (const pathname of ["/login", "/", "/settings", "/projects", "/admin"]) {
      assert.deepEqual(evaluateProxyAccess({ ...pending, pathname }), {
        action: "redirect", location: WORKBENCH_ROUTE_PATHS.setPassword, shouldSignOut: false,
      });
    }
    assert.equal(evaluateProxyAccess({ ...pending, pathname: WORKBENCH_ROUTE_PATHS.setPassword }).action, "next");
    const session = { status: "authenticated", role: "user", mustChangePassword: true } as const;
    assert.deepEqual(evaluateServerPageAccess(session), { allow: false, redirectTo: WORKBENCH_ROUTE_PATHS.setPassword });
    assert.deepEqual(evaluateServerPageAccess({ ...session, allowPasswordSetup: true }), { allow: true });
  });
  it("1. redirects unauthenticated visitors on / and all protected pages to /login while allowing /login", () => {
    const protectedPaths = [
      WORKBENCH_ROUTE_PATHS.root,
      WORKBENCH_ROUTE_PATHS.dashboard,
      WORKBENCH_ROUTE_PATHS.upload,
      WORKBENCH_ROUTE_PATHS.history,
      `${WORKBENCH_ROUTE_PATHS.history}/run-123`,
      WORKBENCH_ROUTE_PATHS.settings,
      WORKBENCH_ROUTE_PATHS.myTemplates,
      WORKBENCH_ROUTE_PATHS.admin,
    ];

    for (const pathname of protectedPaths) {
      assert.deepEqual(
        evaluateProxyAccess({
          pathname,
          profileStatus: "unauthenticated",
          role: null,
        }),
        {
          action: "redirect",
          location: WORKBENCH_ROUTE_PATHS.login,
          shouldSignOut: false,
        },
      );
    }

    assert.deepEqual(
      evaluateProxyAccess({
        pathname: WORKBENCH_ROUTE_PATHS.login,
        profileStatus: "unauthenticated",
        role: null,
      }),
      { action: "next", shouldSignOut: false },
    );

    assert.deepEqual(
      evaluateServerPageAccess({ status: "unauthenticated", role: null }),
      { allow: false, redirectTo: WORKBENCH_ROUTE_PATHS.login },
    );
  });

  it("2. handles invalid credentials, banned/inactive accounts, missing profiles, and expired sessions", async () => {
    assert.deepEqual(
      mapAuthErrorDetails({
        code: "invalid_credentials",
        message: "Invalid login credentials",
      }),
      { code: "INVALID_CREDENTIALS", message: "Invalid email or password." },
    );

    assert.deepEqual(
      mapAuthErrorDetails({
        code: "user_banned",
        message: "User is banned",
      }),
      {
        code: "ACCOUNT_INACTIVE",
        message:
          "Your account is inactive and cannot access the workbench. Contact an administrator.",
      },
    );

    // Valid active user resolving profile succeeds.
    let signOutCalled = 0;
    const activeResolution = await resolveProfileFromSupabaseDeps({
      authUser: { id: USER_ID, email: "qa@company.example" },
      fetchProfile: async () => ({
        data: {
          id: USER_ID,
          email: "qa@company.example",
          display_name: "QA Engineer",
          role: "user",
          is_active: true,
        },
        error: null,
      }),
      signOut: async () => {
        signOutCalled += 1;
      },
    });
    assert.equal(activeResolution.status, "authenticated");
    assert.equal(signOutCalled, 0);

    // Missing profile clears browser session and returns PROFILE_MISSING.
    const missingResolution = await resolveProfileFromSupabaseDeps({
      authUser: { id: USER_ID, email: "qa@company.example" },
      fetchProfile: async () => ({ data: null, error: null }),
      signOut: async () => {
        signOutCalled += 1;
      },
    });
    assert.equal(missingResolution.status, "error");
    if (missingResolution.status === "error") {
      assert.equal(missingResolution.code, "PROFILE_MISSING");
    }
    assert.equal(signOutCalled, 1);

    // Inactive profile clears browser session and returns inactive.
    const inactiveResolution = await resolveProfileFromSupabaseDeps({
      authUser: { id: USER_ID, email: "qa@company.example" },
      fetchProfile: async () => ({
        data: {
          id: USER_ID,
          email: "qa@company.example",
          display_name: "Disabled QA",
          role: "user",
          is_active: false,
        },
        error: null,
      }),
      signOut: async () => {
        signOutCalled += 1;
      },
    });
    assert.equal(inactiveResolution.status, "inactive");
    assert.equal(signOutCalled, 2);

    // Proxy and server guard redirect missing, inactive, and expired-error sessions safely.
    assert.deepEqual(
      evaluateProxyAccess({
        pathname: WORKBENCH_ROUTE_PATHS.dashboard,
        profileStatus: "inactive",
        role: null,
      }),
      {
        action: "redirect",
        location: `${WORKBENCH_ROUTE_PATHS.login}?reason=account-disabled`,
        shouldSignOut: true,
      },
    );
    assert.deepEqual(
      evaluateProxyAccess({
        pathname: WORKBENCH_ROUTE_PATHS.dashboard,
        profileStatus: "profile-missing",
        role: null,
      }),
      {
        action: "redirect",
        location: `${WORKBENCH_ROUTE_PATHS.login}?reason=profile-missing`,
        shouldSignOut: true,
      },
    );
    assert.deepEqual(
      evaluateProxyAccess({
        pathname: WORKBENCH_ROUTE_PATHS.dashboard,
        profileStatus: "profile-error",
        role: null,
      }),
      {
        action: "redirect",
        location: `${WORKBENCH_ROUTE_PATHS.login}?reason=profile-error`,
        shouldSignOut: false,
      },
    );
  });

  it("3. redirects authenticated users away from / and /login, and enforces admin role on /admin", () => {
    for (const role of ["user", "admin"] as const) {
      assert.deepEqual(
        evaluateProxyAccess({
          pathname: WORKBENCH_ROUTE_PATHS.login,
          profileStatus: "active",
          role,
        }),
        {
          action: "redirect",
          location: WORKBENCH_ROUTE_PATHS.dashboard,
          shouldSignOut: false,
        },
      );
      assert.deepEqual(
        evaluateProxyAccess({
          pathname: WORKBENCH_ROUTE_PATHS.root,
          profileStatus: "active",
          role,
        }),
        {
          action: "redirect",
          location: WORKBENCH_ROUTE_PATHS.dashboard,
          shouldSignOut: false,
        },
      );
    }

    // Standard users can open workbench routes, but are redirected off /admin.
    assert.deepEqual(
      evaluateProxyAccess({
        pathname: WORKBENCH_ROUTE_PATHS.upload,
        profileStatus: "active",
        role: "user",
      }),
      { action: "next", shouldSignOut: false },
    );
    assert.deepEqual(
      evaluateProxyAccess({
        pathname: WORKBENCH_ROUTE_PATHS.admin,
        profileStatus: "active",
        role: "user",
      }),
      {
        action: "redirect",
        location: WORKBENCH_ROUTE_PATHS.dashboard,
        shouldSignOut: false,
      },
    );
    assert.deepEqual(
      evaluateServerPageAccess({
        status: "authenticated",
        role: "user",
        requireAdmin: true,
      }),
      { allow: false, redirectTo: WORKBENCH_ROUTE_PATHS.dashboard },
    );

    // Admins are allowed into /admin.
    assert.deepEqual(
      evaluateProxyAccess({
        pathname: WORKBENCH_ROUTE_PATHS.admin,
        profileStatus: "active",
        role: "admin",
      }),
      { action: "next", shouldSignOut: false },
    );
    assert.deepEqual(
      evaluateServerPageAccess({
        status: "authenticated",
        role: "admin",
        requireAdmin: true,
      }),
      { allow: true },
    );
  });

  it("4. shows Admin navigation only to authenticated administrators and hides Login when signed in", () => {
    const unauthNav = selectVisibleWorkbenchNavItems(BASE_NAV_ITEMS, ADMIN_NAV_ITEM, {
      status: "unauthenticated",
      role: null,
    }).map((item) => item.href);
    assert.equal(unauthNav.includes(WORKBENCH_ROUTE_PATHS.login), true);
    assert.equal(unauthNav.includes(WORKBENCH_ROUTE_PATHS.admin), false);

    const standardUserNav = selectVisibleWorkbenchNavItems(
      BASE_NAV_ITEMS,
      ADMIN_NAV_ITEM,
      { status: "authenticated", role: "user" },
    ).map((item) => item.href);
    assert.equal(standardUserNav.includes(WORKBENCH_ROUTE_PATHS.login), false);
    assert.equal(standardUserNav.includes(WORKBENCH_ROUTE_PATHS.admin), false);
    assert.deepEqual(standardUserNav, [
      WORKBENCH_ROUTE_PATHS.dashboard,
      WORKBENCH_ROUTE_PATHS.upload,
      WORKBENCH_ROUTE_PATHS.history,
    ]);

    const adminNav = selectVisibleWorkbenchNavItems(BASE_NAV_ITEMS, ADMIN_NAV_ITEM, {
      status: "authenticated",
      role: "admin",
    }).map((item) => item.href);
    assert.equal(adminNav.includes(WORKBENCH_ROUTE_PATHS.login), false);
    assert.equal(adminNav.includes(WORKBENCH_ROUTE_PATHS.admin), true);
  });
});
