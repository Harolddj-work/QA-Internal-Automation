import { requireApiUser } from "@/infrastructure/supabase/require-api-user";
import { createSupabaseAdminClient } from "@/infrastructure/supabase/admin";
import { getSupabaseServerConfig } from "@/config/env";
import { isValidUuid } from "@/infrastructure/supabase/api-auth-core";
import { failureCategories, isRecord } from "@/modules/reviews/services/qa-workflow";
import { sealResponse } from "../../../../../../apps/worker/src/qa/sealed-response.ts";

export const runtime = "nodejs";
const headers = { "Cache-Control": "private, no-store" };
const fail = (error: string, status: number) => Response.json({ error }, { status, headers });
type Context = { params: Promise<{ runId: string }> };

export async function GET(_request: Request, { params }: Context) {
  const auth = await requireApiUser();
  if (!auth.ok) return auth.response;
  const { runId } = await params;
  if (!isValidUuid(runId)) return fail("Run not found.", 404);
  const [run, job, classifications] = await Promise.all([
    auth.supabase.from("execution_runs").select("status,user_id").eq("id", runId).maybeSingle(),
    auth.supabase.from("qa_jobs").select("root_run_id,parent_run_id,selection,result,progress,challenge,error").eq("run_id", runId).maybeSingle(),
    auth.supabase.from("qa_failure_classifications").select("case_id,category").eq("run_id", runId),
  ]);
  if (run.error || job.error || classifications.error) return fail("Unable to load the test run.", 500);
  if (!run.data || !job.data) return fail("Run not found.", 404);
  const { root_run_id, parent_run_id, selection, result, progress, challenge, error } = job.data;
  const suite = run.data.status === "COMPLETED" ? await auth.supabase.rpc("qa_run_rollup", { root: root_run_id }) : null;
  if (suite?.error) return fail("Unable to load the combined suite result.", 500);
  return Response.json({ runId, rootRunId: root_run_id, parentRunId: parent_run_id, selection, result, progress, error,
    challenge: run.data.user_id === auth.user.id && challenge && Date.parse(challenge.expiresAt) > Date.now() ? challenge : null,
    status: run.data.status, userId: run.data.user_id,
    classifications: Object.fromEntries((classifications.data ?? []).map(row => [row.case_id, row.category])),
    suite: suite?.data ?? [],
  }, { headers });
}

export async function POST(request: Request, { params }: Context) {
  const auth = await requireApiUser();
  if (!auth.ok) return auth.response;
  const { runId } = await params;
  if (!isValidUuid(runId)) return fail("Run not found.", 404);
  const body: unknown = await request.json().catch(() => null);
  if (!isRecord(body)) return fail("Invalid run action.", 400);
  if (body.action === "2fa") {
    if (typeof body.challengeId !== "string" || !isValidUuid(body.challengeId)) return fail("Invalid verification challenge.", 400);
    const code = typeof body.code === "string" ? body.code.trim() : "";
    if (body.cancel !== true && (!code || code.length > 64 || /[\r\n]/.test(code))) return fail("Enter a valid verification code.", 400);
    const payload = JSON.stringify({ challengeId: body.challengeId, ...(body.cancel === true ? { cancelled: true } : { code }) });
    const encrypted = sealResponse(payload, getSupabaseServerConfig().secretKey, `${runId}:${body.challengeId}`);
    const { data, error } = await createSupabaseAdminClient().rpc("qa_store_response", { job: runId, actor: auth.user.id, challenge_id: body.challengeId, encrypted });
    if (error) return fail("Unable to submit the verification response.", 500);
    if (!data) return fail("This verification challenge has expired or already has a response.", 409);
  } else if (body.action === "classify") {
    if (typeof body.caseId !== "string" || !isValidUuid(body.caseId) || !failureCategories.some(category => category === body.category)) return fail("Select a valid failure category.", 400);
    const { error } = await auth.supabase.rpc("qa_classify_failure", { job: runId, target: body.caseId, classification: body.category });
    if (error) return fail("Unable to classify this failure.", error.code === "42501" ? 403 : 500);
  } else {
    return fail("Unsupported run action.", 400);
  }
  return Response.json({ ok: true }, { headers });
}
