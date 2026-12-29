import { setTimeout as delay } from "node:timers/promises";
import type { Locator, Page } from "playwright";
import type { SocialFcrTicketField } from "../conversion/utils/social-fcr.ts";
import { locateInstagramTicketMessage, zendeskTicketId } from "./zendesk-dm-view.ts";
import { isInstagramPostUrl } from "./browser-account-session.ts";

export class SocialFcrError extends Error {}

export interface InstagramFcrReply {
    ticketUrl: string;
    postUrl: string;
    comment: string;
    reply: string;
}

const closedStatus = /^(?:status(?: category)?\s*:\s*)?Closed$/i;

export function locateClosedZendeskStatus(page: Page): Locator {
    return page.locator('[data-test-id*="status" i], [aria-label="Closed" i], [role="status"], header')
        .getByText(closedStatus).filter({ visible: true })
        .or(page.getByText(closedStatus, { exact: true }).and(page.locator('[data-test-id*="status" i], [aria-label="Closed" i], [role="status"]')).filter({ visible: true }))
        .first();
}

export async function verifyClosedZendeskTicket(page: Page, ticketUrl: string, timeout: number): Promise<Locator> {
    const ticket = new URL(ticketUrl);
    const current = new URL(page.url());
    if (!zendeskTicketId(ticket) || current.origin !== ticket.origin || zendeskTicketId(current) !== zendeskTicketId(ticket)) {
        throw new SocialFcrError("The Zendesk tab must display the same ticket that received the Instagram reply.");
    }
    const status = locateClosedZendeskStatus(page);
    try {
        await status.waitFor({ state: "visible", timeout });
    } catch {
        throw new SocialFcrError("Zendesk did not display Closed on the linked ticket.");
    }
    return status;
}

async function chooseClosedSubmissionStatus(page: Page, timeout: number): Promise<void> {
    const submit = page.getByRole("button", { name: /^Submit as /i }).filter({ visible: true });
    const selector = page.getByRole("button", { name: /^(?:select|change|choose)(?: ticket)? (?:status|submission status)$/i })
        .or(submit.locator("xpath=following-sibling::button[1]")).filter({ visible: true });
    await selector.waitFor({ state: "visible", timeout });
    const controlled = await selector.getAttribute("aria-controls");
    const popup = controlled
        ? page.locator(`[id=${JSON.stringify(controlled)}]`).filter({ visible: true })
        : page.locator('[role="menu"], [role="listbox"], [data-test-id*="status-menu" i]').filter({ visible: true });
    const name = /^(?:Submit as )?Closed$/i;
    const roles = (scope: Page | Locator) => scope.getByRole("option", { name })
        .or(scope.getByRole("menuitem", { name }))
        .or(scope.getByRole("menuitemradio", { name }));
    const selectable = roles(popup).or(roles(page)).filter({ visible: true });
    const popupText = popup.getByText(name).filter({ visible: true });
    if (await selectable.or(popupText).count() === 0) await selector.click({ timeout });
    try {
        await selectable.or(popupText).first().waitFor({ state: "visible", timeout });
        const scoped = roles(popup).filter({ visible: true });
        const option = await scoped.count() ? scoped : await selectable.count() ? selectable : popupText;
        await option.click({ timeout });
    } catch {
        throw new SocialFcrError("Could not select a unique Closed option in the ticket's submit status menu.");
    }
}

async function readPublicReply(composer: Locator): Promise<string | undefined> {
    return composer.evaluateAll(elements => {
        const [element] = elements;
        if (elements.length !== 1 || !(element instanceof HTMLElement)) return undefined;
        return (element instanceof HTMLTextAreaElement ? element.value : element.innerText).trim();
    });
}

