import { createHash, randomUUID } from "node:crypto";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { PLANNER_PROMPT_VERSION } from "../../../../apps/worker/src/conversion/ai/planner.ts";
import { computeAiCacheKey, readAiPlanCache, writeAiPlanCache } from "../../../../apps/worker/src/conversion/ai/plan-cache.ts";
import { PlaywrightInstructionFileSchema } from "../../../../apps/worker/src/conversion/schemas/instruction.schema.ts";
import { buildUserScopedArtifactBase } from "@/infrastructure/supabase/api-auth-core";
import { createSupabaseAdminClient } from "@/infrastructure/supabase/admin";
import { requireApiUser } from "@/infrastructure/supabase/require-api-user";
import type { ConversionStatus, WorkbookConversionResult } from "@/modules/workbooks/services/conversion-service";
import { runWorkerCommand } from "@/modules/automation/services/worker-command";
import { requireWorkbookProject, safeWorkbookName } from "@/modules/workbooks/services/workbook-project";
import {
  runPipeline,
  runConversion,
} from "@/modules/automation/services/worker-service";

export const runtime = "nodejs";

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
let artifactQueue: Promise<void> = Promise.resolve();

type PipelineClassification =
  | "READY_FOR_PLANNING"
  | "NEEDS_MANUAL_REVIEW"
  | "SKIPPED_ALREADY_PASSED";

interface PipelineCase {
  testCaseId: string;
  sourceSheet: string;
  sourceRow: number;
  testScenario: string | null;
  classification: PipelineClassification;
  issues: Array<{ message: string }>;
}

interface PipelineResult {
  totalTestCases: number;
  readyForPlanning: number;
  needsManualReview: number;
  skippedAlreadyPassed: number;
  cases: PipelineCase[];
}

interface ConversionReport {
  convertedReady: number;
  needsClarification: number;
  unsupported: number;
  invalid: number;
  conversionErrors: number;
  cases: Array<{
    testCaseId: string;
    sourceSheet: string;
    sourceRow: number;
    status: ConversionStatus;
    clarificationQuestions: string[];
  }>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function nonNegativeInteger(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
    throw new Error(`Worker output has an invalid '${field}' value.`);
  }
  return value;
}

function parsePipelineCase(value: unknown): PipelineCase {
  if (!isRecord(value)
    || typeof value.testCaseId !== "string"
    || typeof value.sourceSheet !== "string"
    || typeof value.sourceRow !== "number"
    || !Number.isInteger(value.sourceRow)
    || !(typeof value.testScenario === "string" || value.testScenario === null)
    || !["READY_FOR_PLANNING", "NEEDS_MANUAL_REVIEW", "SKIPPED_ALREADY_PASSED"].includes(String(value.classification))
    || !Array.isArray(value.issues)) {
    throw new Error("Pipeline CLI produced an invalid test case record.");
  }

  const issues = value.issues.map((issue) => {
    if (!isRecord(issue) || typeof issue.message !== "string") {
      throw new Error("Pipeline CLI produced an invalid validation issue.");
    }
    return { message: issue.message };
  });

  return {
    testCaseId: value.testCaseId,
    sourceSheet: value.sourceSheet,
    sourceRow: value.sourceRow,
    testScenario: value.testScenario,
    classification: value.classification as PipelineClassification,
    issues,
  };
}

function parsePipelineResult(value: unknown): PipelineResult {
  if (!isRecord(value) || !Array.isArray(value.cases)) {
    throw new Error("Pipeline CLI produced an invalid summary file.");
  }
  return {
    totalTestCases: nonNegativeInteger(value.totalTestCases, "totalTestCases"),
    readyForPlanning: nonNegativeInteger(value.readyForPlanning, "readyForPlanning"),
    needsManualReview: nonNegativeInteger(value.needsManualReview, "needsManualReview"),
    skippedAlreadyPassed: nonNegativeInteger(value.skippedAlreadyPassed, "skippedAlreadyPassed"),
    cases: value.cases.map(parsePipelineCase),
  };
}

