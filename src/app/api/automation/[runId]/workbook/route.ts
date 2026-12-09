import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import {
  buildUserScopedArtifactBase,
  verifyRunOwnership,
} from "@/lib/supabase/api-auth-core";
import { requireApiUser } from "@/lib/supabase/require-api-user";
import { isValidAutomationRunId } from "@/services/upload/automation-artifacts";

export const runtime = "nodejs";

interface RouteContext {
  params: Promise<{ runId: string }>;
}

export async function GET(_request: Request, context: RouteContext): Promise<Response> {
  const auth = await requireApiUser();
  if (!auth.ok) {
    return auth.response;
  }

  const { runId } = await context.params;
  if (!isValidAutomationRunId(runId)) {
    return Response.json({ error: "Workbook not found." }, { status: 404 });
  }

  const ownership = await verifyRunOwnership(
    {
      getRun: async (id) => {
        const { data, error } = await auth.supabase
          .from("execution_runs")
          .select("id, user_id, workbook_id")
          .eq("id", id)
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
    return Response.json({ error: ownership.error }, { status: ownership.status });
  }

  const workerDirectory = path.join(process.cwd(), "apps", "worker");
  const artifactRoot = buildUserScopedArtifactBase(
    workerDirectory,
    "workflow",
    auth.user.id,
    runId,
  );
  try {
    const runDirectories = (await readdir(artifactRoot, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory() && entry.name.startsWith("run-"));
    if (runDirectories.length !== 1) {
      return Response.json({ error: "Workbook not found." }, { status: 404 });
    }

    const runDirectory = path.join(artifactRoot, runDirectories[0]!.name);
    const workbooks = (await readdir(runDirectory))
      .filter((name) => name.endsWith(".results.xlsx"));
    if (workbooks.length !== 1) {
      return Response.json({ error: "Workbook not found." }, { status: 404 });
    }

    const workbookName = workbooks[0]!;
    const content = await readFile(path.join(runDirectory, workbookName));
    return new Response(new Uint8Array(content), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${workbookName.replace(/["\\]/g, "_")}"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return Response.json({ error: "Workbook not found." }, { status: 404 });
    }
    throw error;
  }
}
