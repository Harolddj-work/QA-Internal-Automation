import { dependencyScope } from "../execution/dependency-run.ts";
import { config as loadEnv } from "dotenv";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { DEFAULT_QA_THRESHOLDS, outcomeStatuses, qaOutcome, type AutoFailureClassification, type EffectiveRunConfigSnapshot, type OutcomeStatus, type QaCaseSnapshot, type QaThresholdConfig } from "./contracts.ts";
import { rehydrateRuntimeSnapshotConversation } from "./case-analyzer.ts";
import { classifyCaseFailureDeterministically } from "./failure-classifier.ts";
import { redactEvidenceValue } from "../execution/evidence.ts";
import { createIntentAlignmentEvaluator } from "./intent-alignment.ts";
import { openResponse } from "./sealed-response.ts";
import { createSemanticEvaluator } from "./semantic.ts";
import { safeParseQaThresholdConfig } from "./thresholds.ts";
import { applySocialSetup } from "./social-setup.js";
import { writeQaWorkbook } from "./workbook.ts";
import { runWorkflow } from "../workflow/workflow.ts";
import type { CaseResult } from "../execution/results.ts";
import type { TwoFactorChallenge } from "../execution/two-factor.ts";
import type { WorkflowProgressSnapshot } from "../workflow/progress.ts";
import { optionsFromEnv } from "../execution/runner.ts";
import { applyEnvironmentToSelection, ProjectEnvironmentError, projectEnvironmentRuntime, type RunEnvironment } from "./project-environment.ts";
import { readEnvironmentCredentials } from "./project-environment-credentials.ts";

loadEnv({
    path: ["../../.env", "../../../../.env.local", "../../../../.env"].map(relative => fileURLToPath(new URL(relative, import.meta.url))),
    quiet: true,
});

interface Job {
    runId: string;
    projectId: string;
    lease: string;
    selection: QaCaseSnapshot[];
    environment: RunEnvironment | null;
    environmentCredentials: string | null;
}

const bucket = "qa-workbench-results";
const excelMime = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const classifiableOutcomes = new Set<OutcomeStatus>(["FAIL", "ERROR", "FLAKY", "BLOCKED"]);

function scrubAutoFailureClassification(
    classification: AutoFailureClassification,
    scrub: (text: string) => string,
): AutoFailureClassification {
    return {
        ...classification,
        reason: scrub(classification.reason),
        evidenceRefs: classification.evidenceRefs.map(ref => scrub(ref)),
        ...(classification.aiFallbackReason !== undefined
            ? { aiFallbackReason: scrub(classification.aiFallbackReason) }
            : {}),
        ...(classification.selectionRule !== undefined
            ? { selectionRule: scrub(classification.selectionRule) }
            : {}),
        ...(classification.attemptClassifications !== undefined
            ? {
                attemptClassifications: classification.attemptClassifications.map(entry => ({
                    ...entry,
                    reason: scrub(entry.reason),
                    evidenceRefs: entry.evidenceRefs.map(ref => scrub(ref)),
                })),
            }
            : {}),
    };
}

async function optionalJson<T>(filename: string): Promise<T | null> {
    try {
        return JSON.parse(await fs.readFile(filename, "utf8")) as T;
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
        throw error;
    }
}

async function syncInteraction(db: SupabaseClient, job: Job, directory: string, secret: string, publish: boolean): Promise<void> {
    const challenge = await optionalJson<TwoFactorChallenge>(path.join(directory, "challenge.json"));
    const progress = await optionalJson<WorkflowProgressSnapshot>(path.join(directory, "progress.json"));
    if (publish) {
        const current = challenge && Date.parse(challenge.expiresAt) > Date.now() ? {
            challengeId: challenge.challengeId, testCaseId: challenge.testCaseId, attempt: challenge.attempt, expiresAt: challenge.expiresAt,
        } : null;
        const { data, error } = await db.rpc("qa_sync_job", {
            job: job.runId, token: job.lease, next_progress: progress, next_challenge: current,
        });
        if (error || data !== true) throw new Error("Worker lease unavailable.");
    }
    if (!challenge || Date.parse(challenge.expiresAt) <= Date.now()) return;
    const { data, error } = await db.rpc("qa_take_response", { job: job.runId, token: job.lease, challenge_key: challenge.challengeId });
    if (error) throw new Error("Unable to read verification response.");
    if (data) {
        const payload = openResponse(data, secret, `${job.runId}:${challenge.challengeId}`);
        const filename = path.join(directory, "response.json");
        await fs.writeFile(`${filename}.tmp`, payload, { mode: 0o600 });
        await fs.rename(`${filename}.tmp`, filename);
    }
}

