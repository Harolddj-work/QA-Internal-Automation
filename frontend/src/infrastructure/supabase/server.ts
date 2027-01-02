import "server-only";

import { cookies } from "next/headers";
import { createServerClient } from "@supabase/ssr";
import { getSupabasePublicConfig } from "@/config/env";

/**
 * Creates a per-request Supabase SSR client integrated with Next.js `cookies()`.
 * Uses only the public URL and publishable key so database requests remain subject
 * to Row Level Security for the active caller.
 */
export async function createSupabaseServerClient() {
  const { url, publishableKey } = getSupabasePublicConfig();
  const cookieStore = await cookies();

  return createServerClient(url, publishableKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          cookiesToSet.forEach(({ name, value, options }) => {
            cookieStore.set(name, value, options);
          });
        } catch {
          // `setAll` can be triggered during Server Component rendering where
          // cookies are read-only; session refresh is handled at the request boundary.
        }
      },
    },
  });
}
