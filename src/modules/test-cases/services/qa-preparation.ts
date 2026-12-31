import { readFile } from "node:fs/promises";
import path from "node:path";
import { parseEnv } from "node:util";
import { computeAiCacheKey, readAiPlanCache, writeAiPlanCache } from "../../../../apps/worker/src/conversion/ai/plan-cache.ts";
import { convertPipelineData } from "../../../../apps/worker/src/conversion/processors/conversion.processor.ts";
import {
  dynamicQuestionsFromClarifications,
  synthesizeDynamicWorkflowDeterministically,
} from "../../../../apps/worker/src/conversion/utils/dynamic-synthesizer.ts";
import { formatDynamicStep } from "../../../../apps/worker/src/conversion/utils/dynamic-workflow.ts";
import { buildProjectDynamicContext, type DynamicProjectCase } from "../../../../apps/worker/src/conversion/utils/project-context.ts";
import { isTicketCheckAssertion } from "../../../../apps/worker/src/execution/zendesk-ticket-check.js";
import { resolveBrowserAuthoring, resolvePlainWidgetAuthoring } from "../../../../apps/worker/src/conversion/utils/browser-authoring.ts";
import { BROWSER_ACTIONS, BROWSER_ASSERTIONS } from "../../../../apps/worker/src/execution/browser.ts";
import {
  analyzeConversationCase,
  DETERMINISTIC_ANALYZER_VERSION,
  resolveAvailableNluSourcesForUrl,
  type AnalyzeConversationCaseInput,
} from "../../../../apps/worker/src/qa/case-analyzer.ts";
import {
  browserChatSetupRequired,
  conversationBranchEndTarget,
  type AutomationReadinessStatus,
  type BrowserConversation,
  type CaseAnalysisSummary,
  type ProjectQaPolicy,
  type QaCaseContent,
} from "../../../../apps/worker/src/qa/contracts.ts";
import { getOrComputeCaseAnalysis } from "./case-analysis-cache.ts";
import { applySocialSetup } from "../../../../apps/worker/src/qa/social-setup.js";
import { resolveBrowserConversation } from "../../../../apps/worker/src/qa/conversation-fields.ts";
import { hasNluExpectation } from "../../../../apps/worker/src/qa/nlu-validation.ts";
import { applyProjectEnvironment, caseUsesEnvironmentVariables, ProjectEnvironmentError, type RunEnvironment } from "../../../../apps/worker/src/qa/project-environment.ts";
import { credentialReviewMarker } from "../../../infrastructure/security/qa-credentials.ts";
import type { CasePreparation, CaseVerificationSource, LibraryCase } from "../../reviews/services/qa-workflow.ts";

async function loadWorkerEnvDefaults(): Promise<Record<string, string>> {
  try {
    const parsed = parseEnv(
      await readFile(path.join(process.cwd(), "apps", "worker", ".env"), "utf8"),
    );
    const result: Record<string, string> = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === "string") result[key] = value;
    }
    return result;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return {};
  }
}

export interface PrepareLibraryCasesOptions {
  signal?: AbortSignal;
  projectPolicy?: ProjectQaPolicy | undefined;
  policyVersion?: string | undefined;
  policyHash?: string | undefined;
  environmentId?: string | undefined;
  enableAiAnalysis?: boolean | undefined;
  deterministicOnly?: boolean | undefined;
  projectContextCases?: readonly LibraryCase[] | undefined;
  connectedZendeskSite?: string | null | undefined;
}

interface AiAnalyzerModule {
  AI_ANALYZER_PROMPT_VERSION?: string | undefined;
  shouldInvokeAiAnalysis?: ((
    summary: CaseAnalysisSummary,
    content: Pick<QaCaseContent, "title" | "precondition" | "steps" | "expected">,
  ) => boolean) | undefined;
  analyzeConversationCaseWithAi?: ((
    input: AnalyzeConversationCaseInput & {
      signal?: AbortSignal | undefined;
      deterministicSummary?: CaseAnalysisSummary | undefined;
      env?: NodeJS.ProcessEnv | undefined;
    },
  ) => Promise<CaseAnalysisSummary>) | undefined;
}

