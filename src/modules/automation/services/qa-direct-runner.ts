import { dependencyScope } from "../../../../apps/worker/src/execution/dependency-run.ts";
import { createAsyncAdapterRegistry } from "../../../../apps/worker/src/execution/async-verification-runner.ts";
import { createZendeskAsyncAdapters } from "../../../../apps/worker/src/execution/zendesk-async-adapter.ts";
import "server-only";

import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { parseEnv } from "node:util";
import { buildUserScopedArtifactBase } from "@/infrastructure/supabase/api-auth-core";
import { getSupabaseServerConfig } from "@/config/env";
import { createSupabaseAdminClient } from "@/infrastructure/supabase/admin";
import { getProjectQaPolicy } from "@/modules/projects/services/project-qa-policy";
import { isExecutionRunCancelled, watchRunCancellation } from "./run-cancellation";
import { detectCaseListAuthRequirements, TWO_FACTOR_TIMEOUT_MS } from "@/modules/workbooks/services/auth-requirements";
import { resolveBrowserAuthoring } from "../../../../apps/worker/src/conversion/utils/browser-authoring.js";
import { isSocialWorkflow } from "../../../../apps/worker/src/conversion/utils/social-ticket.js";
import { materializeBrowserAccountSessions, requireVerifiedBrowserAccounts } from "@/modules/workbooks/services/browser-account-session";
import {
  clearZendeskAccountSessionIfMatching,
  getZendeskAccountSessionStatus,
  materializeZendeskIdentityStorageStates,
  materializeZendeskStorageStateWithMeta,
  refreshZendeskStorageStateFromFile,
  transferAgentSessionKey,
  validateZendeskAccountSession,
} from "@/modules/workbooks/services/zendesk-account-session";
import type { DynamicProjectCase } from "../../../../apps/worker/src/conversion/utils/project-context.js";
import { getUserEmailConnection } from "@/modules/workbooks/services/email-connection-store";
import {
  registerAutomationInteraction,
  unregisterAutomationInteraction,
} from "@/modules/automation/services/automation-interactions";
import {
  DEFAULT_QA_THRESHOLDS,
  outcomeStatuses,
  qaOutcome,
  type AutoFailureClassification,
  type EffectiveRunConfigSnapshot,
  type OutcomeStatus,
  type QaCaseSnapshot,
  type QaThresholdConfig,
} from "../../../../apps/worker/src/qa/contracts.ts";
import { classifyCaseFailureDeterministically } from "../../../../apps/worker/src/qa/failure-classifier.ts";
import {
  analyzeConversationCase,
  buildEffectiveRunConfigSnapshot,
  rehydrateRuntimeSnapshotConversation,
  resolveAvailableNluSourcesForUrl,
} from "../../../../apps/worker/src/qa/case-analyzer.ts";
import { createIntentAlignmentEvaluator } from "../../../../apps/worker/src/qa/intent-alignment.ts";
import { createSemanticEvaluator } from "../../../../apps/worker/src/qa/semantic.ts";
import { safeParseQaThresholdConfig } from "../../../../apps/worker/src/qa/thresholds.ts";
import {
  hasChatTurnFields,
  resolveBrowserConversation,
} from "../../../../apps/worker/src/qa/conversation-fields.ts";
import { writeQaWorkbook } from "../../../../apps/worker/src/qa/workbook.ts";
import { runWorkflow } from "../../../../apps/worker/src/workflow/workflow.ts";
import {
  scrubConversationTraceForPersistence,
  scrubTurnForPersistence,
  type CaseResult,
} from "../../../../apps/worker/src/execution/results.ts";
import type { TargetEnvironmentMetadata } from "../../../../apps/worker/src/execution/evidence.ts";
import { applySocialSetup } from "../../../../apps/worker/src/qa/social-setup.js";
import { applyEnvironmentToSelection, projectEnvironmentRuntime, type RunEnvironment } from "../../../../apps/worker/src/qa/project-environment.ts";
import { readEnvironmentCredentials } from "../../../../apps/worker/src/qa/project-environment-credentials.ts";
import { redactSecretValuesInText } from "../../../infrastructure/security/qa-credentials.ts";
import { hydrateCaseContentsWithVault } from "../../../infrastructure/security/qa-credential-vault.ts";
import type { QaResultCase } from "../../reviews/services/qa-workflow.ts";

const IS_VERCEL = process.env.VERCEL === "1";
const QA_RESULTS_BUCKET = "qa-workbench-results";
const EXCEL_MIME =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const CLASSIFIABLE_OUTCOMES = new Set<OutcomeStatus>(["FAIL", "ERROR", "FLAKY", "BLOCKED"]);

