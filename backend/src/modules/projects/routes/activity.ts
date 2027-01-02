import { isValidUuid } from "@/infrastructure/supabase/api-auth-core";
import { requireApiUser } from "@/infrastructure/supabase/require-api-user";
import { readProjectActivityDetails } from "@/modules/projects/services/activity-artifacts";
import { PROJECT_ACTIVITY_STAGES, type ProjectActivityStage } from "@/modules/projects/services/activity-details";

export const runtime = "nodejs";

export async function GET(request: Request, context: { params: Promise<{ projectId: string; activityId: string }> }) {
  const auth = await requireApiUser();
  if (!auth.ok) return auth.response;
  const { projectId, activityId } = await context.params;
  const params = new URL(request.url).searchParams;
  const kind = params.get("kind");
  const stage = params.get("stage");
  const page = Number(params.get("page") ?? 1);
  const headers = { "Cache-Control": "private, no-store" };

  if (!isValidUuid(projectId) || !isValidUuid(activityId) || (kind !== "preparation" && kind !== "run")
    || !stage || !Object.hasOwn(PROJECT_ACTIVITY_STAGES, stage) || !Number.isSafeInteger(page) || page < 1 || page > 1_000_000) {
    return Response.json({ error: "Invalid project activity selection." }, { status: 400, headers });
  }

  // Both tables apply project membership policies. The artifact path uses the recorded author.
  const { data: activity, error } = await auth.supabase.from(kind === "run" ? "execution_runs" : "project_conversions")
    .select("user_id, status")
    .eq("id", activityId).eq("project_id", projectId).maybeSingle();
  if (error) return Response.json({ error: "Unable to verify project activity access." }, { status: 500, headers });
  if (!activity) return Response.json({ error: "Project activity not found." }, { status: 404, headers });
  if (!activity.user_id) return Response.json({ available: false, total: 0, cases: [] }, { headers });

  try {
    const details = await readProjectActivityDetails({ actorId: activity.user_id, activityId, kind,
      stage: stage as ProjectActivityStage, page, downloadable: kind === "run" && activity.status === "COMPLETED" });
    return Response.json(details, { headers });
  } catch {
    return Response.json({ error: "Unable to load the saved details for this activity." }, { status: 500, headers });
  }
}
