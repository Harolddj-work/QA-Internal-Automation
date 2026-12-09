import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { APP_ROUTES } from "@/lib/constants";
import { getSupabasePublicConfig } from "@/lib/env";
import { executeInviteConfirm } from "@/lib/supabase/invite-confirm-core";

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
  const redirectResponse = NextResponse.redirect(new URL(targetPath, requestUrl));
  for (const cookie of cookiesToApply) {
    redirectResponse.cookies.set(cookie.name, cookie.value, cookie.options);
  }
  redirectResponse.headers.set("Cache-Control", "private, no-store");
  redirectResponse.headers.set("Referrer-Policy", "no-referrer");
  return redirectResponse;
}

export async function GET(request: NextRequest): Promise<NextResponse> {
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

  // Intentionally read only token_hash and type; never trust query-supplied roles, user IDs, or external redirects.
  const tokenHash = request.nextUrl.searchParams.get("token_hash");
  const type = request.nextUrl.searchParams.get("type");

  const decision = await executeInviteConfirm(
    {
      verifyOtp: async ({ tokenHash: hash, type: otpType }) => {
        const { data, error } = await supabase.auth.verifyOtp({
          token_hash: hash,
          type: otpType,
        });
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

  return buildSecureRedirect(decision.redirectTo, request.url, pendingCookies);
}
