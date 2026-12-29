import { setTimeout as delay } from "node:timers/promises";
import type { Locator, Page } from "playwright";
import type { PlannedAction, PlannedAssertion } from "../conversion/types/conversion.types.js";
import { needsFacebookCustomerSession, socialSearchReference } from "../conversion/utils/social-ticket.js";
import { isRequesterId } from "../conversion/utils/social-authoring.js";
import { findMatchingViewForTicket, openTicketInZendeskUi, openView, ticketInView, zendeskClient } from "./zendesk-ticket-check.js";
import { assertApprovedUrl, type Observation } from "./browser.js";
import { facebookPageKey, facebookPost, isSameFacebookPost } from "./facebook-page.js";
import { facebookMessagesUrl, facebookMessengerThreadId, isBrowserAccountSignInUrl } from "./browser-account-session.js";
import type { RunnerOptions } from "./runner.js";
import { SubmittedTicketLookupError } from "./zendesk-api.js";

type Action = Extract<PlannedAction, { type: "socialTicket" }>;
type Check = Extract<PlannedAssertion, { type: "socialCheck" }>;
type RecordData = Record<string, unknown>;

function requireValue(value: unknown, detail: string): asserts value {
    if (!value) throw new SubmittedTicketLookupError(detail);
}

function record(value: unknown): RecordData {
    return value && typeof value === "object" ? value as RecordData : {};
}

function records(value: unknown): RecordData[] {
    return Array.isArray(value) ? value.map(record) : [];
}

function positiveId(value: unknown): number {
    const id = Number(value);
    requireValue(Number.isSafeInteger(id) && id > 0, "Zendesk did not provide a valid record ID.");
    return id;
}

function setting(action: Action, key: string): string {
    const value = action.data[key.toLowerCase()];
    requireValue(value, "Set " + key + " in Test Data for this workflow.");
    return value;
}

export function socialPreflight(action: Action, url: string, options: RunnerOptions, checks: readonly Check[]): void {
    const search = new URL(action.searchUrl);
    assertApprovedUrl(search.href, options.origins);
    const reference = socialSearchReference(action.searchUrl);
    requireValue(reference,
        "Use an approved HTTPS Zendesk ticket search endpoint.");
    requireValue(action.data.url === url && (action.data.platform === "Facebook Post" || action.data.platform === "Facebook Messenger"),
        "Use the navigation URL and Facebook platform from Test Data.");
    requireValue(action.message.includes(reference),
        "Use the same unique reference in the customer message and Zendesk comment search.");
    requireValue(options.storageState || options.zendeskOAuthToken, "Connect the Zendesk test account for ticket verification.");
    if (needsFacebookCustomerSession(action.operation, checks.map(check => check.check),
        Boolean(action.data["requester id"] || action.data["requester name"]?.trim()))) {
        requireValue(options.browserAccountStorageStates?.facebook, "Sign in to Facebook in Connections before running this case.");
    }
    if (checks.some(check => check.check === "Requester") && action.data["requester id"]) {
        requireValue(isRequesterId(action.data["requester id"]), "The configured Zendesk requester ID must be a positive number.");
    }
    if (options.zendeskSubdomain) {
        requireValue(search.hostname === options.zendeskSubdomain.toLowerCase() + ".zendesk.com",
            "The Zendesk connection and the ticket search must use the same test account.");
    }
    if (action.operation === "Post Facebook comment") {
        requireValue(action.data.platform === "Facebook Post", "Select Facebook Post for a public comment.");
        requireValue(facebookPost(url), "Enter a direct Facebook post permalink. No comment was sent.");
    } else if (action.operation === "Send Messenger message" || action.operation === "Submit positive CSAT") {
        requireValue(action.data.platform === "Facebook Messenger" && facebookMessengerThreadId(url) && url.startsWith("https://"), "Use the direct Messenger test thread.");
    } else {
        const agent = new URL(url);
        const allowedPath = action.operation === "Find social ticket"
            ? agent.pathname === "/api/v2/users/me.json" || agent.pathname === "/agent/"
            : agent.pathname === "/agent/";
        requireValue(agent.origin === search.origin && allowedPath,
            "Use the Zendesk agent workspace or the account verification URL for the same test account.");
        if (action.operation !== "Find social ticket") {
            requireValue(options.storageState, "An agent browser session is required for this Zendesk action.");
        }
    }
}

type Client = Awaited<ReturnType<typeof zendeskClient>>;

type ReportProgress = (message: string) => Promise<void>;

function searchTicketIds(result: RecordData, reference: string): number[] {
    requireValue(Array.isArray(result.results) && Number.isSafeInteger(result.count),
        "Zendesk did not return a valid search count and ticket list for " + reference + ".");
    requireValue(result.count === result.results.length && !result.next_page,
        "Zendesk reported " + result.count + " results for " + reference + " but returned " + result.results.length
        + " in this response. Workbench could not verify a unique ticket. Check the reference in Zendesk.");
    return [...new Set(records(result.results).map(match => positiveId(match.id)))];
}

async function matchTickets(get: Client, ids: number[], action: Action, reference: string, report?: ReportProgress) {
    if (ids.length === 1) return ticketData(get, ids[0]!, action);
    requireValue(ids.length <= 10, "Zendesk returned " + ids.length + " tickets for " + reference
        + ". Check the reference in Zendesk before retrying.");
    await report?.("Checking " + ids.length + " Zendesk tickets for the exact requester message and channel.");
    const matches: Ticket[] = [];
    for (const id of ids) {
        const candidate = await readTicketCandidate(get, id, action);
        if (typeof candidate !== "string") matches.push(candidate);
    }
    requireValue(matches.length > 0, "Zendesk returned " + ids.length + " tickets for " + reference
        + ", but none matched the exact requester message and Facebook channel.");
    requireValue(matches.length === 1, "Zendesk found duplicate matches for " + reference + " in tickets "
        + matches.map(match => "#" + match.id).join(", ") + ". Check these tickets before retrying.");
    return matches[0]!;
}

