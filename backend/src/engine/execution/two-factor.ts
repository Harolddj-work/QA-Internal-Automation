import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import type { Locator as PWLocator, Page } from "playwright";
import type { AttemptNumber } from "./attempt-policy.js";
import type { PlannedAction } from "../conversion/types/conversion.types.js";
import { isZendeskApiUrl, isZendeskOAuthUrl } from "./oauth.js";

export const DEFAULT_TWO_FACTOR_TIMEOUT_MS = 120_000;
const POLL_INTERVAL_MS = 300;

export const TWO_FACTOR_PLACEHOLDER_PATTERN =
  /\{\{\s*(?:2FA_CODE|OTP_CODE|OTP|MFA_CODE)\s*\}\}/i;

const EXPLICIT_TWO_FACTOR_TEXT_PATTERN =
  /\b(?:2fa|two[- ]?factor|otp|one[- ]?time[- ]?(?:code|passcode|password)|mfa|authenticator[- ]?code|verification[- ]?code|security[- ]?code|totp)\b/i;

export class TwoFactorTimeoutError extends Error {
  constructor(timeoutMs: number) {
    const minutes = Math.round(timeoutMs / 60_000);
    const label = minutes === 1 ? "1 minute" : `${minutes} minutes`;
    super(`2FA verification timed out after ${label}.`);
    this.name = "TwoFactorTimeoutError";
  }
}

export class TwoFactorCancelledError extends Error {
  constructor() {
    super("2FA verification was cancelled by the user.");
    this.name = "TwoFactorCancelledError";
  }
}

export interface TwoFactorChallenge {
  challengeId: string;
  type: "2fa";
  testCaseId: string;
  sourceSheet: string;
  sourceRow: number;
  attempt: AttemptNumber;
  prompt: string;
  pageUrl: string;
  createdAt: string;
  expiresAt: string;
  timeoutMs: number;
}

interface TwoFactorResponsePayload {
  challengeId: string;
  code?: string;
  cancelled?: boolean;
}

export interface TwoFactorRequestContext {
  interactionDirectory?: string | undefined;
  timeoutMs: number;
  testCaseId: string;
  sourceSheet: string;
  sourceRow: number;
  attempt: AttemptNumber;
  pageUrl: string;
  prompt: string;
  progress?: ((message: string) => void) | undefined;
  signal?: AbortSignal | undefined;
}

const LOGIN_CONTEXT_PATTERN =
  /\b(?:log[\s-]?in|sign[\s-]?in|password|passwd|sso|2fa|two[- ]?factor|mfa|totp|authenticator)\b/i;

const LOGIN_URL_PATTERN =
  /\/(?:login|signin|sign-in|log-in|access\/normal|auth\/v2\/login|sso|two_factor|2fa|mfa|verification\/email)\b/i;

export function caseInvolvesLogin(item: {
  scenario?: string | null;
  preCondition?: string | null;
  sourceTestSteps?: string | null;
  actions: readonly PlannedAction[];
}): boolean {
  const metadata = [item.scenario ?? "", item.preCondition ?? ""]
    .join(" ")
    .replace(/\bauthenticate\s+(?:with|using)\s+(?:zendesk\s+)?oauth\b/gi, " ")
    .replace(/https?:\/\/[^\s"'<>`)\]},;]+/gi, (url) =>
      isZendeskOAuthUrl(url) || isZendeskApiUrl(url) ? " " : url,
    );
  if (LOGIN_CONTEXT_PATTERN.test(metadata)) return true;

  for (const action of item.actions) {
    if (action.type === "navigate") {
      if (isZendeskOAuthUrl(action.url) || isZendeskApiUrl(action.url)) {
        continue;
      }
      if (LOGIN_URL_PATTERN.test(action.url)) {
        return true;
      }
    }
    if ("locator" in action && action.locator) {
      const targetText = `${action.locator.value} ${action.locator.name ?? ""}`;
      if (LOGIN_CONTEXT_PATTERN.test(targetText)) return true;
    }
    // Check sourceStep with quoted literals stripped so prose like "I did not share my OTP" never matches.
    const unquotedStep = (action.sourceStep ?? "").replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g, " ");
    if (LOGIN_CONTEXT_PATTERN.test(unquotedStep)) return true;
  }
  return false;
}

