import { createSupabaseAdminClient } from "@/infrastructure/supabase/admin";
import { recordAdminAuditEvents } from "@/infrastructure/supabase/admin-audit";
import {
  createSerializedRunner,
  executeAdminUserPatch,
  isAdminUuid,
  type AdminUserProfileRecord,
} from "@/infrastructure/supabase/admin-users-core";
import { requireApiAdminUser } from "@/infrastructure/supabase/require-api-user";

export const runtime = "nodejs";

const runSerializedAdminMutation = createSerializedRunner();

interface RouteContext {
  params: Promise<{ userId: string }>;
}

export async function GET(
  _request: Request,
  context: RouteContext,
): Promise<Response> {
  const auth = await requireApiAdminUser();
  if (!auth.ok) {
    return auth.response;
  }

  const { userId } = await context.params;
  if (!isAdminUuid(userId)) {
    return Response.json(
      { error: "Invalid user identifier." },
      { status: 400, headers: { "Cache-Control": "private, no-store" } },
    );
  }

  const supabaseAdmin = createSupabaseAdminClient();
  const { data, error } = await supabaseAdmin
    .from("profiles")
    .select("id, email, display_name, role, is_active, created_at, updated_at")
    .eq("id", userId)
    .maybeSingle();

  if (error) {
    return Response.json(
      { error: "Unable to load employee profile." },
      { status: 500, headers: { "Cache-Control": "private, no-store" } },
    );
  }

  if (!data) {
    return Response.json(
      { error: "Employee profile not found." },
      { status: 404, headers: { "Cache-Control": "private, no-store" } },
    );
  }

  return Response.json(
    { user: data },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}

export async function PATCH(
  request: Request,
  context: RouteContext,
): Promise<Response> {
  const auth = await requireApiAdminUser();
  if (!auth.ok) {
    return auth.response;
  }

  const { userId } = await context.params;
  if (!isAdminUuid(userId)) {
    return Response.json(
      { error: "Invalid user identifier." },
      { status: 400, headers: { "Cache-Control": "private, no-store" } },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json(
      { error: "Submit a valid JSON payload." },
      { status: 400, headers: { "Cache-Control": "private, no-store" } },
    );
  }

  const supabaseAdmin = createSupabaseAdminClient();

  const result = await runSerializedAdminMutation(() =>
    executeAdminUserPatch(
      {
        getTargetProfile: async (targetId) => {
          const { data, error } = await supabaseAdmin
            .from("profiles")
            .select("id, email, display_name, role, is_active, created_at, updated_at")
            .eq("id", targetId)
            .maybeSingle();
          return {
            profile: (data as AdminUserProfileRecord | null) ?? null,
            error,
          };
        },
        countActiveAdmins: async () => {
          const { count, error } = await supabaseAdmin
            .from("profiles")
            .select("id", { count: "exact", head: true })
            .eq("role", "admin")
            .eq("is_active", true);
          return { count, error };
        },
        updateProfile: async (targetId, updates) => {
          const { data, error } = await supabaseAdmin
            .from("profiles")
            .update(updates)
            .eq("id", targetId)
            .select("id, email, display_name, role, is_active, created_at, updated_at")
            .single();
          return {
            profile: (data as AdminUserProfileRecord | null) ?? null,
            error,
          };
        },
        syncAuthBanStatus: async (targetId, banned) => {
          const { error } = await supabaseAdmin.auth.admin.updateUserById(targetId, {
            ban_duration: banned ? "876000h" : "none",
          });
          return { error };
        },
        writeAuditLog: async (entries) => {
          await recordAdminAuditEvents(entries);
        },
      },
      {
        actorId: auth.user.id,
        targetUserId: userId,
        body,
      },
    ),
  );

  if (!result.ok) {
    return Response.json(
      { error: result.error },
      { status: result.status, headers: { "Cache-Control": "private, no-store" } },
    );
  }

  return Response.json(
    { user: result.user },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