async function findTicket(get: Client, action: Action, options: RunnerOptions, report?: ReportProgress): Promise<Ticket> {
    if (action.data["ticket id"]) return ticketData(get, positiveId(action.data["ticket id"]), action);
    const reference = socialSearchReference(action.searchUrl)!;
    const create = action.operation === "Send Messenger message" || action.operation === "Post Facebook comment";
    const started = Date.now();
    const deadline = started + 180000;
    let nextRecentCheck = 0;
    for (;;) {
        const indexed = searchTicketIds(await get(action.searchUrl), reference);
        if (indexed.length) return matchTickets(get, indexed, action, reference, report);

        // A new ticket can be readable before its comments appear in the search index.
        // Use the newest tickets' original descriptions only to identify candidates.
        // ticketData still verifies the exact requester comment and channel.
        if (Date.now() >= nextRecentCheck) {
            const seconds = Math.floor((Date.now() - started) / 1000);
            await report?.("Checking Zendesk search and recent tickets for " + reference + " (" + seconds + "s elapsed).");
            const recent = await get("/api/v2/tickets.json?page%5Bsize%5D=100&sort=-id");
            requireValue(Array.isArray(recent.tickets), "Zendesk did not return a recent ticket list.");
            const matches = records(recent.tickets).filter(t => typeof t.description === "string" && t.description.includes(reference));
            if (matches.length) return matchTickets(get, matches.map(match => positiveId(match.id)), action, reference, report);
            nextRecentCheck = Date.now() + 15000;
        }
        if (!create || Date.now() >= deadline) {
            throw new SubmittedTicketLookupError("Zendesk search and the latest 100 tickets returned no match for " + reference
                + ". Check whether the Facebook Page is connected to this Zendesk account and whether public comments create tickets.");
        }
        await delay(4000, undefined, { signal: options.signal });
    }
}

function verifyPostUrl(page: Page, action: Action) {
    requireValue(isSameFacebookPost(setting(action, "URL"), page.url()),
        "Facebook did not open the post from the supplied permalink. No comment was sent.");
}

function normalizedName(value: string) {
    return value.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase();
}

function isProfileName(name: string): boolean {
    return /\p{L}/u.test(name) && !/^(?:Facebook|Log in|Sign in|Profile|Page unavailable)$/i.test(name);
}

async function signedInSidebarName(page: Page, origin: string): Promise<string | undefined> {
    // Match the signed-in account's own link, never the post author or a commenter.
    const account = (await page.context().cookies(origin)).find(cookie => cookie.name === "c_user")?.value;
    const links = await page.locator('a[href]:visible:not([role="dialog"] *, dialog *, article *, [role="article"] *)')
        .evaluateAll(elements => elements.map(element => ({
            href: (element as HTMLAnchorElement).href,
            name: (element as HTMLElement).innerText.trim(),
        })));
    const names = new Set(links.filter(link => {
        const key = facebookPageKey(link.href);
        return (key === "me" || (account && key === account)) && isProfileName(link.name);
    }).map(link => link.name));
    return names.size === 1 ? [...names][0] : undefined;
}

async function facebookCustomerName(page: Page, options: RunnerOptions): Promise<string> {
    const origin = ["https://www.facebook.com", "https://facebook.com"].find(host => options.origins.has(host));
    requireValue(origin, "Approve the Facebook origin to read the signed-in customer’s profile.");
    const current = page.context();
    // Follow-up checks run in a Zendesk context. Keep Facebook credentials isolated from it.
    const separate = new URL(page.url()).origin !== origin;
    if (!separate) {
        const name = await signedInSidebarName(page, origin);
        if (name) return name;
    }
    const browser = current.browser();
    const storageState = options.browserAccountStorageStates?.facebook;
    requireValue(!separate || (browser && storageState), "Connect the Facebook test customer to verify the requester.");
    const context = separate && browser && storageState
        ? await browser.newContext({ storageState, serviceWorkers: "block" }) : current;
    let profile: Page | undefined;
    try {
        profile = await context.newPage();
        await profile.route("**/*", route => {
            const request = route.request();
            if (request.isNavigationRequest() && !options.origins.has(new URL(request.url()).origin)) return route.abort();
            return route.fallback();
        });
        const timeout = Math.min(options.timeout, 15000);
        await profile.goto(origin + "/me", { waitUntil: "domcontentloaded", timeout });
        const deadline = Date.now() + timeout;
        const heading = profile.getByRole("heading", { level: 1 }).filter({ visible: true });
        do {
            options.signal?.throwIfAborted();
            await dismissFacebookOverlay(profile, Math.min(1500, Math.max(1, deadline - Date.now())));
            if (facebookPageKey(profile.url()) && !isBrowserAccountSignInUrl("facebook", profile.url())) {
                const headingTexts = await heading.allInnerTexts().catch(() => []);
                const validHeadings = [...new Set(headingTexts.map(text => text.trim()).filter(isProfileName))];
                if (validHeadings.length === 1) return validHeadings[0]!;
                const name = await signedInSidebarName(profile, origin);
                if (name) return name;
                const title = (await profile.title().catch(() => ""))
                    .replace(/^\(\d+\+?\)\s*/, "")
                    .replace(/\s*[|\-–—]\s*Facebook$/i, "")
                    .trim();
                if (isProfileName(title)) return title;
            }
            await delay(150, undefined, { signal: options.signal });
        } while (Date.now() < deadline);
        throw new SubmittedTicketLookupError("Facebook did not show the signed-in customer’s profile name.");
    } catch {
        throw new SubmittedTicketLookupError("Could not read the signed-in Facebook profile name. Check the Facebook connection before retrying.");
    } finally {
        if (separate) await context.close();
        else await profile?.close();
    }
}