export function isExplicitTwoFactorAction(action: PlannedAction): boolean {
  if ("value" in action && typeof action.value === "string" && TWO_FACTOR_PLACEHOLDER_PATTERN.test(action.value)) {
    return true;
  }

  const locatorText =
    "locator" in action && action.locator
      ? `${action.locator.value} ${action.locator.name ?? ""}`
      : "";

  if (action.type === "fill") {
    // Only treat a fill action as an explicit 2FA prompt if the target locator itself is a
    // 2FA/OTP field (never match prose inside the filled value like "I did not share my OTP").
    if (!EXPLICIT_TWO_FACTOR_TEXT_PATTERN.test(locatorText)) {
      return false;
    }
    const val = action.value.trim();
    return val.length === 0 || TWO_FACTOR_PLACEHOLDER_PATTERN.test(val);
  }

  if (action.type === "waitFor") {
    const unquotedStep = (action.sourceStep ?? "").replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g, " ");
    return EXPLICIT_TWO_FACTOR_TEXT_PATTERN.test(`${locatorText} ${unquotedStep}`);
  }

  return false;
}

async function writeFileAtomically(filePath: string, content: string): Promise<void> {
  const tempPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tempPath, content, { encoding: "utf8", mode: 0o600 });
  await fs.rename(tempPath, filePath);
}

async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Pauses worker execution, publishes a 2FA challenge file for the UI to display,
 * and polls for the user's submitted code up to `timeoutMs` (default 2 minutes).
 */
export async function requestTwoFactorCode(ctx: TwoFactorRequestContext): Promise<string> {
  ctx.signal?.throwIfAborted();
  if (!ctx.interactionDirectory) {
    throw new TwoFactorTimeoutError(ctx.timeoutMs);
  }

  await fs.mkdir(ctx.interactionDirectory, { recursive: true, mode: 0o700 });
  const challengePath = path.join(ctx.interactionDirectory, "challenge.json");
  const responsePath = path.join(ctx.interactionDirectory, "response.json");

  // Clear any stale response before issuing a new challenge.
  await fs.rm(responsePath, { force: true }).catch(() => undefined);

  const challengeId = randomUUID();
  const now = Date.now();
  const deadline = now + ctx.timeoutMs;
  const challenge: TwoFactorChallenge = {
    challengeId,
    type: "2fa",
    testCaseId: ctx.testCaseId,
    sourceSheet: ctx.sourceSheet,
    sourceRow: ctx.sourceRow,
    attempt: ctx.attempt,
    prompt: ctx.prompt,
    pageUrl: ctx.pageUrl,
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(deadline).toISOString(),
    timeoutMs: ctx.timeoutMs,
  };

  await writeFileAtomically(challengePath, JSON.stringify(challenge, null, 2));
  ctx.progress?.(`Paused for 2FA verification on ${ctx.testCaseId} (waiting up to ${Math.round(ctx.timeoutMs / 1000)}s)...`);

  try {
    while (Date.now() < deadline) {
      ctx.signal?.throwIfAborted();
      try {
        const raw = await fs.readFile(responsePath, "utf8");
        const parsed = JSON.parse(raw) as Partial<TwoFactorResponsePayload>;
        if (parsed && parsed.challengeId === challengeId) {
          await fs.rm(responsePath, { force: true }).catch(() => undefined);
          if (parsed.cancelled) {
            throw new TwoFactorCancelledError();
          }
          const code = typeof parsed.code === "string" ? parsed.code.trim() : "";
          if (code.length > 0) {
            return code;
          }
        }
      } catch (error) {
        if (error instanceof TwoFactorCancelledError) throw error;
        // Response file not written yet or mid-write; keep polling.
      }
      await sleep(Math.min(POLL_INTERVAL_MS, Math.max(50, deadline - Date.now())));
    }
    throw new TwoFactorTimeoutError(ctx.timeoutMs);
  } finally {
    await fs.rm(challengePath, { force: true }).catch(() => undefined);
    await fs.rm(responsePath, { force: true }).catch(() => undefined);
  }
}

