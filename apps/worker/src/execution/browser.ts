import { messagePattern } from "./message-match.js";
import { openMatchingInstagramDm } from "./zendesk-dm-view.ts";
import { isZendeskApiUrl, resolveOAuthPlaceholders, ZendeskOAuthAccessError } from "./oauth.js";
import type { Page, Locator as PWLocator } from "playwright";
import type { Locator, PlannedAction, PlannedAssertion } from "../conversion/types/conversion.types.js";
import type { MatchingMethod } from "../qa/contracts.ts";
import { evaluateMatchDetailed, safeObservation, type AssertionEvidence, type SemanticEvaluator } from "../qa/matching.js";
export const BROWSER_ACTIONS = new Set(["navigate", "click", "fill", "select", "check", "uncheck", "press", "hover", "scroll", "sendEmail", "replyToEmail", "waitForEmailReply", "checkRecentEmail", "waitFor", "socialTicket", "openInstagramDmInZendesk"]);
export const BROWSER_ASSERTIONS = new Set(["visible", "hidden", "text", "url", "enabled", "disabled", "value", "emailReply", "socialCheck"]);
export function resolveLocator(page: Page, spec: Locator): PWLocator {
    const exact = spec.exact === undefined ? {} : { exact: spec.exact };
    switch (spec.strategy) {
        case "css": return page.locator(`css=${spec.value}`);
        case "xpath": return page.locator(`xpath=${spec.value}`);
        case "testId": return page.getByTestId(spec.value);
        case "label": return page.getByLabel(spec.value, exact);
        case "placeholder": return page.getByPlaceholder(spec.value, exact);
        case "text": return page.getByText(spec.value, exact);
        case "role": return page.getByRole(spec.value as Parameters<Page["getByRole"]>[0], { ...exact, ...(spec.name === undefined ? {} : { name: spec.name }) });
        default: throw new Error("Unsupported locator strategy.");
    }
}
export function assertApprovedUrl(value: string, origins: ReadonlySet<string>): void {
    const url = new URL(value);
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || !origins.has(url.origin))
        throw new Error("Navigation URL is outside the configured approved origins.");
}
export interface ActionRuntimeSecrets {
    zendeskOAuthToken?: string | undefined;
    managedEnvironment?: boolean | undefined;
    overrideValue?: string | undefined;
    signal?: AbortSignal | undefined;
}
// Shared plain-JS predicate compiled via `new Function` so tsx/esbuild never injects
// module helpers like `__name(...)` into callbacks serialized into Chromium.
const IS_INTERACTIVE_SNIPPET = String.raw`
    const isInteractive = (el) => {
        if (!el || el.nodeType !== 1) return false;
        if (el.closest('.is-cached, [data-is-active="false"], [aria-hidden="true"], [hidden], [role="tooltip"]')) return false;
        const rect = el.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return false;
        let cur = el;
        while (cur && cur.nodeType === 1) {
            const style = window.getComputedStyle(cur);
            if (
                style.display === "none"
                || style.visibility === "hidden"
                || style.pointerEvents === "none"
                || Number(style.opacity) === 0
            ) {
                return false;
            }
            cur = cur.parentElement;
        }
        return true;
    };
`;

const pickInteractiveClickIndexFn = new Function("elements", "args", IS_INTERACTIVE_SNIPPET + String.raw`
    const interactive = [];
    for (let i = 0; i < elements.length; i += 1) {
        const el = elements[i];
        if (isInteractive(el)) interactive.push({ index: i, el });
    }
    if (interactive.length === 0) return { index: -1, count: 0 };
    if (interactive.length === 1) return { index: interactive[0].index, count: 1 };

    if (args && args.preferOpenMenu) {
        const menuMatches = interactive.filter(({ el }) => Boolean(
            el.matches('[role="option"], [role="menuitem"]')
            || el.closest('[role="listbox"], [role="menu"], [data-garden-id="dropdowns.menu"], [data-garden-id="dropdowns.legacy.menu"], [data-garden-id="dropdowns.combobox.listbox"], [data-simplified-get-started-tour-id="submitMenu"]')
        ));
        if (menuMatches.length === 1) return { index: menuMatches[0].index, count: 1 };
    }

    const activeWorkspaceMatches = interactive.filter(({ el }) => Boolean(el.closest('[data-is-active="true"]')));
    if (activeWorkspaceMatches.length === 1) return { index: activeWorkspaceMatches[0].index, count: 1 };

    // Collapse nested wrapper matches that point to the same clickable item
    const leafMatches = interactive.filter((a) => !interactive.some((b) => b !== a && a.el.contains(b.el)));
    if (leafMatches.length === 1) return { index: leafMatches[0].index, count: 1 };

    return { index: -1, count: interactive.length };
`) as (elements: Element[], args: { preferOpenMenu: boolean }) => { index: number; count: number };

const scrollOpenMenuContainersFn = new Function(IS_INTERACTIVE_SNIPPET + String.raw`
    let moved = false;
    const menus = Array.from(document.querySelectorAll(
        '[role="listbox"], [role="menu"], [data-garden-id="dropdowns.menu"], [data-garden-id="dropdowns.legacy.menu"], [data-garden-id="dropdowns.combobox.listbox"]'
    )).filter(isInteractive);
    for (const menu of menus) {
        if (menu.scrollHeight > menu.clientHeight + 8) {
            const before = menu.scrollTop;
            menu.scrollTop = Math.min(menu.scrollHeight, before + Math.max(180, Math.round(menu.clientHeight * 0.7)));
            if (menu.scrollTop > before) moved = true;
        }
    }
    return moved;
`) as () => boolean;