async function executeJob(db: SupabaseClient, job: Job, secret: string): Promise<void> {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "qa-queue-"));
    const controller = new AbortController();
    const interaction = path.join(root, "interaction");
    const artifactPrefix = `${job.runId}/${job.lease}`;
    const uploaded: string[] = [];
    let applied = false;
    let stage = "prepare the queued workbook";
    let heartbeat: Promise<void> | undefined;
    let lastSync = 0;
    const sync = () => {
        if (heartbeat) return;
        const publish = Date.now() - lastSync > 2500;
        heartbeat = syncInteraction(db, job, interaction, secret, publish).then(() => {
            if (publish) lastSync = Date.now();
        }).catch(() => {
            return db.from("execution_runs").select("status").eq("id", job.runId).maybeSingle().then(({ data }) => {
                if (data?.status === "CANCELLED") controller.abort(new Error("Run cancelled."));
                else if (!lastSync || Date.now() - lastSync > 45_000) controller.abort();
            });
        }).finally(() => { heartbeat = undefined; });
    };
    const timer = setInterval(sync, 800);
    try {
        await fs.mkdir(interaction, { mode: 0o700 });
        sync();
        const source = path.join(root, "qa-cases.xlsx");
        const credentials = job.environment ? readEnvironmentCredentials(job.environmentCredentials, secret, job.projectId, job.environment) : {};
        const selection = job.environment ? applyEnvironmentToSelection(job.selection, job.environment, credentials.login?.originalUsername)
            : job.selection.map(item => ({ ...item, content: applySocialSetup(item.content) }));
        const runtime = job.environment ? projectEnvironmentRuntime(job.environment, credentials, process.env, selection) : process.env;
        await writeQaWorkbook(source, selection);
        process.env.QA_USAGE_PROJECT_ID = job.projectId;
        process.env.QA_USAGE_ACTIVITY = "Automation planning";
        let thresholds: QaThresholdConfig = { ...DEFAULT_QA_THRESHOLDS };
        try {
            const { data: projectRow } = await db
                .from("projects")
                .select("qa_thresholds")
                .eq("id", job.projectId)
                .maybeSingle();
            if (projectRow && "qa_thresholds" in projectRow && projectRow.qa_thresholds) {
                thresholds = safeParseQaThresholdConfig(projectRow.qa_thresholds);
            }
        } catch {
            // Fall back to default thresholds if AIV-06 migration has not been applied yet.
        }
        const semantic = createSemanticEvaluator(process.env, thresholds);
        const intentAlignmentEvaluator = createIntentAlignmentEvaluator({ env: runtime });
        const caseSnapshots = new Map<string, EffectiveRunConfigSnapshot>();
        for (const item of selection) {
            if (item.effectiveConfigSnapshot) {
                const existingSnapshot = item.effectiveConfigSnapshot;
                if (existingSnapshot.effectiveConversation) {
                    const rehydratedConversation = rehydrateRuntimeSnapshotConversation(
                        existingSnapshot.effectiveConversation,
                        item.content,
                        runtime.QA_CHAT_SELECTORS_BY_ORIGIN,
                    );
                    caseSnapshots.set(item.key, {
                        ...existingSnapshot,
                        effectiveConversation: rehydratedConversation,
                    });
                } else {
                    caseSnapshots.set(item.key, existingSnapshot);
                }
            }
        }
        stage = "execute the selected test cases";
        const output = await runWorkflow({
            original: source, outputDir: root,
            env: { ...runtime, QA_INTERACTION_DIR: interaction, QA_2FA_TIMEOUT_MS: "120000", QA_CAPTURE_OBSERVED_TEXT: "0" },
            validation: {
                dependencyScope: dependencyScope(job.projectId, job.environment?.id ?? null, job.runId, job.selection),
                caseValidation: new Map(selection.map(item => [item.key, item.content])), signal: controller.signal,
                ...(caseSnapshots.size > 0 ? { caseSnapshots } : {}),
                ...(job.environment ? { managedEnvironment: true } : {}),
                ...(semantic ? { semantic } : {}),
                intentAlignmentEvaluator,
                ...(credentials.login ? { environmentLogin: credentials.login } : {}),
            },
        });
        controller.signal.throwIfAborted();
        stage = "save execution results and evidence";
        const result = JSON.parse(await fs.readFile(output.executionResults, "utf8")) as {
            generatedAt: string;
            environment?: unknown;
            evidenceCoverage?: unknown;
            cases: CaseResult[];
        };
        const sensitiveValues = [
            credentials.login?.password ?? "",
            credentials.login?.username ?? "",
            credentials.oauthToken ?? "",
        ].filter((value): value is string => value.length > 0);
        const scrub = (text: string) => redactEvidenceValue(text, sensitiveValues);
        const sourceByKey = new Map(job.selection.map(item => [item.key, item]));
        const cases = result.cases.map(row => {
            const item = sourceByKey.get(row.testCaseId);
            if (!item) throw new Error("Result has no case version.");
            const outcome = qaOutcome(row);
            const failureEvidence = row.failureEvidence
                ? { ...row.failureEvidence, runId: job.runId }
                : undefined;
            let rawAutoClassification: AutoFailureClassification | null =
                row.autoFailureClassification ?? null;
            if (!rawAutoClassification && classifiableOutcomes.has(outcome)) {
                try {
                    rawAutoClassification =
                        classifyCaseFailureDeterministically(row, {
                            sensitiveValues,
                        }) ?? null;
                } catch {
                    rawAutoClassification = null;
                }
            }
            const autoFailureClassification = rawAutoClassification
                ? scrubAutoFailureClassification(rawAutoClassification, scrub)
                : undefined;
            return {
                ...row,
                ...(failureEvidence ? { failureEvidence } : {}),
                ...(autoFailureClassification ? { autoFailureClassification } : {}),
                status: outcome,
                caseId: item.caseId,
                key: item.key,
                version: item.version,
                title: item.content.title,
            };
        });
        if (cases.length !== job.selection.length || new Set(cases.map(item => item.caseId)).size !== cases.length) throw new Error("Result rows do not match the case selection.");
        const counts = Object.fromEntries(outcomeStatuses.map(status => [status, cases.filter(item => item.status === status).length]));
        const upload = async (name: string, file: string, contentType: string) => {
            controller.signal.throwIfAborted();
            const objectKey = `${artifactPrefix}/${name}`;
            const { error } = await db.storage.from(bucket).upload(objectKey, await fs.readFile(file), { contentType, upsert: false });
            if (error) throw new Error("Unable to store QA evidence.");
            uploaded.push(objectKey);
        };
        await upload("results.xlsx", output.outputWorkbook, excelMime);
        for (const row of cases) {
            for (const shot of row.screenshots ?? []) {
                await upload(shot.filename, path.join(path.dirname(output.executionResults), "screenshots", shot.filename), "image/png");
            }
        }
        controller.signal.throwIfAborted();
        const { error, data } = await db.rpc("qa_finish_job", { job: job.runId, token: job.lease,
            outcome: {
                counts,
                cases,
                generatedAt: result.generatedAt,
                thresholds,
                ...(result.environment ? { environment: result.environment } : {}),
                ...(result.evidenceCoverage ? { evidenceCoverage: result.evidenceCoverage } : {}),
            }, artifact: artifactPrefix,
        });
        if (error || data !== true) throw new Error("Unable to commit QA results.");
        applied = true;
    } catch (error) {
        // A network failure may occur after the commit. Confirm ownership before removing artifacts.
        const problem = error instanceof ProjectEnvironmentError ? error.message : `The worker could not ${stage}.`;
        const response = await db.rpc("qa_finish_job", { job: job.runId, token: job.lease, outcome: null, artifact: null, problem });
        if (uploaded.length) {
            const run = await db.from("execution_runs").select("status").eq("id", job.runId).maybeSingle();
            if ((!response.error && response.data === true) || run.data?.status === "CANCELLED") {
                await db.storage.from(bucket).remove(uploaded);
            }
        }
    } finally {
        clearInterval(timer);
        await heartbeat;
        if (!applied) console.error(`QA run ${job.runId} did not confirm completion.`);
        await fs.rm(root, { recursive: true, force: true });
    }
}