export interface DetectedTwoFactorInput {
  mode: "single" | "segmented";
  selector: string;
  segmentCount?: number;
  promptHint?: string;
}

// Compiled once from a static string so tsx/esbuild never injects __name helpers
// into serialized browser functions (matching browser.ts scanRenderedMessage).
const detectTwoFactorInDom = new Function(String.raw`
  const pattern = /\b(?:2fa|two[- ]?factor|otp|one[- ]?time[- ]?(?:code|passcode|password)?|mfa|verification[- ]?code|authenticator|security[- ]?code|passcode|totp)\b/i;
  const pageContextPattern = /\b(?:2fa|two[- ]?factor|one[- ]?time|mfa|verification\s+code|verify\s+your\s+(?:identity|account|device|email|login)|enter\s+(?:the\s+)?(?:6[- ]?digit\s+)?(?:verification\s+)?code|authenticator|security\s+code|passcode|totp)\b/i;
  const genericCodeFieldPattern = /\b(?:code|pin|otp|passcode)\b/i;
  const nonTwoFactorFieldPattern = /\b(?:zip|postal|area|country|currency|promo|coupon|discount|card|reference|transaction|amount|subject|description|email|phone)\b/i;
  const urlPattern = /two[-_]?factor|2fa|mfa|otp|verify[-_]?code|verification|totp|challenge/i;
  const nonAuthFormUrlPattern = /\/hc\/[^/]+\/requests\b/i;

  if (nonAuthFormUrlPattern.test(window.location.pathname || "")) return null;

  function isVisible(el) {
    if (el.hidden) return false;
    const style = window.getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function labelForInput(input) {
    const parts = [];
    if (input.name) parts.push(input.name);
    if (input.id) parts.push(input.id);
    if (input.placeholder) parts.push(input.placeholder);
    const ariaLabel = input.getAttribute("aria-label");
    if (ariaLabel) parts.push(ariaLabel);
    const autoComplete = input.getAttribute("autocomplete");
    if (autoComplete) parts.push(autoComplete);
    if (input.id) {
      const explicit = document.querySelector('label[for="' + CSS.escape(input.id) + '"]');
      if (explicit && explicit.textContent) parts.push(explicit.textContent);
    }
    const wrappingLabel = input.closest("label");
    if (wrappingLabel && wrappingLabel.textContent) parts.push(wrappingLabel.textContent);
    return parts.join(" ");
  }

  function uniqueSelector(input) {
    if (input.id) return "#" + CSS.escape(input.id);
    const ac = input.getAttribute("autocomplete");
    if (ac === "one-time-code") return 'input[autocomplete="one-time-code"]';
    if (input.name) return 'input[name="' + CSS.escape(input.name) + '"]';
    const dataTest = input.getAttribute("data-testid") || input.getAttribute("data-test");
    if (dataTest) {
      const attr = input.hasAttribute("data-testid") ? "data-testid" : "data-test";
      return 'input[' + attr + '="' + CSS.escape(dataTest) + '"]';
    }
    return 'input[data-qa-2fa-target="1"]';
  }

  const visibleInputs = Array.from(document.querySelectorAll("input")).filter(function (input) {
    const type = (input.type || "text").toLowerCase();
    if (type !== "text" && type !== "tel" && type !== "number" && type !== "password" && type !== "") return false;
    if (input.disabled || input.readOnly) return false;
    return isVisible(input);
  });

  if (visibleInputs.length === 0) return null;

  const otcInput = visibleInputs.find(function (input) {
    return (input.getAttribute("autocomplete") || "").toLowerCase() === "one-time-code";
  });
  if (otcInput) {
    otcInput.setAttribute("data-qa-2fa-target", "1");
    return {
      mode: "single",
      selector: uniqueSelector(otcInput),
      promptHint: "One-time verification code input detected.",
    };
  }

  const singleCharInputs = visibleInputs.filter(function (input) {
    return input.getAttribute("maxlength") === "1";
  });
  const bodyText = ((document.body && document.body.innerText) || "").slice(0, 4000);
  const contextMentions2fa = pageContextPattern.test(bodyText) || urlPattern.test(window.location.href);
  if (singleCharInputs.length >= 4 && singleCharInputs.length <= 8 && contextMentions2fa) {
    singleCharInputs.forEach(function (input, idx) {
      input.setAttribute("data-qa-2fa-segment", String(idx));
    });
    return {
      mode: "segmented",
      selector: "input[data-qa-2fa-segment]",
      segmentCount: singleCharInputs.length,
      promptHint: singleCharInputs.length + "-digit verification code input detected.",
    };
  }

  const matched = visibleInputs.find(function (input) {
    const label = labelForInput(input);
    if (nonTwoFactorFieldPattern.test(label)) return false;
    if (pattern.test(label)) return true;
    if (contextMentions2fa && genericCodeFieldPattern.test(label)) return true;
    return false;
  });
  if (matched) {
    matched.setAttribute("data-qa-2fa-target", "1");
    return {
      mode: "single",
      selector: uniqueSelector(matched),
      promptHint: "Two-factor verification code input detected.",
    };
  }

  return null;
`) as () => DetectedTwoFactorInput | null;

