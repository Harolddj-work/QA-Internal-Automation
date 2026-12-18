import fs from "node:fs/promises";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import type { Page } from "playwright";
import { isAttemptNumber, type AttemptNumber } from "./attempt-policy.ts";
import { sourceKey, type AttemptResult, type CaseResult, type SourceIdentity, type StepStatus } from "./results.ts";

export interface ScreenshotEvidence {
    attempt: AttemptNumber;
    status: StepStatus;
    filename: string;
    sha256: string;
    maskedCategories?: ScreenshotMaskCategory[] | undefined;
}
const digest = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");
const slug = (value: string) => value.replace(/[^a-zA-Z0-9_-]+/g, "_").slice(0, 45) || "case";
export function screenshotFilename(item: SourceIdentity, attempt: AttemptNumber, status: StepStatus): string {
    return `${slug(item.testCaseId)}--${slug(item.sourceSheet)}--row${item.sourceRow}--${digest(sourceKey(item)).slice(0, 16)}--attempt${attempt}--${status}.png`;
}
export const screenshotMaskCategories = ["Password", "Verification code", "Sign-in identifier", "Credential", "Sensitive area"] as const;
export type ScreenshotMaskCategory = typeof screenshotMaskCategories[number];

export class ScreenshotWithheld extends Error {}

// Run the inspection inside each frame, including open shadow roots. Keep the callback
// self-contained so it also works when tsx serializes it for Playwright.
const inspectScreenshotFrame = new Function("rootElement", "input", String.raw`
    const { attribute, mark, secrets } = input;
    const elements = [];
    const roots = [rootElement.getRootNode()];
    for (const root of roots) {
        for (const element of root.querySelectorAll("*")) {
            elements.push(element);
            if (element.shadowRoot) roots.push(element.shadowRoot);
        }
    }
    const categories = new Set();
    let unsafe = false;
    let changed = false;
    const containsSecret = text => secrets.some(secret => text.includes(secret));
    const occurrences = (text, secret) => text.split(secret).length - 1;
    const visible = element => {
        const style = getComputedStyle(element);
        return style.visibility === "visible" && element.getClientRects().length > 0;
    };
    const flag = (element, category) => {
        if (element === document.body || element === document.documentElement) {
            unsafe = true;
            return;
        }
        categories.add(category);
        if (mark) element.setAttribute(attribute, "");
        else if (!element.hasAttribute(attribute)) changed = true;
    };
    for (const element of elements.reverse()) {
        if (!visible(element)) {
            if (getComputedStyle(element).display === "contents" && containsSecret(element.innerText ?? "")) unsafe = true;
            continue;
        }
        if (element.matches("[data-qa-sensitive], [data-sensitive]")) {
            flag(element, "Sensitive area");
            continue;
        }
        if (secrets.length && element.matches("canvas, video, object, embed")) {
            if (!element.closest("[data-qa-sensitive], [data-sensitive]")) unsafe = true;
            continue;
        }
        if (element.matches("input, textarea, select, [contenteditable]")) {
            const value = String(element.value ?? element.innerText ?? "").trim();
            if (!value) {
                if (containsSecret(element.getAttribute("placeholder") ?? "")) flag(element, "Credential");
                continue;
            }
            const hints = [
                element.id, element.getAttribute("name"), element.getAttribute("type"),
                element.getAttribute("autocomplete"), element.getAttribute("aria-label"),
                element.getAttribute("placeholder"), ...Array.from(element.labels ?? [], label => label.textContent),
            ].join(" ").replace(/[_-]+/g, " ");
            if (/password|passwd|\bpwd\b/i.test(hints)) flag(element, "Password");
            else if (/one time|\botp\b|\btotp\b|verification code|authenticator|passcode|\bpin\b/i.test(hints)) flag(element, "Verification code");
            else if (/\b(?:username|e ?mail)\b|user name|login id/i.test(hints)) flag(element, "Sign-in identifier");
            else if (/secret|token|api key|private key/i.test(hints) || containsSecret(value)) flag(element, "Credential");
            continue;
        }
        const directText = Array.from(element.childNodes)
            .filter(node => node.nodeType === Node.TEXT_NODE).map(node => node.textContent ?? "").join("");
        const labeledSecret = /\b(?:password|passcode|secret|api key|access token|verification code)\s*[:=]\s*\S|\bBearer\s+[\w.+/-]{8,}/i;
        if (containsSecret(directText) || labeledSecret.test(directText)) {
            flag(element, "Credential");
        } else if (secrets.length && containsSecret(element.textContent ?? "")) {
            const rendered = element.innerText ?? "";
            const splitSecret = secrets.some(secret => occurrences(rendered, secret) >
                Array.from(element.children).reduce((count, child) => count + occurrences(child.innerText ?? "", secret), 0));
            if (splitSecret) flag(element, "Credential");
        }
        if (secrets.length && (containsSecret(getComputedStyle(element, "::before").content) ||
            containsSecret(getComputedStyle(element, "::after").content))) {
            flag(element, "Credential");
        }
    }
    return { categories: Array.from(categories), unsafe, changed };
`) as (root: Element, input: { attribute: string; mark: boolean; secrets: string[] }) => {
    categories: ScreenshotMaskCategory[];
    unsafe: boolean;
    changed: boolean;
};

