import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { requireApiUser } from "@/lib/supabase/require-api-user";
import { isValidAutomationRunId } from "@/services/upload/automation-artifacts";
import { findWorkflowRunDirectory } from "@/services/upload/workflow-artifacts";
import { verifyRunOwnership } from "@/lib/supabase/api-auth-core";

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

  const ownership = await verifyRunOwnership(
    {
      getRun: async (id) => {
        const { data, error } = await auth.supabase
          .from("execution_runs")
          .select("id, user_id, workbook_id")
          .eq("id", id)
          .eq("status", "COMPLETED")
          .maybeSingle();

        return { run: data, error };
      },
      getWorkbook: async (workbookId) => {
        const { data, error } = await auth.supabase
          .from("workbooks")
          .select("id, user_id")
          .eq("id", workbookId)
          .maybeSingle();

        return { workbook: data, error };
      },
    },
    { runId, userId: auth.user.id },
  );

  if (!ownership.ok) {
    return Response.json(
      { error: ownership.error },
      { status: ownership.status },
    );
  }

  if (IS_VERCEL) {
    const storagePath = `${auth.user.id}/${runId}/results.xlsx`;
    const { data, error } = await auth.supabase.storage
      .from(ARTIFACT_BUCKET)
      .createSignedUrl(storagePath, 60, { download: true });

    if (error || !data) {
      console.error(
        "Workbook signed URL generation failed:",
        error?.message,
      );
      return Response.json(
        { error: "Workbook not found." },
        { status: 404 },
      );
    }

    return new Response(null, {
      status: 302,
      headers: {
        Location: data.signedUrl,
        "Cache-Control": "private, no-store",
      },
    });
  }

  try {
    const runDirectory = await findWorkflowRunDirectory(auth.user.id, runId);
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