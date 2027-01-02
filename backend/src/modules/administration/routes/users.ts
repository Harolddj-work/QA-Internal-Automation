import { createSupabaseAdminClient } from "@/infrastructure/supabase/admin";
import { requireApiAdminUser } from "@/infrastructure/supabase/require-api-user";
import type { QaRole } from "@/modules/reviews/services/qa-workflow";

export const runtime = "nodejs";

export interface AdminManagedUser {
  id: string;
  email: string;
  display_name: string | null;
  role: "user" | "admin";
  qa_role?: QaRole;
  is_active: boolean;
  created_at: string;
  updated_at: string;
  email_confirmed: boolean;
  must_change_password?: boolean;
  invited_at: string | null;
  last_sign_in_at: string | null;
}

export async function GET(): Promise<Response> {
  const auth = await requireApiAdminUser();
  if (!auth.ok) {
    return auth.response;
  }

  try {
    const supabaseAdmin = createSupabaseAdminClient();

    const [{ data: profiles, error: profilesError }, { data: authUsersData, error: authListError }] =
      await Promise.all([
        supabaseAdmin
          .from("profiles")
          .select("id, email, display_name, role, qa_role, is_active, created_at, updated_at, must_change_password")
          .order("created_at", { ascending: false }),
        supabaseAdmin.auth.admin.listUsers({ page: 1, perPage: 1000 }),
      ]);

    if (profilesError) {
      return Response.json(
        { error: "Unable to load employee profiles." },
        { status: 500, headers: { "Cache-Control": "private, no-store" } },
      );
    }

    const authMetaById = new Map<
      string,
      {
        email_confirmed: boolean;
        invited_at: string | null;
        last_sign_in_at: string | null;
      }
    >();

    if (!authListError && authUsersData?.users) {
      for (const authUser of authUsersData.users) {
        authMetaById.set(authUser.id, {
          email_confirmed: Boolean(authUser.email_confirmed_at ?? authUser.confirmed_at),
          invited_at: authUser.invited_at ?? null,
          last_sign_in_at: authUser.last_sign_in_at ?? null,
        });
      }
    }

    const users: AdminManagedUser[] = (profiles ?? []).map((row) => {
      const authMeta = authMetaById.get(row.id);
      return {
        id: row.id,
        email: row.email,
        display_name: row.display_name ?? null,
        role: row.role === "admin" ? "admin" : "user",
        qa_role: row.qa_role === "qa_senior" || row.qa_role === "qa_manager" ? row.qa_role : "qa",
        is_active: Boolean(row.is_active),
        created_at: row.created_at,
        updated_at: row.updated_at,
        email_confirmed: authMeta?.email_confirmed ?? true,
        must_change_password: row.must_change_password === true,
        invited_at: authMeta?.invited_at ?? null,
        last_sign_in_at: authMeta?.last_sign_in_at ?? null,
      };
    });

    return Response.json(
      { users },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch {
    return Response.json(
      { error: "Unable to load employee directory." },
      { status: 500, headers: { "Cache-Control": "private, no-store" } },
    );
  }
}
