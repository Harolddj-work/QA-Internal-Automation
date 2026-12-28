import { messagePattern } from "./message-match.js";
import { isZendeskApiUrl, resolveOAuthPlaceholders, ZendeskOAuthAccessError } from "./oauth.js";
import type { Page, Locator as PWLocator } from "playwright";
import type { Locator, PlannedAction, PlannedAssertion } from "../conversion/types/conversion.types.js";
import type { MatchingMethod } from "../qa/contracts.ts";
import { evaluateMatchDetailed, safeObservation, type AssertionEvidence, type SemanticEvaluator } from "../qa/matching.js";
export const BROWSER_ACTIONS = new Set(["navigate", "click", "fill", "select", "check", "uncheck", "press", "hover", "scroll", "sendEmail", "waitForEmailReply", "waitFor", "reload", "extract"]);
export const BROWSER_ASSERTIONS = new Set(["visible", "hidden", "text", "url", "enabled", "disabled", "value", "emailReply"]);
export function resolveLocator(page: Page, spec: Locator): PWLocator {
    const exact = spec.exact === undefined ? {} : { exact: spec.exact };
    const root: Page | PWLocator = spec.scope ? page.locator(`css=${spec.scope}`) : page;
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
const FORBIDDEN_EXTRACT_OUTPUT_PATTERN = /password|passwd|secret|credential|token|cookie|session|authorization|apikey|api_key|otp|passcode/i;
export async function extractSafeBrowserValue(
    page: Page,
    action: Extract<PlannedAction, { type: "extract" }>,
    timeout: number,
): Promise<string> {
    if (FORBIDDEN_EXTRACT_OUTPUT_PATTERN.test(action.outputName)) {
        throw new Error(`Extracting credential or authentication output "${action.outputName}" is prohibited.`);
    }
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
): Promise<string> {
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
        return;
    }
    if (action.type === "reload") {
        assertApprovedUrl(page.url(), origins);
        await page.reload({ waitUntil: "domcontentloaded", timeout });
        return;
    }
    if (!('locator' in action))
        throw new Error("Action requires an unavailable adapter.");
    const target = resolveLocator(page, action.locator);
    switch (action.type) {
        case "click":
            await target.click({ timeout });
            break;
        case "fill": {
            let fillTarget = target;
            if (action.locator.strategy === "label") {
                const count = await target.count();
                if (count > 1) {
                    const visibleIndices: number[] = [];
                    for (let i = 0; i < count; i += 1) {
                        if (await target.nth(i).isVisible()) visibleIndices.push(i);
                    }
                    if (visibleIndices.length === 1) {
                        fillTarget = target.nth(visibleIndices[0]!);
                    }
                }
            }
            const resolvedValue = runtimeSecrets?.overrideValue !== undefined
                ? runtimeSecrets.overrideValue
                : resolveOAuthPlaceholders(action.value, runtimeSecrets?.zendeskOAuthToken);
            await fillTarget.fill(resolvedValue, { timeout });
            break;
        }
        // v4 stores a value for native <select>; combobox mode selects via accessible option/menuitem.
        case "select": {
            const resolvedOption = runtimeSecrets?.overrideValue !== undefined
                ? runtimeSecrets.overrideValue
                : resolveOAuthPlaceholders(action.value, runtimeSecrets?.zendeskOAuthToken);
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
