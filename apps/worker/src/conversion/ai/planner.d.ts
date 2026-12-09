import { type MappingSource, type PlannerResult } from "../types/conversion.types.js";
type PlannerInput = {
    testCaseId: string;
    channel: string | null;
    actorRole: string | null;
    scenario: string | null;
    preCondition: string | null;
    testData: string | null;
    testSteps: string;
    expectedOutput: string | null;
};
type JsonRecord = Record<string, unknown>;
type MappingSourceMode = MappingSource | "PRESERVE";
export declare function ensureExpectedOutcomeCoverage(expectedOutput: string | null, result: JsonRecord, sourceContext?: string): void;
export declare class PlannerOutputError extends Error {
    constructor(message: string, options?: ErrorOptions);
}
export declare function normalizePlannerOutput(rawValue: unknown, channel: string | null, mappingSource?: MappingSourceMode): PlannerResult;
export declare function planTestCase(input: PlannerInput): Promise<PlannerResult>;
export {};
//# sourceMappingURL=planner.d.ts.map