import { readFile } from "node:fs/promises";
import path from "node:path";
import { parseEnv } from "node:util";
import { convertPipelineData } from "../../../../apps/worker/src/conversion/processors/conversion.processor.ts";
import { BROWSER_ACTIONS, BROWSER_ASSERTIONS } from "../../../../apps/worker/src/execution/browser.ts";
import { browserChatSetupRequired, conversationBranchEndTarget } from "../../../../apps/worker/src/qa/contracts.ts";
import { resolveBrowserConversation } from "../../../../apps/worker/src/qa/conversation-fields.ts";
import { hasNluExpectation } from "../../../../apps/worker/src/qa/nlu-validation.ts";
import { applyProjectEnvironment, caseUsesEnvironmentVariables, ProjectEnvironmentError, type RunEnvironment } from "../../../../apps/worker/src/qa/project-environment.ts";
import { credentialReviewMarker } from "../../../infrastructure/security/qa-credentials.ts";
import type { CasePreparation, LibraryCase } from "../../reviews/services/qa-workflow.ts";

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
): Promise<CasePreparation[]> {
  const results = new Map<string, CasePreparation>();
  const rowToCase = new Map<number, LibraryCase>();
  const workerEnv = await loadWorkerEnvDefaults();
  const chatSelectors = process.env.QA_CHAT_SELECTORS_BY_ORIGIN ?? workerEnv.QA_CHAT_SELECTORS_BY_ORIGIN;

  const candidateCases = cases.flatMap((item, index) => {
    const { id, current_version: version } = item;
    let content = item.content;
    if (environment && !content.skipReason?.trim()) {
      try {
        content = applyProjectEnvironment(content, environment);
      } catch (error) {
        if (!(error instanceof ProjectEnvironmentError)) throw error;
        results.set(id, { id, version, status: "NEEDS_CLARIFICATION", reasons: [error.message] });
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
    const missing = [
      ["Title", title],
      ["Test steps", steps],
      ["Expected result", expected],
    ].flatMap(([label, value]) => (value?.trim() ? [] : [`${label} is missing.`]));
    if (missing.length) {
      results.set(id, { id, version, status: "NEEDS_CLARIFICATION", reasons: missing });
      return [];
    }
    let conversation;
    try {
      conversation = resolveBrowserConversation(content, chatSelectors);
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      results.set(id, { id, version, status: "NEEDS_CLARIFICATION", reasons: [error.message] });
      return [];
    }
    if (conversation) {
      const { url, turns } = conversation;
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
        results.set(id, { id, version, status: "NEEDS_CLARIFICATION", reasons: branchErrors });
        return [];
      }
      const requiresEnvironment = url.startsWith("{{BASE_URL}}");
      const convDetectsRepeats = conversation.contextValidation?.detectRepeatedRequests === true;
      const convHasTurnBehaviorChecks = Boolean(
        conversation.behaviorChecks?.some((check) => check.stage !== "initial_greeting"),
      );
      results.set(id, {
        id,
        version,
        status: requiresEnvironment ? "NEEDS_CLARIFICATION" : "READY",
        reasons: requiresEnvironment ? ["Select a project environment to resolve the chat page URL."]
          : item.content.draft ? ["Save the case as ready before running it."] : [],
        actions: ["Open the chat page", ...turns.map((_, index) => `Send the message for turn ${index + 1}`)],
        assertions: turns.map((turn, index) => {
          const base = turn.setupTurn
            ? `Verify turn ${index + 1} receives a bot reply (setup turn)`
            : `Check turn ${index + 1} using ${turn.method} matching`;
          const tags: string[] = [];
          if (hasNluExpectation(turn.nlu)) tags.push("NLU validation");
          if (turn.branches?.length || turn.defaultNextTurnId) tags.push("branching");
          if (turn.contextValidation?.detectRepeatedRequests === true || (turn.contextValidation?.detectRepeatedRequests !== false && convDetectsRepeats)) {
            tags.push("context check");
          }
          if (turn.behaviorChecks?.length || convHasTurnBehaviorChecks) {
            tags.push("behavior check");
          }
          return tags.length > 0 ? `${base} (+ ${tags.join(", ")})` : base;
        }),
      });
      return [];
    }
    if (!environment && caseUsesEnvironmentVariables(content)) {
      results.set(id, {
        id,
        version,
        status: "NEEDS_CLARIFICATION",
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
        channel: content.channel?.trim() || null,
        actorRole: content.actorRole?.trim() || null,
        testScenario: title,
        preCondition: precondition || null,
        testSteps: steps,
        expectedOutput: expected,
        testData: testData || null,
        classification: "READY_FOR_PLANNING" as const,
      },
    ];
  });

  if (candidateCases.length) {
    const restoreKeys: Array<[string, string | undefined]> = [];
    const applyIfUnset = (key: string, value: string | undefined) => {
      if (value === undefined || process.env[key] !== undefined) return;
      restoreKeys.push([key, process.env[key]]);
      process.env[key] = value;
    };

    applyIfUnset("CONVERSION_AI_MODE", workerEnv.CONVERSION_AI_MODE);
    applyIfUnset("CONVERSION_BROWSER_MODE", workerEnv.CONVERSION_BROWSER_MODE);
    applyIfUnset("OPENAI_API_KEY", workerEnv.OPENAI_API_KEY);
    applyIfUnset("OPENAI_MODEL", workerEnv.OPENAI_MODEL);
    applyIfUnset("QA_AI_MODEL_RATES_USD", workerEnv.QA_AI_MODEL_RATES_USD);
    if (projectId) {
      restoreKeys.push(["QA_USAGE_PROJECT_ID", process.env.QA_USAGE_PROJECT_ID]);
      restoreKeys.push(["QA_USAGE_ACTIVITY", process.env.QA_USAGE_ACTIVITY]);
      process.env.QA_USAGE_PROJECT_ID = projectId;
      process.env.QA_USAGE_ACTIVITY = "Workbook preparation";
    }

    try {
      const { instructions, report } = await convertPipelineData(
        { cases: candidateCases },
        undefined,
        undefined,
        undefined,
        {
          browserMode: process.env.CONVERSION_BROWSER_MODE ?? workerEnv.CONVERSION_BROWSER_MODE,
        },
      );
      const errors = new Map(report.errors.map((error) => [error.sourceRow, error.error]));
      for (const instruction of instructions) {
        const item = rowToCase.get(instruction.sourceRow);
        if (!item) continue;
        const why = [...instruction.clarificationQuestions];
        const error = errors.get(instruction.sourceRow);
        if (error) why.push(error);
        let status: CasePreparation["status"] = instruction.status;
        if (instruction.executionProfile.mode !== "browser" && instruction.executionProfile.conversationTransport !== "webrtc") {
          status = "NEEDS_CLARIFICATION";
          why.unshift(browserChatSetupRequired);
        } else if (status === "READY") {
          if (
            instruction.executionProfile.mode !== "browser"
            || instruction.requiredAdapters.some((adapter) => adapter !== "playwright")
            || instruction.actions.some((action) => !BROWSER_ACTIONS.has(action.type))
            || instruction.assertions.some((assertion) => !BROWSER_ASSERTIONS.has(assertion.type))
          ) {
            status = "UNSUPPORTED";
            why.push("The instructions require a capability outside browser automation.");
          } else if (instruction.actions[0]?.type !== "navigate") {
            status = "NEEDS_CLARIFICATION";
            why.push("Start the test steps with an explicit navigation URL.");
          } else if (item.content.draft) {
            why.push("The instructions passed review. Save the case as ready before running it.");
          }
        }
        results.set(item.id, {
          id: item.id,
          version: item.current_version,
          status,
          reasons: [...new Set(why.length ? why : status === "READY" ? [] : instruction.notes)],
          actions: instruction.actions.map((action) => action.description),
          assertions: instruction.assertions.map((assertion) => assertion.description),
        });
      }
    } finally {
      for (const [key, previous] of restoreKeys.reverse()) {
        if (previous === undefined) delete process.env[key];
        else process.env[key] = previous;
      }
    }
  }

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
