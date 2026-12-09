import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { requireApiAdminUser } from "@/lib/supabase/require-api-user";

export const runtime = "nodejs";

export interface AdminAuditLogItem {
  id: string;
  actor_id: string | null;
  actor_email: string | null;
  action: string;
  target_type: string | null;
  target_id: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
}

export async function GET(): Promise<Response> {
  const auth = await requireApiAdminUser();
  if (!auth.ok) {
    return auth.response;
  }

  try {
    const supabaseAdmin = createSupabaseAdminClient();
    const { data: logs, error } = await supabaseAdmin
      .from("audit_logs")
      .select("id, actor_id, action, target_type, target_id, metadata, created_at")
      .order("created_at", { ascending: false })
      .limit(30);

    if (error) {
      return Response.json(
        { error: "Unable to load audit logs." },
        { status: 500, headers: { "Cache-Control": "private, no-store" } },
      );
    }

    const actorIds = [
      ...new Set(
        (logs ?? [])
          .map((row) => row.actor_id)
          .filter((id): id is string => typeof id === "string" && id.length > 0),
      ),
    ];

    const emailByActorId = new Map<string, string>();
    if (actorIds.length > 0) {
      const { data: actors } = await supabaseAdmin
        .from("profiles")
        .select("id, email")
        .in("id", actorIds);
      for (const actor of actors ?? []) {
        emailByActorId.set(actor.id, actor.email);
      }
    }

    const items: AdminAuditLogItem[] = (logs ?? []).map((row) => ({
      id: row.id,
      actor_id: row.actor_id,
      actor_email: row.actor_id ? (emailByActorId.get(row.actor_id) ?? null) : null,
      action: row.action,
      target_type: row.target_type,
      target_id: row.target_id,
      metadata:
        row.metadata && typeof row.metadata === "object" && !Array.isArray(row.metadata)
          ? (row.metadata as Record<string, unknown>)
          : {},
      created_at: row.created_at,
    }));

    return Response.json(
      { logs: items },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch {
    return Response.json(
      { error: "Unable to load audit logs." },
      { status: 500, headers: { "Cache-Control": "private, no-store" } },
    );
  }
}
