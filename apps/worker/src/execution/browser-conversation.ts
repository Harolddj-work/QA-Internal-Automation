import type { FrameLocator, Page } from "playwright";
import type { BrowserConversation } from "../qa/contracts.ts";
import { evaluateMatchDetailed, type SemanticEvaluator } from "../qa/matching.ts";
import { redactEvidenceValue } from "./evidence.ts";
import type { ConversationTurnResult } from "./results.ts";

function locateIn(root: Page | FrameLocator, selector: string) {
    return selector.startsWith("xpath=") ? root.locator(selector) : root.locator(`css=${selector}`);
}

export function planTurnResults(conversation: BrowserConversation, sensitiveValues: readonly string[]): ConversationTurnResult[] {
    const redact = (value: string) => redactEvidenceValue(value, sensitiveValues);
    return conversation.turns.map((turn, index) => ({
        number: index + 1,
        input: redact(turn.input),
        expected: turn.setupTurn ? ["Any non-empty bot reply (setup turn)"] : turn.answers.map(redact),
        actual: null,
        method: turn.method,
        status: "NOT_RUN",
        explanation: "The run stopped before sending this message.",
    }));
}

export async function runBrowserConversation(
    page: Page,
    conversation: BrowserConversation,
    results: ConversationTurnResult[],
    options: {
        replyTimeout: number;
        sensitiveValues: readonly string[];
        checkPage: () => void;
        semantic?: SemanticEvaluator | undefined;
    },
): Promise<void> {
    const chatRoot: Page | FrameLocator = conversation.frameSelector
        ? page.frameLocator(conversation.frameSelector.startsWith("xpath=") ? conversation.frameSelector : `css=${conversation.frameSelector}`)
        : page;
    const input = locateIn(chatRoot, conversation.inputSelector).first();
    const send = locateIn(chatRoot, conversation.sendSelector).first();
    const replies = locateIn(chatRoot, conversation.replySelector);
    const effectiveReplyTimeout = options.replyTimeout >= 3000
        ? Math.max(options.replyTimeout, 20_000)
        : options.replyTimeout;

    if (conversation.launcherSelector) {
        const inputAlreadyVisible = await input.isVisible().catch(() => false);
        if (!inputAlreadyVisible) {
            try {
                options.checkPage();
                const launcherRoot: Page | FrameLocator = conversation.launcherFrameSelector
                    ? page.frameLocator(conversation.launcherFrameSelector.startsWith("xpath=") ? conversation.launcherFrameSelector : `css=${conversation.launcherFrameSelector}`)
                    : page;
                const launcher = locateIn(launcherRoot, conversation.launcherSelector).first();
                await launcher.waitFor({ state: "visible" });
                await launcher.click();
                await input.waitFor({ state: "visible" });
                // Allow any initial bot greeting bubble to finish mounting before Turn 1 snapshots reply count.
                await replies.first().waitFor({ state: "visible", timeout: Math.min(effectiveReplyTimeout, 2500) }).catch(() => undefined);
                options.checkPage();
            } catch {
                if (results[0]) {
                    results[0].status = "ERROR";
                    results[0].explanation = "The chat widget launcher was not visible on the page. Confirm the chat widget is enabled and available on this site.";
                }
                return;
            }
        }
    }

    for (const [index, turn] of conversation.turns.entries()) {
        const result = results[index]!;
        let previousReplyCount: number;
        try {
            options.checkPage();
            await input.waitFor({ state: "visible" });
            if (await input.evaluate(element => element.matches('input[type="password"], [autocomplete="one-time-code"]'))) {
                result.status = "ERROR";
                result.explanation = "The message selector points to a credential field. Select the chat message field.";
                return;
            }
            previousReplyCount = await replies.count();
            await input.fill(turn.input);
            if (conversation.submitKey === "Enter") {
                await input.press("Enter");
            } else {
                await send.click();
            }
        } catch {
            result.status = "ERROR";
            result.explanation = "The message could not be sent. Check that chat is available and ask a Workbench administrator to verify the site's chat setup if it is.";
            return;
        }

        let observed: string;
        try {
            options.checkPage();
            const reply = replies.nth(previousReplyCount).filter({ hasText: /\S/ });
            await reply.waitFor({ state: "visible", timeout: effectiveReplyTimeout });
            observed = (await reply.innerText({ timeout: effectiveReplyTimeout })).trim();
            options.checkPage();
        } catch {
            result.status = "ERROR";
            result.explanation = "No new bot reply could be read. Check whether the bot replied and ask a Workbench administrator to verify the site's chat setup if it did.";
            return;
        }

        const safeObserved = redactEvidenceValue(observed, options.sensitiveValues);
        result.actual = safeObserved.slice(0, 8000);
        if (turn.setupTurn) {
            const hasReply = observed.trim().length > 0;
            result.status = hasReply ? "PASS" : "FAIL";
            result.score = hasReply ? 100 : 0;
            result.explanation = hasReply
                ? "Setup turn completed: bot replied and conversation continued."
                : "Setup turn failed: bot returned an empty reply.";
        } else if (turn.method === "semantic") {
            const verdict = options.semantic && safeObserved.length <= 8000
                ? await options.semantic(result.expected, safeObserved)
                : undefined;
            result.status = !verdict || verdict.reviewRequired ? "REVIEW" : verdict.passed ? "PASS" : "FAIL";
            result.explanation = verdict?.explanation ?? "Semantic validation could not check this reply. Review it manually.";
            if (verdict?.score !== undefined) result.score = verdict.score;
            if (verdict?.matchedAnswer) result.matchedAnswer = redactEvidenceValue(verdict.matchedAnswer, options.sensitiveValues);
        } else {
            try {
                const evaluation = evaluateMatchDetailed(observed, turn.answers[0]!, turn.method);
                result.status = evaluation.passed ? "PASS" : "FAIL";
                result.score = evaluation.score;
                result.explanation = evaluation.explanation;
                if (evaluation.passed && result.expected[0]) result.matchedAnswer = result.expected[0];
            } catch {
                result.status = "ERROR";
                result.explanation = "The reply could not be checked. Check the regular expression and reply length.";
            }
        }
    }
}
