import { capturePage, saveScreenshot, retainScreenshots } from "./screenshots.js";
import { ATTEMPT_NUMBERS, MAX_ATTEMPTS, type AttemptNumber } from "./attempt-policy.js";
import type { Browser, BrowserContext, Page } from "playwright";
import type { z } from "zod";
import type { InstructionCaseSchema } from "../conversion/schemas/instruction.schema.js";
import { assertApprovedUrl, BROWSER_ACTIONS, BROWSER_ASSERTIONS, runAction, runAssertion, RENDERED_MESSAGE_VERSION } from "./browser.js";
import { blocked, identity, summarize, type AttemptResult, type CaseResult } from "./results.js";
export type InstructionCase = z.infer<typeof InstructionCaseSchema>;
export interface RunnerOptions {
    origins: ReadonlySet<string>;
    timeout: number;
    assertionTimeout: number;
    headless: boolean;
    storageState?: string;
    captureText: boolean;
    allowRepeat: boolean;
    screenshotDirectory?: string;
}
export function optionsFromEnv(env: NodeJS.ProcessEnv = process.env): RunnerOptions {
    const origins = new Set((env.QA_ALLOWED_ORIGINS ?? "").split(",").map(s => s.trim()).filter(Boolean).map(s => {
        const u = new URL(s);
        if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password || u.pathname !== "/" || u.search || u.hash)
            throw new Error("QA_ALLOWED_ORIGINS must contain HTTP(S) origins only.");
        return u.origin;
    }));
    const timeout = (name: string, fallback: number) => {
        const v = Number(env[name] ?? fallback); if (!Number.isInteger(v) || v < 100 || v > 120000)
            throw new Error(`${name} must be 100–120000 milliseconds.`); return v;
    };
    return { origins, timeout: timeout("QA_ACTION_TIMEOUT_MS", 15000), assertionTimeout: timeout("QA_ASSERTION_TIMEOUT_MS", 10000), headless: env.QA_HEADLESS !== "false", ...(env.QA_STORAGE_STATE ? { storageState: env.QA_STORAGE_STATE } : {}), captureText: env.QA_CAPTURE_OBSERVED_TEXT === "1", allowRepeat: env.QA_ALLOW_REPEAT === "1" };
}
export function preflight(item: InstructionCase, options: RunnerOptions): string | null {
    if (item.status !== "READY" || item.defaultAssertionApplied !== false || item.verificationRequirements.length || item.unmappableSteps.length || item.clarificationQuestions.length)
        return "Plan is not an unblocked READY instruction.";
    if (!item.actions.length || !item.assertions.length || item.actions.some(a => !a.sourceStep || !a.mappingSource) || item.assertions.some(a => !a.mappingSource))
        return "Missing executable actions, assertions or source provenance.";
    if (item.executionProfile.mode !== "browser" || item.executionProfile.conversationTransport !== null)
        return "Conversation/hybrid adapter is not implemented.";
    const unavailable = item.requiredAdapters.filter(a => a !== "playwright");
    if (unavailable.length)
        return `Required adapter(s) unavailable: ${unavailable.join(", ")}.`;
    if (!item.requiredAdapters.includes("playwright") || item.actions.some(a => !BROWSER_ACTIONS.has(a.type)) || item.assertions.some(a => !BROWSER_ASSERTIONS.has(a.type)))
        return "Plan requires an unavailable or undeclared execution capability.";
    if (!options.allowRepeat)
        return "Set QA_ALLOW_REPEAT=1 only after authorizing up to three retries in a test environment.";
    if (!options.origins.size)
        return "No approved browser origins configured (QA_ALLOWED_ORIGINS).";
    if (item.actions[0]?.type !== "navigate")
        return "A fresh browser context requires an explicit initial Navigate action; no URL is inferred from preconditions.";
    try {
        for (const action of item.actions)
            if (action.type === "navigate")
                assertApprovedUrl(action.url, options.origins);
    }
    catch {
        return "Invalid or unapproved navigation URL.";
    }
    return null;
}
// Error output is deliberately limited; raw Playwright logs may contain secrets and input values.
export function errorKind(error: unknown): string {
    const message = error instanceof Error ? error.message : "";
    if (message.startsWith(`${RENDERED_MESSAGE_VERSION}: `)) return message;
    if (/Multiple pages are not supported/i.test(message)) return "Multiple browser pages are not supported by the current adapter.";
    if (/strict mode violation|more than one element/i.test(message))
        return "Ambiguous locator (multiple matches).";
    if (/timeout|timed out/i.test(message))
        return "Operation timed out; review locator, page state or environment.";
    if (/outside the configured|unapproved|unauthorized/i.test(message))
        return "Navigation violated the approved-origin policy.";
    if (/target.*closed|browser.*closed|crash/i.test(message))
        return "Browser/page closed or crashed.";
    if (/net::|network/i.test(message))
        return "Browser network/navigation error.";
    return "Browser operation or setup failed; inspect locally in a secured development environment.";
}
export async function executeAttempt(browser: Browser, item: InstructionCase, attempt: AttemptNumber, options: RunnerOptions): Promise<AttemptResult> {
    const result: AttemptResult = { ...identity(item), attempt, startedAt: new Date().toISOString(), finishedAt: "", status: "ERROR", actions: [], assertions: [], runtime: {}, errors: [] };
    let context: BrowserContext | undefined;
    let page: Page | undefined;
    let blockedNavigation = false;
    let crashed = false;
    const checkPage = () => {
        if (!page || page.isClosed() || crashed)
            throw new Error("Browser page closed or crashed."); if (blockedNavigation)
            throw new Error("Unauthorized navigation."); if (context!.pages().length !== 1)
            throw new Error("Multiple pages are not supported by v4 browser adapter."); assertApprovedUrl(page.url(), options.origins);
    };
    try {
        context = await browser.newContext({ serviceWorkers: "block", ...(options.storageState ? { storageState: options.storageState } : {}) });
        await context.route("**/*", async (route) => {
            const request = route.request();
            if (request.isNavigationRequest()) {
                try {
                    assertApprovedUrl(request.url(), options.origins);
                }
                catch {
                    blockedNavigation = true;
                    await route.abort();
                    return;
                }
            }
            await route.fallback();
        });
        page = await context.newPage();
        page.on("crash", () => { crashed = true; });
        page.setDefaultTimeout(options.timeout);
        page.setDefaultNavigationTimeout(options.timeout);
        for (const [index, action] of item.actions.entries()) {
            try {
                await runAction(page, action, options.origins, options.timeout);
                checkPage();
                result.actions.push({ index, status: "PASS", detail: `Action ${index + 1} (${action.type}) completed.` });
            }
            catch (error) {
                result.actions.push({ index, status: "ERROR", detail: `Action ${index + 1} (${action.type}): ${errorKind(error)}` });
                throw error;
            }
        }
        for (const [index, assertion] of item.assertions.entries()) {
            try {
                checkPage();
                const outcome = await runAssertion(page, assertion, options.assertionTimeout, options.captureText);
                checkPage();
                result.assertions.push({ index, status: outcome.passed ? "PASS" : "FAIL", detail: `Assertion ${index + 1} (${assertion.type}): ${outcome.detail}`, evidence: outcome.detail });
            }
            catch (error) {
                result.assertions.push({ index, status: "ERROR", detail: `Assertion ${index + 1} (${assertion.type}): ${errorKind(error)}` });
                throw error;
            }
        }
        result.status = result.assertions.some(a => a.status === "FAIL") ? "FAIL" : "PASS";
    }
    catch (error) {
        result.status = "ERROR";
        result.errors.push(errorKind(error));
    }
    finally {
        let screenshot: Buffer | undefined;
        if (options.screenshotDirectory) {
            try {
                // Never capture an unapproved page or a closed/crashed browser.
                checkPage();
                screenshot = await capturePage(page!, options.timeout);
                checkPage();
            } catch {
                screenshot = undefined;
                result.screenshotIssue = "Screenshot unavailable: page invalid, closed, or capture failed.";
            }
        }
        if (context)
            try {
                await context.close();
            }
            catch {
                result.status = "ERROR";
                result.errors.push("Browser context cleanup failed.");
            }
        if (screenshot && options.screenshotDirectory) {
            try { result.screenshot = await saveScreenshot(options.screenshotDirectory, result, screenshot); }
            catch { result.screenshotIssue = "Screenshot could not be saved."; }
        }
        result.finishedAt = new Date().toISOString();
    }
    return result;
}
export async function runBrowserCases(items: readonly InstructionCase[], options: RunnerOptions, progress: (message: string) => void = () => { }): Promise<CaseResult[]> {
    const results: CaseResult[] = [];
    let browser: Browser | undefined;
    let launchFailed = false;
    try {
        for (const item of items) {
            const reason = preflight(item, options);
            if (reason) {
                results.push(blocked(item, "PREFLIGHT_BLOCKED", reason));
                continue;
            }
            if (browser && !browser.isConnected()) {
                await browser.close().catch(() => { });
                browser = undefined;
                launchFailed = false;
            }
            if (!browser && !launchFailed) {
                try {
                    const { chromium } = await import("playwright");

                    if (process.env.VERCEL === "1") {
                        const { default: serverlessChromium } =
                            await import("@sparticuz/chromium");

                        browser = await chromium.launch({
                            args: serverlessChromium.args,
                            executablePath: await serverlessChromium.executablePath(),
                            headless: true,
                            timeout: options.timeout
                        });
                    } else {
                        browser = await chromium.launch({
                            headless: options.headless,
                            timeout: options.timeout
                        });
                    }
                }
                catch {
                    launchFailed = true;
                }
            }
            if (!browser) {
                results.push(blocked(item, "PREFLIGHT_BLOCKED", "Chromium failed to launch. Install Playwright browsers and verify worker environment."));
                continue;
            }
            const attempts: AttemptResult[] = [];
            for (const n of ATTEMPT_NUMBERS) {
                progress(`${item.sourceSheet}:${item.sourceRow} attempt ${n}/${MAX_ATTEMPTS}`);
                const result = await executeAttempt(browser, item, n, options);
                attempts.push(result);
                if (result.status !== "FAIL")
                    break;
            }
            const summary = summarize(item, attempts);
            if (options.screenshotDirectory) await retainScreenshots(options.screenshotDirectory, summary);
            results.push(summary);
        }
    }
    finally {
        if (browser)
            await browser.close().catch(() => { progress("Browser shutdown warning; completed attempt results retained."); });
    }
    return results;
}
