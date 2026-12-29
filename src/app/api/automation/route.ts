import { randomUUID } from "node:crypto";
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";

import os from "node:os";
import path from "node:path";
import * as XLSX from "xlsx";

import {
  buildUserScopedArtifactBase,
  isValidUuid,
  verifyWorkbookOwnership,
} from "@/infrastructure/supabase/api-auth-core";

import { requireApiUser } from "@/infrastructure/supabase/require-api-user";
import { createSupabaseAdminClient } from "@/infrastructure/supabase/admin";
import {
  registerAutomationInteraction,
  unregisterAutomationInteraction,
} from "@/modules/automation/services/automation-interactions";
import { detectCaseListAuthRequirements, TWO_FACTOR_TIMEOUT_MS } from "@/modules/workbooks/services/auth-requirements";
import { materializeZendeskStorageStateFile, validateZendeskAccountSession } from "@/modules/workbooks/services/zendesk-account-session";
import { materializeBrowserAccountSessions, requireVerifiedBrowserAccounts } from "@/modules/workbooks/services/browser-account-session";
import { getZendeskOAuthSessionToken } from "@/modules/workbooks/services/zendesk-oauth-store";
import { runWorkerCommand } from "@/modules/automation/services/worker-command";
import { isExecutionRunCancelled, watchRunCancellation } from "@/modules/automation/services/run-cancellation";
import { findWorkflowRunDirectory } from "@/modules/automation/services/workflow-artifacts";
import { requireWorkbookProject, safeWorkbookName } from "@/modules/workbooks/services/workbook-project";
import { runWorkflow } from "../../../../apps/worker/src/workflow/workflow.ts";
import { readWorkbook } from "../../../../apps/worker/src/pipeline/readWorkbook.js";
import { extractWorksheetCases, findHeaderMap, flagWorksheetDuplicates } from "../../../../apps/worker/src/pipeline/normalize.js";
import { EXCLUDED_SHEET_NAMES } from "../../../../apps/worker/src/pipeline/processWorkbook.js";

export const runtime = "nodejs";
export const maxDuration = 300;

const IS_VERCEL = process.env.VERCEL === "1";

const MAX_UPLOAD_BYTES = IS_VERCEL
  ? 4 * 1024 * 1024
  : 10 * 1024 * 1024;

const ARTIFACT_BUCKET = "automation-artifacts";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeAllowedOrigins(raw: string): string {
  const origins = new Set<string>();

  for (const entry of raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)) {
    let parsed: URL;

    try {
      parsed = new URL(entry);
    } catch {
      throw new Error(
        "Invalid origin. Provide HTTP(S) URLs or origins."
      );
    }

    if (
      !["http:", "https:"].includes(parsed.protocol) ||
      !parsed.hostname ||
      parsed.username ||
      parsed.password
    ) {
      throw new Error(
        "Allowed origins must be HTTP(S) origins without credentials."
      );
    }

    origins.add(parsed.origin);
  }

  return Array.from(origins).join(",");
}