async function main(): Promise<void> {
    const { NEXT_PUBLIC_SUPABASE_URL: url, SUPABASE_SECRET_KEY: secret } = process.env;
    if (!url || !secret) throw new Error("Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY in the worker environment or root .env.local.");
    const options = optionsFromEnv();
    if (!options.origins.size) throw new Error("Set QA_ALLOWED_ORIGINS to the approved test origins.");
    if (!options.allowRepeat) throw new Error("Set QA_ALLOW_REPEAT=1 after authorizing test retries.");
    const db = createClient(url, secret, { auth: { persistSession: false, autoRefreshToken: false } });
    if (process.argv.includes("--check")) {
        const { chromium } = await import("playwright");
        await fs.access(chromium.executablePath()).catch(() => {
            throw new Error("Install the Playwright Chromium browser on this worker host.");
        });
        const { error } = await db.from("qa_jobs").select("run_id", { head: true }).limit(1);
        if (error) throw new Error(`Cannot reach the Supabase queue (${error.code || "connection error"}). Check the worker connection and the QA migration.`);
        console.info("QA worker configuration, Chromium, and Supabase queue connection verified.");
        return;
    }
    console.info("QA queue worker ready.");
    let stopping = false;
    for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => { stopping = true; });
    while (!stopping) {
        const { data, error } = await db.rpc("qa_claim_project_job", { include_environments: true });
        if (error) console.error(`Unable to claim a QA job (${error.code}).`);
        if (data && !error) await executeJob(db, data as Job, secret);
        else await delay(error ? 5000 : 2000);
    }
}

main().catch(error => { console.error(error instanceof Error ? error.message : "QA worker startup failed."); process.exitCode = 1; });
