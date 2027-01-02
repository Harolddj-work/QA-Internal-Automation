import { requireApiUser } from "@/infrastructure/supabase/require-api-user";
import type { QaNotificationItem } from "@/modules/notifications/services/notifications";

const headers = { "Cache-Control": "private, no-store" };

function isMissingNotificationsTable(error: { code?: string | null }): boolean {
  return error.code === "42P01" || error.code === "PGRST205";
}

function clampInt(raw: string | null, fallback: number, min: number, max: number): number {
  if (!raw || !/^\d+$/.test(raw)) return fallback;
  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

export async function GET(request: Request) {
  const auth = await requireApiUser();
  if (!auth.ok) return auth.response;

  const { searchParams } = new URL(request.url);
  const filter = searchParams.get("filter") === "unread" ? "unread" : "all";
  const limit = clampInt(searchParams.get("limit"), 20, 1, 50);
  const offset = clampInt(searchParams.get("offset"), 0, 0, 5000);

  let listQuery = auth.supabase
    .from("qa_notifications")
    .select(
      "id, event_type, title, body, project_id, review_id, href, created_at, read_at",
      { count: "exact" },
    )
    .eq("recipient_id", auth.user.id)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .range(offset, offset + limit - 1);

  if (filter === "unread") {
    listQuery = listQuery.is("read_at", null);
  }

  const [listRes, unreadRes] = await Promise.all([
    listQuery,
    auth.supabase
      .from("qa_notifications")
      .select("id", { count: "exact", head: true })
      .eq("recipient_id", auth.user.id)
      .is("read_at", null),
  ]);

  if (listRes.error || unreadRes.error) {
    const err = listRes.error ?? unreadRes.error;
    if (err && isMissingNotificationsTable(err)) {
      return Response.json(
        {
          error: "Notifications require applying the pending notifications database migration.",
          migrationRequired: true,
        },
        { status: 503, headers },
      );
    }
    return Response.json(
      { error: "Unable to load notifications." },
      { status: 500, headers },
    );
  }

  const items = (listRes.data ?? []) as QaNotificationItem[];
  const totalCount = typeof listRes.count === "number" ? listRes.count : items.length;
  const unreadCount = typeof unreadRes.count === "number" ? unreadRes.count : 0;

  return Response.json(
    {
      items,
      unreadCount,
      totalCount,
      hasMore: offset + items.length < totalCount,
    },
    { headers },
  );
}

export async function PATCH() {
  const auth = await requireApiUser();
  if (!auth.ok) return auth.response;

  const { error } = await auth.supabase
    .from("qa_notifications")
    .update({ read_at: new Date().toISOString() })
    .eq("recipient_id", auth.user.id)
    .is("read_at", null);

  if (error) {
    if (isMissingNotificationsTable(error)) {
      return Response.json(
        {
          error: "Notifications require applying the pending notifications database migration.",
          migrationRequired: true,
        },
        { status: 503, headers },
      );
    }
    return Response.json(
      { error: "Unable to mark notifications as read." },
      { status: 500, headers },
    );
  }

  return Response.json({ ok: true, unreadCount: 0 }, { headers });
}
