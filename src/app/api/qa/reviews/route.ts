import { requireApiUser } from "@/lib/supabase/require-api-user";
import { isValidUuid } from "@/lib/supabase/api-auth-core";
import { isRecord } from "@/services/projects/qa-workflow";

const reviewActions = ["claim", "approve", "senior_return", "release", "manager_return"];
const headers = { "Cache-Control": "private, no-store" };

export async function POST(request: Request) {
  const auth = await requireApiUser();
  if (!auth.ok) return auth.response;
  const body: unknown = await request.json().catch(() => null);
  if (!isRecord(body) || typeof body.id !== "string" || !isValidUuid(body.id) || typeof body.action !== "string") {
    return Response.json({ error: "Invalid review action." }, { status: 400, headers });
  }
  const note = typeof body.note === "string" ? body.note.trim() : "";
  if (note.length > 2000 || (!["submit_project", "assign_senior"].includes(body.action) && !reviewActions.includes(body.action))) {
    return Response.json({ error: "Check the review action and note." }, { status: 400, headers });
  }
  const waivers = isRecord(body.waivers) ? body.waivers : {};
  if (Object.entries(waivers).some(([key, value]) => !isValidUuid(key) || typeof value !== "string" || value.length > 1000)) {
    return Response.json({ error: "Check the exception reasons." }, { status: 400, headers });
  }
  if (body.action === "assign_senior") {
    if (body.senior !== null && (typeof body.senior !== "string" || !isValidUuid(body.senior))) {
      return Response.json({ error: "Choose an active QA Senior." }, { status: 400, headers });
    }
    const { error } = await auth.supabase.rpc("qa_assign_project_senior", { project: body.id, senior: body.senior });
    if (error) return Response.json({ error: error.code === "22023" || error.code === "42501" ? error.message : "Unable to assign the project reviewer." },
      { status: error.code === "42501" ? 403 : error.code === "22023" ? 400 : 500, headers });
    return Response.json({ id: body.id }, { headers });
  }
  const submitted = body.action === "submit_project";
  const { data, error } = submitted
    ? await auth.supabase.rpc("qa_submit_project_review", { project: body.id, confirm_incomplete: body.confirmIncomplete === true, note })
    : await auth.supabase.rpc("qa_review_action", { review_id: body.id, decision: body.action, note, waivers });
  if (error) {
    if (["22023", "42501", "23505"].includes(error.code)) {
      return Response.json({ error: error.code === "23505" ? "This project already has an open review." : error.message },
        { status: error.code === "42501" ? 403 : error.code === "23505" ? 409 : 400, headers });
    }
    return Response.json({ error: "Unable to save the review." }, { status: 500, headers });
  }
  return Response.json({ id: submitted ? data : body.id }, { headers });
}
