import { setTimeout as delay } from "node:timers/promises";
import type { Locator, Page } from "playwright";
import type { SocialFcrTicketField } from "../conversion/utils/social-fcr.ts";
import { setZendeskTicketFields, ZendeskTicketFieldError } from "./zendesk-ticket-fields.ts";
import { locateInstagramTicketMessage, zendeskTicketId } from "./zendesk-dm-view.ts";
import { isInstagramPostUrl } from "./browser-account-session.ts";

export class SocialFcrError extends Error {}

export interface InstagramFcrReply {
    ticketUrl: string;
    postUrl: string;
    comment: string;
    reply: string;
}

const instagramViewReplies = /^(?:view|show)(?: all| more)?(?: \d+| \(\d+\))? repl(?:y|ies)(?: \(\d+\))?$/i;
const instagramHideReplies = /^hide(?: all)?(?: \d+| \(\d+\))? repl(?:y|ies)(?: \(\d+\))?$/i;
const instagramThreadMarker = "data-qa-instagram-reply-thread";
const instagramReplyMarker = "data-qa-instagram-matched-reply";

const closedStatus = /^(?:status(?: category)?\s*:\s*)?Closed$/i;
const navigationChangedDocument = /execution context was destroyed|cannot find context with specified id/i;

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

export async function waitForClosedZendeskConversation(page: Page, reply: string, timeout: number): Promise<void> {
    // The header and Closed badge can render while the conversation is still a skeleton.
    const expected = reply.replace(/\s+/g, " ").trim();
    await page.waitForFunction(text => {
        const messages = document.querySelectorAll<HTMLElement>('[data-test-id="omni-log-message-content"], [role="log"]');
        return Array.from(messages).some(element => element.getClientRects().length > 0
            && getComputedStyle(element).visibility === "visible"
            && element.innerText.replace(/\s+/g, " ").trim().includes(text));
    }, expected, { timeout });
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
        )))]).catch(error => {
            // Submit can replace the document while the validation check is in flight.
            // The submission loop will inspect the resulting page or reopen the ticket.
            if (error instanceof Error && navigationChangedDocument.test(error.message)) return [];
            throw error;
        });
    if (fields.length) {
        throw new SocialFcrError(`Zendesk blocked submission. Required fields: ${fields.join(", ")}. The public reply was not confirmed.`);
    }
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
    await setZendeskTicketFields(page, ticketFields.map(entry => ({
        ...entry, kind: entry.field === "CIF Field" ? "text" : "dropdown", preferEnd: entry.field === "Product",
    })), timeout).catch(error => {
        if (error instanceof ZendeskTicketFieldError) throw new SocialFcrError(error.message);
        throw error;
    });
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
    let submitTimedOut = false;
    try {
        await submitClosed.click({ timeout, noWaitAfter: true });
    } catch (error) {
        await checkRequiredZendeskFields(page);
        if (!(error instanceof Error) || (error.name !== "TimeoutError" && !navigationChangedDocument.test(error.message))) throw error;
        submitTimedOut = error.name === "TimeoutError";
    }
    const published = locateInstagramTicketMessage(page, reply, "comment");
    const deadline = Date.now() + timeout;
    let submitted = false;
    while (Date.now() < deadline) {
        signal?.throwIfAborted();
        const current = new URL(page.url());
        if (current.origin !== ticket.origin) throw new SocialFcrError("Zendesk left the approved site while submitting the ticket.");
        await checkRequiredZendeskFields(page);
        if (zendeskTicketId(current) !== zendeskTicketId(ticket)) {
            submitted = true;
            break;
        }
        if (await locateClosedZendeskStatus(page).isVisible() && !await submitClosed.isVisible() && !await readPublicReply(composer)) {
            // Some Zendesk setups close in place. The published reply in the
            // now read-only conversation confirms the save without another click.
            if (await published.isVisible()) return reply;
            submitted = true;
            break;
        }
        await delay(Math.min(150, Math.max(0, deadline - Date.now())), undefined, { signal });
    }
    if (!submitted) {
        throw new SocialFcrError(submitTimedOut
            ? "Submit as Closed timed out, and Zendesk did not confirm the public reply. Check the original ticket before retrying."
            : "Zendesk did not confirm the public reply was saved. Check the original ticket before retrying.");
    }
    try {
        await page.goto(ticket.href, { waitUntil: "commit", timeout });
    } catch {
        throw new SocialFcrError("Zendesk accepted the submission step, but Workbench could not reopen the original ticket to confirm it.");
    }
    await verifyClosedZendeskTicket(page, ticket.href, timeout);
    await published.waitFor({ state: "visible", timeout }).catch(() => {
        throw new SocialFcrError("The ticket is Closed, but its saved Zendesk conversation did not show the public reply. Check the ticket before retrying.");
    });
    return reply;
}

