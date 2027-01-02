import fs from "node:fs/promises";
import path from "node:path";

export type WorkflowProgressPhase =
  | "pipeline"
  | "conversion"
  | "execution"
  | "writeback"
  | "completed";

export interface WorkflowProgressSnapshot {
  phase: WorkflowProgressPhase;
  phaseLabel: string;
  detail: string;
  percent: number;
  currentCaseIndex?: number | undefined;
  totalCases?: number | undefined;
  currentTestCaseId?: string | undefined;
  completedTestCaseIds?: string[] | undefined;
  passedCases?: number | undefined;
  failedCases?: number | undefined;
  reviewCases?: number | undefined;
  currentAttempt?: number | undefined;
  maxAttempts?: number | undefined;
  retrying?: boolean | undefined;
  retryReason?: string | undefined;
  retryCount?: number | undefined;
  updatedAt: string;
}

export async function writeWorkflowProgress(
  interactionDirectory: string | undefined,
  input: Omit<WorkflowProgressSnapshot, "updatedAt">,
): Promise<void> {
  if (!interactionDirectory) return;
  try {
    await fs.mkdir(interactionDirectory, { recursive: true, mode: 0o700 });
    const targetPath = path.join(interactionDirectory, "progress.json");
    const tempPath = `${targetPath}.${process.pid}.${Date.now()}.tmp`;
    const snapshot: WorkflowProgressSnapshot = {
      ...input,
      percent: Math.max(0, Math.min(100, Math.round(input.percent))),
      updatedAt: new Date().toISOString(),
    };
    await fs.writeFile(tempPath, JSON.stringify(snapshot), { encoding: "utf8", mode: 0o600 });
    await fs.rename(tempPath, targetPath);
  } catch {
    // Progress reporting is best-effort and must never fail an automation run.
  }
}
