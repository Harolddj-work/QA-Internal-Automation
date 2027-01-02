import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { APP_ROUTES } from "@/shared/constants/constants";
import { getSupabasePublicConfig } from "@/config/env";
import {
  evaluateProxyAccess,
  isAuthCallbackRoute,
  isLoginRoute,
  isWorkbenchPage,
  type RouteProfileStatus,
} from "@/infrastructure/supabase/route-access-core";

function redirectWithCookies(target: URL, sourceResponse: NextResponse): NextResponse {
  const redirectResponse = NextResponse.redirect(target);
  sourceResponse.cookies.getAll().forEach((cookie) => {
    redirectResponse.cookies.set(cookie);
  });
  const cacheControl = sourceResponse.headers.get("Cache-Control");
  if (cacheControl) {
    redirectResponse.headers.set("Cache-Control", cacheControl);
  }
  return redirectResponse;
}

/**
 * Refreshes Supabase SSR cookies before rendering. Workbench pages enforce
 * access in their server guards. Entry routes handle redirects here.
 */
export async function proxy(request: NextRequest) {
  let response = NextResponse.next({ request });
  const { pathname } = request.nextUrl;

  if (isAuthCallbackRoute(pathname)) {
    return response;
  }

  let url: string;
  let publishableKey: string;
  try {
    ({ url, publishableKey } = getSupabasePublicConfig());
  } catch {
    if (isLoginRoute(pathname)) {
      return response;
    }
    return NextResponse.redirect(new URL(APP_ROUTES.login, request.url));
  }

  const supabase = createServerClient(url, publishableKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet, headers) {
        cookiesToSet.forEach(({ name, value }) => {
          request.cookies.set(name, value);
        });
        response = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) => {
          response.cookies.set(name, value, options);
        });
        if (headers) {
          Object.entries(headers).forEach(([key, value]) => {
            response.headers.set(key, value);
          });
        }
      },
    },
  });

  if (isWorkbenchPage(pathname)) {
    // Trigger cookie refresh only. The workbench's server guards verify the user and profile.
    await supabase.auth.getSession();
    return response;
  }

  // Entry routes verify the user before applying redirects.
  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();

  let profileStatus: RouteProfileStatus = "unauthenticated";
  let role: "admin" | "user" | null = null;
  let mustChangePassword = false;

  if (!userError && user) {
    const { data: profile, error: profileError } = await supabase
      .from("profiles")
      .select("role, is_active, must_change_password")
      .eq("id", user.id)
      .maybeSingle();

    if (profileError) {
      profileStatus = "profile-error";
    } else if (!profile) {
      profileStatus = "profile-missing";
    } else if (!profile.is_active) {
      profileStatus = "inactive";
    } else {
      profileStatus = "active";
      role = profile.role === "admin" ? "admin" : "user";
      mustChangePassword = profile.must_change_password === true;
    }
  }

  const decision = evaluateProxyAccess({
    pathname,
    profileStatus,
    role,
    mustChangePassword,
  });

  if (decision.shouldSignOut) {
    await supabase.auth.signOut().catch(() => undefined);
  }

  if (decision.action === "redirect") {
    return redirectWithCookies(new URL(decision.location, request.url), response);
  }

  return response;
}

export const config = {
  matcher: [
    "/((?!api|_next/static|_next/image|favicon\\.ico|sitemap\\.xml|robots\\.txt|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|otf|woff|woff2|ttf|css|js|map)$).*)",
  ],
};
