import { messagePattern } from "./message-match.js";
import { openMatchingInstagramDm } from "./zendesk-dm-view.ts";
import { isZendeskApiUrl, resolveOAuthPlaceholders, ZendeskOAuthAccessError } from "./oauth.js";
import type { Frame, FrameLocator, Page, Locator as PWLocator } from "playwright";
import type { Locator, PlannedAction, PlannedAssertion } from "../conversion/types/conversion.types.js";
import type { MatchingMethod } from "../qa/contracts.ts";
import { evaluateMatchDetailed, safeObservation, type AssertionEvidence, type SemanticEvaluator } from "../qa/matching.js";
export const BROWSER_ACTIONS = new Set(["navigate", "click", "fill", "select", "check", "uncheck", "press", "hover", "scroll", "sendEmail", "replyToEmail", "waitForEmailReply", "checkRecentEmail", "waitFor", "ensureVisible", "reload", "extract", "socialTicket", "openInstagramDmInZendesk", "dynamicWorkflow"]);
export const BROWSER_ASSERTIONS = new Set(["visible", "hidden", "text", "url", "enabled", "disabled", "value", "emailReply", "socialCheck", "dynamicCheck"]);
export function resolveLocator(page: Page, spec: Locator): PWLocator {
    const exact = spec.exact === undefined ? {} : { exact: spec.exact };
    let root: Page | FrameLocator | PWLocator = page;
    if (spec.frames?.length) {
        for (const frameSelector of spec.frames) {
            root = (root as Page | FrameLocator).frameLocator(`css=${frameSelector}`);
        }
    }
    if (spec.scope) {
        root = root.locator(`css=${spec.scope}`);
    }
    if (spec.rowSelector && spec.rowText) {
        root = root.locator(`css=${spec.rowSelector}`).filter({ hasText: spec.rowText });
    }
    switch (spec.strategy) {
        case "css": return root.locator(`css=${spec.value}`);
        case "xpath": return root.locator(`xpath=${spec.value}`);
        case "testId": return root.getByTestId(spec.value);
        case "label": return root.getByLabel(spec.value, exact);
        case "placeholder": return root.getByPlaceholder(spec.value, exact);
        case "text": return root.getByText(spec.value, exact);
        case "role": return root.getByRole(spec.value as Parameters<Page["getByRole"]>[0], { ...exact, ...(spec.name === undefined ? {} : { name: spec.name }) });
        default: throw new Error("Unsupported locator strategy.");
    }
}
export async function assertApprovedFrames(
    page: Page,
    frames: readonly string[] | undefined,
    origins: ReadonlySet<string> | undefined,
    timeout: number,
): Promise<void> {
    if (!frames?.length) return;
    if (origins) {
        assertApprovedUrl(page.url(), origins);
    }
    let currentContainer: Page | Frame = page;
    for (const [depth, frameSelector] of frames.entries()) {
        const frameLoc: PWLocator = currentContainer.locator(`css=${frameSelector}`);
        await frameLoc.first().waitFor({ state: "attached", timeout });
        const count = await frameLoc.count();
        if (count === 0) {
            throw new Error(`Iframe "${frameSelector}" (depth ${depth + 1}) was not found.`);
        }
        if (count > 1) {
            throw new Error(`Iframe "${frameSelector}" (depth ${depth + 1}) matched ${count} elements; a unique frame selector is required.`);
        }
        const handle = await frameLoc.elementHandle({ timeout });
        if (!handle) {
            throw new Error(`Iframe "${frameSelector}" (depth ${depth + 1}) detached before resolution.`);
        }
        const contentFrame: Frame | null = await handle.contentFrame();
        if (!contentFrame || contentFrame.isDetached()) {
            throw new Error(`Iframe "${frameSelector}" (depth ${depth + 1}) is detached or unavailable.`);
        }
        const frameUrl = contentFrame.url().trim();
        if (frameUrl && frameUrl !== "about:blank" && frameUrl !== "about:srcdoc") {
            let parsed: URL;
            try {
                parsed = new URL(frameUrl);
            } catch {
                throw new Error(`Iframe "${frameSelector}" has an unsupported URL.`);
            }
            if (!["https:", "http:"].includes(parsed.protocol)) {
                throw new Error(`Iframe "${frameSelector}" uses disallowed protocol "${parsed.protocol}".`);
            }
            if (origins && !origins.has(parsed.origin)) {
                throw new Error(`Iframe "${frameSelector}" origin (${parsed.origin}) is outside the configured approved origins.`);
            }
        }
        currentContainer = contentFrame;
    }
}
const FORBIDDEN_EXTRACT_OUTPUT_PATTERN = /password|passwd|secret|credential|token|cookie|session|authorization|apikey|api_key|otp|passcode/i;
export async function extractSafeBrowserValue(
    page: Page,
    action: Extract<PlannedAction, { type: "extract" }>,
    timeout: number,
    origins?: ReadonlySet<string>,
): Promise<string> {
    if (FORBIDDEN_EXTRACT_OUTPUT_PATTERN.test(action.outputName)) {
        throw new Error(`Extracting credential or authentication output "${action.outputName}" is prohibited.`);
    }
    await assertApprovedFrames(page, action.locator.frames, origins, timeout);
    const target = resolveLocator(page, action.locator);
    const count = await target.count();
    if (count === 0) {
        throw new Error(`Extract "${action.outputName}" failed: locator matched 0 elements.`);
    }
    if (count > 1) {
        throw new Error(`Extract "${action.outputName}" failed: ambiguous locator matched ${count} elements.`);
    }
    const isSensitiveElement = await target.evaluate((el) =>
        el.matches('input[type="password"], input[autocomplete="one-time-code"], input[name*="password" i], input[name*="otp" i], input[name*="token" i], input[name*="secret" i], [data-sensitive="true"]'),
    );
    if (isSensitiveElement) {
        throw new Error(`Extracting credential or sensitive field "${action.outputName}" is prohibited.`);
    }
    const raw = action.source === "value"
        ? await target.inputValue({ timeout })
        : (await target.textContent({ timeout })) ?? "";
    const cleaned = raw.replace(/[\u200b\u00ad]/g, "").replace(/\s+/g, " ").trim();
    if (!cleaned || cleaned.length > 256) {
        throw new Error(`Extract "${action.outputName}" produced an invalid or oversized value (length ${cleaned.length}; must be 1–256 chars).`);
    }
    return cleaned;
}
/**
 * Separate bounded content-capture contract for G7 semantic evaluation (up to 4000 chars)
 * so G5's strict 256-char runtime-output extraction limit is never weakened.
 */