function isConversionStatus(value: unknown): value is ConversionStatus {
  return value === "READY"
    || value === "NEEDS_CLARIFICATION"
    || value === "UNSUPPORTED"
    || value === "INVALID"
    || value === "CONVERSION_ERROR"
    || value === "SKIPPED_ALREADY_PASSED";
}

function parseConversionReport(value: unknown): ConversionReport {
  if (!isRecord(value) || !Array.isArray(value.cases)) {
    throw new Error("Conversion CLI produced an invalid report file.");
  }

  const cases = value.cases.map((item) => {
    if (!isRecord(item)
      || typeof item.testCaseId !== "string"
      || typeof item.sourceSheet !== "string"
      || typeof item.sourceRow !== "number"
      || !Number.isInteger(item.sourceRow)
      || !isConversionStatus(item.status)
      || !Array.isArray(item.clarificationQuestions)
      || !item.clarificationQuestions.every((question) => typeof question === "string")) {
      throw new Error("Conversion CLI produced an invalid test case report.");
    }
    return {
      testCaseId: item.testCaseId,
      sourceSheet: item.sourceSheet,
      sourceRow: item.sourceRow,
      status: item.status,
      clarificationQuestions: item.clarificationQuestions,
    };
  });

  return {
    convertedReady: nonNegativeInteger(value.convertedReady, "convertedReady"),
    needsClarification: nonNegativeInteger(value.needsClarification, "needsClarification"),
    unsupported: nonNegativeInteger(value.unsupported, "unsupported"),
    invalid: nonNegativeInteger(value.invalid, "invalid"),
    conversionErrors: nonNegativeInteger(value.conversionErrors, "conversionErrors"),
    cases,
  };
}

async function readJsonFile(filePath: string): Promise<unknown> {
  return JSON.parse(await readFile(filePath, "utf8")) as unknown;
}

function sourceKey(testCase: Pick<PipelineCase, "testCaseId" | "sourceSheet" | "sourceRow">): string {
  return `${testCase.sourceSheet}\u0000${testCase.testCaseId}\u0000${testCase.sourceRow}`;
}

function withArtifactLock<T>(operation: () => Promise<T>): Promise<T> {
  const result = artifactQueue.then(operation);
  artifactQueue = result.then(() => undefined, () => undefined);
  return result;
}

