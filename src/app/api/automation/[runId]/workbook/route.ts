import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { requireApiUser } from "@/infrastructure/supabase/require-api-user";
import { isValidAutomationRunId } from "@/modules/automation/services/automation-artifacts";
import { findWorkflowRunDirectory } from "@/modules/automation/services/workflow-artifacts";
import { downloadQaWorkbookBuffer, redirectToQaArtifact } from "@/modules/automation/services/qa-artifacts";
import { enrichWorkbookWithClassifications } from "@/modules/automation/services/qa-workbook-export";
import { createSupabaseAdminClient } from "@/infrastructure/supabase/admin";

export const runtime = "nodejs";

const IS_VERCEL = process.env.VERCEL === "1";
const ARTIFACT_BUCKET = "automation-artifacts";

interface RouteContext {
  params: Promise<{
    runId: string;
  }>;
}

export async function GET(
  _request: Request,
  context: RouteContext
): Promise<Response> {
  const auth = await requireApiUser();

  if (!auth.ok) {
    return auth.response;
  }

  const { runId } = await context.params;

  if (!isValidAutomationRunId(runId)) {
    return Response.json(
      { error: "Workbook not found." },
      { status: 404 }
    );
  }

  const { data: run, error: runError } = await auth.supabase.from("execution_runs").select("user_id")
    .eq("id", runId).eq("status", "COMPLETED").maybeSingle();
  if (runError) return Response.json({ error: "Unable to verify workbook access." }, { status: 500 });
  if (!run) return Response.json({ error: "Workbook not found." }, { status: 404 });

  try {
    const managedDownload = await downloadQaWorkbookBuffer(runId);
    if (managedDownload) {
      const { data: classificationRows, error: classError } = await auth.supabase
        .from("qa_failure_classifications")
        .select("case_id, category")
        .eq("run_id", runId);
      if (classError && classError.code !== "PGRST205" && classError.code !== "42P01") {
        return Response.json(
          { error: "Unable to load failure classifications." },
          { status: 500 },
        );
      }
      const classifications: Record<string, string> = {};
      for (const row of classificationRows ?? []) {
        if (typeof row.case_id === "string" && typeof row.category === "string") {
          classifications[row.case_id] = row.category;
        }
      }
      const enriched = await enrichWorkbookWithClassifications(
        managedDownload.buffer,
        managedDownload.cases,
        classifications,
      );
      return new Response(new Uint8Array(enriched), {
        headers: {
          "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "Content-Disposition": "attachment; filename=\"qa-results.xlsx\"",
          "Cache-Control": "private, no-store",
        },
      });
    }

    const managed = await redirectToQaArtifact(runId, "results.xlsx");
    if (managed) return managed;
    if (IS_VERCEL) {
      const storagePath = `${run.user_id}/${runId}/results.xlsx`;
      const { data, error } = await createSupabaseAdminClient().storage
        .from(ARTIFACT_BUCKET)
        .createSignedUrl(storagePath, 60, { download: true });

      if (error || !data) return Response.json({ error: "Workbook not found." }, { status: 404 });

      return new Response(null, {
        status: 302,
        headers: { Location: data.signedUrl, "Cache-Control": "private, no-store" },
      });
    }

    const runDirectory = await findWorkflowRunDirectory(run.user_id, runId);
    if (!runDirectory) {
      return Response.json({ error: "Workbook not found." }, { status: 404 });
    }

    const workbooks = (await readdir(runDirectory))
      .filter((name) => name.endsWith(".results.xlsx"));
    if (workbooks.length !== 1) {
      return Response.json(
        { error: "Workbook not found." },
        { status: 404 }
      );
    }

    const workbookName = workbooks[0]!;
    const content = await readFile(path.join(/*turbopackIgnore: true*/ runDirectory, workbookName));
    return new Response(new Uint8Array(content), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(workbookName).replace(/['()*]/g, (char) => `%${char.charCodeAt(0).toString(16)}`)}`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    if (
      (error as NodeJS.ErrnoException).code ===
      "ENOENT"
    ) {
      return Response.json(
        { error: "Workbook not found." },
        { status: 404 }
      );
    }

    throw error;
  }
}
