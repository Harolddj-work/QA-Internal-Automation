import type { Locator, Page } from "playwright";
import { isZendeskAgentUrl } from "./oauth.js";

const ticketTable = "#views_views-ticket-table";
const ticketChannel = '[data-test-id="omni-header-via-label"]';
const conversationMessages = '[role="log"], [data-test-id*="comment"], [data-test-id*="message-bubble"]';
const commentMessages = `${conversationMessages}, [data-test-id*="conversation"], [data-test-id*="message-body"], [data-test-id*="message-content"]`;
const maxTickets = 20;
const maxCommentTickets = 3;

export class ZendeskDmViewError extends Error {}

export function zendeskTicketId(url: URL): string | undefined {
    return isZendeskAgentUrl(url.href) ? url.pathname.match(/^\/agent\/tickets\/(\d+)(?:\/|$)/)?.[1] : undefined;
}

export function locateInstagramTicketMessage(page: Page, message: string, interaction?: "comment"): Locator {
    const scope = page.locator(interaction === "comment" ? commentMessages : conversationMessages);
    // Exact string matching normalizes the whitespace that Zendesk adds when
    // rendering a multiline reply as separate paragraphs.
    let exact = scope.getByText(message, { exact: true });
    const normalized = message.replace(/\s+/g, " ").trim();
    if (interaction === "comment" && /[\p{L}\p{N}]\.?$/u.test(normalized)) {
        const alternate = normalized.endsWith(".") ? normalized.slice(0, -1) : `${normalized}.`;
        exact = exact.or(scope.getByText(alternate, { exact: true }));
    }
    return exact.filter({ visible: true })
        .filter({ hasNot: page.locator('[contenteditable="true"], textarea') })
        .and(page.locator(':not([contenteditable="true"], [contenteditable="true"] *, textarea)')).first();
}

export async function openMatchingInstagramDm(
    page: Page,
    message: string,
    origins: ReadonlySet<string>,
    timeout: number,
    signal?: AbortSignal,
    interaction?: "comment",
): Promise<void> {
    const viewName = interaction === "comment" ? "New (Comment)" : "New (DM)";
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
        name: interaction === "comment" ? /(?:^|::)\s*New \(Comment\)\s*$/i : /(?:^|::)\s*New \(DM\)\s*$/i,
    });
    if (await heading.filter({ visible: true }).count() === 0) {
        await expandFolder("Customer Care");
        const contactCenter = page.getByText("Contact Center", { exact: true }).filter({ visible: true });
        const socialMedia = page.getByText("Social Media", { exact: true }).filter({ visible: true });
        await contactCenter.or(socialMedia).first().waitFor({ state: "visible", timeout }).catch(() => undefined);
        if (await contactCenter.count() === 1) await expandFolder("Contact Center");
        await expandFolder("Social Media");
        await clickControl(page.getByText(viewName, { exact: true }), viewName);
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
    await rows.first().waitFor({ state: "visible", timeout: Math.min(timeout, 10_000) }).catch(() => undefined);
    const ids = await rows.evaluateAll(elements => [...new Set(elements.flatMap(el => {
        const match = el.getAttribute("aria-describedby")?.match(/^generic-table-row-(\d+)$/)
            ?? el.getAttribute("href")?.match(/^\/agent\/tickets\/(\d+)(?:[?#].*)?$/);
        return match?.[1] ? [match[1]] : [];
    }))]);
    async function openTicket(id: string) {
        signal?.throwIfAborted();
        const url = new URL(`/agent/tickets/${id}`, initial.origin);
        await page.goto(url.href, { waitUntil: "domcontentloaded", timeout });
        if (checkWorkspace().pathname !== url.pathname) {
            throw new ZendeskDmViewError(`The saved Zendesk agent could not open a ticket listed in ${viewName}.`);
        }
    }
    if (interaction !== "comment" && ids.length > maxTickets) {
        throw new ZendeskDmViewError(`New (DM) has more than ${maxTickets} tickets on the current page. Narrow the sandbox view before checking a unique DM.`);
    }
    const candidates = interaction === "comment" ? ids.slice(0, maxCommentTickets) : ids;
    const matches: string[] = [];
    let otherChannelTickets = 0;
    const exact = locateInstagramTicketMessage(page, message, interaction);
    const messageTimeout = Math.min(timeout, interaction === "comment" ? 10_000 : 1200);
    const isDifferentChannel = (channel: string) => {
        // Zendesk's integration label describes the transport, not the social platform.
        const platform = interaction === "comment" ? channel.replace(/\b(?:via\s+)?channel integration\b/gi, "").trim() : channel;
        return platform !== "" &&
            (!/\bInstagram\b/i.test(platform) || (interaction === "comment" && /\b(?:DM|direct message)\b/i.test(platform)));
    };
    for (const id of candidates) {
        await openTicket(id);
        const label = page.locator(ticketChannel).filter({ visible: true }).first();
        if (interaction !== "comment") {
            try {
                await label.waitFor({ state: "visible", timeout });
            } catch {
                throw new ZendeskDmViewError(`Ticket #${id} in ${viewName} did not display its channel label.`);
            }
        }
        const readChannel = async () => (await label.evaluateAll(elements => elements
            .flatMap(element => [element.textContent, element.getAttribute("title"), element.getAttribute("aria-label")])
            .join(" ").trim()));
        if (isDifferentChannel(await readChannel())) {
            otherChannelTickets += 1;
            continue;
        }
        const found = await exact.waitFor({ state: "visible", timeout: messageTimeout }).then(() => true, () => false);
        signal?.throwIfAborted();
        if (found) {
            // The saved comment view and the full comment identify the ticket when
            // the channel label is generic or missing. Recheck late-rendered labels.
            const channel = await readChannel();
            if (isDifferentChannel(channel)) otherChannelTickets += 1;
            else if (interaction === "comment") return;
            else if (channel) matches.push(id);
        }
        if (matches.length > 1) break;
    }
    if (matches.length !== 1) {
        throw new ZendeskDmViewError(matches.length > 1
            ? `More than one Instagram ticket in ${viewName} contains this run's exact message.`
            : interaction === "comment"
                ? `Checked ${candidates.length} tickets at the top of ${viewName}. Skipped ${otherChannelTickets} with a different channel. None of the other tickets showed this run's exact comment in the conversation.`
                : "No Instagram ticket on the current New (DM) page contains this run's exact message. Check routing and ticket arrival before rerunning.");
    }
    const match = matches[0]!;
    if (interaction !== "comment" || !page.url().endsWith(`/agent/tickets/${match}`)) {
        await openTicket(match);
        if (interaction === "comment") await exact.waitFor({ state: "visible", timeout: messageTimeout });
    }
}