function scrubAutoFailureClassification(
  classification: AutoFailureClassification,
  scrub: (text: string) => string,
): AutoFailureClassification {
  return {
    ...classification,
    reason: scrub(classification.reason),
    evidenceRefs: classification.evidenceRefs.map((ref) => scrub(ref)),
    ...(classification.aiFallbackReason !== undefined
      ? { aiFallbackReason: scrub(classification.aiFallbackReason) }
      : {}),
    ...(classification.selectionRule !== undefined
      ? { selectionRule: scrub(classification.selectionRule) }
      : {}),
    ...(classification.attemptClassifications !== undefined
      ? {
          attemptClassifications: classification.attemptClassifications.map((entry) => ({
            ...entry,
            reason: scrub(entry.reason),
            evidenceRefs: entry.evidenceRefs.map((ref) => scrub(ref)),
          })),
        }
      : {}),
  };
}

export interface DirectQaRunResult {
  runId: string;
  status: "COMPLETED";
  generatedAt: string;
  counts: Record<OutcomeStatus, number>;
  cases: QaResultCase[];
  workbookUrl: string;
}

async function readLocalWorkerEnvDefaults(): Promise<Record<string, string>> {
  if (IS_VERCEL) return {};
  try {
    const parsed = parseEnv(
      await readFile(path.join(process.cwd(), "apps", "worker", ".env"), "utf8"),
    );
    const result: Record<string, string> = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === "string") result[key] = value;
    }
    return result;
  } catch {
    return {};
  }
}

function normalizeOrigins(raw: string): string[] {
  const origins = new Set<string>();
  for (const entry of raw.split(",").map((s) => s.trim()).filter(Boolean)) {
    try {
      const parsed = new URL(entry);
      if (
        ["http:", "https:"].includes(parsed.protocol)
        && parsed.hostname
        && !parsed.username
        && !parsed.password
      ) {
        origins.add(parsed.origin);
      }
    } catch {
      // Skip malformed URLs
    }
  }
  return Array.from(origins);
}

