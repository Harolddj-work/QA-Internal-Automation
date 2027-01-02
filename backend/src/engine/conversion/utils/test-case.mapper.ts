import type { z } from "zod";
import type { PipelineCaseSchema } from "../schemas/instruction.schema.js";

type PipelineCase = z.infer<typeof PipelineCaseSchema>;

export function toPlannerInput(testCase: PipelineCase) {
  return {
    testCaseId: testCase.testCaseId,
    channel: testCase.channel ?? null,
    actorRole: testCase.actorRole ?? null,
    scenario: testCase.testScenario ?? null,
    preCondition: testCase.preCondition ?? null,
    testData: testCase.testData ?? null,
    testSteps: testCase.testSteps?.trim() ?? "",
    expectedOutput: testCase.expectedOutput ?? null,
  };
}
