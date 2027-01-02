import { assertUniqueCaseIds } from "../../pipeline/workbook-integrity.ts";
import { PipelineInputSchema, InstructionCaseSchema } from "../schemas/instruction.schema.js";
import { normalizePlannerOutput, planTestCase, planTestCaseWithMeta, PlannerOutputError } from "../ai/planner.ts";
import { validatePlan } from "../validators/instruction.validator.ts";
import { resolveEmailTopicCheck } from "../../qa/async-verification.ts";
import { toPlannerInput } from "../utils/test-case.mapper.js";
import { mapStrictBrowserCase } from "../utils/strict-browser.registry.js";
import { scorecardPair } from "../utils/scorecard-pair.ts";
import { customTopicPlan, topicTicketPlan } from "../utils/custom-topic.ts";
import { resolveBrowserAuthoring } from "../utils/browser-authoring.js";
import { isTicketCheck } from "../utils/zendesk-ticket-check.js";
import { isSocialWorkflow } from "../utils/social-ticket.js";
import { compileDynamicWorkflow } from "../ai/dynamic-compiler.js";
import { buildProjectDynamicContext, type DynamicProjectCase } from "../utils/project-context.js";
import { PlannerResultSchema } from "../types/conversion.types.js";
import { mapTestCaseDeterministically } from "../utils/deterministic.mapper.js";
import type { z } from "zod";
import type { PlannedAction, PlannedAssertion, PlannerResult } from "../types/conversion.types.js";

type PipelineInput = z.infer<typeof PipelineInputSchema>;
type InstructionCase = z.infer<typeof InstructionCaseSchema>;
type ExecutionProfile = InstructionCase["executionProfile"];

type MappingOrigin = "DETERMINISTIC" | "AI";

function normalizedSourceStep(value: string): string {
  return value.trim().replace(/\s+/g, " ").toLocaleLowerCase();
}

function isGenericPageLoadWaitStep(value: string): boolean {
  const step = value.replace(/^\s*\d+\s*[.)]?\s*/, "").trim();
  return /^wait for (?:(?:the )?(?:inventory|product|home|login|cart|checkout|confirmation|results?) )?page to load[.!]?$/i.test(step)
    || /^wait until (?:the )?(?:inventory|product|home|login|cart|checkout|confirmation|results?) page loads?[.!]?$/i.test(step);
}

function hasPageReadyAssertion(assertions: PlannedAssertion[]): boolean {
  return assertions.some((assertion) => assertion.type === "url"
    || assertion.type === "visible"
    || assertion.type === "text");
}

function isLocatorContextStepCovered(step: string, actions: Array<Record<string, unknown>>): boolean {
  const clean = step.replace(/^\s*\d+\s*[.)]?\s*/, "").trim();
  if (!/^locate\b/i.test(clean)) return false;
  const selector = clean.match(/identified by\s+(\[[^\]]+\])/i)?.[1];
  if (!selector) return false;
  return actions.some((action) => {
    const locator = action.locator;
    return typeof locator === "object" && locator !== null && !Array.isArray(locator)
      && (locator as Record<string, unknown>).strategy === "css"
      && (locator as Record<string, unknown>).value === selector
      && action.type !== "waitFor";
  });
}

function assertUniqueSourceIdentity(input: PipelineInput): void {
  assertUniqueCaseIds(input.cases);
  const sourceRows = new Set<string>();
  for (const item of input.cases) {
    const sheet = item.sourceSheet.trim().toLocaleLowerCase();
    const rowKey = `${sheet}::${item.sourceRow}`;
    if (sourceRows.has(rowKey)) {
      throw new Error(`Duplicate source row '${item.sourceRow}' in worksheet '${item.sourceSheet}'. Section 4 traceability would be ambiguous.`);
    }
    sourceRows.add(rowKey);
  }
}

function assertAiActionsTraceable(
  actions: PlannedAction[],
  unresolvedSteps: string[],
  testCaseId: string,
): PlannedAction[] {
  const allowedSteps = new Set(unresolvedSteps.map(normalizedSourceStep));
  return actions.map((action) => {
    const mutable = { ...action } as PlannedAction & { sourceStep?: string };
    if (!mutable.sourceStep && unresolvedSteps.length === 1) {
      const onlyStep = unresolvedSteps[0];
      if (onlyStep) mutable.sourceStep = onlyStep;
    }
    if (!mutable.sourceStep || !allowedSteps.has(normalizedSourceStep(mutable.sourceStep))) {
      throw new PlannerOutputError(`AI generated an action for ${testCaseId} without an exact source-step reference to one of the unresolved steps.`);
    }
    return mutable as PlannedAction;
  });
}

function countByMappingSource<T extends { mappingSource?: MappingOrigin | undefined }>(items: T[], source: MappingOrigin): number {
  return items.filter((item) => item.mappingSource === source).length;
}

