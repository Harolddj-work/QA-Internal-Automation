import { setTimeout as delay } from "node:timers/promises";
import type { Locator, Page } from "playwright";

export class ZendeskTicketFieldError extends Error {}

type TicketField = { field: string; value: string; kind: "text" | "dropdown"; preferEnd?: boolean };
const panelMarker = "data-qa-zendesk-ticket-fields";
const gardenDropdown = '[data-garden-id="forms.faux_input"]';

async function scrollFieldRegion(anchor: Locator, destination: "top" | "next" | "bottom"): Promise<boolean> {
    return anchor.evaluateAll((nodes, destination) => {
        if (nodes.length !== 1) return false;
        const node = nodes[0]!;
        const candidates = [node, ...node.querySelectorAll("*")];
        const region = candidates.find(element => element.clientHeight > 0 && element.scrollHeight > element.clientHeight + 1
            && /^(?:auto|scroll|overlay)$/.test(getComputedStyle(element).overflowY));
        if (!region) return false;
        const previous = region.scrollTop;
        region.scrollTop = destination === "top" ? 0 : destination === "bottom"
            ? region.scrollHeight : previous + Math.max(40, Math.floor(region.clientHeight * 0.8));
        return region.scrollTop !== previous;
    }, destination);
}

async function revealFieldItem(target: Locator, region: Locator, timeout: number): Promise<void> {
    if (await target.count() > 0 || await region.count() !== 1) return;
    const deadline = Date.now() + timeout;
    let reset = true;
    while (Date.now() < deadline && await target.count() === 0) {
        const moved = await scrollFieldRegion(region, reset ? "top" : "next");
        if (!moved && !reset) break;
        reset = false;
        await delay(Math.min(100, Math.max(0, deadline - Date.now())));
    }
}

function exactFieldLabel(field: string): RegExp {
    const escaped = field.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`^${escaped}\\s*\\*?$`, "i");
}

async function locateTicketFieldsPanel(page: Page, fields: readonly TicketField[], timeout: number): Promise<Locator> {
    const anchors = ["Requester", "Assignee", "Form", ...fields.map(entry => entry.field)];
    const labels = anchors.map(field => exactFieldLabel(field).source).join("|");
    const candidates = page.getByText(new RegExp(labels, "i")).filter({ visible: true });
    await candidates.first().waitFor({ state: "visible", timeout });
    const found = await candidates.evaluateAll((nodes, marker) => {
        const counts = new Map<Element, Set<string>>();
        for (const label of nodes) {
            for (let panel = label.parentElement; panel && panel !== document.body; panel = panel.parentElement) {
                const bounds = panel.getBoundingClientRect();
                if (bounds.left > innerWidth * 0.25 || bounds.right > innerWidth * 0.6) break;
                if (panel.clientHeight < 100 || !/^(?:auto|scroll|overlay|hidden)$/.test(getComputedStyle(panel).overflowY)) continue;
                const labelsInPanel = counts.get(panel) ?? new Set<string>();
                labelsInPanel.add(label.textContent?.trim().toLowerCase() ?? "");
                counts.set(panel, labelsInPanel);
            }
        }
        const ranked = [...counts].filter(([, names]) => names.size >= 2)
            .sort(([left, l], [right, r]) => r.size - l.size || left.clientHeight - right.clientHeight);
        const panel = ranked[0]?.[0];
        if (!panel) return false;
        panel.setAttribute(marker, "");
        panel.scrollTo({ top: 0, behavior: "instant" });
        return true;
    }, panelMarker);
    if (!found) throw new ZendeskTicketFieldError("Could not identify the left Zendesk ticket fields panel.");
    const panel = page.locator(`[${panelMarker}]`);
    await panel.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    return panel;
}

async function centerField(panel: Locator, control: Locator, timeout: number): Promise<void> {
    const [bounds, target] = await Promise.all([panel.boundingBox({ timeout }), control.boundingBox({ timeout })]);
    if (!bounds || !target) return;
    await panel.evaluate((element, offset) => element.scrollBy({ top: offset, behavior: "instant" }),
        target.y + target.height / 2 - (bounds.y + bounds.height / 2), { timeout });
    await panel.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => resolve())), undefined, { timeout });
}

