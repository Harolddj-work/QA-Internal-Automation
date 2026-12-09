import type { PlannerResult } from "../types/conversion.types.js";
export type AdapterName = "playwright" | "conversation" | "semantic_evaluator" | "zendesk_api" | "cognigy_api";
export interface ValidationResult {
    status: "READY" | "NEEDS_CLARIFICATION" | "UNSUPPORTED" | "INVALID";
    issues: string[];
    requiredAdapters: AdapterName[];
}
export declare function validatePlan(plan: PlannerResult, expectedOutput: string | null, channel?: string | null): ValidationResult;
//# sourceMappingURL=instruction.validator.d.ts.map