async function waitForMacroReply(
    composer: Locator, publicMode: Locator, macroName: string, timeout: number, signal?: AbortSignal,
): Promise<string> {
    const deadline = Date.now() + timeout;
    let previous: string | undefined;
    while (Date.now() < deadline) {
        signal?.throwIfAborted();
        const reply = await publicMode.count() === 1 ? await readPublicReply(composer) : undefined;
        if (reply && reply === previous) return reply;
        previous = reply;
        const remaining = deadline - Date.now();
        if (remaining > 0) await delay(Math.min(150, remaining), undefined, { signal });
    }
    throw new SocialFcrError(`The "${macroName}" macro did not populate the public Instagram reply editor within ${Math.round(timeout / 1000)} seconds. Check that this macro has a reply body for this channel.`);
}

async function checkRequiredZendeskFields(page: Page): Promise<void> {
    const fields = await page.getByText(/["“][\p{L}\p{N} /_-]+["”]\s+(?:needed|is required)\b/iu).filter({ visible: true })
        .evaluateAll(nodes => [...new Set(nodes.flatMap(node => Array.from(
            (node.textContent ?? "").matchAll(/["“]([\p{L}\p{N} /_-]+)["”]\s+(?:needed|is required)\b/giu), match => match[1]!.trim(),
        )))]);
    if (fields.length) {
        throw new SocialFcrError(`Zendesk blocked submission. Required fields: ${fields.join(", ")}. The public reply was not confirmed.`);
    }
}

async function scrollFcrRegion(anchor: Locator, fromField: boolean, reset: boolean): Promise<boolean> {
    return anchor.evaluateAll((nodes, { fromField, reset }) => {
        if (nodes.length !== 1) return false;
        const node = nodes[0]!;
        const candidates = fromField ? [] : [node, ...node.querySelectorAll("*")];
        if (fromField) {
            for (let parent = node.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
                candidates.push(parent);
            }
        }
        const region = candidates.find(element => element.clientHeight > 0 && element.scrollHeight > element.clientHeight + 1
            && /^(?:auto|scroll|overlay)$/.test(getComputedStyle(element).overflowY));
        if (!region) return false;
        const previous = region.scrollTop;
        region.scrollTop = reset ? 0 : previous + Math.max(40, Math.floor(region.clientHeight * 0.8));
        return region.scrollTop !== previous;
    }, { fromField, reset });
}

async function revealFcrItem(target: Locator, region: Locator, fromField: boolean, timeout: number): Promise<void> {
    if (await target.count() > 0 || await region.count() !== 1) return;
    const deadline = Date.now() + timeout;
    let reset = true;
    while (Date.now() < deadline && await target.count() === 0) {
        const moved = await scrollFcrRegion(region, fromField, reset);
        if (!moved && !reset) break;
        reset = false;
        await delay(Math.min(100, Math.max(0, deadline - Date.now())));
    }
}

