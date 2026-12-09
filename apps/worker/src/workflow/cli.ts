import "dotenv/config";
import { runWorkflow, writeback } from "./workflow.js";
async function main(): Promise<void> {
    const [command, original, ...args] = process.argv.slice(2);
    if (command === "writeback" && original && args.length === 2) {
        console.log(await writeback(original, args[0]!, args[1]!));
        return;
    }
    if (command === "run" && original && args.length <= 1) {
        const result = await runWorkflow({ original, ...(args[0] ? { outputDir: args[0] } : {}), progress: console.log });
        console.log(JSON.stringify(result, null, 2));
        return;
    }
    if (command === "execute" && original && args.length >= 3 && args.length <= 4) {
        const result = await runWorkflow({ original, existing: { pipeline: args[0]!, instructions: args[1]!, report: args[2]! }, ...(args[3] ? { outputDir: args[3] } : {}), progress: console.log });
        console.log(JSON.stringify(result, null, 2));
        return;
    }
    throw new Error("Usage: workflow run <original.xlsx> [output-dir] OR workflow execute <original.xlsx> <pipeline.json> <playwright-instructions.json> <conversion-report.json> [output-dir] OR workflow writeback <original-snapshot.xlsx> <execution-results.json> <new-output.xlsx>");
}
main().catch((error: unknown) => { console.error("QA workflow failed:", error instanceof Error ? error.message : "Unknown error"); process.exitCode = 1; });
