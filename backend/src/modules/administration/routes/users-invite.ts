import { randomBytes } from "node:crypto";
import { getConfiguredInviteRedirectUrl } from "@/config/env";
import { createSupabaseAdminClient } from "@/infrastructure/supabase/admin";
import { recordAdminAuditEvents } from "@/infrastructure/supabase/admin-audit";
import {
  executeEmployeeInvite,
  type AdminUserProfileRecord,
} from "@/infrastructure/supabase/admin-users-core";
import { requireApiAdminUser } from "@/infrastructure/supabase/require-api-user";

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
  if (!redirectTo) {
    return Response.json({ error: "Set APP_URL before sending employee invitations." }, { status: 500 });
  }
  const temporaryPassword = `${randomBytes(24).toString("base64url")}a1!A`;
  let emailSent = false;

  const result = await executeEmployeeInvite(
    {
      findProfileByEmail: async (email) => {
        const { data, error } = await supabaseAdmin
          .from("profiles")
          .select("id, email, display_name, role, is_active, created_at, updated_at")
          .eq("email", email)
          .maybeSingle();
        return {
          profile: (data as AdminUserProfileRecord | null) ?? null,
          error,
        };
      },
      inviteUserByEmail: async (email, options) => {
        const { data, error } = await supabaseAdmin.auth.admin.createUser({
          email,
          email_confirm: true,
          password: temporaryPassword,
          user_metadata: options.data,
          app_metadata: { qa_temporary_password: true },
        });
        if (!error && data.user) {
          try {
            const delivery = await supabaseAdmin.auth.resetPasswordForEmail(email, { redirectTo });
            emailSent = !delivery.error;
          } catch {
            // The account exists and can still sign in with its temporary password.
          }
        }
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
        await recordAdminAuditEvents([{ ...entry, metadata: { ...entry.metadata, email_sent: emailSent } }]);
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
      temporaryPassword,
      emailSent,
      message: emailSent
        ? `Invitation sent to ${result.email}.`
        : `Account created for ${result.email}. The email could not be sent. Use Resend Invite to try again.`,
    },
    { status: 201, headers: { "Cache-Control": "private, no-store" } },
  );
}
