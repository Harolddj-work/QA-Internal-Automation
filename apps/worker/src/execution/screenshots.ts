import fs from "node:fs/promises";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import type { Frame, Locator, Page } from "playwright";
import { isAttemptNumber, type AttemptNumber } from "./attempt-policy.ts";
import { sourceKey, type AttemptResult, type CaseResult, type SourceIdentity, type StepStatus } from "./results.ts";
import { markScreenshotRedactions, type ScreenshotMaskCategory } from "./screenshot-redaction.ts";

export { screenshotMaskCategories, type ScreenshotMaskCategory } from "./screenshot-redaction.ts";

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

export class ScreenshotWithheld extends Error {}

class ScreenshotFramesChanged extends ScreenshotWithheld {
    constructor() {
        super("Screenshot withheld: the page changed during capture.");
    }
}

export async function captureWithScreenshotRetry<T>(
    page: Page, timeout: number, capture: (timeout: number) => Promise<T>, signal?: AbortSignal,
): Promise<T> {
    const url = page.url();
    const deadline = Date.now() + Math.min(timeout, 10_000);
    let mainFrameNavigated = false;
    const trackNavigation = (frame: Frame) => {
        if (frame === page.mainFrame()) mainFrameNavigated = true;
    };
    page.on("framenavigated", trackNavigation);
    try {
        for (let attempt = 1; ; attempt += 1) {
            signal?.throwIfAborted();
            if (page.isClosed() || mainFrameNavigated || page.url() !== url) {
                throw new ScreenshotWithheld("Screenshot withheld: the main page changed during capture.");
            }
            try {
                const evidence = await capture(Math.max(1, deadline - Date.now()));
                if (mainFrameNavigated || page.url() !== url) {
                    throw new ScreenshotWithheld("Screenshot withheld: the main page changed during capture.");
                }
                return evidence;
            } catch (error) {
                const pause = 250 * attempt;
                if (!(error instanceof ScreenshotFramesChanged) || attempt >= 5 || deadline - Date.now() <= pause || page.isClosed()) throw error;
                await delay(pause, undefined, { signal });
            }
        }
    } finally {
        page.off("framenavigated", trackNavigation);
    }
}

