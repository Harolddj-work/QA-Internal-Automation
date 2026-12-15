import "server-only";

import { readdir } from "node:fs/promises";
import path from "node:path";
import { buildUserScopedArtifactBase } from "@/infrastructure/supabase/api-auth-core";

export async function findWorkflowRunDirectory(userId: string, runId: string): Promise<string | null> {
  const root = buildUserScopedArtifactBase(path.join(process.cwd(), "apps", "worker"), "workflow", userId, runId);
  try {
    const runs = (await readdir(root, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory() && entry.name.startsWith("run-"));
    return runs.length === 1 && runs[0] ? path.join(root, runs[0].name) : null;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}
