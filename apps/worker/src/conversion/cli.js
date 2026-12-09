import "dotenv/config";
import fs from "node:fs/promises";
import path from "node:path";
import { convertPipelineData } from "./processors/conversion.processor.js";
import { writeConversionOutputs } from "./outputs/instruction.compiler.js";
async function main() {
    const argumentsList = process.argv.slice(2);
    const positionalArguments = argumentsList.filter((argument) => !argument.startsWith("--"));
    const inputArgument = positionalArguments[0];
    if (!inputArgument) {
        throw new Error("Usage: npm run conversion -- <pipeline.json> [output-directory] [--limit=N]");
    }
    const inputPath = path.resolve(inputArgument);
    const raw = JSON.parse(await fs.readFile(inputPath, "utf8"));
    const outputDirectory = path.resolve(positionalArguments[1] ?? "./artifacts/conversion");
    const limitArgument = argumentsList.find((argument) => argument.startsWith("--limit="));
    const limit = limitArgument
        ? Number(limitArgument.split("=")[1])
        : undefined;
    if (limitArgument &&
        (!Number.isInteger(limit) || (limit ?? 0) < 1)) {
        throw new Error("--limit must be a positive integer.");
    }
    const baseName = path.basename(inputPath).replace(/\.pipeline\.json$/i, "").replace(/\.json$/i, "");
    const { instructions, report } = await convertPipelineData(raw, (message) => console.log(message), limit);
    const outputs = await writeConversionOutputs(outputDirectory, baseName, instructions, report);
    console.log("Data Conversion completed.");
    console.log({ ...outputs, ...report });
}
main().catch((error) => {
    console.error("Data Conversion failed:", error);
    process.exitCode = 1;
});
//# sourceMappingURL=cli.js.map