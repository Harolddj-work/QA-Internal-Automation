import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { z } from "zod";
import { PipelineInputSchema, PlaywrightInstructionFileSchema } from "../conversion/schemas/instruction.schema.js";
import { processWorkbook } from "../pipeline/processWorkbook.js";
import { applyResults, embedScreenshots, prepareWorkbook, saveWorkbook, type PreparedWorkbook } from "../excel-update/update.js";
import { runBrowserCases, optionsFromEnv, type InstructionCase } from "../execution/runner.js";
import { ATTEMPT_NUMBERS, MAX_ATTEMPTS } from "../execution/attempt-policy.js";
import { alreadyPassed, blocked, indexBySource, sourceKey, type CaseResult } from "../execution/results.js";
import { writeWorkflowProgress } from "./progress.js";
import { outcomeLabels, qaOutcome, type QaCaseContent } from "../qa/contracts.ts";
import type { SemanticEvaluator } from "../qa/matching.ts";
const ReportSchema = z.object({ contractVersion: z.literal(4), sourceFile: z.string().nullable().optional(), sourceProcessedAt: z.string().nullable().optional(), cases: z.array(z.object({ sourceSheet: z.string().min(1), sourceRow: z.number().int().positive(), testCaseId: z.string().min(1), status: z.enum(["READY", "NEEDS_CLARIFICATION", "UNSUPPORTED", "INVALID", "CONVERSION_ERROR"]), issues: z.array(z.string()).optional(), clarificationQuestions: z.array(z.string()).optional() })) });
type Pipeline = z.infer<typeof PipelineInputSchema>;
type Report = z.infer<typeof ReportSchema>;
const readJson = async (file: string): Promise<unknown> => JSON.parse(await fs.readFile(file, "utf8"));
const writeJson = async (file: string, value: unknown) => fs.writeFile(file, JSON.stringify(value, null, 2), { encoding: "utf8", flag: "wx", mode: 0o600 });
const hash = async (file: string) => createHash("sha256").update(await fs.readFile(file)).digest("hex");
function validateHandoff(prepared: PreparedWorkbook, pipeline: Pipeline, plans: InstructionCase[], report: Report): void {
    const originals = indexBySource(prepared.cases), pipelineMap = indexBySource(pipeline.cases), reportMap = indexBySource(report.cases), planMap = indexBySource(plans);
    if (originals.size !== pipelineMap.size)
        throw new Error("Pipeline case count differs from original workbook.");
    if (report.sourceFile && pipeline.inputFile && report.sourceFile !== pipeline.inputFile)
        throw new Error("Conversion report source file differs from pipeline source file.");
    if (report.sourceProcessedAt && pipeline.processedAt && report.sourceProcessedAt !== pipeline.processedAt)
        throw new Error("Conversion report and pipeline timestamps do not match.");
    for (const [key, original] of originals) {
        const input = pipelineMap.get(key);
        if (!input)
            throw new Error(`Original row absent from pipeline: ${original.sourceSheet}:${original.sourceRow}`);
        for (const field of ["channel", "actorRole", "testScenario", "preCondition", "testData", "testSteps", "expectedOutput", "originalStatus", "classification"] as const) {
            if ((input[field] ?? null) !== (original[field] ?? null))
                throw new Error(`Original and pipeline differ at ${original.sourceSheet}:${original.sourceRow}, ${field}. Reconvert the original workbook.`);
        }
    }
    for (const [key, entry] of reportMap) {
        if (pipelineMap.get(key)?.classification !== "READY_FOR_PLANNING")
            throw new Error("Conversion report contains a row that was not eligible for conversion.");
        if ((entry.status === "READY") !== planMap.has(key))
            throw new Error("Conversion report READY status and instruction file disagree.");
    }
    for (const [key, plan] of planMap) {
        const input = pipelineMap.get(key);
        if (!input || reportMap.get(key)?.status !== "READY")
            throw new Error("Instruction has no matching READY report row.");
        if (plan.sourceTestSteps !== (input.testSteps ?? "") || plan.scenario !== (input.testScenario ?? null) || plan.preCondition !== (input.preCondition ?? null) || plan.channel !== (input.channel ?? null) || plan.actorRole !== (input.actorRole ?? null))
            throw new Error("Instruction source context differs from pipeline; reconversion is required.");
    }
}
async function finish(prepared: PreparedWorkbook, pipeline: Pipeline, plans: InstructionCase[], report: Report, dir: string, snapshot: string, base: string, sourceSha256: string, progress: (message: string) => void, env: NodeJS.ProcessEnv, validation: WorkflowInput["validation"]) {
    validateHandoff(prepared, pipeline, plans, report); // No browser actions before all row checks pass.
    const reportMap = indexBySource(report.cases);
    const screenshotDirectory = path.join(dir, "screenshots");
    await fs.mkdir(screenshotDirectory, { mode: 0o700 });
    const runnerOptions = { ...optionsFromEnv(env), screenshotDirectory, ...validation };
    await writeWorkflowProgress(runnerOptions.interactionDirectory, {
        phase: "execution",
        phaseLabel: "Browser Execution",
        detail: plans.length > 0
            ? `Launching Chromium for ${plans.length} ready test case${plans.length === 1 ? "" : "s"}...`
            : "No READY browser test cases to execute.",
        percent: 38,
        totalCases: plans.length,
    });
    const executed = await runBrowserCases(plans, runnerOptions, progress);
    const runMap = indexBySource(executed);
    const results: CaseResult[] = prepared.cases.map(c => {
        const key = sourceKey(c);
        const skipReason = validation?.caseValidation.get(c.testCaseId)?.skipReason;
        if (skipReason) return blocked(c, "NOT_SELECTED", `Skipped: ${skipReason}`);
        if (c.classification === "SKIPPED_ALREADY_PASSED")
            return alreadyPassed(c);
        if (c.classification === "NEEDS_MANUAL_REVIEW")
            return blocked(c, "PIPELINE_BLOCKED", c.issues.map(i => i.message).join(" | ") || "Manual review required by data pipeline.");
        const result = runMap.get(key);
        if (result)
            return result;
        const entry = reportMap.get(key);
        if (entry)
            return blocked(c, "CONVERSION_BLOCKED", `${entry.status}: ${[...(entry.issues ?? []), ...(entry.clarificationQuestions ?? [])].filter(Boolean).join(" | ") || "Resolve conversion blockers before execution."}`);
        return blocked(c, "NOT_SELECTED", "Case was not selected for this conversion run. Reconvert without --limit to include it.");
    });
    const resultPath = path.join(dir, `${base}.execution-results.json`);
    const output = path.join(dir, `${base}.results.xlsx`);
    const counts = Object.fromEntries(["PASS", "FAIL", "FLAKY", "CANNOT RUN"].map(status => [status, results.filter(c => c.status === status && c.disposition !== "ALREADY_PASSED").length]));
    if (await hash(snapshot) !== sourceSha256)
        throw new Error("Source snapshot changed during execution; refusing writeback.");
    await writeWorkflowProgress(runnerOptions.interactionDirectory, {
        phase: "writeback",
        phaseLabel: "Excel Writeback",
        detail: "Writing execution results and embedding screenshots into workbook...",
        percent: 92,
        totalCases: prepared.cases.length,
    });
    await writeJson(resultPath, { version: 1, contract: "qa-execution-results-v1", sourceSha256, generatedAt: new Date().toISOString(), counts, alreadyPassed: results.filter(c => c.disposition === "ALREADY_PASSED").length, cases: results });
    applyResults(prepared, results, validation ? row => outcomeLabels[qaOutcome(row)] : undefined);
    await embedScreenshots(prepared, results, screenshotDirectory, Boolean(validation));
    await saveWorkbook(prepared, output);
    await writeWorkflowProgress(runnerOptions.interactionDirectory, {
        phase: "completed",
        phaseLabel: "Finalizing",
        detail: "Execution complete. Loading report...",
        percent: 100,
        totalCases: prepared.cases.length,
    });
    return { outputWorkbook: output, executionResults: resultPath, counts, alreadyPassed: results.filter(c => c.disposition === "ALREADY_PASSED").length };
}
const ScreenshotSchema = z.object({ attempt: z.literal(ATTEMPT_NUMBERS), status: z.enum(["PASS", "FAIL", "ERROR"]), filename: z.string().min(1), sha256: z.string().regex(/^[a-f0-9]{64}$/) });
const WritebackSchema = z.object({ version: z.literal(1), contract: z.literal("qa-execution-results-v1"), sourceSha256: z.string().regex(/^[a-f0-9]{64}$/), cases: z.array(z.object({ testCaseId: z.string().min(1), sourceSheet: z.string().min(1), sourceRow: z.number().int().positive(), status: z.enum(["PASS", "FAIL", "FLAKY", "CANNOT RUN"]), disposition: z.enum(["EXECUTED", "PREFLIGHT_BLOCKED", "CONVERSION_BLOCKED", "PIPELINE_BLOCKED", "NOT_SELECTED", "ALREADY_PASSED"]), actualResult: z.string(), remarks: z.string(), screenshots: z.array(ScreenshotSchema).max(MAX_ATTEMPTS).optional(), screenshotWarnings: z.array(z.string()).optional() })) });
export async function writeback(original: string, resultFile: string, output: string): Promise<string> {
    if (path.extname(original).toLowerCase() !== ".xlsx" || path.extname(output).toLowerCase() !== ".xlsx")
        throw new Error("Only .xlsx workbooks are supported.");
    const source = path.resolve(original);
    const result = WritebackSchema.parse(await readJson(path.resolve(resultFile)));
    if (await hash(source) !== result.sourceSha256)
        throw new Error("Workbook hash does not match the execution result source snapshot.");
    const prepared = await prepareWorkbook(source);
    applyResults(prepared, result.cases);
    await embedScreenshots(prepared, result.cases, path.join(path.dirname(path.resolve(resultFile)), "screenshots"));
    await saveWorkbook(prepared, path.resolve(output));
    return path.resolve(output);
}
export interface WorkflowInput {
    original: string;
    outputDir?: string;

