import "server-only";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseServerConfig } from "@/config/env";

/**
 * Creates a stateless, server-only administrative Supabase client authenticated
 * with `SUPABASE_SECRET_KEY`.
 *
 * Reserve exclusively for trusted server-side administrative operations (such as
 * user invitations, role/activation updates, and audit log writes). Never import
 * into client components or use for ordinary user-scoped queries.
 */
export function createSupabaseAdminClient(): SupabaseClient {
  const { url, secretKey } = getSupabaseServerConfig();

  return createClient(url, secretKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
      detectSessionInUrl: false,
    },
  });
}
