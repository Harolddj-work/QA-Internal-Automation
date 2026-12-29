import { setTimeout as delay } from "node:timers/promises";
import type { Locator, Page } from "playwright";
import { zendeskTicketId } from "./zendesk-dm-view.ts";

export class ZendeskTicketActionError extends Error {}

const navigationChangedDocument = /execution context was destroyed|cannot find context with specified id/i;

function escapeRegex(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function flexibleStatusSource(status: string): string {
    return escapeRegex(status.trim()).replace(/(?:\\-|\s)+/g, "[\\s-]+");
}

function locateZendeskStatusBadge(page: Page, status: string): Locator {
    const source = flexibleStatusSource(status);
    const badgeText = new RegExp(`^(?:status(?: category)?\\s*:\\s*)?${source}$`, "i");
    const statusContainers = '[data-test-id*="status" i], [role="status"], header, [data-garden-id*="tag" i], [data-garden-id*="badge" i]';
    return page.locator(statusContainers)
        .getByText(badgeText)
        .filter({ visible: true })
        .or(page.getByText(badgeText).and(page.locator(statusContainers)).filter({ visible: true }))
        .first();
}

async function checkRequiredZendeskFields(page: Page): Promise<void> {
    const fields = await page.getByText(/["“][\p{L}\p{N} /_-]+["”]\s+(?:needed|is required)\b/iu).filter({ visible: true })
        .evaluateAll(nodes => [...new Set(nodes.flatMap(node => Array.from(
            (node.textContent ?? "").matchAll(/["“]([\p{L}\p{N} /_-]+)["”]\s+(?:needed|is required)\b/giu),
            match => match[1]!.trim(),
        )))]).catch(error => {
            if (error instanceof Error && navigationChangedDocument.test(error.message)) return [];
            throw error;
        });
    if (fields.length) {
        throw new ZendeskTicketActionError(`Zendesk blocked submission. Required fields: ${fields.join(", ")}.`);
    }
}

function assertOnZendeskTicket(page: Page, origins: ReadonlySet<string>, actionLabel: string): { ticket: URL; ticketId: string } {
    const ticket = new URL(page.url());
    if (!origins.has(ticket.origin)) {
        throw new ZendeskTicketActionError(`Navigation URL is outside the configured approved origins before ${actionLabel}.`);
    }
    const ticketId = zendeskTicketId(ticket);
    if (!ticketId) {
        throw new ZendeskTicketActionError(`Open a Zendesk Agent Workspace ticket before ${actionLabel}.`);
    }
    return { ticket, ticketId };
}

const menuItemSelector = '[role="option"], [role="menuitem"], [role="treeitem"], li';

function exactTextRegex(value: string): RegExp {
    return new RegExp(`^\\s*${escapeRegex(value.trim())}\\s*$`);
}

function locateExactMenuItem(page: Page, label: string): Locator {
    // Match a menu item whose ENTIRE text equals `label`, so a folder name like
    // "Escalate to" under "All" never matches a subtitle inside a 2-line
    // "Your most used" entry such as "CRU\nEscalate to".
    return page.locator(menuItemSelector)
        .filter({ hasText: exactTextRegex(label) })
        .filter({ visible: true });
}

function locateMostUsedMacroItem(page: Page, macro: readonly string[]): Locator | null {
    if (macro.length < 2) return null;
    const leaf = macro.at(-1)!;
    const parentPath = macro.slice(0, -1).join(" > ");
    // Zendesk "Your most used" renders each shortcut as two lines:
    //   Card Operations (L3)
    //   Escalate to > Operation Group
    const pattern = new RegExp(`^\\s*${escapeRegex(leaf)}\\s+${escapeRegex(parentPath)}\\s*$`);
    return page.locator(menuItemSelector)
        .filter({ hasText: pattern })
        .filter({ visible: true });
}

export async function applyZendeskMacro(
    page: Page,
    macro: readonly string[],
    origins: ReadonlySet<string>,
    timeout: number,
    signal?: AbortSignal,
): Promise<void> {
    assertOnZendeskTicket(page, origins, "applying a macro");
    signal?.throwIfAborted();

    const trigger = page.getByRole("button", { name: /^Apply macro$/i })
        .or(page.getByText("Apply macro", { exact: true }))
        .or(page.locator('[data-test-id*="macro-menu" i], [data-test-id*="apply-macro" i]'))
        .filter({ visible: true })
        .first();
    try {
        await trigger.waitFor({ state: "visible", timeout });
        await trigger.click({ timeout });
    } catch {
        throw new ZendeskTicketActionError('Could not open Zendesk\'s "Apply macro" menu on the current ticket.');
    }

    const colonPath = macro.join("::");
    const arrowPath = macro.join(" > ");
    const fullColon = page.getByText(colonPath, { exact: true }).filter({ visible: true });
    const fullArrow = page.getByText(arrowPath, { exact: true }).filter({ visible: true });
    const mostUsedMatch = locateMostUsedMacroItem(page, macro);
    const firstFolderItem = locateExactMenuItem(page, macro[0]!);
    const firstTextFallback = page.getByText(macro[0]!, { exact: true }).filter({ visible: true });
    const leafSegment = locateExactMenuItem(page, macro.at(-1)!)
        .or(page.getByText(macro.at(-1)!, { exact: true }).filter({ visible: true }));

    let readyCandidate = fullColon.or(fullArrow).or(firstFolderItem).or(firstTextFallback);
    if (mostUsedMatch) readyCandidate = mostUsedMatch.or(readyCandidate);

    const menuReady = await readyCandidate.first()
        .waitFor({ state: "visible", timeout: Math.min(timeout, 4000) })
        .then(() => true, () => false);

    if (!menuReady) {
        const searchInput = page.locator(
            '[data-test-id*="macro" i] input, [role="combobox"][aria-label*="macro" i], input[placeholder*="macro" i], input[placeholder*="Search" i]',
        ).filter({ visible: true }).first();
        if (await searchInput.count() > 0) {
            await searchInput.fill(macro.at(-1)!, { timeout });
            const searchCandidate = mostUsedMatch
                ? mostUsedMatch.or(fullColon).or(fullArrow).or(leafSegment)
                : fullColon.or(fullArrow).or(leafSegment);
            await searchCandidate.first().waitFor({ state: "visible", timeout });
        }
    }

    if (mostUsedMatch && await mostUsedMatch.count() > 0) {
        await mostUsedMatch.first().click({ timeout });
    } else if (await fullColon.count() > 0) {
        await fullColon.first().click({ timeout });
    } else if (await fullArrow.count() > 0) {
        await fullArrow.first().click({ timeout });
    } else if (!menuReady && await leafSegment.count() > 0) {
        await leafSegment.first().click({ timeout });
    } else {
        for (const segment of macro) {
            signal?.throwIfAborted();
            const exactItem = locateExactMenuItem(page, segment);
            const fallbackItem = page.getByText(segment, { exact: true }).filter({ visible: true });
            try {
                await exactItem.or(fallbackItem).first().waitFor({ state: "visible", timeout });
                const chosen = await exactItem.count() > 0 ? exactItem.first() : fallbackItem.last();
                await chosen.scrollIntoViewIfNeeded({ timeout });
                await chosen.click({ timeout });
            } catch {
                throw new ZendeskTicketActionError(`Could not select macro segment "${segment}" in "${arrowPath}".`);
            }
        }
    }

    await delay(300, undefined, { signal });
}

export async function submitZendeskTicket(
    page: Page,
    status: string,
    origins: ReadonlySet<string>,
    timeout: number,
    signal?: AbortSignal,
): Promise<void> {
    const { ticket, ticketId } = assertOnZendeskTicket(page, origins, `submitting as ${status}`);
    signal?.throwIfAborted();

    const source = flexibleStatusSource(status);
    const submitName = new RegExp(`^Submit as ${source}$`, "i");
    const menuName = new RegExp(`^(?:Submit as )?${source}$`, "i");
    const submitTarget = page.getByRole("button", { name: submitName }).filter({ visible: true });

    let clickedSubmit = false;
    let submitTimedOut = false;

    if (await submitTarget.count() >= 1) {
        try {
            await submitTarget.first().click({ timeout, noWaitAfter: true });
            clickedSubmit = true;
        } catch (error) {
            await checkRequiredZendeskFields(page);
            if (!(error instanceof Error) || (error.name !== "TimeoutError" && !navigationChangedDocument.test(error.message))) throw error;
            submitTimedOut = error.name === "TimeoutError";
        }
    } else {
        const submitAny = page.getByRole("button", { name: /^Submit as /i }).filter({ visible: true }).first();
        const selector = page.getByRole("button", { name: /^(?:select|change|choose)(?: ticket)? (?:status|submission status)$/i })
            .or(submitAny.locator("xpath=following-sibling::button[1]"))
            .filter({ visible: true })
            .first();
        try {
            await selector.waitFor({ state: "visible", timeout });
        } catch {
            throw new ZendeskTicketActionError(`Could not find the Zendesk ticket submit status selector to submit as "${status}".`);
        }
        const controlled = await selector.getAttribute("aria-controls");
        const popup = controlled
            ? page.locator(`[id=${JSON.stringify(controlled)}]`).filter({ visible: true })
            : page.locator('[role="menu"], [role="listbox"], [data-test-id*="status-menu" i]').filter({ visible: true });
        const roles = (scope: Page | Locator) => scope.getByRole("option", { name: menuName })
            .or(scope.getByRole("menuitem", { name: menuName }))
            .or(scope.getByRole("menuitemradio", { name: menuName }));
        const selectable = roles(popup).or(roles(page)).filter({ visible: true });
        const popupText = popup.getByText(menuName).filter({ visible: true });

        if (await selectable.or(popupText).count() === 0) {
            await selector.click({ timeout });
        }
        try {
            await selectable.or(popupText).first().waitFor({ state: "visible", timeout });
            const scoped = roles(popup).filter({ visible: true });
            const option = await scoped.count() ? scoped.first() : await selectable.count() ? selectable.first() : popupText.first();
            await option.click({ timeout, noWaitAfter: true });
            clickedSubmit = true;
        } catch {
            throw new ZendeskTicketActionError(`Could not select "${status}" in the Zendesk ticket submit status menu.`);
        }

        // Some Zendesk workspaces submit immediately when selecting a status from the
        // menu; others only update the primary Submit button label. Wait briefly and
        // click the primary Submit button if the ticket is still open and unsaved.
        await delay(600, undefined, { signal });
        const afterMenu = new URL(page.url());
        if (afterMenu.origin === ticket.origin && zendeskTicketId(afterMenu) === ticketId) {
            await checkRequiredZendeskFields(page);
            const badgeVisible = await locateZendeskStatusBadge(page, status).isVisible().catch(() => false);
            if (!badgeVisible && await submitTarget.count() >= 1 && await submitTarget.first().isEnabled().catch(() => false)) {
                try {
                    await submitTarget.first().click({ timeout, noWaitAfter: true });
                } catch (error) {
                    await checkRequiredZendeskFields(page);
                    if (!(error instanceof Error) || (error.name !== "TimeoutError" && !navigationChangedDocument.test(error.message))) throw error;
                    submitTimedOut = error.name === "TimeoutError";
                }
            }
        }
    }

    const deadline = Date.now() + timeout;
    let navigatedAway = false;
    let confirmed = false;

    while (Date.now() < deadline) {
        signal?.throwIfAborted();
        const current = new URL(page.url());
        if (current.origin !== ticket.origin) {
            throw new ZendeskTicketActionError("Zendesk left the approved site while submitting the ticket.");
        }
        await checkRequiredZendeskFields(page);
        if (zendeskTicketId(current) !== ticketId) {
            navigatedAway = true;
            confirmed = true;
            break;
        }
        if (clickedSubmit && await locateZendeskStatusBadge(page, status).isVisible().catch(() => false)) {
            confirmed = true;
            break;
        }
        await delay(Math.min(150, Math.max(0, deadline - Date.now())), undefined, { signal });
    }

    if (!confirmed) {
        throw new ZendeskTicketActionError(submitTimedOut
            ? `Submit as "${status}" timed out before Zendesk confirmed the ticket update.`
            : `Zendesk did not confirm the ticket was saved as "${status}".`);
    }

    if (navigatedAway) {
        try {
            await page.goto(ticket.href, { waitUntil: "domcontentloaded", timeout });
        } catch {
            throw new ZendeskTicketActionError(`Zendesk submitted the ticket, but Workbench could not reopen it to confirm "${status}".`);
        }
    }

    const savedBadge = locateZendeskStatusBadge(page, status);
    try {
        await savedBadge.waitFor({ state: "visible", timeout });
    } catch {
        throw new ZendeskTicketActionError(`Zendesk did not display "${status}" on the saved ticket.`);
    }
}