async function markInstagramReplyThread(comment: Locator, expectedComment: string): Promise<boolean> {
    return comment.evaluateAll((nodes, { expectedComment, view, hide, marker }) => {
        const [message] = nodes;
        if (nodes.length !== 1 || !(message instanceof HTMLElement)) return false;
        const doc = message.ownerDocument;
        doc.querySelectorAll(`[${marker}]`).forEach(node => node.removeAttribute(marker));
        const toggle = new RegExp(`(?:${view})|(?:${hide})`, "i");
        const references = new Set(expectedComment.match(/\bQA-[A-F0-9]{6}\b/gi)?.map(ref => ref.toUpperCase()));
        const semanticThread = message.closest('li, [role="listitem"], [data-comment-id]');
        for (let parent = message.parentElement, depth = 0; parent && parent !== doc.body && depth < 16; parent = parent.parentElement, depth += 1) {
            const refs = parent.innerText.match(/\bQA-[A-F0-9]{6}\b/gi) ?? [];
            if (refs.some(ref => !references.has(ref.toUpperCase()))) break;
            const controls = Array.from(parent.querySelectorAll('button, [role="button"]'))
                .filter(control => control.getClientRects().length > 0 && getComputedStyle(control).visibility === "visible");
            const toggles = controls.filter(control => toggle.test((control.getAttribute("aria-label") || control.textContent || "").trim().replace(/\s+/g, " ")));
            const replyActions = controls.filter(control => /^reply$/i.test((control.getAttribute("aria-label") || control.textContent || "").trim()));
            if (toggles.length > 1 || (!semanticThread && replyActions.length > 1 && !toggles.some(control => /^hide\b/i.test(control.textContent?.trim() ?? "")))) break;
            if (toggles.length === 1 || parent === semanticThread) {
                parent.setAttribute(marker, "");
                return true;
            }
        }
        return false;
    }, { expectedComment, view: instagramViewReplies.source, hide: instagramHideReplies.source, marker: instagramThreadMarker });
}

export async function verifyInstagramFcrReply(
    page: Page, record: InstagramFcrReply, timeout: number, signal?: AbortSignal,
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
    await comment.scrollIntoViewIfNeeded({ timeout });
    const deadline = Date.now() + timeout;
    let identified = await markInstagramReplyThread(comment, record.comment);
    while (!identified && Date.now() < deadline) {
        await delay(Math.min(150, Math.max(0, deadline - Date.now())), undefined, { signal });
        identified = await markInstagramReplyThread(comment, record.comment);
    }
    if (!identified) throw new SocialFcrError("Timed out finding View replies on this run's Instagram comment.");
    const thread = page.locator(`[${instagramThreadMarker}]`);
    const replies = thread.getByRole("button", { name: instagramViewReplies }).filter({ visible: true });
    if (await replies.count() === 1) {
        await replies.click({ timeout });
    }
    const replyDeadline = Date.now() + timeout;
    while (Date.now() < replyDeadline) {
        signal?.throwIfAborted();
        if (await thread.count() === 0) await markInstagramReplyThread(comment, record.comment);
        const found = await thread.evaluateAll((nodes, { expected, marker }) => {
            if (nodes.length !== 1) return false;
            const container = nodes[0]!;
            const candidates = Array.from(container.querySelectorAll<HTMLElement>("div, p, span")).reverse();
            const match = candidates.find(node => node.getClientRects().length > 0 && getComputedStyle(node).visibility === "visible"
                && !node.closest('[contenteditable="true"], textarea, [role="textbox"]')
                && node.innerText.replace(/\s+/g, " ").trim() === expected);
            if (!match) return false;
            container.querySelectorAll(`[${marker}]`).forEach(node => node.removeAttribute(marker));
            match.setAttribute(marker, "");
            return true;
        }, { expected: record.reply.replace(/\s+/g, " ").trim(), marker: instagramReplyMarker });
        if (found) return { comment, reply: thread.locator(`[${instagramReplyMarker}]`) };
        await delay(Math.min(150, Math.max(0, replyDeadline - Date.now())), undefined, { signal });
    }
    throw new SocialFcrError("Timed out finding the exact Zendesk reply under this run's Instagram comment.");
}