async function loadOptionalAiAnalyzer(): Promise<AiAnalyzerModule | null> {
  try {
    const modulePath = "../../../../apps/worker/src/qa/case-analyzer-ai.ts";
    return (await import(modulePath)) as AiAnalyzerModule;
  } catch {
    return null;
  }
}

function mapPreparationStatusToReadiness(status: CasePreparation["status"]): AutomationReadinessStatus | undefined {
  switch (status) {
    case "READY":
      return "auto_ready";
    case "NEEDS_CLARIFICATION":
      return "needs_human_input";
    case "UNSUPPORTED":
      return "unsupported_or_unavailable";
    case "CREDENTIAL_REVIEW":
    case "INVALID":
    case "CONVERSION_ERROR":
      return "invalid";
    case "SKIPPED":
      return undefined;
  }
}

function regressionSetupHints(steps: string, testData: string): string[] {
  const hints: string[] = [];
  if (/\b(?:send(?:s)? (?:a|an|the|new) (?:[^\r\n.]{0,45} )?email|opens? (?:their|the customer's) (?:email )?inbox)\b/i.test(steps)) {
    if (!/^\s*recipient\s*:/im.test(testData) && !/\b[\w.+-]+@[\w.-]+\.\w{2,}\b/.test(`${steps}\n${testData}`)) hints.push("Add the exact test recipient address in Test Data.");
    if (!/^\s*(?:email )?subject\s*:/im.test(testData)) hints.push("Add a test email subject so the inbox and Zendesk cases can find the same message.");
    if (!/^\s*(?:email body|message text|body)\s*:/im.test(testData)) hints.push("Add the exact test email body, including any keywords the case depends on.");
    if (!/https?:\/\/(?:mail\.google\.com|outlook\.[^/]+)\b/i.test(`${steps}\n${testData}`)) hints.push("Add the test webmail URL and state which account sends the message or checks the inbox.");
  }
  if (/\b(?:previous test|previous case|same ticket|ticket you created)\b/i.test(steps)) {
    hints.push("Provide the existing ticket URL or say which case creates the ticket and how this case should find it.");
  }
  return hints;
}

/**
 * Prepares library test cases using the exact same conversion and validation
 * pipeline as Workbook Preview (`convertPipelineData` with worker `.env`
 * settings, real channel/sheet metadata, and deterministic-first + AI-assisted
 * fallback when configured).
 */
export async function prepareLibraryCases(
  cases: readonly LibraryCase[],
  projectId?: string,
  environment?: RunEnvironment,
  options?: PrepareLibraryCasesOptions,
): Promise<CasePreparation[]> {
  const signal = options?.signal;
  signal?.throwIfAborted();
  const results = new Map<string, CasePreparation>();
  const rowToCase = new Map<number, LibraryCase>();
  const workerEnv = await loadWorkerEnvDefaults();
  const chatSelectors = process.env.QA_CHAT_SELECTORS_BY_ORIGIN ?? workerEnv.QA_CHAT_SELECTORS_BY_ORIGIN;
  const nluCaptureSourcesEnv = process.env.QA_NLU_CAPTURE_SOURCES ?? workerEnv.QA_NLU_CAPTURE_SOURCES;
  const aiMode = (process.env.CONVERSION_AI_MODE ?? workerEnv.CONVERSION_AI_MODE ?? "").trim().toLowerCase();
  const aiApiKey = process.env.OPENAI_API_KEY ?? (options?.enableAiAnalysis === true ? workerEnv.OPENAI_API_KEY : undefined);
  const aiModel = process.env.OPENAI_MODEL ?? (options?.enableAiAnalysis === true ? workerEnv.OPENAI_MODEL : undefined);
  const aiEnabled =
    !options?.deterministicOnly
    && options?.enableAiAnalysis !== false
    && aiMode !== "off"
    && Boolean(aiApiKey?.trim() && aiModel?.trim());
  const aiModule = aiEnabled ? await loadOptionalAiAnalyzer() : null;
  const effectiveAiEnabled = Boolean(aiEnabled && aiModule?.analyzeConversationCaseWithAi);

  const chatTasks: Array<{
    item: LibraryCase;
    content: QaCaseContent;
    conversation: BrowserConversation;
  }> = [];

  const contextSourceCases = options?.projectContextCases?.length ? options.projectContextCases : cases;
  const projectDynamicCases: DynamicProjectCase[] = contextSourceCases
    .filter((item) => !item.retired)
    .map((item) => {
      const c = applySocialSetup(item.content, environment?.id ?? options?.environmentId);
      return {
        testCaseId: item.case_key,
        channel: c.channel?.trim() || null,
        testScenario: c.title || null,
        preCondition: c.precondition || null,
        testData: c.testData || null,
        testSteps: c.steps || null,
        expectedOutput: c.expected || null,
        ...(c.sourceSheet?.trim() ? { sourceSheet: c.sourceSheet.trim() } : {}),
        ...(c.sourceFile?.trim() ? { sourceFile: c.sourceFile.trim() } : {}),
      };
    });
  const projectContext = buildProjectDynamicContext(projectDynamicCases, options?.connectedZendeskSite);

  const canHandleDynamically = (item: LibraryCase, content: QaCaseContent): boolean => {
    const dynInput: DynamicProjectCase = {
      testCaseId: item.case_key,
      channel: content.channel?.trim() || null,
      testScenario: content.title || null,
      preCondition: content.precondition || null,
      testData: content.testData || null,
      testSteps: content.steps || null,
      expectedOutput: content.expected || null,
      ...(content.sourceSheet?.trim() ? { sourceSheet: content.sourceSheet.trim() } : {}),
      ...(content.sourceFile?.trim() ? { sourceFile: content.sourceFile.trim() } : {}),
    };
    const draft = synthesizeDynamicWorkflowDeterministically(dynInput, projectContext);
    if (!draft) return false;
    if (draft.usesZendesk && !projectContext.zendeskOrigin && !/https?:\/\/[a-z0-9-]+\.zendesk\.com/i.test(`${content.testData}\n${content.steps}`)) {
      return false;
    }
    const needsCustomerSend = draft.steps.some((step) => step.op === "customerSend");
    if (needsCustomerSend && draft.channel !== "email") {
      const hasUrl = /https?:\/\//i.test(`${content.testData}\n${content.steps}`)
        || Boolean(projectContext.channelDestinations[draft.channel]);
      if (!hasUrl) return false;
    }
    return true;
  };

  const candidateCases = cases.flatMap((item, index) => {
    signal?.throwIfAborted();
    const { id, current_version: version } = item;
    let content = applySocialSetup(item.content, environment?.id ?? options?.environmentId);
    if (environment && !content.skipReason?.trim()) {
      try {
        content = applyProjectEnvironment(content, environment);
      } catch (error) {
        if (!(error instanceof ProjectEnvironmentError)) throw error;
        results.set(id, { id, version, status: "NEEDS_CLARIFICATION", readiness: "needs_human_input", reasons: [error.message] });
        return [];
      }
    }
    const { title, precondition, steps, expected, testData, loginGroup, skipReason } = content;
    const fields = [title, precondition, steps, expected, testData, loginGroup ?? "", skipReason ?? ""];
    if (fields.some((field) => field.includes(credentialReviewMarker))) {
      results.set(id, {
        id,
        version,
        status: "CREDENTIAL_REVIEW",
        readiness: "invalid",
        reasons: [
          "Edit the marked fields to use the configured test session or a supported runtime placeholder. Save the case and prepare it again.",
        ],
      });
      return [];
    }
    if (skipReason?.trim()) {
      results.set(id, { id, version, status: "SKIPPED", reasons: [skipReason] });
      return [];
    }
    const dynamicCapable = canHandleDynamically(item, content);
    if (!dynamicCapable && (/\b(?:after|wait)\s+(?:for\s+)?\d+\s+(?:(?:business|calendar)\s+)?(?:hours?|days?)\b/i.test(steps)
      || /\bafter (?:the )?\d+[- ]hours?\b/i.test(steps))) {
      results.set(id, {
        id, version, status: "UNSUPPORTED", readiness: "unsupported_or_unavailable", reasons: [
          "This case depends on elapsed hours or days. Use a sandbox ticket that has already reached the required age and put its URL and the event or status to check in the case.",
        ]
      });
      return [];
    }
    if (!dynamicCapable && (/\b(?:sign|log)\s+in\s+(?:with|as|using)\s+(?:the )?(?:another|different)\b/i.test(steps)
      || /\b(?:sign|log)\s+in\s+(?:with|as|using)\s+(?:the )?agent account\b/i.test(steps) && /\b(?:Private filters|Admin)\b/i.test(`${precondition}\n${steps}`))) {
      results.set(id, {
        id, version, status: "UNSUPPORTED", readiness: "unsupported_or_unavailable", reasons: [
          "This case changes Zendesk accounts during the test. Split the roles into separate cases and record the ticket or filter each role should use.",
        ]
      });
      return [];
    }
    const initialAuthoring = resolveBrowserAuthoring({ channel: content.channel, testData, testSteps: steps, expectedOutput: expected });
    const effectiveTestData =
      projectContext.zendeskOrigin
      && initialAuthoring.questions.some(question => question.field === "Zendesk URL")
      && !/^\s*zendesk\s+(?:url|subdomain|search)\s*:/im.test(testData)
        ? [testData.trim(), `Zendesk URL: ${projectContext.zendeskOrigin}`].filter(Boolean).join("\n")
        : testData;
    const authoring = effectiveTestData !== testData
      ? resolveBrowserAuthoring({ channel: content.channel, testData: effectiveTestData, testSteps: steps, expectedOutput: expected })
      : initialAuthoring;
    if (authoring.questions.length && !dynamicCapable) {
      results.set(id, {
        id, version, status: "NEEDS_CLARIFICATION", readiness: "needs_human_input",
        reasons: authoring.questions.map(question => question.prompt), browserQuestions: authoring.questions,
      });
      return [];
    }
    const missing = [
      ["Title", title],
      ["Test steps", steps],
      ["Expected result", authoring.expectedOutput || resolvePlainWidgetAuthoring({ channel: content.channel, testSteps: steps, testData, expectedOutput: expected })?.reply],
    ].flatMap(([label, value]) => (value?.trim() ? [] : [`${label} is missing.`]));
    if (missing.length) {
      results.set(id, { id, version, status: "NEEDS_CLARIFICATION", readiness: "needs_human_input", reasons: missing });
      return [];
    }
    let conversation;
    try {
      conversation = resolveBrowserConversation(content, chatSelectors);
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      results.set(id, { id, version, status: "NEEDS_CLARIFICATION", readiness: "needs_human_input", reasons: [error.message] });
      return [];
    }
    if (conversation) {
      const { turns } = conversation;
      const turnIds = new Set(turns.flatMap((turn) => (turn.id ? [turn.id] : [])));
      const branchErrors: string[] = [];
      if (conversation.startTurnId && !turnIds.has(conversation.startTurnId)) {
        branchErrors.push(`Start turn "${conversation.startTurnId}" does not match any conversation turn id.`);
      }
      for (const [turnIndex, turn] of turns.entries()) {
        for (const rule of turn.branches ?? []) {
          if (rule.nextTurnId !== conversationBranchEndTarget && !turnIds.has(rule.nextTurnId)) {
            branchErrors.push(`Turn ${turnIndex + 1} branch destination "${rule.nextTurnId}" does not match any conversation turn id.`);
          }
        }
        if (turn.defaultNextTurnId && turn.defaultNextTurnId !== conversationBranchEndTarget && !turnIds.has(turn.defaultNextTurnId)) {
          branchErrors.push(`Turn ${turnIndex + 1} default next turn "${turn.defaultNextTurnId}" does not match any conversation turn id.`);
        }
      }
      if (branchErrors.length > 0) {
        results.set(id, { id, version, status: "NEEDS_CLARIFICATION", readiness: "invalid", reasons: branchErrors });
        return [];
      }
      chatTasks.push({ item, content, conversation });
      return [];
    }
    if (!environment && caseUsesEnvironmentVariables(content)) {
      results.set(id, {
        id,
        version,
        status: "NEEDS_CLARIFICATION",
        readiness: "needs_human_input",
        reasons: ["Select a project environment to resolve environment variables (such as {{BASE_URL}})."],
      });
      return [];
    }
    const sourceRow = index + 2;
    rowToCase.set(sourceRow, item);
    return [
      {
        sourceSheet: content.sourceSheet?.trim() || "Test Cases",
        sourceRow,
        testCaseId: item.case_key,
        ...(content.sourceFile?.trim() ? { sourceFile: content.sourceFile.trim() } : {}),
        channel: content.channel?.trim() || null,
        actorRole: content.actorRole?.trim() || null,
        testScenario: title,
        preCondition: precondition || null,
        testSteps: steps,
        expectedOutput: expected,
        testData: effectiveTestData || null,
        classification: "READY_FOR_PLANNING" as const,
      },
    ];
  });

  if (chatTasks.length > 0) {
    const policyVersion = options?.policyVersion ?? options?.projectPolicy?.policyVersion;
    const policyHash = options?.policyHash;
    const environmentId = options?.environmentId ?? environment?.id;
    const cacheProjectId = projectId ?? "__default__";

    await Promise.all(
      chatTasks.map(async ({ item, content, conversation }) => {
        const { id, current_version: version } = item;
        const { url } = conversation;
        const requiresEnvironment = url.startsWith("{{BASE_URL}}");
        const availableNluSources = resolveAvailableNluSourcesForUrl(
          url,
          nluCaptureSourcesEnv,
          options?.projectPolicy,
        );
        let loadedFromPersistentCache = false;
        const analysis = await getOrComputeCaseAnalysis({
          projectId: cacheProjectId,
          caseId: id,
          caseVersion: version,
          content,
          policyVersion,
          policyHash,
          analyzerVersion: DETERMINISTIC_ANALYZER_VERSION,
          aiEnabled: effectiveAiEnabled,
          aiModel: effectiveAiEnabled ? aiModel : undefined,
          promptVersion: effectiveAiEnabled ? aiModule?.AI_ANALYZER_PROMPT_VERSION : undefined,
          environmentId,
          availableNluSources,
          handoverEvidenceAvailable: options?.projectPolicy?.handoverEvidenceAvailable,
          signal,
          compute: async () => {
            signal?.throwIfAborted();
            const deterministic = analyzeConversationCase({
              content,
              conversation,
              projectPolicy: options?.projectPolicy,
              availableNluSources,
            });
            const shouldInvokeAi =
              effectiveAiEnabled
              && Boolean(aiModule?.analyzeConversationCaseWithAi)
              && (aiModule?.shouldInvokeAiAnalysis
                ? aiModule.shouldInvokeAiAnalysis(deterministic, content)
                : deterministic.readiness === "needs_human_input"
                || deterministic.readiness === "auto_ready_with_warnings");
            if (!shouldInvokeAi || !aiModule?.analyzeConversationCaseWithAi) {
              return {
                ...deterministic,
                ...(policyVersion ? { policyVersion } : {}),
                ...(policyHash ? { policyHash } : {}),
              };
            }

            const persistentCacheKey = computeAiCacheKey({
              kind: "case_analysis",
              projectId: cacheProjectId,
              title: content.title,
              precondition: content.precondition,
              testData: content.testData,
              steps: content.steps,
              expected: content.expected,
              method: content.method,
              assertionMethods: content.assertionMethods,
              conversation: content.conversation ?? null,
              channel: content.channel ?? null,
              actorRole: content.actorRole ?? null,
              policyVersion: policyVersion ?? null,
              policyHash: policyHash ?? null,
              analyzerVersion: DETERMINISTIC_ANALYZER_VERSION,
              aiModel: aiModel ?? null,
              promptVersion: aiModule?.AI_ANALYZER_PROMPT_VERSION ?? null,
              availableNluSources: [...availableNluSources].sort(),
              handoverEvidenceAvailable: Boolean(options?.projectPolicy?.handoverEvidenceAvailable),
            });

            const persistedAnalysis = await readAiPlanCache<CaseAnalysisSummary>({
              cacheKey: persistentCacheKey,
              kind: "case_analysis",
              env: process.env,
            });
            signal?.throwIfAborted();
            if (persistedAnalysis && persistedAnalysis.mode === "hybrid") {
              loadedFromPersistentCache = true;
              return {
                ...persistedAnalysis,
                ...(policyVersion ? { policyVersion } : {}),
                ...(policyHash ? { policyHash } : {}),
              };
            }

            const aiCallEnv: NodeJS.ProcessEnv = {
              ...workerEnv,
              ...process.env,
              ...(projectId ? { QA_USAGE_PROJECT_ID: projectId } : {}),
              QA_USAGE_ACTIVITY: "Workbook preparation",
              ...(aiApiKey ? { OPENAI_API_KEY: aiApiKey } : {}),
              ...(aiModel ? { OPENAI_MODEL: aiModel } : {}),
            };
            try {
              const hybrid = await aiModule.analyzeConversationCaseWithAi({
                content,
                conversation,
                projectPolicy: options?.projectPolicy,
                availableNluSources,
                signal,
                deterministicSummary: deterministic,
                env: aiCallEnv,
              });
              signal?.throwIfAborted();
              const enrichedHybrid: CaseAnalysisSummary = {
                ...hybrid,
                ...(policyVersion ? { policyVersion } : {}),
                ...(policyHash ? { policyHash } : {}),
              };
              if (enrichedHybrid.mode === "hybrid") {
                await writeAiPlanCache({
                  cacheKey: persistentCacheKey,
                  kind: "case_analysis",
                  projectId,
                  model: aiModel ?? "unknown",
                  promptVersion: aiModule?.AI_ANALYZER_PROMPT_VERSION ?? "unknown",
                  payload: enrichedHybrid,
                  env: aiCallEnv,
                });
              }
              return enrichedHybrid;
            } catch (error) {
              signal?.throwIfAborted();
              return {
                ...deterministic,
                aiFallbackReason:
                  error instanceof Error && error.message
                    ? error.message
                    : "AI analysis unavailable; used deterministic result.",
                ...(policyVersion ? { policyVersion } : {}),
                ...(policyHash ? { policyHash } : {}),
              };
            }
          },
        });

        signal?.throwIfAborted();
        const effectiveConversation = analysis.effectiveConversation ?? conversation;
        const effectiveTurns = effectiveConversation.turns;
        const convDetectsRepeats = effectiveConversation.contextValidation?.detectRepeatedRequests === true;
        const convHasTurnBehaviorChecks = Boolean(
          effectiveConversation.behaviorChecks?.some((check) => check.stage !== "initial_greeting"),
        );
        const blockingReasons = analysis.missingRequirements
          .filter((req) => req.severity === "blocking")
          .map((req) => req.message);
        const status: CasePreparation["status"] = requiresEnvironment
          ? "NEEDS_CLARIFICATION"
          : analysis.readiness === "invalid"
            ? "INVALID"
            : analysis.readiness === "unsupported_or_unavailable"
              ? "UNSUPPORTED"
              : analysis.readiness === "needs_human_input"
                ? "NEEDS_CLARIFICATION"
                : "READY";
        const readiness: AutomationReadinessStatus = requiresEnvironment
          ? "needs_human_input"
          : analysis.readiness;
        const reasons = requiresEnvironment
          ? ["Select a project environment to resolve the chat page URL."]
          : status !== "READY"
            ? blockingReasons
            : item.content.draft
              ? ["Save the case as ready before running it."]
              : [];
        const verificationSource: CaseVerificationSource =
          analysis.mode === "hybrid"
            ? (loadedFromPersistentCache || analysis.cacheHit === true ? "cached" : "ai")
            : "deterministic";
        results.set(id, {
          id,
          version,
          status,
          readiness,
          analysis,
          verificationSource,
          reasons,
          actions: ["Open the chat page", ...effectiveTurns.map((_, idx) => `Send the message for turn ${idx + 1}`)],
          assertions: effectiveTurns.map((turn, idx) => {
            const base = turn.setupTurn
              ? `Verify turn ${idx + 1} receives a bot reply (setup turn)`
              : `Check turn ${idx + 1} using ${turn.method} matching`;
            const tags: string[] = [];
            if (hasNluExpectation(turn.nlu)) tags.push("NLU validation");
            if (turn.branches?.length || turn.defaultNextTurnId) tags.push("branching");
            if (turn.contextValidation?.detectRepeatedRequests === true || (turn.contextValidation?.detectRepeatedRequests !== false && convDetectsRepeats)) {
              tags.push("context check");
            }
            if (turn.behaviorChecks?.length || convHasTurnBehaviorChecks) {
              const origTurn = conversation.turns[idx];
              const hasConfiguredOrNonSafeguardBehavior =
                Boolean(origTurn?.behaviorChecks?.length)
                || Boolean(conversation.behaviorChecks?.some((check) => check.stage !== "initial_greeting"))
                || Boolean(turn.behaviorChecks?.some((check) => check.type !== "empty_response"))
                || convHasTurnBehaviorChecks;
              if (hasConfiguredOrNonSafeguardBehavior) {
                tags.push("behavior check");
              }
            }
            if (analysis.derivedRecallAssertions.some((assertion) => assertion.targetTurnIndex === idx)) {
              tags.push("recall check");
            }
            return tags.length > 0 ? `${base} (+ ${tags.join(", ")})` : base;
          }),
        });
      }),
    );
  }

  if (candidateCases.length) {
    const restoreKeys: Array<[string, string | undefined]> = [];
    const applyIfUnset = (key: string, value: string | undefined) => {
      if (value === undefined || process.env[key] !== undefined) return;
      restoreKeys.push([key, process.env[key]]);
      process.env[key] = value;
    };

    if (!options?.deterministicOnly) {
      applyIfUnset("CONVERSION_AI_MODE", workerEnv.CONVERSION_AI_MODE);
      applyIfUnset("OPENAI_API_KEY", workerEnv.OPENAI_API_KEY);
      applyIfUnset("OPENAI_MODEL", workerEnv.OPENAI_MODEL);
      applyIfUnset("QA_AI_MODEL_RATES_USD", workerEnv.QA_AI_MODEL_RATES_USD);
      if (projectId) {
        restoreKeys.push(["QA_USAGE_PROJECT_ID", process.env.QA_USAGE_PROJECT_ID]);
        restoreKeys.push(["QA_USAGE_ACTIVITY", process.env.QA_USAGE_ACTIVITY]);
        process.env.QA_USAGE_PROJECT_ID = projectId;
        process.env.QA_USAGE_ACTIVITY = "Workbook preparation";
      }
    }

    try {
      const { instructions, report } = await convertPipelineData(
        { cases: candidateCases },
        undefined,
        undefined,
        undefined,
        {
          ...(signal ? { signal } : {}),
          browserMode: process.env.CONVERSION_BROWSER_MODE ?? workerEnv.CONVERSION_BROWSER_MODE,
          ...(options?.deterministicOnly ? { deterministicOnly: true } : {}),
          projectContextCases: projectDynamicCases,
          ...(options?.connectedZendeskSite !== undefined ? { connectedZendeskSite: options.connectedZendeskSite } : {}),
        },
      );
      const errors = new Map(report.errors.map((error) => [error.sourceRow, error.error]));
      const modeByRow = new Map(report.aiUsage.cases.map((entry) => [entry.sourceRow, entry]));
      const inputsByRow = new Map(candidateCases.map(input => [input.sourceRow, input]));
      for (const instruction of instructions) {
        const item = rowToCase.get(instruction.sourceRow);
        if (!item) continue;
        const why = [...instruction.clarificationQuestions];
        const error = errors.get(instruction.sourceRow);
        if (error) why.push(error);
        const ticketCheck = instruction.assertions.some(isTicketCheckAssertion);
        const hasDynamicWorkflow = instruction.actions.some(action => action.type === "dynamicWorkflow");
        const dynamicUsesZendesk = instruction.actions.some(action => action.type === "dynamicWorkflow" && action.usesZendesk);
        let status: CasePreparation["status"] = instruction.status;
        if (instruction.executionProfile.mode !== "browser" && instruction.executionProfile.conversationTransport !== "webrtc") {
          status = "NEEDS_CLARIFICATION";
          why.unshift(browserChatSetupRequired);
        } else if (status === "READY") {
          if (
            instruction.executionProfile.mode !== "browser"
            || instruction.requiredAdapters.some((adapter) => adapter !== "playwright"
              && !(adapter === "zendesk_api" && (ticketCheck || dynamicUsesZendesk || instruction.actions.some(action => action.type === "socialTicket"))))
            || instruction.actions.some((action) => !BROWSER_ACTIONS.has(action.type))
            || instruction.assertions.some((assertion) => !BROWSER_ASSERTIONS.has(assertion.type) && !isTicketCheckAssertion(assertion))
          ) {
            status = "UNSUPPORTED";
            why.push("The instructions require a capability outside browser automation.");
          } else if (
            instruction.actions[0]?.type !== "navigate"
            && instruction.actions[0]?.type !== "sendEmail"
            && instruction.actions[0]?.type !== "dynamicWorkflow"
          ) {
            status = "NEEDS_CLARIFICATION";
            why.push("Start the test with a navigation URL or a Send email step.");
          } else if (item.content.draft) {
            why.push("The instructions passed review. Save the case as ready before running it.");
          }
        }
        const mappedReadiness = mapPreparationStatusToReadiness(status);
        const source = inputsByRow.get(instruction.sourceRow);
        const authored = source ? resolveBrowserAuthoring(source) : undefined;
        const authoredQuestions = authored?.questions ?? [];
        const dynamicQuestions = dynamicQuestionsFromClarifications(why);
        const seenQuestionFields = new Set(authoredQuestions.map((question) => question.field));
        const browserQuestions = status === "READY"
          ? []
          : [
            ...authoredQuestions,
            ...dynamicQuestions.filter((question) => !seenQuestionFields.has(question.field)),
          ];
        const rewritten = authored && authored.testSteps !== source?.testSteps
          && (ticketCheck || hasDynamicWorkflow || instruction.actions.some(action => action.type === "socialTicket"));
        const caseMode = modeByRow.get(instruction.sourceRow);
        const verificationSource: CaseVerificationSource =
          caseMode?.verificationSource ?? (caseMode?.planningMode === "AI_ASSISTED" ? "ai" : "deterministic");
        results.set(item.id, {
          id: item.id,
          version: item.current_version,
          status,
          ...(mappedReadiness ? { readiness: mappedReadiness } : {}),
          verificationSource,
          reasons: [...new Set([
            ...(status === "READY" ? [] : regressionSetupHints(item.content.steps, item.content.testData)),
            ...(status === "READY" ? [] : instruction.unmappableSteps.map(({ step, reason }) => `“${step}” — ${reason}`)),
            ...(why.length ? why : status === "READY" ? [] : instruction.notes),
          ])],
          ...(rewritten ? { rewritten: true } : {}),
          actions: instruction.actions.flatMap(action => {
            if (action.type === "dynamicWorkflow") {
              return action.steps.map(formatDynamicStep);
            }
            if (action.type === "socialTicket") {
              return [action.operation === "Find social ticket" ? action.operation + " using " + action.searchUrl
                : action.operation + " with message " + JSON.stringify(action.message)];
            }
            if (action.type === "navigate" && (ticketCheck || hasDynamicWorkflow || instruction.actions.some(step => step.type === "socialTicket"))) return ["Open " + action.url];
            return [action.description];
          }),
          assertions: instruction.assertions.map(assertion => assertion.type === "dynamicCheck"
            ? `${assertion.kind.replace(/_/g, " ")} = ${assertion.expected}`
            : assertion.type === "socialCheck"
              ? assertion.check + " = " + assertion.expected
              : isTicketCheckAssertion(assertion)
                ? "Check " + assertion.field?.split(":")[0] + " = " + assertion.expected + " for " + assertion.correlation?.replace(/^ticket:/, "ticket #").replace(/^case:/, "the ticket from case ")
                : assertion.description),
          ...(browserQuestions.length ? { browserQuestions } : {}),
        });
      }
    } finally {
      for (const [key, previous] of restoreKeys.reverse()) {
        if (previous === undefined) delete process.env[key];
        else process.env[key] = previous;
      }
    }
  }

  signal?.throwIfAborted();
  return cases.map(
    (item) =>
      results.get(item.id) ?? {
        id: item.id,
        version: item.current_version,
        status: "CONVERSION_ERROR",
        reasons: ["Preparation returned no result for this case."],
      },
  );
}
