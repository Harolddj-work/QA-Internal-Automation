import {
    nluMetadataPolicies,
    type BehaviorCheckConfig,
    type BehaviorCheckType,
    type BrowserConversation,
    type CaseAnalysisRequirement,
    type CaseAnalysisSummary,
    type ConfigFieldOrigin,
    type ConversationContextSlotDefinition,
    type ConversationContextSupply,
    type ConversationRecallExpectation,
    type ConversationTurn,
    type DerivedRecallAssertion,
    type EffectiveRunConfigSnapshot,
    type ExtractedCustomerDetail,
    type HandoverExpectationMode,
    type IntentAlignmentThresholdPolicy,
    type IntentAlignmentThresholds,
    type NluEntityExpectationValue,
    type NluExpectation,
    type NluMetadataPolicy,
    type ProjectQaPolicy,
    type QaCaseContent,
} from "./contracts.ts";
import { resolveBrowserConversation } from "./conversation-fields.ts";
import {
    identifyExpectedTurnIntent,
    INTENT_ALIGNMENT_EVALUATOR_VERSION,
    INTENT_ALIGNMENT_PROMPT_VERSION,
} from "./intent-alignment.ts";
import { hasNluExpectation, isValidConfidenceScore } from "./nlu-validation.ts";
import {
    hasBranchingConfiguration,
    validateConversationGraph,
} from "../execution/conversation-branching.ts";
import { isSensitiveSlotName } from "../execution/conversation-context.ts";
import { redactEvidenceValue } from "../execution/evidence.ts";
import { parseNluCaptureSourcesFromEnv } from "../execution/nlu-capture.ts";

export const DETERMINISTIC_ANALYZER_VERSION = "auto-1a.v1";

const CREDENTIAL_REVIEW_MARKER = "{{CREDENTIAL_REVIEW_REQUIRED}}";

export interface AnalyzeConversationCaseInput {
    content: Pick<
        QaCaseContent,
        | "title"
        | "precondition"
        | "testData"
        | "steps"
        | "expected"
        | "method"
        | "assertionMethods"
        | "conversation"
        | "channel"
        | "actorRole"
    >;
    conversation: BrowserConversation;
    projectPolicy?: ProjectQaPolicy | undefined;
    availableNluSources?: readonly string[] | undefined;
    credentialReviewRequired?: boolean | undefined;
    /** Defaults to true (reporting-only pending AIV-06 calibration); set false to omit auto-derived AUTO-1E intent alignment. */
    enableIntentAlignment?: boolean | undefined;
}

const LANGUAGE_NAME_TO_CODE: Readonly<Record<string, string>> = {
    english: "en",
    tagalog: "tl",
    filipino: "tl",
    spanish: "es",
    french: "fr",
    german: "de",
    indonesian: "id",
    malay: "ms",
    portuguese: "pt",
    japanese: "ja",
    korean: "ko",
    chinese: "zh",
    arabic: "ar",
    russian: "ru",
};

const NAME_STOPLIST = new Set([
    "having",
    "looking",
    "calling",
    "trying",
    "asking",
    "here",
    "sorry",
    "unable",
    "not",
    "using",
    "getting",
    "checking",
    "sending",
    "writing",
    "reporting",
    "contacting",
    "reaching",
    "requesting",
    "following",
    "wondering",
    "hoping",
    "needing",
    "paying",
    "experiencing",
    "facing",
    "seeing",
    "unable",
    "still",
    "just",
    "also",
    "very",
    "new",
    "ready",
    "done",
]);

const GREETING_TEST_REGEX =
    /\b(?:greeting|welcome\s+message|initial\s+greeting|opening\s+greeting|greet(?:s|ing)?\s+the\s+(?:customer|user))\b/i;
const INITIAL_GREETING_STAGE_REGEX =
    /\b(?:initial\s+(?:greeting|welcome|message)|opening\s+(?:greeting|welcome|message)|greeting\s+(?:on|at|upon)\s+(?:first\s+load|open(?:ing)?|launch)|(?:welcome|greeting)\s+before\s+sending|before\s+sending(?:\s+any)?\s+(?:a\s+)?(?:message|input)|upon\s+opening|first\s+load)\b/i;
const TURN1_CUSTOMER_GREETING_REGEX =
    /^(?:hi|hello|hey|greetings|good\s+(?:morning|afternoon|evening)|kumusta|kamusta|mabuhay|hola|bonjour|buenos\s+d[ií]as|buenas\s+(?:tardes|noches)|selamat\s+(?:pagi|siang|sore|malam))(?:\s+(?:there|bot|assistant|team))?[!.,?\s]*$/i;
const EXPLICIT_BEFORE_SENDING_GREETING_REGEX =
    /\b(?:before\s+sending|without\s+sending|proactive\s+(?:greeting|welcome))\b/i;
const SIMPLE_CONNECTIVITY_ONLY_REGEX =
    /^(?:(?:basic\s+)?connectivity|smoke(?:\s+test|\s+check)?|ping|health\s*check|bot\s+(?:is\s+)?(?:online|live|responds?)|chat\s+(?:loads?|opens?|responds?)|any\s+non-empty(?:\s+(?:bot\s+)?(?:reply|response))?)[\s.!?:,-]*$/i;
const FALLBACK_TEST_REGEX =
    /\b(?:fallback|out[- ]of[- ]scope|unrecognized|gibberish|nonsense|unknown\s+(?:query|request|input)|cannot\s+understand|does\s+not\s+understand|clarification\s+prompt)\b/i;
const CLARIFICATION_EXPECTATION_REGEX =
    /\b(?:clarif(?:y|ication)|rephrase|elaborate|more\s+details?)\b/i;
const ESCALATION_EXPECTATION_REGEX =
    /\b(?:escalat(?:e|ion)|live\s+agent|human\s+agent|human\s+representative|support\s+team)\b/i;
const HANDOVER_TEST_REGEX =
    /\b(?:handover|handoff|live\s+agent|human\s+agent|human\s+representative|transfer(?:red|ring)?\s+to\s+(?:a\s+|an\s+)?(?:live\s+|human\s+)?(?:agent|support|representative)|escalat(?:e|ion)\s+to\s+(?:a\s+|an\s+)?(?:live\s+|human\s+)?(?:agent|support|representative))\b/i;
const CONFIRMED_TRANSFER_REGEX =
    /\b(?:confirm(?:ed)?\s+transfer|routed\s+to\s+queue|queue\s+transfer|handover\s+confirmed|ticket\s+created)\b/i;
const HANDOVER_REQUEST_MODE_REGEX =
    /\b(?:transferring\s+to|initiat(?:e|ing)\s+(?:a\s+)?transfer|connect(?:ing)?\s+(?:the\s+)?(?:user|customer)\s+to|route\s+to\s+(?:an?\s+)?agent)\b/i;
const DATA_CAPTURE_TEST_REGEX =
    /\b(?:data\s+capture|ask(?:s|ing)?\s+(?:for|the\s+customer\s+for)|collect(?:s|ing)?\s+(?:the\s+)?(?:customer'?s?\s+)?(?:email|phone|name|order|account|details|information)|request(?:s|ing)?\s+(?:the\s+)?(?:customer'?s?\s+)?(?:email|phone|name|order|account))\b/i;
const BUSINESS_HOURS_TEST_REGEX =
    /\b(?:business\s+hours|operating\s+hours|office\s+hours|support\s+hours|after[- ]hours|outside\s+(?:business|operating|office|support)\s+hours|holiday\s+hours)\b/i;
const EXPLICIT_LANGUAGE_VERB_REGEX =
    /\b(?:respond|reply|answer|communicate|speak|written|language|fallback|greet(?:ing)?|chat|message|support)\s+(?:in\s+)?(english|tagalog|filipino|spanish|french|german|indonesian|malay|portuguese|japanese|korean|chinese|arabic|russian)\b/gi;
const EXPLICIT_LANGUAGE_NOUN_REGEX =
    /\b(tagalog|filipino|spanish|french|german|indonesian|malay|portuguese|japanese|korean|chinese|arabic|russian)\s+(?:language|response|reply)\b/gi;
const TONE_TEST_REGEX =
    /\b(?:tone|polite(?:ness)?|empathetic|empathy|courteous|professional\s+(?:tone|manner|language)|inappropriate\s+tone|rude|brand\s+voice)\b/i;