async function findFieldControl(panel: Locator, { field, kind }: TicketField, timeout: number): Promise<Locator> {
    const name = exactFieldLabel(field);
    const controls = kind === "text"
        ? 'input:not([type="hidden"]), textarea'
        : 'select, [role="combobox"], button[aria-haspopup], [data-garden-id="dropdowns.combobox.trigger"]';
    const named = panel.getByLabel(name).and(panel.locator(controls))
        .or(kind === "text" ? panel.getByRole("textbox", { name })
            : panel.getByRole("combobox", { name }).or(panel.getByRole("button", { name }))).filter({ visible: true });
    const labels = panel.getByText(name).filter({ visible: true });
    const target = named.or(labels);
    await revealFieldItem(target, panel, timeout);
    await target.first().waitFor({ state: "visible", timeout });
    if (await named.count() === 1) return named;

    // The fallback stays in the ticket panel and requires a local label/control pair.
    const wrappers = [
        labels.locator('xpath=ancestor::*[starts-with(@data-test-id,"ticket-fields-")][1]'),
        labels.locator("xpath=parent::*"),
        labels.locator("xpath=parent::*/parent::*"),
    ];
    for (const wrapper of wrappers) {
        const scoped = wrapper.and(panel.locator("*"));
        if (await scoped.count() !== 1) continue;
        const otherField = scoped.locator('label, [data-garden-id="forms.field.label"]').filter({ visible: true })
            .filter({ hasNotText: name });
        if (await otherField.count() > 0) continue;
        const candidates = scoped.locator(controls).filter({ visible: true });
        if (await candidates.count() !== 1) continue;
        const label = scoped.getByText(name).filter({ visible: true });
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
    throw new ZendeskTicketFieldError(`Could not identify the ${field} control beside its label in the Zendesk ticket fields.`);
}

async function selectFieldDropdownValue(
    page: Page, control: Locator, { field, value, preferEnd }: TicketField, timeout: number,
): Promise<void> {
    const childOpener = control.locator('button[aria-haspopup], input[role="combobox"], [data-garden-id="dropdowns.combobox.trigger"]')
        .filter({ visible: true });
    const gardenOpener = control.locator('xpath=ancestor-or-self::*[@data-garden-id="forms.faux_input"][1]').filter({ visible: true });
    const opener = await gardenOpener.count() === 1 ? gardenOpener : await childOpener.count() === 1 ? childOpener : control;
    const trigger = await opener.evaluate(element => {
        const bounds = element.getBoundingClientRect();
        return {
            left: bounds.left, right: bounds.right, top: bounds.top, bottom: bounds.bottom,
            menu: element.getAttribute("aria-controls") || element.getAttribute("aria-owns"),
            expanded: element.getAttribute("aria-expanded") === "true",
        };
    }, undefined, { timeout });
    if (!trigger.expanded) {
        try {
            await opener.click({ timeout: Math.min(2_000, timeout) });
        } catch {
            await control.press("ArrowDown", { timeout }).catch(() => {
                throw new ZendeskTicketFieldError(`Could not open the ${field} dropdown in the left Zendesk ticket fields panel.`);
            });
        }
    }

    // Garden may replace the trigger with a focused input when the dropdown opens.
    const marker = "data-qa-fcr-search";
    const popupMarker = "data-qa-fcr-popup";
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
            ?? await opener.evaluateAll(nodes => nodes[0]?.getAttribute("aria-controls") || nodes[0]?.getAttribute("aria-owns"))
            ?? await control.evaluateAll(nodes => nodes[0]?.getAttribute("aria-controls") || nodes[0]?.getAttribute("aria-owns"))
            ?? trigger.menu;
        const visibleMenus = page.locator('[role="listbox"], [role="menu"], [data-garden-id="dropdowns.menu"], [data-garden-id="dropdowns.combobox.listbox"]').filter({ visible: true });
        const linkedMenu = menuId ? page.locator(`[id=${JSON.stringify(menuId)}]`).filter({ visible: true }) : undefined;
        // If the list is rendered in a portal without a role, identify its
        // scrollable popup directly above or below the verified field.
        const nearby = page.locator(`[${popupMarker}]`).filter({ visible: true });
        await page.waitForFunction(({ trigger, marker, popupMarker }) => {
            const input = document.querySelector(`[${marker}]`);
            const candidates = Array.from(document.querySelectorAll("body *")).filter(element => {
                const bounds = element.getBoundingClientRect();
                if (input && element.contains(input)) return false;
                if (bounds.width < (trigger.right - trigger.left) * 0.7 || bounds.height < 40
                    || bounds.width > (trigger.right - trigger.left) * 1.4 || bounds.width === 0
                    || bounds.right <= trigger.left || bounds.left >= trigger.right) return false;
                const adjacent = Math.abs(bounds.top - trigger.bottom) <= 28 || Math.abs(bounds.bottom - trigger.top) <= 28;
                if (!adjacent) return false;
                const style = getComputedStyle(element);
                return style.visibility === "visible" && /^(?:auto|scroll|overlay)$/.test(style.overflowY)
                    && element.scrollHeight > element.clientHeight + 1
                    && (element.matches('ul, ol, [role="listbox"], [role="menu"]')
                        || Boolean(element.querySelector('li, [role="option"], [role="menuitem"], [data-garden-id*="option"], [data-garden-id*="menu_item"]')));
            });
            if (candidates.length !== 1) return false;
            candidates[0]!.setAttribute(popupMarker, "");
            return true;
        }, { trigger, marker, popupMarker }, { timeout: Math.min(900, timeout) }).catch(() => undefined);
        const menu = await nearby.count() === 1 ? nearby : linkedMenu && await linkedMenu.count() === 1 ? linkedMenu : visibleMenus;
        const option = menu.getByRole("option", { name: value, exact: true })
            .or(menu.getByRole("menuitem", { name: value, exact: true }))
            .or(menu.getByText(value, { exact: true })
                .locator('xpath=ancestor-or-self::*[self::li or @data-garden-id="dropdowns.combobox.option" or @data-garden-id="dropdowns.menu_item"][1]'))
            .filter({ visible: true });
        const editableInput = 'input:not([readonly]):not([disabled]):is([type="text"], [type="search"], :not([type]))';
        const inControl = control.and(page.locator(editableInput)).or(control.locator(editableInput)).filter({ visible: true });
        const inMenu = menu.locator(editableInput).filter({ visible: true });
        const linkedInput = menuId ? page.locator(`${editableInput}[aria-controls=${JSON.stringify(menuId)}]:focus`) : inControl;
        const fallbackSearch = inControl.or(inMenu).or(linkedInput).filter({ visible: true });
        await menu.or(focused).or(fallbackSearch).first().waitFor({ state: "visible", timeout }).catch(() => {
            throw new ZendeskTicketFieldError(`The ${field} dropdown opened without a detectable option list or search input.`);
        });
        if (preferEnd && await option.count() === 0) {
            if (await scrollFieldRegion(menu, "bottom")) await delay(Math.min(250, timeout));
            await revealFieldItem(option, menu, timeout);
        }
        let searched = false;
        if (await option.count() === 0) {
            const search = await focused.count() === 1 ? focused : fallbackSearch;
            if (await search.count() === 1) {
                await search.fill(value, { timeout }).catch(() => {
                    throw new ZendeskTicketFieldError(`The ${field} dropdown search input could not be filled.`);
                });
                searched = true;
            }
        }
        await revealFieldItem(option, menu, timeout);
        try {
            await option.first().waitFor({ state: "visible", timeout });
        } catch {
            throw new ZendeskTicketFieldError(searched
                ? `Searched the ${field} dropdown for "${value}", but Zendesk did not show an exact option.`
                : `The ${field} dropdown did not show "${value}" and no unique search input was available.`);
        }
        await option.click({ timeout }).catch(() => {
            throw new ZendeskTicketFieldError(`Zendesk showed the ${field} option "${value}", but Workbench could not select it uniquely.`);
        });
    } finally {
        await page.locator(`[${marker}], [${popupMarker}]`).evaluateAll((nodes, attributes) => {
            for (const node of nodes) for (const attribute of attributes) node.removeAttribute(attribute);
        }, [marker, popupMarker]).catch(() => undefined);
    }
}