async function captureMaskedScreenshot(
    page: Page, remaining: () => number, sensitiveValues: readonly string[], style?: string,
): Promise<{ bytes: Buffer; maskedCategories: ScreenshotMaskCategory[] }> {
    const marker = `data-qa-credential-${randomUUID()}`;
    const checked = `${marker}-checked`;
    const overlay = `${marker}-overlay`;
    const mainFrame = page.mainFrame();
    const isInspectableFrame = (frame: Frame) =>
        frame === mainFrame || (!frame.isDetached() && !/^chrome-error:\/\//i.test(frame.url()));
    const frames = page.frames().filter(isInspectableFrame).map(frame => ({ frame, url: frame.url() }));
    const secrets = [...new Set(sensitiveValues.map(value => value.trim()).filter(Boolean))];
    try {
        const categoriesByFrame = await Promise.all(frames.map(async ({ frame }) => {
            try {
                return await frame.locator(":root").evaluate(markScreenshotRedactions, { marker, overlay, checked, secrets }, { timeout: remaining() });
            } catch (error) {
                if (frame !== mainFrame) throw new ScreenshotFramesChanged();
                throw error;
            }
        }));
        const bytes = await page.screenshot({
            type: "png", timeout: remaining(), caret: "hide", scale: "css",
            mask: frames.map(({ frame }) => frame.locator(`[${marker}], [${overlay}]`)), maskColor: "#d9e0e7",
            style: `
                [${overlay}] { background: #d9e0e7 !important; opacity: 1 !important; visibility: visible !important; }
                input[type="password" i], input[autocomplete~="current-password" i],
                input[autocomplete~="new-password" i], input[autocomplete~="one-time-code" i] {
                    color: transparent !important;
                    -webkit-text-fill-color: transparent !important;
                    text-shadow: none !important;
                }
                ${style ?? ""}
            `,
        });
        const current = new Set(page.frames().filter(isInspectableFrame));
        if (page.isClosed() || current.size !== frames.length || !(await Promise.all(frames.map(async ({ frame, url }) => {
            if (!current.has(frame) || frame.url() !== url) return false;
            return await frame.locator(`:root[${checked}]`).count().catch(() => 0) === 1;
        }))).every(Boolean)) {
            throw new ScreenshotFramesChanged();
        }
        return { bytes, maskedCategories: [...new Set(categoriesByFrame.flat())] };
    } catch (error) {
        if (error instanceof ScreenshotFramesChanged) throw error;
        if (error instanceof Error && /frame (?:was |got |has been )?detached|execution context was destroyed|cannot find context with specified id/i.test(error.message)) {
            throw new ScreenshotFramesChanged();
        }
        throw error;
    } finally {
        await Promise.allSettled(frames.map(({ frame }) =>
            frame.locator(`[${marker}], [${checked}], [${overlay}]`).evaluateAll((nodes, attributes) => {
                for (const node of nodes) {
                    if (node.hasAttribute(attributes.overlay)) node.remove();
                    else {
                        node.removeAttribute(attributes.marker);
                        node.removeAttribute(attributes.checked);
                    }
                }
            }, { marker, checked, overlay }),
        ));
    }
}

export async function captureZendeskUatPage(page: Page, timeout: number, ticket?: { id: number; requesterId?: number; requesterEmail?: string }, sensitiveValues: readonly string[] = []): Promise<{
    bytes: Buffer;
    maskedCategories: ScreenshotMaskCategory[];
    missingHighlights: string[];
}> {
    const url = page.url();
    const deadline = Date.now() + Math.min(timeout, 10000);
    const remaining = () => Math.max(1, deadline - Date.now());
    const marker = `data-qa-zendesk-${randomUUID()}`;
    let missingHighlights: string[] = [];
    try {
        if (ticket) {
            const highlightDeadline = Date.now() + Math.min(1500, Math.floor(remaining() / 2));
            do {
                missingHighlights = await page.locator(":root").evaluate((_root, { ticket, marker }) => {
                    const root = document;
                    root.querySelectorAll(`[${marker}]`).forEach(node => node.remove());
                    const nodes = Array.from(root.querySelectorAll<HTMLElement>('a, button, div, span, p, label, input, textarea, h1, h2, h3, [role], [data-test-id]'));
                    const elements = {
                        normalize(value: string) { return value.trim().replace(/\s+/g, " "); },
                        bounds(node: HTMLElement) {
                            if (node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement) return node.getBoundingClientRect();
                            const range = root.createRange();
                            range.selectNodeContents(node);
                            const text = range.getBoundingClientRect();
                            return text.width && text.height ? text : node.getBoundingClientRect();
                        },
                        eligible(node: HTMLElement) {
                            const bounds = elements.bounds(node);
                            const style = getComputedStyle(node);
                            return bounds.width > 0 && bounds.height > 0 && bounds.width <= 520 && bounds.height <= 130 &&
                                bounds.right > 0 && bounds.bottom > 0 && bounds.left < innerWidth && bounds.top < innerHeight && style.visibility === "visible";
                        },
                        values(node: HTMLElement) {
                            return [node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement ? node.value : node.innerText,
                                node.getAttribute("aria-label"), node.getAttribute("title")].filter((value): value is string => Boolean(value)).map(elements.normalize);
                        },
                        outline(node: HTMLElement | undefined, kind: string) {
                            if (!node) return;
                            const bounds = elements.bounds(node);
                            const box = root.createElement("div");
                            box.setAttribute(marker, kind);
                            box.setAttribute("aria-hidden", "true");
                            Object.assign(box.style, { position: "fixed", pointerEvents: "none", zIndex: "2147483647", margin: "0",
                                left: `${bounds.left}px`, top: `${bounds.top}px`, width: `${bounds.width}px`, height: `${bounds.height}px` });
                            root.body.append(box);
                        },
                    };
                    const ticketText = new RegExp(`^(?:(?:new|open|pending|on[- ]hold|solved|closed)\\s+)?(?:ticket\\s*)?#\\s*${ticket.id}$|^ticket\\s+${ticket.id}$`, "i");
                    const visible = nodes.filter(elements.eligible);
                    const ticketBox = visible.filter(node => elements.values(node).some(value => ticketText.test(value)) ||
                        (elements.normalize(node.innerText ?? "") === String(ticket.id) &&
                            /ticket[-_ ](?:id|number)/i.test(`${node.getAttribute("data-test-id") ?? ""} ${node.getAttribute("aria-label") ?? ""}`)))
                        .sort((a, b) => elements.bounds(a).height * elements.bounds(a).width - elements.bounds(b).height * elements.bounds(b).width)[0];
                    const userPath = ticket.requesterId ? `/agent/users/${ticket.requesterId}` : null;
                    const requesterLink = userPath ? visible.find(node => {
                        if (!(node instanceof HTMLAnchorElement) || !elements.normalize(node.innerText)) return false;
                        if (!URL.canParse(node.href, location.href)) return false;
                        const href = new URL(node.href, location.href);
                        return href.origin === location.origin && (href.pathname === userPath || href.pathname.startsWith(`${userPath}/`));
                    }) : undefined;
                    const requesterEmail = ticket.requesterEmail?.toLowerCase();
                    const emailMatch = requesterEmail ? visible.find(node => elements.values(node).some(value => value.toLowerCase() === requesterEmail)) : undefined;
                    const requesterField = visible.find(node => {
                        const testId = node.getAttribute("data-test-id") ?? "";
                        const labels = [node.getAttribute("aria-label") ?? "",
                            ...(node.getAttribute("aria-labelledby") ?? "").split(/\s+/).map(id => root.getElementById(id)?.textContent ?? "")];
                        if (node instanceof HTMLInputElement) labels.push(...Array.from(node.labels ?? [], label => label.textContent ?? ""));
                        const isRequester = /(?:^|[-_])requester(?:$|[-_])/.test(testId) || labels.some(label => /^(?:requester|sender)(?:\s*[:*])?$/i.test(elements.normalize(label)));
                        const value = node instanceof HTMLInputElement ? node.value : node.innerText;
                        return isRequester && Boolean(elements.normalize(value ?? "")) && !/^(?:requester|sender)(?:\s*[:*])?$/i.test(elements.normalize(value));
                    });
                    const requesterBox = requesterLink ?? emailMatch ?? requesterField;
                    elements.outline(ticketBox, "ticket");
                    elements.outline(requesterBox, "requester");
                    return [...(ticketBox ? [] : ["ticket ID"]), ...(requesterBox ? [] : ["requester"])];
                }, { ticket, marker }, { timeout: remaining() });
                if (!missingHighlights.length || Date.now() >= highlightDeadline) break;
                await delay(100);
            } while (Date.now() < highlightDeadline);
        }
        const evidence = await captureMaskedScreenshot(page, remaining, sensitiveValues, ticket ? `
                [${marker}="ticket"] { outline: 3px solid #e56000 !important; outline-offset: 3px !important; }
                [${marker}="requester"] { outline: 3px solid #176cb5 !important; outline-offset: 3px !important; }
            ` : undefined);
        if (page.isClosed() || page.url() !== url) throw new ScreenshotWithheld("Screenshot withheld: the page changed during capture.");
        return { ...evidence, missingHighlights };
    } finally {
        if (ticket && !page.isClosed() && page.url() === url) {
            await page.locator(`[${marker}]`).evaluateAll(nodes => nodes.forEach(node => node.remove())).catch(() => undefined);
        }
    }
}

export async function captureZendeskTicketHighlight(
    page: Page,
    timeout: number,
    ticketId: number,
    sensitiveValues: readonly string[] = [],
): Promise<{
    bytes: Buffer;
    maskedCategories: ScreenshotMaskCategory[];
}> {
    const url = page.url();
    const deadline = Date.now() + Math.min(timeout, 10000);
    const remaining = () => Math.max(1, deadline - Date.now());
    const marker = `data-qa-zendesk-check-${randomUUID()}`;
    try {
        await page.locator(":root").evaluate((_root, { ticketId, marker }) => {
            document.querySelectorAll(`[${marker}]`).forEach(node => node.remove());
            const isViewPage = /\/agent\/filters\/\d+/.test(location.pathname);
            let target: Element | null = null;
            if (isViewPage) {
                target = document.querySelector(`tr[aria-describedby="generic-table-row-${ticketId}"]`)
                    ?? document.querySelector(`tr[data-ticket-id="${ticketId}"], [role="row"][data-ticket-id="${ticketId}"]`)
                    ?? document.querySelector(`a[href="/agent/tickets/${ticketId}"], a[href^="/agent/tickets/${ticketId}?"], a[href^="/agent/tickets/${ticketId}#"]`)?.closest('tr, [role="row"]')
                    ?? null;
                if (!target) {
                    const hashPattern = new RegExp(`(^|[^\\d#])#\\s*${ticketId}(?!\\d)`);
                    const rows = document.querySelectorAll('#views_views-ticket-table tr, [data-test-id="views_views-ticket-table"] tr, table tr, [role="row"]');
                    for (const row of rows) {
                        const rect = row.getBoundingClientRect();
                        if (rect.width <= 0 || rect.height <= 0) continue;
                        if (hashPattern.test(row.textContent ?? "")) {
                            target = row;
                            break;
                        }
                    }
                }
            } else {
                const pattern = new RegExp(`^(?:(?:new|open|pending|on[- ]hold|solved|closed)\\s+)?(?:ticket\\s*)?#\\s*${ticketId}$|^ticket\\s+${ticketId}$`, "i");
                let bestArea = Number.POSITIVE_INFINITY;
                for (const node of document.querySelectorAll<HTMLElement>("a, button, div, span, p, h1, h2, h3, [role], [data-test-id]")) {
                    const rect = node.getBoundingClientRect();
                    if (rect.width <= 0 || rect.height <= 0 || rect.width > 520 || rect.height > 130) continue;
                    const style = getComputedStyle(node);
                    if (style.visibility !== "visible" || style.display === "none") continue;
                    const text = (node.innerText ?? "").trim().replace(/\s+/g, " ");
                    const aria = (node.getAttribute("aria-label") ?? "").trim().replace(/\s+/g, " ");
                    if (!pattern.test(text) && !pattern.test(aria)) continue;
                    const area = rect.width * rect.height;
                    if (area < bestArea) {
                        bestArea = area;
                        target = node;
                    }
                }
            }
            if (!target) return;
            const bounds = target.getBoundingClientRect();
            if (bounds.width <= 0 || bounds.height <= 0) return;
            const box = document.createElement("div");
            box.setAttribute(marker, "ticket");
            box.setAttribute("aria-hidden", "true");
            Object.assign(box.style, {
                position: "fixed",
                pointerEvents: "none",
                zIndex: "2147483647",
                margin: "0",
                left: `${bounds.left}px`,
                top: `${bounds.top}px`,
                width: `${bounds.width}px`,
                height: `${bounds.height}px`,
            });
            document.body.append(box);
        }, { ticketId, marker }, { timeout: remaining() }).catch(() => undefined);

        const evidence = await captureMaskedScreenshot(
            page,
            remaining,
            sensitiveValues,
            `[${marker}="ticket"] { outline: 3px solid #e56000 !important; outline-offset: 2px !important; }`,
        );
        if (page.isClosed() || page.url() !== url) throw new ScreenshotWithheld("Screenshot withheld: the page changed during capture.");
        return evidence;
    } finally {
        if (!page.isClosed() && page.url() === url) {
            await page.locator(`[${marker}]`).evaluateAll(nodes => nodes.forEach(node => node.remove())).catch(() => undefined);
        }
    }
}

type TicketScreenshotContext = { id: number; status?: unknown; priority?: unknown; type?: unknown };

export async function captureCheckedValues(
    page: Page, timeout: number, sensitiveValues: readonly string[],
    checks: readonly { locator: Locator; value: string; field: string; center?: boolean }[],
): Promise<{ bytes: Buffer; maskedCategories: ScreenshotMaskCategory[]; missingHighlights: string[] }> {
    const marker = `data-qa-checked-value-${randomUUID()}`;
    const deadline = Date.now() + Math.min(timeout, 10_000);
    const remaining = () => Math.max(1, deadline - Date.now());
    const missingHighlights: string[] = [];
    try {
        const first = checks[0]?.locator.filter({ visible: true }).first();
        if (first && await first.count() > 0) {
            if (checks[0]?.center) {
                await first.evaluate(element => element.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" }), undefined, { timeout: remaining() });
            } else {
                await first.scrollIntoViewIfNeeded({ timeout: remaining() });
            }
        }
        for (const check of checks) {
            const marked = await check.locator.filter({ visible: true }).evaluateAll((elements, { marker, value }) => {
                const text = { normalize(value: string | null) { return (value ?? "").trim().replace(/\s+/g, " "); } };
                for (const element of elements) {
                    const candidates = [element, ...element.querySelectorAll("*")].reverse();
                    for (const candidate of candidates) {
                        if (candidate.closest("s, del") || getComputedStyle(candidate).visibility !== "visible") continue;
                        const textNode = Array.from(candidate.childNodes).find(node =>
                            node.nodeType === Node.TEXT_NODE && text.normalize(node.textContent) === value,
                        );
                        const rendered = candidate instanceof HTMLElement ? candidate.innerText : candidate.textContent;
                        if (!textNode && text.normalize(rendered) !== value) continue;
                        const range = document.createRange();
                        range.selectNodeContents(textNode ?? candidate);
                        const bounds = range.getBoundingClientRect();
                        if (!bounds.width || !bounds.height || bounds.top < 0 || bounds.bottom > innerHeight
                            || bounds.left < 0 || bounds.right > innerWidth) continue;
                        const hit = document.elementFromPoint(bounds.left + bounds.width / 2, bounds.top + bounds.height / 2);
                        if (!hit || !candidate.contains(hit)) continue;
                        const outline = document.createElement("div");
                        outline.setAttribute(marker, "");
                        outline.setAttribute("aria-hidden", "true");
                        Object.assign(outline.style, {
                            position: "fixed", pointerEvents: "none", zIndex: "2147483647",
                            left: `${bounds.left}px`, top: `${bounds.top}px`,
                            width: `${bounds.width}px`, height: `${bounds.height}px`,
                        });
                        document.body.append(outline);
                        return true;
                    }
                }
                return false;
            }, { marker, value: check.value.trim().replace(/\s+/g, " ") });
            if (!marked) missingHighlights.push(check.field);
        }
        const evidence = await captureMaskedScreenshot(page, remaining, sensitiveValues,
            `[${marker}] { outline: 3px solid #e56000 !important; outline-offset: 3px !important; border-radius: 2px !important; }`);
        return { ...evidence, missingHighlights };
    } finally {
        if (!page.isClosed()) await page.locator(`[${marker}]`).evaluateAll(nodes => nodes.forEach(node => node.remove())).catch(() => undefined);
    }
}

export async function capturePage(page: Page, timeout: number, sensitiveValues: readonly string[] = [], expectedText?: string, highlight = false, ticket?: TicketScreenshotContext): Promise<{
    bytes: Buffer;
    maskedCategories: ScreenshotMaskCategory[];
}> {
    const deadline = Date.now() + Math.min(timeout, 10000);
    const remaining = () => Math.max(1, deadline - Date.now());
    if (!highlight) return captureMaskedScreenshot(page, remaining, sensitiveValues);
    if (!expectedText) throw new ScreenshotWithheld("Screenshot withheld: the verified ticket subject was missing.");

    const url = page.url();
    const marker = `data-qa-subject-${randomUUID()}`;
    const target = page.locator(`[${marker}]`);
    try {
        const found = await page.locator(":root").evaluate((root, { expectedText, marker, preferMain }) => {
            const doc = root.ownerDocument;
            const candidates = [...doc.querySelectorAll<HTMLElement>("h1, h2, h3, [role=heading], input, textarea, p, span, div")];
            const matching = candidates.filter(node => {
                const value = node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement ? node.value : node.innerText;
                return node.getClientRects().length > 0 && getComputedStyle(node).visibility === "visible" &&
                    (node.childElementCount === 0 || node.matches("h1, h2, h3, [role=heading]")) &&
                    value?.trim().replace(/\s+/g, " ") === expectedText.trim().replace(/\s+/g, " ");
            });
            const main = "main, [role=main]";
            const selected = matching.find(node => node.matches("h1, h2, h3, [role=heading]") && node.closest(main))
                ?? (preferMain ? matching.find(node => node.closest(main)) : undefined) ?? matching[0];
            selected?.setAttribute(marker, "");
            return Boolean(selected);
        }, { expectedText, marker, preferMain: Boolean(ticket) }, { timeout: remaining() });
        if (!found) throw new ScreenshotWithheld("Screenshot withheld: the verified ticket subject was no longer visible.");
        await target.scrollIntoViewIfNeeded({ timeout: remaining() });
        const evidence = await captureMaskedScreenshot(page, remaining, sensitiveValues,
            `[${marker}] { outline: 3px solid #bf5700 !important; outline-offset: 3px !important; }`);
        if (page.isClosed() || page.url() !== url || !await target.evaluate((node, expected) => {
            const value = node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement ? node.value : (node as HTMLElement).innerText;
            return value?.trim().replace(/\s+/g, " ") === expected.trim().replace(/\s+/g, " ");
        }, expectedText, { timeout: remaining() }).catch(() => false)) {
            throw new ScreenshotWithheld("Screenshot withheld: the page changed before the ticket evidence could be verified.");
        }
        return evidence;
    } finally {
        if (!page.isClosed() && page.url() === url) {
            await target.evaluateAll((nodes, attribute) => nodes.forEach(node => node.removeAttribute(attribute)), marker).catch(() => undefined);
        }
    }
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