export async function POST(request: Request): Promise<Response> {
  const auth = await requireApiUser();
  if (!auth.ok) {
    return auth.response;
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return Response.json(
      { error: "Submit the workbook as multipart form data." },
      { status: 400 },
    );
  }

  if (formData.has("userId") || formData.has("user_id")) {
    return Response.json(
      { error: "Client-supplied user identifiers are not permitted." },
      { status: 400 },
    );
  }

  const upload = formData.get("workbook");

  if (!(upload instanceof File)) {
    return Response.json(
      { error: "Upload an .xlsx workbook to continue." },
      { status: 400 },
    );
  }
  if (!upload.name.toLocaleLowerCase().endsWith(".xlsx")) {
    return Response.json(
      { error: "The pipeline currently accepts .xlsx workbooks only." },
      { status: 415 },
    );
  }
  if (upload.size === 0) {
    return Response.json(
      { error: "The selected workbook is empty." },
      { status: 400 },
    );
  }
  if (upload.size > MAX_UPLOAD_BYTES) {
    return Response.json(
      { error: "The workbook exceeds the 10 MB upload limit." },
      { status: 413 },
    );
  }

  const project = await requireWorkbookProject(auth.supabase, formData.get("projectId"));
  if (project.error) return project.error;
  const projectId = project.id;
  const historyClient = createSupabaseAdminClient();
  const temporaryDirectory = await mkdtemp(path.join(os.tmpdir(), "qa-workbench-"));
  const conversionRunId = randomUUID();
  const safeUploadName = safeWorkbookName(upload.name);
  const workbookBaseName = path.basename(safeUploadName, path.extname(safeUploadName));
  const workbookPath = path.join(temporaryDirectory, "upload.xlsx");
  const temporaryPipelineDirectory = path.join(temporaryDirectory, "pipeline");
  const workerDirectory = process.env.VERCEL === "1"
    ? path.join(temporaryDirectory, "worker")
    : path.join(process.cwd(), "apps", "worker");
  const userConversionRoot = buildUserScopedArtifactBase(
    workerDirectory,
    "conversions",
    auth.user.id,
    conversionRunId,
  );
  const pipelineArtifactsDirectory = path.join(userConversionRoot, "pipeline");
  const conversionArtifactsDirectory = path.join(userConversionRoot, "conversion");
  const temporaryPipelineJsonPath = path.join(temporaryPipelineDirectory, "upload.pipeline.json");
  const temporaryPipelineWorkbookPath = path.join(temporaryPipelineDirectory, "upload.pipeline.xlsx");
  const pipelineJsonPath = path.join(
    pipelineArtifactsDirectory,
    `${workbookBaseName || "workbook"}.pipeline.json`,
  );
  const pipelineWorkbookPath = path.join(
    pipelineArtifactsDirectory,
    `${workbookBaseName || "workbook"}.pipeline.xlsx`,
  );
  const conversionReportPath = path.join(
    conversionArtifactsDirectory,
    `${path.basename(pipelineJsonPath, ".pipeline.json")}.conversion-report.json`,
  );
  const instructionFilePath = path.join(
    conversionArtifactsDirectory,
    `${path.basename(pipelineJsonPath, ".pipeline.json")}.playwright-instructions.json`,
  );

  let conversionRecorded = false;
  try {
    const { error: createError } = await auth.supabase.from("project_conversions")
      .insert({ id: conversionRunId, project_id: projectId, user_id: auth.user.id, workbook_name: safeUploadName });
    if (createError) throw new Error("Unable to initialize project preparation history.");
    conversionRecorded = true;
    const workbookBytes = new Uint8Array(await upload.arrayBuffer());
    const workbookSha256 = createHash("sha256").update(workbookBytes).digest("hex");
    const aiMode = (process.env.CONVERSION_AI_MODE ?? "assisted").trim().toLowerCase();
    const browserMode = (process.env.CONVERSION_BROWSER_MODE ?? "legacy").trim().toLowerCase();
    const aiModel = (process.env.OPENAI_MODEL ?? "").trim();
    const workbookCacheKey = computeAiCacheKey({
      kind: "workbook_conversion",
      projectId,
      workbookSha256,
      aiMode,
      browserMode,
      model: aiModel,
      promptVersion: PLANNER_PROMPT_VERSION,
    });

    const cachedWorkbook = await readAiPlanCache<WorkbookConversionResult>({
      cacheKey: workbookCacheKey,
      kind: "workbook_conversion",
    });
    if (cachedWorkbook) {
      const { data: updated, error: updateError } = await historyClient.from("project_conversions").update({
        status: "COMPLETED",
        total_cases: cachedWorkbook.pipeline.totalTestCases,
        ready_cases: cachedWorkbook.summary.convertedReady,
      }).eq("id", conversionRunId).eq("project_id", projectId).select("id").maybeSingle();
      if (updateError || !updated) throw new Error("Unable to update project preparation history.");

      const currentAccess = await requireWorkbookProject(auth.supabase, projectId);
      if (currentAccess.error) return currentAccess.error;

      return Response.json({
        ...cachedWorkbook,
        sourceFileName: upload.name,
        reusedCachedPreparation: true,
      });
    }

    await writeFile(workbookPath, workbookBytes);
    const { pipeline, conversion, instructionCases } = await withArtifactLock(async () => {
      await runPipeline(
        workbookPath,
        temporaryPipelineDirectory,
      );
      await mkdir(pipelineArtifactsDirectory, { recursive: true });
      await mkdir(conversionArtifactsDirectory, { recursive: true });
      await copyFile(temporaryPipelineJsonPath, pipelineJsonPath);
      await copyFile(temporaryPipelineWorkbookPath, pipelineWorkbookPath);
      const pipelineResult = parsePipelineResult(await readJsonFile(pipelineJsonPath));

      if (process.env.VERCEL === "1") {
        await runConversion(
          pipelineJsonPath,
          conversionArtifactsDirectory,
        );
      } else {
        await runWorkerCommand(
          "conversion",
          [pipelineJsonPath, conversionArtifactsDirectory],
          {
            QA_USAGE_PROJECT_ID: projectId,
            QA_USAGE_ACTIVITY: "Workbook preparation",
          },
        );
      }
      const conversionResult = parseConversionReport(await readJsonFile(conversionReportPath));
      const instructionFile = PlaywrightInstructionFileSchema.parse(
        await readJsonFile(instructionFilePath),
      );
      return {
        pipeline: pipelineResult,
        conversion: conversionResult,
        instructionCases: new Map(
          instructionFile.testCases.map((testCase) => [sourceKey(testCase), testCase]),
        ),
      };
    });
    const conversionCases = new Map(
      conversion.cases.map((testCase) => [sourceKey(testCase), testCase]),
    );

    const testCases = pipeline.cases.map((testCase) => {
      const convertedCase = conversionCases.get(sourceKey(testCase));
      const instructionCase = instructionCases.get(sourceKey(testCase));
      if (testCase.classification === "READY_FOR_PLANNING" && !convertedCase) {
        throw new Error(`Conversion report is missing case '${testCase.testCaseId}'.`);
      }
      if (convertedCase?.status === "READY" && !instructionCase) {
        throw new Error(`Playwright instructions are missing READY case '${testCase.testCaseId}'.`);
      }

      return {
        testCaseId: testCase.testCaseId,
        sourceSheet: testCase.sourceSheet,
        sourceRow: testCase.sourceRow,
        scenario: testCase.testScenario,
        status: convertedCase?.status
          ?? (testCase.classification === "SKIPPED_ALREADY_PASSED"
            ? "SKIPPED_ALREADY_PASSED" as const
            : "NEEDS_CLARIFICATION" as const),
        clarificationQuestions: convertedCase?.clarificationQuestions
          ?? testCase.issues.map((issue) => issue.message),
        actions: instructionCase?.actions ?? [],
        assertions: instructionCase?.assertions ?? [],
      };
    });

    const { data: updated, error: updateError } = await historyClient.from("project_conversions").update({
      status: "COMPLETED", total_cases: pipeline.totalTestCases, ready_cases: conversion.convertedReady,
    }).eq("id", conversionRunId).eq("project_id", projectId).select("id").maybeSingle();
    if (updateError || !updated) throw new Error("Unable to update project preparation history.");

    const currentAccess = await requireWorkbookProject(auth.supabase, projectId);
    if (currentAccess.error) return currentAccess.error;

    const responsePayload: WorkbookConversionResult = {
      sourceFileName: upload.name,
      pipeline: {
        totalTestCases: pipeline.totalTestCases,
        readyForPlanning: pipeline.readyForPlanning,
        needsManualReview: pipeline.needsManualReview,
        skippedAlreadyPassed: pipeline.skippedAlreadyPassed,
      },
      summary: {
        convertedReady: conversion.convertedReady,
        needsClarification: conversion.needsClarification,
        unsupported: conversion.unsupported,
        invalid: conversion.invalid,
        conversionErrors: conversion.conversionErrors,
      },
      testCases,
    };

    if (conversion.conversionErrors === 0) {
      await writeAiPlanCache({
        cacheKey: workbookCacheKey,
        kind: "workbook_conversion",
        projectId,
        model: aiModel || "deterministic",
        promptVersion: PLANNER_PROMPT_VERSION,
        payload: responsePayload,
      });
    }

    return Response.json(responsePayload);
  } catch (error) {
    console.error("Workbook pipeline/conversion failed:", error);
    if (conversionRecorded) {
      const { error: historyError } = await historyClient.from("project_conversions")
        .update({ status: "FAILED" }).eq("id", conversionRunId).eq("project_id", projectId);
      if (historyError) console.error("Unable to mark project preparation as failed.", historyError.code);
    }
    return Response.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "The workbook could not be converted.",
      },
      { status: 500 },
    );
  } finally {
    await rm(temporaryDirectory, { recursive: true, force: true });
  }
}
