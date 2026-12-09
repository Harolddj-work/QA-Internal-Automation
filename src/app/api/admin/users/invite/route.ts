import { getConfiguredInviteRedirectUrl } from "@/lib/env";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { recordAdminAuditEvents } from "@/lib/supabase/admin-audit";
import {
  executeEmployeeInvite,
  type AdminUserProfileRecord,
} from "@/lib/supabase/admin-users-core";
import { requireApiAdminUser } from "@/lib/supabase/require-api-user";

export const runtime = "nodejs";

export async function POST(request: Request): Promise<Response> {
  const auth = await requireApiAdminUser();
  if (!auth.ok) {
    return auth.response;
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

  const result = await executeEmployeeInvite(
    {
      findProfileByEmail: async (email) => {
        const { data, error } = await supabaseAdmin
          .from("profiles")
          .select("id, email, display_name, role, is_active, created_at, updated_at")
          .ilike("email", email)
          .maybeSingle();
        return {
          profile: (data as AdminUserProfileRecord | null) ?? null,
          error,
        };
      },
      inviteUserByEmail: async (email, options) => {
        const { data, error } = await supabaseAdmin.auth.admin.inviteUserByEmail(
          email,
          options,
        );
        return {
          userId: data.user?.id ?? null,
          error,
        };
      },
      updateProfileDisplayName: async (userId, displayName) => {
        const { error } = await supabaseAdmin
          .from("profiles")
          .update({ display_name: displayName })
          .eq("id", userId);
        return { error };
      },
      writeAuditLog: async (entry) => {
        await recordAdminAuditEvents([entry]);
      },
    },
    {
      actorId: auth.user.id,
      body,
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
    {
      user: {
        id: result.userId,
        email: result.email,
        role: result.role,
      },
      message: `Invitation sent to ${result.email}.`,
    },
    { status: 201, headers: { "Cache-Control": "private, no-store" } },
  );
}
