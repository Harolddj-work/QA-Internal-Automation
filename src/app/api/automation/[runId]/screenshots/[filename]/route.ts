import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { readScreenshot } from "../../../../../../../apps/worker/src/execution/screenshots.ts";
import { requireApiUser } from "@/infrastructure/supabase/require-api-user";
import { isValidAutomationRunId } from "@/modules/automation/services/automation-artifacts";
import { parseWorkflowCaseResult } from "@/modules/automation/services/automation-service";
import { findWorkflowRunDirectory } from "@/modules/automation/services/workflow-artifacts";
import { redirectToQaArtifact } from "@/modules/automation/services/qa-artifacts";

export const runtime = "nodejs";

const privateHeaders = { "Cache-Control": "private, no-store" };

function missingScreenshot() {
  return Response.json({ error: "Screenshot not found." }, { status: 404, headers: privateHeaders });
}

export async function GET(_request: Request, { params }: { params: Promise<{ runId: string; filename: string }> }) {
  const auth = await requireApiUser();
  if (!auth.ok) return auth.response;

  const { runId, filename } = await params;
  if (!isValidAutomationRunId(runId) || !/^[a-zA-Z0-9_-]+\.png$/.test(filename)) return missingScreenshot();

  // The same project access policy that gates workbook downloads also gates its screenshots.
  const { data: run, error } = await auth.supabase.from("execution_runs")
    .select("user_id").eq("id", runId).eq("status", "COMPLETED").maybeSingle();
  if (error) return Response.json({ error: "Unable to verify screenshot access." }, { status: 500, headers: privateHeaders });
  if (!run) return missingScreenshot();

  try {
    const managed = await redirectToQaArtifact(runId, filename);
    if (managed) return managed;
    const folder = await findWorkflowRunDirectory(run.user_id, runId);
    if (!folder) return missingScreenshot();
    const manifests = (await readdir(folder, { withFileTypes: true }))
      .filter((entry) => entry.isFile() && entry.name.endsWith(".execution-results.json"));
    if (manifests.length !== 1 || !manifests[0]) return missingScreenshot();
    const manifest: { cases?: unknown[] } = JSON.parse(await readFile(path.join(/*turbopackIgnore: true*/ folder, manifests[0].name), "utf8"));
    if (!Array.isArray(manifest?.cases)) return missingScreenshot();

    for (const row of manifest.cases) {
      const testCase = parseWorkflowCaseResult(row);
      const evidence = testCase.screenshots?.find((screenshot) => screenshot.filename === filename);
      if (!evidence) continue;
      const contents = await readScreenshot(path.join(folder, "screenshots"), testCase, evidence);
      return new Response(new Uint8Array(contents), {
        headers: { ...privateHeaders, "Content-Type": "image/png", "X-Content-Type-Options": "nosniff" },
      });
    }
    return missingScreenshot();
  } catch {
    return missingScreenshot();
  }
}
