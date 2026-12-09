import type { PipelineCaseSchema } from "../schemas/instruction.schema.js";
import type { z } from "zod";
type PipelineCase = z.infer<typeof PipelineCaseSchema>;
type JsonRecord = Record<string, unknown>;
export interface DeterministicMapping {
    actions: JsonRecord[];
    assertions: JsonRecord[];
    unresolvedSteps: string[];
    stepCount: number;
    expectedOutputMapped: boolean;
    expectedOutputRequiresAi: boolean;
    mappedSteps: string[];
    stepDispositions: Array<{
        sourceStep: string;
        disposition: "MAPPED" | "NEEDS_CLARIFICATION" | "DEFERRED_TO_AI" | "COVERED_BY_CLARIFICATION" | "CONTEXT_FOR_ASSERTIONS";
        reason?: string;
    }>;
    notes: string[];
    unmappableSteps: Array<{
        step: string;
        reason: string;
    }>;
    clarificationQuestions: string[];
}
export declare function mapTestCaseDeterministically(testCase: PipelineCase): DeterministicMapping;
export {};
//# sourceMappingURL=deterministic.mapper.d.ts.map