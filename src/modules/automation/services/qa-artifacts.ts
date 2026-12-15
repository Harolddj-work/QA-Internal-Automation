import "server-only";

import { createSupabaseAdminClient } from "@/infrastructure/supabase/admin";

export async function redirectToQaArtifact(runId: string, filename: string): Promise<Response | null> {
  // Only call after the user-scoped execution_runs query verifies project access.
  const admin = createSupabaseAdminClient();
  const { data: job, error } = await admin.from("qa_jobs").select("artifact_prefix,result").eq("run_id", runId).maybeSingle();
  if (error?.code === "PGRST205" || error?.code === "42P01") return null;
  if (error) return Response.json({ error: "Unable to verify run evidence." }, { status: 500 });
  if (!job) return null;
  const headers = { "Cache-Control": "private, no-store" };
  const workbook = filename === "results.xlsx";
  const exists = workbook || job.result?.cases?.some((row: { screenshots?: { filename: string }[] }) => row.screenshots?.some(shot => shot.filename === filename));
  if (!job.artifact_prefix) return null;
  if (!exists) return Response.json({ error: "Evidence not found." }, { status: 404, headers });
  const signed = await admin.storage.from("qa-workbench-results").createSignedUrl(`${job.artifact_prefix}/${filename}`, 60, workbook ? { download: "qa-results.xlsx" } : undefined);
  if (signed.error) return Response.json({ error: "Evidence not found." }, { status: 404, headers });
  return new Response(null, { status: 302, headers: { ...headers, Location: signed.data.signedUrl } });
}
