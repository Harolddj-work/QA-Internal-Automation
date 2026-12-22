import "server-only";

import { createSupabaseAdminClient } from "@/infrastructure/supabase/admin";
import type { FailureEvidence } from "@/modules/automation/services/failure-evidence";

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

export interface QaArtifactCaseRow {
  caseId: string;
  key: string;
  status: string;
  failureEvidence?: FailureEvidence;
}

function extractQaArtifactCases(result: unknown): QaArtifactCaseRow[] {
  const rawCases =
    result && typeof result === "object" && Array.isArray((result as { cases?: unknown }).cases)
      ? (result as { cases: unknown[] }).cases
      : [];
  return rawCases
    .filter(
      (row: unknown): row is QaArtifactCaseRow =>
        Boolean(
          row &&
            typeof row === "object" &&
            typeof (row as { caseId?: unknown }).caseId === "string" &&
            typeof (row as { key?: unknown }).key === "string" &&
            typeof (row as { status?: unknown }).status === "string",
        ),
    )
    .map((row: QaArtifactCaseRow) => ({
      caseId: row.caseId,
      key: row.key,
      status: row.status,
      ...(row.failureEvidence && typeof row.failureEvidence === "object"
        ? { failureEvidence: row.failureEvidence }
        : {}),
    }));
}

export async function loadQaJobCases(runId: string): Promise<QaArtifactCaseRow[]> {
  // Only call after the user-scoped execution_runs query verifies project access.
  const admin = createSupabaseAdminClient();
  const { data: job, error } = await admin
    .from("qa_jobs")
    .select("result")
    .eq("run_id", runId)
    .maybeSingle();
  if (error || !job) return [];
  return extractQaArtifactCases(job.result);
}

export async function downloadQaWorkbookBuffer(runId: string): Promise<{
  buffer: Uint8Array;
  cases: QaArtifactCaseRow[];
} | null> {
  // Only call after the user-scoped execution_runs query verifies project access.
  const admin = createSupabaseAdminClient();
  const { data: job, error } = await admin
    .from("qa_jobs")
    .select("artifact_prefix,result")
    .eq("run_id", runId)
    .maybeSingle();
  if (error || !job?.artifact_prefix) return null;

  const downloaded = await admin.storage
    .from("qa-workbench-results")
    .download(`${job.artifact_prefix}/results.xlsx`);
  if (downloaded.error || !downloaded.data) return null;

  const arrayBuffer = await downloaded.data.arrayBuffer();
  const cases = extractQaArtifactCases(job.result);

  return { buffer: new Uint8Array(arrayBuffer), cases };
}
