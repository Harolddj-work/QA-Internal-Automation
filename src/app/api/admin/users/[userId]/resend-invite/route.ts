import { getConfiguredInviteRedirectUrl } from "@/config/env";
import { createSupabaseAdminClient } from "@/infrastructure/supabase/admin";
import { recordAdminAuditEvents } from "@/infrastructure/supabase/admin-audit";
import {
  executeResendInvite,
  type AdminUserProfileRecord,
} from "@/infrastructure/supabase/admin-users-core";
import { requireApiAdminUser } from "@/infrastructure/supabase/require-api-user";

export const runtime = "nodejs";

interface RouteContext {
  params: Promise<{ userId: string }>;
}

export async function POST(
  _request: Request,
  context: RouteContext,
): Promise<Response> {
  const auth = await requireApiAdminUser();
  if (!auth.ok) {
    return auth.response;
  }

  const { userId } = await context.params;

  let redirectTo: string | undefined;
  try {
    redirectTo = getConfiguredInviteRedirectUrl();
  } catch {
    return Response.json(
      { error: "Server application URL configuration is invalid." },
      { status: 500, headers: { "Cache-Control": "private, no-store" } },
    );
  }

  const supabaseAdmin = createSupabaseAdminClient();
  const result = await executeResendInvite(
    {
      findProfileById: async (targetUserId) => {
        const { data, error } = await supabaseAdmin
          .from("profiles")
          .select("id, email, display_name, role, is_active, created_at, updated_at, must_change_password")
          .eq("id", targetUserId)
          .maybeSingle();
        return {
          profile: (data as AdminUserProfileRecord | null) ?? null,
          error,
        };
      },
      getAuthUserById: async (targetUserId) => {
        const { data, error } = await supabaseAdmin.auth.admin.getUserById(targetUserId);
        return {
          user: data.user ?? null,
          error,
        };
      },
      inviteUserByEmail: async (email, options) => {
        const { error } = await supabaseAdmin.auth.admin.inviteUserByEmail(email, options);
        return { error };
      },
      sendSetupEmail: async (email, destination) => {
        if (!destination) return { error: { message: "APP_URL is not configured." } };
        const { error } = await supabaseAdmin.auth.resetPasswordForEmail(email, { redirectTo: destination });
        return { error };
      },
      writeAuditLog: async (entry) => {
        await recordAdminAuditEvents([entry]);
      },
    },
    {
      actorId: auth.user.id,
      targetUserId: userId,
      redirectTo,
    },
  );

  if (!result.ok) {
    return Response.json(
      { error: result.error },
      { status: result.status, headers: { "Cache-Control": "private, no-store" } },
    );
  }

  return Response.json(
    { message: `Invitation re-sent to ${result.email}.` },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
