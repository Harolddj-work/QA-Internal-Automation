import { requireApiAdminUser } from "@/infrastructure/supabase/require-api-user";
import { isValidUuid } from "@/infrastructure/supabase/api-auth-core";
import { isRecord, qaRoles } from "@/modules/reviews/services/qa-workflow";

export async function POST(request: Request, { params }: { params: Promise<{ userId: string }> }) {
  const auth = await requireApiAdminUser();
  if (!auth.ok) return auth.response;
  const { userId } = await params;
  const body: unknown = await request.json().catch(() => null);
  if (!isValidUuid(userId) || !isRecord(body) || !qaRoles.some(role => role === body.role)) {
    return Response.json({ error: "Select a valid QA role." }, { status: 400 });
  }
  const { error } = await auth.supabase.rpc("qa_assign_role", { target: userId, next_role: body.role });
  if (error) return Response.json({ error: "Unable to update the QA role." }, { status: error.code === "42501" ? 403 : 500 });
  return Response.json({ role: body.role });
}