const findZendeskSubmitArrowFn = new Function(IS_INTERACTIVE_SNIPPET + String.raw`
    const exactSelectors = [
        'button[data-test-id="submit_button-menu-button"]',
        'button[aria-label="Displays possible ticket submission types"]',
        'button[data-test-id="ticket-footer-submit-menu-button"]',
        'button[data-test-id="submit_button-dropdown-button"]',
    ];
    for (const sel of exactSelectors) {
        const match = Array.from(document.querySelectorAll(sel)).find(isInteractive);
        if (match) return match;
    }

    const submitButtons = Array.from(
        document.querySelectorAll('button[data-test-id="submit_button-button"], button, [role="button"]'),
    ).filter((el) => isInteractive(el) && /\bsubmit\s+as\b/i.test(el.textContent || ""));
    const submitBtn = submitButtons[0];
    if (!submitBtn) return null;

    const submitRect = submitBtn.getBoundingClientRect();
    const splitGroup =
        submitBtn.closest('[data-garden-id="buttons.button_group_view"], [data-garden-id="buttons.split_button"], [role="group"]')
        || submitBtn.parentElement;
    if (splitGroup) {
        const sibling = Array.from(splitGroup.querySelectorAll('button, [role="button"]')).find((el) => {
            if (el === submitBtn || !isInteractive(el)) return false;
            const r = el.getBoundingClientRect();
            return r.x >= submitRect.right - 8;
        });
        if (sibling) return sibling;
    }

    const centerY = submitRect.y + submitRect.height / 2;
    const allButtons = Array.from(document.querySelectorAll('button, [role="button"]'));
    let best = null;
    for (const el of allButtons) {
        if (el === submitBtn || !isInteractive(el)) continue;
        const r = el.getBoundingClientRect();
        if (r.width > 84) continue;
        const dy = Math.abs((r.y + r.height / 2) - centerY);
        if (dy > 22) continue;
        if (r.x < submitRect.right - 6 || r.x > submitRect.right + 48) continue;
        const dist = Math.abs(r.x - submitRect.right) + dy;
        if (!best || dist < best.dist) best = { el, dist };
    }
    return best ? best.el : null;
`) as () => Element | null;

const findZendeskDropdownTriggerFn = new Function("wanted", IS_INTERACTIVE_SNIPPET + String.raw`
    const clean = (s) => (s || "").replace(/\*+$/g, "").replace(/\s+/g, " ").trim().toLowerCase();
    const labels = Array.from(document.querySelectorAll('label, [data-garden-id*="label"]'));
    for (const label of labels) {
        if (!isInteractive(label)) continue;
        if (clean(label.textContent) !== wanted) continue;

        const field =
            label.closest('[data-garden-id="forms.field"], [data-garden-id="dropdowns.combobox.field"], [data-garden-id="dropdowns.field"], [data-test-id*="ticket-fields"]')
            || label.parentElement;
        if (field) {
            const preferred = field.querySelector(
                'select, [data-test-id="ticket-form-field-dropdown-button"], [data-garden-id="dropdowns.combobox.trigger"], [data-garden-id="forms.faux_input"][aria-haspopup]',
            );
            if (preferred && isInteractive(preferred)) return preferred;
        }

        if (label.id) {
            const byAria = Array.from(
                document.querySelectorAll('[aria-labelledby~="' + CSS.escape(label.id) + '"][aria-haspopup]'),
            ).find((el) => el.tagName.toLowerCase() !== "input" && isInteractive(el));
            if (byAria) return byAria;
        }

        const forId = label.getAttribute("for");
        if (forId) {
            const linked = document.getElementById(forId);
            if (linked) {
                const visibleContainer =
                    linked.closest('[data-test-id="ticket-form-field-dropdown-button"], [data-garden-id="dropdowns.combobox.trigger"], [data-garden-id="forms.faux_input"]')
                    || linked;
                if (isInteractive(visibleContainer)) return visibleContainer;
            }
        }
    }
    return null;
`) as (wanted: string) => Element | null;

const findZendeskDropdownOptionFn = new Function("wanted", IS_INTERACTIVE_SNIPPET + String.raw`
    const clean = (s) => (s || "").replace(/\s+/g, " ").trim().toLowerCase();
    const candidates = Array.from(
        document.querySelectorAll(
            '[role="option"], [role="menuitem"], [data-garden-id="dropdowns.item"], [data-garden-id="dropdowns.combobox.option"], [role="listbox"] li, [role="menu"] li, [data-garden-id*="menu"] li',
        ),
    );
    for (const el of candidates) {
        if (!isInteractive(el)) continue;
        if (clean(el.textContent) === wanted) return el;
    }
    return null;
`) as (wanted: string) => Element | null;

const findZendeskMacroTriggerFn = new Function(IS_INTERACTIVE_SNIPPET + String.raw`
    const exact = Array.from(
        document.querySelectorAll('[data-test-id="ticket-footer-macro-menu-autocomplete-input"]'),
    ).find(isInteractive);
    return exact || null;
`) as () => Element | null;

const findZendeskMacroItemFn = new Function("args", IS_INTERACTIVE_SNIPPET + String.raw`
    const clean = (s) => (s || "").replace(/\s+/g, " ").trim().toLowerCase();
    const leafText = args.leafText;
    const parentText = args.parentText;
    const items = Array.from(
        document.querySelectorAll(
            '[data-test-id="ticket-footer-macro-menu"] li, [role="option"], [role="menuitem"], [data-garden-id*="menu"] li, [role="listbox"] li',
        ),
    ).filter(isInteractive);
    const exactMatches = items.filter((el) => {
        const text = clean(el.textContent);
        return text === leafText || text.startsWith(leafText + " ") || text.includes(leafText);
    });
    if (parentText) {
        const withParent = exactMatches.find((el) => clean(el.textContent).includes(parentText));
        if (withParent) return withParent;
    }
    const tight = exactMatches.find((el) => {
        const firstLine = clean((el.innerText || el.textContent || "").split(/\r?\n/)[0]);
        return firstLine === leafText;
    });
    return tight || exactMatches[0] || null;
`) as (args: { leafText: string; parentText: string }) => Element | null;

async function resolveVisibleClickTarget(
    page: Page,
    target: PWLocator,
    strategy: Locator["strategy"],
    timeout: number,
): Promise<PWLocator> {
    const deadline = Date.now() + timeout;
    const preferOpenMenu = strategy === "text" || strategy === "xpath";
    let lastCount = 0;

    while (Date.now() < deadline) {
        const res = await target
            .evaluateAll(pickInteractiveClickIndexFn, { preferOpenMenu })
            .catch(() => ({ index: -1, count: 0 }));
        lastCount = res.count;
        if (res.index >= 0) {
            return target.nth(res.index);
        }
        if (res.count > 1) {
            // Multiple truly interactive, non-menu-disambiguated matches: let Playwright report strict-mode ambiguity
            return target;
        }
        if (strategy === "text") {
            await page.evaluate(scrollOpenMenuContainersFn).catch(() => false);
        }
        await page.waitForTimeout(150);
    }

    if (lastCount > 1) return target;
    const visible = target.filter({ visible: true });
    await visible.first().waitFor({ state: "visible", timeout: 500 });
    return (await visible.count()) === 1 ? visible.first() : target;
}