function extractOriginsFromWorkbookBuffer(
  buffer: Uint8Array
): string {
  const origins = new Set<string>();
  const urlPattern = /https?:\/\/[^\s"'<>`)\]},;]+/gi;

  try {
    const workbook = XLSX.read(buffer, {
      type: "array",
    });

    for (const sheetName of workbook.SheetNames) {
      const sheet = workbook.Sheets[sheetName];

      if (!sheet) continue;

      const rows = XLSX.utils.sheet_to_json<unknown[]>(
        sheet,
        {
          header: 1,
          raw: false,
          defval: "",
        }
      );

      for (const row of rows) {
        if (!Array.isArray(row)) continue;

        for (const cell of row) {
          if (
            typeof cell !== "string" ||
            !cell.includes("http")
          ) {
            continue;
          }

          const matches = cell.match(urlPattern);

          if (!matches) continue;

          for (const rawUrl of matches) {
            const cleaned = rawUrl.replace(/[.,;:]+$/, "");

            try {
              const parsed = new URL(cleaned);

              if (
                ["http:", "https:"].includes(
                  parsed.protocol
                ) &&
                parsed.hostname &&
                !parsed.username &&
                !parsed.password
              ) {
                origins.add(parsed.origin);
              }
            } catch {
              // Skip malformed workbook URLs.
            }
          }
        }
      }
    }
  } catch {
    return "";
  }

  return Array.from(origins).join(",");
}

export async function POST(
  request: Request
): Promise<Response> {
  const auth = await requireApiUser();

  if (!auth.ok) {
    return auth.response;
  }

  let formData: FormData;

  try {
    formData = await request.formData();
  } catch {
    return Response.json(
      {
        error: "Submit the workbook as multipart form data.",
      },
      { status: 400 }
    );
  }

  if (
    formData.has("userId") ||
    formData.has("user_id")
  ) {
    return Response.json(
      {
        error: "Client-supplied user identifiers are not permitted.",
      },
      { status: 400 }
    );
  }

  const upload = formData.get("workbook");
  const rawAllowedOrigins =
    formData.get("allowedOrigins");

  const rawWorkbookId = formData.get("workbookId");
  const rawInteractionId = formData.get("interactionId");
  const rawZendeskOAuthKey = formData.get("zendeskOAuthKey");
  const rawZendeskOAuthSessionId = formData.get("zendeskOAuthSessionId");

  let interactionId: string | null = null;
  if (typeof rawInteractionId === "string" && rawInteractionId.trim().length > 0) {
    if (!isValidUuid(rawInteractionId.trim())) {
      return Response.json(
        { error: "Invalid automation interaction identifier." },
        { status: 400 },
      );
    }
    interactionId = rawInteractionId.trim();
  }

  let zendeskOAuthKey =
    typeof rawZendeskOAuthKey === "string" && rawZendeskOAuthKey.trim().length > 0
      ? rawZendeskOAuthKey.trim()
      : null;

  if (
    !zendeskOAuthKey
    && typeof rawZendeskOAuthSessionId === "string"
    && rawZendeskOAuthSessionId.trim().length > 0
  ) {
    const sessionId = rawZendeskOAuthSessionId.trim();
    if (!isValidUuid(sessionId)) {
      return Response.json(
        { error: "Invalid Zendesk OAuth session identifier." },
        { status: 400 },
      );
    }
    const sessionToken = getZendeskOAuthSessionToken(sessionId, auth.user.id);
    if (!sessionToken) {
      return Response.json(
        { error: "Your Zendesk OAuth session expired. Please reconnect Zendesk OAuth and retry." },
        { status: 401 },
      );
    }
    zendeskOAuthKey = sessionToken;
  }

  const rawProjectId = formData.get("projectId");

  if (
    typeof rawProjectId !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(rawProjectId.trim())
  ) {
    return Response.json(
      { error: "A valid project ID is required." },
      { status: 400 }
    );
  }

  const validatedProjectId = rawProjectId.trim();

  const { data: hasProjectAccess, error: projectAccessError } =
    await auth.supabase.rpc("can_access_project", {
      target_project: validatedProjectId,
    });

  if (projectAccessError) {
    console.error("Project access validation failed:", projectAccessError);

    return Response.json(
      { error: "Unable to validate project access." },
      { status: 500 }
    );
  }

  if (hasProjectAccess !== true) {
    return Response.json(
      { error: "You do not have access to this project." },
      { status: 403 }
    );
  }

  let validatedWorkbookId: string | null = null;

  if (
    typeof rawWorkbookId === "string" &&
    rawWorkbookId.trim().length > 0
  ) {
    const ownership = await verifyWorkbookOwnership(
      async (workbookId) => {
        const { data, error } = await auth.supabase
          .from("workbooks")
          .select("id, user_id")
          .eq("id", workbookId)
          .maybeSingle();

        return {
          workbook: data,
          error,
        };
      },
      {
        workbookId: rawWorkbookId.trim(),
        userId: auth.user.id,
      }
    );

    if (!ownership.ok) {
      return Response.json(
        { error: ownership.error },
        { status: ownership.status }
      );
    }

    validatedWorkbookId = ownership.workbook.id;
  }

  if (!(upload instanceof File)) {
    return Response.json(
      {
        error: "Upload an .xlsx workbook to continue.",
      },
      { status: 400 }
    );
  }

  if (
    !upload.name
      .toLocaleLowerCase()
      .endsWith(".xlsx")
  ) {
    return Response.json(
      {
        error: "Automation currently accepts .xlsx workbooks only.",
      },
      { status: 415 }
    );
  }

  if (upload.size === 0) {
    return Response.json(
      {
        error: "The selected workbook is empty.",
      },
      { status: 400 }
    );
  }

  if (upload.size > MAX_UPLOAD_BYTES) {
    return Response.json(
      {
        error: `The workbook exceeds the ${IS_VERCEL ? 4 : 10
          } MB upload limit.`,
      },
      { status: 413 }
    );
  }

  const envOverrides: Record<string, string> = {};

  let requestedOrigins = "";

  try {
    if (
      typeof rawAllowedOrigins === "string" &&
      rawAllowedOrigins.trim()
    ) {
      requestedOrigins =
        normalizeAllowedOrigins(rawAllowedOrigins);
    }
  } catch (error) {
    return Response.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Invalid Allowed Origins value.",
      },
      { status: 400 }
    );
  }

  const workbookName = safeWorkbookName(upload.name);
  const project = await requireWorkbookProject(auth.supabase, validatedProjectId);
  if (project.error) return project.error;
  const projectId = project.id;
  const historyClient = createSupabaseAdminClient();

  if (IS_VERCEL) {
    let configuredOrigins: string;

    try {
      configuredOrigins = normalizeAllowedOrigins(
        process.env.QA_ALLOWED_ORIGINS ?? "",
      );
    } catch {
      return Response.json(
        { error: "Server browser origins are incorrectly configured." },
        { status: 503 },
      );
    }

    if (!configuredOrigins) {
      return Response.json(
        { error: "QA_ALLOWED_ORIGINS is not configured on the server." },
        { status: 503 },
      );
    }

    const approvedOrigins = new Set(configuredOrigins.split(","));

    if (
      requestedOrigins &&
      requestedOrigins
        .split(",")
        .some((origin) => !approvedOrigins.has(origin))
    ) {
      return Response.json(
        { error: "One or more requested origins are not approved." },
        { status: 403 },
      );
    }

    envOverrides.QA_ALLOWED_ORIGINS =
      requestedOrigins || configuredOrigins;
    envOverrides.QA_HEADLESS = "true";
  } else if (requestedOrigins) {
    envOverrides.QA_ALLOWED_ORIGINS = requestedOrigins;
  }

  const temporaryDirectory = await mkdtemp(
    path.join(os.tmpdir(), "qa-automation-"),
  );
  const runId = randomUUID();

  const workerDirectory = IS_VERCEL
    ? path.join(temporaryDirectory, "worker")
    : path.join(process.cwd(), "apps", "worker");

  const artifactRoot = buildUserScopedArtifactBase(
    workerDirectory,
    "workflow",
    auth.user.id,
    runId
  );
  const inputDirectory = path.join(temporaryDirectory, "input");
  const workbookPath = path.join(inputDirectory, workbookName);
  const startedAt = new Date().toISOString();

  const { error: createRunError } = await auth.supabase
    .from("execution_runs")
    .insert({
      id: runId,
      user_id: auth.user.id,
      workbook_id: validatedWorkbookId,
      project_id: projectId,
      status: "RUNNING",
      interaction_id: interactionId,
      started_at: startedAt,
      metadata: {
        sourceFileName: workbookName,
      },
    });

  if (createRunError) {
    console.error("Failed to initialize execution run record:", createRunError);
    await rm(temporaryDirectory, { recursive: true, force: true });
    return Response.json(
      {
        error: "Unable to initialize the execution run record.",
        code: createRunError.code,
      },
      { status: 500 }
    );
  }

  const cancellation = watchRunCancellation(historyClient, runId);
  const cancelFile = path.join(temporaryDirectory, "cancel-run");
  let markerWrite: Promise<void> | undefined;
  if (!IS_VERCEL) {
    cancellation.signal.addEventListener("abort", () => {
      markerWrite = writeFile(cancelFile, "", { mode: 0o600 }).catch(error => {
        console.error("Unable to notify the workbook worker of cancellation.", error);
      });
    }, { once: true });
  }
  const uploadedArtifacts: string[] = [];
  try {
    await cancellation.check();
    cancellation.signal.throwIfAborted();
    const workbookBytes = new Uint8Array(
      await upload.arrayBuffer()
    );
    const workbook = await readWorkbook(Buffer.from(workbookBytes));
    const runnableCases = workbook.worksheets.flatMap(sheet => {
      if (EXCLUDED_SHEET_NAMES.has(sheet.name.trim().toLowerCase())) return [];
      const header = findHeaderMap(sheet);
      if (!header) return [];
      const rows = extractWorksheetCases(sheet, header);
      flagWorksheetDuplicates(rows);
      return rows.filter(row => row.classification === "READY_FOR_PLANNING");
    });
    const authRequirements = detectCaseListAuthRequirements(runnableCases.map(row => ({
      channel: row.channel, testData: row.testData, steps: row.testSteps, expected: row.expectedOutput,
    })));
    const checkZendesk = authRequirements.requiresStrictBrowserSession
      || (authRequirements.requiresZendeskAccountLogin && !zendeskOAuthKey);
    if (checkZendesk) {
      const validation = await validateZendeskAccountSession(auth.user.id, {
        expectedSubdomain: authRequirements.zendeskStaffSubdomain ?? authRequirements.zendeskApiSubdomain,
        forceRefresh: true,
      });
      if (validation.outcome !== "valid") {
        throw new Error(validation.reason ?? "Complete Zendesk Account Sign-In in Connections before starting this run.");
      }
    }

    // Preserve existing automatic origin detection locally.
    // Never authorize arbitrary workbook URLs on Vercel.
    if (
      !IS_VERCEL &&
      !envOverrides.QA_ALLOWED_ORIGINS
    ) {
      const autoOrigins =
        extractOriginsFromWorkbookBuffer(workbookBytes);

      if (autoOrigins) {
        envOverrides.QA_ALLOWED_ORIGINS = autoOrigins;
      }
    }

    await mkdir(inputDirectory, {
      recursive: true,
    });

    await writeFile(workbookPath, workbookBytes);
    await mkdir(path.dirname(artifactRoot), { recursive: true });
    const interactionDir = path.join(temporaryDirectory, "interaction");
    if (interactionId) {
      await mkdir(interactionDir, { recursive: true, mode: 0o700 });
      registerAutomationInteraction(interactionId, {
        userId: auth.user.id,
        projectId,
        interactionDir,
      });
    }
    const zendeskStorageStatePath = await materializeZendeskStorageStateFile(
      auth.user.id,
      temporaryDirectory,
    );
    const browserAccountEnv = await materializeBrowserAccountSessions(auth.user.id, temporaryDirectory);
    await requireVerifiedBrowserAccounts(auth.user.id, runnableCases, browserAccountEnv, cancellation.signal);
    if (checkZendesk && !zendeskStorageStatePath) {
      throw new Error("Complete Zendesk Account Sign-In in Connections before starting this run.");
    }
    const workflowEnv = {
      ...envOverrides,
      QA_USAGE_PROJECT_ID: projectId,
      QA_USAGE_ACTIVITY: "Automation planning",
      QA_2FA_TIMEOUT_MS: String(TWO_FACTOR_TIMEOUT_MS),
      ...(zendeskStorageStatePath ? { QA_STORAGE_STATE: zendeskStorageStatePath } : {}),
      ...browserAccountEnv,
      ...(interactionId ? { QA_INTERACTION_DIR: interactionDir } : {}),
      ...(zendeskOAuthKey ? { QA_ZENDESK_OAUTH_TOKEN: zendeskOAuthKey } : {}),
    };

    let resultsPath: string;
    let outputWorkbookPath: string;
    if (IS_VERCEL) {
      const workflow = await runWorkflow({
        original: workbookPath,
        outputDir: artifactRoot,
        progress: console.log,
        env: { ...process.env, ...workflowEnv },
        signal: cancellation.signal,
      });
      resultsPath = workflow.executionResults;
      outputWorkbookPath = workflow.outputWorkbook;
    } else {
      await runWorkerCommand("workflow", ["run", workbookPath, artifactRoot], { ...workflowEnv, QA_RUN_CANCEL_FILE: cancelFile });
      const runDirectory = await findWorkflowRunDirectory(auth.user.id, runId);
      if (!runDirectory) {
        throw new Error("The workflow did not produce exactly one result directory.");
      }
      const baseName = path.basename(workbookName, path.extname(workbookName));
      resultsPath = path.join(runDirectory, `${baseName}.execution-results.json`);
      outputWorkbookPath = path.join(runDirectory, `${baseName}.results.xlsx`);
    }

    cancellation.signal.throwIfAborted();
    const executionResults: unknown = JSON.parse(
      await readFile(resultsPath, "utf8")
    );

    if (
      !isRecord(executionResults) ||
      typeof executionResults.generatedAt !== "string" ||
      !isRecord(executionResults.counts) ||
      typeof executionResults.alreadyPassed !== "number" ||
      !Array.isArray(executionResults.cases)
    ) {
      throw new Error(
        "The workflow produced an invalid execution results file."
      );
    }

    await stat(outputWorkbookPath);

    const outputFileName = path.basename(
      outputWorkbookPath
    );

    // Persist the results before Vercel deletes temporary files.
    if (IS_VERCEL) {
      const storagePath =
        `${auth.user.id}/${runId}/results.xlsx`;

      const { error: uploadError } =
        await auth.supabase.storage
          .from(ARTIFACT_BUCKET)
          .upload(
            storagePath,
            await readFile(outputWorkbookPath),
            {
              contentType:
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
              upsert: false,
            }
          );

      if (uploadError) {
        throw new Error(
          `Failed to upload results workbook: ${uploadError.message}`
        );
      }

      uploadedArtifacts.push(storagePath);
      cancellation.signal.throwIfAborted();
      const resultsStoragePath = `${auth.user.id}/${runId}/execution-results.json`;
      const { error: resultsUploadError } =
        await auth.supabase.storage
          .from(ARTIFACT_BUCKET)
          .upload(
            resultsStoragePath,
            await readFile(resultsPath),
            {
              contentType: "application/json",
              upsert: false,
            }
          );

      if (resultsUploadError) {
        throw new Error(
          `Failed to upload execution results: ${resultsUploadError.message}`
        );
      }
      uploadedArtifacts.push(resultsStoragePath);
    }

    const passedCases = Number(
      executionResults.counts.PASS ?? 0
    );

    const failedCases = Number(
      executionResults.counts.FAIL ?? 0
    );

    const flakyCases = Number(
      executionResults.counts.FLAKY ?? 0
    );

    const cannotRunCases = Number(
      executionResults.counts["CANNOT RUN"] ?? 0
    );

    const totalCases = executionResults.cases.length;

    cancellation.signal.throwIfAborted();
    const { data: updated, error: updateRunError } = await historyClient
      .from("execution_runs")
      .update({
        status: "COMPLETED",
        total_cases: totalCases,
        passed_cases: passedCases,
        failed_cases: failedCases,
        flaky_cases: flakyCases,
        cannot_run_cases: cannotRunCases,
        completed_at: new Date().toISOString(),
        metadata: {
          sourceFileName: workbookName,
          outputFileName,
          alreadyPassed: executionResults.alreadyPassed,
        },
      })
      .eq("id", runId)
      .eq("user_id", auth.user.id)
      .eq("project_id", projectId)
      .eq("status", "RUNNING")
      .select("id")
      .maybeSingle();
    if (updateRunError || !updated) {
      throw new Error("Unable to update the execution run record.");
    }

    const currentAccess = await requireWorkbookProject(auth.supabase, projectId);
    if (currentAccess.error) return currentAccess.error;

    return Response.json({
      runId,
      generatedAt: executionResults.generatedAt,
      counts: executionResults.counts,
      alreadyPassed: executionResults.alreadyPassed,
      cases: executionResults.cases,
      outputFileName,
      workbookUrl: `/api/automation/${runId}/workbook`,
    });
  } catch (error) {
    if (cancellation.signal.aborted || await isExecutionRunCancelled(historyClient, runId)) {
      if (uploadedArtifacts.length) {
        await historyClient.storage.from(ARTIFACT_BUCKET).remove(uploadedArtifacts).catch(() => undefined);
      }
      await rm(artifactRoot, { recursive: true, force: true }).catch(console.error);
      return Response.json({ error: "Run cancelled." }, { status: 409 });
    }
    console.error("Workbook automation failed:", error);
    const { error: historyError } = await historyClient
      .from("execution_runs")
      .update({
        status: "FAILED",
        completed_at: new Date().toISOString(),
      })
      .eq("id", runId)
      .eq("user_id", auth.user.id)
      .eq("project_id", projectId)
      .eq("status", "RUNNING");
    if (historyError) {
      console.error("Unable to mark execution run as failed.", historyError.code);
    }
    await rm(artifactRoot, { recursive: true, force: true }).catch(console.error);
    return Response.json(
      {
        error:
          "The workbook automation failed. Check the server logs for details.",
      },
      { status: 500 }
    );
  } finally {
    cancellation.stop();
    await markerWrite;
    if (interactionId) {
      unregisterAutomationInteraction(interactionId);
    }
    await rm(temporaryDirectory, { recursive: true, force: true });
  }
}
