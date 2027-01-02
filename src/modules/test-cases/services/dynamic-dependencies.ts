import { synthesizeDynamicWorkflowDeterministically } from "../../../../apps/worker/src/conversion/utils/dynamic-synthesizer.js";
import { isDynamicWorkflowDependent } from "../../../../apps/worker/src/conversion/utils/dynamic-workflow.js";
import { buildProjectDynamicContext, type DynamicProjectCase } from "../../../../apps/worker/src/conversion/utils/project-context.js";
import { applySocialSetup } from "../../../../apps/worker/src/qa/social-setup.js";
import type { LibraryCase } from "../../reviews/services/qa-workflow.ts";

export interface MissingDynamicDependency {
  sourceCaseKey: string;
  dependentCaseKey: string;
  message: string;
}

export function toDynamicProjectCase(item: LibraryCase, environmentId?: string): DynamicProjectCase {
  const content = applySocialSetup(item.content, environmentId);
  return {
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
}

/**
 * Checks whether any selected case depends on an upstream ticket-creating case
 * (e.g., Facebook Post, Facebook Messenger, Instagram DM/Comment, Email, or Web Form)
 * that is NOT included in the current selection.
 *
 * Independent cases (e.g., 2-agent Omnichannel routing, Escalation, Auto-close,
 * Macro/Custom FCR resolution, First public reply) send their own customer interaction
 * and therefore run cleanly in isolation without triggering this guard.
 */
export function findMissingDynamicDependency(
  selectedCases: readonly LibraryCase[],
  allProjectCases: readonly LibraryCase[],
  environmentId?: string,
  connectedZendeskSite?: string | null,
): MissingDynamicDependency | null {
  const selectedKeys = new Set(selectedCases.map((item) => item.case_key.trim().toLowerCase()));
  const envKey = environmentId || "default";

  // 1. Check explicit `Ticket source case:` or saved social setup sourceCase first.
  for (const item of selectedCases) {
    if (item.content.skipReason?.trim()) continue;
    const explicitSource = item.content.testData.match(/^\s*ticket source case\s*:\s*([^\r\n]+)/im)?.[1]?.trim()
      ?? item.content.socialSetup?.[envKey]?.sourceCase?.trim();
    if (explicitSource && !selectedKeys.has(explicitSource.toLowerCase())) {
      return {
        sourceCaseKey: explicitSource,
        dependentCaseKey: item.case_key,
        message: `Select ${explicitSource} together with ${item.case_key} to verify its ticket in the same run.`,
      };
    }
  }

  // 2. Check dynamic workflow dependencies across the full project library using a
  //    synthetic fallback Zendesk origin so client-side checks never miss a dependency
  //    before Zendesk sign-in.
  const projectInputs = allProjectCases
    .filter((item) => !item.retired)
    .map((item) => toDynamicProjectCase(item, environmentId));
  const projectContext = buildProjectDynamicContext(
    projectInputs,
    connectedZendeskSite?.trim() || "https://dependency-check.zendesk.com",
  );

  for (const item of selectedCases) {
    if (item.content.skipReason?.trim()) continue;
    const input = toDynamicProjectCase(item, environmentId);
    const draft = synthesizeDynamicWorkflowDeterministically(input, projectContext);
    if (!draft) continue;
    const linkedStep = draft.steps.find(
      (step): step is Extract<typeof step, { op: "correlateTicket" }> =>
        step.op === "correlateTicket" && step.strategy === "linked_case",
    );
    const sourceKey = linkedStep?.sourceCase?.trim();
    if (!sourceKey) continue;
    if (isDynamicWorkflowDependent(draft.steps, sourceKey) && !selectedKeys.has(sourceKey.toLowerCase())) {
      return {
        sourceCaseKey: sourceKey,
        dependentCaseKey: item.case_key,
        message: `Select ${sourceKey} together with ${item.case_key} to verify its ticket in the same run.`,
      };
    }
  }

  return null;
}
