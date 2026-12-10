import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import type { Page } from "playwright";
import { isAttemptNumber, type AttemptNumber } from "./attempt-policy.ts";
import { sourceKey, type AttemptResult, type CaseResult, type SourceIdentity, type StepStatus } from "./results.ts";

export interface ScreenshotEvidence {
    attempt: AttemptNumber;
    status: StepStatus;
    filename: string;
    sha256: string;
}
const digest = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");
const slug = (value: string) => value.replace(/[^a-zA-Z0-9_-]+/g, "_").slice(0, 45) || "case";
export function screenshotFilename(item: SourceIdentity, attempt: AttemptNumber, status: StepStatus): string {
    return `${slug(item.testCaseId)}--${slug(item.sourceSheet)}--row${item.sourceRow}--${digest(sourceKey(item)).slice(0, 16)}--attempt${attempt}--${status}.png`;
}
export async function capturePage(page: Page, timeout: number): Promise<Buffer> {
    // Capture the real viewport, not an artificial success page. Mask common credential inputs.
    return page.screenshot({ type: "png", fullPage: false, timeout: Math.min(timeout, 10000), caret: "hide", mask: [page.locator('input[type="password"], input[autocomplete="one-time-code"], input[name*="otp" i], input[name*="token" i], input[name*="secret" i], input[name*="password" i]')] });
}
export async function saveScreenshot(directory: string, attempt: AttemptResult, bytes: Buffer): Promise<ScreenshotEvidence> {
    const filename = screenshotFilename(attempt, attempt.attempt, attempt.status);
    await fs.writeFile(path.join(directory, filename), bytes, { flag: "wx", mode: 0o600 });
    return { attempt: attempt.attempt, status: attempt.status, filename, sha256: digest(bytes) };
}
export async function retainScreenshots(directory: string, result: CaseResult, keepAttempts = false): Promise<void> {
    const captured = result.attempts.flatMap(a => a.screenshot ? [a.screenshot] : []);
    const warnings = result.attempts.flatMap(a => a.screenshotIssue ? [`Attempt ${a.attempt}: ${a.screenshotIssue}`] : []);
    const preferred = result.status === "CANNOT RUN" ? captured.filter(s => s.status === "ERROR").at(-1) ?? captured.at(-1) : captured.at(-1);
    const retained = keepAttempts || result.status === "FLAKY" ? captured : preferred ? [preferred] : [];
    for (const screenshot of captured) {
        if (retained.includes(screenshot)) continue;
        // Do not leave silently dangling references or pretend cleanup succeeded.
        await fs.rm(path.join(directory, screenshot.filename), { force: true });
        const attempt = result.attempts.find(a => a.attempt === screenshot.attempt)!;
        delete attempt.screenshot;
        attempt.screenshotIssue = "Redundant screenshot deleted by retention policy.";
    }
    result.screenshots = retained;
    if (result.status === "CANNOT RUN" && preferred && preferred.status !== "ERROR") warnings.push("Error screenshot unavailable; retained earlier attempt evidence instead.");
    if (warnings.length) {
        result.screenshotWarnings = warnings;
        result.remarks = [result.remarks, `Screenshot evidence: ${warnings.join(" | ")}`].filter(Boolean).join(" | ");
    }
}
export function pngDimensions(bytes: Buffer): { width: number; height: number } {
    if (bytes.length < 33 || bytes.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a" || bytes.toString("ascii", 12, 16) !== "IHDR") throw new Error("Screenshot is not a PNG.");
    const width = bytes.readUInt32BE(16), height = bytes.readUInt32BE(20);
    if (!width || !height || width > 20000 || height > 20000) throw new Error("Invalid screenshot dimensions.");
    return { width, height };
}
export async function readScreenshot(directory: string, item: SourceIdentity, evidence: ScreenshotEvidence): Promise<Buffer> {
    if (!isAttemptNumber(evidence.attempt) || !["PASS", "FAIL", "ERROR"].includes(evidence.status) || evidence.filename !== screenshotFilename(item, evidence.attempt, evidence.status)) throw new Error("Screenshot filename/source identity mismatch.");
    // Only accept generated names, ordinary files, and the original captured bytes.
    const file = path.join(directory, evidence.filename);
    if (!(await fs.lstat(directory)).isDirectory()) throw new Error("Invalid screenshot directory.");
    const stat = await fs.lstat(file);
    if (!stat.isFile() || stat.size > 20 * 1024 * 1024) throw new Error("Invalid screenshot file.");
    const bytes = await fs.readFile(file);
    if (digest(bytes) !== evidence.sha256) throw new Error("Screenshot hash mismatch.");
    pngDimensions(bytes);
    return bytes;
}
