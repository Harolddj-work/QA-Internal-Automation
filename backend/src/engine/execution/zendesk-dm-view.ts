import type { Locator, Page } from "playwright";
import { isZendeskAgentUrl } from "./oauth.js";

const ticketTable = "#views_views-ticket-table";
const ticketChannel = '[data-test-id="omni-header-via-label"]';
const conversationMessages = '[role="log"], [data-test-id*="comment"], [data-test-id*="message-bubble"]';
const maxTickets = 20;

export class ZendeskDmViewError extends Error {}

export async function openMatchingInstagramDm(
    page: Page,
    message: string,
    origins: ReadonlySet<string>,
    timeout: number,
    signal?: AbortSignal,
): Promise<void> {
    const initial = new URL(page.url());
    const checkWorkspace = () => {
        signal?.throwIfAborted();
        const current = new URL(page.url());
        if (current.origin !== initial.origin || !origins.has(current.origin) || !isZendeskAgentUrl(current.href)) {
            throw new ZendeskDmViewError("Open the approved Zendesk Agent Workspace and connect its browser sign-in before checking the DM.");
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
        await label.waitFor({ state: "visible", timeout }).catch(() => undefined);
        if (await folder.count() === 1 && await folder.getAttribute("aria-expanded") === "true") return;
        await clickControl(await folder.count() === 1 ? folder : label, name);
    }

    checkWorkspace();
    if (!initial.pathname.startsWith("/agent/filters")) {
        await clickControl(page.getByRole("link", { name: "Views", exact: true })
            .or(page.getByRole("button", { name: "Views", exact: true })), "Views");
    }
    const heading = page.getByRole("heading", { name: /(?:^|::)\s*New \(DM\)\s*$/i });
    if (await heading.filter({ visible: true }).count() === 0) {
        await expandFolder("Customer Care");
        const contactCenter = page.getByText("Contact Center", { exact: true }).filter({ visible: true });
        const socialMedia = page.getByText("Social Media", { exact: true }).filter({ visible: true });
        await contactCenter.or(socialMedia).first().waitFor({ state: "visible", timeout }).catch(() => undefined);
        if (await contactCenter.count() === 1) await expandFolder("Contact Center");
        await expandFolder("Social Media");
        await clickControl(page.getByText("New (DM)", { exact: true }), "New (DM)");
    }
    try {
        await heading.waitFor({ state: "visible", timeout });
        await page.locator(ticketTable).waitFor({ state: "visible", timeout });
    } catch {
        throw new ZendeskDmViewError("Zendesk did not display the New (DM) ticket table.");
    }
    const viewUrl = checkWorkspace();
    if (!viewUrl.pathname.startsWith("/agent/filters/")) {
        throw new ZendeskDmViewError("Zendesk did not open a saved New (DM) view.");
    }

    const rows = page.locator(`${ticketTable} tr[aria-describedby^="generic-table-row-"], ${ticketTable} a[href^="/agent/tickets/"]`);
    await rows.first().waitFor({ state: "visible", timeout: Math.min(timeout, 10_000) }).catch(() => undefined);
    const ids = await rows.evaluateAll(elements => [...new Set(elements.flatMap(el => {
        const match = el.getAttribute("aria-describedby")?.match(/^generic-table-row-(\d+)$/)
            ?? el.getAttribute("href")?.match(/^\/agent\/tickets\/(\d+)(?:[?#].*)?$/);
        return match?.[1] ? [match[1]] : [];
    }))]);
    if (ids.length > maxTickets) {
        throw new ZendeskDmViewError(`New (DM) has more than ${maxTickets} tickets on the current page. Narrow the sandbox view before checking a unique DM.`);
    }
    const matches: string[] = [];
    async function openTicket(id: string) {
        signal?.throwIfAborted();
        const url = new URL(`/agent/tickets/${id}`, initial.origin);
        await page.goto(url.href, { waitUntil: "domcontentloaded", timeout });
        if (checkWorkspace().pathname !== url.pathname) {
            throw new ZendeskDmViewError("The saved Zendesk agent could not open a ticket listed in New (DM).");
        }
    }
    for (const id of ids) {
        await openTicket(id);
        try {
            await page.locator(ticketChannel).waitFor({ state: "visible", timeout });
        } catch {
            throw new ZendeskDmViewError("A ticket in New (DM) did not finish loading, so the match could not be verified.");
        }
        const channel = await page.locator(ticketChannel).innerText({ timeout });
        if (!/\bInstagram\b/i.test(channel)) continue;
        const exact = page.locator(conversationMessages).getByText(message, { exact: true }).filter({ visible: true });
        const found = await exact.first().waitFor({ state: "visible", timeout: Math.min(timeout, 1200) })
            .then(() => true, () => false);
        if (found) matches.push(id);
        if (matches.length > 1) break;
    }
    if (matches.length !== 1) {
        throw new ZendeskDmViewError(matches.length > 1
            ? "More than one Instagram ticket in New (DM) contains this run's exact message."
            : "No Instagram ticket on the current New (DM) page contains this run's exact message. Check routing and ticket arrival before rerunning.");
    }
    await openTicket(matches[0]!);
}
