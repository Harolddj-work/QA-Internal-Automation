import fs from "node:fs/promises";
import path from "node:path";
import type { z } from "zod";
import { MAX_ATTEMPTS } from "../../execution/attempt-policy.js";
import { InstructionCaseSchema, PlaywrightInstructionFileSchema } from "../schemas/instruction.schema.js";

type InstructionCase = z.infer<typeof InstructionCaseSchema>;

async function writeJsonBundleAtomically(files: Array<{ filePath: string; value: unknown }>): Promise<void> {
  const token = `${process.pid}.${Date.now()}`;
  const staged = files.map((item) => ({
    ...item,
    temporaryPath: `${item.filePath}.${token}.tmp`,
    backupPath: `${item.filePath}.${token}.bak`,
    hadOriginal: false,
    committed: false,
  }));

  try {
    await Promise.all(staged.map((item) =>
      fs.writeFile(item.temporaryPath, JSON.stringify(item.value, null, 2), "utf8"),
    ));

    for (const item of staged) {
      try {
        await fs.rename(item.filePath, item.backupPath);
        item.hadOriginal = true;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
    }

    for (const item of staged) {
      await fs.rename(item.temporaryPath, item.filePath);
      item.committed = true;
    }

    await Promise.all(staged.map((item) => fs.rm(item.backupPath, { force: true }).catch(() => undefined)));
  } catch (error) {
    const recoveryErrors: unknown[] = [];
    for (const item of staged) {
      if (item.committed) await fs.rm(item.filePath, { force: true }).catch((cleanupError) => recoveryErrors.push(cleanupError));
    }
    for (const item of staged) {
      if (item.hadOriginal) {
        try {
          await fs.rename(item.backupPath, item.filePath);
        } catch (restoreError) {
          recoveryErrors.push(restoreError);
        }
      }
    }
    if (recoveryErrors.length > 0) {
      throw new AggregateError([error, ...recoveryErrors], "Output bundle commit failed and one or more backups could not be restored. Backup files were retained for recovery.");
    }
    throw error;
  } finally {
    await Promise.all(staged.map((item) => fs.rm(item.temporaryPath, { force: true }).catch(() => undefined)));
  }
}

function sourceKey(item: { testCaseId: string; sourceSheet: string; sourceRow: number }): string {
  return `${item.sourceSheet.trim().toLocaleLowerCase()}::${item.testCaseId.trim().toLocaleLowerCase()}::${item.sourceRow}`;
}

function assertOutputConsistency(instructions: InstructionCase[], report: Record<string, unknown>): void {
  const instructionKeys = instructions.map(sourceKey);
  if (new Set(instructionKeys).size !== instructionKeys.length) {
    throw new Error("Conversion output contains duplicate source identities; refusing to write ambiguous Section 3/4 artifacts.");
  }

  for (const item of instructions) {
    if (item.status === "READY") {
      if (item.verificationRequirements.length > 0 || item.unmappableSteps.length > 0 || item.clarificationQuestions.length > 0) {
        throw new Error(`READY case '${item.testCaseId}' contains unresolved conversion blockers.`);
      }
      if (item.actions.some((action) => !action.sourceStep || !action.mappingSource)) {
        throw new Error(`READY case '${item.testCaseId}' contains an action without source-step traceability or mapping provenance.`);
      }
      if (item.assertions.some((assertion) => !assertion.mappingSource)) {
        throw new Error(`READY case '${item.testCaseId}' contains an assertion without mapping provenance.`);
      }
      if (item.actions.some((action) => action.type === "unsupported")) {
        throw new Error(`READY case '${item.testCaseId}' contains an unsupported action.`);
      }
    }
  }

  const reportCases = Array.isArray(report.cases) ? report.cases as Array<Record<string, unknown>> : null;
  if (!reportCases || reportCases.length !== instructions.length) {
    throw new Error("Conversion report case records do not match the processed instruction records.");
  }
  const reportByKey = new Map(reportCases.map((item) => [sourceKey(item as { testCaseId: string; sourceSheet: string; sourceRow: number }), item]));
  if (reportByKey.size !== reportCases.length || instructionKeys.some((key) => !reportByKey.has(key))) {
    throw new Error("Conversion report and instruction outputs contain mismatched source identities.");
  }
  for (const item of instructions) {
    const reportCase = reportByKey.get(sourceKey(item));
    if (reportCase?.status !== item.status) {
      throw new Error(`Conversion report status for '${item.testCaseId}' does not match the instruction record.`);
    }
  }

  const counts = {
    convertedReady: instructions.filter((item) => item.status === "READY").length,
    needsClarification: instructions.filter((item) => item.status === "NEEDS_CLARIFICATION").length,
    unsupported: instructions.filter((item) => item.status === "UNSUPPORTED").length,
    invalid: instructions.filter((item) => item.status === "INVALID").length,
    conversionErrors: instructions.filter((item) => item.status === "CONVERSION_ERROR").length,
  };
  for (const [key, expected] of Object.entries(counts)) {
    if (report[key] !== expected) throw new Error(`Conversion report count '${key}' (${String(report[key])}) does not match actual output count (${expected}).`);
  }
  if (report.processedThisRun !== instructions.length) {
    throw new Error("Conversion report processedThisRun does not match the number of instruction records.");
  }

  const aiUsage = typeof report.aiUsage === "object" && report.aiUsage !== null
    ? report.aiUsage as Record<string, unknown> : null;
  const aiCases = aiUsage && Array.isArray(aiUsage.cases) ? aiUsage.cases as Array<Record<string, unknown>> : null;
  if (!aiCases || aiCases.length !== instructions.length) {
    throw new Error("AI usage case records do not match the processed instruction records.");
  }
  const aiCaseKeys = aiCases.map((item) => sourceKey(item as { testCaseId: string; sourceSheet: string; sourceRow: number }));
  const instructionIds = instructions.map(sourceKey);
  if (new Set(aiCaseKeys).size !== aiCaseKeys.length || instructionIds.some((id) => !aiCaseKeys.includes(id))) {
    throw new Error("AI usage records do not match the processed test case IDs.");
  }
}

export async function writeConversionOutputs(
  outputDirectory: string,
  baseName: string,
  instructions: InstructionCase[],
  report: Record<string, unknown>,
): Promise<{ instructionFile: string; reportFile: string; clarificationFile: string }> {
  assertOutputConsistency(instructions, report);
  await fs.mkdir(outputDirectory, { recursive: true });
  const instructionFile = path.join(outputDirectory, `${baseName}.playwright-instructions.json`);
  const reportFile = path.join(outputDirectory, `${baseName}.conversion-report.json`);
  const clarificationFile = path.join(outputDirectory, `${baseName}.qa-clarifications.json`);

  const ready = instructions.filter((item) => item.status === "READY");
  const clarifications = instructions.filter((item) => item.status !== "READY");
  const generatedAt = new Date().toISOString();
  const payload = {
    version: 4,
    contract: "qa-playwright-execution-v4",
    generatedAt,
    executionRules: {
      executeOnlyStatus: "READY",
      maxAttempts: MAX_ATTEMPTS,
      stopAfter: ["PASS", "ERROR"],
      resultClassification: {
        allPass: "PASS",
        allFail: "FAIL",
        mixedPassFail: "FLAKY",
        executionError: "CANNOT RUN",
      },
      adapterPreflight: "All required adapters must be available before an attempt starts.",
      actionOrder: "Sequential; preserve array order.",
      evidencePolicy: "Record evidence and runtime correlation IDs per attempt; never invent values.",
    },
    testCases: ready,
  };

  // Fail the conversion rather than writing an instruction file Section 3 cannot consume.
  const validatedPayload = PlaywrightInstructionFileSchema.parse(payload);
  await writeJsonBundleAtomically([
    { filePath: instructionFile, value: validatedPayload },
    { filePath: reportFile, value: report },
    {
      filePath: clarificationFile,
      value: {
        contractVersion: 4,
        generatedAt,
        testCases: clarifications,
      },
    },
  ]);

  return { instructionFile, reportFile, clarificationFile };
}
