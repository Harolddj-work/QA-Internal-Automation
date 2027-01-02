import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { createHash } from "node:crypto";
import { z } from "zod";
import { PipelineInputSchema, PlaywrightInstructionFileSchema } from "../conversion/schemas/instruction.schema.js";
import type { DynamicProjectCase } from "../conversion/utils/project-context.js";
import { parseTestData } from "../conversion/utils/explicit.grammar.js";
import { processWorkbook } from "../pipeline/processWorkbook.ts";
import { applyResults, embedScreenshots, maskWorkbookEvidence, prepareWorkbook, saveWorkbook, workbookEvidenceSecrets, type PreparedWorkbook } from "../excel-update/update.js";
import { runBrowserCases, optionsFromEnv, type InstructionCase } from "../execution/runner.js";
import { MAX_RECORDED_ATTEMPTS, RECORDED_ATTEMPT_NUMBERS } from "../execution/attempt-policy.js";
import { alreadyPassed, blocked, indexBySource, sourceKey, type CaseResult } from "../execution/results.js";
import { evaluateEvidenceCoverage, redactEvidenceValue, resolveTargetMetadata } from "../execution/evidence.ts";
import { screenshotMaskCategories } from "../execution/screenshots.js";
import { writeWorkflowProgress } from "./progress.js";
import {
    outcomeLabels,
    qaOutcome,
    type EffectiveRunConfigSnapshot,
    type HandoverPlatformEvidence,
    type NluCaptureSourceConfig,
    type ProjectQaPolicy,
    type QaCaseContent,
} from "../qa/contracts.ts";
import { analyzeConversationCase, resolveAvailableNluSourcesForUrl } from "../qa/case-analyzer.ts";
import { classifyCaseFailureDeterministically } from "../qa/failure-classifier.ts";
import { resolveBrowserConversation } from "../qa/conversation-fields.ts";
import type { IntentAlignmentEvaluator } from "../qa/intent-alignment.ts";
import type { SemanticEvaluator } from "../qa/matching.ts";
import type { EnvironmentLogin } from "../qa/project-environment.ts";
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
async function finish(prepared: PreparedWorkbook, pipeline: Pipeline, plans: InstructionCase[], report: Report, dir: string, snapshot: string, base: string, sourceSha256: string, progress: (message: string) => void, env: NodeJS.ProcessEnv, validation: WorkflowInput["validation"], evidenceSecrets: readonly string[], signal?: AbortSignal) {
    validateHandoff(prepared, pipeline, plans, report); // No browser actions before all row checks pass.
    const reportMap = indexBySource(report.cases);
    const screenshotDirectory = path.join(dir, "screenshots");
    await fs.mkdir(screenshotDirectory, { mode: 0o700 });
    const ticketSubmissionCases = new Map<string, string>();
    const instagramSendCases = new Map<string, string>();
    for (const item of prepared.cases) {
        const testData = parseTestData(item.testData);
        const submission = testData.find(({ key }) => key.toLowerCase() === "submission case");
        if (submission) ticketSubmissionCases.set(sourceKey(item), submission.value);
        const instagramSend = testData.find(({ key }) => /^instagram\s+send\s+case$/i.test(key));
        if (instagramSend) instagramSendCases.set(sourceKey(item), instagramSend.value);
    }
    const selectedCaseIds = new Set(prepared.cases.map(item => item.testCaseId.trim().toLowerCase()));
    const runnerOptions = { ...optionsFromEnv(env), screenshotDirectory, ticketSubmissionCases, instagramSendCases, selectedCaseIds, ...validation, evidenceSecrets, ...(signal ? { signal } : {}) };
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
    signal?.throwIfAborted();
    const runMap = indexBySource(executed);
    const runMetadata = resolveTargetMetadata(env, [...runnerOptions.origins][0] ?? null);
    const results: CaseResult[] = prepared.cases.map(c => {
        const key = sourceKey(c);
        const caseCfg = validation?.caseValidation.get(c.testCaseId);
        const withBlockedApiGuardrail = (res: CaseResult, guardrailReason: string): CaseResult => {
            if (!caseCfg?.apiValidation?.enabled || res.apiValidation) return res;
            return {
                ...res,
                apiValidation: {
                    enabled: true,
                    beta: true,
                    status: "SKIPPED",
                    ticketId: null,
                    ticketSource: null,
                    authMode: "none",
                    subdomain: caseCfg.apiValidation.subdomain ?? null,
                    summary: `Skipped: ${guardrailReason}`,
                    guardrailReason,
                    checks: [],
                    checkedAt: new Date().toISOString(),
                },
            };
        };
        const skipReason = caseCfg?.skipReason;
        if (skipReason) return withBlockedApiGuardrail(blocked(c, "NOT_SELECTED", `Skipped: ${skipReason}`), "Case was skipped.");
        if (c.classification === "SKIPPED_ALREADY_PASSED")
            return withBlockedApiGuardrail(alreadyPassed(c), "Case was already marked passed.");
        const blockedContext = {
            expectedOutput: caseCfg?.expected ?? c.expectedOutput ?? null,
            metadata: runMetadata,
        };
        if (c.classification === "NEEDS_MANUAL_REVIEW")
            return withBlockedApiGuardrail(blocked(c, "PIPELINE_BLOCKED", c.issues.map(i => i.message).join(" | ") || "Manual review required by data pipeline.", blockedContext), "UI test was blocked before execution.");
        const result = runMap.get(key);
        if (result)
            return result;
        const entry = reportMap.get(key);
        if (entry)
            return withBlockedApiGuardrail(blocked(c, "CONVERSION_BLOCKED", `${entry.status}: ${[...(entry.issues ?? []), ...(entry.clarificationQuestions ?? [])].filter(Boolean).join(" | ") || "Resolve conversion blockers before execution."}`, blockedContext), "UI test conversion required clarification before execution.");
        return withBlockedApiGuardrail(blocked(c, "NOT_SELECTED", "Case was not selected for this conversion run. Reconvert without --limit to include it."), "Case was not selected.");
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
    const evidenceCoverage = evaluateEvidenceCoverage(results);
    const classifiableOutcomes = new Set(["FAIL", "ERROR", "FLAKY", "BLOCKED"]);
    const classifiedResults: CaseResult[] = results.map(row => {
        if (row.autoFailureClassification || !classifiableOutcomes.has(qaOutcome(row))) {
            return row;
        }
        try {
            const autoFailureClassification = classifyCaseFailureDeterministically(row, {
                sensitiveValues: evidenceSecrets,
            });
            return autoFailureClassification ? { ...row, autoFailureClassification } : row;
        } catch {
            return row;
        }
    });
    await writeJson(resultPath, { version: 1, contract: "qa-execution-results-v1", sourceSha256, generatedAt: new Date().toISOString(), environment: runMetadata, evidenceCoverage, counts, alreadyPassed: classifiedResults.filter(c => c.disposition === "ALREADY_PASSED").length, cases: classifiedResults });
    applyResults(
        prepared,
        results,
        validation
            ? row => (row.passedAfterRetry === true ? "Passed after retry" : outcomeLabels[qaOutcome(row)])
            : undefined,
    );
    await embedScreenshots(prepared, results, screenshotDirectory);
    signal?.throwIfAborted();
    maskWorkbookEvidence(prepared, evidenceSecrets);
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
const AttemptFailureLogSchema = z.object({ attempt: z.literal(RECORDED_ATTEMPT_NUMBERS), status: z.enum(["FAIL", "ERROR"]), reason: z.string().min(1), transient: z.boolean() });
const ScreenshotSchema = z.object({ attempt: z.literal(RECORDED_ATTEMPT_NUMBERS), status: z.enum(["PASS", "FAIL", "ERROR"]), filename: z.string().min(1), sha256: z.string().regex(/^[a-f0-9]{64}$/), maskedCategories: z.array(z.enum(screenshotMaskCategories)).optional() });
const ApiValidationCheckSchema = z.object({ key: z.string().min(1), label: z.string().min(1), expected: z.string(), observed: z.string(), passed: z.boolean(), detail: z.string() });
const ApiValidationResultSchema = z.object({ enabled: z.literal(true), beta: z.literal(true), status: z.enum(["PASSED", "FAILED", "SKIPPED"]), ticketId: z.string().nullable(), ticketSource: z.enum(["network_response", "page_url", "page_dom", "api_correlation", "test_data"]).nullable().optional(), authMode: z.enum(["oauth", "account_session", "none"]).optional(), subdomain: z.string().nullable().optional(), summary: z.string(), guardrailReason: z.string().optional(), checks: z.array(ApiValidationCheckSchema), checkedAt: z.string() });
const WritebackSchema = z.object({ version: z.literal(1), contract: z.literal("qa-execution-results-v1"), sourceSha256: z.string().regex(/^[a-f0-9]{64}$/), cases: z.array(z.object({ testCaseId: z.string().min(1), sourceSheet: z.string().min(1), sourceRow: z.number().int().positive(), status: z.enum(["PASS", "FAIL", "FLAKY", "CANNOT RUN"]), passedAfterRetry: z.boolean().optional(), retryCount: z.number().int().nonnegative().optional(), attemptFailureReasons: z.array(AttemptFailureLogSchema).optional(), apiValidation: ApiValidationResultSchema.optional(), disposition: z.enum(["EXECUTED", "PREFLIGHT_BLOCKED", "CONVERSION_BLOCKED", "PIPELINE_BLOCKED", "NOT_SELECTED", "ALREADY_PASSED"]), actualResult: z.string(), remarks: z.string(), screenshots: z.array(ScreenshotSchema).max(MAX_RECORDED_ATTEMPTS).optional(), screenshotWarnings: z.array(z.string()).optional() })) });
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
    maskWorkbookEvidence(prepared, workbookEvidenceSecrets(prepared));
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
    evidenceSecrets?: readonly string[];
    signal?: AbortSignal;
    env?: NodeJS.ProcessEnv;
    projectContextCases?: readonly DynamicProjectCase[];
    connectedZendeskSite?: string | null;
    validation?: {
        dependencyScope?: import("../execution/dependency-run.ts").DependencyScope;
        asyncAdapters?: import("../execution/async-verification-runner.ts").AsyncAdapterRegistry | undefined;
        caseValidation: ReadonlyMap<string, QaCaseContent>;
        caseSnapshots?: ReadonlyMap<string, EffectiveRunConfigSnapshot> | undefined;
        projectPolicy?: ProjectQaPolicy | undefined;
        semantic?: SemanticEvaluator;
        intentAlignmentEvaluator?: IntentAlignmentEvaluator | undefined;
        nluCaptureSources?: readonly NluCaptureSourceConfig[] | undefined;
        now?: (() => Date) | undefined;
        handoverEvidence?: HandoverPlatformEvidence | undefined;
        signal?: AbortSignal;
        environmentLogin?: EnvironmentLogin;
        managedEnvironment?: boolean;
        conversationOrigins?: ReadonlySet<string>;
    };
}

export async function runWorkflow(input: WorkflowInput) {
    const { original, env = process.env } = input;
    (input.signal ?? input.validation?.signal)?.throwIfAborted();
    if (path.extname(original).toLowerCase() !== ".xlsx")
        throw new Error("Only .xlsx workbooks are supported.");
    const root = path.resolve(input.outputDir ?? "artifacts/workflow");
    await fs.mkdir(root, { recursive: true });
    const dir = await fs.mkdtemp(path.join(root, "run-"));
    const base = path.basename(original, path.extname(original));
    const staging = await fs.mkdtemp(path.join(os.tmpdir(), "qa-workflow-input-"));
    try {
        const stagedSnapshot = path.join(staging, `${base}.original.xlsx`);
        await fs.copyFile(path.resolve(original), stagedSnapshot, fs.constants.COPYFILE_EXCL);
        const prepared = await prepareWorkbook(stagedSnapshot);
        const evidenceSecrets = [...new Set([
            ...(input.evidenceSecrets ?? []), ...workbookEvidenceSecrets(prepared), env.QA_ZENDESK_OAUTH_TOKEN?.trim() ?? "",
        ].filter(value => value.length > 0))];
        const workDir = evidenceSecrets.length ? staging : dir;
        const snapshot = path.join(workDir, path.basename(stagedSnapshot));
        if (workDir === dir) await fs.copyFile(stagedSnapshot, snapshot, fs.constants.COPYFILE_EXCL);
        return await runPreparedWorkflow(input, prepared, env, dir, workDir, snapshot, base, evidenceSecrets);
    } finally {
        await fs.rm(staging, { recursive: true, force: true });
    }
}

async function runPreparedWorkflow(
    input: WorkflowInput, prepared: PreparedWorkbook, env: NodeJS.ProcessEnv, dir: string, workDir: string,
    snapshot: string, base: string, evidenceSecrets: readonly string[],
) {
    const { existing } = input;
    const signal = input.signal ?? input.validation?.signal;
    signal?.throwIfAborted();
    const progress = (message: string) => input.progress?.(redactEvidenceValue(message, evidenceSecrets));
    const sourceSha256 = await hash(snapshot);
    progress(`Run directory: ${dir}`);
    const interactionDirectory = env.QA_INTERACTION_DIR?.trim() || undefined;
    await writeWorkflowProgress(interactionDirectory, {
        phase: "pipeline",
        phaseLabel: "Workbook Pipeline",
        detail: "Reading and normalizing Excel workbook...",
        percent: 8,
    });
    let pipeline: Pipeline;
    let plans: InstructionCase[] = [];
    let report: Report;
    let validation = input.validation;
    if (!existing) {
        const summary = await processWorkbook(snapshot, path.join(workDir, `${base}.pipeline.xlsx`));
        await writeJson(path.join(workDir, `${base}.pipeline.json`), summary);
        pipeline = PipelineInputSchema.parse(summary);
        const chatErrors = new Map<string, string>();
        if (validation) {
            const caseValidation = new Map(validation.caseValidation);
            for (const [id, content] of caseValidation) {
                if (content.skipReason?.trim()) continue;
                try {
                    const frozen = validation.caseSnapshots?.get(id)?.effectiveConversation;
                    if (frozen) {
                        if (frozen.url.startsWith("{{BASE_URL}}")) {
                            throw new Error("Select a project environment to resolve the Chat URL.");
                        }
                        caseValidation.set(id, { ...content, conversation: frozen });
                        continue;
                    }
                    const conversation = resolveBrowserConversation(content, env.QA_CHAT_SELECTORS_BY_ORIGIN);
                    if (conversation?.url.startsWith("{{BASE_URL}}")) {
                        throw new Error("Select a project environment to resolve the Chat URL.");
                    }
                    if (conversation) {
                        const analysis = analyzeConversationCase({
                            content,
                            conversation,
                            projectPolicy: validation.projectPolicy,
                            availableNluSources: resolveAvailableNluSourcesForUrl(
                                conversation.url,
                                env.QA_NLU_CAPTURE_SOURCES,
                                validation.projectPolicy,
                            ),
                        });
                        caseValidation.set(id, {
                            ...content,
                            conversation: analysis.effectiveConversation ?? conversation,
                        });
                    }
                } catch (error) {
                    if (!(error instanceof Error)) throw error;
                    chatErrors.set(id, error.message);
                }
            }
            validation = { ...validation, caseValidation };
        }
        const conversionInput = { ...summary, cases: summary.cases.filter(item => {
            const content = validation?.caseValidation.get(item.testCaseId);
            return !content?.skipReason && !content?.conversation && !chatErrors.has(item.testCaseId);
        }) };
        const readyCount = conversionInput.cases.filter(c => c.classification === "READY_FOR_PLANNING").length;
        if (readyCount > 0) {
            await writeWorkflowProgress(interactionDirectory, {
                phase: "conversion",
                phaseLabel: "Instruction Conversion",
                detail: `Converting ${readyCount} test case${readyCount === 1 ? "" : "s"} into Playwright instructions...`,
                percent: 18,
                totalCases: readyCount,
            });
            const { convertPipelineData } = await import("../conversion/processors/conversion.processor.ts");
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
                        detail: redactEvidenceValue(message, evidenceSecrets),
                        percent: pct,
                        currentCaseIndex: current,
                        totalCases: total,
                        currentTestCaseId: redactEvidenceValue(match[3] ?? "", evidenceSecrets),
                    });
                }
            }, undefined, undefined, {
                ...(signal ? { signal } : {}),
                env,
                ...(input.projectContextCases ? { projectContextCases: input.projectContextCases } : {}),
                ...(input.connectedZendeskSite !== undefined ? { connectedZendeskSite: input.connectedZendeskSite } : {}),
                caseValidation: validation?.caseValidation,
            });
            const outputs = await writeConversionOutputs(workDir, base, converted.instructions, converted.report);
            plans = PlaywrightInstructionFileSchema.parse(await readJson(outputs.instructionFile)).testCases;
            report = ReportSchema.parse(await readJson(outputs.reportFile));
        }
        else {
            report = { contractVersion: 4, cases: [] };
        }
        for (const row of pipeline.cases) {
            if (row.classification !== "READY_FOR_PLANNING") continue;
            const { sourceSheet, sourceRow, testCaseId } = row;
            const error = chatErrors.get(testCaseId);
            if (error) {
                report.cases.push({ sourceSheet, sourceRow, testCaseId, status: "NEEDS_CLARIFICATION", issues: [error] });
                continue;
            }
            const content = validation?.caseValidation.get(testCaseId);
            if (!content?.conversation || content.skipReason) continue;
            const sourceTestSteps = row.testSteps ?? "";
            plans.push({
                sourceSheet, sourceRow, testCaseId, sourceTestSteps,
                scenario: row.testScenario ?? null, preCondition: row.preCondition ?? null,
                channel: row.channel ?? null, actorRole: row.actorRole ?? null,
                status: "READY", executionProfile: { mode: "browser", conversationTransport: null },
                actions: [{ type: "navigate", url: content.conversation.url, description: "Open the chat page", sourceStep: sourceTestSteps, mappingSource: "DETERMINISTIC" }],
                assertions: [], verificationRequirements: [], unmappableSteps: [], clarificationQuestions: [], notes: [],
                defaultAssertionApplied: false, requiredAdapters: ["playwright"],
            });
            report.cases.push({ sourceSheet, sourceRow, testCaseId, status: "READY" });
        }
    }
    else {
        pipeline = PipelineInputSchema.parse(await readJson(path.resolve(existing.pipeline)));
        plans = PlaywrightInstructionFileSchema.parse(await readJson(path.resolve(existing.instructions))).testCases;
        report = ReportSchema.parse(await readJson(path.resolve(existing.report)));
    }
    signal?.throwIfAborted();
    return finish(prepared, pipeline, plans, report, dir, snapshot, base, sourceSha256, progress, env, validation, evidenceSecrets, signal);
}
