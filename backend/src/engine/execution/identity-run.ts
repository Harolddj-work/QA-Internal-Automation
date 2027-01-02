import type { Browser, BrowserContext, Page } from "playwright";
import type { ObserverCheckConfig } from "../qa/identities.ts";
import { assertApprovedUrl, resolveLocator } from "./browser.js";
import { isExplicitLoginUrl, isZendeskHost, isZendeskSignInRedirectUrl } from "./oauth.js";

export interface ObserverVerificationOutcome {
  passed: boolean;
  classification: "confirmed_absent" | "confirmed_visible" | "unexpected_visible" | "unexpected_absent" | "auth_failed" | "workspace_not_ready" | "navigation_failed";
  detail: string;
  authFailure?: boolean;
}

/**
 * Runs a secondary-identity visibility or privacy check in a completely isolated
 * Playwright BrowserContext initialized from the observer's own storageState.
 *
 * Explicitly distinguishes confirmed absence from:
 * - Failed navigation / unapproved origin
 * - Expired authentication / sign-in redirect
 * - Missing workspace access / incomplete page loading
 */
export async function executeObserverVisibilityCheck(params: {
  browser: Browser;
  observerAlias: string;
  storageStatePath: string;
  check: ObserverCheckConfig;
  origins: ReadonlySet<string>;
  timeout: number;
  signal?: AbortSignal | undefined;
}): Promise<ObserverVerificationOutcome> {
  const { browser, observerAlias, storageStatePath, check, origins, timeout, signal } = params;
  signal?.throwIfAborted();

  try {
    assertApprovedUrl(check.url, origins);
  } catch {
    return {
      passed: false,
      classification: "navigation_failed",
      detail: `Observer "${observerAlias}" target URL is outside approved origins.`,
    };
  }

  let context: BrowserContext | undefined;
  let page: Page | undefined;

  try {
    context = await browser.newContext({
      serviceWorkers: "block",
      storageState: storageStatePath,
    });
    await context.route("**/*", async (route) => {
      const req = route.request();
      if (req.isNavigationRequest()) {
        try {
          assertApprovedUrl(req.url(), origins);
        } catch {
          await route.abort();
          return;
        }
      }
      await route.fallback();
    });

    page = await context.newPage();
    page.setDefaultTimeout(timeout);
    page.setDefaultNavigationTimeout(timeout);

    const response = await page.goto(check.url, {
      waitUntil: "domcontentloaded",
      timeout,
    });

    const status = response?.status() ?? 200;
    const currentUrl = page.url();
    const loginFormVisible = await page
      .locator('#user_email, input[type="password"]')
      .first()
      .isVisible()
      .catch(() => false);

    if (
      status === 401
      || isZendeskSignInRedirectUrl(currentUrl)
      || isExplicitLoginUrl(currentUrl)
      || (isZendeskHost(currentUrl) && loginFormVisible)
    ) {
      return {
        passed: false,
        classification: "auth_failed",
        authFailure: true,
        detail: `Authentication Required: Observer identity "${observerAlias}" redirected to sign-in. Reconnect "${observerAlias}" in Connections.`,
      };
    }

    if (status === 403) {
      return {
        passed: false,
        classification: "workspace_not_ready",
        detail: `Observer identity "${observerAlias}" received HTTP 403 (insufficient permissions); absence cannot be confirmed without workspace access.`,
      };
    }

    // Confirm the observer's workspace actually loaded before asserting absence.
    try {
      await page
        .locator(`css=${check.workspaceReadySelector}`)
        .first()
        .waitFor({ state: "visible", timeout });
    } catch {
      const lateAuthRedirect =
        isZendeskSignInRedirectUrl(page.url())
        || isExplicitLoginUrl(page.url())
        || (await page.locator('#user_email, input[type="password"]').first().isVisible().catch(() => false));
      if (lateAuthRedirect) {
        return {
          passed: false,
          classification: "auth_failed",
          authFailure: true,
          detail: `Authentication Required: Observer identity "${observerAlias}" session expired during page load.`,
        };
      }
      return {
        passed: false,
        classification: "workspace_not_ready",
        detail: `Observer identity "${observerAlias}" could not confirm workspace readiness (${check.workspaceReadySelector}); missing element alone does not prove privacy.`,
      };
    }

    const target = resolveLocator(page, check.locator);
    const visibleCount = await target.filter({ visible: true }).count();

    if (check.expect === "absent") {
      if (visibleCount === 0) {
        return {
          passed: true,
          classification: "confirmed_absent",
          detail: `Observer "${observerAlias}" loaded the authenticated workspace and confirmed the target record is absent.`,
        };
      }
      return {
        passed: false,
        classification: "unexpected_visible",
        detail: `Privacy check failed: Observer "${observerAlias}" unexpectedly saw ${visibleCount} visible match(es) for the private target.`,
      };
    }

    if (visibleCount > 0) {
      return {
        passed: true,
        classification: "confirmed_visible",
        detail: `Observer "${observerAlias}" confirmed the target record is visible (${visibleCount} match).`,
      };
    }
    return {
      passed: false,
      classification: "unexpected_absent",
      detail: `Observer "${observerAlias}" loaded the workspace, but the expected visible target was not found.`,
    };
  } catch (error) {
    return {
      passed: false,
      classification: "navigation_failed",
      detail: `Observer "${observerAlias}" check failed: ${error instanceof Error ? error.message : "navigation error"}.`,
    };
  } finally {
    if (context) {
      await context.close().catch(() => undefined);
    }
  }
}