function isTransientOverlayClickError(error: unknown): boolean {
    return error instanceof Error
        && (error.name === "TimeoutError" || /detached|not visible|not attached|intercepts pointer events|closed/i.test(error.message));
}

function isFacebookBrowserPage(page: Page): boolean {
    if (typeof page.isClosed === "function" && page.isClosed()) return false;
    const parsed = URL.parse(page.url());
    return Boolean(parsed && (parsed.hostname === "www.facebook.com" || parsed.hostname === "facebook.com"));
}

async function dismissFacebookOverlay(page: Page, timeout: number): Promise<boolean> {
    // Facebook's standalone overlay Close button sits at the viewport origin (0, 0).
    // Never click Close buttons inside the post dialog itself or Facebook's top navigation bar.
    const buttons = page.getByRole("button", { name: "Close", exact: true }).filter({ visible: true });
    const targetIndex = await buttons.evaluateAll(elements => {
        const outsidePost: Array<{ element: Element; index: number; box: DOMRect }> = [];
        for (let index = 0; index < elements.length; index++) {
            const element = elements[index]!;
            const box = element.getBoundingClientRect();
            if (box.width <= 0 || box.height <= 0) continue;
            if (element.closest('[role="banner"], header, nav')) continue;
            const dialog = element.closest('[role="dialog"], dialog');
            if (dialog && (
                dialog.querySelector('[contenteditable="true"]')
                || Array.from(dialog.querySelectorAll('h1, h2, h3, h4, [role="heading"]'))
                    .some(heading => /post$/i.test((heading.textContent ?? "").trim()))
            )) continue;
            outsidePost.push({ element, index, box });
        }
        const atOrigin = outsidePost.filter(({ box }) =>
            box.left >= -2 && box.left <= 10 && box.top >= -2 && box.top <= 10);
        if (atOrigin.length === 1) return atOrigin[0]!.index;
        const originTextClose = atOrigin.filter(({ element }) =>
            (element.textContent ?? "").trim().toLowerCase() === "close");
        if (originTextClose.length === 1) return originTextClose[0]!.index;
        const activeTextClose = outsidePost.filter(({ element }) =>
            element === document.activeElement && (element.textContent ?? "").trim().toLowerCase() === "close");
        if (activeTextClose.length === 1) return activeTextClose[0]!.index;
        return -1;
    });
    if (targetIndex >= 0) {
        try {
            await buttons.nth(targetIndex).click({ timeout: Math.max(1, Math.min(timeout, 2000)) });
            return true;
        } catch (error) {
            if (isTransientOverlayClickError(error)) return false;
            throw error;
        }
    }
    // Fallback if Facebook renders the top-left (0, 0) Close control without an ARIA button role.
    const originControls = page.locator('button:visible, [role="button"]:visible, a:visible, [tabindex]:visible');
    const originIndex = await originControls.evaluateAll(elements => {
        const matches: number[] = [];
        for (let index = 0; index < elements.length; index++) {
            const element = elements[index]!;
            if ((element.textContent ?? "").trim().toLowerCase() !== "close") continue;
            if (element.closest('[role="banner"], header, nav')) continue;
            const dialog = element.closest('[role="dialog"], dialog');
            if (dialog && (
                dialog.querySelector('[contenteditable="true"]')
                || Array.from(dialog.querySelectorAll('h1, h2, h3, h4, [role="heading"]'))
                    .some(heading => /post$/i.test((heading.textContent ?? "").trim()))
            )) continue;
            const box = element.getBoundingClientRect();
            if (box.width > 0 && box.height > 0 && box.left >= -2 && box.left <= 10 && box.top >= -2 && box.top <= 10) {
                matches.push(index);
            }
        }
        return matches.length === 1 ? matches[0]! : -1;
    }).catch(() => -1);
    if (originIndex < 0) return false;
    try {
        await originControls.nth(originIndex).click({ timeout: Math.max(1, Math.min(timeout, 2000)) });
        return true;
    } catch (error) {
        if (isTransientOverlayClickError(error)) return false;
        throw error;
    }
}

async function clearInitialFacebookOverlay(page: Page, timeout: number, signal?: AbortSignal): Promise<void> {
    if (!isFacebookBrowserPage(page) || typeof page.getByRole !== "function") return;
    const deadline = Date.now() + Math.min(timeout, 5000);
    while (Date.now() < deadline) {
        signal?.throwIfAborted();
        const dismissed = await dismissFacebookOverlay(page, Math.min(1000, Math.max(1, deadline - Date.now()))).catch(() => false);
        if (!dismissed) return;
        const pause = Math.min(1000, Math.max(0, deadline - Date.now()));
        if (pause > 0) await delay(pause, undefined, { signal });
    }
}