const RECALL_EXPECTATION_REGEX =
    /\b(?:recall|remember|retain|context\s+retention|reference\s+the|mention\s+the|echo|repeat\s+back|using\s+the\s+(?:provided|supplied|given)|without\s+asking\s+again.*(?:include|confirm|reference|display|show))\b/i;
const AMBIGUOUS_BRANCH_REGEX =
    /\b(?:if\s+(?:the\s+)?(?:bot|assistant|agent|reply|response)\b.{0,80}\b(?:then|otherwise|else)\b|conditional\s+branch|branch(?:es|ing)?\s+to\s+turn)\b/i;
const NATIVE_NLU_PROSE_REGEX =
    /\b(?:native\s+nlu|nlu\s+(?:intent|confidence|entities)|confidence\s+(?:score|threshold)\s*(?:>=|>|at\s+least)\s*\d)\b/i;

const EXPLICIT_SECRET_ASSIGNMENT_REGEX =
    /\b(?:password|passcode|pin|otp|cvv|cvc|secret|api[_ -]?key|access[_ -]?token|auth[_ -]?token|bearer\s+\S+)\b/i;

const EMAIL_EXTRACT_REGEX = /\b([A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,})\b/i;
const PHONE_CUE_EXTRACT_REGEX =
    /\b(?:phone|mobile|cell|contact|tel(?:ephone)?)(?:\s+(?:number|no\.?|#))?\s*[:#-]?\s*(\+?\d[\d\s().-]{6,20}\d)\b/i;
const PHONE_STANDALONE_EXTRACT_REGEX =
    /(?:^|[\s,;(])(\+\d{1,3}[\s.-]?\(?\d{1,4}\)?[\s.-]?\d{3,4}[\s.-]?\d{3,4})(?=$|[\s,;.)])/i;
const ORDER_ID_EXTRACT_REGEX =
    /\border(?:\s+(?:id|number|no\.?|#))?\s*[:#-]?\s*([A-Z0-9][A-Z0-9_-]{2,24})\b/i;
const REFERENCE_NUMBER_EXTRACT_REGEX =
    /\b(?:ref(?:erence)?|tracking|confirmation|case|ticket)(?:\s+(?:id|number|no\.?|#))?\s*[:#-]?\s*([A-Z0-9][A-Z0-9_-]{2,24})\b/i;
const ACCOUNT_NUMBER_EXTRACT_REGEX =
    /\b(?:account|policy|member)(?:\s+(?:id|number|no\.?|#))?\s*[:#-]?\s*([A-Z0-9][A-Z0-9_-]{3,24})\b/i;
const TRANSACTION_AMOUNT_EXTRACT_REGEX =
    /((?:USD|PHP|EUR|GBP|SGD|AUD|CAD|JPY)\s*\d[\d,]*(?:\.\d{1,2})?|[$€£₱]\s*\d[\d,]*(?:\.\d{1,2})?|\b\d[\d,]*(?:\.\d{1,2})?\s*(?:dollars|pesos|euros|pounds|usd|php)\b)/i;
const ISO_DATE_EXTRACT_REGEX = /\b(20\d{2}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01]))\b/;
const SLASH_DATE_EXTRACT_REGEX = /\b((?:0?[1-9]|1[0-2])\/(?:0?[1-9]|[12]\d|3[01])\/(?:20\d{2}|\d{2}))\b/;
const NAMED_DATE_EXTRACT_REGEX =
    /\b((?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+\d{1,2}(?:,?\s+20\d{2})?)\b/i;
const TRANSACTION_METHOD_EXTRACT_REGEX =
    /\b(credit\s+card|debit\s+card|bank\s+transfer|wire\s+transfer|paypal|gcash|maya|apple\s+pay|google\s+pay|cash\s+on\s+delivery|e-wallet|digital\s+wallet|cheque)\b|\b(?:paid|pay|via|by|using)\s+(?:a\s+)?(check)\b/i;
const CUSTOMER_NAME_EXTRACT_REGEX =
    /\b(?:[Mm]y\s+name\s+is|[Ii]\s+am|[Ii]'m|[Tt]his\s+is|[Nn]ame\s*:)\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+){0,2})\b/;

const EXPLICIT_NLU_INTENT_LINE_REGEX = /^expected\s+intent\s*:\s*(.+)$/i;
const EXPLICIT_NLU_CONFIDENCE_LINE_REGEX = /^min(?:imum)?\s+confidence\s*:\s*(.+)$/i;
const EXPLICIT_NLU_ENTITY_LINE_REGEX = /^expected\s+entity\s+([a-zA-Z0-9._-]+)\s*:\s*(.+)$/i;
const EXPLICIT_NLU_POLICY_LINE_REGEX = /^nlu\s+metadata\s+policy\s*:\s*(optional|required)$/i;

function normalizeSlotName(name: string): string {
    return name.trim().toLowerCase().replace(/[\s-]+/g, "_");
}

function normalizeLanguageCode(raw: string): string | undefined {
    const lower = raw.trim().toLowerCase();
    if (!lower) return undefined;
    if (LANGUAGE_NAME_TO_CODE[lower]) return LANGUAGE_NAME_TO_CODE[lower];
    if (/^[a-z]{2}(?:-[a-z]{2})?$/.test(lower)) return lower.slice(0, 2);
    return undefined;
}

function hasManualStructuredMetadata(conversation: BrowserConversation | undefined): boolean {
    if (!conversation) return false;
    if (
        conversation.startTurnId
        || conversation.maxExecutedTurns !== undefined
        || conversation.contextSlots?.length
        || conversation.contextValidation !== undefined
        || conversation.multiBubbleSettleMs !== undefined
        || conversation.behaviorChecks?.length
        || conversation.disabledAutoBehaviorChecks?.length
    ) {
        return true;
    }
    return conversation.turns.some(
        (turn) =>
            Boolean(turn.id)
            || hasNluExpectation(turn.nlu)
            || Boolean(turn.branches?.length)
            || Boolean(turn.defaultNextTurnId)
            || turn.branchAmbiguityPolicy !== undefined
            || Boolean(turn.suppliesContext?.length)
            || turn.contextValidation !== undefined
            || turn.intentAlignment !== undefined
            || Boolean(turn.behaviorChecks?.length),
    );
}

function normalizeOriginSafe(rawUrl: string): string | undefined {
    if (!rawUrl || rawUrl.startsWith("{{BASE_URL}}")) return undefined;
    try {
        const parsed = new URL(rawUrl);
        return `${parsed.protocol}//${parsed.host}`.toLowerCase();
    } catch {
        return undefined;
    }
}

export function resolveAvailableNluSourcesForUrl(
    url: string,
    rawCaptureSourcesEnv: string | undefined,
    projectPolicy?: ProjectQaPolicy | undefined,
): string[] {
    const sourceIds = new Set<string>();
    const targetOrigin = normalizeOriginSafe(url);

    if (rawCaptureSourcesEnv?.trim()) {
        try {
            const configs = parseNluCaptureSourcesFromEnv(rawCaptureSourcesEnv);
            for (const config of configs) {
                if (!config.origin) {
                    if (config.type === "dom" && targetOrigin) {
                        sourceIds.add(config.id);
                    }
                    continue;
                }
                const sourceOrigin = normalizeOriginSafe(
                    config.origin.replace(/^ws:/i, "http:").replace(/^wss:/i, "https:"),
                );
                if (targetOrigin && sourceOrigin && targetOrigin === sourceOrigin) {
                    sourceIds.add(config.id);
                }
            }
        } catch {
            // Invalid capture env configuration must never fabricate available NLU sources.
        }
    }

    for (const id of projectPolicy?.availableNluSources ?? []) {
        const trimmed = id.trim();
        if (trimmed) sourceIds.add(trimmed);
    }

    return [...sourceIds];
}

function cloneTurn(turn: ConversationTurn): ConversationTurn {
    return {
        ...turn,
        answers: [...turn.answers],
        ...(turn.nlu ? { nlu: { ...turn.nlu, ...(turn.nlu.entities ? { entities: { ...turn.nlu.entities } } : {}) } } : {}),
        ...(turn.branches ? { branches: turn.branches.map((branch) => ({ ...branch, when: { ...branch.when } })) } : {}),
        ...(turn.suppliesContext ? { suppliesContext: turn.suppliesContext.map((item) => ({ ...item })) } : {}),
        ...(turn.recallExpectations ? { recallExpectations: turn.recallExpectations.map((item) => ({ ...item })) } : {}),
        ...(turn.intentAlignment
            ? {
                intentAlignment: {
                    ...turn.intentAlignment,
                    ...(turn.intentAlignment.approvedThresholds
                        ? { approvedThresholds: { ...turn.intentAlignment.approvedThresholds } }
                        : {}),
                },
            }
            : {}),
        ...(turn.contextValidation
            ? {
                contextValidation: {
                    ...turn.contextValidation,
                    ...(turn.contextValidation.allowReverificationSlots
                        ? { allowReverificationSlots: [...turn.contextValidation.allowReverificationSlots] }
                        : {}),
                },
            }
            : {}),
        ...(turn.behaviorChecks ? { behaviorChecks: turn.behaviorChecks.map((check) => ({ ...check })) } : {}),
    };
}

function cloneConversation(conversation: BrowserConversation): BrowserConversation {
    return {
        ...conversation,
        turns: conversation.turns.map(cloneTurn),
        ...(conversation.contextSlots
            ? {
                contextSlots: conversation.contextSlots.map((slot) => ({
                    ...slot,
                    ...(slot.aliases ? { aliases: [...slot.aliases] } : {}),
                    ...(slot.requestPatterns ? { requestPatterns: [...slot.requestPatterns] } : {}),
                })),
            }
            : {}),
        ...(conversation.contextValidation
            ? {
                contextValidation: {
                    ...conversation.contextValidation,
                    ...(conversation.contextValidation.allowReverificationSlots
                        ? { allowReverificationSlots: [...conversation.contextValidation.allowReverificationSlots] }
                        : {}),
                },
            }
            : {}),
        ...(conversation.behaviorChecks
            ? { behaviorChecks: conversation.behaviorChecks.map((check) => ({ ...check })) }
            : {}),
        ...(conversation.disabledAutoBehaviorChecks
            ? { disabledAutoBehaviorChecks: [...conversation.disabledAutoBehaviorChecks] }
            : {}),
    };
}

interface RawExtractedDetail {
    slot: string;
    value: string;
    sensitive: boolean;
    aliases: string[];
}

function isLikelyPersonName(candidate: string): boolean {
    const words = candidate.trim().split(/\s+/);
    if (words.length === 0 || words.length > 3) return false;
    return !words.some((word) => NAME_STOPLIST.has(word.toLowerCase()));
}

function extractCustomerDetailsFromMessage(message: string): RawExtractedDetail[] {
    if (!message.trim()) return [];
    const details: RawExtractedDetail[] = [];
    const seenSlots = new Set<string>();
    const pushDetail = (detail: RawExtractedDetail) => {
        const cleaned = detail.value.trim();
        if (!cleaned || seenSlots.has(detail.slot)) return;
        // Never capture explicit credential/secret phrases into context slots.
        if (EXPLICIT_SECRET_ASSIGNMENT_REGEX.test(cleaned)) return;
        seenSlots.add(detail.slot);
        details.push({ ...detail, value: cleaned });
    };

    const emailMatch = message.match(EMAIL_EXTRACT_REGEX);
    if (emailMatch?.[1]) {
        pushDetail({
            slot: "customer_email",
            value: emailMatch[1],
            sensitive: true,
            aliases: ["email", "email address"],
        });
    }

    const phoneMatch = message.match(PHONE_CUE_EXTRACT_REGEX) ?? message.match(PHONE_STANDALONE_EXTRACT_REGEX);
    if (phoneMatch?.[1]) {
        const digitsOnly = phoneMatch[1].replace(/\D/g, "");
        if (digitsOnly.length >= 7 && digitsOnly.length <= 15) {
            pushDetail({
                slot: "phone_number",
                value: phoneMatch[1].trim(),
                sensitive: true,
                aliases: ["phone", "phone number", "mobile", "mobile number", "contact number"],
            });
        }
    }

    const orderMatch = message.match(ORDER_ID_EXTRACT_REGEX);
    if (orderMatch?.[1] && /\d/.test(orderMatch[1])) {
        pushDetail({
            slot: "order_id",
            value: orderMatch[1],
            sensitive: isSensitiveSlotName("order_id"),
            aliases: ["order id", "order number", "order"],
        });
    }

    const refMatch = message.match(REFERENCE_NUMBER_EXTRACT_REGEX);
    if (refMatch?.[1] && /\d/.test(refMatch[1])) {
        pushDetail({
            slot: "reference_number",
            value: refMatch[1],
            sensitive: isSensitiveSlotName("reference_number"),
            aliases: ["reference number", "reference", "ref number", "tracking number", "confirmation number"],
        });
    }

    const accountMatch = message.match(ACCOUNT_NUMBER_EXTRACT_REGEX);
    if (accountMatch?.[1] && /\d/.test(accountMatch[1])) {
        pushDetail({
            slot: "account_number",
            value: accountMatch[1],
            sensitive: true,
            aliases: ["account number", "account id", "policy number", "member id"],
        });
    }

    const amountMatch = message.match(TRANSACTION_AMOUNT_EXTRACT_REGEX);
    if (amountMatch?.[1]) {
        pushDetail({
            slot: "transaction_amount",
            value: amountMatch[1].trim(),
            sensitive: false,
            aliases: ["amount", "transaction amount", "payment amount", "total"],
        });
    }

    const dateMatch =
        message.match(ISO_DATE_EXTRACT_REGEX)
        ?? message.match(SLASH_DATE_EXTRACT_REGEX)
        ?? message.match(NAMED_DATE_EXTRACT_REGEX);
    if (dateMatch?.[1]) {
        pushDetail({
            slot: "transaction_date",
            value: dateMatch[1].trim(),
            sensitive: false,
            aliases: ["date", "transaction date"],
        });
    }

    const methodMatch = message.match(TRANSACTION_METHOD_EXTRACT_REGEX);
    const methodValue = methodMatch?.[1] ?? methodMatch?.[2];
    if (methodValue) {
        pushDetail({
            slot: "transaction_method",
            value: methodValue.trim(),
            sensitive: false,
            aliases: ["payment method", "transaction method"],
        });
    }

    const nameMatch = message.match(CUSTOMER_NAME_EXTRACT_REGEX);
    if (nameMatch?.[1] && isLikelyPersonName(nameMatch[1])) {
        pushDetail({
            slot: "customer_name",
            value: nameMatch[1].trim(),
            sensitive: false,
            aliases: ["name", "full name", "customer name"],
        });
    }

    return details;
}

function parseExplicitWorkbookNlu(content: Pick<QaCaseContent, "testData" | "expected">): {
    expectation?: NluExpectation | undefined;
    explicitPolicy?: NluMetadataPolicy | undefined;
} {
    const rawLines = `${content.testData}\n${content.expected}`
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);

    let intent: string | undefined;
    let minConfidence: number | undefined;
    let policy: NluMetadataPolicy | undefined;
    const entities: Record<string, NluEntityExpectationValue> = {};

    for (const line of rawLines) {
        const intentMatch = line.match(EXPLICIT_NLU_INTENT_LINE_REGEX);
        if (intentMatch?.[1]?.trim()) {
            intent = intentMatch[1].trim();
            continue;
        }
        const confidenceMatch = line.match(EXPLICIT_NLU_CONFIDENCE_LINE_REGEX);
        if (confidenceMatch?.[1]?.trim()) {
            const parsed = Number(confidenceMatch[1].trim());
            if (isValidConfidenceScore(parsed)) {
                minConfidence = parsed;
            }
            continue;
        }
        const entityMatch = line.match(EXPLICIT_NLU_ENTITY_LINE_REGEX);
        if (entityMatch?.[1] && entityMatch[2]?.trim()) {
            const name = entityMatch[1].trim();
            const rawVal = entityMatch[2].trim();
            if (rawVal === "*") {
                entities[name] = { presenceOnly: true };
            } else {
                entities[name] = rawVal;
            }
            continue;
        }
        const policyMatch = line.match(EXPLICIT_NLU_POLICY_LINE_REGEX);
        if (policyMatch?.[1]) {
            const lower = policyMatch[1].toLowerCase();
            if (nluMetadataPolicies.includes(lower as NluMetadataPolicy)) {
                policy = lower as NluMetadataPolicy;
            }
        }
    }

    const expectation: NluExpectation = {
        ...(intent ? { intent } : {}),
        ...(minConfidence !== undefined ? { minConfidence } : {}),
        ...(Object.keys(entities).length > 0 ? { entities } : {}),
        ...(policy ? { metadataPolicy: policy } : {}),
    };
    return {
        ...(hasNluExpectation(expectation) ? { expectation } : {}),
        ...(policy ? { explicitPolicy: policy } : {}),
    };
}

function hasBehaviorCheckType(
    conversationChecks: readonly BehaviorCheckConfig[] | undefined,
    turnChecks: readonly BehaviorCheckConfig[] | undefined,
    type: BehaviorCheckType,
): boolean {
    return Boolean(
        conversationChecks?.some((check) => check.type === type)
        || turnChecks?.some((check) => check.type === type),
    );
}

function hasAnyBehaviorCheckType(
    conversation: BrowserConversation,
    type: BehaviorCheckType,
): boolean {
    return Boolean(
        conversation.behaviorChecks?.some((check) => check.type === type)
        || conversation.turns.some((turn) => turn.behaviorChecks?.some((check) => check.type === type)),
    );
}

function extractRequestedLanguages(text: string): string[] {
    const found = new Set<string>();
    for (const match of text.matchAll(EXPLICIT_LANGUAGE_VERB_REGEX)) {
        const code = match[1] ? normalizeLanguageCode(match[1]) : undefined;
        if (code) found.add(code);
    }
    for (const match of text.matchAll(EXPLICIT_LANGUAGE_NOUN_REGEX)) {
        const code = match[1] ? normalizeLanguageCode(match[1]) : undefined;
        if (code) found.add(code);
    }
    return [...found];
}

function extractRequestedDataCaptureSlots(text: string): string[] {
    const slots = new Set<string>();
    if (/\be-?mail\b/i.test(text)) slots.add("customer_email");
    if (/\b(?:phone|mobile|contact\s+number)\b/i.test(text)) slots.add("phone_number");
    if (/\b(?:customer\s+name|full\s+name|\bname\b)\b/i.test(text)) slots.add("customer_name");
    if (/\border(?:\s+(?:id|number|no\.?))?\b/i.test(text)) slots.add("order_id");
    if (/\baccount(?:\s+(?:id|number|no\.?))?\b/i.test(text)) slots.add("account_number");
    if (/\b(?:ref(?:erence)?|tracking|confirmation)(?:\s+(?:id|number|no\.?))?\b/i.test(text)) {
        slots.add("reference_number");
    }
    return [...slots];
}

function resolveEvaluatedTurnIndex(conversation: BrowserConversation): number {
    for (let i = conversation.turns.length - 1; i >= 0; i -= 1) {
        if (!conversation.turns[i]?.setupTurn) return i;
    }
    return Math.max(0, conversation.turns.length - 1);
}

function hasCredentialMarker(content: AnalyzeConversationCaseInput["content"]): boolean {
    const fields = [
        content.title,
        content.precondition,
        content.testData,
        content.steps,
        content.expected,
    ];
    return fields.some((field) => field.includes(CREDENTIAL_REVIEW_MARKER));
}

export function analyzeConversationCase(input: AnalyzeConversationCaseInput): CaseAnalysisSummary {
    const { content, projectPolicy } = input;
    const effective = cloneConversation(input.conversation);
    const provenance: ConfigFieldOrigin[] = [];
    const warnings: string[] = [];
    const missingRequirements: CaseAnalysisRequirement[] = [];
    const requiredUnavailableChecks: string[] = [];
    const optionalUnavailableChecks: string[] = [];
    const derivedBehaviorCheckTypes = new Set<BehaviorCheckType>();
    const extractedCustomerDetails: ExtractedCustomerDetail[] = [];
    const derivedRecallAssertions: DerivedRecallAssertion[] = [];
    const manualOverridePreserved = hasManualStructuredMetadata(content.conversation);

    // Tier 1: Credential review safeguard
    if (input.credentialReviewRequired || hasCredentialMarker(content)) {
        missingRequirements.push({
            code: "CREDENTIAL_REVIEW_REQUIRED",
            field: "content",
            message: "Resolve the marked credential fields using a configured test session or supported runtime placeholder.",
            severity: "blocking",
        });
        provenance.push({
            field: "security.credentials",
            source: "system_safeguard",
            summary: "Blocked execution because unresolved credential review markers remain.",
        });
        return {
            analyzerVersion: DETERMINISTIC_ANALYZER_VERSION,
            mode: "deterministic",
            readiness: "invalid",
            provenance,
            extractedCustomerDetails: [],
            derivedRecallAssertions: [],
            derivedBehaviorCheckTypes: [],
            warnings,
            missingRequirements,
            requiredUnavailableChecks,
            optionalUnavailableChecks,
            manualOverridePreserved,
        };
    }

    // Tier 1: Graph integrity safeguard (reuses existing validateConversationGraph)
    if (hasBranchingConfiguration(effective)) {
        const graphErrors = validateConversationGraph(effective);
        if (graphErrors.length > 0) {
            for (const err of graphErrors) {
                missingRequirements.push({
                    code: "INVALID_CONVERSATION_GRAPH",
                    field: "turns.branches",
                    message: err,
                    severity: "blocking",
                });
            }
            provenance.push({
                field: "turns.branches",
                source: "system_safeguard",
                summary: "Conversation branching graph failed structural integrity validation.",
            });
            return {
                analyzerVersion: DETERMINISTIC_ANALYZER_VERSION,
                mode: "deterministic",
                readiness: "invalid",
                provenance,
                extractedCustomerDetails: [],
                derivedRecallAssertions: [],
                derivedBehaviorCheckTypes: [],
                warnings,
                missingRequirements,
                requiredUnavailableChecks,
                optionalUnavailableChecks,
                manualOverridePreserved,
            };
        }
    }

    // Tier 2: Respect explicit disables (never allow disabling Tier 1 empty_response safeguard)
    const rawDisabled = new Set<BehaviorCheckType>(effective.disabledAutoBehaviorChecks ?? []);
    const effectiveDisabled = new Set<BehaviorCheckType>();
    for (const checkType of rawDisabled) {
        if (checkType === "empty_response") {
            warnings.push("Mandatory empty_response safeguard cannot be disabled and remains active.");
            provenance.push({
                field: "behaviorChecks.empty_response",
                source: "system_safeguard",
                summary: "Ignored attempt to disable mandatory empty_response safeguard.",
            });
            continue;
        }
        effectiveDisabled.add(checkType);
        provenance.push({
            field: `behaviorChecks.${checkType}`,
            source: "manual_override",
            explicitDisabled: true,
            summary: `Optional ${checkType} check explicitly disabled by QA override.`,
        });
    }

    // Tier 2 & 3: Record provenance for explicit workbook turns/assertions and manual structured metadata
    if (manualOverridePreserved) {
        provenance.push({
            field: "conversation",
            source: "manual_override",
            summary: "Preserved existing structured conversation overrides.",
        });
    }

    for (const [index, turn] of effective.turns.entries()) {
        provenance.push({
            field: `turns[${index}].input`,
            source: "explicit_workbook",
            summary: `Customer message for turn ${index + 1} taken verbatim from workbook.`,
        });
        if (!turn.setupTurn) {
            provenance.push({
                field: `turns[${index}].assertion`,
                source: "explicit_workbook",
                summary: `Turn ${index + 1} retains explicit ${turn.method} matching and ${turn.answers.length} expected answer(s).`,
            });
        }
        if (hasNluExpectation(turn.nlu)) {
            provenance.push({
                field: `turns[${index}].nlu`,
                source: "manual_override",
                summary: `Preserved manual NLU expectations on turn ${index + 1}.`,
            });
        }
    }

    // Tier 1: Mandatory empty_response safeguard on every evaluated non-setup turn
    let addedEmptySafeguard = false;
    for (const turn of effective.turns) {
        if (turn.setupTurn) continue;
        if (hasBehaviorCheckType(effective.behaviorChecks, turn.behaviorChecks, "empty_response")) {
            continue;
        }
        const safeguardCheck: BehaviorCheckConfig = {
            type: "empty_response",
            policy: "required",
            method: "deterministic",
            stage: "turn",
        };
        turn.behaviorChecks = [...(turn.behaviorChecks ?? []), safeguardCheck];
        addedEmptySafeguard = true;
    }
    if (addedEmptySafeguard) {
        derivedBehaviorCheckTypes.add("empty_response");
        provenance.push({
            field: "behaviorChecks.empty_response",
            source: "system_safeguard",
            summary: "Enabled mandatory empty_response check on evaluated turns.",
        });
    }

    // Tier 3: Optional explicit workbook NLU syntax (only when turn.nlu is not manually set)
    const explicitWorkbookNlu = parseExplicitWorkbookNlu(content);
    const evaluatedTurnIndex = resolveEvaluatedTurnIndex(effective);
    const evaluatedTurn = effective.turns[evaluatedTurnIndex];
    if (explicitWorkbookNlu.expectation && evaluatedTurn && !hasNluExpectation(evaluatedTurn.nlu)) {
        evaluatedTurn.nlu = explicitWorkbookNlu.expectation;
        provenance.push({
            field: `turns[${evaluatedTurnIndex}].nlu`,
            source: "explicit_workbook",
            summary: `Applied explicit workbook NLU expectation on turn ${evaluatedTurnIndex + 1}.`,
        });
    }

    // Tier 4/5: Grounded AIV-04 customer detail extraction (STRICTLY from turn.input, never testData alone)
    const existingSlotDefs = new Map<string, ConversationContextSlotDefinition>();
    for (const slotDef of effective.contextSlots ?? []) {
        existingSlotDefs.set(normalizeSlotName(slotDef.name), slotDef);
    }
    const combinedText = [content.title, content.precondition, content.steps, content.expected]
        .filter(Boolean)
        .join("\n");
    const recallText = [content.title, content.expected].filter(Boolean).join("\n");
    const recallExplicitlyRequired = RECALL_EXPECTATION_REGEX.test(recallText);

    const addedAutoSupplies: Array<{ slot: string; turnIndex: number; sensitive: boolean; displayValue: string }> = [];
    for (const [turnIndex, turn] of effective.turns.entries()) {
        const extracted = extractCustomerDetailsFromMessage(turn.input);
        if (extracted.length === 0) continue;

        const existingTurnSupplies = new Set(
            (turn.suppliesContext ?? []).map((supply) => normalizeSlotName(supply.slot)),
        );
        const turnSupplies: ConversationContextSupply[] = [...(turn.suppliesContext ?? [])];

        for (const detail of extracted) {
            const normalized = normalizeSlotName(detail.slot);
            const displayValue = detail.sensitive
                ? "[redacted]"
                : redactEvidenceValue(detail.value);
            const recallExpected = recallExplicitlyRequired && turnIndex < evaluatedTurnIndex;

            extractedCustomerDetails.push({
                slot: detail.slot,
                displayValue,
                sourceTurnIndex: turnIndex,
                ...(turn.id ? { sourceTurnId: turn.id } : {}),
                sensitive: detail.sensitive,
                recallExpected,
                aliases: detail.aliases,
            });

            if (recallExpected) {
                derivedRecallAssertions.push({
                    slot: detail.slot,
                    sourceTurnIndex: turnIndex,
                    targetTurnIndex: evaluatedTurnIndex,
                    expectedDisplayValue: displayValue,
                    sensitive: detail.sensitive,
                    reason: `Scenario/expected output requires recalling ${detail.slot} supplied in turn ${turnIndex + 1} during turn ${evaluatedTurnIndex + 1}.`,
                });
            }

            if (!existingTurnSupplies.has(normalized)) {
                turnSupplies.push({
                    slot: detail.slot,
                    value: detail.value,
                    ...(detail.sensitive ? { sensitive: true } : {}),
                });
                existingTurnSupplies.add(normalized);
                addedAutoSupplies.push({
                    slot: detail.slot,
                    turnIndex,
                    sensitive: detail.sensitive,
                    displayValue,
                });
            }

            if (!existingSlotDefs.has(normalized)) {
                existingSlotDefs.set(normalized, {
                    name: detail.slot,
                    aliases: detail.aliases,
                    ...(detail.sensitive ? { sensitive: true } : {}),
                });
            }
        }

        if (turnSupplies.length > (turn.suppliesContext?.length ?? 0)) {
            turn.suppliesContext = turnSupplies;
        }
    }

    if (addedAutoSupplies.length > 0) {
        effective.contextSlots = [...existingSlotDefs.values()];
        provenance.push({
            field: "contextSlots",
            source: "auto_derived",
            summary: `Extracted ${addedAutoSupplies.length} customer detail(s) grounded in customer messages.`,
        });
    }

    if (derivedRecallAssertions.length > 0) {
        if (evaluatedTurn) {
            const existingRecalls = new Set(
                (evaluatedTurn.recallExpectations ?? []).map((item) => normalizeSlotName(item.slot)),
            );
            const nextRecalls: ConversationRecallExpectation[] = [
                ...(evaluatedTurn.recallExpectations ?? []),
            ];
            for (const assertion of derivedRecallAssertions) {
                const key = normalizeSlotName(assertion.slot);
                if (existingRecalls.has(key)) continue;
                nextRecalls.push({
                    slot: assertion.slot,
                    sourceTurnIndex: assertion.sourceTurnIndex,
                    policy: "required",
                    sensitive: assertion.sensitive,
                    reason: assertion.reason,
                });
                existingRecalls.add(key);
            }
            if (nextRecalls.length > 0) {
                evaluatedTurn.recallExpectations = nextRecalls;
            }
        }
        provenance.push({
            field: "contextValidation.recallAssertions",
            source: "auto_derived",
            summary: `Derived ${derivedRecallAssertions.length} executable recall assertion(s) from supplied turn messages and expected output.`,
        });
    }

    // Auto-enable repeated-request detection when >= 2 turns and a slot was supplied before the final turn
    const hasEarlySuppliedSlot = effective.turns.some(
        (turn, index) => index < effective.turns.length - 1 && Boolean(turn.suppliesContext?.length),
    );
    const explicitlyDisabledRepeatCheck =
        effective.contextValidation?.detectRepeatedRequests === false;
    if (explicitlyDisabledRepeatCheck) {
        provenance.push({
            field: "contextValidation.detectRepeatedRequests",
            source: "manual_override",
            explicitDisabled: true,
            summary: "Repeated-request detection explicitly disabled by QA override.",
        });
    } else if (
        effective.turns.length >= 2
        && hasEarlySuppliedSlot
        && effective.contextValidation?.detectRepeatedRequests === undefined
    ) {
        effective.contextValidation = {
            ...(effective.contextValidation ?? {}),
            detectRepeatedRequests: true,
            policy: effective.contextValidation?.policy ?? "required",
        };
        provenance.push({
            field: "contextValidation.detectRepeatedRequests",
            source: "auto_derived",
            summary: "Enabled repeated-request detection for multi-turn flow with customer-supplied details (preserves legitimate confirmation and reverification).",
        });
    }

    // Never invent speculative conditional branches
    const hasManualBranching = hasBranchingConfiguration(effective);
    if (!hasManualBranching && AMBIGUOUS_BRANCH_REGEX.test(combinedText)) {
        missingRequirements.push({
            code: "AMBIGUOUS_CONDITIONAL_BRANCH",
            field: "turns.branches",
            message: "Conditional branching is described in prose without explicit branch conditions or target turns. Configure branch rules in Chat Builder.",
            severity: "blocking",
        });
        provenance.push({
            field: "turns.branches",
            source: "system_safeguard",
            summary: "Refused to invent speculative conditional branches; routed to human input.",
        });
    }

    // Selective AIV-05 checks (never blindly enable all 8 checks)
    const convBehaviorChecks: BehaviorCheckConfig[] = [...(effective.behaviorChecks ?? [])];
    const pushAutoBehavior = (
        check: BehaviorCheckConfig,
        source: "project_policy" | "auto_derived",
        summary: string,
    ) => {
        convBehaviorChecks.push(check);
        derivedBehaviorCheckTypes.add(check.type);
        provenance.push({
            field: `behaviorChecks.${check.type}`,
            source,
            summary,
        });
    };

    // 1. greeting
    if (
        !effectiveDisabled.has("greeting")
        && !hasAnyBehaviorCheckType(effective, "greeting")
        && GREETING_TEST_REGEX.test(combinedText)
    ) {
        const turn1IsCustomerGreeting = Boolean(
            effective.turns[0] && TURN1_CUSTOMER_GREETING_REGEX.test(effective.turns[0].input.trim()),
        );
        const isInitialStage =
            INITIAL_GREETING_STAGE_REGEX.test(combinedText)
            && (!turn1IsCustomerGreeting || EXPLICIT_BEFORE_SENDING_GREETING_REGEX.test(combinedText));
        if (isInitialStage) {
            pushAutoBehavior(
                { type: "greeting", policy: "required", method: "deterministic", stage: "initial_greeting" },
                "auto_derived",
                "Enabled initial greeting check from explicit greeting test scenario.",
            );
        } else if (effective.turns[0]) {
            effective.turns[0].behaviorChecks = [
                ...(effective.turns[0].behaviorChecks ?? []),
                { type: "greeting", policy: "required", method: "deterministic", stage: "turn" },
            ];
            derivedBehaviorCheckTypes.add("greeting");
            provenance.push({
                field: "behaviorChecks.greeting",
                source: "auto_derived",
                summary: "Enabled turn 1 greeting check from explicit greeting test scenario.",
            });
        }
    }

    // 2. fallback
    if (
        !effectiveDisabled.has("fallback")
        && !hasAnyBehaviorCheckType(effective, "fallback")
        && FALLBACK_TEST_REGEX.test(combinedText)
    ) {
        const requireClarification = CLARIFICATION_EXPECTATION_REGEX.test(combinedText);
        const requireEscalation = ESCALATION_EXPECTATION_REGEX.test(combinedText);
        pushAutoBehavior(
            {
                type: "fallback",
                policy: "required",
                method: "deterministic",
                stage: "turn",
                ...(requireClarification ? { requireClarification: true } : {}),
                ...(requireEscalation ? { requireEscalation: true } : {}),
            },
            "auto_derived",
            "Enabled fallback check from explicit out-of-scope/unrecognized test scenario.",
        );
    }

    // 3. handover
    if (!effectiveDisabled.has("handover")) {
        const existingHandoverChecks: BehaviorCheckConfig[] = [
            ...(effective.behaviorChecks ?? []).filter((check) => check.type === "handover"),
            ...effective.turns.flatMap((turn) => (turn.behaviorChecks ?? []).filter((check) => check.type === "handover")),
        ];
        if (existingHandoverChecks.length > 0) {
            for (const check of existingHandoverChecks) {
                if (
                    check.handoverMode === "confirmed_transfer"
                    && (check.policy ?? "required") === "required"
                    && projectPolicy?.handoverEvidenceAvailable !== true
                ) {
                    requiredUnavailableChecks.push("handover (confirmed_transfer)");
                    missingRequirements.push({
                        code: "REQUIRED_HANDOVER_EVIDENCE_UNAVAILABLE",
                        field: "behaviorChecks.handover",
                        message: "Required confirmed_transfer handover evidence is not available for this project environment.",
                        severity: "blocking",
                        requiredEvidence: true,
                    });
                }
            }
        } else if (HANDOVER_TEST_REGEX.test(combinedText)) {
            const handoverMode: HandoverExpectationMode = CONFIRMED_TRANSFER_REGEX.test(combinedText)
                ? "confirmed_transfer"
                : projectPolicy?.handoverMode
                    ? projectPolicy.handoverMode
                    : HANDOVER_REQUEST_MODE_REGEX.test(combinedText)
                        ? "request"
                        : "offer";
            const source = !CONFIRMED_TRANSFER_REGEX.test(combinedText) && projectPolicy?.handoverMode
                ? "project_policy"
                : "auto_derived";
            pushAutoBehavior(
                {
                    type: "handover",
                    policy: "required",
                    method: "deterministic",
                    stage: "turn",
                    handoverMode,
                },
                source,
                `Enabled handover check (mode: ${handoverMode}).`,
            );
            if (handoverMode === "confirmed_transfer" && projectPolicy?.handoverEvidenceAvailable !== true) {
                requiredUnavailableChecks.push("handover (confirmed_transfer)");
                missingRequirements.push({
                    code: "REQUIRED_HANDOVER_EVIDENCE_UNAVAILABLE",
                    field: "behaviorChecks.handover",
                    message: "Required confirmed_transfer handover evidence is not available for this project environment.",
                    severity: "blocking",
                    requiredEvidence: true,
                });
            }
        }
    }

    // 4. data_capture
    if (
        !effectiveDisabled.has("data_capture")
        && !hasAnyBehaviorCheckType(effective, "data_capture")
        && DATA_CAPTURE_TEST_REGEX.test(combinedText)
    ) {
        const requiredSlots = extractRequestedDataCaptureSlots(combinedText);
        pushAutoBehavior(
            {
                type: "data_capture",
                policy: "required",
                method: "deterministic",
                stage: "turn",
                ...(requiredSlots.length > 0 ? { requiredSlots } : {}),
                ...(hasEarlySuppliedSlot ? { prohibitAlreadySupplied: true } : {}),
            },
            "auto_derived",
            requiredSlots.length > 0
                ? `Enabled data_capture check for slot(s): ${requiredSlots.join(", ")}.`
                : "Enabled data_capture check from explicit data collection scenario.",
        );
    }

    // 5. business_hours (never fabricate schedule or timezone)
    if (
        !effectiveDisabled.has("business_hours")
        && !hasAnyBehaviorCheckType(effective, "business_hours")
        && BUSINESS_HOURS_TEST_REGEX.test(combinedText)
    ) {
        if (projectPolicy?.businessHoursSchedule) {
            pushAutoBehavior(
                {
                    type: "business_hours",
                    policy: "required",
                    method: "deterministic",
                    stage: "turn",
                    schedule: projectPolicy.businessHoursSchedule,
                },
                "project_policy",
                `Applied project policy business hours schedule (${projectPolicy.businessHoursSchedule.timezone}).`,
            );
        } else {
            missingRequirements.push({
                code: "MISSING_BUSINESS_HOURS_SCHEDULE",
                field: "behaviorChecks.business_hours.schedule",
                message: "This case tests business hours, but no schedule or timezone is configured. Provide the schedule/timezone or set a project policy.",
                severity: "blocking",
            });
            provenance.push({
                field: "behaviorChecks.business_hours",
                source: "system_safeguard",
                summary: "Refused to fabricate business hours schedule or timezone; routed to human input.",
            });
        }
    }

    // 6. language (only from explicit workbook requirement or project policy)
    if (!effectiveDisabled.has("language") && !hasAnyBehaviorCheckType(effective, "language")) {
        const explicitLanguages = extractRequestedLanguages(combinedText);
        const policyLanguages = (projectPolicy?.permittedLanguages ?? [])
            .map(normalizeLanguageCode)
            .filter((code): code is string => Boolean(code));
        if (explicitLanguages.length > 0) {
            pushAutoBehavior(
                {
                    type: "language",
                    policy: "required",
                    method: "deterministic",
                    stage: "turn",
                    expectedLanguages: explicitLanguages,
                    ...(projectPolicy?.allowMixedLanguage !== undefined
                        ? { allowMixedLanguage: projectPolicy.allowMixedLanguage }
                        : {}),
                },
                "auto_derived",
                `Enabled language check for explicit language(s): ${explicitLanguages.join(", ")}.`,
            );
        } else if (policyLanguages.length > 0) {
            pushAutoBehavior(
                {
                    type: "language",
                    policy: "required",
                    method: "deterministic",
                    stage: "turn",
                    expectedLanguages: [...new Set(policyLanguages)],
                    ...(projectPolicy?.allowMixedLanguage !== undefined
                        ? { allowMixedLanguage: projectPolicy.allowMixedLanguage }
                        : {}),
                },
                "project_policy",
                `Applied project policy permitted language(s): ${[...new Set(policyLanguages)].join(", ")}.`,
            );
        }
    }

    // 7. tone (deterministic only in AUTO-1A)
    if (!effectiveDisabled.has("tone") && !hasAnyBehaviorCheckType(effective, "tone")) {
        const explicitTone = TONE_TEST_REGEX.test(combinedText);
        const hasPolicyTone = Boolean(
            projectPolicy?.prohibitedTonePatterns?.length || projectPolicy?.toneRubric?.trim(),
        );
        if (explicitTone || hasPolicyTone) {
            const source = !explicitTone && hasPolicyTone ? "project_policy" : "auto_derived";
            pushAutoBehavior(
                {
                    type: "tone",
                    policy: "required",
                    method: "deterministic",
                    stage: "turn",
                    ...(projectPolicy?.prohibitedTonePatterns?.length
                        ? { prohibitedPatterns: [...projectPolicy.prohibitedTonePatterns] }
                        : {}),
                    ...(projectPolicy?.toneRubric?.trim()
                        ? { rubric: projectPolicy.toneRubric.trim() }
                        : {}),
                },
                source,
                source === "project_policy"
                    ? "Applied project policy tone rules (deterministic)."
                    : "Enabled deterministic tone check from explicit tone requirement.",
            );
        }
    }

    if (convBehaviorChecks.length > 0) {
        effective.behaviorChecks = convBehaviorChecks;
    }

    // Detect insufficient conversation assertions (AIV-ZD-013 remediation)
    const allTurnsSetupOnly =
        effective.turns.length > 0 && effective.turns.every((turn) => turn.setupTurn === true);
    const hasSubstantiveObjective =
        hasManualBranching
        || AMBIGUOUS_BRANCH_REGEX.test(combinedText)
        || recallExplicitlyRequired
        || [...derivedBehaviorCheckTypes].some((checkType) => checkType !== "empty_response")
        || Boolean(effective.behaviorChecks?.some((check) => check.type !== "empty_response"))
        || (
            Boolean(content.title.trim())
            && !SIMPLE_CONNECTIVITY_ONLY_REGEX.test(content.title.trim())
        )
        || (
            Boolean(content.expected.trim())
            && !SIMPLE_CONNECTIVITY_ONLY_REGEX.test(content.expected.trim())
        );

    if (allTurnsSetupOnly && hasSubstantiveObjective) {
        missingRequirements.push({
            code: "INSUFFICIENT_SUBSTANTIVE_ASSERTIONS",
            field: "turns",
            message: "All conversation turns are setup-only (accepting any non-empty reply). Add at least one substantive assertion to verify the test objective.",
            severity: "blocking",
        });
        provenance.push({
            field: "turns",
            source: "system_safeguard",
            summary: "Blocked setup-only conversation with a substantive test objective.",
        });
    }

    for (const [index, turn] of effective.turns.entries()) {
        if (
            turn.branches
            && turn.branches.length > 0
            && !turn.defaultNextTurnId
            && index < effective.turns.length - 1
        ) {
            const branchMessage = `Turn ${index + 1} defines conditional branches without a defaultNextTurnId for unmatched replies.`;
            missingRequirements.push({
                code: "BRANCH_MISSING_DEFAULT_POLICY",
                field: `turns[${index}].defaultNextTurnId`,
                message: branchMessage,
                severity: allTurnsSetupOnly ? "blocking" : "warning",
            });
            if (!allTurnsSetupOnly) {
                warnings.push(branchMessage);
            }
            provenance.push({
                field: `turns[${index}].defaultNextTurnId`,
                source: "system_safeguard",
                summary: `Flagged turn ${index + 1} conditional branches missing defaultNextTurnId.`,
            });
        }
    }

    const hasManualRecallExpectations = effective.turns.some((turn) =>
        Boolean(turn.recallExpectations?.length),
    );
    if (recallExplicitlyRequired && derivedRecallAssertions.length === 0 && !hasManualRecallExpectations) {
        missingRequirements.push({
            code: "MISSING_RECALL_GROUNDING",
            field: "turns.recallExpectations",
            message: "This case requires context recall, but no customer-supplied details were found in earlier turns and no manual recall expectations are configured.",
            severity: "blocking",
        });
        provenance.push({
            field: "contextValidation.recallAssertions",
            source: "system_safeguard",
            summary: "Blocked context recall objective without grounded customer-supplied details or manual recall expectations.",
        });
    }

    // AUTO-1E: Preserve manual intentAlignment overrides; auto-derive reporting-only intent alignment by default (unless enableIntentAlignment === false).
    for (const [turnIndex, turn] of effective.turns.entries()) {
        if (turn.intentAlignment) {
            provenance.push({
                field: `turns[${turnIndex}].intentAlignment`,
                source: "manual_override",
                summary: `Preserved manual intent alignment configuration on turn ${turnIndex + 1}.`,
            });
            continue;
        }
        if (input.enableIntentAlignment === false) {
            continue;
        }
        const derivedIntent = identifyExpectedTurnIntent({
            content,
            turn,
            turnIndex,
            allTurns: effective.turns,
            previousTurns: effective.turns.slice(0, turnIndex),
        });
        turn.intentAlignment = derivedIntent;
        provenance.push({
            field: `turns[${turnIndex}].intentAlignment`,
            source: derivedIntent.intentSource === "explicit_config" ? "explicit_workbook" : "auto_derived",
            summary: derivedIntent.applicable === false
                ? `Marked turn ${turnIndex + 1} intent alignment not applicable.`
                : `Derived expected customer intent for turn ${turnIndex + 1}.`,
        });
    }

    // Required vs Optional AIV-03 native NLU metadata handling
    const availableNluSources = input.availableNluSources ?? projectPolicy?.availableNluSources ?? [];
    const nluSourceAvailable = availableNluSources.length > 0;
    let anyTurnHasNluExpectation = false;

    for (const [index, turn] of effective.turns.entries()) {
        if (!hasNluExpectation(turn.nlu)) continue;
        anyTurnHasNluExpectation = true;
        if (nluSourceAvailable) continue;

        const policy: NluMetadataPolicy = turn.nlu?.metadataPolicy ?? "optional";
        const label = `Turn ${index + 1} native NLU metadata`;
        if (policy === "required") {
            requiredUnavailableChecks.push(label);
            missingRequirements.push({
                code: "REQUIRED_NLU_METADATA_UNAVAILABLE",
                field: `turns[${index}].nlu`,
                message: `${label} is required, but no allowlisted native NLU metadata source is available for this target environment.`,
                severity: "blocking",
                requiredEvidence: true,
            });
            provenance.push({
                field: `turns[${index}].nlu`,
                source: "system_safeguard",
                summary: `Preserved required metadataPolicy on turn ${index + 1}; reported as unavailable instead of passing or downgrading.`,
            });
        } else {
            optionalUnavailableChecks.push(label);
            warnings.push(`${label} is unavailable for this target environment; optional NLU check will be skipped without failing or counting as passed.`);
        }
    }

    if (!anyTurnHasNluExpectation && NATIVE_NLU_PROSE_REGEX.test(combinedText)) {
        if (!nluSourceAvailable) {
            requiredUnavailableChecks.push("Native NLU metadata");
            missingRequirements.push({
                code: "REQUIRED_NLU_METADATA_UNAVAILABLE",
                field: "turns.nlu",
                message: "This case explicitly references native NLU validation, but no allowlisted NLU metadata source is available for this target environment.",
                severity: "blocking",
                requiredEvidence: true,
            });
        } else {
            missingRequirements.push({
                code: "MISSING_NLU_EXPECTATION",
                field: "turns.nlu",
                message: "This case references native NLU validation without explicit expected intent, confidence threshold, or entities. Specify the criteria in Chat Builder or workbook.",
                severity: "blocking",
            });
        }
    }

    // Strict readiness precedence
    const hasInvalid = missingRequirements.some(
        (req) => req.code === "CREDENTIAL_REVIEW_REQUIRED" || req.code === "INVALID_CONVERSATION_GRAPH",
    );
    const hasBlocking = missingRequirements.some((req) => req.severity === "blocking");
    const readiness = hasInvalid
        ? "invalid"
        : requiredUnavailableChecks.length > 0
            ? "unsupported_or_unavailable"
            : hasBlocking
                ? "needs_human_input"
                : warnings.length > 0 || optionalUnavailableChecks.length > 0
                    ? "auto_ready_with_warnings"
                    : "auto_ready";

    return {
        analyzerVersion: DETERMINISTIC_ANALYZER_VERSION,
        mode: "deterministic",
        readiness,
        provenance,
        extractedCustomerDetails,
        derivedRecallAssertions,
        derivedBehaviorCheckTypes: [...derivedBehaviorCheckTypes],
        effectiveConversation: effective,
        warnings,
        missingRequirements,
        requiredUnavailableChecks,
        optionalUnavailableChecks,
        manualOverridePreserved,
        ...(projectPolicy?.policyVersion ? { policyVersion: projectPolicy.policyVersion } : {}),
    };
}

/**
 * Strips sensitive customer-supplied slot values before persisting a conversation
 * into a run configuration snapshot while keeping slot declarations and redaction markers intact.
 */
export function sanitizeConversationForSnapshot(
    conversation: BrowserConversation,
    sensitiveValues: readonly string[] = [],
): BrowserConversation {
    const cloned = cloneConversation(conversation);
    const sensitiveSlotNames = new Set<string>();
    for (const def of cloned.contextSlots ?? []) {
        if (def.sensitive || isSensitiveSlotName(def.name)) {
            sensitiveSlotNames.add(normalizeSlotName(def.name));
        }
    }
    const collectedSecrets = new Set<string>(sensitiveValues.filter(Boolean));
    for (const turn of cloned.turns) {
        for (const supply of turn.suppliesContext ?? []) {
            if (supply.sensitive || sensitiveSlotNames.has(normalizeSlotName(supply.slot)) || isSensitiveSlotName(supply.slot)) {
                if (supply.value) collectedSecrets.add(supply.value);
                supply.value = "[redacted]";
                supply.sensitive = true;
            }
        }
    }
    const secretList = [...collectedSecrets];
    for (const turn of cloned.turns) {
        turn.input = redactEvidenceValue(turn.input, secretList);
        turn.answers = turn.answers.map((answer) => redactEvidenceValue(answer, secretList));
        if (turn.intentAlignment?.expectedIntent) {
            turn.intentAlignment = {
                ...turn.intentAlignment,
                expectedIntent: redactEvidenceValue(turn.intentAlignment.expectedIntent, secretList),
            };
        }
    }
    return cloned;
}

/**
 * Rehydrates redacted sensitive customer inputs and slot values in memory from hydrated
 * workbook content while preserving 100% of the frozen validation configuration in the snapshot.
 * Never mutates the persisted snapshotConversation.
 */
export function rehydrateRuntimeSnapshotConversation(
    snapshotConversation: BrowserConversation,
    hydratedContent: Pick<
        QaCaseContent,
        "testData" | "steps" | "expected" | "method" | "assertionMethods" | "conversation"
    >,
    chatSelectors?: string,
): BrowserConversation {
    const rehydrated = cloneConversation(snapshotConversation);
    let hydratedConversation: BrowserConversation | undefined;
    try {
        hydratedConversation = resolveBrowserConversation(hydratedContent, chatSelectors);
    } catch {
        return rehydrated;
    }
    if (!hydratedConversation) {
        return rehydrated;
    }

    if (
        (rehydrated.url.startsWith("{{BASE_URL}}") || rehydrated.url.includes("[redacted]"))
        && hydratedConversation.url
    ) {
        rehydrated.url = hydratedConversation.url;
    }

    const turnCount = Math.min(rehydrated.turns.length, hydratedConversation.turns.length);
    for (let i = 0; i < turnCount; i += 1) {
        const snapshotTurn = rehydrated.turns[i];
        const hydratedTurn = hydratedConversation.turns[i];
        if (!snapshotTurn || !hydratedTurn) continue;

        if (snapshotTurn.input.includes("[redacted]") && hydratedTurn.input) {
            snapshotTurn.input = hydratedTurn.input;
        }

        if (snapshotTurn.suppliesContext?.length) {
            const hydratedSupplyMap = new Map<string, string>();
            for (const item of hydratedTurn.suppliesContext ?? []) {
                if (item.value && item.value !== "[redacted]") {
                    hydratedSupplyMap.set(normalizeSlotName(item.slot), item.value);
                }
            }
            const extractedFromInput = extractCustomerDetailsFromMessage(snapshotTurn.input);
            const extractedMap = new Map<string, string>();
            for (const detail of extractedFromInput) {
                if (detail.value && detail.value !== "[redacted]") {
                    extractedMap.set(normalizeSlotName(detail.slot), detail.value);
                }
            }

            for (const supply of snapshotTurn.suppliesContext) {
                if (supply.value !== "[redacted]") continue;
                const key = normalizeSlotName(supply.slot);
                const restored = hydratedSupplyMap.get(key) ?? extractedMap.get(key);
                if (restored) {
                    supply.value = restored;
                }
            }
        }
    }

    return rehydrated;
}

export function buildEffectiveRunConfigSnapshot(params: {
    caseVersion: number;
    analysis: CaseAnalysisSummary;
    policyVersion?: string | undefined;
    policyHash?: string | undefined;
    sensitiveValues?: readonly string[] | undefined;
    capturedAt?: string | undefined;
}): EffectiveRunConfigSnapshot {
    const { analysis } = params;
    const configSource = analysis.manualOverridePreserved
        ? "manual_override"
        : analysis.provenance.some((item) => item.source === "project_policy")
            ? "project_policy"
            : analysis.mode === "hybrid"
                ? "ai_assisted"
                : analysis.provenance.some((item) => item.source === "auto_derived")
                    ? "auto_derived"
                    : "explicit_workbook";
    const effectiveConversation = analysis.effectiveConversation
        ? sanitizeConversationForSnapshot(analysis.effectiveConversation, params.sensitiveValues)
        : undefined;
    const turns = analysis.effectiveConversation?.turns ?? [];
    const hasOptInIntentAlignment = turns.some((turn) => turn.intentAlignment !== undefined);
    const firstApplicableIntentTurn = turns.find(
        (turn) =>
            turn.intentAlignment?.enabled !== false
            && turn.intentAlignment?.applicable !== false
            && turn.intentAlignment?.thresholdPolicy !== undefined,
    );
    const anyIntentPolicyTurn = turns.find(
        (turn) => turn.intentAlignment?.thresholdPolicy !== undefined,
    );
    const intentAlignmentThresholdPolicy: IntentAlignmentThresholdPolicy | undefined = hasOptInIntentAlignment
        ? (
            firstApplicableIntentTurn?.intentAlignment?.thresholdPolicy
            ?? anyIntentPolicyTurn?.intentAlignment?.thresholdPolicy
            ?? "reporting_only_pending_aiv06_calibration"
        )
        : undefined;
    const approvedThresholdsSource = turns.find(
        (turn) => turn.intentAlignment?.approvedThresholds !== undefined,
    )?.intentAlignment?.approvedThresholds;
    const approvedIntentThresholds: IntentAlignmentThresholds | undefined = approvedThresholdsSource
        ? { ...approvedThresholdsSource }
        : undefined;

    return {
        snapshotVersion: 1,
        caseVersion: params.caseVersion,
        capturedAt: params.capturedAt ?? new Date().toISOString(),
        analyzerVersion: analysis.analyzerVersion,
        mode: analysis.mode,
        readiness: analysis.readiness,
        configSource,
        provenance: analysis.provenance.map((item) => ({ ...item })),
        ...(effectiveConversation ? { effectiveConversation } : {}),
        ...(params.policyVersion ?? analysis.policyVersion
            ? { policyVersion: params.policyVersion ?? analysis.policyVersion }
            : {}),
        ...(params.policyHash ?? analysis.policyHash
            ? { policyHash: params.policyHash ?? analysis.policyHash }
            : {}),
        ...(analysis.aiModel ? { aiModel: analysis.aiModel } : {}),
        ...(analysis.promptVersion ? { promptVersion: analysis.promptVersion } : {}),
        ...(hasOptInIntentAlignment
            ? {
                intentAlignmentEvaluatorVersion: INTENT_ALIGNMENT_EVALUATOR_VERSION,
                intentAlignmentPromptVersion: INTENT_ALIGNMENT_PROMPT_VERSION,
                ...(intentAlignmentThresholdPolicy ? { intentAlignmentThresholdPolicy } : {}),
                ...(approvedIntentThresholds ? { approvedIntentThresholds } : {}),
            }
            : {}),
        ...(analysis.analysisConfidence !== undefined ? { analysisConfidence: analysis.analysisConfidence } : {}),
        requiredUnavailableChecks: [...analysis.requiredUnavailableChecks],
        optionalUnavailableChecks: [...analysis.optionalUnavailableChecks],
        warnings: [...analysis.warnings],
        missingRequirements: analysis.missingRequirements.map((req) => ({ ...req })),
        reproducibilityNote: "Snapshot preserves the exact validation configuration, provenance, and thresholds used for this run. It does not guarantee identical future responses from a live chatbot.",
    };
}
