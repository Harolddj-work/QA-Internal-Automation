import { setTimeout as delay } from "node:timers/promises";
import type { Locator, Page } from "playwright";

export class InstagramCommentUnconfirmedError extends Error {
    constructor() {
        super("Instagram did not confirm the posted comment. Check the post before sending the comment again.");
    }
}

export async function waitForPostedInstagramComment(
    page: Page, composer: Locator, text: string, timeout: number, signal?: AbortSignal,
): Promise<Locator> {
    const pendingOrEditable = '[contenteditable="true"], textarea, [role="textbox"], [aria-busy="true"], [role="status"], [role="alert"]';
    const comment = page.getByText(text, { exact: true }).filter({ visible: true })
        .and(page.locator(`:not(:is(${pendingOrEditable}), :is(${pendingOrEditable}) *)`))
        .first();
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
        signal?.throwIfAborted();
        const hasDraft = await composer.evaluateAll(elements => elements.some(element =>
            (element instanceof HTMLTextAreaElement || element instanceof HTMLInputElement ? element.value : element.textContent ?? "").trim().length > 0,
        ));
        if (!hasDraft && await comment.isVisible()) {
            await comment.scrollIntoViewIfNeeded({ timeout: Math.max(1, deadline - Date.now()) });
            return comment;
        }
        await delay(Math.min(150, Math.max(0, deadline - Date.now())), undefined, { signal });
    }
    throw new InstagramCommentUnconfirmedError();
}
