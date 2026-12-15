import "server-only";

import path from "node:path";
import fs from "node:fs/promises";

import { processWorkbook } from "../../../../apps/worker/src/pipeline/processWorkbook";
import { convertPipelineData } from "../../../../apps/worker/src/conversion/processors/conversion.processor";
import { writeConversionOutputs } from "../../../../apps/worker/src/conversion/outputs/instruction.compiler";

export async function runPipeline(
    inputPath: string,
    outputDirectory: string,
): Promise<void> {
    const resolvedInput = path.resolve(inputPath);

    await fs.access(resolvedInput);
    await fs.mkdir(outputDirectory, { recursive: true });

    const baseName = path.basename(
        resolvedInput,
        path.extname(resolvedInput),
    );

    const outputPath = path.join(
        outputDirectory,
        `${baseName}.pipeline.xlsx`,
    );

    const summary = await processWorkbook(
        resolvedInput,
        outputPath,
    );

    const summaryPath = path.join(
        outputDirectory,
        `${baseName}.pipeline.json`,
    );

    await fs.writeFile(
        summaryPath,
        JSON.stringify(summary, null, 2),
        "utf8",
    );

    console.info("Data Pipeline completed.");
}

export async function runConversion(
    inputPath: string,
    outputDirectory: string,
    limit?: number,
): Promise<void> {
    const raw = JSON.parse(
        await fs.readFile(inputPath, "utf8"),
    ) as unknown;

    const baseName = path.basename(inputPath)
        .replace(/\.pipeline\.json$/i, "")
        .replace(/\.json$/i, "");

    const { instructions, report } =
        await convertPipelineData(
            raw,
            (message) => console.log(message),
            limit,
        );

    await writeConversionOutputs(
        outputDirectory,
        baseName,
        instructions,
        report,
    );

    console.info("Data Conversion completed.");
}