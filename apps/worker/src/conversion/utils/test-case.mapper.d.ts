import type { z } from "zod";
import type { PipelineCaseSchema } from "../schemas/instruction.schema.js";
type PipelineCase = z.infer<typeof PipelineCaseSchema>;
export declare function toPlannerInput(testCase: PipelineCase): {
    testCaseId: string;
    channel: string | null;
    actorRole: string | null;
    scenario: string | null;
    preCondition: string | null;
    testData: string | null;
    testSteps: string;
    expectedOutput: string | null;
};
export {};
//# sourceMappingURL=test-case.mapper.d.ts.map