    existing?: {
        pipeline: string;
        instructions: string;
        report: string;
    };

    progress?: (message: string) => void;
    env?: NodeJS.ProcessEnv;
    validation?: {
        caseValidation: ReadonlyMap<string, QaCaseContent>;
        semantic?: SemanticEvaluator;
        signal?: AbortSignal;
    };
}

export async function runWorkflow(input: WorkflowInput) {
    const { original, existing, env = process.env } = input;
    if (path.extname(original).toLowerCase() !== ".xlsx")
        throw new Error("Only .xlsx workbooks are supported.");
    const root = path.resolve(input.outputDir ?? "artifacts/workflow");
    await fs.mkdir(root, { recursive: true });
    const dir = await fs.mkdtemp(path.join(root, "run-"));
    const base = path.basename(original, path.extname(original));
    const staging = await fs.mkdtemp(path.join(os.tmpdir(), "qa-workflow-"));
    try {
        const snapshotName = base + ".original.xlsx";
        const stagedSnapshot = path.join(staging, snapshotName);
        await fs.copyFile(path.resolve(original), stagedSnapshot, fs.constants.COPYFILE_EXCL);
        const sourceSha256 = await hash(stagedSnapshot);
        const interactionDirectory = env.QA_INTERACTION_DIR?.trim() || undefined;
        await writeWorkflowProgress(interactionDirectory, {
            phase: "pipeline", phaseLabel: "Workbook Pipeline",
            detail: "Reading and normalizing Excel workbook...", percent: 8,
        });
        const prepared = await prepareWorkbook(stagedSnapshot);
        const sourceSecrets = workbookEvidenceSecrets(prepared, input.evidenceSecrets);
        const oauth = optionsFromEnv(env).zendeskOAuthToken;
        const evidenceSecrets = oauth ? [...sourceSecrets, oauth] : sourceSecrets;
        const redact = evidenceRedactor(evidenceSecrets);
        const progress = (message: string) => input.progress?.(redact(message));
        const protectedCaseIds = new Set(prepared.cases.filter(item => {
            const text = [item.testScenario, item.preCondition, item.testData, item.testSteps, item.expectedOutput].filter(Boolean).join("\n");
            return redact(text) !== text;
        }).map(item => item.testCaseId));
        // Hydrated snapshots and planning artifacts are temporary when they contain sensitive inputs.
        const workDir = evidenceSecrets.length || protectedCaseIds.size ? staging : dir;
        const snapshot = path.join(workDir, snapshotName);
        if (workDir === dir) await fs.copyFile(stagedSnapshot, snapshot, fs.constants.COPYFILE_EXCL);
        progress("Run directory: " + dir);
        let pipeline: Pipeline;
        let plans: InstructionCase[] = [];
        let report: Report;
        if (!existing) {
            const summary = await processWorkbook(snapshot, path.join(workDir, `${base}.pipeline.xlsx`));
            await writeJson(path.join(workDir, `${base}.pipeline.json`), summary);
            pipeline = PipelineInputSchema.parse(summary);
            const conversionInput = input.validation ? { ...summary, cases: summary.cases.filter(item => !input.validation?.caseValidation.get(item.testCaseId)?.skipReason) } : summary;
            const readyCount = conversionInput.cases.filter(c => c.classification === "READY_FOR_PLANNING").length;
            if (readyCount > 0) {
                await writeWorkflowProgress(interactionDirectory, {
                    phase: "conversion",
                    phaseLabel: "Instruction Conversion",
                    detail: `Converting ${readyCount} test case${readyCount === 1 ? "" : "s"} into Playwright instructions...`,
                    percent: 18,
                    totalCases: readyCount,
                });
                const { convertPipelineData } = await import("../conversion/processors/conversion.processor.js");
                const { writeConversionOutputs } = await import("../conversion/outputs/instruction.compiler.js");
                const converted = await convertPipelineData(conversionInput, (message) => {
                    progress(message);
                    const match = message.match(/^Converting\s+(\d+)\/(\d+):\s*(.+)$/);
                    if (match) {
                        const current = Number(match[1]);
                        const total = Number(match[2]);
                        const pct = total > 0 ? 18 + Math.round((current / total) * 16) : 24;
                        void writeWorkflowProgress(interactionDirectory, {
                            phase: "conversion",
                            phaseLabel: "Instruction Conversion",
                            detail: message,
                            percent: pct,
                            currentCaseIndex: current,
                            totalCases: total,
                            currentTestCaseId: redact(match[3] ?? ""),
                        });
                    }
                });
                const outputs = await writeConversionOutputs(workDir, base, converted.instructions, converted.report);
                plans = PlaywrightInstructionFileSchema.parse(await readJson(outputs.instructionFile)).testCases;
                report = ReportSchema.parse(await readJson(outputs.reportFile));
            }
            else {
                report = { contractVersion: 4, cases: [] };
            }
        }
        else {
            pipeline = PipelineInputSchema.parse(await readJson(path.resolve(existing.pipeline)));
            plans = PlaywrightInstructionFileSchema.parse(await readJson(path.resolve(existing.instructions))).testCases;
            report = ReportSchema.parse(await readJson(path.resolve(existing.report)));
        }
        return await finish(prepared, pipeline, plans, report, dir, snapshot, base, sourceSha256, progress, env, input.validation, evidenceSecrets, protectedCaseIds);
    } finally {
        await fs.rm(staging, { recursive: true, force: true });
    }
}