function deriveExecutionProfile(
  channel: string | null,
  actions: PlannedAction[],
  assertions: PlannedAssertion[],
): ExecutionProfile {
  const channelValue = channel?.toLowerCase() ?? "";
  const hasBrowserWork = actions.some((action) => ["navigate", "click", "fill", "select", "check", "uncheck", "press", "hover", "scroll", "sendEmail", "waitForEmailReply", "waitFor", "openInstagramDmInZendesk", "openZendeskTicketEvents", "applyZendeskMacro", "submitZendeskTicket", "submitInstagramFcrReply", "verifyLinkedInstagramReply", "verifyLinkedInstagramClosed", "dynamicWorkflow"].includes(action.type))
    || assertions.some((assertion) => ["visible", "hidden", "text", "url", "enabled", "disabled", "value", "dynamicCheck"].includes(assertion.type));
  const hasConversationWork = actions.some((action) => action.type === "sendMessage" || action.type === "expectResponse")
    || assertions.some((assertion) => assertion.type === "conversationResponse" || assertion.type === "conversationBehavior");

  let conversationTransport: "webrtc" | "text" | null = null;
  if (hasConversationWork) {
    if (/\bweb\s*rtc\b/.test(channelValue)) conversationTransport = "webrtc";
    else if (/text|chat|messag/.test(channelValue)) conversationTransport = "text";
  }

  const mode: ExecutionProfile["mode"] = hasBrowserWork && hasConversationWork
    ? "hybrid"
    : hasConversationWork
      ? "conversation"
      : "browser";

  return { mode, conversationTransport };
}

