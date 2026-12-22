import fs from "node:fs/promises";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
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

async function captureCredentialMaskedScreenshot(
    page: Page, remaining: () => number, sensitiveValues: readonly string[], style?: string,
): Promise<{ bytes: Buffer; maskedCategories: ScreenshotMaskCategory[] }> {
    const marker = `data-qa-credential-${randomUUID()}`;
    const checked = `${marker}-checked`;
    const frames = page.frames().map(frame => ({ frame, url: frame.url() }));
    const secrets = [...new Set(sensitiveValues.map(value => value.trim()).filter(Boolean))];
    try {
        const categoriesByFrame = await Promise.all(frames.map(({ frame }) =>
            frame.locator(":root").evaluate((root, { marker, checked, secrets }) => {
                const categories = new Set<ScreenshotMaskCategory>();
                const passwordHint = /password|passphrase|passwd|\bpwd\b/i;
                const codeHint = /one[\s_-]*time[\s_-]*(?:code|password)|(?:verification|security|recovery|backup|authenticator|2fa|mfa)[\s_-]*code|\b(?:otp|totp|passcode|pin)\b/i;
                const credentialHint = /(?:api|access|refresh|auth|session|id)[\s_-]*(?:key|token|secret)|client[\s_-]*secret|private[\s_-]*key/i;
                const labelledSecret = /\b(?:password|passphrase|passwd|pwd|otp|totp|passcode|pin|(?:verification|security|recovery|backup)[\s_-]*code|(?:api|access|refresh|auth|session|id)[\s_-]*(?:key|token|secret)|client[\s_-]*secret|private[\s_-]*key)["']?\s*[:=]\s*["']?[^"'\s,;}]+/i;
                const bearerOrKeySecret = /\b(?:Bearer|Basic)\s+[\w.+/~=-]{6,}|-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----/i;
                const roots: (Document | ShadowRoot)[] = [root.ownerDocument];
                for (const tree of roots) {
                    for (const node of tree.querySelectorAll("*")) {
                        if (node.shadowRoot) roots.push(node.shadowRoot);
                        if (!(node instanceof HTMLElement) || node.matches("html, script, style, template, noscript")) continue;
                        const bounds = node.getBoundingClientRect();
                        if (!bounds.width || !bounds.height || getComputedStyle(node).visibility !== "visible") continue;
                        let category: ScreenshotMaskCategory | undefined;
                        if (node.matches("[data-sensitive], [data-qa-sensitive]")) {
                            category = "Sensitive area";
                        } else if (node.matches('input, textarea, select, [contenteditable], [role="textbox"]')) {
                            const input = node instanceof HTMLInputElement;
                            const autocomplete = node.getAttribute("autocomplete") ?? "";
                            const labels = input || node instanceof HTMLTextAreaElement || node instanceof HTMLSelectElement
                                ? Array.from(node.labels ?? [], label => label.textContent ?? "")
                                : [];
                            const labelledBy = (node.getAttribute("aria-labelledby") ?? "").split(/\s+/)
                                .map(id => tree.getElementById(id)?.textContent ?? "");
                            const hint = [node.id, node.getAttribute("name"), node.getAttribute("aria-label"),
                                node.getAttribute("placeholder"), node.getAttribute("data-test-id"), ...labels, ...labelledBy]
                                .join(" ").replace(/([a-z])([A-Z])/g, "$1 $2");
                            const value = input || node instanceof HTMLTextAreaElement || node instanceof HTMLSelectElement
                                ? node.value : node.innerText;
                            const valueHasSecret =
                                secrets.some(secret => secret.length >= 4 ? value.includes(secret) : value.trim() === secret) ||
                                labelledSecret.test(value) || bearerOrKeySecret.test(value);
                            if ((input && node.type === "password") || /\b(?:current|new)-password\b/i.test(autocomplete)) {
                                category = "Password";
                            } else if (/\bone-time-code\b/i.test(autocomplete) || codeHint.test(hint)) {
                                category = "Verification code";
                            } else if (passwordHint.test(hint)) {
                                category = "Password";
                            } else if (credentialHint.test(hint) || valueHasSecret) {
                                category = "Credential";
                            }
                        } else {
                            const text = Array.from(node.childNodes)
                                .filter(child => child.nodeType === Node.TEXT_NODE)
                                .map(child => child.textContent ?? "").join("");
                            const textHasSecret =
                                secrets.some(secret => secret.length >= 4 ? text.includes(secret) : text.trim() === secret) ||
                                labelledSecret.test(text) || bearerOrKeySecret.test(text);
                            if (textHasSecret) category = "Credential";
                        }
                        if (category) {
                            node.setAttribute(marker, "");
                            categories.add(category);
                        }
                    }
                }
                root.setAttribute(checked, "");
                return [...categories];
            }, { marker, checked, secrets }, { timeout: remaining() }),
        ));
        const bytes = await page.screenshot({
            type: "png", timeout: remaining(), caret: "hide", scale: "css",
            mask: frames.map(({ frame }) => frame.locator(`[${marker}]`)), maskColor: "#d9e0e7",
            style: `
                input[type="password" i], input[autocomplete~="current-password" i],
                input[autocomplete~="new-password" i], input[autocomplete~="one-time-code" i] {
                    color: transparent !important;
                    -webkit-text-fill-color: transparent !important;
                    text-shadow: none !important;
                }
                ${style ?? ""}
            `,
        });
        const current = new Set(page.frames());
        if (page.isClosed() || current.size !== frames.length || !(await Promise.all(frames.map(async ({ frame, url }) =>
            current.has(frame) && frame.url() === url && await frame.locator(`:root[${checked}]`).count() === 1,
        ))).every(Boolean)) {
            throw new ScreenshotWithheld("Screenshot withheld: the page changed during capture.");
        }
        return { bytes, maskedCategories: [...new Set(categoriesByFrame.flat())] };
    } finally {
        await Promise.allSettled(frames.map(({ frame }) =>
            frame.locator(`[${marker}], [${checked}]`).evaluateAll((nodes, attributes) => {
                for (const node of nodes) for (const attribute of attributes) node.removeAttribute(attribute);
            }, [marker, checked]),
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
                    const visible: Array<{ node: HTMLElement; bounds: DOMRect; vals: string[] }> = [];
                    for (const node of nodes) {
                        let bounds: DOMRect;
                        if (node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement) {
                            bounds = node.getBoundingClientRect();
                        } else {
                            const range = root.createRange();
                            range.selectNodeContents(node);
                            const textBounds = range.getBoundingClientRect();
                            bounds = textBounds.width && textBounds.height ? textBounds : node.getBoundingClientRect();
                        }
                        const style = getComputedStyle(node);
                        if (!(bounds.width > 0 && bounds.height > 0 && bounds.width <= 520 && bounds.height <= 130 &&
                            bounds.right > 0 && bounds.bottom > 0 && bounds.left < innerWidth && bounds.top < innerHeight && style.visibility === "visible")) {
                            continue;
                        }
                        const rawVals = [
                            node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement ? node.value : node.innerText,
                            node.getAttribute("aria-label"),
                            node.getAttribute("title"),
                        ];
                        const vals: string[] = [];
                        for (const raw of rawVals) {
                            if (raw) vals.push(raw.trim().replace(/\s+/g, " "));
                        }
                        visible.push({ node, bounds, vals });
                    }
                    const ticketText = new RegExp(`^(?:(?:new|open|pending|on[- ]hold|solved|closed)\\s+)?(?:ticket\\s*)?#\\s*${ticket.id}$|^ticket\\s+${ticket.id}$`, "i");
                    const ticketCandidates = visible.filter(({ node, vals }) =>
                        vals.some(value => ticketText.test(value)) ||
                        ((node.innerText ?? "").trim().replace(/\s+/g, " ") === String(ticket.id) &&
                            /ticket[-_ ](?:id|number)/i.test(`${node.getAttribute("data-test-id") ?? ""} ${node.getAttribute("aria-label") ?? ""}`)),
                    );
                    ticketCandidates.sort((a, b) => a.bounds.height * a.bounds.width - b.bounds.height * b.bounds.width);
                    const ticketBox = ticketCandidates[0];
                    const userPath = ticket.requesterId ? `/agent/users/${ticket.requesterId}` : null;
                    const requesterLink = userPath ? visible.find(({ node }) => {
                        if (!(node instanceof HTMLAnchorElement) || !(node.innerText ?? "").trim().replace(/\s+/g, " ")) return false;
                        if (!URL.canParse(node.href, location.href)) return false;
                        const href = new URL(node.href, location.href);
                        return href.origin === location.origin && (href.pathname === userPath || href.pathname.startsWith(`${userPath}/`));
                    }) : undefined;
                    const requesterEmail = ticket.requesterEmail?.toLowerCase();
                    const emailMatch = requesterEmail ? visible.find(({ vals }) => vals.some(value => value.toLowerCase() === requesterEmail)) : undefined;
                    const requesterField = visible.find(({ node }) => {
                        const testId = node.getAttribute("data-test-id") ?? "";
                        const labels = [node.getAttribute("aria-label") ?? "",
                            ...(node.getAttribute("aria-labelledby") ?? "").split(/\s+/).map(id => root.getElementById(id)?.textContent ?? "")];
                        if (node instanceof HTMLInputElement) labels.push(...Array.from(node.labels ?? [], label => label.textContent ?? ""));
                        const isRequester = /(?:^|[-_])requester(?:$|[-_])/.test(testId) || labels.some(label => /^(?:requester|sender)(?:\s*[:*])?$/i.test(label.trim().replace(/\s+/g, " ")));
                        const rawValue = node instanceof HTMLInputElement ? node.value : node.innerText;
                        const normValue = (rawValue ?? "").trim().replace(/\s+/g, " ");
                        return isRequester && Boolean(normValue) && !/^(?:requester|sender)(?:\s*[:*])?$/i.test(normValue);
                    });
                    const requesterBox = requesterLink ?? emailMatch ?? requesterField;
                    const targets: Array<{ entry: { node: HTMLElement; bounds: DOMRect } | undefined; kind: string }> = [
                        { entry: ticketBox, kind: "ticket" },
                        { entry: requesterBox, kind: "requester" },
                    ];
                    for (const item of targets) {
                        if (!item.entry) continue;
                        const bounds = item.entry.bounds;
                        const box = root.createElement("div");
                        box.setAttribute(marker, item.kind);
                        box.setAttribute("aria-hidden", "true");
                        Object.assign(box.style, { position: "fixed", pointerEvents: "none", zIndex: "2147483647", margin: "0",
                            left: `${bounds.left}px`, top: `${bounds.top}px`, width: `${bounds.width}px`, height: `${bounds.height}px` });
                        root.body.append(box);
                    }
                    return [...(ticketBox ? [] : ["ticket ID"]), ...(requesterBox ? [] : ["requester"])];
                }, { ticket, marker }, { timeout: remaining() });
                if (!missingHighlights.length || Date.now() >= highlightDeadline) break;
                await delay(100);
            } while (Date.now() < highlightDeadline);
        }
        const evidence = await captureCredentialMaskedScreenshot(page, remaining, sensitiveValues, ticket ? `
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

type TicketScreenshotContext = { id: number; status?: unknown; priority?: unknown; type?: unknown };

export async function capturePage(page: Page, timeout: number, sensitiveValues: readonly string[] = [], expectedText?: string, highlight = false, ticket?: TicketScreenshotContext): Promise<{
    bytes: Buffer;
    maskedCategories: ScreenshotMaskCategory[];
}> {
    if (!highlight && !ticket) {
        const deadline = Date.now() + Math.min(timeout, 10000);
        return captureCredentialMaskedScreenshot(page, () => Math.max(1, deadline - Date.now()), sensitiveValues);
    }
    const url = page.url();
    const marker = `data-qa-${randomUUID()}`;
    const targetAttribute = `${marker}-target`;
    const revealAttribute = `${marker}-reveal`;
    const maskAttribute = `${marker}-mask`;
    const deadline = Date.now() + Math.min(timeout, 10000);
    const remaining = () => Math.max(1, deadline - Date.now());
    const revealTarget = expectedText !== undefined && !sensitiveValues.some(value => value.trim() && expectedText.includes(value));
    const allowedTicketValues = ticket ? [
        typeof ticket.status === "string" && /^(new|open|pending|hold|solved|closed)$/i.test(ticket.status) ? ticket.status.toLowerCase() : null,
        typeof ticket.priority === "string" && /^(low|normal|high|urgent)$/i.test(ticket.priority) ? ticket.priority.toLowerCase() : null,
        typeof ticket.type === "string" && /^(question|incident|problem|task)$/i.test(ticket.type) ? ticket.type.toLowerCase() : null,
    ].filter((value): value is string => value !== null) : [];
    const target = page.locator(`[${targetAttribute}]`);
    try {
        const found = await page.locator(":root").evaluate((_root, { expectedText, targetAttribute, revealAttribute, maskAttribute, revealTarget, ticketId, allowedTicketValues }) => {
            const safeMain = 'main, [role="main"]';
            const heading = 'h1, h2, h3, [role="heading"]';
            const editor = 'input[type="text"], input:not([type]), textarea';
            const privateRegion = 'input, textarea, select, [contenteditable], iframe, canvas, video, object, embed, img, table, [role="grid"], [role="dialog"], [data-sensitive], [data-qa-sensitive]';
            const privateContainer = 'table, [role="grid"], [role="dialog"], [data-sensitive], [data-qa-sensitive]';
            const roots: (Document | ShadowRoot)[] = [document];
            const nodes: HTMLElement[] = [];
            const visibleNodes = new Set<HTMLElement>();
            for (const root of roots) {
                for (const node of root.querySelectorAll("*")) {
                    if (node.shadowRoot) roots.push(node.shadowRoot);
                    if (node instanceof HTMLElement) {
                        nodes.push(node);
                        const bounds = node.getBoundingClientRect();
                        if (bounds.width > 0 && bounds.height > 0 && getComputedStyle(node).visibility === "visible") {
                            visibleNodes.add(node);
                        }
                    }
                }
            }
            const normalizedExpected = expectedText ? expectedText.trim().replace(/\s+/g, " ") : "";
            const exact = expectedText ? nodes.filter(node => {
                if (!((node.childElementCount === 0 || node.matches(heading) || node.matches(editor)) && !node.closest(privateContainer) &&
                    !node.matches("html, body, script, style, template, noscript") && visibleNodes.has(node))) {
                    return false;
                }
                const rawText = node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement ? node.value : node.innerText;
                return (rawText ?? "").trim().replace(/\s+/g, " ") === normalizedExpected;
            }) : [];
            const selected = exact.find(node => node.matches(heading) && node.closest(safeMain))
                ?? exact.find(node => node.matches(editor) && node.closest(safeMain))
                ?? exact.find(node => node.matches(heading)) ?? exact.find(node => node.matches(editor))
                ?? exact.find(node => node.closest(safeMain)) ?? exact[0];
            const toReveal: HTMLElement[] = [];
            if (selected) {
                selected.setAttribute(targetAttribute, "");
                if (revealTarget) toReveal.push(selected);
                else selected.setAttribute(maskAttribute, "");
            }

            const safeChrome = new Set(["Home", "Views", "Search", "Tickets", "Zendesk", "Support"]);
            const safeLabels = new Set(["ticket", "requester", "assignee", "group", "brand", "priority", "status", "type", "tags", "subject", "ticket status", "ticket type", "ticket id", "ticket fields", "public reply", "internal note"]);
            const ticketLabels = ticketId ? new Set([`#${ticketId}`, `# ${ticketId}`, `ticket #${ticketId}`, `ticket # ${ticketId}`, `ticket ${ticketId}`]) : new Set<string>();
            for (const node of nodes) {
                if (node === selected || node.childElementCount !== 0 || !visibleNodes.has(node) || node.matches(privateRegion) || node.closest(privateContainer)) continue;
                const text = (node.innerText ?? "").trim().replace(/\s+/g, " ");
                const lower = text.toLowerCase();
                if ((node.closest('nav, [role="navigation"]') && safeChrome.has(text)) ||
                    (ticketId && (ticketLabels.has(lower) || safeLabels.has(lower) || allowedTicketValues.includes(lower)))) {
                    toReveal.push(node);
                }
            }

            for (const node of toReveal) {
                const channels = getComputedStyle(node).color.match(/\d+/g)?.slice(0, 3).map(Number);
                const bright = channels?.length === 3 && (channels[0]! * 0.299 + channels[1]! * 0.587 + channels[2]! * 0.114) > 150;
                node.setAttribute(revealAttribute, bright ? "light" : "dark");
            }

            for (const node of nodes) {
                if (node === selected || node.contains(selected ?? null) || !visibleNodes.has(node)) continue;
                if (node.matches(privateRegion)) {
                    node.setAttribute(maskAttribute, "");
                } else if (!node.closest(`[${revealAttribute}]`) && !node.querySelector(`[${revealAttribute}]`) &&
                    Array.from(node.childNodes).some(child => child.nodeType === Node.TEXT_NODE && child.textContent?.trim())) {
                    if (!node.matches("html, body, script, style, template, noscript")) node.setAttribute(maskAttribute, "");
                }
            }
            return Boolean(selected);
        }, { expectedText, targetAttribute, revealAttribute, maskAttribute, revealTarget, ticketId: ticket?.id, allowedTicketValues }, { timeout: remaining() });
        if (highlight && !found) throw new ScreenshotWithheld("Screenshot withheld: the verified ticket subject was no longer visible.");
        if (highlight) await target.scrollIntoViewIfNeeded({ timeout: remaining() });
        const bytes = await page.screenshot({
            type: "png", timeout: remaining(), caret: "hide", scale: "css",
            mask: [page.locator(`[${maskAttribute}]`)], maskColor: "#d9e0e7",
            style: `
                * { color: transparent !important; -webkit-text-fill-color: transparent !important;
                    text-shadow: none !important; background-image: none !important; list-style-image: none !important;
                    border-image-source: none !important; }
                *::before, *::after, *::marker { content: none !important; }
                iframe, canvas, video, object, embed, img, svg { visibility: hidden !important; }
                [${revealAttribute}], [${revealAttribute}] * { color: #172b3e !important; -webkit-text-fill-color: #172b3e !important; }
                [${revealAttribute}="light"], [${revealAttribute}="light"] * { color: #f8fbff !important; -webkit-text-fill-color: #f8fbff !important; }
                ${highlight ? `[${targetAttribute}] { outline: 3px solid #bf5700 !important; outline-offset: 3px !important; }
                [${targetAttribute}][${revealAttribute}] { background-color: #fff4d6 !important; }
                [${targetAttribute}][${revealAttribute}], [${targetAttribute}][${revealAttribute}] * {
                    color: #172b3e !important; -webkit-text-fill-color: #172b3e !important;
                }` : ""}
            `,
        });
        if (page.isClosed() || page.url() !== url || (highlight && !await target.evaluate((node, expected) => {
            const value = node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement ? node.value : (node as HTMLElement).innerText;
            return value?.trim().replace(/\s+/g, " ") === expected?.trim().replace(/\s+/g, " ");
        }, expectedText, { timeout: remaining() }).catch(() => false))) {
            throw new ScreenshotWithheld("Screenshot withheld: the page changed before the ticket evidence could be verified.");
        }
        return { bytes, maskedCategories: ["Sensitive area"] };
    } finally {
        if (!page.isClosed() && page.url() === url) {
            await page.locator(`[${targetAttribute}], [${revealAttribute}], [${maskAttribute}]`).evaluateAll((nodes, attributes) => {
                for (const node of nodes) for (const attribute of attributes) node.removeAttribute(attribute);
            }, [targetAttribute, revealAttribute, maskAttribute]).catch(() => undefined);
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