async function clickPairedDropdownIfLabel(clickTarget: PWLocator, page: Page, timeout: number): Promise<boolean> {
    const handle = await clickTarget.elementHandle({ timeout: Math.min(timeout, 2500) }).catch(() => null);
    if (!handle) return false;
    try {
        const triggerHandle = await handle.evaluateHandle((el) => {
            const label = el.tagName.toLowerCase() === "label" ? el : el.closest("label");
            if (!label) return null;
            const field =
                label.closest('[data-garden-id="forms.field"], [data-garden-id="dropdowns.combobox.field"], [data-garden-id="dropdowns.field"], [data-test-id*="ticket-fields"]')
                ?? label.parentElement;
            if (!field) return null;
            const trigger = field.querySelector(
                '[data-test-id="ticket-form-field-dropdown-button"], [data-garden-id="dropdowns.combobox.trigger"], [data-garden-id="forms.faux_input"][aria-haspopup], [data-garden-id="dropdowns.combobox"] [role="combobox"], button[aria-expanded]',
            );
            return trigger ?? null;
        });
        const triggerEl = triggerHandle.asElement();
        if (!triggerEl) {
            await triggerHandle.dispose();
            return false;
        }
        try {
            await triggerEl.scrollIntoViewIfNeeded({ timeout });
            await triggerEl.click({ timeout });
            const expanded = await triggerEl.evaluate((el: Element) => el.getAttribute("aria-expanded")).catch(() => null);
            if (expanded === "false") {
                const box = await triggerEl.boundingBox();
                if (box) {
                    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
                }
            }
            await page
                .locator('[role="listbox"] [role="option"], [role="menu"] [role="menuitem"], [data-garden-id="dropdowns.menu"] li, [data-garden-id="dropdowns.combobox.listbox"] li')
                .filter({ visible: true })
                .first()
                .waitFor({ state: "visible", timeout: 1000 })
                .catch(() => undefined);
            return true;
        } finally {
            await triggerHandle.dispose();
        }
    } finally {
        await handle.dispose();
    }
}

const findOpenZendeskMenuOptionFn = new Function("wanted", IS_INTERACTIVE_SNIPPET + String.raw`
    const clean = (s) => (s || "").replace(/\s+/g, " ").trim().toLowerCase();
    const target = clean(wanted);
    const submitTarget = "submit as " + target;

    const menus = Array.from(document.querySelectorAll(
        'ul[data-simplified-get-started-tour-id="submitMenu"], [role="menu"], [role="listbox"], [data-garden-id="dropdowns.menu"], [data-garden-id="dropdowns.legacy.menu"], [data-garden-id="dropdowns.combobox.listbox"]'
    )).filter(isInteractive);

    const items = [];
    for (const menu of menus) {
        for (const el of Array.from(menu.querySelectorAll('li, [role="menuitem"], [role="option"]'))) {
            if (isInteractive(el)) items.push(el);
        }
    }

    // 1. Exact full text or "Submit as <status>" match
    for (const el of items) {
        const text = clean(el.textContent);
        if (text === target || text === submitTarget) return el;
    }

    // 2. First rendered line match (handles custom Zendesk statuses with descriptions below the label)
    for (const el of items) {
        const firstLine = clean((el.innerText || el.textContent || "").split(/\r?\n/)[0]);
        if (firstLine === target || firstLine === submitTarget) return el;
    }

    // 3. Nested label span or aria-label / data-test-id match inside open submitMenu / menu items
    for (const el of items) {
        const aria = clean(el.getAttribute("aria-label"));
        if (aria === target || aria === submitTarget) return el;
        const testId = clean(el.getAttribute("data-test-id"));
        if (testId && (testId.endsWith("-" + target) || testId.endsWith("_" + target))) return el;
        const innerMatch = Array.from(el.querySelectorAll('span, div, strong, p')).some((child) => {
            const ct = clean(child.textContent);
            return ct === target || ct === submitTarget;
        });
        if (innerMatch) return el;
    }

    return null;
`) as (wanted: string) => Element | null;

const isZendeskSubmitMenuOpenFn = new Function(IS_INTERACTIVE_SNIPPET + String.raw`
    const menus = Array.from(document.querySelectorAll('ul[data-simplified-get-started-tour-id="submitMenu"]')).filter(isInteractive);
    for (const menu of menus) {
        const items = Array.from(menu.querySelectorAll('li, [role="menuitem"], [role="option"]')).filter(isInteractive);
        if (items.length > 0) return true;
    }
    const btns = Array.from(document.querySelectorAll('button[data-test-id="submit_button-menu-button"]')).filter(isInteractive);
    return btns.some((btn) => btn.getAttribute("aria-expanded") === "true");
`) as () => boolean;

const ZENDESK_SUBMIT_STATUS_NAMES = new Set(["new", "open", "pending", "on-hold", "on hold", "hold", "solved", "closed"]);

function extractMenuOptionName(locator: Locator): string | null {
    if (locator.strategy !== "xpath" || !locator.value.includes('@data-garden-id="dropdowns.menu"')) return null;
    const doubleQuoted = locator.value.match(/normalize-space\(\.\)="([^"]+)"\]$/);
    if (doubleQuoted?.[1]) return doubleQuoted[1];
    const singleQuoted = locator.value.match(/normalize-space\(\.\)='([^']+)'\]$/);
    if (singleQuoted?.[1]) return singleQuoted[1];
    return null;
}

