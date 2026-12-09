import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { buildUserScopedArtifactBase } from "@/lib/supabase/api-auth-core";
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

  const { data: run, error } = await auth.supabase.from("execution_runs")
    .select("user_id").eq("id", runId).eq("status", "COMPLETED").maybeSingle();
  if (error) return Response.json({ error: "Unable to verify workbook access." }, { status: 500 });
  if (!run) {
    return Response.json({ error: "Workbook not found." }, { status: 404 });
  }

  const workerDirectory = path.join(process.cwd(), "apps", "worker");
  const artifactRoot = buildUserScopedArtifactBase(
    workerDirectory,
    "workflow",
    run.user_id,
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
        "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(workbookName).replace(/['()*]/g, (char) => `%${char.charCodeAt(0).toString(16)}`)}`,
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