async function findFcrFieldControl(page: Page, field: SocialFcrTicketField, timeout: number): Promise<Locator> {
    const name = new RegExp(`^${field}\\s*\\*?$`, "i");
    const controls = field === "CIF Field"
        ? 'input:not([type="hidden"]), textarea'
        : 'select, [role="combobox"], button[aria-haspopup], [data-garden-id="dropdowns.combobox.trigger"]';
    const named = page.getByLabel(name).and(page.locator(controls))
        .or(field === "CIF Field" ? page.getByRole("textbox", { name })
            : page.getByRole("combobox", { name }).or(page.getByRole("button", { name }))).filter({ visible: true });
    const labels = page.getByText(name).filter({ visible: true });
    const target = named.or(labels);
    const cifLabel = page.getByText(/^CIF Field\s*\*?$/i).filter({ visible: true });
    const panelAnchor = await cifLabel.count() === 1 ? cifLabel : page.getByText(/^Priority\s*\*?$/i).filter({ visible: true });
    await revealFcrItem(target, panelAnchor, true, timeout);
    await target.first().waitFor({ state: "visible", timeout });
    if (await named.count() === 1) return named;

    // A page-wide ancestor can lead to an unrelated dropdown such as Skills.
    // For an unlabelled control, require one local wrapper and one control in it.
    const wrappers = [
        labels.locator('xpath=ancestor::*[starts-with(@data-test-id,"ticket-fields-")][1]'),
        labels.locator("xpath=parent::*"),
        labels.locator("xpath=parent::*/parent::*"),
    ];
    for (const wrapper of wrappers) {
        if (await wrapper.count() !== 1) continue;
        const otherField = wrapper.locator('label, [data-garden-id="forms.field.label"]').filter({ visible: true })
            .filter({ hasNotText: name });
        if (await otherField.count() > 0) continue;
        const candidates = wrapper.locator(controls).filter({ visible: true });
        if (await candidates.count() !== 1) continue;
        const label = wrapper.getByText(name).filter({ visible: true });
        if (await label.count() !== 1) continue;
        const [labelBox, controlBox] = await Promise.all([label.boundingBox(), candidates.boundingBox()]);
        if (!labelBox || !controlBox) continue;
        const below = controlBox.y >= labelBox.y - 4 && controlBox.y <= labelBox.y + labelBox.height + 36
            && labelBox.x < controlBox.x + controlBox.width && labelBox.x + labelBox.width > controlBox.x;
        const beside = controlBox.x >= labelBox.x + labelBox.width - 4 && controlBox.x <= labelBox.x + labelBox.width + 32
            && controlBox.y < labelBox.y + labelBox.height && controlBox.y + controlBox.height > labelBox.y;
        if (!below && !beside) continue;
        const labelled = await candidates.evaluate(element => {
            const ownLabel = element.getAttribute("aria-label");
            if (ownLabel) return [ownLabel.trim()];
            return (element.getAttribute("aria-labelledby") ?? "").split(/\s+/)
                .map(id => document.getElementById(id)?.textContent?.trim())
                .filter(Boolean);
        });
        if (!labelled.length || labelled.some(label => name.test(label ?? ""))) return candidates;
    }
    throw new SocialFcrError(`Could not identify the ${field} control beside its label in the Zendesk ticket fields.`);
}

