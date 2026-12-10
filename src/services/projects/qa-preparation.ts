import { readFile } from "node:fs/promises";
import path from "node:path";
import { parseEnv } from "node:util";
import { convertPipelineData } from "../../../apps/worker/src/conversion/processors/conversion.processor.ts";
import { BROWSER_ACTIONS, BROWSER_ASSERTIONS } from "../../../apps/worker/src/execution/browser.ts";
import { reviewCredentialText } from "./qa-credentials.ts";
import type { CasePreparation, LibraryCase } from "./qa-workflow.ts";

async function configuredBrowserMode(): Promise<string | undefined> {
  if (process.env.CONVERSION_BROWSER_MODE !== undefined) return process.env.CONVERSION_BROWSER_MODE;
  try {
    return parseEnv(await readFile(path.join(process.cwd(), "apps", "worker", ".env"), "utf8")).CONVERSION_BROWSER_MODE;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return undefined;
  }
}

export async function prepareLibraryCases(cases: readonly LibraryCase[]): Promise<CasePreparation[]> {
  const results = new Map<string, CasePreparation>();
  const candidateCases = cases.flatMap((item, index) => {
    const { id, current_version: version, content } = item;
    const { title, precondition, steps, expected, testData, loginGroup, skipReason } = content;
    const fields = [title, precondition, steps, expected, testData, loginGroup ?? "", skipReason ?? ""];
    if (fields.some(field => reviewCredentialText(field).needsReview)) {
      results.set(id, { id, version, status: "CREDENTIAL_REVIEW", reasons: ["Edit the marked fields to use the configured test session or a supported runtime placeholder. Save the case and prepare it again."] });
      return [];
    }
    if (skipReason?.trim()) {
      results.set(id, { id, version, status: "SKIPPED", reasons: [skipReason] });
      return [];
    }
    const missing = [["Title", title], ["Preconditions", precondition], ["Test steps", steps], ["Expected result", expected]]
      .flatMap(([label, value]) => value?.trim() ? [] : [`${label} is missing.`]);
    if (missing.length) {
      results.set(id, { id, version, status: "NEEDS_CLARIFICATION", reasons: missing });
      return [];
    }
    return [{ sourceSheet: "Test Cases", sourceRow: index + 2, testCaseId: item.case_key, channel: "Web", testScenario: title,
      preCondition: precondition, testSteps: steps, expectedOutput: expected, testData, classification: "READY_FOR_PLANNING" }];
  });

  if (candidateCases.length) {
    const { instructions, report } = await convertPipelineData({ cases: candidateCases }, undefined, undefined, undefined, {
      deterministicOnly: true, browserMode: await configuredBrowserMode(),
    });
    const errors = new Map(report.errors.map(error => [error.sourceRow, error.error]));
    for (const instruction of instructions) {
      const item = cases[instruction.sourceRow - 2];
      if (!item) continue;
      const why = [...instruction.clarificationQuestions];
      const error = errors.get(instruction.sourceRow);
      if (error) why.push(error);
      let status: CasePreparation["status"] = instruction.status;
      if (status === "READY") {
        if (instruction.executionProfile.mode !== "browser" || instruction.requiredAdapters.some(adapter => adapter !== "playwright")
          || instruction.actions.some(action => !BROWSER_ACTIONS.has(action.type)) || instruction.assertions.some(assertion => !BROWSER_ASSERTIONS.has(assertion.type))) {
          status = "UNSUPPORTED";
          why.push("The instructions require a capability outside browser automation.");
        } else if (instruction.actions[0]?.type !== "navigate") {
          status = "NEEDS_CLARIFICATION";
          why.push("Start the test steps with an explicit navigation URL.");
        } else if (item.content.draft) {
          why.push("The instructions passed review. Save the case as ready before running it.");
        }
      }
      results.set(item.id, { id: item.id, version: item.current_version, status,
        reasons: [...new Set(why.length ? why : status === "READY" ? [] : instruction.notes)],
        actions: instruction.actions.map(action => action.description), assertions: instruction.assertions.map(assertion => assertion.description),
      });
    }
  }
  return cases.map(item => results.get(item.id) ?? { id: item.id, version: item.current_version, status: "CONVERSION_ERROR", reasons: ["Preparation returned no result for this case."] });
}