/**
 * Inspects the live DOM for a visible 2FA / OTP / MFA code input.
 * Carefully avoids false positives on standard username, email, or password fields.
 */
export async function detectLiveTwoFactorInput(page: Page): Promise<DetectedTwoFactorInput | null> {
  if (page.isClosed()) return null;

  try {
    return await page.evaluate(detectTwoFactorInDom);
  } catch {
    return null;
  }
}

/**
 * Fills the detected 2FA input (single field or split digit boxes) and submits the form.
 */
export async function fillAndSubmitDetectedTwoFactor(
  page: Page,
  detected: DetectedTwoFactorInput,
  code: string,
  timeout: number,
): Promise<void> {
  let focusTarget: PWLocator;

  if (detected.mode === "segmented" && detected.segmentCount) {
    const chars = code.replace(/\s+/g, "").split("");
    for (let i = 0; i < detected.segmentCount && i < chars.length; i += 1) {
      await page.locator(`input[data-qa-2fa-segment="${i}"]`).fill(chars[i]!, { timeout });
    }
    focusTarget = page.locator(`input[data-qa-2fa-segment="${Math.min(chars.length, detected.segmentCount) - 1}"]`);
  } else {
    const input = page.locator(detected.selector).first();
    await input.fill(code, { timeout });
    focusTarget = input;
  }

  const urlBeforeSubmit = page.url();

  // Try clicking a visible verify/submit button; fall back to pressing Enter.
  const submitCandidates = [
    page.locator('button[type="submit"], input[type="submit"]').first(),
    page.getByRole("button", { name: /^(?:verify|submit|confirm|continue|sign in|log in|next|authenticate)$/i }).first(),
  ];

  let submitted = false;
  for (const candidate of submitCandidates) {
    try {
      if (await candidate.isVisible({ timeout: 500 })) {
        await candidate.click({ timeout });
        submitted = true;
        break;
      }
    } catch {
      // Try next candidate
    }
  }

  if (!submitted) {
    await focusTarget.press("Enter", { timeout });
  }

  // Wait for the post-2FA redirect/navigation to complete before continuing so the
  // next step (e.g. navigating to an authenticated URL) does not collide with it.
  await page
    .waitForURL((url) => url.toString() !== urlBeforeSubmit, { timeout: Math.min(timeout, 10000) })
    .catch(() => undefined);
  await page.waitForLoadState("domcontentloaded", { timeout: Math.min(timeout, 5000) }).catch(() => undefined);
  await sleep(500);
}