async function selectFcrDropdownValue(page: Page, control: Locator, field: SocialFcrTicketField, value: string, timeout: number): Promise<void> {
    const trigger = await control.evaluate(element => {
        const bounds = element.getBoundingClientRect();
        return {
            left: bounds.left, right: bounds.right, top: bounds.top, bottom: bounds.bottom,
            menu: element.getAttribute("aria-controls") || element.getAttribute("aria-owns"),
            expanded: element.getAttribute("aria-expanded") === "true",
        };
    }, undefined, { timeout });
    if (!trigger.expanded) await control.click({ timeout }).catch(() => {
        throw new SocialFcrError(`Could not open the ${field} dropdown in the Zendesk ticket panel.`);
    });

    // Garden may replace the trigger with a focused input when the dropdown opens.
    const marker = "data-qa-fcr-search";
    await page.waitForFunction(({ trigger, marker }) => {
        const active = document.activeElement;
        if (!(active instanceof HTMLInputElement) || active.disabled || active.readOnly || !["text", "search"].includes(active.type)) return false;
        const bounds = active.getBoundingClientRect();
        const overlaps = bounds.left < trigger.right && bounds.right > trigger.left
            && bounds.top < trigger.bottom + 6 && bounds.bottom > trigger.top - 6;
        if (overlaps) active.setAttribute(marker, "");
        return overlaps;
    }, { trigger, marker }, { timeout: Math.min(1_000, timeout) }).catch(() => undefined);
    const focused = page.locator(`input[${marker}]:focus`).filter({ visible: true });
    try {
        const menuId = await focused.evaluateAll(nodes => nodes[0]?.getAttribute("aria-controls") || nodes[0]?.getAttribute("aria-owns"))
            ?? await control.evaluateAll(nodes => nodes[0]?.getAttribute("aria-controls") || nodes[0]?.getAttribute("aria-owns"))
            ?? trigger.menu;
        const visibleMenus = page.locator('[role="listbox"], [role="menu"], [data-garden-id="dropdowns.menu"], [data-garden-id="dropdowns.combobox.listbox"]').filter({ visible: true });
        const linkedMenu = menuId ? page.locator(`[id=${JSON.stringify(menuId)}]`).filter({ visible: true }) : undefined;
        const menu = linkedMenu && await linkedMenu.count() === 1 ? linkedMenu : visibleMenus;
        const option = menu.getByRole("option", { name: value, exact: true })
            .or(menu.getByRole("menuitem", { name: value, exact: true }))
            .or(menu.getByText(value, { exact: true })
                .locator('xpath=ancestor-or-self::*[@data-garden-id="dropdowns.combobox.option" or @data-garden-id="dropdowns.menu_item"][1]'))
            .filter({ visible: true });
        const editableInput = 'input:not([readonly]):not([disabled]):is([type="text"], [type="search"], :not([type]))';
        const inControl = control.and(page.locator(editableInput)).or(control.locator(editableInput)).filter({ visible: true });
        const inMenu = menu.locator(editableInput).filter({ visible: true });
        const linkedInput = menuId ? page.locator(`${editableInput}[aria-controls=${JSON.stringify(menuId)}]:focus`) : inControl;
        const fallbackSearch = inControl.or(inMenu).or(linkedInput).filter({ visible: true });
        await menu.or(focused).or(fallbackSearch).first().waitFor({ state: "visible", timeout }).catch(() => {
            throw new SocialFcrError(`The ${field} dropdown opened without a detectable option list or search input.`);
        });
        let searched = false;
        if (await option.count() === 0) {
            const search = await focused.count() === 1 ? focused : fallbackSearch;
            if (await search.count() === 1) {
                await search.fill(value, { timeout }).catch(() => {
                    throw new SocialFcrError(`The ${field} dropdown search input could not be filled.`);
                });
                searched = true;
            }
        }
        await revealFcrItem(option, menu, false, timeout);
        try {
            await option.first().waitFor({ state: "visible", timeout });
        } catch {
            throw new SocialFcrError(searched
                ? `Searched the ${field} dropdown for "${value}", but Zendesk did not show an exact option.`
                : `The ${field} dropdown did not show "${value}" and no unique search input was available.`);
        }
        await option.click({ timeout }).catch(() => {
            throw new SocialFcrError(`Zendesk showed the ${field} option "${value}", but Workbench could not select it uniquely.`);
        });
    } finally {
        await page.locator(`[${marker}]`).evaluateAll((nodes, attr) => nodes.forEach(node => node.removeAttribute(attr)), marker).catch(() => undefined);
    }
}

async function setFcrTicketFields(
    page: Page, fields: readonly { field: SocialFcrTicketField; value: string }[], timeout: number,
): Promise<void> {
    for (const { field, value } of fields) {
        let control: Locator;
        try {
            control = await findFcrFieldControl(page, field, timeout);
            await control.scrollIntoViewIfNeeded({ timeout });
        } catch {
            throw new SocialFcrError(`Could not identify the ${field} control beside its label in the Zendesk ticket fields.`);
        }
        if (await currentFcrFieldValue(control) === value) continue;

        try {
            if (field === "CIF Field") {
                await control.fill(value, { timeout });
            } else if (await control.evaluate(element => element instanceof HTMLSelectElement)) {
                await control.selectOption({ label: value }, { timeout });
            } else {
                await selectFcrDropdownValue(page, control, field, value, timeout);
            }
        } catch (error) {
            // The dropdown can close and replace its option while Playwright is finishing the click.
            if (await currentFcrFieldValue(control) !== value) {
                if (error instanceof SocialFcrError) throw error;
                throw new SocialFcrError(`Could not choose the configured ${field} value from its Zendesk control.`);
            }
        }
        const deadline = Date.now() + timeout;
        while (await currentFcrFieldValue(control) !== value) {
            if (Date.now() >= deadline) throw new SocialFcrError(`Zendesk did not display the configured ${field} value after selection.`);
            await delay(100);
        }
    }
}

