import { isValidUuid } from "@/infrastructure/supabase/api-auth-core";
import { requireApiUser } from "@/infrastructure/supabase/require-api-user";

const headers = { "Cache-Control": "private, no-store" };

export async function PATCH(
  _request: Request,
  context: { params: Promise<{ notificationId: string }> },
) {
  const auth = await requireApiUser();
  if (!auth.ok) return auth.response;

  const { notificationId } = await context.params;
  if (!isValidUuid(notificationId)) {
    return Response.json(
      { error: "Invalid notification identifier." },
      { status: 400, headers },
    );
  }

  const { data: existing, error: lookupError } = await auth.supabase
    .from("qa_notifications")
    .select("id, read_at")
    .eq("id", notificationId)
    .eq("recipient_id", auth.user.id)
    .maybeSingle();

  if (lookupError) {
    if (lookupError.code === "42P01" || lookupError.code === "PGRST205") {
      return Response.json(
        {
          error: "Notifications require applying the pending notifications database migration.",
          migrationRequired: true,
        },
        { status: 503, headers },
      );
    }
    return Response.json(
      { error: "Unable to update notification." },
      { status: 500, headers },
    );
  }

  if (!existing) {
    return Response.json(
      { error: "Notification not found." },
      { status: 404, headers },
    );
  }

  if (existing.read_at) {
    return Response.json({ ok: true, id: notificationId, read_at: existing.read_at }, { headers });
  }

  const readAt = new Date().toISOString();
  const { error: updateError } = await auth.supabase
    .from("qa_notifications")
    .update({ read_at: readAt })
    .eq("id", notificationId)
    .eq("recipient_id", auth.user.id)
    .is("read_at", null);

  if (updateError) {
    return Response.json(
      { error: "Unable to update notification." },
      { status: 500, headers },
    );
  }

  return Response.json({ ok: true, id: notificationId, read_at: readAt }, { headers });
}
