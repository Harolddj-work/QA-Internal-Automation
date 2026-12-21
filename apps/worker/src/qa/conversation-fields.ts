import { matchingMethods, maxApprovedAnswers, maxConversationTurns, type BrowserConversation, type ConversationTurn, type MatchingMethod, type QaCaseContent } from "./contracts.ts";

type ChatFields = Pick<QaCaseContent, "testData" | "steps" | "expected">;
const messageLabel = /^(?:\d+[.)]\s+)?Send chat message:\s*/i;
const customerInputLabel = /^(?:(?:customer|user|chat)\s+input\s+([1-9]\d*)|customer(?:\s+([1-9]\d*))?)\s*:\s*/i;
const replyLabel = /^Chat reply ([1-9]\d*)(?:\s+\[([a-z]+)\])?:\s*/i;
const inlineMethodPrefix = /^\[(exact|contains|keyword|regex|semantic)\]:\s*/i;
const selectorFields = [
    ["inputSelector", "Chat input selector"],
    ["sendSelector", "Chat send selector"],
    ["replySelector", "Chat reply selector"],
] as const;
const optionalWidgetFields = [
    ["launcherFrameSelector", "Chat launcher frame selector"],
    ["launcherSelector", "Chat launcher selector"],
    ["frameSelector", "Chat frame selector"],
] as const;
type ChatSelectors = Pick<
    BrowserConversation,
    typeof selectorFields[number][0] | typeof optionalWidgetFields[number][0] | "submitKey"
>;

const defaultSelectors: ChatSelectors = {
    inputSelector: '[data-qa-chat="input"]',
    sendSelector: '[data-qa-chat="send"]',
    replySelector: '[data-qa-chat="reply"]',
};

const zendeskMessagingSelectors: ChatSelectors = {
    launcherFrameSelector: 'iframe#launcher, iframe[title*="launch messaging" i]',
    launcherSelector: 'button[aria-label*="Open messaging" i], button',
    frameSelector: 'iframe[title="Messaging window"], iframe[name="Messaging window"]',
    inputSelector: 'textarea[placeholder="Type a message"], textarea[data-garden-id="forms.textarea"][placeholder]',
    sendSelector: 'button[aria-label="Send message"]',
    replySelector: 'xpath=//*[@role="log"]//span[contains(normalize-space(.), "says:")]/following-sibling::*[1][not(normalize-space(.)="Was this helpful?" or normalize-space(.)="Did this answer your question?")]',
    submitKey: "Enter",
};

function defaultSelectorsForUrl(url: string): ChatSelectors {
    if (url.startsWith("{{BASE_URL}}")) return defaultSelectors;
    try {
        const host = new URL(url).hostname.toLowerCase();
        if (host.endsWith(".zendesk.com")) return zendeskMessagingSelectors;
    } catch {
        // Fall back to standard hooks if URL cannot be parsed.
    }
    return defaultSelectors;
}

const lines = (text: string) => text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);

function stripWrappingQuotes(value: string): string {
    let text = value.trim();
    while (
        (text.length >= 2 && text.startsWith('"') && text.endsWith('"'))
        || (text.length >= 2 && text.startsWith("\u201c") && text.endsWith("\u201d"))
    ) {
        text = text.slice(1, -1).trim();
    }
    return text;
}

function extractNumberedCustomerInputs(testData: string): Map<number, string> {
    const inputs = new Map<number, string>();
    let sequential = 0;
    for (const line of lines(testData)) {
        const match = line.match(customerInputLabel);
        if (!match) continue;
        const explicitNum = match[1] ?? match[2];
        const number = explicitNum ? Number(explicitNum) : ++sequential;
        if (inputs.has(number)) {
            throw new Error(`Use only one Customer Input ${number}: line in Test data.`);
        }
        inputs.set(number, stripWrappingQuotes(line.slice(match[0].length)));
        if (explicitNum) sequential = Math.max(sequential, number);
    }
    return inputs;
}

export function hasChatTurnFields(fields: Pick<ChatFields, "steps" | "expected"> & Partial<Pick<ChatFields, "testData">>): boolean {
    return lines(fields.steps).some(line => messageLabel.test(line))
        || lines(fields.expected).some(line => replyLabel.test(line))
        || lines(fields.testData ?? "").some(line => customerInputLabel.test(line));
}