async function currentFcrFieldValue(control: Locator): Promise<string | undefined> {
    return control.evaluateAll(elements => {
        const [element] = elements;
        if (elements.length !== 1 || !(element instanceof HTMLElement)) return undefined;
        if (element instanceof HTMLSelectElement) return element.selectedOptions[0]?.label.trim();
        if (element.getAttribute("aria-expanded") === "true"
            || element.closest('[role="combobox"][aria-expanded="true"]')
            || element.querySelector('input[aria-expanded="true"], [role="combobox"][aria-expanded="true"]')) return undefined;
        const displayed = element.querySelector('[data-garden-id="dropdowns.combobox.value"]');
        if (displayed?.textContent?.trim()) return displayed.textContent.trim();
        if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) return element.value.trim();
        const input = element.querySelector('input:not([type="hidden"])');
        if (input instanceof HTMLInputElement && input.value.trim()) return input.value.trim();
        return element.innerText.trim().replace(/\s+/g, " ");
    });
}

export async function submitInstagramFcrReply(
    page: Page, ticketUrl: string, macro: readonly string[], timeout: number, onSubmit: () => void, onApplyMacro?: () => void,
    signal?: AbortSignal, ticketFields: readonly { field: SocialFcrTicketField; value: string }[] = [],
): Promise<string> {
    const ticket = new URL(ticketUrl);
    const current = new URL(page.url());
    if (!zendeskTicketId(ticket) || current.origin !== ticket.origin || zendeskTicketId(current) !== zendeskTicketId(ticket)) {
        throw new SocialFcrError("Open the matched Zendesk ticket before applying the Instagram reply macro.");
    }
    const publicMode = page.getByRole("button", { name: "Reply on Instagram", exact: true }).filter({ visible: true });
    if (await publicMode.count() !== 1) {
        await page.getByRole("button", { name: "Internal note", exact: true }).click({ timeout });
        await page.getByText("Reply on Instagram", { exact: true }).filter({ visible: true }).click({ timeout });
    }
    await publicMode.waitFor({ state: "visible", timeout });
    const editable = '[contenteditable="true"], [contenteditable="plaintext-only"]';
    const scoped = publicMode.locator(`xpath=ancestor::*[.//*[@contenteditable="true" or @contenteditable="plaintext-only" or self::textarea]][1]`)
        .locator(`${editable}, textarea`).filter({ visible: true });
    const composer = await scoped.count() === 1 ? scoped : page.locator(editable).filter({ visible: true });
    await composer.waitFor({ state: "visible", timeout });
    const draft = await readPublicReply(composer);
    if (draft === undefined) throw new SocialFcrError("Could not identify one public Instagram reply editor on the matched ticket.");
    if (draft) {
        throw new SocialFcrError("The Instagram reply editor already contains a draft. Clear it or run with a new sandbox ticket before applying the Intro macro.");
    }
    await page.getByText("Apply macro", { exact: true }).filter({ visible: true }).click({ timeout });
    const fullPath = page.getByText(macro.join("::"), { exact: true }).filter({ visible: true });
    if (await fullPath.count() === 1) {
        onApplyMacro?.();
        await fullPath.click({ timeout });
    } else {
        for (const [index, segment] of macro.entries()) {
            if (index === macro.length - 1) onApplyMacro?.();
            await page.getByText(segment, { exact: true }).filter({ visible: true }).click({ timeout });
        }
    }
    const reply = await waitForMacroReply(composer, publicMode, macro.at(-1) ?? "selected", timeout, signal);
    await setFcrTicketFields(page, ticketFields, timeout);
    const submitClosed = page.getByRole("button", { name: "Submit as Closed", exact: true }).filter({ visible: true });
    if (await submitClosed.count() !== 1) {
        await chooseClosedSubmissionStatus(page, timeout);
    }
    await publicMode.waitFor({ state: "visible", timeout });
    if (await readPublicReply(composer) !== reply) {
        throw new SocialFcrError("The public reply changed while selecting Closed. Verify the macro before submitting.");
    }
    signal?.throwIfAborted();
    onSubmit();
    try {
        await submitClosed.click({ timeout });
    } catch (error) {
        await checkRequiredZendeskFields(page);
        throw error;
    }
    const published = locateInstagramTicketMessage(page, reply, "comment");
    const deadline = Date.now() + timeout;
    let submitted = false;
    while (Date.now() < deadline) {
        signal?.throwIfAborted();
        const current = new URL(page.url());
        if (current.origin !== ticket.origin) throw new SocialFcrError("Zendesk left the approved site while submitting the ticket.");
        await checkRequiredZendeskFields(page);
        if (zendeskTicketId(current) !== zendeskTicketId(ticket)
            || (await published.isVisible() && await locateClosedZendeskStatus(page).isVisible() && !await readPublicReply(composer))) {
            submitted = true;
            break;
        }
        await delay(Math.min(150, Math.max(0, deadline - Date.now())), undefined, { signal });
    }
    if (!submitted) {
        throw new SocialFcrError("Zendesk did not confirm the public reply was saved. Check the original ticket before retrying.");
    }
    await page.goto(ticket.href, { waitUntil: "domcontentloaded", timeout });
    await verifyClosedZendeskTicket(page, ticket.href, timeout);
    await published.waitFor({ state: "visible", timeout }).catch(() => {
        throw new SocialFcrError("The ticket is Closed, but its saved Zendesk conversation did not show the public reply. Check the ticket before retrying.");
    });
    return reply;
}