async function clickZendeskSubmitArrow(page: Page, timeout: number): Promise<void> {
    const effectiveTimeout = Math.max(timeout, 20000);
    const deadline = Date.now() + effectiveTimeout;

    if (await page.evaluate(isZendeskSubmitMenuOpenFn).catch(() => false)) {
        return;
    }

    // Poll until the active (non-cached, interactive) submit arrow button is rendered
    let arrowHandle: Awaited<ReturnType<Page["evaluateHandle"]>> | null = null;
    while (Date.now() < deadline) {
        const handle = await page.evaluateHandle(findZendeskSubmitArrowFn);
        if (handle.asElement()) {
            arrowHandle = handle;
            break;
        }
        await handle.dispose();
        await page.waitForTimeout(200);
    }

    const arrowEl = arrowHandle?.asElement();
    if (!arrowHandle || !arrowEl) {
        throw new Error("Timeout: Could not find the active Zendesk Submit arrow button.");
    }

    const waitMenuOpen = async (waitMs: number): Promise<boolean> => {
        const end = Date.now() + waitMs;
        while (Date.now() < end) {
            if (await page.evaluate(isZendeskSubmitMenuOpenFn).catch(() => false)) return true;
            await page.waitForTimeout(100);
        }
        return false;
    };

    try {
        await arrowEl.scrollIntoViewIfNeeded({ timeout: 3000 }).catch(() => undefined);

        // Attempt 1: standard Playwright click
        try {
            await arrowEl.click({ timeout: 5000 });
        } catch {
            const box = await arrowEl.boundingBox();
            if (box) {
                await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
            } else {
                await arrowEl.click({ force: true, timeout: 5000 });
            }
        }
        if (await waitMenuOpen(900)) return;

        // Attempt 2: real mouse click at button center (handles prior dropdown absorbing first click)
        const box = await arrowEl.boundingBox();
        if (box) {
            await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
            if (await waitMenuOpen(900)) return;
        }

        // Attempt 3: Downshift keyboard toggle (focus + Enter / Space)
        await arrowEl.focus().catch(() => undefined);
        await page.keyboard.press("Enter").catch(() => undefined);
        if (await waitMenuOpen(900)) return;

        await arrowEl.focus().catch(() => undefined);
        await page.keyboard.press("Space").catch(() => undefined);
        await waitMenuOpen(1000);
    } finally {
        await arrowHandle.dispose();
    }
}

async function clickZendeskMenuOption(page: Page, optionName: string, timeout: number): Promise<void> {
    const effectiveTimeout = Math.max(timeout, 15000);
    const deadline = Date.now() + effectiveTimeout;
    const isSubmitStatus = ZENDESK_SUBMIT_STATUS_NAMES.has(optionName.trim().toLowerCase());
    let reopenedOnce = false;

    while (Date.now() < deadline) {
        const optionHandle = await page.evaluateHandle(findOpenZendeskMenuOptionFn, optionName);
        const optionEl = optionHandle.asElement();
        if (optionEl) {
            try {
                // Only scroll if outside viewport so Popper/Downshift menus don't dismiss on scroll
                const inViewport = await optionEl.evaluate((el: Element) => {
                    const r = el.getBoundingClientRect();
                    return r.top >= 0 && r.left >= 0 && r.bottom <= window.innerHeight && r.right <= window.innerWidth;
                }).catch(() => true);
                if (!inViewport) {
                    await optionEl.scrollIntoViewIfNeeded({ timeout: 1500 }).catch(() => undefined);
                }
                try {
                    await optionEl.click({ timeout: Math.max(1500, Math.min(5000, deadline - Date.now())) });
                } catch {
                    const box = await optionEl.boundingBox();
                    if (box) {
                        await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
                    } else {
                        await optionEl.click({ force: true, timeout: 3000 });
                    }
                }
                return;
            } finally {
                await optionHandle.dispose();
            }
        }
        await optionHandle.dispose();

        // If this is a Zendesk submit status and the submit menu closed or wasn't open yet, reopen it once
        if (isSubmitStatus && !reopenedOnce) {
            const isOpen = await page.evaluate(isZendeskSubmitMenuOpenFn).catch(() => false);
            if (!isOpen) {
                reopenedOnce = true;
                await clickZendeskSubmitArrow(page, Math.min(6000, Math.max(2000, deadline - Date.now()))).catch(() => undefined);
                continue;
            }
        }

        await page.evaluate(scrollOpenMenuContainersFn).catch(() => false);
        await page.waitForTimeout(150);
    }

    throw new Error(`Timeout: Menu option "${optionName}" was not found in the open menu.`);
}

async function selectZendeskDropdownByLabel(
    page: Page,
    fieldLabel: string,
    optionText: string,
    timeout: number,
): Promise<void> {
    const effectiveTimeout = Math.max(timeout, 25000);
    const deadline = Date.now() + effectiveTimeout;
    const normalizedField = fieldLabel.replace(/\*+$/g, "").trim().toLowerCase();
    const normalizedOption = optionText.trim().toLowerCase();

    let triggerEl: Awaited<ReturnType<Page["evaluateHandle"]>> | null = null;
    while (Date.now() < deadline) {
        const handle = await page.evaluateHandle(findZendeskDropdownTriggerFn, normalizedField);
        if (handle.asElement()) {
            triggerEl = handle;
            break;
        }
        await handle.dispose();
        await page.waitForTimeout(250);
    }

    const triggerNode = triggerEl?.asElement();
    if (!triggerEl || !triggerNode) {
        throw new Error(`Timeout: Could not find dropdown field "${fieldLabel}".`);
    }

    try {
        const isNativeSelect = await triggerNode.evaluate((el: Element) => el.tagName.toLowerCase() === "select");
        if (isNativeSelect) {
            await triggerNode.scrollIntoViewIfNeeded({ timeout: Math.max(1000, deadline - Date.now()) });
            await triggerNode.selectOption({ label: optionText }).catch(() => triggerNode.selectOption({ value: optionText }));
            return;
        }

        await triggerNode.scrollIntoViewIfNeeded({ timeout: Math.max(1000, deadline - Date.now()) });
        await triggerNode.click({ timeout: Math.max(2000, Math.min(8000, deadline - Date.now())) });
        const expanded = await triggerNode.evaluate((el: Element) => el.getAttribute("aria-expanded")).catch(() => null);
        if (expanded === "false") {
            const box = await triggerNode.boundingBox();
            if (box) {
                await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
            }
        }
    } finally {
        await triggerEl.dispose();
    }

    while (Date.now() < deadline) {
        const optionHandle = await page.evaluateHandle(findZendeskDropdownOptionFn, normalizedOption);
        const optionNode = optionHandle.asElement();
        if (optionNode) {
            try {
                await optionNode.scrollIntoViewIfNeeded({ timeout: Math.max(1000, deadline - Date.now()) }).catch(() => undefined);
                await optionNode.click({ timeout: Math.max(1000, deadline - Date.now()) });
                return;
            } finally {
                await optionHandle.dispose();
            }
        }
        await optionHandle.dispose();
        await page.evaluate(scrollOpenMenuContainersFn).catch(() => false);
        await page.waitForTimeout(150);
    }
    throw new Error(`Timeout: Option "${optionText}" was not found in dropdown "${fieldLabel}".`);
}

