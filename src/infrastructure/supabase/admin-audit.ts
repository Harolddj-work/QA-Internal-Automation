import "server-only";

import { createSupabaseAdminClient } from "@/infrastructure/supabase/admin";
import {
  sanitizeAuditMetadata,
  type AuditEntryDraft,
} from "@/infrastructure/supabase/admin-users-core";

/**
 * Inserts an administrative audit log event using the server-only admin client.
 * Metadata is sanitized to strip any credential/token keys.
 */
export async function recordAdminAuditEvents(
  events: readonly AuditEntryDraft[],
): Promise<void> {
  if (events.length === 0) {
    return;
  }

  const supabaseAdmin = createSupabaseAdminClient();
  const payload = events.map((event) => ({
    actor_id: event.actor_id,
    action: event.action,
    target_type: event.target_type,
    target_id: event.target_id,
    metadata: sanitizeAuditMetadata(event.metadata),
  }));

  const { error } = await supabaseAdmin.from("audit_logs").insert(payload);
  if (error) {
    console.error("Failed to insert admin audit log:", error.message);
  }
}