function requireText(value: string, label: string, limit: number): string {
    if (!value || value.length > limit) throw new Error(`${label} must contain 1 to ${limit} characters.`);
    if (/\{\{|VAULT_CRED_|__QA_ENV_|\[REDACTED\]/i.test(value.replace(/^\{\{BASE_URL\}\}(?=\/|$)/, ""))) {
        throw new Error(`${label} needs literal test values without credentials or credential placeholders.`);
    }
    return value;
}

function isChatUrl(value: string): boolean {
    try {
        const expanded = value.replace(/^\{\{BASE_URL\}\}(?=\/|$)/, "https://environment.invalid");
        const url = new URL(expanded);
        return /^https?:\/\//i.test(expanded) && !/[\s\\]/.test(expanded) && !url.username && !url.password
            && ![...url.searchParams.keys()].some(key => /^(?:token|access_token|id_token|refresh_token|code|otp|password|secret|client_secret|api[_-]?key|auth|session)$/i.test(key));
    } catch {
        return false;
    }
}

function sharedSelectors(url: string, setting: string | undefined): ChatSelectors {
    const fallback = defaultSelectorsForUrl(url);
    if (!setting?.trim() || url.startsWith("{{BASE_URL}}")) return fallback;
    let sites: unknown;
    try {
        sites = JSON.parse(setting);
    } catch {
        throw new Error("Ask a Workbench administrator to fix the shared chat configuration. It must use a JSON object keyed by site origin.");
    }
    if (!sites || typeof sites !== "object" || Array.isArray(sites)) {
        throw new Error("Ask a Workbench administrator to fix the shared chat configuration. It must use a JSON object keyed by site origin.");
    }
    const origin = new URL(url).origin;
    if (!Object.hasOwn(sites, origin)) return fallback;
    const site: unknown = (sites as Record<string, unknown>)[origin];
    if (site && typeof site === "object" && !Array.isArray(site)) {
        const selectors = site as Record<string, unknown>;
        const { inputSelector, sendSelector, replySelector, launcherFrameSelector, launcherSelector, frameSelector, submitKey } = selectors;
        const readOptional = (value: unknown, label: string): string | undefined => {
            if (value === undefined || value === null || value === "") return undefined;
            if (typeof value === "string" && value.trim() && value.length <= 500) return value.trim();
            throw new Error(`Ask a Workbench administrator to fix the ${label} for this chat site.`);
        };
        if (typeof inputSelector === "string" && typeof sendSelector === "string" && typeof replySelector === "string"
            && [inputSelector, sendSelector, replySelector].every(selector => selector.trim() && selector.length <= 500)) {
            const parsedLauncherFrame = readOptional(launcherFrameSelector, "chat launcher frame selector");
            const parsedLauncher = readOptional(launcherSelector, "chat launcher selector");
            const parsedFrame = readOptional(frameSelector, "chat frame selector");
            const parsedSubmitKey = submitKey === "Enter" ? "Enter" as const : undefined;
            return {
                inputSelector: inputSelector.trim(),
                sendSelector: sendSelector.trim(),
                replySelector: replySelector.trim(),
                ...(parsedLauncherFrame ? { launcherFrameSelector: parsedLauncherFrame } : {}),
                ...(parsedLauncher ? { launcherSelector: parsedLauncher } : {}),
                ...(parsedFrame ? { frameSelector: parsedFrame } : {}),
                ...(parsedSubmitKey ? { submitKey: parsedSubmitKey } : {}),
            };
        }
    }
    throw new Error("Ask a Workbench administrator to configure the message field, Send button, and completed reply for this chat site.");
}

export function resolveBrowserConversation(
    content: Pick<QaCaseContent, keyof ChatFields | "method" | "assertionMethods" | "conversation">,
    sharedSetting?: string,
): BrowserConversation | undefined {
    if (!hasChatTurnFields(content)) return content.conversation;

    const testData = lines(content.testData);
    const getData = (label: string) => {
        const prefix = `${label}:`;
        const entries = testData.filter(line => line.toLowerCase().startsWith(prefix.toLowerCase()));
        if (entries.length > 1) throw new Error(`Use only one ${prefix} line in Test data.`);
        return entries[0]?.slice(prefix.length).trim();
    };
    const stepMessages = lines(content.steps).filter(line => messageLabel.test(line));
    const usesSendChatSyntax = stepMessages.length > 0;
    const customerInputs = usesSendChatSyntax ? new Map<number, string>() : extractNumberedCustomerInputs(content.testData);
    const usesCustomerInputSyntax = !usesSendChatSyntax && customerInputs.size > 0;

    let rawUrl = getData("Chat URL");
    if (!rawUrl && usesCustomerInputSyntax) {
        rawUrl = getData("URL")
            ?? content.steps.match(/(?:\{\{BASE_URL\}\}(?:\/[^\s"'<>`)\]},;]*)?|https?:\/\/[^\s"'<>`)\]},;]+)/i)?.[0]?.replace(/[.,;:]+$/, "");
    }
    if (!rawUrl) {
        throw new Error(
            usesCustomerInputSyntax
                ? "Add Chat URL: (or URL:) in Test data for this conversation test case."
                : "Chat URL must contain 1 to 1000 characters.",
        );
    }
    const url = requireText(rawUrl, "Chat URL", 1000);
    if (!isChatUrl(url)) throw new Error("Enter an HTTP or HTTPS Chat URL, or start it with {{BASE_URL}}.");
    const overrides: Partial<ChatSelectors> = {};
    for (const [field, label] of selectorFields) {
        const value = getData(label);
        if (value !== undefined) overrides[field] = requireText(value, label, 500);
    }
    for (const [field, label] of optionalWidgetFields) {
        const value = getData(label);
        if (value !== undefined) overrides[field] = requireText(value, label, 500);
    }
    const rawSubmitKey = getData("Chat submit key");
    if (rawSubmitKey !== undefined) {
        if (rawSubmitKey.toLowerCase() !== "enter") throw new Error("Chat submit key only supports Enter.");
        overrides.submitKey = "Enter";
    }
    const baseSelectors = Object.keys(overrides).filter(k => selectorFields.some(([f]) => f === k)).length === selectorFields.length
        ? defaultSelectors
        : sharedSelectors(url, sharedSetting);
    const selectors: ChatSelectors = { ...baseSelectors, ...overrides };

    let turnInputs: string[];
    if (usesCustomerInputSyntax) {
        if (customerInputs.size > maxConversationTurns) {
            throw new Error(`Enter 1 to ${maxConversationTurns} Customer Input lines in Test data.`);
        }
        turnInputs = [];
        for (let n = 1; n <= customerInputs.size; n += 1) {
            if (!customerInputs.has(n)) {
                throw new Error(`Number Customer Input lines sequentially starting from Customer Input 1 (missing Customer Input ${n}).`);
            }
            turnInputs.push(requireText(customerInputs.get(n)!, `Customer Input ${n}`, 500));
        }
    } else {
        const messages = lines(content.steps);
        if (!messages.length || messages.length > maxConversationTurns || messages.some(line => !messageLabel.test(line))) {
            throw new Error(`In Test steps, enter 1 to ${maxConversationTurns} messages, one Send chat message: line per turn.`);
        }
        turnInputs = messages.map((line, index) => requireText(line.replace(messageLabel, ""), `Chat message ${index + 1}`, 500));
    }

    const expectedLines = lines(content.expected);
    const hasExplicitReplies = expectedLines.some(line => replyLabel.test(line));
    const replies = new Map<number, { answers: string[]; method?: MatchingMethod; setupTurn?: boolean }>();

    if (hasExplicitReplies) {
        for (const line of expectedLines) {
            const match = line.match(replyLabel);
            if (!match || Number(match[1]) > turnInputs.length) throw new Error("In Expected result, use Chat reply 1:, Chat reply 2:, and so on to match the chat turns.");
            const number = Number(match[1]);
            const reply = replies.get(number) ?? { answers: [] };
            const rawTag = match[2]?.toLowerCase();
            const body = line.slice(match[0].length).trim();
            if (rawTag === "any" || (!rawTag && body === "*")) {
                reply.setupTurn = true;
                reply.method = "regex";
                reply.answers = ["\\S+"];
                replies.set(number, reply);
                continue;
            }
            if (rawTag) {
                const method = matchingMethods.find(value => value === rawTag);
                if (!method || (reply.method && reply.method !== method)) throw new Error(`Chat reply ${number} must use one valid matching method.`);
                reply.method = method;
            }
            reply.answers.push(line.slice(match[0].length));
            replies.set(number, reply);
        }
    } else if (usesCustomerInputSyntax) {
        const finalTextRaw = content.expected.replace(/\r\n/g, "\n").trim();
        if (!finalTextRaw) {
            throw new Error("Enter the Expected result for the final conversation turn.");
        }
        const inlinePrefix = finalTextRaw.match(inlineMethodPrefix);
        const explicitInlineMethod = inlinePrefix?.[1]?.toLowerCase() as MatchingMethod | undefined;
        const cleanedExpected = (inlinePrefix ? finalTextRaw.slice(inlinePrefix[0].length) : finalTextRaw).trim();
        const finalTurnNumber = turnInputs.length;
        const finalMethod: MatchingMethod =
            content.assertionMethods[String(finalTurnNumber)]
            ?? explicitInlineMethod
            ?? (content.method !== "exact" ? content.method : "semantic");

        for (let n = 1; n < finalTurnNumber; n += 1) {
            replies.set(n, { setupTurn: true, method: "regex", answers: ["\\S+"] });
        }
        replies.set(finalTurnNumber, {
            method: finalMethod,
            answers: [cleanedExpected],
        });
    }

    return {
        url,
        ...selectors,
        turns: turnInputs.map((input, index) => {
            const number = index + 1;
            const reply = replies.get(number);
            if (reply?.setupTurn) {
                return { input, method: "regex", answers: ["\\S+"], setupTurn: true };
            }
            const method = content.assertionMethods[String(number)] ?? reply?.method ?? content.method;
            if (!reply || reply.answers.length > (method === "semantic" ? maxApprovedAnswers : 1)) {
                throw new Error(`Enter one Chat reply ${number}: line. Semantic matching supports up to ${maxApprovedAnswers} approved replies for a turn.`);
            }
            const answers = reply.answers.map(answer => requireText(answer, `Chat reply ${number}`, method === "regex" ? 300 : 500));
            if (method === "regex") {
                try { new RegExp(answers[0]!, "u"); }
                catch { throw new Error(`Chat reply ${number} has an invalid regular expression.`); }
            }
            return { input, method, answers };
        }),
    };
}

export function editableChatFields(content: QaCaseContent): ChatFields {
    const conversation = content.conversation;
    if (!conversation || hasChatTurnFields(content)) return content;
    return {
        testData: [
            content.testData,
            `Chat URL: ${conversation.url}`,
            ...optionalWidgetFields.flatMap(([field, label]) => conversation[field] ? [`${label}: ${conversation[field]}`] : []),
            ...selectorFields.map(([field, label]) => `${label}: ${conversation[field]}`),
            ...(conversation.submitKey ? [`Chat submit key: ${conversation.submitKey}`] : []),
        ].filter(Boolean).join("\n"),
        steps: conversation.turns.map(turn => `Send chat message: ${turn.input}`).join("\n"),
        expected: conversation.turns.flatMap((turn, index) => turn.setupTurn
            ? [`Chat reply ${index + 1} [any]: Any non-empty bot reply`]
            : turn.answers.map(answer => `Chat reply ${index + 1} [${turn.method}]: ${answer}`)).join("\n"),
    };
}

export interface EditableChatDraft {
    chatUrl: string;
    otherTestData: string;
    turns: ConversationTurn[];
}

export function parseEditableChatDraft(
    content: Pick<QaCaseContent, keyof ChatFields | "method" | "assertionMethods">,
): EditableChatDraft | null {
    if (!hasChatTurnFields(content)) return null;
    const rawDataLines = content.testData.split(/\r?\n/);
    let chatUrl = "";
    const remainingDataLines: string[] = [];
    const numberedInputs = new Map<number, string>();
    let sequentialInput = 0;
    for (const rawLine of rawDataLines) {
        const trimmed = rawLine.trim();
        if (!trimmed) continue;
        if (!chatUrl && trimmed.toLowerCase().startsWith("chat url:")) {
            chatUrl = trimmed.slice("chat url:".length).trim();
        } else if (!chatUrl && trimmed.toLowerCase().startsWith("url:")) {
            chatUrl = trimmed.slice("url:".length).trim();
        } else if (customerInputLabel.test(trimmed)) {
            const match = trimmed.match(customerInputLabel)!;
            const explicitNum = match[1] ?? match[2];
            const turnNum = explicitNum ? Number(explicitNum) : ++sequentialInput;
            numberedInputs.set(turnNum, stripWrappingQuotes(trimmed.slice(match[0].length)));
            if (explicitNum) sequentialInput = Math.max(sequentialInput, turnNum);
        } else {
            remainingDataLines.push(rawLine);
        }
    }

    const messageLines = lines(content.steps).filter(line => messageLabel.test(line));
    const usesCustomerInputs = messageLines.length === 0 && numberedInputs.size > 0;
    const replyMap = new Map<number, { method?: MatchingMethod; answers: string[]; setupTurn?: boolean }>();
    const expectedLines = lines(content.expected);
    const hasExplicitReplies = expectedLines.some(line => replyLabel.test(line));
    for (const line of expectedLines) {
        const match = line.match(replyLabel);
        if (!match) continue;
        const number = Number(match[1]);
        const entry = replyMap.get(number) ?? { answers: [] };
        const rawTag = match[2]?.toLowerCase();
        const body = line.slice(match[0].length).trim();
        if (rawTag === "any" || (!rawTag && body === "*")) {
            entry.setupTurn = true;
            entry.method = "regex";
            entry.answers = ["\\S+"];
            replyMap.set(number, entry);
            continue;
        }
        if (rawTag) {
            const parsedMethod = matchingMethods.find(value => value === rawTag);
            if (parsedMethod) entry.method = parsedMethod;
        }
        entry.answers.push(line.slice(match[0].length));
        replyMap.set(number, entry);
    }

    const inputCount = usesCustomerInputs
        ? Math.max(...numberedInputs.keys(), 0)
        : messageLines.length;
    const turnCount = Math.min(
        maxConversationTurns,
        Math.max(inputCount, replyMap.size ? Math.max(...replyMap.keys()) : 0, 1),
    );
    const turns: ConversationTurn[] = Array.from({ length: turnCount }, (_, index) => {
        const number = index + 1;
        const input = usesCustomerInputs
            ? (numberedInputs.get(number) ?? "")
            : (messageLines[index] ?? "").replace(messageLabel, "");
        if (!hasExplicitReplies && usesCustomerInputs) {
            if (number < turnCount) {
                return { input, method: "regex", answers: ["\\S+"], setupTurn: true };
            }
            const rawExpected = content.expected.replace(/\r\n/g, "\n").trim();
            const prefix = rawExpected.match(inlineMethodPrefix);
            const inlineMethod = prefix?.[1]?.toLowerCase() as MatchingMethod | undefined;
            const cleaned = (prefix ? rawExpected.slice(prefix[0].length) : rawExpected).trim();
            const finalMethod = content.assertionMethods[String(number)]
                ?? inlineMethod
                ?? (content.method !== "exact" ? content.method : "semantic");
            return { input, method: finalMethod, answers: [cleaned] };
        }
        const reply = replyMap.get(number);
        if (reply?.setupTurn) {
            return { input, method: "regex", answers: ["\\S+"], setupTurn: true };
        }
        const method = content.assertionMethods[String(number)] ?? reply?.method ?? content.method;
        const rawAnswers = reply?.answers.length ? reply.answers : [""];
        const answers = method === "semantic"
            ? rawAnswers.slice(0, maxApprovedAnswers)
            : [rawAnswers[0] ?? ""];
        return { input, method, answers };
    });

    return {
        chatUrl,
        otherTestData: remainingDataLines.join("\n"),
        turns,
    };
}

export function serializeEditableChatDraft(draft: EditableChatDraft): ChatFields {
    const testDataLines = [
        draft.otherTestData.trim(),
        draft.chatUrl.trim() ? `Chat URL: ${draft.chatUrl.trim()}` : "",
    ].filter(Boolean);
    const stepsLines = draft.turns.map(turn => `Send chat message: ${turn.input}`);
    const expectedLines = draft.turns.flatMap((turn, index) => {
        if (turn.setupTurn) {
            return [`Chat reply ${index + 1} [any]: Any non-empty bot reply`];
        }
        const answers = turn.method === "semantic"
            ? (turn.answers.length ? turn.answers.slice(0, maxApprovedAnswers) : [""])
            : [turn.answers[0] ?? ""];
        return answers.map(answer => `Chat reply ${index + 1} [${turn.method}]: ${answer}`);
    });
    return {
        testData: testDataLines.join("\n"),
        steps: stepsLines.join("\n"),
        expected: expectedLines.join("\n"),
    };
}
