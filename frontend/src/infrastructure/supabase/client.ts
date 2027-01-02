import { createBrowserClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getSupabasePublicConfig } from "@/config/env";

let browserClient: SupabaseClient | null = null;

/**
 * Returns a browser Supabase client configured with the public project URL
 * and publishable key via `@supabase/ssr`. Reuses a singleton instance in the browser.
 */
export function createSupabaseBrowserClient(): SupabaseClient {
  if (typeof window !== "undefined" && browserClient) {
    return browserClient;
  }

  const { url, publishableKey } = getSupabasePublicConfig();
  const client = createBrowserClient(url, publishableKey);

  if (typeof window !== "undefined") {
    browserClient = client;
  }

  return client;
}
