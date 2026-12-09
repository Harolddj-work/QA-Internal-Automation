import "dotenv/config";
import path from "node:path";
import fs from "node:fs/promises";
import { processWorkbook } from "./processWorkbook.js";
async function main() {
    const inputPath = process.argv[2];
    if (!inputPath) {
        throw new Error("Usage: npm run pipeline -- <input.xlsx> [output-directory]");
    }
    const resolvedInput = path.resolve(inputPath);
    await fs.access(resolvedInput);
    const outputDirectory = path.resolve(process.argv[3] ?? "./artifacts/pipeline");
    await fs.mkdir(outputDirectory, { recursive: true });
    const baseName = path.basename(resolvedInput, path.extname(resolvedInput));
    const outputPath = path.join(outputDirectory, `${baseName}.pipeline.xlsx`);
    const summary = await processWorkbook(resolvedInput, outputPath);
    const summaryPath = path.join(outputDirectory, `${baseName}.pipeline.json`);
    await fs.writeFile(summaryPath, JSON.stringify(summary, null, 2), "utf8");
    console.log("Data Pipeline completed.");
    console.log({
        outputWorkbook: outputPath,
        summaryFile: summaryPath,
        totalTestCases: summary.totalTestCases,
        skippedAlreadyPassed: summary.skippedAlreadyPassed,
        readyForPlanning: summary.readyForPlanning,
        needsManualReview: summary.needsManualReview,
        duplicateTestCaseIds: summary.duplicateTestCaseIds,
    });
}
main().catch((error) => {
    console.error("Data Pipeline failed:", error);
    process.exitCode = 1;
});
//# sourceMappingURL=cli.js.map