export async function verifyInstagramFcrReply(
    page: Page, record: InstagramFcrReply, timeout: number,
): Promise<{ comment: Locator; reply: Locator }> {
    const current = new URL(page.url());
    const post = new URL(record.postUrl);
    if (!isInstagramPostUrl(current.href) || current.origin !== post.origin ||
        current.pathname.replace(/\/$/, "") !== post.pathname.replace(/\/$/, "")) {
        throw new SocialFcrError("The Instagram reply check must open the same post that received the original comment.");
    }
    const comment = page.getByText(record.comment, { exact: true }).filter({ visible: true })
        .and(page.locator(':not([contenteditable="true"], [contenteditable="true"] *, textarea)'));
    const moreComments = page.getByRole("button", { name: /^(?:view all comments|load more comments|show more comments)$/i })
        .filter({ visible: true });
    for (let loads = 0; loads < 3 && !(await comment.isVisible()) && await moreComments.count() === 1; loads += 1) {
        await moreComments.click({ timeout });
        if (await comment.waitFor({ state: "visible", timeout: Math.min(500, timeout) }).then(() => true, () => false)) break;
    }
    await comment.waitFor({ state: "visible", timeout }).catch(() => {
        throw new SocialFcrError("Timed out locating this run's original comment on the Instagram post.");
    });
    const thread = comment.locator('xpath=ancestor::*[self::li or @role="listitem" or @data-comment-id][1]');
    if (await thread.count() !== 1) throw new SocialFcrError("Could not identify the reply thread for this run's Instagram comment.");
    await comment.scrollIntoViewIfNeeded({ timeout });
    const replies = thread.getByRole("button", { name: /^(?:view|show)(?: all| more)?(?: \d+| \(\d+\))? repl(?:y|ies)(?: \(\d+\))?$/i }).filter({ visible: true });
    if (await replies.count() === 1) await replies.click({ timeout });
    const reply = thread.getByText(record.reply, { exact: true }).filter({ visible: true })
        .and(page.locator(':not([contenteditable="true"], [contenteditable="true"] *, textarea)'));
    await reply.waitFor({ state: "visible", timeout }).catch(() => {
        throw new SocialFcrError("Timed out finding the exact Zendesk reply under this run's Instagram comment.");
    });
    return { comment, reply };
}
