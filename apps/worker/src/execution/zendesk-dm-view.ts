import { setTimeout as delay } from "node:timers/promises";
import type { Locator, Page } from "playwright";
import { isZendeskAgentUrl } from "./oauth.js";

const ticketTable = "#views_views-ticket-table";
const ticketChannel = '[data-test-id="omni-header-via-label"]';
const conversationMessages = '[role="log"], [data-test-id*="comment"], [data-test-id*="message-bubble"]';
const commentMessages = `${conversationMessages}, [data-test-id*="conversation"], [data-test-id*="message-body"], [data-test-id*="message-content"]`;
const dmConversation = '[role="log"], [data-test-id="omni-log"], [data-test-id="omni-log-conversation"], [data-test-id="omni-log-message-content"]';
const outboundDm = ':is([data-message-direction="outbound" i], [data-message-direction="outgoing" i], [data-direction="outbound" i], [data-direction="outgoing" i])';
const olderMessages = /^(?:load|show|view)\s+(?:older|previous|earlier)\s+(?:messages|comments)$/i;
const maxTickets = 20;
const maxCommentTickets = 3;

export class ZendeskDmViewError extends Error {}

export function zendeskTicketId(url: URL): string | undefined {
    return isZendeskAgentUrl(url.href) ? url.pathname.match(/^\/agent\/tickets\/(\d+)(?:\/|$)/)?.[1] : undefined;
}

export function locateInstagramTicketMessage(page: Page, message: string, interaction?: "comment"): Locator {
    const scope = page.locator(interaction === "comment" ? commentMessages : `${conversationMessages}, ${dmConversation}`);
    // Exact string matching normalizes the whitespace that Zendesk adds when
    // rendering a multiline reply as separate paragraphs.
    let exact = scope.getByText(message, { exact: true });
    const normalized = message.replace(/\s+/g, " ").trim();
    if (interaction === "comment" && /[\p{L}\p{N}]\.?$/u.test(normalized)) {
        const alternate = normalized.endsWith(".") ? normalized.slice(0, -1) : `${normalized}.`;
        exact = exact.or(scope.getByText(alternate, { exact: true }));
    }
    if (interaction !== "comment") exact = exact.and(page.locator(`:not(${outboundDm}, ${outboundDm} *)`));
    return exact.filter({ visible: true })
        .filter({ hasNot: page.locator('[contenteditable="true"], textarea') })
        .and(page.locator(':not([contenteditable="true"], [contenteditable="true"] *, textarea)')).first();
}

export async function findInstagramDmInConversation(
    page: Page, message: string, timeout: number, signal?: AbortSignal,
): Promise<Locator | undefined> {
    const ticketUrl = new URL(page.url());
    const ticketId = zendeskTicketId(ticketUrl);
    if (!ticketId) return undefined;

    const match = locateInstagramTicketMessage(page, message);
    const conversation = page.locator(dmConversation).filter({ visible: true });
    const loadOlder = conversation.getByRole("button", { name: olderMessages })
        .or(conversation.getByRole("link", { name: olderMessages })).filter({ visible: true });
    const deadline = Date.now() + timeout;
    let nextLoad = 0;
    do {
        signal?.throwIfAborted();
        const current = new URL(page.url());
        if (current.origin !== ticketUrl.origin || zendeskTicketId(current) !== ticketId) return undefined;
        if (await match.isVisible()) return match;
        const remaining = deadline - Date.now();
        if (remaining <= 0) break;

        if (Date.now() >= nextLoad && await loadOlder.count() === 1 && await loadOlder.isEnabled()) {
            nextLoad = Date.now() + 750;
            await loadOlder.click({ timeout: Math.min(remaining, 500) }).catch(error => {
                if (!(error instanceof Error) || error.name !== "TimeoutError") throw error;
            });
        } else {
            // Zendesk can mount older messages when the conversation pane reaches its top.
            await conversation.evaluateAll(elements => {
                for (const anchor of elements) {
                    for (let pane: Element | null = anchor; pane && pane !== document.body; pane = pane.parentElement) {
                        if (pane.scrollHeight <= pane.clientHeight || !/^(?:auto|scroll|overlay)$/.test(getComputedStyle(pane).overflowY)) continue;
                        if (pane.scrollTop > 0) pane.scrollTop = 0;
                        return;
                    }
                }
            });
        }
        await delay(Math.min(150, Math.max(0, deadline - Date.now())), undefined, { signal });
    } while (Date.now() < deadline);
    return undefined;
}

