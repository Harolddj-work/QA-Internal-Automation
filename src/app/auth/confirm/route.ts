import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { APP_ROUTES } from "@/shared/constants/constants";
import { getSupabasePublicConfig } from "@/config/env";
import { executeInviteConfirm } from "@/infrastructure/supabase/invite-confirm-core";
import { makePasswordSetupCookie, PASSWORD_SETUP_COOKIE } from "@/infrastructure/supabase/password-setup-session";

export const runtime = "nodejs";

type CookieToApply = {
  name: string;
  value: string;
  options?: Parameters<NextResponse["cookies"]["set"]>[2];
};

function buildSecureRedirect(
  targetPath: string,
  requestUrl: string,
  cookiesToApply: CookieToApply[],
): NextResponse {
  const redirectResponse = NextResponse.redirect(new URL(targetPath, requestUrl), 303);
  for (const cookie of cookiesToApply) {
    redirectResponse.cookies.set(cookie.name, cookie.value, cookie.options);
  }
  redirectResponse.headers.set("Cache-Control", "private, no-store");
  redirectResponse.headers.set("Referrer-Policy", "no-referrer");
  return redirectResponse;
}

async function confirm(request: NextRequest, tokenHash: string | null, type: string | null): Promise<NextResponse> {
  let url: string;
  let publishableKey: string;
  try {
    ({ url, publishableKey } = getSupabasePublicConfig());
  } catch {
    return buildSecureRedirect(
      `${APP_ROUTES.login}?reason=auth-not-configured`,
      request.url,
      [],
    );
  }

  const pendingCookies: CookieToApply[] = [];
  const supabase = createServerClient(url, publishableKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        for (const cookie of cookiesToSet) {
          pendingCookies.push(cookie);
        }
      },
    },
  });

  let accessToken: string | undefined;

  const decision = await executeInviteConfirm(
    {
      verifyOtp: async ({ tokenHash: hash, type: otpType }) => {
        const { data, error } = await supabase.auth.verifyOtp({
          token_hash: hash,
          type: otpType,
        });
        accessToken = data.session?.access_token;
        return {
          user: data.user ? { id: data.user.id } : null,
          error: error
            ? { code: error.code, message: error.message }
            : null,
        };
      },
      getProfileByUserId: async (userId) => {
        const { data, error } = await supabase
          .from("profiles")
          .select("id, is_active")
          .eq("id", userId)
          .maybeSingle();
        return {
          profile: data
            ? { id: data.id, is_active: Boolean(data.is_active) }
            : null,
          error: error ? { message: error.message } : null,
        };
      },
      signOut: () => supabase.auth.signOut(),
    },
    { tokenHash, type },
  );

  const response = buildSecureRedirect(decision.redirectTo, request.url, pendingCookies);
  if (decision.ok && accessToken) {
    const setup = makePasswordSetupCookie(accessToken);
    if (setup) response.cookies.set(PASSWORD_SETUP_COOKIE, setup.value, {
      httpOnly: true, sameSite: "lax", secure: request.nextUrl.protocol === "https:",
      path: "/set-password", maxAge: setup.maxAge,
    });
  }
  return response;
}

export async function GET(request: NextRequest) {
  return confirm(request, request.nextUrl.searchParams.get("token_hash"), request.nextUrl.searchParams.get("type"));
}

export async function POST(request: NextRequest) {
  if (request.headers.get("origin") !== request.nextUrl.origin) {
    return new NextResponse("Invalid confirmation request.", { status: 403 });
  }
  const form = await request.formData().catch(() => null);
  const token = form?.get("token_hash");
  return confirm(request, typeof token === "string" ? token : null, "recovery");
}
