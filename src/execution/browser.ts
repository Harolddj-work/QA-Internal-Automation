import { messagePattern } from "./message-match.js";
import type { Page, Locator as PWLocator } from "playwright";
import type { Locator, PlannedAction, PlannedAssertion } from "../conversion/types/conversion.types.js";
export const BROWSER_ACTIONS = new Set(["navigate", "click", "fill", "select", "check", "uncheck", "press", "hover", "waitFor"]);
export const BROWSER_ASSERTIONS = new Set(["visible", "hidden", "text", "url", "enabled", "disabled", "value"]);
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
export async function runAction(page: Page, action: PlannedAction, origins: ReadonlySet<string>, timeout: number): Promise<void> {
    if (action.type === "navigate") {
        assertApprovedUrl(action.url, origins);
        await page.goto(action.url, { waitUntil: "domcontentloaded", timeout });
        return;
    }
    if (!('locator' in action))
        throw new Error("Action requires an unavailable adapter.");
    const target = resolveLocator(page, action.locator);
    switch (action.type) {
        case "click":
            await target.click({ timeout });
            break;
        case "fill":
            await target.fill(action.value, { timeout });
            break;
        // v4 stores a value, not a label. Never guess between the two.
        case "select":
            await target.selectOption({ value: action.value }, { timeout });
            break;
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
        case "waitFor":
            await target.waitFor({ state: action.state, timeout });
            break;
        default: throw new Error("Unsupported browser action.");
    }
}
export interface Observation {
    passed: boolean;
    detail: string;
}
const normalizeText = (s: string) => s.replace(/[\u200b\u00ad]/g, "").replace(/\s+/g, " ").trim();
export function matches(actual: string, expected: string, mode: "exact" | "contains"): boolean {
    return mode === "exact" ? actual === expected : actual.includes(expected);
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
    // Only positive, exact, self-describing text assertions qualify. Action,
    // negative, CSS, role, URL and value semantics remain unchanged.
    const prose = assertion.locator.strategy === "text" && assertion.locator.exact === true &&
        (assertion.type === "visible" || (assertion.type === "text" && assertion.match === "exact" && assertion.expected === assertion.locator.value))
        ? messagePattern(assertion.locator.value) : undefined;
    const target = prose ? page.getByText(prose) : resolveLocator(page, assertion.locator);
    const count = await target.count();
    if (count > 1)
        throw new Error("Assertion locator matched more than one element.");
    if (count === 0)
        return observation(assertion.type === "hidden", "No matching element observed.");
    switch (assertion.type) {
        case "visible": {
            const v = await target.isVisible();
            return observation(v, `Element visible: ${v}.${prose ? " (normalized UI message)" : ""}`);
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
            if (prose) {
                if (!await target.isVisible()) return observation(false, "Expected message is not visible.");
                const actual = normalizeText(await target.innerText({ timeout }));
                const passed = prose.test(actual);
                return observation(passed, `Text ${passed ? "matched" : "did not match"} (normalized UI message)${captureText ? `; observed ${JSON.stringify(actual.slice(0, 300))}, expected ${JSON.stringify(assertion.expected.slice(0, 300))}` : ""}`);
            }
            return compare(normalizeText((await target.textContent({ timeout })) ?? ""), normalizeText(assertion.expected), assertion.match, "Text");
        }
        case "value": return compare(await target.inputValue({ timeout }), assertion.expected, "exact", "Input value");
        default: throw new Error("Unsupported browser assertion.");
    }
}
export async function runAssertion(page: Page, assertion: PlannedAssertion, timeout: number, captureText = false): Promise<Observation> {
    const deadline = Date.now() + timeout;
    let result: Observation;
    do {
        // Do not give a real browser RPC a 1 ms timeout at the polling boundary.
        // A final in-flight read can extend the nominal assertion budget by <100 ms.
        result = await observe(page, assertion, Math.max(100, deadline - Date.now()), captureText);
        if (result.passed || Date.now() >= deadline)
            return result;
        await new Promise<void>(resolve => setTimeout(resolve, Math.min(50, Math.max(1, deadline - Date.now()))));
    } while (Date.now() < deadline);
    return result;
}