export async function setZendeskTicketFields(
    page: Page, fields: readonly TicketField[], timeout: number,
): Promise<void> {
    if (!fields.length) return;
    let panel = await locateTicketFieldsPanel(page, fields, timeout);
    try {
        for (const entry of fields) {
            const { field, value, kind } = entry;
            let control: Locator;
            try {
                if (!(await panel.count())) panel = await locateTicketFieldsPanel(page, fields, timeout);
                control = await findFieldControl(panel, entry, timeout);
                await centerField(panel, control, timeout);
            } catch {
                throw new ZendeskTicketFieldError(`Could not identify the ${field} control beside its label in the Zendesk ticket fields.`);
            }
            if (await currentFieldValue(control) === value) continue;

            try {
                if (kind === "text") {
                    await control.fill(value, { timeout });
                } else if (await control.evaluate(element => element instanceof HTMLSelectElement)) {
                    await control.selectOption({ label: value }, { timeout });
                } else {
                    await selectFieldDropdownValue(page, control, entry, timeout);
                }
            } catch (error) {
                // The dropdown can close and replace its option while Playwright is finishing the click.
                if (await currentFieldValue(control) !== value) {
                    if (error instanceof ZendeskTicketFieldError) throw error;
                    throw new ZendeskTicketFieldError(`Could not choose the configured ${field} value from its Zendesk control.`);
                }
            }
            const deadline = Date.now() + timeout;
            while (await currentFieldValue(control) !== value) {
                const remaining = deadline - Date.now();
                if (remaining <= 0) throw new ZendeskTicketFieldError(`Zendesk did not display the configured ${field} value after selection.`);
                if (await control.count() !== 1) {
                    // A selected dropdown can render a new control with a different accessible name.
                    control = await findFieldControl(panel, entry, Math.min(remaining, 500)).catch(() => control);
                }
                await delay(Math.min(100, remaining));
            }
        }
    } finally {
        await panel.evaluateAll((nodes, attr) => nodes.forEach(node => node.removeAttribute(attr)), panelMarker).catch(() => undefined);
    }
}

async function currentFieldValue(control: Locator): Promise<string | undefined> {
    return control.evaluateAll((elements, gardenDropdown) => {
        const [element] = elements;
        if (elements.length !== 1 || !(element instanceof HTMLElement)) return undefined;
        if (element instanceof HTMLSelectElement) return element.selectedOptions[0]?.label.trim();
        const garden = element.closest(gardenDropdown);
        if (element.getAttribute("aria-expanded") === "true"
            || garden?.getAttribute("aria-expanded") === "true"
            || element.closest('[role="combobox"][aria-expanded="true"]')
            || element.querySelector('input[aria-expanded="true"], [role="combobox"][aria-expanded="true"]')) return undefined;
        const displayed = garden?.querySelector('[data-garden-id="dropdowns.select"] [data-garden-id="typography.ellipsis"]')
            ?? element.querySelector('[data-garden-id="dropdowns.combobox.value"]');
        if (displayed?.textContent?.trim()) return displayed.textContent.trim();
        if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) return element.value.trim();
        const input = element.querySelector('input:not([type="hidden"])');
        if (input instanceof HTMLInputElement && input.value.trim()) return input.value.trim();
        return element.innerText.trim().replace(/\s+/g, " ");
    }, gardenDropdown);
}