function startFacebookOverlayMonitor(page: Page, signal?: AbortSignal, intervalMs = 1000): () => Promise<void> {
    if (!isFacebookBrowserPage(page) || typeof page.getByRole !== "function") {
        return async () => {};
    }
    let stopped = false;
    let inFlight: Promise<void> | undefined;
    let timer: ReturnType<typeof setInterval> | undefined;

    const tick = () => {
        if (stopped || inFlight || signal?.aborted || !isFacebookBrowserPage(page)) return;
        inFlight = dismissFacebookOverlay(page, Math.min(intervalMs, 900))
            .catch(() => false)
            .then(() => undefined)
            .finally(() => { inFlight = undefined; });
    };

    const onAbort = () => {
        stopped = true;
        if (timer) clearInterval(timer);
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    timer = setInterval(tick, intervalMs);
    timer.unref?.();

    return async () => {
        stopped = true;
        if (timer) clearInterval(timer);
        signal?.removeEventListener("abort", onAbort);
        if (inFlight) await inFlight.catch(() => undefined);
    };
}

async function dismissBlockingOverlayAt(page: Page, target: Locator, timeout: number): Promise<boolean> {
    const marker = "data-qa-fb-overlay-close";
    const found = await target.evaluate((element, attr) => {
        for (const stale of document.querySelectorAll(`[${attr}]`)) stale.removeAttribute(attr);
        const rect = element.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return false;
        const cx = rect.left + rect.width / 2;
        const cy = rect.top + rect.height / 2;
        if (cx < 0 || cy < 0 || cx > window.innerWidth || cy > window.innerHeight) return false;
        const hit = document.elementFromPoint(cx, cy);
        if (!hit || element.contains(hit) || hit.contains(element)) return false;

        // Walk up to the highest blocking overlay container that does not contain the comment box.
        let root: Element = hit;
        while (
            root.parentElement
            && root.parentElement !== document.body
            && root.parentElement !== document.documentElement
            && !root.parentElement.contains(element)
        ) {
            root = root.parentElement;
        }

        const primary: Element[] = [];
        const fallback: Element[] = [];
        for (const [selector, bucket] of [
            ['button, [role="button"]', primary],
            ["[tabindex]", fallback],
        ] as const) {
            for (const node of root.querySelectorAll(selector)) {
                if (node.closest('[role="banner"], header, nav')) continue;
                const box = node.getBoundingClientRect();
                if (box.width <= 0 || box.height <= 0) continue;
                const style = getComputedStyle(node);
                if (style.visibility === "hidden" || style.display === "none" || Number(style.opacity) <= 0) continue;
                const label = (node.getAttribute("aria-label") || (node as HTMLElement).innerText || node.textContent || "").trim();
                if (/^close$/i.test(label)) bucket.push(node);
            }
            if (primary.length) break;
        }
        const candidates = primary.length ? primary : fallback;
        const topLevel = candidates.filter(node => !candidates.some(other => other !== node && other.contains(node)));
        if (topLevel.length !== 1) return false;
        topLevel[0]!.setAttribute(attr, "1");
        return true;
    }, marker).catch(() => false);

    if (!found) return false;
    try {
        await page.locator(`[${marker}="1"]`).first().click({ timeout: Math.max(1, Math.min(timeout, 2000)) });
        return true;
    } catch (error) {
        if (isTransientOverlayClickError(error)) return false;
        throw error;
    } finally {
        await page.evaluate(attr => {
            for (const node of document.querySelectorAll(`[${attr}]`)) node.removeAttribute(attr);
        }, marker).catch(() => {});
    }
}

async function waitForClickableCommentBox(page: Page, composer: Locator, options: RunnerOptions): Promise<void> {
    const deadline = Date.now() + options.timeout;
    let lastError: Error | undefined;
    for (;;) {
        options.signal?.throwIfAborted();
        const remaining = deadline - Date.now();
        if (remaining <= 0) break;
        await dismissFacebookOverlay(page, Math.min(1500, remaining));
        const trialRemaining = deadline - Date.now();
        if (trialRemaining <= 0) break;
        try {
            await composer.click({ trial: true, timeout: Math.min(1000, trialRemaining) });
            return;
        } catch (error) {
            if (!(error instanceof Error) || error.name !== "TimeoutError") throw error;
            lastError = error;
            const dismissRemaining = deadline - Date.now();
            if (dismissRemaining <= 0) break;
            const dismissed = await dismissFacebookOverlay(page, Math.min(1500, dismissRemaining))
                || await dismissBlockingOverlayAt(page, composer, Math.min(1500, dismissRemaining));
            const pause = Math.min(dismissed ? 150 : 200, Math.max(0, deadline - Date.now()));
            if (pause > 0) await delay(pause, undefined, { signal: options.signal });
        }
    }
    if (lastError) throw lastError;
    await composer.click({ trial: true, timeout: 1 });
}

const commentControl = /^(?:Comment(?: as .+)?|Leave a comment|Write a comment|Add a comment)$/i;

async function facebookCommentBox(page: Page, timeout: number, signal?: AbortSignal) {
    const editable = page.locator('[contenteditable="true"]:visible');
    const comment = page.getByRole("textbox", { name: /^(?:write|leave|add|type) a (?:public )?comment|^comment(?: as |$)/i })
        .or(page.locator('[aria-placeholder*="comment" i], [data-placeholder*="comment" i]'))
        .and(editable);
    const post = page.getByRole("dialog").filter({ has: page.getByRole("heading", { name: /post$/i }) });
    const scoped = post.locator('[contenteditable="true"]:visible:not([aria-label*="reply" i]):not([aria-placeholder*="reply" i])');
    const open = page.getByRole("button", { name: commentControl }).filter({ visible: true });
    const deadline = Date.now() + timeout;
    let clicked = false;
    while (Date.now() < deadline) {
        signal?.throwIfAborted();
        // The permalink usually opens the post with its composer already expanded.
        const named = await comment.count();
        if (await scoped.and(comment).count() === 1) return scoped.and(comment);
        if (named === 1 && await post.count() === 0) return comment;
        if (named === 0 && await scoped.count() === 1) return scoped;
        requireValue(named < 2, "Facebook showed multiple comment boxes. The test needs one comment box in the post.");
        if (!clicked && await open.count() === 1) {
            await dismissFacebookOverlay(page, Math.min(1500, Math.max(1, deadline - Date.now())));
            await open.click({ timeout: Math.max(1, deadline - Date.now()) });
            clicked = true;
        }
        await delay(150, undefined, { signal });
    }
    throw new SubmittedTicketLookupError("Facebook did not show a unique comment box for the test post.");
}

async function sendCustomerMessage(page: Page, action: Action, options: RunnerOptions) {
    const post = action.operation === "Post Facebook comment";
    const timeout = options.timeout;
    let stage = "locating the comment box";
    try {
        if (post) verifyPostUrl(page, action);
        const composer = post
            ? await facebookCommentBox(page, timeout, options.signal)
            : page.locator('[contenteditable="true"][role="textbox"]:visible');
        if (post) {
            stage = "waiting for the comment box to become clickable";
            // Wait for Facebook's overlay to clear. A trial click never submits a comment.
            await waitForClickableCommentBox(page, composer, options);
            verifyPostUrl(page, action);
            requireValue(!(await composer.innerText({ timeout })).trim(), "The Facebook comment box already contains a draft.");
        }
        stage = "entering the comment";
        await composer.fill(action.message, { timeout });
        if (post) {
            requireValue((await composer.innerText({ timeout })).trim() === action.message, "The Facebook comment box did not retain the exact test message.");
            verifyPostUrl(page, action);
        } else {
            requireValue(facebookMessengerThreadId(page.url()) === facebookMessengerThreadId(setting(action, "URL")),
                "The conversation changed before sending. No message was submitted.");
        }
        stage = "submitting the comment";
        if (post) await dismissFacebookOverlay(page, Math.min(1000, timeout)).catch(() => false);
        await composer.press("Enter", { timeout });
        stage = "confirming the published comment";
        await page.getByText(action.message, { exact: true }).filter({ visible: true })
            .and(page.locator(':not([contenteditable="true"], [contenteditable="true"] *)')).waitFor({ timeout });
    } catch (error) {
        if (!post || error instanceof SubmittedTicketLookupError) throw error;
        const detail = stage === "confirming the published comment" || stage === "submitting the comment"
            ? " Check the post for the test reference before retrying."
            : stage === "waiting for the comment box to become clickable" ? " A Facebook overlay may be blocking the post." : "";
        throw new SubmittedTicketLookupError("Facebook stopped while " + stage + "." + detail);
    }
}

async function readTicketCandidate(get: Client, id: number, action: Action) {
    const base = "/api/v2/tickets/" + id;
    const ticket = record((await get(base + ".json")).ticket);
    requireValue(ticket.id === id, "Zendesk returned a different ticket ID.");
    positiveId(ticket.requester_id);
    const response = await get(base + "/comments.json");
    requireValue(Array.isArray(response.comments), "Zendesk did not return comments for ticket #" + id + ".");
    const comments = records(response.comments);
    const incoming = comments.find(c => c.author_id === ticket.requester_id && String(c.body ?? "").trim() === action.message);
    if (!incoming) return "Ticket #" + id + " has no exact incoming message from its requester.";
    const channel = record(ticket.via).channel;
    const post = action.data["platform"] === "Facebook Post";
    requireValue(post || action.data["platform"] === "Facebook Messenger", "Specify the Facebook channel in Test Data.");
    const channelMatches = action.data["channel value"] ? channel === action.data["channel value"]
        : post ? channel === "facebook" && record(incoming.via).channel === "facebook"
        : channel === "sunshine_conversations_facebook_messenger" || channel === "facebook" && ticket.from_messaging_channel === true;
    if (!channelMatches) return "The Zendesk source for ticket #" + id + " does not match the selected Facebook channel.";
    return { ticket, incoming, comments, base, id };
}

async function ticketData(get: Client, id: number, action: Action) {
    const candidate = await readTicketCandidate(get, id, action);
    if (typeof candidate === "string") throw new SubmittedTicketLookupError(candidate);
    return candidate;
}

type Ticket = Awaited<ReturnType<typeof ticketData>>;

function fieldValues(action: Action): RecordData {
    let fields: RecordData;
    try {
        fields = record(JSON.parse(setting(action, "Field values")));
    } catch {
        throw new SubmittedTicketLookupError("Set Field values in Test Data as a JSON object of Zendesk field IDs and expected values.");
    }
    requireValue(Object.keys(fields).length && Object.entries(fields).every(([key, value]) =>
        /^\d+$/.test(key) && typeof value === "string" && value.trim()), "Use numeric field IDs and non-empty string values.");
    return fields;
}

function checkFields(ticket: RecordData, fields: RecordData): boolean {
    return Object.entries(fields).every(([id, value]) =>
        records(ticket.custom_fields).some(field => String(field.id) === id && field.value === value));
}

async function agentAction(page: Page, action: Action, data: Ticket, options: RunnerOptions) {
    const { operation } = action;
    const timeout = options.timeout;
    const origin = new URL(action.searchUrl).origin;
    const target = origin + "/agent/tickets/" + data.id;
    requireValue(new URL(page.url()).origin === origin, "Zendesk did not open the configured agent account.");
    const label = (name: string) => page.getByText(name, { exact: true }).filter({ visible: true });
    const click = (name: string) => label(name).click({ timeout });
    const button = (name: string) => page.getByRole("button", { name, exact: true }).click({ timeout });
    if (operation === "Accept Omnichannel offer") {
        requireValue(data.ticket.assignee_id == null, "The ticket has already been assigned. A pending Omnichannel offer is required.");
        const offer = page.getByRole("alert").filter({ hasText: new RegExp("#" + data.id + "\\b") });
        await offer.getByRole("button", { name: "Accept", exact: true }).click({ timeout });
        return;
    }
    requireValue(!["closed", "solved"].includes(String(data.ticket.status)), "Use a dedicated, unresolved test ticket.");
    requireValue(!action.data["public reply"] || !data.comments.some(c => c.public && c.body === action.data["public reply"]), "This reply was already sent on the ticket.");
    const escalation = operation === "Escalate ticket";
    const macro = operation === "Apply FCR macro";
    const firstReply = operation === "Send first public reply";
    const reply = escalation ? "" : setting(action, "Public reply");
    if (!escalation) {
        setting(action, "Public composer");
        assertApprovedUrl(setting(action, "Customer URL"), options.origins);
        requireValue(options.browserAccountStorageStates?.facebook, "The test customer session is needed to verify the public reply.");
    }
    const fields = firstReply ? {} : fieldValues(action);
    const submit = setting(action, "Submit control");
    const macroName = macro ? setting(action, "Macro") : "";
    const form = escalation ? setting(action, "Escalation form") : "";
    if (firstReply) {
        requireValue(!data.comments.some(c => c.public && c.author_id !== data.ticket.requester_id),
            "The ticket already contains a public agent reply.");
    }
    await page.goto(target, { waitUntil: "domcontentloaded", timeout });
    requireValue(page.url().split(/[?#]/)[0] === target, "Zendesk did not open the selected ticket.");
    if (macro) {
        await click("Apply macro");
        await click(macroName);
    } else if (!firstReply) {
        if (escalation) {
            await click("Form");
            await click(form);
        }
        for (const [id, value] of Object.entries(fields)) {
            const name = setting(action, "Field " + id);
            const field = page.getByLabel(name, { exact: true }).filter({ visible: true });
            const display = action.data["option " + id];
            if (display) {
                await field.click({ timeout });
                await click(display);
            } else {
                await field.fill(String(value), { timeout });
            }
        }
    }
    if (!escalation) {
        const composer = page.getByLabel(setting(action, "Public composer"), { exact: true }).filter({ visible: true });
        await composer.fill(reply, { timeout });
    }
    await button(submit);
}

async function checkCustomerReply(page: Page, action: Action, options: RunnerOptions) {
    const url = facebookMessagesUrl(setting(action, "Customer URL"), options.origins);
    assertApprovedUrl(url, options.origins);
    const post = action.data["platform"] === "Facebook Post";
    const target = new URL(url);
    requireValue(post ? target.origin === "https://www.facebook.com" && target.pathname === "/permalink.php"
        : facebookMessengerThreadId(url), "Use the original Facebook post or Messenger thread for reply verification.");
    const browser = page.context().browser();
    const storageState = options.browserAccountStorageStates?.facebook;
    requireValue(browser && storageState, "The Facebook test customer session is required to verify the reply.");
    const context = await browser.newContext({ storageState });
    try {
        const customer = await context.newPage();
        await customer.route("**/*", route => {
            const req = route.request();
            if (req.isNavigationRequest() && !options.origins.has(new URL(req.url()).origin)) return route.abort();
            return route.continue();
        });
        await customer.goto(url, { waitUntil: "domcontentloaded", timeout: options.timeout });
        requireValue(post ? new URL(customer.url()).searchParams.get("story_fbid") === target.searchParams.get("story_fbid")
            : facebookMessengerThreadId(customer.url()) === facebookMessengerThreadId(url), "The customer conversation changed.");
        const reply = setting(action, "Public reply");
        await customer.getByText(reply, { exact: true }).filter({ visible: true }).waitFor({ timeout: options.timeout });
    } finally {
        await context.close();
    }
}

async function verify(get: Client, action: Action, data: Ticket, check: Check): Promise<boolean> {
    const { ticket, comments, incoming, base, id } = data;
    const expected = check.expected;
    const events = async (): Promise<RecordData[]> => records((await get(base + "/audits.json")).audits)
        .flatMap(audit => records(audit.events).map(event => ({ ...event, time: String(audit.created_at), actor: audit.author_id })));
    const field = (name: string, value: unknown) => (event: RecordData) => event.field_name === name && event.value === value;
    switch (check.check) {
        case "New ticket":
            return expected === "1" && comments[0] === incoming && !action.data["ticket id"];
        case "Requester": {
            const requester = record((await get("/api/v2/users/" + positiveId(ticket.requester_id) + ".json")).user);
            if (requester.id !== ticket.requester_id) return false;
            if (action.data["requester id"] && requester.id !== positiveId(action.data["requester id"])) return false;
            const expectedName = action.data["requester name"];
            return !expectedName || (typeof requester.name === "string" && normalizedName(requester.name) === normalizedName(expectedName));
        }
        case "Channel":
            return action.data["platform"] === expected;
        case "Assignment": {
            const assigned = positiveId(setting(action, "Agent ID"));
            if (action.data.platform === "Facebook Post") positiveId(setting(action, "Transfer agent ID"));
            const changes = (await events()).filter(e => e.field_name === "assignee_id" && e.value);
            return changes.length > 0 && Number(changes[0]?.value) === assigned && ticket.assignee_id === assigned
                && !changes.some(e => Number(e.value) === Number(action.data["transfer agent id"]));
        }
        case "Online offer": {
            const agent = positiveId(setting(action, "Agent ID"));
            const audit = await events();
            return ticket.assignee_id === agent && audit.some(e => e.actor === agent && e.type === setting(action, "Offer event"));
        }
        case "View": {
            const resolved = await findMatchingViewForTicket(get, expected, id, action.data["view id"]);
            return resolved.matchedInFolder ? true : ticketInView(get, resolved.view.id, id);
        }
        case "Brand":
            return record((await get("/api/v2/brands/" + positiveId(ticket.brand_id) + ".json")).brand).name === expected;
        case "Group":
            return record((await get("/api/v2/groups/" + positiveId(ticket.group_id) + ".json")).group).name === expected;
        case "Form":
            return record((await get("/api/v2/ticket_forms/" + positiveId(ticket.ticket_form_id) + ".json")).ticket_form).name === expected;
        case "Skills":
            return records(ticket.custom_fields).some(f => f.id === positiveId(setting(action, "Skills field ID"))
                && (f.value === expected || (Array.isArray(f.value) && f.value.includes(expected))));
        case "Public reply":
            const reply = setting(action, "Public reply");
            const comment = comments.find(c => c.public && c.author_id !== ticket.requester_id && c.body === reply);
            return Boolean(comment && (await events()).some(e => e.type === "Comment" && e.public
                && e.body === reply && e.author_id === comment.author_id));
        case "FCR fields":
            return checkFields(ticket, fieldValues(action));
        case "Priority":
            return ticket.priority === setting(action, "Priority");
        case "SLA": {
            const policyName = setting(action, "SLA policy");
            const target = Number(setting(action, "SLA minutes"));
            const policies = records((await get("/api/v2/slas/policies.json")).sla_policies);
            const policy = policies.find(p => p.title === policyName);
            const targets = records(policy?.policy_metrics).filter(m => m.priority === ticket.priority && m.target === target);
            const active = records((await get(base + "/slas/policy_metrics.json")).policy_metrics);
            return targets.some(t => active.some(m => m.metric === t.metric && m.stage === "active" && typeof m.breach_at === "string"));
        }
        case "Closed":
            return expected === "closed" && ticket.status === expected;
        case "Escalation":
            return ticket.status === "hold" && checkFields(ticket, fieldValues(action))
                && record((await get("/api/v2/ticket_forms/" + positiveId(ticket.ticket_form_id) + ".json")).ticket_form).name === setting(action, "Escalation form");
        case "Auto-close": {
            const audit = await events();
            const pending = audit.filter(field("status", "pending")).at(-1);
            const closed = audit.find(field("status", "closed"));
            if (!pending || !closed || ticket.status !== "closed") return false;
            const start = Date.parse(String(pending.time));
            const end = Date.parse(String(closed.time));
            const holidays = (action.data["holidays"] ?? "").split(",");
            let days = 0;
            for (let time = start + 86400000; time <= end && days < 3; time += 86400000) {
                const date = new Date(time + 8 * 3600000);
                if (![0, 6].includes(date.getUTCDay()) && !holidays.includes(date.toISOString().slice(0, 10))) days++;
            }
            return days === 3 && !comments.some(c => c.author_id === ticket.requester_id && Date.parse(String(c.created_at)) > start)
                && closed.actor === positiveId(setting(action, "Automation ID"));
        }
        case "Session ended":
            return (await events()).some(e => e.type === setting(action, "Session event"));
        case "CSAT sent": {
            const audit = await events();
            const resolution = audit.find(e => e.field_name === "status" && ["closed", "solved"].includes(String(e.value)));
            const dispatched = audit.find(e => e.type === setting(action, "CSAT event"));
            return Boolean(resolution && dispatched && Date.parse(String(dispatched.time)) >= Date.parse(String(resolution.time)));
        }
        case "CSAT rating":
            return record(ticket.satisfaction_rating).score === expected;
        case "CSAT feedback":
            return record(ticket.satisfaction_rating).comment === setting(action, "Feedback");
    }
}

export async function runSocialTicket(page: Page, action: Action, checks: Check[], options: RunnerOptions, report?: ReportProgress) {
    socialPreflight(action, setting(action, "URL"), options, checks);
    const stopOverlayMonitor = action.operation === "Post Facebook comment" || action.operation === "Send Messenger message" || action.operation === "Submit positive CSAT"
        ? startFacebookOverlayMonitor(page, options.signal, 1000)
        : async () => {};
    try {
    if (action.operation === "Post Facebook comment") {
        verifyPostUrl(page, action);
        await clearInitialFacebookOverlay(page, options.timeout, options.signal);
    }
    const get = await zendeskClient(page, new URL(action.searchUrl).origin, options);
    const expectedUrl = setting(action, "URL");
    if (action.operation === "Send Messenger message" || action.operation === "Submit positive CSAT") {
        requireValue(facebookMessengerThreadId(expectedUrl) === facebookMessengerThreadId(page.url()), "Messenger did not open the requested conversation.");
    }
    const { operation } = action;
    const create = operation === "Send Messenger message" || operation === "Post Facebook comment";
    const customer = operation === "Submit positive CSAT";
    const zendeskOrigin = new URL(action.searchUrl).origin;
    if (operation === "Find social ticket" && options.storageState && typeof page.goto === "function") {
        const knownTicketId = Number(action.data["ticket id"]);
        const checksView = checks.some(check => check.check === "View");
        if (Number.isSafeInteger(knownTicketId) && knownTicketId > 0 && !checksView) {
            await openTicketInZendeskUi(page, zendeskOrigin, knownTicketId, Math.max(options.timeout, options.assertionTimeout), options.signal);
        } else if (URL.parse(page.url())?.pathname === "/api/v2/users/me.json") {
            await page.goto(zendeskOrigin + "/agent/", { waitUntil: "domcontentloaded", timeout: options.timeout });
        }
    }
    const checkRequester = checks.some(check => check.check === "Requester");
    if (checkRequester && !action.data["requester id"] && !action.data["requester name"]?.trim()) {
        await report?.("Reading the signed-in Facebook profile name for the Zendesk requester check.");
        const name = await facebookCustomerName(page, options);
        action = { ...action, data: { ...action.data, "requester name": name } };
    }
    if (action.data["dedicated ticket"] === "yes") {
        requireValue(action.data["ticket id"], "Set Ticket ID and the original customer message and reference for this sandbox scenario.");
    }
    if (create || customer) {
        const me = record((await get("/api/v2/users/me.json")).user);
        requireValue(me.role === "agent" || me.role === "admin", "Use an authorized Zendesk test agent account.");
    }
    if (create) {
        requireValue(!action.data["ticket id"], "A new ticket check cannot use a seeded ticket ID.");
        if (checkRequester && action.data["requester id"]) {
            const id = positiveId(action.data["requester id"]);
            const user = record((await get("/api/v2/users/" + id + ".json")).user);
            requireValue(user.id === id && user.role === "end-user" && user.active !== false
                && (!action.data["requester name"] || user.name === action.data["requester name"]),
                "The Zendesk requester ID must identify the active test customer. No Facebook message was sent.");
        }
        const reference = socialSearchReference(action.searchUrl)!;
        requireValue(!searchTicketIds(await get(action.searchUrl), reference).length,
            "The reference already exists in Zendesk. Use a fresh run reference. No message was sent.");
        await sendCustomerMessage(page, action, options);
        await report?.("Facebook submission confirmed. Checking Zendesk for the matching ticket.");
    }
    const change = !create && operation !== "Find social ticket";
    if (change && operation !== "Accept Omnichannel offer") {
        requireValue(action.data["ticket id"], "Supply a dedicated sandbox Ticket ID before changing ticket state.");
    }
    let data: Ticket;
    try {
        data = await findTicket(get, action, options, report);
    } catch (error) {
        if (!create || !(error instanceof SubmittedTicketLookupError)) throw error;
        throw new SubmittedTicketLookupError("Facebook sent the " + (operation === "Post Facebook comment" ? "comment" : "message")
            + " with reference " + socialSearchReference(action.searchUrl) + ". " + error.message);
    }
    const { id } = data;
    await report?.("Verified the requester message and channel on Zendesk ticket #" + id + ".");
    if (change) {
        if (checks.some(check => check.check === "View")) positiveId(setting(action, "View ID"));
        if (checks.some(check => check.check === "Priority")) setting(action, "Priority");
        if (checks.some(check => check.check === "Online offer")) {
            positiveId(setting(action, "Agent ID"));
            setting(action, "Offer event");
        }
        if (customer) {
            requireValue(record(data.ticket.satisfaction_rating).score === "offered", "The ticket must have an unanswered CSAT request.");
            const label = setting(action, "Rating control");
            const submit = setting(action, "Rating submit");
            const feedback = setting(action, "Feedback");
            const field = setting(action, "Feedback control");
            await page.getByRole("button", { name: label, exact: true }).click({ timeout: options.timeout });
            await page.getByLabel(field, { exact: true }).fill(feedback, { timeout: options.timeout });
            await page.getByRole("button", { name: submit, exact: true }).click({ timeout: options.timeout });
        } else {
            await agentAction(page, action, data, options);
        }
    }
    const deadline = Date.now() + (change ? 30000 : 0);
    let outcomes: Observation[];
    for (;;) {
        outcomes = [];
        for (const check of checks) {
            const passed = await verify(get, action, data, check);
            outcomes.push({ passed, detail: "Zendesk ticket #" + id + " — " + check.check + (passed ? " matched." : " did not match.") });
        }
        if (outcomes.every(outcome => outcome.passed) || Date.now() >= deadline) break;
        await delay(2500, undefined, { signal: options.signal });
        data = await ticketData(get, id, action);
    }
    if (checks.some((c, i) => c.check === "Public reply" && outcomes[i]?.passed)) {
        await checkCustomerReply(page, action, options);
    }
    if (operation === "Find social ticket" && options.storageState && typeof page.goto === "function") {
        const viewCheck = checks.find(check => check.check === "View");
        if (viewCheck) {
            const resolved = await findMatchingViewForTicket(get, viewCheck.expected, id, action.data["view id"], options.signal);
            await openView(page, resolved.view.title, resolved.view.id, zendeskOrigin, Math.max(options.timeout, options.assertionTimeout), options.signal);
        } else {
            await openTicketInZendeskUi(page, zendeskOrigin, id, Math.max(options.timeout, options.assertionTimeout), options.signal);
        }
    }
    return {
        id,
        outcomes,
        ...(action.data["requester name"]?.trim() ? { requesterName: action.data["requester name"].trim() } : {}),
    };
    } finally {
        await stopOverlayMonitor();
    }
}

