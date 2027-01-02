export const WORKBENCH_ROUTE_PATHS = {
  root: "/",
  login: "/login",
  authConfirm: "/auth/confirm",
  setPassword: "/set-password",
  dashboard: "/dashboard",
  upload: "/upload",
  history: "/history",
  projects: "/projects",
  oauthLibrary: "/oauth-library",
  myTemplates: "/my-templates",
  settings: "/settings",
  admin: "/admin",
  reviews: "/reviews",
} as const;

export type RouteProfileStatus =
  | "unauthenticated"
  | "active"
  | "inactive"
  | "profile-missing"
  | "profile-error";

export type ProxyAccessDecision =
  | { action: "next"; shouldSignOut: boolean }
  | { action: "redirect"; location: string; shouldSignOut: boolean };

export type ServerPageAccessDecision =
  | { allow: true }
  | { allow: false; redirectTo: string };

const WORKBENCH_PAGE_PREFIXES = [
  WORKBENCH_ROUTE_PATHS.dashboard,
  WORKBENCH_ROUTE_PATHS.upload,
  WORKBENCH_ROUTE_PATHS.history,
  WORKBENCH_ROUTE_PATHS.projects,
  WORKBENCH_ROUTE_PATHS.oauthLibrary,
  WORKBENCH_ROUTE_PATHS.myTemplates,
  WORKBENCH_ROUTE_PATHS.settings,
  WORKBENCH_ROUTE_PATHS.admin,
  WORKBENCH_ROUTE_PATHS.reviews,
];

export function isWorkbenchPage(pathname: string): boolean {
  return WORKBENCH_PAGE_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

export function isLoginRoute(pathname: string): boolean {
  return (
    pathname === WORKBENCH_ROUTE_PATHS.login ||
    pathname.startsWith(`${WORKBENCH_ROUTE_PATHS.login}/`)
  );
}

export function isAuthCallbackRoute(pathname: string): boolean {
  return (
    pathname === WORKBENCH_ROUTE_PATHS.authConfirm ||
    pathname.startsWith(`${WORKBENCH_ROUTE_PATHS.authConfirm}/`)
  );
}

export function isAdminRoute(pathname: string): boolean {
  return (
    pathname === WORKBENCH_ROUTE_PATHS.admin ||
    pathname.startsWith(`${WORKBENCH_ROUTE_PATHS.admin}/`)
  );
}

/**
 * Pure proxy route-decision evaluator used by `src/proxy.ts` so every route
 * branch (/, /login, /dashboard, /admin, inactive/missing profile) is unit tested.
 */
export function evaluateProxyAccess(input: {
  pathname: string;
  profileStatus: RouteProfileStatus;
  role: "admin" | "user" | null;
  mustChangePassword?: boolean;
}): ProxyAccessDecision {
  if (isAuthCallbackRoute(input.pathname)) {
    return { action: "next", shouldSignOut: false };
  }

  const onLogin = isLoginRoute(input.pathname);

  if (input.profileStatus === "unauthenticated") {
    return onLogin
      ? { action: "next", shouldSignOut: false }
      : {
          action: "redirect",
          location: WORKBENCH_ROUTE_PATHS.login,
          shouldSignOut: false,
        };
  }

  if (input.profileStatus === "profile-error") {
    return onLogin
      ? { action: "next", shouldSignOut: false }
      : {
          action: "redirect",
          location: `${WORKBENCH_ROUTE_PATHS.login}?reason=profile-error`,
          shouldSignOut: false,
        };
  }

  if (input.profileStatus === "profile-missing") {
    return onLogin
      ? { action: "next", shouldSignOut: true }
      : {
          action: "redirect",
          location: `${WORKBENCH_ROUTE_PATHS.login}?reason=profile-missing`,
          shouldSignOut: true,
        };
  }

  if (input.profileStatus === "inactive") {
    return onLogin
      ? { action: "next", shouldSignOut: true }
      : {
          action: "redirect",
          location: `${WORKBENCH_ROUTE_PATHS.login}?reason=account-disabled`,
          shouldSignOut: true,
        };
  }

  if (input.mustChangePassword && input.pathname !== WORKBENCH_ROUTE_PATHS.setPassword) {
    return { action: "redirect", location: WORKBENCH_ROUTE_PATHS.setPassword, shouldSignOut: false };
  }

  if (onLogin || input.pathname === WORKBENCH_ROUTE_PATHS.root) {
    return {
      action: "redirect",
      location: WORKBENCH_ROUTE_PATHS.dashboard,
      shouldSignOut: false,
    };
  }

  if (isAdminRoute(input.pathname) && input.role !== "admin") {
    return {
      action: "redirect",
      location: WORKBENCH_ROUTE_PATHS.dashboard,
      shouldSignOut: false,
    };
  }

  return { action: "next", shouldSignOut: false };
}

/**
 * Pure server-component guard evaluator used by `src/lib/supabase/require-user.ts`.
 */
export function evaluateServerPageAccess(input: {
  status: "authenticated" | "unauthenticated" | "inactive" | "profile-missing" | "error";
  role?: "admin" | "user" | null;
  requireAdmin?: boolean;
  mustChangePassword?: boolean;
  allowPasswordSetup?: boolean;
}): ServerPageAccessDecision {
  if (input.status === "unauthenticated") {
    return { allow: false, redirectTo: WORKBENCH_ROUTE_PATHS.login };
  }
  if (input.status === "inactive") {
    return {
      allow: false,
      redirectTo: `${WORKBENCH_ROUTE_PATHS.login}?reason=account-disabled`,
    };
  }
  if (input.status === "profile-missing") {
    return {
      allow: false,
      redirectTo: `${WORKBENCH_ROUTE_PATHS.login}?reason=profile-missing`,
    };
  }
  if (input.status === "error") {
    return {
      allow: false,
      redirectTo: `${WORKBENCH_ROUTE_PATHS.login}?reason=profile-error`,
    };
  }
  if (input.mustChangePassword && !input.allowPasswordSetup) {
    return { allow: false, redirectTo: WORKBENCH_ROUTE_PATHS.setPassword };
  }
  if (input.requireAdmin && input.role !== "admin") {
    return { allow: false, redirectTo: WORKBENCH_ROUTE_PATHS.dashboard };
  }
  return { allow: true };
}

/**
 * Computes visible top-bar navigation entries from auth session state.
 */
export function selectVisibleWorkbenchNavItems<
  T extends { href: string },
  A extends { href: string },
>(
  baseItems: readonly T[],
  adminItem: A,
  session: {
    status: string;
    role?: string | null;
  },
): Array<T | A> {
  const isAuthenticated = session.status === "authenticated";
  const isAdmin = isAuthenticated && session.role === "admin";

  const visible: Array<T | A> = baseItems.filter(
    (item) => !(isAuthenticated && item.href === WORKBENCH_ROUTE_PATHS.login),
  );
  if (isAdmin) {
    visible.push(adminItem);
  }
  return visible;
}
