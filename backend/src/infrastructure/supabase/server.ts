import { createServerClient } from "@supabase/ssr";
import { getSupabasePublicConfig } from "@/config/env";
import {
  appendResponseCookies,
  getRequestCookies,
} from "@/infrastructure/http/request-context";

/**
 * Creates a per-request Supabase SSR client backed by Hono's request-scoped
 * AsyncLocalStorage cookie store. Uses only the public URL and publishable key
 * so database queries remain subject to Row Level Security for the active caller.
 */
export async function createSupabaseServerClient() {
  const { url, publishableKey } = getSupabasePublicConfig();

  return createServerClient(url, publishableKey, {
    cookies: {
      getAll() {
        return getRequestCookies();
      },
      setAll(cookiesToSet) {
        appendResponseCookies(cookiesToSet);
      },
    },
  });
}