function extractOriginsFromSelection(selection: readonly QaCaseSnapshot[]): string[] {
  const origins = new Set<string>();
  const urlPattern = /https?:\/\/[^\s"'<>`)\]},;]+/gi;
  for (const item of selection) {
    if (item.content.conversation || hasChatTurnFields(item.content)) continue;
    const authored = resolveBrowserAuthoring({
      channel: item.content.channel, testSteps: item.content.steps,
      testData: item.content.testData, expectedOutput: item.content.expected,
    });
    const fields = [
      ...(authored.expectedOutput.startsWith("Zendesk ticket check: ") && !authored.questions.length ? [authored.testData] : []),
      ...(isSocialWorkflow(authored.testSteps) && !authored.questions.length ? [authored.testData] : []),
      ...(authored.sessionProvider && !authored.questions.length ? [authored.testSteps] : []),
      item.content.steps,
      item.content.testData,
      item.content.expected,
      item.content.precondition,
    ];
    for (const text of fields) {
      if (!text || !text.includes("http")) continue;
      const matches = text.match(urlPattern);
      if (!matches) continue;
      for (const rawUrl of matches) {
        const cleaned = rawUrl.replace(/[.,;:]+$/, "");
        try {
          const parsed = new URL(cleaned);
          if (
            ["http:", "https:"].includes(parsed.protocol)
            && parsed.hostname
            && !parsed.username
            && !parsed.password
          ) {
            origins.add(parsed.origin);
          }
        } catch {
          // Ignore malformed URLs
        }
      }
    }
  }
  return Array.from(origins);
}

/**
 * Executes a newly enqueued QA job directly in-process (mirroring Workbook
 * Preview execution) so individual and selected cases run immediately without
 * waiting on a separate queue daemon, while still committing full QA job
 * results, screenshots, and Excel output for Project Review and history.
 */
export async function executeQaRunDirectly(input: {
  runId: string;
  projectId: string;
  userId: string;
  interactionId?: string | null;
  allowedOrigins?: string | null;
  zendeskOAuthKey?: string | null;
  zendeskSubdomain?: string | null;
  projectContextCases?: readonly DynamicProjectCase[] | undefined;
}): Promise<DirectQaRunResult | null> {
  const admin = createSupabaseAdminClient();
  const leaseToken = randomUUID();
  const leaseUntil = new Date(Date.now() + 15 * 60 * 1000).toISOString();

  if (input.interactionId) {
    const { error } = await admin.from("execution_runs")
      .update({ interaction_id: input.interactionId })
      .eq("id", input.runId).eq("user_id", input.userId).is("interaction_id", null);
    if (error) throw new Error("Unable to register the test run.");
  }

  const { data: jobRow, error: jobError } = await admin
    .from("qa_jobs")
    .select("selection,environment,environment_credentials")
    .eq("run_id", input.runId)
    .maybeSingle();

  if (jobError || !jobRow || !Array.isArray(jobRow.selection)) {
    throw new Error("Unable to load the queued test case selection.");
  }

  const selection = jobRow.selection as QaCaseSnapshot[];
  const environment = jobRow.environment as RunEnvironment | null;

  // Claim this exact job immediately so no external worker can race it.
  const { data: claim, error: claimJobError } = await admin
    .from("qa_jobs")
    .update({ lease: leaseToken, lease_until: leaseUntil })
    .eq("run_id", input.runId)
    .is("lease", null)
    .is("result", null)
    .is("error", null)
    .select("run_id")
    .maybeSingle();

  if (claimJobError) {
    throw new Error("Unable to start the test run lease.");
  }
  if (!claim) return null;

  const { data: started, error: startError } = await admin
    .from("execution_runs")
    .update({ status: "RUNNING", started_at: new Date().toISOString() })
    .eq("id", input.runId)
    .eq("status", "QUEUED")
    .select("id")
    .maybeSingle();
  if (startError) throw new Error("Unable to start the test run.");
  if (!started) return null;

  const tempDir = await mkdtemp(path.join(os.tmpdir(), "qa-direct-run-"));
  const workerDirectory = IS_VERCEL
    ? path.join(tempDir, "worker")
    : path.join(process.cwd(), "apps", "worker");
  const artifactRoot = buildUserScopedArtifactBase(
    workerDirectory,
    "workflow",
    input.userId,
    input.runId,
  );
  const interactionDir = path.join(tempDir, "interaction");
  const uploadedKeys: string[] = [];
  const cancellation = watchRunCancellation(admin, input.runId);
  // Periodically renew the job lease using Supabase's own clock (qa_sync_job)
  // so long multi-case runs never expire their lease before qa_finish_job commits.
  const renewLease = async () => {
    try {
      const { data: synced } = await admin.rpc("qa_sync_job", {
        job: input.runId,
        token: leaseToken,
        next_progress: null,
        next_challenge: null,
      });
      if (synced !== true) {
        await admin
          .from("qa_jobs")
          .update({ lease_until: new Date(Date.now() + 15 * 60 * 1000).toISOString() })
          .eq("run_id", input.runId)
          .eq("lease", leaseToken);
      }
    } catch {
      // Best-effort heartbeat; commit step will handle final verification.
    }
  };
  const leaseHeartbeat = setInterval(() => {
    if (!cancellation.signal.aborted) {
      void renewLease();
    }
  }, 45_000);
  leaseHeartbeat.unref?.();
  let stage = "prepare the selected test cases";

  try {
    await cancellation.check();
    cancellation.signal.throwIfAborted();
    await mkdir(path.dirname(artifactRoot), { recursive: true });
    if (input.interactionId) {
      await mkdir(interactionDir, { recursive: true, mode: 0o700 });
      registerAutomationInteraction(input.interactionId, {
        userId: input.userId,
        projectId: input.projectId,
        interactionDir,
      });
    }

    // Hydrate vaulted credentials strictly in memory right before running Playwright.
    // Plaintext secrets are never written back to qa_jobs.selection or qa_jobs.result.
    const credentials = environment
      ? readEnvironmentCredentials(jobRow.environment_credentials, getSupabaseServerConfig().secretKey, input.projectId, environment)
      : {};
    const { items: rawHydratedSelection, secretValues } = environment
      ? { items: applyEnvironmentToSelection(selection, environment, credentials.login?.originalUsername), secretValues: [] }
      : await hydrateCaseContentsWithVault(input.projectId, selection.map(item => ({ ...item, content: applySocialSetup(item.content) })));

    const accountStatus = await getZendeskAccountSessionStatus(input.userId);
    const resolvedZendeskSubdomain =
      input.zendeskSubdomain?.trim()
      || (accountStatus.signedIn ? accountStatus.subdomain : "");
    const connectedZendeskOrigin = resolvedZendeskSubdomain
      ? `https://${resolvedZendeskSubdomain.toLowerCase()}.zendesk.com`
      : null;

    // Auto-supply the connected Zendesk account to any case needing Zendesk URL so QA never has to re-enter it.
    const hydratedSelection = !environment && connectedZendeskOrigin
      ? rawHydratedSelection.map(item => {
        if (item.content.skipReason?.trim()) return item;
        if (/^\s*zendesk\s+(?:url|subdomain|search)\s*:/im.test(item.content.testData)) return item;
        const authored = resolveBrowserAuthoring({
          channel: item.content.channel,
          testData: item.content.testData,
          testSteps: item.content.steps,
          expectedOutput: item.content.expected,
        });
        if (!authored.questions.some(q => q.field === "Zendesk URL")) return item;
        return {
          ...item,
          content: {
            ...item.content,
            testData: [item.content.testData.trim(), `Zendesk URL: ${connectedZendeskOrigin}`].filter(Boolean).join("\n"),
          },
        };
      })
      : rawHydratedSelection;

    const sourceWorkbookPath = path.join(tempDir, "qa-cases.xlsx");
    await writeQaWorkbook(sourceWorkbookPath, hydratedSelection);

    const workerEnvDefaults = await readLocalWorkerEnvDefaults();
    const envOrigins = new Set<string>();
    if (IS_VERCEL) {
      for (const origin of normalizeOrigins(process.env.QA_ALLOWED_ORIGINS ?? "")) {
        envOrigins.add(origin);
      }
      if (!envOrigins.size) {
        throw new Error("QA_ALLOWED_ORIGINS is not configured on the server.");
      }
    } else {
      for (const origin of normalizeOrigins(workerEnvDefaults.QA_ALLOWED_ORIGINS ?? "")) {
        envOrigins.add(origin);
      }
      for (const origin of normalizeOrigins(process.env.QA_ALLOWED_ORIGINS ?? "")) {
        envOrigins.add(origin);
      }
      if (!environment) {
        for (const origin of normalizeOrigins(input.allowedOrigins ?? "")) envOrigins.add(origin);
        for (const origin of extractOriginsFromSelection(hydratedSelection)) envOrigins.add(origin);
      }
    }

    const runnableContents = hydratedSelection.map(item => item.content)
      .filter(content => !content.draft && !content.skipReason?.trim());
    const authReq = !environment
      ? detectCaseListAuthRequirements(runnableContents)
      : null;
    const expectedZendeskSubdomain =
      authReq?.zendeskStaffSubdomain
      || input.zendeskSubdomain?.trim()
      || authReq?.zendeskApiSubdomain
      || authReq?.zendeskSubdomain
      || null;

    if (!environment && (authReq?.requiresStrictBrowserSession || (authReq?.requiresZendeskAccountLogin && !input.zendeskOAuthKey))) {
      const validation = await validateZendeskAccountSession(input.userId, {
        expectedSubdomain: expectedZendeskSubdomain,
        forceRefresh: true,
      });
      if (validation.outcome !== "valid") {
        throw new Error(
          validation.reason
          ?? "Your Zendesk session is no longer valid. Reconnect your account in Connections before running these test cases.",
        );
      }
    }
    if (!environment && authReq?.requiresZendeskTransferAgent) {
      const transferValidation = await validateZendeskAccountSession(transferAgentSessionKey(input.userId), {
        expectedSubdomain: expectedZendeskSubdomain,
      });
      if (transferValidation.outcome === "expired" || transferValidation.outcome === "invalid" || transferValidation.outcome === "disconnected") {
        throw new Error(
          transferValidation.reason
          ?? "Your Agent B (Transfer Only) Zendesk session is no longer valid. Reconnect Agent B in Connections before running 2-agent routing tests.",
        );
      }
    }

    const materializedZendesk = !environment
      ? await materializeZendeskStorageStateWithMeta(input.userId, tempDir)
      : null;
    const requestedIdentityAliases = new Set<string>();
    if (!environment) {
      for (const item of hydratedSelection) {
        if (item.content.identity?.primary) requestedIdentityAliases.add(item.content.identity.primary);
        if (item.content.identity?.observer) requestedIdentityAliases.add(item.content.identity.observer);
      }
    }
    const materializedIdentities = !environment && requestedIdentityAliases.size > 0
      ? await materializeZendeskIdentityStorageStates(input.userId, tempDir, requestedIdentityAliases)
      : {};
    const identityStorageStatesPayload = Object.keys(materializedIdentities).length > 0
      ? JSON.stringify(
          Object.fromEntries(
            Object.entries(materializedIdentities).map(([alias, meta]) => [
              alias,
              {
                alias,
                storageStatePath: meta.statePath,
                domain: `${meta.subdomain}.zendesk.com`,
                userId: input.userId,
                projectId: input.projectId,
                environmentId: null,
              },
            ]),
          ),
        )
      : null;
    const zendeskStorageStatePath = materializedZendesk?.statePath ?? null;
    const materializedTransferZendesk = !environment
      ? await materializeZendeskStorageStateWithMeta(transferAgentSessionKey(input.userId), path.join(tempDir, "transfer"))
      : null;
    const transferStorageStatePath = materializedTransferZendesk?.statePath ?? null;
    const browserAccountEnv = await materializeBrowserAccountSessions(input.userId, tempDir);
    await requireVerifiedBrowserAccounts(
      input.userId, runnableContents.map(content => ({
        channel: content.channel, testData: content.testData, testSteps: content.steps, expectedOutput: content.expected,
      })), browserAccountEnv, cancellation.signal,
    );
    if (authReq?.requiresStrictBrowserSession && !zendeskStorageStatePath) {
      throw new Error("Complete Zendesk Account Sign-In in Connections before starting this run.");
    }
    const accountStatus = await getZendeskAccountSessionStatus(input.userId);
    const emailConnection = getUserEmailConnection(input.userId);
    if (emailConnection?.config.password) {
      secretValues.push(emailConnection.config.password);
    }
    const resolvedZendeskSubdomain =
      authReq?.zendeskStaffSubdomain
      || input.zendeskSubdomain?.trim()
      || (accountStatus.signedIn ? accountStatus.subdomain : "");

    if (!IS_VERCEL && !environment) {
      if (resolvedZendeskSubdomain) {
        envOrigins.add(`https://${resolvedZendeskSubdomain.toLowerCase()}.zendesk.com`);
      }
      if (input.projectContextCases?.length) {
        const urlPattern = /https?:\/\/[^\s"'<>`)\]},;]+/gi;
        for (const ctxCase of input.projectContextCases) {
          for (const text of [ctxCase.testData, ctxCase.testSteps, ctxCase.expectedOutput]) {
            if (!text || !text.includes("http")) continue;
            for (const rawUrl of text.match(urlPattern) ?? []) {
              const cleaned = rawUrl.replace(/[.,;:]+$/, "");
              try {
                const parsed = new URL(cleaned);
                if (["http:", "https:"].includes(parsed.protocol) && parsed.hostname && !parsed.username && !parsed.password) {
                  envOrigins.add(parsed.origin);
                }
              } catch {
                // ignore
              }
            }
          }
        }
      }
    }

    const baseRuntimeEnv: NodeJS.ProcessEnv = {
      ...workerEnvDefaults,
      ...process.env,
      QA_ALLOW_REPEAT: "1",
      QA_USAGE_PROJECT_ID: input.projectId,
      QA_USAGE_ACTIVITY: "Automation planning",
      QA_2FA_TIMEOUT_MS: String(TWO_FACTOR_TIMEOUT_MS),
      ...(IS_VERCEL ? { QA_HEADLESS: "true" } : {}),
      ...(envOrigins.size ? { QA_ALLOWED_ORIGINS: Array.from(envOrigins).join(",") } : {}),
      ...(input.interactionId ? { QA_INTERACTION_DIR: interactionDir } : {}),
      ...(input.zendeskOAuthKey ? { QA_ZENDESK_OAUTH_TOKEN: input.zendeskOAuthKey } : {}),
      ...(resolvedZendeskSubdomain ? { QA_ZENDESK_SUBDOMAIN: resolvedZendeskSubdomain } : {}),
      ...(zendeskStorageStatePath ? { QA_STORAGE_STATE: zendeskStorageStatePath } : {}),
      ...(transferStorageStatePath ? { QA_ZENDESK_TRANSFER_STORAGE_STATE: transferStorageStatePath } : {}),
      ...(identityStorageStatesPayload ? { QA_IDENTITY_STORAGE_STATES: identityStorageStatesPayload } : {}),
      ...(emailConnection
        ? {
            QA_EMAIL_USER: emailConnection.config.email,
            QA_EMAIL_PASS: emailConnection.config.password,
            QA_SMTP_HOST: emailConnection.config.smtpHost,
            QA_SMTP_PORT: String(emailConnection.config.smtpPort),
            QA_SMTP_SECURE: String(emailConnection.config.smtpSecure),
            QA_IMAP_HOST: emailConnection.config.imapHost,
            QA_IMAP_PORT: String(emailConnection.config.imapPort),
            QA_IMAP_SECURE: String(emailConnection.config.imapSecure),
          }
        : {}),
      ...browserAccountEnv,
    };
    const runtimeEnv = environment ? projectEnvironmentRuntime(environment, credentials, baseRuntimeEnv, hydratedSelection) : baseRuntimeEnv;

    // Load optional project-level QA policy (gracefully returns empty if migration pending).
    // Never overrides frozen snapshots on retry runs.
    const policyState = await getProjectQaPolicy(admin, input.projectId);
    const projectPolicy =
      Object.keys(policyState.policy).length > 0
        ? {
            ...policyState.policy,
            ...(policyState.policyVersion ? { policyVersion: policyState.policyVersion } : {}),
          }
        : undefined;

    // Build or preserve immutable AUTO-1B effective run config snapshots for chat cases.
    // Persisted snapshots in qa_jobs.selection are always sanitized (never storing plaintext secrets),
    // while runtimeCaseSnapshots carries hydrated URLs/inputs for in-memory Playwright execution.
    const updatedSelection: QaCaseSnapshot[] = [...selection];
    const runtimeCaseSnapshots = new Map<string, EffectiveRunConfigSnapshot>();
    let selectionNeedsPersist = false;
    for (let i = 0; i < selection.length; i += 1) {
      const item = selection[i];
      const hydratedItem = hydratedSelection[i];
      if (!item || !hydratedItem || hydratedItem.content.skipReason?.trim()) continue;

      if (item.effectiveConfigSnapshot) {
        const existingSnapshot = item.effectiveConfigSnapshot;
        if (existingSnapshot.effectiveConversation) {
          const rehydratedConversation = rehydrateRuntimeSnapshotConversation(
            existingSnapshot.effectiveConversation,
            hydratedItem.content,
            runtimeEnv.QA_CHAT_SELECTORS_BY_ORIGIN,
          );
          runtimeCaseSnapshots.set(hydratedItem.key, {
            ...existingSnapshot,
            effectiveConversation: rehydratedConversation,
          });
          continue;
        }
        runtimeCaseSnapshots.set(hydratedItem.key, existingSnapshot);
        continue;
      }

      try {
        const hydratedConversation = resolveBrowserConversation(
          hydratedItem.content,
          runtimeEnv.QA_CHAT_SELECTORS_BY_ORIGIN,
        );
        if (!hydratedConversation) continue;

        const availableNluSources = resolveAvailableNluSourcesForUrl(
          hydratedConversation.url,
          runtimeEnv.QA_NLU_CAPTURE_SOURCES,
          projectPolicy,
        );
        const analysis = analyzeConversationCase({
          content: hydratedItem.content,
          conversation: hydratedConversation,
          ...(projectPolicy ? { projectPolicy } : {}),
          availableNluSources,
        });
        const persistedSnapshot = buildEffectiveRunConfigSnapshot({
          caseVersion: item.version,
          analysis,
          ...(policyState.policyVersion ? { policyVersion: policyState.policyVersion } : {}),
          ...(policyState.policyHash ? { policyHash: policyState.policyHash } : {}),
          sensitiveValues: secretValues,
        });
        updatedSelection[i] = {
          ...item,
          effectiveConfigSnapshot: persistedSnapshot,
        };
        selectionNeedsPersist = true;
        runtimeCaseSnapshots.set(hydratedItem.key, {
          ...persistedSnapshot,
          ...(analysis.effectiveConversation
            ? { effectiveConversation: analysis.effectiveConversation }
            : {}),
        });
      } catch {
        // Leave malformed chat cases for workflow.ts to classify as NEEDS_CLARIFICATION
      }
    }

    if (selectionNeedsPersist) {
      await admin
        .from("qa_jobs")
        .update({ selection: updatedSelection })
        .eq("run_id", input.runId)
        .then(() => undefined, () => undefined);
    }

    // Temporarily expose worker env vars for conversion/AI helpers that read process.env directly
    const restoreKeys: Array<[string, string | undefined]> = [];
    for (const key of [
      "CONVERSION_AI_MODE",
      "CONVERSION_BROWSER_MODE",
      "OPENAI_API_KEY",
      "OPENAI_MODEL",
      "QA_AI_MODEL_RATES_USD",
      "QA_USAGE_PROJECT_ID",
      "QA_USAGE_ACTIVITY",
    ]) {
      if (runtimeEnv[key] !== undefined && process.env[key] !== runtimeEnv[key]) {
        restoreKeys.push([key, process.env[key]]);
        process.env[key] = runtimeEnv[key];
      }
    }

    let output: Awaited<ReturnType<typeof runWorkflow>>;
    let thresholds: QaThresholdConfig = { ...DEFAULT_QA_THRESHOLDS };
    try {
      try {
        const { data: projectThresholdRow } = await admin
          .from("projects")
          .select("qa_thresholds")
          .eq("id", input.projectId)
          .maybeSingle();
        if (projectThresholdRow && "qa_thresholds" in projectThresholdRow && projectThresholdRow.qa_thresholds) {
          thresholds = safeParseQaThresholdConfig(projectThresholdRow.qa_thresholds);
        }
      } catch {
        // Fall back to default thresholds if AIV-06 migration has not been applied yet.
      }
      const semantic = createSemanticEvaluator(runtimeEnv, thresholds);
      const intentAlignmentEvaluator = createIntentAlignmentEvaluator({ env: runtimeEnv });
      const asyncAdapters = createAsyncAdapterRegistry(
        resolvedZendeskSubdomain && (input.zendeskOAuthKey || zendeskStorageStatePath)
          ? createZendeskAsyncAdapters({
              subdomain: resolvedZendeskSubdomain,
              projectId: input.projectId,
              environmentId: environment?.id ?? null,
              oauthToken: input.zendeskOAuthKey ?? null,
              storageStatePath: zendeskStorageStatePath,
            })
          : [],
      );
      stage = "execute the selected test cases";
      output = await runWorkflow({
        original: sourceWorkbookPath,
        outputDir: artifactRoot,
        evidenceSecrets: secretValues,
        progress: console.log,
        env: runtimeEnv,
        signal: cancellation.signal,
        ...(input.projectContextCases ? { projectContextCases: input.projectContextCases } : {}),
        ...(resolvedZendeskSubdomain ? { connectedZendeskSite: resolvedZendeskSubdomain } : {}),
        validation: {
          dependencyScope: dependencyScope(input.projectId, environment?.id ?? null, input.runId, selection),
          asyncAdapters,
          caseValidation: new Map(hydratedSelection.map((item) => [item.key, item.content])),
          ...(runtimeCaseSnapshots.size > 0 ? { caseSnapshots: runtimeCaseSnapshots } : {}),
          ...(projectPolicy ? { projectPolicy } : {}),
          conversationOrigins: new Set(normalizeOrigins(environment ? runtimeEnv.QA_ALLOWED_ORIGINS ?? ""
            : process.env.QA_ALLOWED_ORIGINS ?? workerEnvDefaults.QA_ALLOWED_ORIGINS ?? "")),
          ...(environment ? { managedEnvironment: true } : {}),
          ...(credentials.login ? { environmentLogin: credentials.login } : {}),
          ...(semantic ? { semantic } : {}),
          intentAlignmentEvaluator,
        },
      });
    } finally {
      for (const [key, prev] of restoreKeys.reverse()) {
        if (prev === undefined) delete process.env[key];
        else process.env[key] = prev;
      }
    }

    stage = "save execution results and evidence";
    cancellation.signal.throwIfAborted();
    const rawResults = JSON.parse(await readFile(output.executionResults, "utf8")) as {
      generatedAt: string;
      cases: CaseResult[];
      environment?: TargetEnvironmentMetadata;
    };

    if (materializedZendesk) {
      const zendeskAuthFailed = rawResults.cases.some((row) =>
        row.attempts.some(
          (attempt) =>
            attempt.runtime?.authFailure === true
            && attempt.runtime?.authProvider === "zendesk_account"
            && (!attempt.runtime?.authIdentity || attempt.runtime.authIdentity === "default"),
        ),
      );
      if (zendeskAuthFailed) {
        await clearZendeskAccountSessionIfMatching(
          input.userId,
          materializedZendesk.sessionRevision,
        ).catch(() => undefined);
      } else if (rawResults.cases.some((row) => qaOutcome(row) === "PASS")) {
        await refreshZendeskStorageStateFromFile(
          input.userId,
          materializedZendesk.statePath,
          materializedZendesk.subdomain,
          materializedZendesk.sessionRevision,
        ).catch(() => undefined);
      }
    }
    for (const [alias, meta] of Object.entries(materializedIdentities)) {
      if (alias === "default") continue;
      const aliasAuthFailed = rawResults.cases.some((row) =>
        row.attempts.some(
          (attempt) =>
            attempt.runtime?.authFailure === true
            && attempt.runtime?.authProvider === "zendesk_account"
            && attempt.runtime?.authIdentity === alias,
        ),
      );
      if (aliasAuthFailed) {
        await clearZendeskAccountSessionIfMatching(input.userId, meta.sessionRevision, alias).catch(() => undefined);
      } else if (rawResults.cases.some((row) => qaOutcome(row) === "PASS")) {
        await refreshZendeskStorageStateFromFile(
          input.userId,
          meta.statePath,
          meta.subdomain,
          meta.sessionRevision,
          alias,
        ).catch(() => undefined);
      }
    }

    const scrub = (text: string) => redactSecretValuesInText(text, secretValues);
    const sourceByKey = new Map(selection.map((item) => [item.key, item]));
    const cases: QaResultCase[] = rawResults.cases.map((row) => {
      const item = sourceByKey.get(row.testCaseId);
      if (!item) {
        throw new Error(`Execution result case "${row.testCaseId}" did not match the selected cases.`);
      }
      const outcome = qaOutcome(row);
      let rawAutoClassification: AutoFailureClassification | null =
        row.autoFailureClassification ?? null;
      if (!rawAutoClassification && CLASSIFIABLE_OUTCOMES.has(outcome)) {
        try {
          rawAutoClassification =
            classifyCaseFailureDeterministically(row, {
              sensitiveValues: secretValues,
            }) ?? null;
        } catch {
          rawAutoClassification = null;
        }
      }
      const autoFailureClassification = rawAutoClassification
        ? scrubAutoFailureClassification(rawAutoClassification, scrub)
        : undefined;
      return {
        ...row,
        actualResult: scrub(row.actualResult),
        remarks: scrub(row.remarks),
        attempts: row.attempts.map((attempt) => ({
          ...attempt,
          actions: attempt.actions.map((action) => ({ ...action, detail: scrub(action.detail) })),
          assertions: attempt.assertions.map((assertion) => ({
            ...assertion,
            detail: scrub(assertion.detail),
          })),
          errors: attempt.errors.map((entry) => scrub(entry)),
          ...(attempt.turns
            ? { turns: attempt.turns.map((turn) => scrubTurnForPersistence(turn, scrub)) }
            : {}),
          ...(attempt.conversationTrace
            ? {
                conversationTrace: scrubConversationTraceForPersistence(
                  attempt.conversationTrace,
                  scrub,
                ),
              }
            : {}),
        })),
        status: outcome,
        ...(autoFailureClassification ? { autoFailureClassification } : {}),
        ...(row.apiValidation
          ? {
              apiValidation: {
                ...row.apiValidation,
                summary: scrub(row.apiValidation.summary),
                ...(row.apiValidation.guardrailReason
                  ? { guardrailReason: scrub(row.apiValidation.guardrailReason) }
                  : {}),
                checks: row.apiValidation.checks.map((chk) => ({
                  ...chk,
                  expected: scrub(chk.expected),
                  observed: scrub(chk.observed),
                  detail: scrub(chk.detail),
                })),
              },
            }
          : {}),
        caseId: item.caseId,
        key: item.key,
        version: item.version,
        title: item.content.title,
      };
    });

    const counts = Object.fromEntries(
      outcomeStatuses.map((status) => [
        status,
        cases.filter((item) => item.status === status).length,
      ]),
    ) as Record<OutcomeStatus, number>;

    // Upload workbook and screenshots to Supabase Storage when available; fall back to local artifacts cleanly.
    const artifactPrefix = `${input.runId}/${leaseToken}`;
    let storedPrefix: string | null = artifactPrefix;
    try {
      const uploadFile = async (name: string, filePath: string, contentType: string) => {
        cancellation.signal.throwIfAborted();
        const objectKey = `${artifactPrefix}/${name}`;
        const { error } = await admin.storage
          .from(QA_RESULTS_BUCKET)
          .upload(objectKey, await readFile(filePath), { contentType, upsert: false });
        if (error) throw error;
        uploadedKeys.push(objectKey);
      };
      await uploadFile("results.xlsx", output.outputWorkbook, EXCEL_MIME);
      for (const row of cases) {
        for (const shot of row.screenshots ?? []) {
          await uploadFile(
            shot.filename,
            path.join(path.dirname(output.executionResults), "screenshots", shot.filename),
            "image/png",
          );
        }
      }
    } catch (storageError) {
      cancellation.signal.throwIfAborted();
      console.warn("Unable to upload QA artifacts to Supabase Storage; using local artifacts:", storageError);
      if (uploadedKeys.length) {
        await admin.storage.from(QA_RESULTS_BUCKET).remove(uploadedKeys).catch(() => undefined);
      }
      storedPrefix = null;
    }

    cancellation.signal.throwIfAborted();
    await renewLease();
    const outcomePayload = {
      counts,
      cases,
      generatedAt: rawResults.generatedAt,
      ...(rawResults.environment ? { environment: rawResults.environment } : {}),
    };
    let { error: finishError, data: finishOk } = await admin.rpc("qa_finish_job", {
      job: input.runId,
      token: leaseToken,
      outcome: outcomePayload,
      artifact: storedPrefix,
    });

    // If the lease expired right before commit (e.g. long run or clock skew) while
    // this runner still owns the lease token, refresh lease_until and retry once.
    if (!finishError && finishOk !== true) {
      const { data: refreshed } = await admin
        .from("qa_jobs")
        .update({ lease_until: new Date(Date.now() + 15 * 60 * 1000).toISOString() })
        .eq("run_id", input.runId)
        .eq("lease", leaseToken)
        .select("run_id")
        .maybeSingle();
      if (refreshed) {
        const retry = await admin.rpc("qa_finish_job", {
          job: input.runId,
          token: leaseToken,
          outcome: outcomePayload,
          artifact: storedPrefix,
        });
        finishError = retry.error;
        finishOk = retry.data;
      }
    }

    if (finishError || finishOk !== true) {
      console.error("[qa-direct-runner] qa_finish_job failed:", {
        runId: input.runId,
        finishOk,
        finishError,
      });
      throw new Error(
        finishError?.message
          ? `Unable to commit test run results (${finishError.message}).`
          : "Unable to commit test run results.",
      );
    }

    return {
      runId: input.runId,
      status: "COMPLETED",
      generatedAt: rawResults.generatedAt,
      counts,
      cases,
      workbookUrl: `/api/automation/${input.runId}/workbook`,
    };
  } catch (error) {
    const cancelled = cancellation.signal.aborted || await isExecutionRunCancelled(admin, input.runId);
    const message =
      error instanceof Error && error.message
        ? error.message
        : `Unable to ${stage}.`;
    if (!cancelled) await admin
      .rpc("qa_finish_job", {
        job: input.runId,
        token: leaseToken,
        outcome: null,
        artifact: null,
        problem: message,
      })
      .then(() => undefined, () => undefined);
    if (uploadedKeys.length) {
      await admin.storage.from(QA_RESULTS_BUCKET).remove(uploadedKeys).catch(() => undefined);
    }
    if (cancelled) {
      await rm(artifactRoot, { recursive: true, force: true }).catch(() => undefined);
      return null;
    }
    throw new Error(message);
  } finally {
    clearInterval(leaseHeartbeat);
    cancellation.stop();
    if (input.interactionId) {
      unregisterAutomationInteraction(input.interactionId);
    }
    await rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
  }
}
