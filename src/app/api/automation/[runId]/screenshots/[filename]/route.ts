import { createHash } from "node:crypto";
import ExcelJS from "exceljs";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { pngDimensions, readScreenshot, screenshotFilename } from "../../../../../../../apps/worker/src/execution/screenshots.ts";
import { requireApiUser } from "@/lib/supabase/require-api-user";
import { isValidAutomationRunId } from "@/services/upload/automation-artifacts";
import { parseWorkflowCaseResult } from "@/services/upload/automation-service";
import { findWorkflowRunDirectory } from "@/services/upload/workflow-artifacts";

export const runtime = "nodejs";

const privateHeaders = { "Cache-Control": "private, no-store" };

function missingScreenshot() {
  return Response.json({ error: "Screenshot not found." }, { status: 404, headers: privateHeaders });
}

function pngResponse(contents: Uint8Array) {
  return new Response(new Uint8Array(contents), {
    headers: { ...privateHeaders, "Content-Type": "image/png", "X-Content-Type-Options": "nosniff" },
  });
}

async function readDeployedScreenshot(userId: string, runId: string, filename: string) {
  const storage = createSupabaseAdminClient().storage.from("automation-artifacts");
  const folder = `${userId}/${runId}`;
  const { data: image } = await storage.download(`${folder}/screenshots/${filename}`);
  if (image) return pngResponse(new Uint8Array(await image.arrayBuffer()));

  // Earlier deployments retained the original PNG only inside the workbook.
  const { data: manifestFile } = await storage.download(`${folder}/execution-results.json`);
  if (!manifestFile) return missingScreenshot();
  const manifest: { cases?: unknown[] } = JSON.parse(await manifestFile.text());
  if (!Array.isArray(manifest?.cases)) return missingScreenshot();
  const evidence = manifest.cases.flatMap((row) => {
    const testCase = parseWorkflowCaseResult(row);
    return (testCase.screenshots ?? []).filter((entry) =>
      entry.filename === filename && screenshotFilename(testCase, entry.attempt, entry.status) === filename,
    );
  })[0];
  if (!evidence) return missingScreenshot();

  const { data: workbookFile } = await storage.download(`${folder}/results.xlsx`);
  if (!workbookFile) return missingScreenshot();
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(await workbookFile.arrayBuffer());
  for (const media of workbook.model.media ?? []) {
    const bytes = media.buffer;
    if (media.extension !== "png" || !Buffer.isBuffer(bytes) || createHash("sha256").update(bytes).digest("hex") !== evidence.sha256) continue;
    pngDimensions(bytes);
    return pngResponse(bytes);
  }
  return missingScreenshot();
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
    if (process.env.VERCEL === "1") return await readDeployedScreenshot(run.user_id, runId, filename);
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
      return pngResponse(contents);
    }
    return missingScreenshot();
  } catch {
    return missingScreenshot();
  }
}
