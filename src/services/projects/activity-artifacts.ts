import "server-only";

import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { PipelineInputSchema, PlaywrightInstructionFileSchema } from "../../../apps/worker/src/conversion/schemas/instruction.schema.ts";
import { buildUserScopedArtifactBase } from "@/lib/supabase/api-auth-core";
import { parseWorkflowCaseResult, workflowScreenshotPreviews } from "@/services/upload/automation-service";
import { findWorkflowRunDirectory } from "@/services/upload/workflow-artifacts";
import { PROJECT_ACTIVITY_PAGE_SIZE, type ProjectActivityCase, type ProjectActivityDetails, type ProjectActivityStage } from "./activity-details";

type ActivityKind = "preparation" | "run";

const suffixes: Record<ProjectActivityStage, string> = {
  preview: ".pipeline.json",
  prepared: ".playwright-instructions.json",
  report: ".conversion-report.json",
  results: ".execution-results.json",
};

async function entries(directory: string) {
  try {
    return await readdir(directory, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

function sections(values: Record<string, string | string[] | undefined | null>) {
  return Object.entries(values).flatMap(([label, value]) => {
    const lines = Array.isArray(value) ? value.filter(Boolean) : value ? [value] : [];
    return lines.length ? [{ label, lines }] : [];
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : [];
}

function reportCases(value: unknown): ProjectActivityCase[] {
  if (!isRecord(value) || !Array.isArray(value.cases)) throw new Error("Invalid preparation report.");
  return value.cases.map((row: unknown) => {
    if (!isRecord(row) || typeof row.testCaseId !== "string" || typeof row.sourceSheet !== "string"
      || typeof row.sourceRow !== "number" || !Number.isInteger(row.sourceRow) || typeof row.status !== "string") {
      throw new Error("Invalid preparation report case.");
    }
    return {
      testCaseId: row.testCaseId, sourceSheet: row.sourceSheet, sourceRow: row.sourceRow, status: row.status,
      sections: sections({ "Validation issues": strings(row.issues), Clarifications: strings(row.clarificationQuestions), Notes: strings(row.notes) }),
    };
  });
}

async function readStage(directory: string, stage: ProjectActivityStage): Promise<unknown> {
  const files = (await entries(directory)).filter((entry) => entry.isFile() && entry.name.endsWith(suffixes[stage]));
  if (files.length !== 1 || !files[0]) return null;
  return JSON.parse(await readFile(path.join(/*turbopackIgnore: true*/ directory, files[0].name), "utf8")) as unknown;
}

function caseKey(row: Pick<ProjectActivityCase, "testCaseId" | "sourceSheet" | "sourceRow">) {
  return JSON.stringify([row.sourceSheet, row.sourceRow, row.testCaseId]);
}

export async function readProjectActivityDetails(input: {
  actorId: string; activityId: string; kind: ActivityKind; stage: ProjectActivityStage; page: number; downloadable: boolean;
}): Promise<ProjectActivityDetails> {
  const { actorId, activityId, kind, stage, page, downloadable } = input;
  const empty: ProjectActivityDetails = { available: false, total: 0, cases: [] };
  if (kind === "preparation" && stage === "results") return empty;

  let directory = "";
  let raw: unknown;
  if (kind === "run" && stage === "results" && process.env.VERCEL === "1") {
    if (!downloadable) return empty;
    const { data } = await createSupabaseAdminClient().storage.from("automation-artifacts")
      .download(`${actorId}/${activityId}/execution-results.json`);
    raw = data ? JSON.parse(await data.text()) : null;
  } else if (kind === "preparation") {
    const root = buildUserScopedArtifactBase(path.join(process.cwd(), "apps", "worker"), "conversions", actorId, activityId);
    directory = path.join(root, stage === "preview" ? "pipeline" : "conversion");
  } else {
    const runDirectory = await findWorkflowRunDirectory(actorId, activityId);
    if (!runDirectory) return empty;
    directory = runDirectory;
  }
  if (directory) raw = await readStage(directory, stage);
  if (raw === null && stage !== "report") return empty;
  let cases: ProjectActivityCase[];
  let workbookUrl: string | undefined;
  switch (stage) {
    case "preview":
      cases = PipelineInputSchema.parse(raw).cases.map((row) => ({
        testCaseId: row.testCaseId, sourceSheet: row.sourceSheet, sourceRow: row.sourceRow,
        scenario: row.testScenario, status: row.classification,
        sections: sections({ Channel: row.channel, Role: row.actorRole, Preconditions: row.preCondition,
          "Test data": row.testData, Steps: row.testSteps, "Expected output": row.expectedOutput,
          "Validation issues": row.issues?.map((issue) => issue.message) }),
      }));
      break;
    case "prepared":
      cases = PlaywrightInstructionFileSchema.parse(raw).testCases.map((row) => ({
        testCaseId: row.testCaseId, sourceSheet: row.sourceSheet, sourceRow: row.sourceRow,
        scenario: row.scenario, status: row.status,
        sections: sections({ Actions: row.actions.map((action) => action.description),
          Assertions: row.assertions.map((assertion) => assertion.description), Notes: row.notes }),
      }));
      break;
    case "report": {
      const pipeline = await readStage(kind === "preparation" ? path.join(directory, "..", "pipeline") : directory, "preview");
      if (raw === null && pipeline === null) return empty;
      cases = raw === null ? [] : reportCases(raw);
      if (pipeline !== null) {
        const preparedKeys = new Set(cases.map(caseKey));
        for (const row of PipelineInputSchema.parse(pipeline).cases) {
          if (preparedKeys.has(caseKey(row))) continue;
          cases.push({
            testCaseId: row.testCaseId, sourceSheet: row.sourceSheet, sourceRow: row.sourceRow,
            scenario: row.testScenario, status: row.classification,
            sections: sections({ "Validation issues": row.issues?.map((issue) => issue.message) }),
          });
        }
      }
      break;
    }
    case "results": {
      if (!isRecord(raw) || !Array.isArray(raw.cases)) throw new Error("Invalid test results.");
      if (downloadable) workbookUrl = `/api/automation/${activityId}/workbook`;
      cases = raw.cases.map(parseWorkflowCaseResult).map((row) => ({
        testCaseId: row.testCaseId, sourceSheet: row.sourceSheet, sourceRow: row.sourceRow, status: row.status,
        screenshots: downloadable ? workflowScreenshotPreviews(activityId, row.screenshots) : [],
        sections: sections({ "Actual result": row.actualResult, Remarks: row.remarks,
          Attempts: row.attempts.flatMap((attempt) => [
            `Attempt ${attempt.attempt}: ${attempt.status}`,
            ...attempt.actions.map((action) => `Action ${action.index} (${action.status}): ${action.detail}`),
            ...attempt.assertions.map((assertion) => `Assertion ${assertion.index} (${assertion.status}): ${assertion.detail}`),
            ...attempt.errors,
          ]) }),
      }));
      break;
    }
  }

  const start = (page - 1) * PROJECT_ACTIVITY_PAGE_SIZE;
  return { available: true, total: cases.length, cases: cases.slice(start, start + PROJECT_ACTIVITY_PAGE_SIZE), workbookUrl };
}