function escapeRegex(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export async function openMatchingInstagramDm(
    page: Page,
    message: string,
    origins: ReadonlySet<string>,
    timeout: number,
    signal?: AbortSignal,
    interaction?: "comment",
    viewPath?: readonly string[],
): Promise<void> {
    const customPath = viewPath?.map(segment => segment.trim()).filter(Boolean) ?? [];
    const viewName = customPath.length ? customPath.at(-1)! : (interaction === "comment" ? "New (Comment)" : "New (DM)");
    const customFolders = customPath.length ? customPath.slice(0, -1) : null;
    const initial = new URL(page.url());
    const checkWorkspace = () => {
        signal?.throwIfAborted();
        const current = new URL(page.url());
        if (current.origin !== initial.origin || !origins.has(current.origin) || !isZendeskAgentUrl(current.href)) {
            throw new ZendeskDmViewError(`Open the approved Zendesk Agent Workspace and connect its browser sign-in before checking ${viewName}.`);
        }
        return current;
    };
    async function clickControl(target: Locator, name: string) {
        const visible = target.filter({ visible: true });
        try {
            await visible.click({ timeout });
        } catch {
            throw new ZendeskDmViewError(`Couldn't open "${name}" in Zendesk Views. Check that the saved agent can access the view and that its label is unique.`);
        }
        checkWorkspace();
    }
    async function expandFolder(name: string) {
        const label = page.getByText(name, { exact: true }).filter({ visible: true });
        const folder = label.locator("xpath=ancestor-or-self::*[@aria-expanded][1]");
        await label.first().waitFor({ state: "visible", timeout });
        if (await folder.count() === 1 && await folder.getAttribute("aria-expanded") === "true") return;
        await clickControl(await folder.count() === 1 ? folder : label, name);
    }

    checkWorkspace();
    if (!initial.pathname.startsWith("/agent/filters")) {
        // The Agent Home icon can be visible before the workspace is ready to handle clicks.
        await page.goto(new URL("/agent/filters", initial.origin).href, { waitUntil: "domcontentloaded", timeout });
        if (!checkWorkspace().pathname.startsWith("/agent/filters")) {
            throw new ZendeskDmViewError("Zendesk returned to another page while opening Views. Check the saved agent's access to Views.");
        }
    }
    const heading = page.getByRole("heading", {
        name: new RegExp(`(?:^|::)\\s*${escapeRegex(viewName)}\\s*$`, "i"),
    });
    if (await heading.filter({ visible: true }).count() === 0) {
        if (customFolders) {
            for (const [index, folder] of customFolders.entries()) {
                await expandFolder(folder);
                const next = customFolders[index + 1] ?? viewName;
                if (/^customer care$/i.test(folder) && !/^contact center$/i.test(next)) {
                    const contactCenter = page.getByText("Contact Center", { exact: true }).filter({ visible: true });
                    const nextTarget = page.getByText(next, { exact: true }).filter({ visible: true });
                    await contactCenter.or(nextTarget).first().waitFor({ state: "visible", timeout }).catch(() => undefined);
                    if (await nextTarget.count() === 0 && await contactCenter.count() === 1) await expandFolder("Contact Center");
                }
            }
            await clickControl(page.getByText(viewName, { exact: true }), viewName);
        } else {
            await expandFolder("Customer Care");
            const contactCenter = page.getByText("Contact Center", { exact: true }).filter({ visible: true });
            const socialMedia = page.getByText("Social Media", { exact: true }).filter({ visible: true });
            await contactCenter.or(socialMedia).first().waitFor({ state: "visible", timeout }).catch(() => undefined);
            if (await contactCenter.count() === 1) await expandFolder("Contact Center");
            await expandFolder("Social Media");
            await clickControl(page.getByText(viewName, { exact: true }), viewName);
        }
    }
    try {
        await heading.waitFor({ state: "visible", timeout });
        await page.locator(ticketTable).waitFor({ state: "visible", timeout });
    } catch {
        throw new ZendeskDmViewError(`Zendesk did not display the ${viewName} ticket table.`);
    }
    const viewUrl = checkWorkspace();
    if (!viewUrl.pathname.startsWith("/agent/filters/")) {
        throw new ZendeskDmViewError(`Zendesk did not open a saved ${viewName} view.`);
    }

    const rowSelector = `${ticketTable} tr[aria-describedby^="generic-table-row-"], ${ticketTable} a[href^="/agent/tickets/"]`;
    const rows = page.locator(rowSelector).filter({ visible: true });
    const commentReference = interaction === "comment" ? message.match(/^.*?\bQA-[0-9A-F]{6}\b/i)?.[0] : undefined;
    const runReference = commentReference?.match(/QA-[0-9A-F]{6}$/i)?.[0];
    const normalize = (value: string) => value.replace(/\s+/g, " ").toLowerCase();
    const expected = normalize(commentReference ?? "");
    const truncated = expected ? [2, 3, 4, 5].flatMap(length =>
        [`${expected.slice(0, -6 + length)}…`, `${expected.slice(0, -6 + length)}...`]) : [];
    async function readRows(wait: number) {
        await rows.first().waitFor({ state: "visible", timeout: wait }).catch(() => undefined);
        const listed = await rows.evaluateAll((elements, includeSubjects) => elements.map(element => ({
            id: element.getAttribute("aria-describedby")?.match(/^generic-table-row-(\d+)$/)?.[1]
                ?? element.getAttribute("href")?.match(/^\/agent\/tickets\/(\d+)(?:[?#].*)?$/)?.[1],
            labels: includeSubjects ? [element.textContent ?? "", element.getAttribute("title") ?? "",
                ...Array.from(element.querySelectorAll("[title], [aria-label]"), child =>
                    (child.getAttribute("title") ?? "") + " " + (child.getAttribute("aria-label") ?? ""))] : [],
        })), Boolean(commentReference));
        const tickets = new Map<string, number>();
        for (const { id, labels } of listed) {
            if (!id) continue;
            const normalized = labels.map(normalize);
            const score = expected && normalized.some(label => label.includes(expected)) ? 2
                : truncated.some(prefix => normalized.some(label => label.includes(prefix))) ? 1 : 0;
            tickets.set(id, Math.max(score, tickets.get(id) ?? 0));
        }
        return [...tickets].map(([id, score]) => ({ id, score }));
    }
    async function openTicket(id: string, navigationTimeout: number) {
        signal?.throwIfAborted();
        const url = new URL(`/agent/tickets/${id}`, initial.origin);
        await page.goto(url.href, { waitUntil: "domcontentloaded", timeout: navigationTimeout });
        if (checkWorkspace().pathname !== url.pathname) {
            throw new ZendeskDmViewError(`The saved Zendesk agent could not open a ticket listed in ${viewName}.`);
        }
    }
    let otherChannelTickets = 0;
    const exact = locateInstagramTicketMessage(page, message, interaction);
    const messageTimeout = Math.min(timeout, interaction === "comment" ? 10_000 : 4000);
    const neutralChannel = (channel: string) => channel.replace(/\b(?:via\s+)?channel integration\b/gi, "").trim() === "";
    const isDifferentChannel = (channel: string) => {
        // Zendesk's integration label describes the transport, not the social platform.
        if (neutralChannel(channel)) return false;
        const platform = channel.replace(/\b(?:via\s+)?channel integration\b/gi, "").trim();
        return platform !== "" &&
            (!/\bInstagram\b/i.test(platform) || (interaction === "comment" && /\b(?:DM|direct message)\b/i.test(platform)));
    };
    async function matchesTicket(id: string, navigationTimeout = timeout): Promise<boolean> {
        await openTicket(id, navigationTimeout);
        const label = page.locator(ticketChannel).filter({ visible: true }).first();
        const readChannel = async () => (await label.evaluateAll(elements => elements
            .flatMap(element => [element.textContent, element.getAttribute("title"), element.getAttribute("aria-label")])
            .join(" ").trim()));
        await label.or(page.locator(interaction === "comment" ? commentMessages : dmConversation).filter({ visible: true })).first()
            .waitFor({ state: "visible", timeout: Math.min(navigationTimeout, messageTimeout) }).catch(() => signal?.throwIfAborted());
        if (isDifferentChannel(await readChannel())) {
            otherChannelTickets += 1;
            return false;
        }
        const found = interaction === "comment"
            ? await exact.waitFor({ state: "visible", timeout: Math.min(navigationTimeout, messageTimeout) }).then(() => true, () => false)
            : await findInstagramDmInConversation(page, message, messageTimeout, signal);
        signal?.throwIfAborted();
        if (!found) return false;
        // Recheck late-rendered labels before accepting the conversation.
        const channel = await readChannel();
        if (isDifferentChannel(channel)) {
            otherChannelTickets += 1;
            return false;
        }
        return interaction === "comment" || /\bInstagram\b/i.test(channel)
            || (neutralChannel(channel) && /\bQA-[0-9A-F]{6}\b/i.test(message));
    }

    if (interaction === "comment") {
        const deadline = Date.now() + Math.min(timeout, 25_000);
        const inspected = new Set<string>();
        let fallbackCount = 0;
        while (Date.now() < deadline) {
            const listed = await readRows(Math.min(1000, Math.max(1, deadline - Date.now())));
            const hinted = listed.filter(row => row.score > 0).sort((a, b) => b.score - a.score);
            const candidates = hinted.length ? hinted : listed.filter(row => !inspected.has(row.id)).slice(0, maxCommentTickets - fallbackCount);
            for (const { id } of candidates) {
                const remaining = deadline - Date.now();
                if (remaining <= 0) break;
                inspected.add(id);
                if (!hinted.length) fallbackCount += 1;
                const candidateTimeout = hinted.length ? remaining : Math.min(remaining, 2500);
                const matched = await matchesTicket(id, candidateTimeout).catch(error => {
                    if (!(error instanceof Error) || error.name !== "TimeoutError") throw error;
                    return false;
                });
                if (matched && zendeskTicketId(checkWorkspace()) === id) return;
            }
            if (Date.now() >= deadline) break;
            await delay(Math.min(1000, deadline - Date.now()), undefined, { signal });
            if (Date.now() >= deadline) break;
            await page.goto(viewUrl.href, { waitUntil: "domcontentloaded", timeout: Math.max(1, deadline - Date.now()) });
            checkWorkspace();
        }
        if (checkWorkspace().href !== viewUrl.href) {
            await page.goto(viewUrl.href, { waitUntil: "domcontentloaded", timeout: Math.min(timeout, 5000) });
            checkWorkspace();
        }
        throw new ZendeskDmViewError(`No ticket in ${viewName} showed this run's exact Instagram comment${runReference ? ` (${runReference})` : ""}. Checked ${inspected.size} candidate ticket(s).`);
    }

    const candidates = (await readRows(Math.min(timeout, 10_000))).slice(0, maxTickets);
    for (const { id } of candidates) {
        if (!await matchesTicket(id)) continue;
        if (zendeskTicketId(checkWorkspace()) !== id) {
            throw new ZendeskDmViewError(`Zendesk left matched ticket #${id} before verification finished.`);
        }
        await exact.scrollIntoViewIfNeeded({ timeout: Math.min(timeout, 3000) }).catch(() => undefined);
        return;
    }
    throw new ZendeskDmViewError(`Checked the top ${candidates.length} tickets in ${viewName} and skipped ${otherChannelTickets} from another channel. No eligible ticket displayed the exact test DM in its conversation history.`);
}