export async function captureBoundedSemanticText(
    page: Page,
    locator: Locator,
    maxChars: number,
    timeout: number,
    origins?: ReadonlySet<string>,
): Promise<string> {
    await assertApprovedFrames(page, locator.frames, origins, timeout);
    const target = resolveLocator(page, locator);
    const count = await target.count();
    if (count === 0) {
        throw new Error("Semantic evaluation target element was not found.");
    }
    if (count > 1) {
        throw new Error(`Semantic evaluation locator is ambiguous (matched ${count} elements).`);
    }
    const isSensitiveElement = await target.evaluate((el) =>
        el.matches('input[type="password"], input[autocomplete="one-time-code"], input[name*="password" i], input[name*="otp" i], input[name*="token" i], input[name*="secret" i], [data-sensitive="true"]'),
    );
    if (isSensitiveElement) {
        throw new Error("Semantic evaluation on credential or sensitive fields is prohibited.");
    }
    const isFormControl = await target.evaluate((el) => el.matches("input, textarea"));
    const raw = isFormControl
        ? await target.inputValue({ timeout })
        : (await target.textContent({ timeout })) ?? "";
    const bound = Math.max(64, Math.min(4000, maxChars));
    return raw.replace(/[\u200b\u00ad]/g, "").replace(/\s+/g, " ").trim().slice(0, bound);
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

export class ProcedureFieldError extends Error {
    constructor(matches: number | null | "lost") {
        super(matches === "lost" ? 'The "When to use" field did not retain the procedure steps.'
            : matches === null ? 'Could not inspect the "When to use" field.'
            : matches === 0 ? 'No visible editable field found for "When to use". Procedure Body was not entered.'
            : matches === 1 ? 'The "When to use" field changed while waiting for it to become visible.'
            : `Found ${matches} visible fields for "When to use". Procedure Body was not entered.`);
    }
}

export class TierCapacityError extends Error {
    constructor() {
        super("Zendesk rejected Save because the tier or sub-tier limit of 20 was reached. Free a slot before rerunning the selection.");
    }
}

export class TopicSaveError extends Error {
    constructor(reason: "invalid" | "missing" | "pending" | number) {
        super("Zendesk did not confirm topic creation. " + (
            reason === "invalid" ? "A topic field is marked invalid."
            : reason === "missing" ? "No topic submission request was observed after Create custom topic."
            : reason === "pending" ? "A submission was observed but the topic list did not return."
            : `The topic submission returned HTTP ${reason}.`));
    }
}

async function submitCustomTopic(page: Page, target: PWLocator, origins: ReadonlySet<string>, timeout: number) {
    const selector = 'iframe[data-testid="mountpoint-iframe"]';
    await assertApprovedFrames(page, [selector], origins, timeout);
    const frame = page.frameLocator(selector);
    const name = await frame.getByTestId("input_ticket_example_input_name").inputValue({ timeout });
    const origin = new URL(page.url()).origin;
    let sent = false;
    let failure: number | undefined;
    const matches = (request: import("playwright").Request) => {
        const url = new URL(request.url());
        return url.origin === origin && /^(POST|PUT|PATCH)$/.test(request.method())
            && /intent|topic|graphql/i.test(url.pathname) && !!name && request.postData()?.includes(name);
    };
    const onRequest = (request: import("playwright").Request) => { if (matches(request)) sent = true; };
    const onResponse = (response: import("playwright").Response) => {
        if (response.status() >= 400 && matches(response.request())) failure = response.status();
    };
    page.on("request", onRequest);
    page.on("response", onResponse);
    try {
        await target.click({ timeout });
        // Never navigate away from a pending save or resubmit on timeout.
        try {
            await frame.getByTestId("button-create-topic-menu").waitFor({ state: "visible", timeout });
        } catch (error) {
            if (!(error instanceof Error && error.name === "TimeoutError")) throw error;
            if (failure) throw new TopicSaveError(failure);
            if (await frame.locator('[aria-invalid="true"]:visible').first().isVisible()) throw new TopicSaveError("invalid");
            throw new TopicSaveError(sent ? "pending" : "missing");
        }
    } finally {
        page.off("request", onRequest);
        page.off("response", onResponse);
    }
}

// The v5 workbook points the When to use sequence at the adjacent rich-text editor.
const whenToUsePlugin = 'div[class*="WhenToUsePlugin"][class*="whenToUseField"]';

const procedureField = [
    '[placeholder*="cancel an online order" i]',
    '[aria-label^="When to use" i]',
    '[data-placeholder*="cancel an online order" i]',
    '[contenteditable]:has([data-placeholder*="cancel an online order" i])',
].join(", ");

const procedureSave = 'button[data-test-id="createButton"]:visible';
const procedureSaved = '[data-test-id="save-state-indicator"]:visible';

// Observe the one user-requested click without replaying a create request.
const procedureWrites = new WeakMap<Page, { stop: () => void; statuses: Set<string> }>();
function observeProcedureWrites(page: Page, timeout: number) {
    procedureWrites.get(page)?.stop();
    const statuses = new Set<string>();
    const onRequest = (request: import("playwright").Request) => {
        if (!["POST", "PUT", "PATCH"].includes(request.method())) return;
        const url = new URL(request.url());
        const relevant = /procedure|graphql/i.test(url.pathname);
        if (!relevant && !["xhr", "fetch"].includes(request.resourceType())) return;
        const prefix = relevant ? "procedure/GraphQL" : "other fetch/XHR";
        void request.response().then(response => {
            statuses.add(response ? `${prefix} HTTP ${response.status()}` : `${prefix} network failure`);
        }).catch(() => statuses.add("network failure"));
        statuses.add("sent");
    };
    const stop = () => {
        clearTimeout(timer);
        page.off("request", onRequest);
        procedureWrites.delete(page);
    };
    const timer = setTimeout(stop, timeout * 3);
    timer.unref();
    procedureWrites.set(page, { statuses, stop });
    page.on("request", onRequest);
}

export class ProcedureSaveError extends Error {
    constructor(reason: "missing" | "disabled" | "ambiguous" | "blocked" | "unconfirmed" |
        "unsaved" | "saving" | "invalid" | "dialog" | "failed" | "absent" | "alert") {
        super({
            missing: "No visible Save button found in the procedure editor.",
            disabled: "The procedure Save button stayed disabled. Check required fields.",
            ambiguous: "Multiple Save buttons matched. No procedure save was attempted.",
            blocked: "The procedure Save button was visible but the click did not complete.",
            unconfirmed: 'Save was clicked, but the procedure status did not confirm "Saved".',
            unsaved: 'Zendesk still shows "Unsaved changes" after Save.',
            saving: 'Zendesk was still saving when the wait ended.',
            invalid: 'A visible field is marked invalid after Save. Review the highlighted fields in the procedure editor.',
            dialog: 'A dialog is open after Save. The procedure save is not confirmed.',
            failed: 'The procedure status indicates that saving failed.',
            absent: 'The save status indicator is no longer visible after Save.',
            alert: 'Zendesk displayed an alert after Save. Review the alert in the run screenshot.',
        }[reason]);
    }
}

async function waitForProcedureSave(status: PWLocator, notices: PWLocator, timeout: number) {
    const deadline = Date.now() + timeout;
    const signals: (string | null)[] = [];
    // Ignore hidden tooltip text. Some status indicators expose only an accessible label.
    for (;;) {
        const states = await status.evaluateAll(nodes => nodes.map(node =>
            (node as HTMLElement).innerText.trim() || node.getAttribute("aria-label")?.trim() ||
            node.getAttribute("title")?.trim() || ""));
        const state = states.length === 1 ? states[0] ?? "" : "";
        if (/^(?:saved|all changes saved|changes saved|draft saved)\.?$/i.test(state)) return;
        const visible = await notices.evaluateAll(nodes => nodes.map(node =>
            node.getAttribute("aria-invalid") === "true" ? "invalid" : node.getAttribute("role")));
        for (const signal of visible) if (!signals.includes(signal)) signals.push(signal);
        const remaining = deadline - Date.now();
        if (remaining <= 0) {
            if (signals.includes("invalid")) throw new ProcedureSaveError("invalid");
            if (signals.includes("dialog") || signals.includes("alertdialog")) throw new ProcedureSaveError("dialog");
            if (/failed|could(?:n't| not) save|error saving/i.test(state)) throw new ProcedureSaveError("failed");
            if (signals.includes("alert")) throw new ProcedureSaveError("alert");
            if (!states.length) throw new ProcedureSaveError("absent");
            if (/^unsaved/i.test(state)) {
                const error = new ProcedureSaveError("unsaved");
                const statuses = procedureWrites.get(status.page())?.statuses;
                if (statuses) {
                    const responses = [...statuses].filter(s => s !== "sent");
                    error.message += responses.length ? ` Observed write responses: ${responses.join(", ")}.`
                        : statuses.size ? " A write request was sent without a confirmed response."
                        : " No procedure, GraphQL or fetch/XHR write was observed.";
                }
                throw error;
            }
            if (/^saving\b/i.test(state)) throw new ProcedureSaveError("saving");
            throw new ProcedureSaveError("unconfirmed");
        }
        await new Promise(resolve => setTimeout(resolve, Math.min(200, remaining)));
    }
}

export function resolveProcedureAction(caseId: string, action: PlannedAction): PlannedAction {
    if (caseId.trim().toUpperCase() !== "REG-S5-009" ||
        (action.type !== "waitFor" && action.type !== "click" && action.type !== "fill") ||
        action.locator.strategy !== "css") {
        return action;
    }
    // The imported workbook uses the existing-procedure ID even for the first save.
    if (action.type === "click" && ['[data-test-id="updateButton"]', '[data-test-id="createButton"]'].includes(action.locator.value)) {
        return { ...action, locator: { ...action.locator, value: procedureSave } };
    }
    if (action.type === "waitFor" && action.state === "visible" && action.locator.value === '[data-test-id="save-state-indicator"]') {
        return { ...action, locator: { ...action.locator, value: procedureSaved } };
    }
    if (action.locator.value !== '[data-test-id="ckeditor-editor-root"]') return action;
    return { ...action, locator: { ...action.locator, value: procedureField } };
}

// A draft can finish loading after the name field first becomes editable.
export async function restoreProcedureName(page: Page, previous: PlannedAction | undefined, current: PlannedAction, timeout: number) {
    if (current.type !== "waitFor" || current.locator.value !== procedureField ||
        previous?.type !== "fill" || previous.locator.value !== '[data-test-id="procedureEditorNameInput"]' ||
        previous.locator.strategy !== "css" || previous.locator.frames?.length) return;
    const name = resolveLocator(page, previous.locator);
    if (await name.inputValue({ timeout }) === "") {
        await name.fill(previous.value, { timeout });
        await name.blur({ timeout });
    }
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
    if (action.type === "reload") {
        assertApprovedUrl(page.url(), origins);
        await page.reload({ waitUntil: "domcontentloaded", timeout });
        return;
    }
    if (action.type === "ensureVisible") {
        await assertApprovedFrames(page, action.locator.frames, origins, timeout);
        await assertApprovedFrames(page, action.trigger.frames, origins, timeout);
        const target = resolveLocator(page, action.locator);
        const trigger = resolveLocator(page, action.trigger);
        const settleTimeout = Math.min(timeout, 5000);
        await Promise.race([
            target.waitFor({ state: "visible", timeout: settleTimeout }),
            trigger.waitFor({ state: "visible", timeout: settleTimeout }),
        ]).catch(() => undefined);
        if (await target.isVisible().catch(() => false)) return;
        await trigger.waitFor({ state: "visible", timeout });
        await trigger.click({ timeout });
        await target.waitFor({ state: "visible", timeout });
        return;
    }
    if (action.type === "openInstagramDmInZendesk") {
        await openMatchingInstagramDm(page, action.message, origins, timeout, runtimeSecrets?.signal);
        return;
    }
        return;
    }
    if (!('locator' in action))
        throw new Error("Action requires an unavailable adapter.");
    await assertApprovedFrames(page, action.locator.frames, origins, timeout);
    const whenToUse = action.locator.value === procedureField;
    let target = resolveLocator(page, action.locator);
    if (whenToUse) {
        const scoped = (strategy: Locator["strategy"], value: string) =>
            resolveLocator(page, { ...action.locator, strategy, value });
        // The visible caption may be in a separate wrapper with no label association.
        const controls = ':is(textarea, input[type="text"], input:not([type]), [contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"])'
            + ':not([readonly], [disabled], [aria-hidden="true"], [data-test-id="procedureEditorNameInput"])';
        const separateControls = controls + ':not([data-test-id="ckeditor-editor-root"], [data-test-id="ckeditor-editor-root"] *)';
        const group = scoped("text", "When to use").locator(
            'xpath=ancestor::*[not(self::body or self::html or .//*[@data-test-id="ckeditor-editor-root"]) and (.//textarea or .//*[@contenteditable="true"] or .//input)][1]',
        );
        // A caption and its textarea can be siblings of the body editor in a shared container.
        const caption = scoped("text", "When to use");
        const nextField = caption.locator('xpath=following::*[self::textarea or self::input or @contenteditable][1][self::textarea]');
        target = target.or(group.locator(separateControls)).or(nextField)
            .or(scoped("label", "When to use"))
            .and(scoped("css", controls + `:not(:has(${whenToUsePlugin}), ${whenToUsePlugin} *)`))
            .or(scoped("css", whenToUsePlugin))
            .filter({ visible: true });
    }
    switch (action.type) {
        case "click": {
            if (action.locator.value === procedureSave) {
                const save = target.filter({ hasText: /^\s*Save\s*$/i });
                try {
                    // Let CKEditor commit on blur before activating the toolbar.
                    await save.focus({ timeout });
                    await save.click({ trial: true, timeout });
                    observeProcedureWrites(page, timeout);
                    await save.click({ timeout });
                } catch {
                    procedureWrites.get(page)?.stop();
                    const count = await save.count();
                    if (!count) throw new ProcedureSaveError("missing");
                    if (count > 1) throw new ProcedureSaveError("ambiguous");
                    throw new ProcedureSaveError(await save.isDisabled({ timeout: 500 }) ? "disabled" : "blocked");
                }
                break;
            }
            if (action.locator.rowSelector && action.locator.rowText) {
                let rowRoot: Page | FrameLocator | PWLocator = page;
                if (action.locator.frames?.length) {
                    for (const frameSelector of action.locator.frames) {
                        rowRoot = (rowRoot as Page | FrameLocator).frameLocator(`css=${frameSelector}`);
                    }
                }
                if (action.locator.scope) {
                    rowRoot = rowRoot.locator(`css=${action.locator.scope}`);
                }
                const matchedRow = rowRoot
                    .locator(`css=${action.locator.rowSelector}`)
                    .filter({ hasText: action.locator.rowText });
                await matchedRow.waitFor({ state: "visible", timeout });
                await matchedRow.scrollIntoViewIfNeeded({ timeout });
                await matchedRow.hover({ timeout });
                const targetCount = await target.count();
                if (targetCount !== 1) {
                    throw new Error(`Row-scoped click expected 1 target element, found ${targetCount}.`);
                }
                try {
                    await target.click({ timeout: Math.min(timeout, 4000) });
                } catch {
                    await matchedRow.hover({ timeout: Math.min(timeout, 3000) }).catch(() => undefined);
                    await target.click({ timeout: Math.min(timeout, 5000), force: true });
                }
                break;
            }
            const submittingTopic = action.locator.name === "Create custom topic" && !action.locator.frames
                && new URL(page.url()).pathname === "/admin/ai/intelligent-triage/intent/add_custom_topic";
            if (submittingTopic) {
                await submitCustomTopic(page, target, origins, timeout);
                break;
            }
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
            if (action.locator.strategy === "css" && /^\[data-testid="add-(?:sub-)?tier-save-btn"\]$/.test(action.locator.value)) {
                const limit = page.getByText(/max allowed tiers\/subtiers is 20/i);
                const input = resolveLocator(page, { ...action.locator, value: action.locator.value.replace("-save-btn", "-input") });
                await Promise.race([
                    input.waitFor({ state: "hidden", timeout }),
                    limit.first().waitFor({ state: "visible", timeout }).then(() => { throw new TierCapacityError(); }),
                ]);
            }
            break;
        }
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
            if (whenToUse && await fillTarget.evaluate((el, selector) => el.matches(selector), whenToUsePlugin)) {
                // The paragraph inherits editability from the whole procedure. Filling or
                // selecting all on that root would also replace the separate body text.
                await fillTarget.locator("p").first().click({ timeout });
                const ready = await fillTarget.evaluate(el => {
                    const selection = el.ownerDocument.getSelection();
                    return selection?.isCollapsed && el.contains(selection.anchorNode) &&
                        el.contains(selection.focusNode) && !el.textContent?.trim();
                });
                if (!ready) throw new ProcedureFieldError("lost");
                await page.keyboard.type(resolvedValue, { delay: 20 });
                await fillTarget.evaluate(el => {
                    const active = el.ownerDocument.activeElement;
                    if (active instanceof HTMLElement && (active.contains(el) || el.contains(active))) active.blur();
                });
                // Give the editor's deferred change handler a quiet interval, then
                // re-read the live field below before permitting a single Save.
                const deadline = Date.now() + timeout;
                let stableSince = Date.now();
                while (Date.now() - stableSince < 750) {
                    if (Date.now() >= deadline) throw new ProcedureFieldError("lost");
                    await new Promise(resolve => setTimeout(resolve, 100));
                    const value = await fillTarget.innerText({ timeout: Math.max(1, deadline - Date.now()) });
                    if (value !== resolvedValue.replace(/\r\n?/g, "\n")) stableSince = Date.now();
                }
            } else {
                await fillTarget.fill(resolvedValue, { timeout });
            }
            if (whenToUse) {
                await fillTarget.blur({ timeout });
                const retained = await fillTarget.evaluate(el =>
                    el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement ? el.value : (el as HTMLElement).innerText);
                if (retained !== resolvedValue.replace(/\r\n?/g, "\n")) {
                    throw new ProcedureFieldError("lost");
                }
            }
            break;
        }
        // v4 stores a value for native <select>; combobox mode selects via accessible option/menuitem.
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
            if (action.mode === "combobox") {
                await target.click({ timeout });
                const optionLocator = page
                    .getByRole("option", { name: resolvedOption, exact: true })
                    .or(page.getByRole("menuitem", { name: resolvedOption, exact: true }))
                    .filter({ visible: true });
                await optionLocator.first().click({ timeout });
            } else {
                await target.selectOption({ value: resolvedOption }, { timeout });
            }
            break;
        }
        case "check":
            await target.check({ timeout });
            break;
        case "uncheck":
            await target.uncheck({ timeout });
            break;
        case "press":
            // Garden can commit the option on click or leave it highlighted.
            // Do not reopen a category that has already been committed.
            if (action.key === "Enter" && action.locator.value === '[data-garden-id="dropdowns.combobox.trigger"][aria-expanded="true"]'
                && !await target.isVisible()) break;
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
            if (action.locator.value === procedureSaved && action.state === "visible") {
                const notices = resolveLocator(page, { ...action.locator,
                    value: ':is([aria-invalid="true"], [role="dialog"], [role="alertdialog"], [role="alert"]):visible' });
                try {
                    await waitForProcedureSave(target, notices, timeout);
                } finally {
                    procedureWrites.get(page)?.stop();
                }
                break;
            }
            // For visible waits using a wildcard XPath (e.g. (//*[contains(...,"...")])[last()]),
            // exclude non-rendered tags (<script>/<style>) and hidden DOM nodes so embedded JSON
            // or hidden screen-reader elements do not mask the visible UI element.
            if (whenToUse && action.state === "visible") {
                try {
                    await target.waitFor({ state: "visible", timeout });
                } catch {
                    throw new ProcedureFieldError(await target.count().catch(() => null));
                }
            } else if (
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
export async function observe(page: Page, assertion: PlannedAssertion, timeout: number, captureText = false, origins?: ReadonlySet<string>): Promise<Observation> {
    const observation = (passed: boolean, detail: string): Observation => ({ passed, detail });
    const compare = (actual: string, expected: string, mode: "exact" | "contains", kind: string) => observation(matches(actual, expected, mode), `${kind} ${matches(actual, expected, mode) ? "matched" : "did not match"} (${mode})${captureText ? `; observed ${JSON.stringify(actual.slice(0, 300))}, expected ${JSON.stringify(expected.slice(0, 300))}` : ""}`);
    if (assertion.type === "url")
        return compare(page.url(), assertion.expected, assertion.match, "URL");
    if (!('locator' in assertion))
        throw new Error("Assertion requires an unavailable adapter.");
    await assertApprovedFrames(page, assertion.locator.frames, origins, timeout);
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
        await assertApprovedFrames(page, locator.frames, undefined, timeout);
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