async function applyZendeskMacro(page: Page, macroQuery: string, timeout: number): Promise<void> {
    const effectiveTimeout = Math.max(timeout, 25000);
    const deadline = Date.now() + effectiveTimeout;
    const parts = macroQuery.split(">").map((p) => p.trim()).filter(Boolean);
    const leaf = parts[parts.length - 1] ?? macroQuery.trim();
    const parentHint = parts.length > 1 ? parts.slice(0, -1).join(" > ").toLowerCase() : "";

    // Find the active (non-cached) Apply macro trigger box in the ticket footer
    let triggerHandle: Awaited<ReturnType<Page["evaluateHandle"]>> | null = null;
    while (Date.now() < deadline) {
        const handle = await page.evaluateHandle(findZendeskMacroTriggerFn);
        if (handle.asElement()) {
            triggerHandle = handle;
            break;
        }
        await handle.dispose();
        await page.waitForTimeout(200);
    }

    const triggerEl = triggerHandle?.asElement();
    if (!triggerHandle || !triggerEl) {
        throw new Error(`Timeout: Could not find the "Apply macro" control for "${macroQuery}".`);
    }
    try {
        await triggerEl.scrollIntoViewIfNeeded({ timeout: 3000 }).catch(() => undefined);
        await triggerEl.click({ timeout: 5000 });
    } finally {
        await triggerHandle.dispose();
    }
    await page.waitForTimeout(250);
    await page.keyboard.type(leaf, { delay: 20 });

    const wantedLeaf = leaf.toLowerCase();
    while (Date.now() < deadline) {
        const itemHandle = await page.evaluateHandle(findZendeskMacroItemFn, { leafText: wantedLeaf, parentText: parentHint });
        const itemNode = itemHandle.asElement();
        if (itemNode) {
            try {
                await itemNode.scrollIntoViewIfNeeded({ timeout: Math.max(1000, deadline - Date.now()) }).catch(() => undefined);
                await itemNode.click({ timeout: Math.max(1000, deadline - Date.now()) });
                return;
            } finally {
                await itemHandle.dispose();
            }
        }
        await itemHandle.dispose();
        await page.waitForTimeout(150);
    }
    throw new Error(`Timeout: Macro "${macroQuery}" was not found in the Apply macro menu.`);
}

