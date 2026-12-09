import type { z } from "zod";
import { InstructionCaseSchema } from "../schemas/instruction.schema.js";
type InstructionCase = z.infer<typeof InstructionCaseSchema>;
export declare function writeConversionOutputs(outputDirectory: string, baseName: string, instructions: InstructionCase[], report: Record<string, unknown>): Promise<{
    instructionFile: string;
    reportFile: string;
    clarificationFile: string;
}>;
export {};
//# sourceMappingURL=instruction.compiler.d.ts.map