export async function convertPipelineData(
  raw: unknown,
  onProgress?: (message: string) => void,
  limit?: number,
  plannerOverride?: (input: Parameters<typeof planTestCase>[0]) => Promise<PlannerResult>,
options?: {
    deterministicOnly?: boolean;
    browserMode?: string;
    signal?: AbortSignal;
    env?: NodeJS.ProcessEnv;
    projectContextCases?: readonly DynamicProjectCase[];
    connectedZendeskSite?: string | null;
    dynamicAiRequest?: (input: unknown) => Promise<unknown>;
    caseValidation?: ReadonlyMap<string, { asyncVerification?: unknown; dependencies?: { requires?: readonly { caseKey: string }[] | undefined } }> | undefined;
  },
) {
  const input: PipelineInput = PipelineInputSchema.parse(raw);
  assertUniqueSourceIdentity(input);
  const eligible = input.cases.filter((item) => item.classification === "READY_FOR_PLANNING");
  const skipped = input.cases.filter((item) => item.classification === "SKIPPED_ALREADY_PASSED");
  const manualReview = input.cases.filter((item) => item.classification === "NEEDS_MANUAL_REVIEW");

  if (eligible.length === 0) throw new Error("No READY_FOR_PLANNING test cases were found in the pipeline JSON.");
  const selectedCases = limit && limit > 0 ? eligible.slice(0, limit) : eligible;
  const projectContext = buildProjectDynamicContext(
    options?.projectContextCases ?? input.cases,
    options?.connectedZendeskSite,
  );
  const instructions: InstructionCase[] = [];
  const errors: Array<{ testCaseId: string; sourceSheet: string; sourceRow: number; error: string; status: "INVALID" | "CONVERSION_ERROR" }> = [];
  const caseModes: Array<{
    testCaseId: string;
    sourceSheet: string;
    sourceRow: number;
    planningMode: "DETERMINISTIC" | "AI_ASSISTED" | "DETERMINISTIC_REVIEW";
    verificationSource?: "deterministic" | "ai" | "cached";
    aiCalls: number;
    deterministicMappedSteps: number;
    unresolvedSteps: number;
    aiAssistedSteps: number;
    aiAssistedExpectedOutput: boolean;
    deterministicActions: number;
    aiGeneratedActions: number;
    deterministicAssertions: number;
    aiGeneratedAssertions: number;
    stepDispositions: Array<{ sourceStep: string; disposition: string; reason?: string }>;
  }> = [];
  const env = options?.env ?? process.env;
  const aiMode = options?.deterministicOnly ? "disabled" : (env.CONVERSION_AI_MODE ?? "assisted").trim().toLowerCase();
  if (!new Set(["assisted", "disabled"]).has(aiMode)) {
    throw new Error(`Invalid CONVERSION_AI_MODE '${aiMode}'. Use 'assisted' or 'disabled'.`);
  }
  const aiEnabled = aiMode === "assisted";
  const browserMode = (options?.browserMode ?? env.CONVERSION_BROWSER_MODE ?? "legacy").trim().toLowerCase();
  if (browserMode !== "strict" && browserMode !== "legacy") {
    throw new Error(`Invalid CONVERSION_BROWSER_MODE '${browserMode}'. Use 'strict' or 'legacy'.`);
  }
  let totalAiCalls = 0;
  let totalAiAssistedSteps = 0;
  let totalAiAssistedExpectedOutputs = 0;
  let totalDeterministicMappedSteps = 0;
  let totalUnresolvedSteps = 0;
  let totalDeterministicActions = 0;
  let totalDeterministicAssertions = 0;
  let totalDeterministicClarificationItems = 0;
  let totalAiGeneratedActions = 0;
  let totalAiGeneratedAssertions = 0;
  let totalStepsRequiringClarification = 0;

  const pair = scorecardPair(selectedCases, options?.caseValidation?.get("REG-S5-004")?.dependencies?.requires);
  for (const [index, sourceCase] of selectedCases.entries()) {
    const topicCreation = customTopicPlan(sourceCase);
    const ticket = topicTicketPlan(sourceCase, options?.caseValidation?.get(sourceCase.testCaseId)?.asyncVerification);
    const expanded = topicCreation ?? ticket ?? pair?.get(sourceCase.testCaseId);
    const inputCase = expanded ? { ...sourceCase, ...expanded } : sourceCase;
    const authored = resolveBrowserAuthoring(inputCase);
    const testCase = { ...inputCase, channel: authored.executionChannel, testSteps: authored.testSteps, expectedOutput: authored.expectedOutput, testData: authored.testData };
    options?.signal?.throwIfAborted();
    onProgress?.(`Converting ${index + 1}/${selectedCases.length}: ${testCase.testCaseId}`);
    // The workflow verifies this metadata against the imported row. The
    // authored steps and execution channel are local to plan compilation.
    const base = {
      testCaseId: testCase.testCaseId,
      sourceSheet: testCase.sourceSheet,
      sourceRow: testCase.sourceRow,
      channel: sourceCase.channel ?? null,
      actorRole: testCase.actorRole ?? null,
      scenario: testCase.testScenario ?? null,
      preCondition: testCase.preCondition ?? null,
      sourceTestSteps: sourceCase.testSteps ?? "",
    };

    if (!testCase.testSteps?.trim() || authored.questions.length) {
      const dynamicRescued = testCase.testSteps?.trim() && !plannerOverride && !isSocialWorkflow(sourceCase.testSteps) && !isTicketCheck(sourceCase.expectedOutput)
        ? await compileDynamicWorkflow(sourceCase, projectContext, {
          aiEnabled, env, ...(options?.signal ? { signal: options.signal } : {}), ...(options?.dynamicAiRequest ? { aiRequest: options.dynamicAiRequest } : {}),
        }).catch(() => undefined)
        : undefined;
      if (dynamicRescued && dynamicRescued.plan.actions.length > 0 && dynamicRescued.plan.clarificationQuestions.length === 0) {
        const plan = PlannerResultSchema.parse(dynamicRescued.plan);
        const validation = validatePlan(plan, sourceCase.expectedOutput ?? null, sourceCase.channel ?? null);
        const detActions = countByMappingSource(plan.actions, "DETERMINISTIC");
        const aiActs = countByMappingSource(plan.actions, "AI");
        const detAsserts = countByMappingSource(plan.assertions, "DETERMINISTIC");
        const aiAsserts = countByMappingSource(plan.assertions, "AI");
        totalDeterministicActions += detActions;
        totalAiGeneratedActions += aiActs;
        totalDeterministicAssertions += detAsserts;
        totalAiGeneratedAssertions += aiAsserts;
        const usedAi = dynamicRescued.source !== "deterministic";
        if (usedAi) totalAiCalls += 1;
        instructions.push(InstructionCaseSchema.parse({
          ...base,
          executionProfile: deriveExecutionProfile(sourceCase.channel ?? null, plan.actions, plan.assertions),
          status: validation.status,
          actions: plan.actions,
          assertions: plan.assertions,
          verificationRequirements: [],
          unmappableSteps: [],
          clarificationQuestions: [],
          requiredAdapters: validation.requiredAdapters,
          notes: [...plan.notes, ...validation.issues],
          defaultAssertionApplied: false,
        }));
        caseModes.push({
          testCaseId: testCase.testCaseId,
          sourceSheet: testCase.sourceSheet,
          sourceRow: testCase.sourceRow,
          planningMode: usedAi ? "AI_ASSISTED" : "DETERMINISTIC",
          verificationSource: dynamicRescued.source,
          aiCalls: usedAi ? 1 : 0,
          deterministicMappedSteps: usedAi ? 0 : 1,
          unresolvedSteps: 0,
          aiAssistedSteps: usedAi ? 1 : 0,
          aiAssistedExpectedOutput: usedAi,
          deterministicActions: detActions,
          aiGeneratedActions: aiActs,
          deterministicAssertions: detAsserts,
          aiGeneratedAssertions: aiAsserts,
          stepDispositions: [{ sourceStep: sourceCase.testSteps ?? "", disposition: "MAPPED" }],
        });
        continue;
      }
      instructions.push(InstructionCaseSchema.parse({
        ...base,
        executionProfile: { mode: "browser", conversationTransport: null },
        status: "NEEDS_CLARIFICATION",
        actions: [],
        assertions: [],
        verificationRequirements: [],
        unmappableSteps: [],
        clarificationQuestions: authored.questions.length
          ? authored.questions.map(question => question.prompt)
          : ["Please provide the test steps for this test case."],
        requiredAdapters: [],
        notes: authored.questions.length ? [] : ["Test Steps is empty; no AI request was made because there is no source action to interpret."],
        defaultAssertionApplied: false,
      }));
      caseModes.push({
        testCaseId: testCase.testCaseId,
        sourceSheet: testCase.sourceSheet,
        sourceRow: testCase.sourceRow,
        planningMode: "DETERMINISTIC_REVIEW",
        verificationSource: "deterministic",
        aiCalls: 0,
        deterministicMappedSteps: 0,
        unresolvedSteps: 0,
        aiAssistedSteps: 0,
        aiAssistedExpectedOutput: false,
        deterministicActions: 0,
        aiGeneratedActions: 0,
        deterministicAssertions: 0,
        aiGeneratedAssertions: 0,
        stepDispositions: [],
      });
      continue;
    }

    // Strict mode covers explicitly browser-only cases and hybrid email/web cases with numbered browser steps.
    const hasStrictStart = /^\s*1\.\s*(?:send\s+email|navigate\s+to)\b/im.test(testCase.testSteps ?? "");
    const topicCheck = !!resolveEmailTopicCheck(testCase.expectedOutput, options?.caseValidation?.get(testCase.testCaseId)?.asyncVerification)
      && /^1\. Send email using Test Data$/i.test(testCase.testSteps.trim());
    const strictBrowser = isSocialWorkflow(testCase.testSteps) || isTicketCheck(testCase.expectedOutput)
      || ((browserMode === "strict" || topicCheck || expanded !== undefined) && (
        /^(web|browser)$/i.test(testCase.channel?.trim() ?? "")
        || (/^email$/i.test(testCase.channel?.trim() ?? "") && hasStrictStart)
      ));
    const deterministic = strictBrowser
      ? mapStrictBrowserCase(testCase, topicCheck)
      : mapTestCaseDeterministically(testCase);
    const hasDeterministicIssues = deterministic.clarificationQuestions.length > 0
      || deterministic.unresolvedSteps.length > 0
      || (Boolean(testCase.expectedOutput?.trim()) && deterministic.expectedOutputRequiresAi)
      || deterministic.actions.length === 0;
    const dynamicCompiled = hasDeterministicIssues
      && !plannerOverride
      && !isSocialWorkflow(testCase.testSteps)
      && !isTicketCheck(testCase.expectedOutput)
      && !(strictBrowser && !aiEnabled && !/\b(?:facebook|messenger|instagram|social|omnichannel|csat|sla|fcr|escalation|zendesk|ticket|skills?|left\s+panel|group|brand|priority|requester|macro|views?|assignee|tags?|schedule|trigger|events?)\b/i.test(
        [sourceCase.channel, sourceCase.testScenario, sourceCase.preCondition, sourceCase.testSteps, sourceCase.expectedOutput].join(" "),
      ))
      ? await compileDynamicWorkflow(sourceCase, projectContext, {
        aiEnabled, env, ...(options?.signal ? { signal: options.signal } : {}), ...(options?.dynamicAiRequest ? { aiRequest: options.dynamicAiRequest } : {}),
      }).catch(() => undefined)
      : undefined;

    if (dynamicCompiled && (dynamicCompiled.plan.actions.length > 0 || dynamicCompiled.missingQuestions.length > 0)) {
      const plan = PlannerResultSchema.parse(dynamicCompiled.plan);
      const validation = validatePlan(plan, sourceCase.expectedOutput ?? null, sourceCase.channel ?? null);
      const detActions = countByMappingSource(plan.actions, "DETERMINISTIC");
      const aiActs = countByMappingSource(plan.actions, "AI");
      const detAsserts = countByMappingSource(plan.assertions, "DETERMINISTIC");
      const aiAsserts = countByMappingSource(plan.assertions, "AI");
      totalDeterministicActions += detActions;
      totalAiGeneratedActions += aiActs;
      totalDeterministicAssertions += detAsserts;
      totalAiGeneratedAssertions += aiAsserts;
      const usedAi = dynamicCompiled.source !== "deterministic";
      if (usedAi) totalAiCalls += 1;
      instructions.push(InstructionCaseSchema.parse({
        ...base,
        executionProfile: deriveExecutionProfile(sourceCase.channel ?? null, plan.actions, plan.assertions),
        status: validation.status,
        actions: plan.actions,
        assertions: plan.assertions,
        verificationRequirements: [],
        unmappableSteps: [],
        clarificationQuestions: plan.clarificationQuestions,
        requiredAdapters: validation.requiredAdapters,
        notes: [...plan.notes, ...validation.issues],
        defaultAssertionApplied: false,
      }));
      caseModes.push({
        testCaseId: testCase.testCaseId,
        sourceSheet: testCase.sourceSheet,
        sourceRow: testCase.sourceRow,
        planningMode: usedAi ? "AI_ASSISTED" : (validation.status === "READY" ? "DETERMINISTIC" : "DETERMINISTIC_REVIEW"),
        verificationSource: dynamicCompiled.source,
        aiCalls: usedAi ? 1 : 0,
        deterministicMappedSteps: usedAi ? 0 : deterministic.stepCount,
        unresolvedSteps: 0,
        aiAssistedSteps: usedAi ? deterministic.stepCount : 0,
        aiAssistedExpectedOutput: usedAi,
        deterministicActions: detActions,
        aiGeneratedActions: aiActs,
        deterministicAssertions: detAsserts,
        aiGeneratedAssertions: aiAsserts,
        stepDispositions: [{ sourceStep: sourceCase.testSteps ?? "", disposition: validation.status === "READY" ? "MAPPED" : "NEEDS_CLARIFICATION" }],
      });
      continue;
    }
    totalDeterministicMappedSteps += deterministic.mappedSteps.length;
    totalUnresolvedSteps += deterministic.unresolvedSteps.length;
    totalDeterministicActions += deterministic.actions.length;
    totalDeterministicAssertions += deterministic.assertions.length;
    totalDeterministicClarificationItems += deterministic.unmappableSteps.length;
    totalStepsRequiringClarification += deterministic.stepDispositions.filter((item) => item.disposition === "NEEDS_CLARIFICATION").length;
    const needsAiForSteps = deterministic.unresolvedSteps.length > 0;
    const needsAiForExpectedOutput = Boolean(testCase.expectedOutput?.trim()) && deterministic.expectedOutputRequiresAi;
    const shouldUseAi = !strictBrowser && aiEnabled && (needsAiForSteps || needsAiForExpectedOutput);
    let aiCallsForCase = 0;
    let verificationSource: "deterministic" | "ai" | "cached" = "deterministic";
    let aiAssistedExpectedOutput = false;

    try {
      const deterministicPlan = {
        actions: deterministic.actions,
        assertions: deterministic.assertions,
        verificationRequirements: [],
        unmappableSteps: deterministic.unmappableSteps,
        clarificationQuestions: deterministic.clarificationQuestions,
        notes: topicCreation ? [...deterministic.notes, "Create under Account > Account activation and verify the new topic after reload."]
          : ticket ? [...deterministic.notes, "Submit a public sandbox ticket for the topic verified by REG-S5-007 and check its assigned topic by ticket ID."]
          : expanded ? [...deterministic.notes, sourceCase.testCaseId === "REG-S5-003"
          ? "Create and verify a run-specific tier, sub-tier and root cause for the paired scorecard check."
          : "Verify the root cause after Apply in VOICE - Greetings, then discard the unpublished scorecard edits."] : deterministic.notes,
      };
      // The strict parser already emits the execution schema. Do not run AI
      // normalization heuristics over its output or silently rewrite it.
      let plan = strictBrowser
        ? PlannerResultSchema.parse(deterministicPlan)
        : normalizePlannerOutput(deterministicPlan, testCase.channel ?? null, "DETERMINISTIC");

      if (shouldUseAi) {
        const plannerInput = toPlannerInput(testCase);
        // Only send unresolved source steps to the model. Deterministically mapped
        // steps are deliberately omitted so the model cannot regenerate them.
        const scopedInput = {
          ...plannerInput,
          testSteps: deterministic.unresolvedSteps.join("\n"),
          ...(!needsAiForSteps ? { planningScope: "expectedOutputOnly" as const } : {}),
          // If the expected output was already mapped by rules, do not spend a
          // second interpretation pass on it or invite duplicate assertions.
          expectedOutput: needsAiForExpectedOutput ? plannerInput.expectedOutput : null,
        };
        aiCallsForCase = 1;
        totalAiCalls += 1;
        aiAssistedExpectedOutput = needsAiForExpectedOutput;
        let aiPlan: PlannerResult;
        if (plannerOverride) {
          aiPlan = await plannerOverride(scopedInput);
          verificationSource = "ai";
        } else {
          const planned = await planTestCaseWithMeta(scopedInput, options?.signal);
          aiPlan = planned.result;
          verificationSource = planned.source;
        }
        const aiQuestions = needsAiForSteps ? aiPlan.clarificationQuestions : aiPlan.clarificationQuestions.filter(question =>
          !/\b(?:test steps|source steps)\b[^.!?]*?\b(?:empty|blank|missing|not (?:provided|supplied))\b/i.test(question),
        );
        const aiUnmappableSteps = needsAiForSteps ? aiPlan.unmappableSteps : [];
        const aiActions: Record<string, unknown>[] = assertAiActionsTraceable(aiPlan.actions, deterministic.unresolvedSteps, testCase.testCaseId)
          .map((action) => ({ ...(action as unknown as Record<string, unknown>), mappingSource: "AI" as const }));
        const combinedActions: Record<string, unknown>[] = [
          ...plan.actions.map((action) => action as unknown as Record<string, unknown>),
          ...aiActions,
        ];
        const sourceOrder = (sourceStep: unknown): number => {
          if (typeof sourceStep !== "string") return Number.MAX_SAFE_INTEGER;
          const normalized = sourceStep.trim().toLocaleLowerCase();
          const index = (testCase.testSteps ?? "").split(/\r?\n/).findIndex((line) => line.trim().toLocaleLowerCase() === normalized);
          return index < 0 ? Number.MAX_SAFE_INTEGER : index;
        };
        combinedActions.sort((a, b) => sourceOrder(a.sourceStep) - sourceOrder(b.sourceStep));

        const unresolvedNormalized = new Set(deterministic.unresolvedSteps.map((step) => step.trim().toLocaleLowerCase()));
        // Both executable actions and independently verifiable assertions satisfy
        // source-step traceability. Observation steps commonly produce assertions only.
        const representedSteps = new Set([
          ...aiActions,
          ...aiPlan.assertions,
        ]
          .map((item) => typeof item.sourceStep === "string" ? normalizedSourceStep(item.sourceStep) : "")
          .filter((step) => unresolvedNormalized.has(step)));

        const combinedAssertions = [...plan.assertions, ...aiPlan.assertions];
        const hasNavigation = combinedActions.some((action) => action.type === "navigate");
        if (hasNavigation && hasPageReadyAssertion(combinedAssertions)) {
          for (const sourceStep of deterministic.unresolvedSteps) {
            if (isGenericPageLoadWaitStep(sourceStep)) representedSteps.add(normalizedSourceStep(sourceStep));
          }
        }
        for (const sourceStep of deterministic.unresolvedSteps) {
          if (isLocatorContextStepCovered(sourceStep, combinedActions)) {
            representedSteps.add(normalizedSourceStep(sourceStep));
          }
        }
        const alreadyUnmapped = new Set(aiUnmappableSteps.map((item) => item.step.trim().toLocaleLowerCase()));
        const traceabilityIssues = deterministic.unresolvedSteps
          .filter((step) => !representedSteps.has(step.trim().toLocaleLowerCase()) && !alreadyUnmapped.has(step.trim().toLocaleLowerCase()))
          .map((step) => ({
            step,
            reason: "The AI planner did not produce a traceable action, assertion, contextual mapping, or explicit unmappable-step result for this source step.",
          }));

        plan = normalizePlannerOutput({
          actions: combinedActions,
          assertions: combinedAssertions,
          verificationRequirements: aiPlan.verificationRequirements,
          unmappableSteps: [...plan.unmappableSteps, ...aiUnmappableSteps, ...traceabilityIssues],
          clarificationQuestions: [
            ...plan.clarificationQuestions,
            ...aiQuestions,
            ...traceabilityIssues.map((item) => `Please clarify how to automate this source step: ${item.step}`),
          ],
          notes: [...plan.notes, ...aiPlan.notes],
        }, testCase.channel ?? null, "PRESERVE");
      } else if (!aiEnabled && (needsAiForSteps || needsAiForExpectedOutput)) {
        const disabledStepIssues = deterministic.unresolvedSteps.map((step) => ({
          step,
          reason: "No deterministic mapping rule is available, and AI assistance is disabled by CONVERSION_AI_MODE.",
        }));
        plan = normalizePlannerOutput({
          actions: plan.actions,
          assertions: plan.assertions,
          verificationRequirements: [],
          unmappableSteps: [...plan.unmappableSteps, ...disabledStepIssues],
          clarificationQuestions: [
            ...plan.clarificationQuestions,
            ...(needsAiForSteps ? ["Please clarify the unmapped test steps or add deterministic mappings for them."] : []),
            ...(needsAiForExpectedOutput ? ["Please clarify the expected outcome or add a deterministic assertion mapping."] : []),
          ],
          notes: [...plan.notes, "AI assistance was disabled; unresolved content was not sent to an AI service."],
        }, testCase.channel ?? null, "PRESERVE");
      }

      const validation = validatePlan(plan, testCase.expectedOutput ?? null, testCase.channel ?? null,
        topicCheck && plan.actions.length === 1 && plan.actions[0]?.type === "sendEmail");
      const deterministicActionCount = countByMappingSource(plan.actions, "DETERMINISTIC");
      const aiActionCount = countByMappingSource(plan.actions, "AI");
      const deterministicAssertionCount = countByMappingSource(plan.assertions, "DETERMINISTIC");
      const aiAssertionCount = countByMappingSource(plan.assertions, "AI");
      totalAiGeneratedActions += aiActionCount;
      totalAiGeneratedAssertions += aiAssertionCount;
      const executionProfile = deriveExecutionProfile(testCase.channel ?? null, plan.actions, plan.assertions);
      const result: InstructionCase = {
        ...base,
        executionProfile,
        status: validation.status,
        actions: plan.actions,
        assertions: plan.assertions,
        verificationRequirements: plan.verificationRequirements,
        unmappableSteps: plan.unmappableSteps,
        clarificationQuestions: plan.clarificationQuestions,
        requiredAdapters: validation.requiredAdapters,
        notes: [...new Set([
          ...plan.notes,
          `Mapping provenance: ${deterministicActionCount} deterministic actions, ${aiActionCount} AI-generated actions, ${deterministicAssertionCount} deterministic assertions, and ${aiAssertionCount} AI-generated assertions.`,
          ...validation.issues,
        ])],
        defaultAssertionApplied: false,
      };
      instructions.push(InstructionCaseSchema.parse(result));

      totalAiAssistedSteps += shouldUseAi ? deterministic.unresolvedSteps.length : 0;
      totalAiAssistedExpectedOutputs += aiAssistedExpectedOutput ? 1 : 0;
      const planningMode = aiCallsForCase > 0
        ? "AI_ASSISTED"
        : (validation.status === "READY" ? "DETERMINISTIC" : "DETERMINISTIC_REVIEW");
      caseModes.push({
        testCaseId: testCase.testCaseId,
        sourceSheet: testCase.sourceSheet,
        sourceRow: testCase.sourceRow,
        planningMode,
        verificationSource,
        aiCalls: aiCallsForCase,
        deterministicMappedSteps: deterministic.mappedSteps.length,
        unresolvedSteps: deterministic.unresolvedSteps.length,
        aiAssistedSteps: shouldUseAi ? deterministic.unresolvedSteps.length : 0,
        aiAssistedExpectedOutput,
        deterministicActions: deterministicActionCount,
        aiGeneratedActions: aiActionCount,
        deterministicAssertions: deterministicAssertionCount,
        aiGeneratedAssertions: aiAssertionCount,
        stepDispositions: deterministic.stepDispositions,
      });
    } catch (error) {
      options?.signal?.throwIfAborted();
      const message = error instanceof Error ? error.message : String(error);
      const invalidPlannerOutput = error instanceof PlannerOutputError;
      const failureStatus = invalidPlannerOutput ? "INVALID" : "CONVERSION_ERROR";
      errors.push({ testCaseId: testCase.testCaseId, sourceSheet: testCase.sourceSheet, sourceRow: testCase.sourceRow, error: message, status: failureStatus });
      instructions.push(InstructionCaseSchema.parse({
        ...base,
        executionProfile: { mode: "browser", conversationTransport: null },
        status: failureStatus,
        actions: deterministic.actions,
        assertions: deterministic.assertions,
        verificationRequirements: [],
        unmappableSteps: [...deterministic.unmappableSteps, ...deterministic.unresolvedSteps.map((step) => ({ step, reason: "AI-assisted mapping failed; deterministic actions were retained for review." }))],
        clarificationQuestions: [
          ...deterministic.clarificationQuestions,
          ...(invalidPlannerOutput
            ? ["The AI planner returned malformed or schema-invalid output. Correct the planner output or schema compatibility, then retry conversion."]
            : ["AI assistance could not complete because of a service, configuration, or infrastructure error. Deterministic mappings were retained; resolve the operational issue and retry conversion."]),
        ],
        requiredAdapters: [],
        notes: [...deterministic.notes, message],
        defaultAssertionApplied: false,
      }));
      caseModes.push({
        testCaseId: testCase.testCaseId,
        sourceSheet: testCase.sourceSheet,
        sourceRow: testCase.sourceRow,
        planningMode: shouldUseAi ? "AI_ASSISTED" : "DETERMINISTIC_REVIEW",
        verificationSource: "deterministic",
        aiCalls: aiCallsForCase,
        deterministicMappedSteps: deterministic.mappedSteps.length,
        unresolvedSteps: deterministic.unresolvedSteps.length,
        aiAssistedSteps: aiCallsForCase > 0 ? deterministic.unresolvedSteps.length : 0,
        aiAssistedExpectedOutput: aiCallsForCase > 0 && needsAiForExpectedOutput,
        deterministicActions: deterministic.actions.length,
        aiGeneratedActions: 0,
        deterministicAssertions: deterministic.assertions.length,
        aiGeneratedAssertions: 0,
        stepDispositions: deterministic.stepDispositions,
      });
      totalAiAssistedSteps += aiCallsForCase > 0 ? deterministic.unresolvedSteps.length : 0;
      if (aiCallsForCase > 0 && needsAiForExpectedOutput) totalAiAssistedExpectedOutputs += 1;
    }
  }

  const readyCount = instructions.filter((item) => item.status === "READY").length;
  const clarificationCount = instructions.filter((item) => item.status === "NEEDS_CLARIFICATION").length;
  const unsupportedCount = instructions.filter((item) => item.status === "UNSUPPORTED").length;
  const invalidCount = instructions.filter((item) => item.status === "INVALID").length;
  const conversionErrorCount = instructions.filter((item) => item.status === "CONVERSION_ERROR").length;
  const generatedAt = new Date().toISOString();
  const aiAssistedCases = caseModes.filter((item) => item.aiCalls > 0).length;

  const caseModeBySource = new Map(caseModes.map(mode => [JSON.stringify([mode.sourceSheet, mode.sourceRow, mode.testCaseId]), mode]));
  return {
    instructions,
    report: {
      contractVersion: 4,
      browserMode: browserMode === "strict" ? "STRICT_REGISTRY_V1" : "LEGACY",
      sourceFile: input.inputFile ?? null,
      sourceProcessedAt: input.processedAt ?? null,
      generatedAt,
      totalPipelineCases: input.cases.length,
      skippedAlreadyPassed: skipped.length,
      excludedFromPlanningManualReview: manualReview.length,
      eligibleForConversion: eligible.length,
      processedThisRun: selectedCases.length,
      remainingEligible: eligible.length - selectedCases.length,
      convertedReady: readyCount,
      needsClarification: clarificationCount,
      unsupported: unsupportedCount,
      invalid: invalidCount,
      conversionErrors: conversionErrorCount,
      aiUsage: {
        strategy: "DETERMINISTIC_FIRST",
        aiEnabled,
        aiMode: aiEnabled ? "ASSISTED_FALLBACK" : "DISABLED",
        processedCases: selectedCases.length,
        totalSourceSteps: caseModes.reduce((sum, item) => sum + item.stepDispositions.length, 0),
        deterministicMappedSteps: totalDeterministicMappedSteps,
        unresolvedSteps: totalUnresolvedSteps,
        deterministicActions: totalDeterministicActions,
        deterministicAssertions: totalDeterministicAssertions,
        deterministicClarificationItems: totalDeterministicClarificationItems,
        deterministicCases: caseModes.filter((item) => item.planningMode === "DETERMINISTIC").length,
        deterministicReviewCases: caseModes.filter((item) => item.planningMode === "DETERMINISTIC_REVIEW").length,
        aiAssistedCases,
        aiCalls: totalAiCalls,
        aiPlannerInvocations: totalAiCalls,
        aiCallMetric: "Planner function invocations, including configuration/preflight failures; not confirmed HTTP requests, tokens, or billing.",
        aiStepMetric: "Unresolved source steps included in planner inputs; this does not guarantee the model completed or mapped them.",
        aiExpectedOutputMetric: "Expected-output strings included in planner inputs; this does not guarantee a complete or valid interpretation.",
        aiAssistedSteps: totalAiAssistedSteps,
        aiAssistedExpectedOutputs: totalAiAssistedExpectedOutputs,
        aiGeneratedActions: totalAiGeneratedActions,
        aiGeneratedAssertions: totalAiGeneratedAssertions,
        stepsRequiringClarification: totalStepsRequiringClarification,
        stepDispositionCounts: {
          mapped: caseModes.reduce((sum, item) => sum + item.stepDispositions.filter((step) => step.disposition === "MAPPED").length, 0),
          deferredToAi: caseModes.reduce((sum, item) => sum + item.stepDispositions.filter((step) => step.disposition === "DEFERRED_TO_AI").length, 0),
          needsClarification: caseModes.reduce((sum, item) => sum + item.stepDispositions.filter((step) => step.disposition === "NEEDS_CLARIFICATION").length, 0),
          coveredByClarification: caseModes.reduce((sum, item) => sum + item.stepDispositions.filter((step) => step.disposition === "COVERED_BY_CLARIFICATION").length, 0),
          contextForAssertions: caseModes.reduce((sum, item) => sum + item.stepDispositions.filter((step) => step.disposition === "CONTEXT_FOR_ASSERTIONS").length, 0),
        },
        cases: caseModes,
      },
      errors,
      cases: instructions.map((item) => ({
        testCaseId: item.testCaseId,
        sourceSheet: item.sourceSheet,
        sourceRow: item.sourceRow,
        status: item.status,
        executionProfile: item.executionProfile,
        requiredAdapters: item.requiredAdapters,
        verificationRequirements: item.verificationRequirements,
        clarificationQuestions: item.clarificationQuestions,
        mapping: {
          actions: {
            deterministic: countByMappingSource(item.actions, "DETERMINISTIC"),
            ai: countByMappingSource(item.actions, "AI"),
          },
          assertions: {
            deterministic: countByMappingSource(item.assertions, "DETERMINISTIC"),
            ai: countByMappingSource(item.assertions, "AI"),
          },
        },
        stepMapping: caseModeBySource.get(JSON.stringify([item.sourceSheet, item.sourceRow, item.testCaseId]))?.stepDispositions ?? [],
        issues: item.notes,
      })),
    },
  };
}