export async function capturePage(page: Page, timeout: number, sensitiveValues: readonly string[] = [], headingText?: string): Promise<{
    bytes: Buffer;
    maskedCategories: ScreenshotMaskCategory[];
}> {
    const attribute = "data-qa-screenshot-" + randomUUID();
    const secrets = [...new Set(sensitiveValues.filter(value => value.trim()))];
    const frames = page.frames();
    const frameUrls = frames.map(frame => frame.url());
    const deadline = Date.now() + Math.min(timeout, 10000);
    const remaining = () => Math.max(1, deadline - Date.now());
    const headingAttribute = `${attribute}-heading`;
    const heading = page.locator(`[${headingAttribute}]`);
    if (headingText !== undefined) {
        try {
            const target = page.getByRole("heading", { name: headingText, exact: true }).filter({ visible: true });
            const verified = await target.evaluate((element, { headingAttribute, headingText }) => {
                const normalized = (text: string) => text.trim().replace(/\s+/g, " ");
                if (!(element instanceof HTMLElement) || normalized(element.innerText) !== normalized(headingText) ||
                    Array.from(element.querySelectorAll("*")).some(child => !["SPAN", "B", "STRONG", "EM", "I"].includes(child.tagName))) return false;
                element.setAttribute(headingAttribute, "");
                return true;
            }, { headingAttribute, headingText }, { timeout: remaining() });
            if (!verified) throw new Error("Heading contents did not match.");
        } catch {
            throw new ScreenshotWithheld("Screenshot withheld: the configured evidence heading could not be verified.");
        }
    }
    const inspect = (mark: boolean) => Promise.all(frames.map(frame =>
        frame.locator(":root").evaluate(inspectScreenshotFrame, { attribute, mark, secrets }, { timeout: remaining() }),
    ));
    let before;
    try {
        before = await inspect(true);
    } catch {
        throw new ScreenshotWithheld("Screenshot withheld: a browser frame could not be inspected for sensitive data.");
    }
    if (before.some(frame => frame.unsafe)) {
        throw new ScreenshotWithheld("Screenshot withheld: sensitive data may be visible in a region that cannot be safely masked.");
    }

    const screenshotOptions = {
        type: "png" as const, timeout: remaining(), caret: "hide" as const,
        mask: frames.map(frame => frame.locator("[" + attribute + "]")),
    };
    const bytes = headingText === undefined
        ? await page.screenshot(screenshotOptions)
        : await heading.screenshot({
            ...screenshotOptions,
            style: `
                *:not([${headingAttribute}]):not([${headingAttribute}] *) { visibility: hidden !important; }
                [${headingAttribute}] { background-color: white !important; color: black !important; }
                [${headingAttribute}], [${headingAttribute}] * { visibility: visible !important; background-image: none !important; }
                *::before, *::after { content: none !important; }
            `,
        });

    let after;
    try {
        after = await inspect(false);
    } catch {
        throw new ScreenshotWithheld("Screenshot withheld: the page changed before masking could be verified.");
    }
    const currentFrames = page.frames();
    if (currentFrames.length !== frames.length || currentFrames.some(frame => !frames.includes(frame) || frame.url() !== frameUrls[frames.indexOf(frame)])
        || after.some(frame => frame.changed || frame.unsafe)
        || (headingText !== undefined && (await heading.count() !== 1 ||
            (await heading.innerText({ timeout: remaining() })).trim().replace(/\s+/g, " ") !== headingText.trim().replace(/\s+/g, " ")))) {
        throw new ScreenshotWithheld("Screenshot withheld: the page changed before masking could be verified.");
    }
    const maskedCategories = new Set(before.flatMap(frame => frame.categories));
    if (headingText !== undefined) maskedCategories.add("Sensitive area");
    return { bytes, maskedCategories: [...maskedCategories] };
}
export async function saveScreenshot(directory: string, attempt: AttemptResult, bytes: Buffer, maskedCategories: ScreenshotMaskCategory[] = []): Promise<ScreenshotEvidence> {
    const filename = screenshotFilename(attempt, attempt.attempt, attempt.status);
    await fs.writeFile(path.join(directory, filename), bytes, { flag: "wx", mode: 0o600 });
    return { attempt: attempt.attempt, status: attempt.status, filename, sha256: digest(bytes), ...(maskedCategories.length ? { maskedCategories } : {}) };
}
export async function retainScreenshots(directory: string, result: CaseResult): Promise<void> {
    const captured = result.attempts.flatMap(attempt => attempt.screenshot ? [attempt.screenshot] : []);
    const selected = result.status === "FLAKY" ? result.attempts : result.attempts.slice(-1);
    const retained = selected.flatMap(attempt => attempt.screenshot ? [attempt.screenshot] : []);
    const warnings = selected.flatMap(attempt => attempt.screenshotIssue
        ? [`Attempt ${attempt.attempt}: ${attempt.screenshotIssue}`]
        : []);
    for (const screenshot of captured) {
        if (retained.includes(screenshot)) continue;
        // Do not leave silently dangling references or pretend cleanup succeeded.
        await fs.rm(path.join(directory, screenshot.filename), { force: true });
        const attempt = result.attempts.find(a => a.attempt === screenshot.attempt)!;
        delete attempt.screenshot;
    }
    result.screenshots = retained;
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