export async function runAction(
    page: Page,
    action: PlannedAction,
    origins: ReadonlySet<string>,
    timeout: number,
    runtimeSecrets?: ActionRuntimeSecrets,
): Promise<void> {
    if (action.type === "navigate") {
        const targetUrl = resolveOAuthPlaceholders(action.url, runtimeSecrets?.zendeskOAuthToken);
        assertApprovedUrl(targetUrl, origins);
        const response = await page.goto(targetUrl, { waitUntil: "domcontentloaded", timeout });
        if (runtimeSecrets?.managedEnvironment && runtimeSecrets.zendeskOAuthToken && response && isZendeskApiUrl(response.url())) {
            const status = response.status();
            if (status === 401 || status === 403) throw new ZendeskOAuthAccessError(status);
        }
        // Zendesk Agent Workspace ticket pages hydrate asynchronously after domcontentloaded;
        // wait softly for the ticket footer or sidebar so subsequent field actions don't race a blank shell.
        if (/\.zendesk\.com\/agent\/tickets\/\d+/i.test(targetUrl)) {
            await page
                .locator('[data-test-id="ticket-footer"], #ticket_sidebar')
                .filter({ visible: true })
                .first()
                .waitFor({ state: "visible", timeout: Math.min(Math.max(timeout, 10000), 15000) })
                .catch(() => undefined);
        }
        return;
    }
    if (action.type === "openInstagramDmInZendesk") {
        await openMatchingInstagramDm(page, action.message, origins, timeout, runtimeSecrets?.signal);
        return;
    }
    if (!('locator' in action))
        throw new Error("Action requires an unavailable adapter.");
    const target = resolveLocator(page, action.locator);
    switch (action.type) {
        case "click": {
            if (
                ((action.locator.strategy === "xpath" || action.locator.strategy === "css")
                    && action.locator.value.includes("submit_button-menu-button"))
                || (action.locator.strategy === "text"
                    && /^(?:(?:the )?(?:arrow|dropdown)(?: button)? next to submit(?: as [A-Za-z -]+)?|(?:the )?submit(?: ticket)? (?:arrow|options|menu|dropdown))$/i.test(action.locator.value.trim()))
            ) {
                await clickZendeskSubmitArrow(page, timeout);
                break;
            }
            const menuOptionName = extractMenuOptionName(action.locator);
            if (menuOptionName) {
                await clickZendeskMenuOption(page, menuOptionName, timeout);
                break;
            }
            const clickTarget = await resolveVisibleClickTarget(page, target, action.locator.strategy, timeout);
            if (action.locator.strategy === "text") {
                const openedDropdown = await clickPairedDropdownIfLabel(clickTarget, page, timeout);
                if (openedDropdown) break;
            }
            await clickTarget.scrollIntoViewIfNeeded({ timeout }).catch(() => undefined);
            await clickTarget.click({ timeout });
            break;
        }
        case "fill": {
            let fillTarget = target;
            const visibleMatches = target.filter({ visible: true });
            await visibleMatches.first().waitFor({ state: "visible", timeout }).catch(() => undefined);
            const visibleCount = await visibleMatches.count();
            if (visibleCount === 1) {
                fillTarget = visibleMatches.first();
            } else if (visibleCount > 1) {
                const editableIndices: number[] = [];
                for (let i = 0; i < visibleCount; i += 1) {
                    const isEditable = await visibleMatches.nth(i).evaluate((el) => {
                        if (el.closest('.is-cached, [data-is-active="false"], [aria-hidden="true"], [hidden]')) return false;
                        const style = window.getComputedStyle(el);
                        if (style.visibility === "hidden" || style.pointerEvents === "none" || Number(style.opacity) === 0) return false;
                        const tag = el.tagName.toLowerCase();
                        if (tag === "input" || tag === "textarea") return true;
                        if ((el as HTMLElement).isContentEditable) return true;
                        return el.getAttribute("role") === "textbox";
                    }).catch(() => false);
                    if (isEditable) editableIndices.push(i);
                }
                if (editableIndices.length === 1) {
                    fillTarget = visibleMatches.nth(editableIndices[0]!);
                }
            }
            const resolvedValue = runtimeSecrets?.overrideValue !== undefined
                ? runtimeSecrets.overrideValue
                : resolveOAuthPlaceholders(action.value, runtimeSecrets?.zendeskOAuthToken);
            await fillTarget.fill(resolvedValue, { timeout });
            break;
        }
        // v4 stores a value, not a label. Never guess between the two.
        case "select": {
            const resolvedOption = runtimeSecrets?.overrideValue !== undefined
                ? runtimeSecrets.overrideValue
                : resolveOAuthPlaceholders(action.value, runtimeSecrets?.zendeskOAuthToken);
            if (action.locator.strategy === "label") {
                if (/^apply\s+macro$/i.test(action.locator.value)) {
                    await applyZendeskMacro(page, resolvedOption, timeout);
                } else {
                    await selectZendeskDropdownByLabel(page, action.locator.value, resolvedOption, timeout);
                }
                break;
            }
            await target.selectOption({ value: resolvedOption }, { timeout });
            break;
        }
        case "check":
            await target.check({ timeout });
            break;
        case "uncheck":
            await target.uncheck({ timeout });
            break;
        case "press":
            await target.press(action.key, { timeout });
            break;
        case "hover":
            await target.hover({ timeout });
            break;
        case "scroll": {
            const deadline = Date.now() + timeout;
            const visibleTarget = target.filter({ visible: true }).first();
            const isFound = async () => (await visibleTarget.count()) > 0;

            if (await isFound()) {
                await visibleTarget.scrollIntoViewIfNeeded({ timeout: Math.max(500, deadline - Date.now()) });
                break;
            }

            // Iteratively scroll scrollable containers (e.g. Zendesk Agent Event Logs)
            // and the page viewport until the target element/text becomes visible.
            while (Date.now() < deadline) {
                const scrolled = await page.evaluate(() => {
                    let moved = false;
                    const candidates = Array.from(document.querySelectorAll<HTMLElement>("*")).filter((el) => {
                        const style = window.getComputedStyle(el);
                        const overflowY = style.overflowY;
                        return (
                            (overflowY === "auto" || overflowY === "scroll" || overflowY === "overlay")
                            && el.scrollHeight > el.clientHeight + 20
                            && el.clientHeight >= 120
                        );
                    });
                    for (const el of candidates) {
                        const before = el.scrollTop;
                        const step = Math.max(250, Math.round(el.clientHeight * 0.75));
                        el.scrollTop = Math.min(el.scrollHeight, before + step);
                        if (el.scrollTop > before) moved = true;
                    }
                    const winBefore = window.scrollY;
                    window.scrollBy(0, Math.max(300, Math.round(window.innerHeight * 0.75)));
                    if (window.scrollY > winBefore) moved = true;
                    return moved;
                });

                await page.waitForTimeout(250);
                if (await isFound()) {
                    await visibleTarget.scrollIntoViewIfNeeded({ timeout: Math.max(500, deadline - Date.now()) });
                    return;
                }
                if (!scrolled) {
                    // Wait briefly for lazy-loaded items after reaching bottom, then check once more.
                    await page.waitForTimeout(400);
                    if (await isFound()) {
                        await visibleTarget.scrollIntoViewIfNeeded({ timeout: Math.max(500, deadline - Date.now()) });
                        return;
                    }
                    break;
                }
            }

            // Final wait so Playwright raises a clear timeout error if still not found.
            await visibleTarget.waitFor({ state: "visible", timeout: Math.max(500, deadline - Date.now()) });
            await visibleTarget.scrollIntoViewIfNeeded({ timeout: 2000 });
            break;
        }
        case "waitFor": {
            // For visible waits using a wildcard XPath (e.g. (//*[contains(...,"...")])[last()]),
            // exclude non-rendered tags (<script>/<style>) and hidden DOM nodes so embedded JSON
            // or hidden screen-reader elements do not mask the visible UI element.
            if (
                action.state === "visible"
                && action.locator.strategy === "xpath"
                && action.locator.value.includes("//*[")
            ) {
                const unwrapped = action.locator.value.replace(/^\(([\s\S]+)\)\[last\(\)\]$/, "$1");
                const safeXpath = unwrapped.includes("self::script")
                    ? unwrapped
                    : unwrapped.replace(
                        /\/\/\*\[/g,
                        "//*[not(self::script or self::style or self::noscript or self::template)][",
                    );
                await page.locator(`xpath=${safeXpath}`).filter({ visible: true }).first().waitFor({ state: "visible", timeout });
            } else if (action.state === "visible" && action.locator.strategy === "text") {
                await target.filter({ visible: true }).first().waitFor({ state: "visible", timeout });
            } else {
                await target.waitFor({ state: action.state, timeout });
            }
            break;
        }
        default: throw new Error("Unsupported browser action.");
    }
}
export interface Observation {
    structured?: AssertionEvidence;
    reviewRequired?: boolean;
    needsReview?: boolean;
    passed: boolean;
    detail: string;
}
const normalizeText = (s: string) => s.replace(/[\u200b\u00ad]/g, "").replace(/\s+/g, " ").trim();
export function matches(actual: string, expected: string, mode: "exact" | "contains"): boolean {
    return mode === "exact" ? actual === expected : actual.includes(expected);
}
// This source is fixed, trusted code, not generated from workbook or page text.
// Playwright serializes functions into Chromium. TSX/esbuild can inject __name
// or other module helpers into nested callback functions; those helpers are
// absent in the browser. Compile a plain JavaScript function from a static
// literal once, and pass the expected message as a separate serialized argument.
interface MessageScanArgs { source: string; flags: string; captureText: boolean }
interface MessageScanResult { count: number; observed?: string; notifications: string[] }
const scanRenderedMessage = new Function("elements", "args", String.raw`
        const regex = new RegExp(args.source, args.flags);
        const clean = (text) => text.replace(/[\u200b\u00ad\u2060\ufeff]/g, "").replace(/\s+/g, " ").trim();
        const visibleStyle = (el) => {
            for (let current = el; current;) {
                const style = getComputedStyle(current);
                if (style.display === "none" || style.visibility !== "visible" || Number(style.opacity) === 0 || style.contentVisibility === "hidden") return false;
                // Typical visually-hidden assistive text should not count as UI proof.
                if (style.clip !== "auto" || style.clipPath === "inset(50%)") return false;
                const root = current.getRootNode();
                current = current.parentElement ?? (root instanceof ShadowRoot ? root.host : null);
            }
            return true;
        };
        const visible = (el) => {
            const rect = el.getBoundingClientRect();
            return rect.width > 0 && rect.height > 0 && visibleStyle(el);
        };
        // innerText excludes display:none but includes opacity:0 and clipped
        // descendants. A visible wrapper alone is not evidence of visible text.
        const hasVisibleText = (el) => {
            const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
            let hasVisible = false;
            for (let node = walker.nextNode(); node; node = walker.nextNode()) {
                if (!clean(node.textContent ?? "") || !node.parentElement) continue;
                const range = document.createRange();
                range.selectNodeContents(node);
                const rendered = Array.from(range.getClientRects()).some(r => r.width > 0 && r.height > 0);
                if (!rendered) continue;
                if (!visibleStyle(node.parentElement)) {
                    // visibility:hidden is already omitted by innerText; opacity
                    // and clipping are not. Reject those ambiguous containers.
                    if (getComputedStyle(node.parentElement).visibility === "visible") return false;
                    continue;
                }
                hasVisible = true;
            }
            return hasVisible;
        };
        const notificationSelector = '[role="alert"], [role="status"], [aria-live="polite"], [aria-live="assertive"]';
        const notificationText = (el, text) => {
            if (!el.matches(notificationSelector)) return text;
            // Ignore only a real trailing dismiss button/glyph, not arbitrary
            // suffixes, error descriptions or other content.
            const last = Array.from(el.querySelectorAll('button, [role="button"]')).slice(-1)[0];
            if (last instanceof HTMLElement) {
                const label = clean(last.innerText ?? "");
                if (/^(?:Close|Dismiss|×|✕|✖)$/i.test(label) && text.endsWith(" " + label)) return text.slice(0, -(label.length + 1));
            }
            return text.replace(/\s+[×✕✖]$/, "");
        };
        const matches = [];
        const notifications = [];
        for (const element of elements) {
            if (!(element instanceof HTMLElement) || /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|INPUT|TEXTAREA|SELECT|OPTION)$/.test(element.tagName)) continue;
            // Bound work on large containers, but do not filter based on textContent:
            // adjacent block elements and hidden descendants can change rendered text.
            if (!visible(element)) continue;
            const text = clean(element.innerText ?? "");
            if (!text || text.length > 500) continue;
            const notification = element.matches(notificationSelector);
            if (args.captureText && notification && notifications.length < 3) notifications.push(text.slice(0, 300));
            // A dismiss glyph may be part of a toast's rendered text. Only remove
            // the glyph on explicit notification containers, never other words.
            const candidate = notificationText(element, text);
            if (!regex.test(candidate) || !hasVisibleText(element)) continue;
            // Do not accept a matching child fragment inside a contradictory
            // alert/status message. An aria-live region may group many toasts.
            const enclosing = element.closest('[role="alert"], [role="status"]');
            if (enclosing instanceof HTMLElement && enclosing !== element && !regex.test(notificationText(enclosing, clean(enclosing.innerText)))) continue;
            matches.push({ el: element, text: candidate });
        }
        // A single message nested in wrappers is still one observation.
        const smallest = matches.filter(a => !matches.some(b => a !== b && a.el.contains(b.el)));
        return { count: smallest.length, observed: args.captureText ? smallest[0]?.text : undefined, notifications };
`) as (elements: Element[], args: MessageScanArgs) => MessageScanResult;
export const RENDERED_MESSAGE_VERSION = "Rendered UI message v3";

// Categorize browser-evaluation failures without leaking page content, URLs,
// credentials or raw Playwright call logs into the exported workbook.
export function renderedScanErrorKind(error: unknown): string {
    const message = error instanceof Error ? error.message : "";
    if (/__name|__publicField|__awaiter|__spreadValues|__spreadProps|__defProp|not well-serializable/i.test(message)) return "browser callback serialization/helper failure";
    if (/ReferenceError/i.test(message)) return "browser callback reference error";
    if (/TypeError/i.test(message)) return "browser callback type error";
    if (/SyntaxError/i.test(message)) return "browser callback syntax error";
    if (/timeout|timed out/i.test(message)) return "browser observation timed out";
    if (/target.*closed|browser.*closed|crash/i.test(message)) return "browser/page closed or crashed";
    if (/Execution context was destroyed|Cannot find context with specified id|because of a navigation|Unable to adopt element handle from a different document/i.test(message)) return "document changed during observation";
    return "browser evaluation failed";
}
async function observeMessage(page: Page, pattern: RegExp, expected: string, captureText: boolean): Promise<Observation> {
    let result: MessageScanResult;
    try {
        result = await page.locator("body, body *").evaluateAll(scanRenderedMessage, { source: pattern.source, flags: pattern.flags, captureText });
    } catch (error) {
        const kind = renderedScanErrorKind(error);
        // Preserve the existing bounded retry for transient navigation failures.
        if (kind === "document changed during observation") throw error;
        // A runtime failure must never be treated as a successful assertion.
        throw new Error(`${RENDERED_MESSAGE_VERSION}: ${kind}.`, { cause: error });
    }
    if (!result || !Number.isInteger(result.count) || !Array.isArray(result.notifications)) throw new Error(`${RENDERED_MESSAGE_VERSION}: invalid browser observation result.`);
    const version = RENDERED_MESSAGE_VERSION;
    if (result.count > 1) throw new Error("Assertion locator matched more than one element.");
    if (result.count === 1) return { passed: true, detail: `${version}: visible complete message matched.${captureText ? ` Observed ${JSON.stringify(result.observed)}, expected ${JSON.stringify(expected)}.` : ""}` };
    return { passed: false, detail: `${version}: no visible equivalent message observed.${captureText ? ` Expected ${JSON.stringify(expected)}; visible notification candidates ${JSON.stringify(result.notifications)}.` : ""}` };
}
// Explicit evidence polling keeps assertion mismatch separate from browser/locator exceptions.
// Text/value/URL are not printed in the result by default (they may contain credentials or PII).
export async function observe(page: Page, assertion: PlannedAssertion, timeout: number, captureText = false): Promise<Observation> {
    const observation = (passed: boolean, detail: string): Observation => ({ passed, detail });
    const compare = (actual: string, expected: string, mode: "exact" | "contains", kind: string) => observation(matches(actual, expected, mode), `${kind} ${matches(actual, expected, mode) ? "matched" : "did not match"} (${mode})${captureText ? `; observed ${JSON.stringify(actual.slice(0, 300))}, expected ${JSON.stringify(expected.slice(0, 300))}` : ""}`);
    if (assertion.type === "url")
        return compare(page.url(), assertion.expected, assertion.match, "URL");
    if (!('locator' in assertion))
        throw new Error("Assertion requires an unavailable adapter.");
    if (assertion.type === "visible" && assertion.anyMatch) {
        const visibleCount = await resolveLocator(page, assertion.locator).filter({ visible: true }).count();
        return observation(visibleCount > 0, visibleCount > 0
            ? `At least one matching element is visible (${visibleCount} visible).`
            : "No visible matching element observed.");
    }
    // Only positive, exact, self-describing text assertions qualify. Action,
    // negative, CSS, role, URL and value semantics remain unchanged.
    const prose = assertion.locator.strategy === "text" && assertion.locator.exact === true &&
        (assertion.type === "visible" || (assertion.type === "text" && assertion.match === "exact" && assertion.expected === assertion.locator.value))
        ? messagePattern(assertion.locator.value) : undefined;
    if (prose) return observeMessage(page, prose, assertion.locator.value, captureText);
    const target = resolveLocator(page, assertion.locator);
    const count = await target.count();
    if (count > 1) {
        // Non-prose text visibility assertions (e.g. a trigger or group identifier that
        // legitimately appears in both a sidebar and Event Logs) pass when at least one
        // matching text occurrence is visible instead of failing as ambiguous.
        if (assertion.type === "visible" && assertion.locator.strategy === "text") {
            const visibleCount = await target.filter({ visible: true }).count();
            return observation(
                visibleCount > 0,
                `Element visible: ${visibleCount > 0} (${visibleCount} of ${count} matching text occurrence(s) visible).`,
            );
        }
        throw new Error("Assertion locator matched more than one element.");
    }
    if (count === 0)
        return observation(assertion.type === "hidden", "No matching element observed.");
    switch (assertion.type) {
        case "visible": {
            const v = await target.isVisible();
            return observation(v, `Element visible: ${v}.`);
        }
        case "hidden": {
            const v = await target.isVisible();
            return observation(!v, `Element visible: ${v}.`);
        }
        case "enabled": {
            const v = await target.isEnabled({ timeout });
            return observation(v, `Element enabled: ${v}.`);
        }
        case "disabled": {
            const v = await target.isDisabled({ timeout });
            return observation(v, `Element disabled: ${v}.`);
        }
        case "text": {
            return compare(normalizeText((await target.textContent({ timeout })) ?? ""), normalizeText(assertion.expected), assertion.match, "Text");
        }
        case "value": return compare(await target.inputValue({ timeout }), assertion.expected, "exact", "Input value");
        default: throw new Error("Unsupported browser assertion.");
    }
}
interface ConfiguredAssertion {
    method: MatchingMethod;
    sensitiveValues: readonly string[];
    semantic?: SemanticEvaluator | undefined;
}

async function observeConfigured(page: Page, assertion: PlannedAssertion, timeout: number, config: ConfiguredAssertion): Promise<Observation> {
    const { method, sensitiveValues, semantic } = config;
    const safe = (value: string) => safeObservation(value, sensitiveValues);
    let observed: string;
    let expected: string;
    if (assertion.type === "url") {
        observed = page.url();
        expected = assertion.expected;
    } else if (assertion.type === "text" || assertion.type === "value") {
        const locator = assertion.locator;
        const target = resolveLocator(page, locator);
        const count = await target.count();
        if (count > 1) throw new Error("Assertion locator matched more than one element.");
        if (!count) {
            const explanation = "The element to validate was not found.";
            return { passed: false, detail: explanation, structured: { method, expected: safe(assertion.expected), observed: "", explanation } };
        }
        if (await target.evaluate(element => element.matches('input[type="password"], input[autocomplete="one-time-code"], input[name*="otp" i], input[name*="token" i], input[name*="secret" i]'))) {
            const explanation = "Validation of credential fields requires manual review.";
            return { passed: false, reviewRequired: true, detail: explanation, structured: { method, expected: "[redacted]", observed: "[redacted]", explanation } };
        }
        observed = assertion.type === "text" ? normalizeText((await target.textContent({ timeout })) ?? "") : await target.inputValue({ timeout });
        expected = assertion.type === "text" && method !== "regex" ? normalizeText(assertion.expected) : assertion.expected;
    } else {
        const result = await observe(page, assertion, timeout);
        return { ...result, structured: { method: "exact", expected: safe(assertion.description), observed: result.detail, explanation: result.detail } };
    }
    if (method === "semantic") {
        const result = semantic ? await semantic(safe(expected), safe(observed)) : { passed: false, reviewRequired: true, explanation: "Semantic validation is unavailable. Review this assertion manually." };
        return {
            passed: result.passed,
            reviewRequired: result.reviewRequired,
            ...(result.needsReview === true ? { needsReview: true } : {}),
            detail: result.explanation,
            structured: {
                method,
                expected: safe(expected),
                observed: safe(observed),
                explanation: result.explanation,
                ...(result.score !== undefined ? { score: result.score } : {}),
                ...(result.matchedAnswer ? { matchedAnswer: safe(result.matchedAnswer) } : {}),
                ...(result.thresholdBand ? { thresholdBand: result.thresholdBand } : {}),
                ...(result.appliedThresholds ? { appliedThresholds: result.appliedThresholds } : {}),
                ...(result.modelVersion ? { modelVersion: result.modelVersion } : {}),
            },
        };
    }
    const evaluation = evaluateMatchDetailed(observed, expected, method);
    return {
        passed: evaluation.passed,
        detail: evaluation.explanation,
        structured: {
            method,
            expected: safe(expected),
            observed: safe(observed),
            explanation: evaluation.explanation,
            score: evaluation.score,
        },
    };
}

export async function runAssertion(page: Page, assertion: PlannedAssertion, timeout: number, captureText = false, configured?: ConfiguredAssertion): Promise<Observation> {
    const deadline = Date.now() + timeout;
    let result: Observation;
    for (;;) {
        try {
            const remaining = Math.max(100, deadline - Date.now());
            result = configured ? await observeConfigured(page, assertion, remaining, configured) : await observe(page, assertion, remaining, captureText);
        } catch (error) {
            // A form submit can replace the document during a DOM observation.
            // Retry only known transient navigation errors, not ambiguity/crashes.
            const message = error instanceof Error ? error.message : "";
            if (!/Execution context was destroyed|Cannot find context with specified id|because of a navigation|Unable to adopt element handle from a different document/i.test(message) || page.isClosed()) throw error;
            result = { passed: false, detail: "Document changed during assertion observation." };
        }
        if (result.passed || result.reviewRequired || configured?.method === "semantic" || Date.now() >= deadline) return result;
        await new Promise<void>(resolve => setTimeout(resolve, Math.min(50, Math.max(1, deadline - Date.now()))));
    }
}
