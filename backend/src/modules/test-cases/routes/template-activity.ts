import { isValidUuid } from "@/infrastructure/supabase/api-auth-core";
import { requireApiUser } from "@/infrastructure/supabase/require-api-user";
import { templateActivityActions } from "@/modules/test-cases/services/qa-template-activity";

const headers = { "Cache-Control": "private, no-store" };
const problem = (error: string, status: number) => Response.json({ error }, { status, headers });

function manilaDay(value: string | null, end = false): string | null {
  if (!value) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error("Enter a valid date.");
  const timestamp = Date.parse(`${value}T00:00:00.000Z`);
  if (!Number.isFinite(timestamp) || new Date(timestamp).toISOString().slice(0, 10) !== value) {
    throw new Error("Enter a valid date.");
  }
  return new Date(Date.parse(`${value}T00:00:00+08:00`) + (end ? 86400000 : 0)).toISOString();
}

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const projectId = params.get("project");
  if (projectId !== null && !isValidUuid(projectId)) return problem("Project not found.", 404);
  const auth = await requireApiUser({ requireAdmin: projectId === null });
  if (!auth.ok) return auth.response;

  const page = Number(params.get("page") ?? 1);
  const pageSize = Number(params.get("size") ?? 25);
  if (!Number.isInteger(page) || page < 1 || page > 1_000_000 || ![10, 25, 50].includes(pageSize)) {
    return problem("Invalid activity page.", 400);
  }
  const action = params.get("action") || null;
  if (action && !Object.hasOwn(templateActivityActions, action)) return problem("Invalid activity filter.", 400);
  const snapshot = params.get("snapshot");
  const checkNew = params.get("new") === "1";
  if ((snapshot && !Number.isFinite(Date.parse(snapshot))) || (checkNew && !snapshot)) {
    return problem("Invalid activity snapshot.", 400);
  }
  let fromTime;
  let untilTime;
  try {
    fromTime = manilaDay(params.get("from"));
    untilTime = manilaDay(params.get("to"), true);
    if (fromTime && untilTime && fromTime >= untilTime) return problem("The end date must be on or after the start date.", 400);
  } catch (error) {
    return problem(error instanceof Error ? error.message : "Invalid date range.", 400);
  }

  const { data, error } = await auth.supabase.rpc("qa_template_activity", {
    project: projectId,
    term: params.get("q")?.trim().slice(0, 120) || null,
    event_filter: action,
    from_time: fromTime,
    until_time: untilTime,
    page_number: page,
    page_size: pageSize,
    snapshot_at: snapshot,
    check_new: checkNew,
  });
  if (error?.code === "42501") return problem("You don’t have access to this template activity.", 403);
  if (error?.code === "PGRST202" || error?.code === "42883") {
    return problem("Apply Supabase migration 20261216000005_qa_template_activity.sql to enable template activity.", 503);
  }
  if (error) return problem("Unable to load template activity.", 500);
  return Response.json(data, { headers });
}
