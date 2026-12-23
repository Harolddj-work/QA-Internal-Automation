import { runInNewContext } from "node:vm";
import {
    behaviorDaysOfWeek,
    type BehaviorCheckConfig,
    type BehaviorCheckPolicy,
    type BehaviorCheckStatus,
    type BehaviorDayOfWeek,
    type BehaviorValidationMethod,
    type BrowserConversation,
    type BusinessHoursScheduleConfig,
    type HandoverPlatformEvidence,
    type MatchingMethod,
} from "./contracts.ts";
import {
    evaluateMatchDetailed,
    type SemanticEvaluationResult,
    type SemanticEvaluator,
} from "./matching.ts";
import {
    evaluateRepeatedDataRequests,
    isSensitiveSlotName,
    type ConversationContextLedger,
} from "../execution/conversation-context.ts";
import { redactEvidenceValue } from "../execution/evidence.ts";
import type {
    BehaviorCheckOutcome,
    BehaviorValidationResult,
} from "../execution/results.ts";

const MAX_FIELD_LENGTH = 240;
const REGEX_TIMEOUT_MS = 30;
const MAX_REGEX_PATTERN_LENGTH = 300;
const MAX_REGEX_TEXT_LENGTH = 8000;

const SOLICITATION_CUE_REGEX =
    /\b(?:please\s+(?:provide|share|enter|tell\s+me|give\s+me|send|specify|type|confirm\s+by\s+entering|re-?enter|re-?provide)|(?:can|could|would)\s+you\s+(?:please\s+)?(?:provide|share|give(?:\s+me)?|enter|send|specify|tell\s+me|re-?enter|re-?provide)|may\s+i\s+(?:have|get|know)|what\s+is\s+your|what'?s\s+your|need\s+your|kindly\s+(?:provide|share|enter|send)|re-?enter\s+your|enter\s+your|provide\s+your|share\s+your)\b/i;

const GREETING_CUE_REGEX =
    /\b(?:hello|hi|hey|greetings|welcome|good\s+(?:morning|afternoon|evening)|how\s+can\s+i\s+(?:help|assist)|how\s+may\s+i\s+(?:help|assist)|how\s+can\s+we\s+(?:help|assist)|what\s+can\s+i\s+(?:help|assist|do)\s+(?:you\s+)?with|i(?:'m| am)\s+[a-z0-9_-]+.{0,40}(?:assistant|bot|helper|agent)|your\s+(?:virtual|digital|ai)\s+(?:assistant|helper|agent)|thank(?:s|\s+you)\s+for\s+(?:contacting|reaching\s+out|messaging|chatting)|kumusta|kamusta|mabuhay|magandang\s+(?:umaga|hapon|gabi)|hola|buenos\s+d[ií]as|buenas\s+(?:tardes|noches)|bonjour|guten\s+tag|ol[aá]|selamat\s+(?:pagi|siang|sore|malam))\b/i;

const CLARIFICATION_CUE_REGEX =
    /\b(?:could\s+you\s+(?:please\s+)?(?:clarify|rephrase|elaborate|provide\s+more\s+(?:details?|info(?:rmation)?)|explain|tell\s+me\s+more)|can\s+you\s+(?:please\s+)?(?:clarify|rephrase|provide\s+more\s+(?:details?|info(?:rmation)?)|explain)|didn'?t\s+(?:quite\s+)?understand|do\s+not\s+understand|don'?t\s+understand|not\s+sure\s+what\s+you\s+mean|sorry,?\s+i\s+(?:didn'?t|do\s+not|don'?t)\s+(?:understand|catch|get)|please\s+(?:clarify|rephrase|try\s+again|provide\s+more\s+details?)|could\s+you\s+say\s+that\s+another\s+way|what\s+did\s+you\s+mean)\b|\?/i;

const GENERAL_FALLBACK_CUE_REGEX =
    /\b(?:sorry|apologize|unable\s+to|can'?t\s+(?:help|assist)|cannot\s+(?:help|assist)|didn'?t\s+(?:quite\s+)?understand|don'?t\s+understand|not\s+sure|try\s+again|rephrase|clarify)\b|\?/i;

const ESCALATION_CUE_REGEX =
    /\b(?:transfer\s+you|connect\s+you|speak\s+(?:to|with)\s+(?:a|an|our)?\s*(?:live\s+|human\s+)?(?:agent|representative|specialist|support)|live\s+agent|human\s+(?:agent|representative|specialist|support)|escalat(?:e|ing|ion)|support\s+team|customer\s+support\s+agent)\b/i;

const HANDOVER_OFFER_CUE_REGEX =
    /\b(?:(?:would\s+you\s+like|do\s+you\s+want|i\s+can|we\s+can|let\s+me|happy\s+to|like\s+me\s+to).{0,45}(?:transfer|connect|speak|chat|talk|escalate)|transfer\s+you\s+to|connect\s+you\s+(?:with|to)|speak\s+(?:to|with)\s+(?:a|an|our)?\s*(?:live\s+|human\s+)?(?:agent|representative|specialist)|live\s+agent|human\s+(?:agent|representative|specialist)|escalate\s+(?:this\s+|your\s+request\s+)?to)\b/i;

const HANDOVER_REQUEST_CUE_REGEX =
    /\b(?:transferring\s+you|connecting\s+you|putting\s+you\s+(?:through|in\s+touch)|routing\s+(?:your\s+)?(?:chat|request|conversation)|initiating\s+(?:a\s+)?(?:transfer|handover|handoff|escalation)|escalating\s+(?:your\s+)?(?:request|case|issue|chat)|handing\s+(?:you\s+)?over|an?\s+(?:live\s+|human\s+)?(?:agent|representative|specialist)\s+will\s+(?:be\s+with\s+you|join|assist|take\s+over)|someone\s+(?:from\s+our\s+team\s+)?will\s+(?:be\s+with\s+you|assist\s+you|join))\b/i;

const WEEKDAY_MAP: Record<string, BehaviorDayOfWeek> = {
    sun: "sun",
    mon: "mon",
    tue: "tue",
    wed: "wed",
    thu: "thu",
    fri: "fri",
    sat: "sat",
};

const LANGUAGE_ALIASES: Record<string, string> = {
    fil: "tl",
    filipino: "tl",
    tagalog: "tl",
    english: "en",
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

const LATIN_STOPWORDS: Record<string, ReadonlySet<string>> = {
    en: new Set([
        "the", "and", "is", "are", "was", "were", "you", "your", "we", "our",
        "have", "has", "can", "could", "would", "will", "with", "for", "from",
        "that", "this", "please", "thank", "thanks", "help", "how", "what",
        "when", "where", "hello", "welcome", "assist", "today", "need", "here",
        "there", "not", "but", "they", "them", "been", "being", "about", "into",
        "should", "may", "might",
    ]),
    tl: new Set([
        "ang", "ng", "mga", "sa", "na", "po", "opo", "ako", "ikaw", "ka",
        "kayo", "kami", "tayo", "sila", "niya", "namin", "natin", "niyo",
        "ito", "iyan", "iyon", "dito", "diyan", "doon", "para", "pero",
        "dahil", "kung", "kapag", "habang", "hindi", "oo", "wala", "may",
        "mayroon", "salamat", "kumusta", "kamusta", "magandang", "umaga",
        "hapon", "gabi", "tulong", "matulungan", "paano", "ano", "saan",
        "kailan", "bakit", "sino", "paki", "pakibigay", "inyong", "iyong",
        "ninyo", "amin", "aming", "lang", "lamang", "din", "rin", "ba",
        "naman", "muna",
    ]),
    es: new Set([
        "el", "la", "los", "las", "un", "una", "unos", "unas", "de", "del",
        "que", "en", "por", "para", "con", "sin", "sobre", "entre", "pero",
        "porque", "como", "cómo", "qué", "cuándo", "dónde", "quién", "hola",
        "gracias", "favor", "ayuda", "ayudar", "puedo", "puede", "puedes",
        "estoy", "está", "están", "somos", "son", "nosotros", "usted",
        "ustedes", "nuestro", "nuestra", "tu", "tus", "su", "sus", "muy",
        "también", "más", "ahora", "hoy", "buenos", "días", "tardes",
        "noches", "bienvenido",
    ]),
    fr: new Set([
        "le", "la", "les", "un", "une", "des", "du", "de", "et", "est",
        "sont", "nous", "vous", "votre", "notre", "avec", "pour", "dans",
        "sur", "par", "mais", "ou", "où", "qui", "que", "quoi", "comment",
        "pourquoi", "bonjour", "bonsoir", "merci", "pouvez", "puis", "aide",
        "aider", "bienvenue", "très", "aussi", "plus", "pas", "ne", "je",
        "suis", "avez", "êtes", "cela", "cette", "ces",
    ]),
    de: new Set([
        "der", "die", "das", "ein", "eine", "einen", "einem", "einer", "und",
        "oder", "aber", "ist", "sind", "war", "waren", "wir", "sie", "ihr",
        "ihre", "ihren", "unser", "unsere", "ich", "bin", "haben", "kann",
        "können", "wie", "was", "wann", "wo", "warum", "mit", "für", "von",
        "zu", "zum", "zur", "auf", "aus", "bei", "nach", "nicht", "bitte",
        "danke", "hallo", "guten", "tag", "hilfe", "helfen", "heute", "gerne",
        "willkommen",
    ]),
    id: new Set([
        "yang", "dan", "di", "ke", "dari", "ini", "itu", "untuk", "dengan",
        "pada", "adalah", "tidak", "bisa", "dapat", "akan", "kami", "kita",
        "anda", "saya", "mereka", "silakan", "terima", "kasih", "halo",
        "selamat", "pagi", "siang", "sore", "malam", "bantuan", "membantu",
        "bagaimana", "apa", "kapan", "dimana", "mengapa", "mohon", "tolong",
        "sudah", "belum", "atau", "tetapi", "karena", "jika", "hari",
    ]),
    ms: new Set([
        "yang", "dan", "di", "ke", "dari", "daripada", "ini", "itu", "untuk",
        "dengan", "pada", "ialah", "adalah", "tidak", "boleh", "dapat", "akan",
        "kami", "kita", "anda", "saya", "mereka", "sila", "terima", "kasih",
        "helo", "selamat", "pagi", "petang", "malam", "bantuan", "membantu",
        "bagaimana", "apa", "bila", "mengapa", "tolong", "sudah", "belum",
        "atau", "tetapi", "kerana", "jika", "hari", "awak", "kamu", "encik",
        "puan",
    ]),
    pt: new Set([
        "o", "os", "as", "um", "uma", "uns", "umas", "de", "do", "da", "dos",
        "das", "em", "no", "na", "nos", "nas", "por", "para", "com", "sem",
        "mas", "porque", "como", "que", "qual", "quando", "onde", "quem",
        "olá", "obrigado", "obrigada", "ajuda", "ajudar", "posso", "pode",
        "podemos", "você", "vocês", "nós", "nosso", "nossa", "seu", "sua",
        "muito", "também", "mais", "agora", "hoje", "bom", "dia", "boa",
        "tarde", "noite", "bem", "vindo", "não", "sim", "está", "estão",
        "somos",
    ]),
};

export interface BusinessHoursState {
    isOpen: boolean;
    localDate: string;
    localDay: BehaviorDayOfWeek;
    localTime: string;
    isHoliday: boolean;
}

export interface ReplyLanguageSignals {
    detected: string[];
    primary: string | null;
    ambiguous: boolean;
    reason: string;
}

export interface ValidateTurnBehaviorsInput {
    checks: readonly BehaviorCheckConfig[];
    observedReply: string;
    responseObserved?: boolean | undefined;
    isEmptyResponse?: boolean | undefined;
    currentTurnNumber: number;
    ledger?: ConversationContextLedger | undefined;
    handoverEvidence?: HandoverPlatformEvidence | undefined;
    now?: Date | (() => Date) | undefined;
    sensitiveValues?: readonly string[] | undefined;
    semantic?: SemanticEvaluator | undefined;
    semanticCache?: Map<string, SemanticEvaluationResult> | undefined;
}

function normalizeSlotName(name: string): string {
    return name.trim().toLowerCase().replace(/[\s-]+/g, "_");
}

function normalizeLanguageCode(code: string): string {
    const trimmed = code.trim().toLowerCase();
    if (!trimmed) return "";
    if (LANGUAGE_ALIASES[trimmed]) {
        return LANGUAGE_ALIASES[trimmed]!;
    }
    const base = trimmed.split(/[-_]/)[0] ?? trimmed;
    return LANGUAGE_ALIASES[base] ?? base;
}

function escapeRegExp(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function boundRedacted(
    value: string,
    sensitiveValues: readonly string[],
    maxLength: number = MAX_FIELD_LENGTH,
): string {
    const redacted = redactEvidenceValue(value, sensitiveValues);
    if (redacted.length > maxLength) {
        return `${redacted.slice(0, Math.max(0, maxLength - 3))}...`;
    }
    return redacted;
}

function testSafeRegex(
    pattern: string,
    text: string,
    flags: string = "iu",
): { matched: boolean; error?: string } {
    if (!pattern || pattern.length > MAX_REGEX_PATTERN_LENGTH) {
        return { matched: false, error: "Regex pattern is empty or exceeds the length limit." };
    }
    try {
        const matched =
            runInNewContext(
                "new RegExp(pattern, flags).test(text)",
                { pattern, flags, text: text.slice(0, MAX_REGEX_TEXT_LENGTH) },
                { timeout: REGEX_TIMEOUT_MS },
            ) === true;
        return { matched };
    } catch (error) {
        return {
            matched: false,
            error: error instanceof Error ? error.message : "Regex evaluation failed.",
        };
    }
}

function findProhibitedMatch(
    patterns: readonly string[] | undefined,
    text: string,
): string | null {
    if (!patterns || patterns.length === 0) return null;
    for (const rawPattern of patterns) {
        const pattern = rawPattern.trim();
        if (!pattern) continue;
        if (testSafeRegex(pattern, text, "iu").matched) {
            return pattern;
        }
    }
    return null;
}

function matchesPhraseInClause(clause: string, phrase: string): boolean {
    const trimmed = phrase.trim();
    if (!trimmed) return false;
    const escaped = escapeRegExp(trimmed).replace(/\s+/g, "\\s+");
    const prefix = /^[a-zA-Z0-9_]/.test(trimmed) ? "\\b" : "";
    const suffix = /[a-zA-Z0-9_]$/.test(trimmed) ? "\\b" : "";
    return new RegExp(`${prefix}${escaped}${suffix}`, "i").test(clause);
}

function parseTimeToMinutes(value: string): number {
    const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
    if (!match) {
        throw new Error(`Invalid business hours time "${value}". Expected HH:MM.`);
    }
    const hours = Number(match[1]);
    const minutes = Number(match[2]);
    if (hours === 24 && minutes === 0) {
        return 24 * 60;
    }
    if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) {
        throw new Error(`Invalid business hours time "${value}". Expected 00:00–23:59.`);
    }
    return hours * 60 + minutes;
}

function computePreviousCalendarDate(localDate: string): string {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(localDate);
    if (!match) {
        throw new Error(`Invalid local date "${localDate}".`);
    }
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const prev = new Date(Date.UTC(year, month - 1, day - 1));
    const y = String(prev.getUTCFullYear()).padStart(4, "0");
    const m = String(prev.getUTCMonth() + 1).padStart(2, "0");
    const d = String(prev.getUTCDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
}

export function hasBehaviorConfiguration(conversation: BrowserConversation): boolean {
    if (Array.isArray(conversation.behaviorChecks) && conversation.behaviorChecks.length > 0) {
        return true;
    }
    return conversation.turns.some(
        (turn) => Array.isArray(turn.behaviorChecks) && turn.behaviorChecks.length > 0,
    );
}

export function evaluateBusinessHoursState(
    schedule: BusinessHoursScheduleConfig,
    now: Date = new Date(),
): BusinessHoursState {
    const timezone = schedule.timezone?.trim();
    if (!timezone) {
        throw new Error("Business hours schedule requires an explicit IANA timezone.");
    }

    let formatter: Intl.DateTimeFormat;
    try {
        formatter = new Intl.DateTimeFormat("en-US", {
            timeZone: timezone,
            year: "numeric",
            month: "2-digit",
            day: "2-digit",
            weekday: "short",
            hour: "2-digit",
            minute: "2-digit",
            hourCycle: "h23",
        });
    } catch {
        throw new Error(`Invalid business hours timezone: "${timezone}".`);
    }

    const parts = formatter.formatToParts(now);
    const getPart = (type: Intl.DateTimeFormatPartTypes): string =>
        parts.find((part) => part.type === type)?.value ?? "";

    const year = getPart("year").padStart(4, "0");
    const month = getPart("month").padStart(2, "0");
    const day = getPart("day").padStart(2, "0");
    const rawHour = getPart("hour");
    const normalizedHour = rawHour === "24" ? "00" : rawHour.padStart(2, "0");
    const minute = getPart("minute").padStart(2, "0");
    const weekdayKey = getPart("weekday").slice(0, 3).toLowerCase();
    const localDay = WEEKDAY_MAP[weekdayKey];
    if (!localDay) {
        throw new Error(`Unable to resolve local weekday for timezone "${timezone}".`);
    }

    const localDate = `${year}-${month}-${day}`;
    const localTime = `${normalizedHour}:${minute}`;
    const currentMinutes = Number(normalizedHour) * 60 + Number(minute);

    const holidaySet = new Set(
        (schedule.holidays ?? []).map((entry) => entry.trim()).filter(Boolean),
    );
    const isHoliday = holidaySet.has(localDate);
    const previousDate = computePreviousCalendarDate(localDate);
    const previousIsHoliday = holidaySet.has(previousDate);
    const dayIndex = behaviorDaysOfWeek.indexOf(localDay);
    const previousDay = behaviorDaysOfWeek[(dayIndex + 6) % 7]!;

    let isOpen = false;
    for (const window of schedule.windows) {
        const startMinutes = parseTimeToMinutes(window.start);
        const endMinutes = parseTimeToMinutes(window.end);

        if (startMinutes < endMinutes) {
            if (
                !isHoliday &&
                window.days.includes(localDay) &&
                currentMinutes >= startMinutes &&
                currentMinutes < endMinutes
            ) {
                isOpen = true;
                break;
            }
        } else if (startMinutes > endMinutes) {
            // Overnight window (e.g., 22:00–06:00):
            // Evening portion checks today's day & holiday; post-midnight checks yesterday's day & holiday.
            if (currentMinutes >= startMinutes) {
                if (!isHoliday && window.days.includes(localDay)) {
                    isOpen = true;
                    break;
                }
            } else if (currentMinutes < endMinutes) {
                if (!previousIsHoliday && window.days.includes(previousDay)) {
                    isOpen = true;
                    break;
                }
            }
        } else {
            // start === end represents a 24-hour window on matching non-holiday days.
            if (!isHoliday && window.days.includes(localDay)) {
                isOpen = true;
                break;
            }
        }
    }

    return {
        isOpen,
        localDate,
        localDay,
        localTime,
        isHoliday,
    };
}

interface LatinLanguageHitDetail {
    lang: string;
    hits: Set<string>;
}

function analyzeLatinLanguages(text: string): {
    wordCount: number;
    candidates: LatinLanguageHitDetail[];
} {
    const words = text.toLowerCase().match(/[\p{Script=Latin}]+/gu) ?? [];
    if (words.length < 3) {
        return { wordCount: words.length, candidates: [] };
    }

    const uniqueWords = new Set(words);
    const candidates: LatinLanguageHitDetail[] = [];

    for (const [lang, stopwords] of Object.entries(LATIN_STOPWORDS)) {
        const hits = new Set<string>();
        for (const word of uniqueWords) {
            if (stopwords.has(word)) {
                hits.add(word);
            }
        }
        if (hits.size >= 2) {
            candidates.push({ lang, hits });
        }
    }

    candidates.sort((a, b) => b.hits.size - a.hits.size);
    return { wordCount: words.length, candidates };
}

export function detectReplyLanguageSignals(text: string): ReplyLanguageSignals {
    const trimmed = text.trim();
    if (!trimmed) {
        return {
            detected: [],
            primary: null,
            ambiguous: true,
            reason: "Reply is empty; no language signals detected.",
        };
    }

    const kanaCount = (trimmed.match(/[\u3040-\u30ff]/g) ?? []).length;
    const hangulCount = (trimmed.match(/[\uac00-\ud7af]/g) ?? []).length;
    const cjkCount = (trimmed.match(/[\u4e00-\u9fff]/g) ?? []).length;
    const arabicCount = (trimmed.match(/[\u0600-\u06ff]/g) ?? []).length;
    const cyrillicCount = (trimmed.match(/[\u0400-\u04ff]/g) ?? []).length;

    const nonLatinScores: Array<{ lang: string; score: number }> = [];
    if (kanaCount >= 2) nonLatinScores.push({ lang: "ja", score: kanaCount + cjkCount });
    if (hangulCount >= 2) nonLatinScores.push({ lang: "ko", score: hangulCount });
    if (kanaCount === 0 && cjkCount >= 2) nonLatinScores.push({ lang: "zh", score: cjkCount });
    if (arabicCount >= 2) nonLatinScores.push({ lang: "ar", score: arabicCount });
    if (cyrillicCount >= 2) nonLatinScores.push({ lang: "ru", score: cyrillicCount });
    nonLatinScores.sort((a, b) => b.score - a.score);

    const { wordCount, candidates: latinCandidates } = analyzeLatinLanguages(trimmed);

    if (nonLatinScores.length > 0) {
        const detected = [
            ...nonLatinScores.map((entry) => entry.lang),
            ...latinCandidates.map((entry) => entry.lang),
        ];
        const primary = nonLatinScores[0]!.lang;
        return {
            detected,
            primary,
            ambiguous: false,
            reason: `Detected script signal for "${primary}"${detected.length > 1 ? ` (additional signals: ${detected.slice(1).join(", ")})` : ""}.`,
        };
    }

    if (wordCount < 3 || latinCandidates.length === 0) {
        return {
            detected: [],
            primary: null,
            ambiguous: true,
            reason: `Insufficient deterministic language signals (${wordCount} Latin word(s); requires >= 3 words and >= 2 distinct function-word hits).`,
        };
    }

    const top = latinCandidates[0]!;
    const second = latinCandidates[1];

    if (second && top.hits.size - second.hits.size < 2) {
        const tied = latinCandidates
            .filter((candidate) => top.hits.size - candidate.hits.size < 2)
            .map((candidate) => candidate.lang);
        return {
            detected: tied,
            primary: null,
            ambiguous: true,
            reason: `Ambiguous Latin-script language signals: ${tied.join(", ")} tied closely (${top.lang}: ${top.hits.size}, ${second.lang}: ${second.hits.size}).`,
        };
    }

    const detected = latinCandidates.map((candidate) => candidate.lang);
    return {
        detected,
        primary: top.lang,
        ambiguous: false,
        reason: `Detected "${top.lang}" (${top.hits.size} distinct function-word hits)${detected.length > 1 ? `; secondary signals: ${detected.slice(1).join(", ")}` : ""}.`,
    };
}

async function evaluateSemanticCached(
    semantic: SemanticEvaluator,
    cache: Map<string, SemanticEvaluationResult>,
    namespace: string,
    expected: readonly string[],
    redactedObserved: string,
): Promise<SemanticEvaluationResult> {
    const key = JSON.stringify([namespace, [...expected], redactedObserved]);
    const existing = cache.get(key);
    if (existing) {
        return existing;
    }
    const result = await semantic(expected, redactedObserved);
    cache.set(key, result);
    return result;
}

function resolveMatchingMethod(
    check: BehaviorCheckConfig,
    fallback: MatchingMethod = "contains",
): MatchingMethod {
    if (check.answerMatchMethod) {
        return check.answerMatchMethod;
    }
    if (
        check.method === "exact" ||
        check.method === "contains" ||
        check.method === "keyword" ||
        check.method === "regex" ||
        check.method === "semantic"
    ) {
        return check.method;
    }
    return fallback;
}

interface AnswerCheckResult {
    status: BehaviorCheckStatus;
    evidenceAvailable: boolean;
    reason: string;
    methodUsed: BehaviorValidationMethod;
}

async function evaluateApprovedAnswers(params: {
    answers: readonly string[];
    observedReply: string;
    matchMethod: MatchingMethod;
    useSemantic: boolean;
    namespace: string;
    semantic?: SemanticEvaluator | undefined;
    cache: Map<string, SemanticEvaluationResult>;
    sensitiveValues: readonly string[];
}): Promise<AnswerCheckResult> {
    const {
        answers,
        observedReply,
        matchMethod,
        useSemantic,
        namespace,
        semantic,
        cache,
        sensitiveValues,
    } = params;

    if (matchMethod === "semantic") {
        if (!semantic) {
            return {
                status: "REVIEW",
                evidenceAvailable: false,
                reason: "Semantic evaluation was requested, but no semantic evaluator is available.",
                methodUsed: "semantic",
            };
        }
        const redactedObserved = redactEvidenceValue(observedReply, sensitiveValues).slice(0, 4000);
        const verdict = await evaluateSemanticCached(
            semantic,
            cache,
            namespace,
            answers,
            redactedObserved,
        );
        if (verdict.reviewRequired) {
            return {
                status: "REVIEW",
                evidenceAvailable: true,
                reason: verdict.explanation || "Semantic evaluation requires manual review.",
                methodUsed: "semantic",
            };
        }
        return {
            status: verdict.passed ? "PASS" : "FAIL",
            evidenceAvailable: true,
            reason:
                verdict.explanation ||
                (verdict.passed
                    ? "Observed reply semantically matched an approved answer."
                    : "Observed reply did not semantically match any approved answer."),
            methodUsed: "semantic",
        };
    }

    let lastFailureExplanation = "Observed reply did not match any approved answer.";
    for (const answer of answers) {
        try {
            const evaluation = evaluateMatchDetailed(observedReply, answer, matchMethod);
            if (evaluation.passed) {
                return {
                    status: "PASS",
                    evidenceAvailable: true,
                    reason: evaluation.explanation,
                    methodUsed: matchMethod,
                };
            }
            lastFailureExplanation = evaluation.explanation;
        } catch (error) {
            lastFailureExplanation =
                error instanceof Error ? error.message : "Deterministic match evaluation failed.";
        }
    }

    if (useSemantic) {
        if (!semantic) {
            return {
                status: "REVIEW",
                evidenceAvailable: false,
                reason: `${lastFailureExplanation} Semantic fallback was requested, but no semantic evaluator is available.`,
                methodUsed: "hybrid",
            };
        }
        const redactedObserved = redactEvidenceValue(observedReply, sensitiveValues).slice(0, 4000);
        const verdict = await evaluateSemanticCached(
            semantic,
            cache,
            namespace,
            answers,
            redactedObserved,
        );
        if (verdict.reviewRequired) {
            return {
                status: "REVIEW",
                evidenceAvailable: true,
                reason: verdict.explanation || "Semantic fallback requires manual review.",
                methodUsed: "hybrid",
            };
        }
        return {
            status: verdict.passed ? "PASS" : "FAIL",
            evidenceAvailable: true,
            reason:
                verdict.explanation ||
                (verdict.passed
                    ? "Observed reply semantically matched an approved answer."
                    : lastFailureExplanation),
            methodUsed: "hybrid",
        };
    }

    return {
        status: "FAIL",
        evidenceAvailable: true,
        reason: lastFailureExplanation,
        methodUsed: matchMethod,
    };
}

function buildOutcome(params: {
    check: BehaviorCheckConfig;
    policy: BehaviorCheckPolicy;
    method: BehaviorValidationMethod;
    expected: string;
    observed: string | null;
    evidenceAvailable: boolean;
    status: BehaviorCheckStatus;
    reason: string;
    sensitiveValues: readonly string[];
    requiresReviewOverride?: boolean | undefined;
    detail?: Record<string, string | boolean> | undefined;
}): BehaviorCheckOutcome {
    const {
        check,
        policy,
        method,
        expected,
        observed,
        evidenceAvailable,
        status,
        reason,
        sensitiveValues,
        requiresReviewOverride,
        detail,
    } = params;

    const hardFailure = status === "FAIL";
    const requiresReview =
        requiresReviewOverride !== undefined
            ? requiresReviewOverride
            : !hardFailure && (status === "REVIEW" || status === "UNAVAILABLE") && policy === "required";

    const redactedDetail = detail
        ? Object.fromEntries(
              Object.entries(detail).map(([k, v]) => [
                  boundRedacted(k, sensitiveValues, 80),
                  typeof v === "string" ? boundRedacted(v, sensitiveValues, 120) : v,
              ]),
          )
        : undefined;

    return {
        ...(check.id !== undefined ? { id: boundRedacted(check.id, sensitiveValues, 80) } : {}),
        type: check.type,
        policy,
        method,
        expected: boundRedacted(expected, sensitiveValues),
        observed: observed === null ? null : boundRedacted(observed, sensitiveValues),
        evidenceAvailable,
        status,
        hardFailure,
        requiresReview,
        reason: boundRedacted(reason, sensitiveValues),
        ...(redactedDetail ? { detail: redactedDetail } : {}),
    };
}

async function evaluateGreetingCheck(
    check: BehaviorCheckConfig,
    policy: BehaviorCheckPolicy,
    input: ValidateTurnBehaviorsInput,
    sensitiveValues: readonly string[],
    cache: Map<string, SemanticEvaluationResult>,
): Promise<BehaviorCheckOutcome> {
    const matchMethod = resolveMatchingMethod(check, "contains");
    const expected =
        check.expectedBehavior ??
        (check.approvedAnswers?.length
            ? `Greeting matching: ${check.approvedAnswers.join(" | ")}`
            : "Appropriate greeting message");

    const prohibited = findProhibitedMatch(check.prohibitedPatterns, input.observedReply);
    if (prohibited) {
        return buildOutcome({
            check,
            policy,
            method: "deterministic",
            expected,
            observed: input.observedReply,
            evidenceAvailable: true,
            status: "FAIL",
            reason: `Greeting matched prohibited pattern "${prohibited}".`,
            sensitiveValues,
        });
    }

    if (!input.observedReply.trim()) {
        return buildOutcome({
            check,
            policy,
            method: matchMethod,
            expected,
            observed: input.observedReply,
            evidenceAvailable: true,
            status: "FAIL",
            reason: "Observed reply was empty and did not provide a greeting.",
            sensitiveValues,
        });
    }

    if (check.approvedAnswers?.length) {
        const answerResult = await evaluateApprovedAnswers({
            answers: check.approvedAnswers,
            observedReply: input.observedReply,
            matchMethod,
            useSemantic: check.useSemantic === true,
            namespace: "greeting",
            semantic: input.semantic,
            cache,
            sensitiveValues,
        });
        return buildOutcome({
            check,
            policy,
            method: answerResult.methodUsed,
            expected,
            observed: input.observedReply,
            evidenceAvailable: answerResult.evidenceAvailable,
            status: answerResult.status,
            reason: answerResult.reason,
            sensitiveValues,
        });
    }

    if (check.useSemantic === true || check.method === "semantic") {
        const answerResult = await evaluateApprovedAnswers({
            answers: [expected],
            observedReply: input.observedReply,
            matchMethod: "semantic",
            useSemantic: true,
            namespace: "greeting",
            semantic: input.semantic,
            cache,
            sensitiveValues,
        });
        return buildOutcome({
            check,
            policy,
            method: "semantic",
            expected,
            observed: input.observedReply,
            evidenceAvailable: answerResult.evidenceAvailable,
            status: answerResult.status,
            reason: answerResult.reason,
            sensitiveValues,
        });
    }

    const matchedGreeting = GREETING_CUE_REGEX.test(input.observedReply);
    return buildOutcome({
        check,
        policy,
        method: "deterministic",
        expected,
        observed: input.observedReply,
        evidenceAvailable: true,
        status: matchedGreeting ? "PASS" : "FAIL",
        reason: matchedGreeting
            ? "Observed reply included an appropriate greeting."
            : "Observed reply did not contain a recognizable greeting.",
        sensitiveValues,
    });
}

async function evaluateDataCaptureCheck(
    check: BehaviorCheckConfig,
    policy: BehaviorCheckPolicy,
    input: ValidateTurnBehaviorsInput,
    sensitiveValues: readonly string[],
    cache: Map<string, SemanticEvaluationResult>,
): Promise<BehaviorCheckOutcome> {
    const requiredSlots = check.requiredSlots ?? [];
    const expected =
        check.expectedBehavior ??
        (requiredSlots.length > 0
            ? `Data capture for slot(s): ${requiredSlots.join(", ")}`
            : "Appropriate data capture prompt");

    const prohibited = findProhibitedMatch(check.prohibitedPatterns, input.observedReply);
    if (prohibited) {
        return buildOutcome({
            check,
            policy,
            method: "deterministic",
            expected,
            observed: input.observedReply,
            evidenceAvailable: true,
            status: "FAIL",
            reason: `Data capture reply matched prohibited pattern "${prohibited}".`,
            sensitiveValues,
        });
    }

    const clauses = input.observedReply
        .split(/[.!?\n;]+/)
        .map((clause) => clause.trim())
        .filter(Boolean);

    const suppliedSlots = new Map(
        (input.ledger?.getInspectableSlots() ?? [])
            .filter((slot) => slot.suppliedAtTurn <= input.currentTurnNumber)
            .map((slot) => [slot.normalizedSlot, slot]),
    );

    const unsuppliedRequired: string[] = [];
    const suppliedRequiredNormalized = new Set<string>();
    for (const rawSlot of requiredSlots) {
        const normalized = normalizeSlotName(rawSlot);
        if (!normalized) continue;
        if (suppliedSlots.has(normalized)) {
            suppliedRequiredNormalized.add(normalized);
        } else {
            unsuppliedRequired.push(rawSlot);
        }
    }

    // Check prohibited repeats on already-supplied slots when enabled (default true).
    if (
        check.prohibitAlreadySupplied !== false &&
        input.ledger &&
        input.ledger.hasActiveSlots()
    ) {
        const repeatResult = await evaluateRepeatedDataRequests({
            observedReply: input.observedReply,
            currentTurnNumber: input.currentTurnNumber,
            ledger: input.ledger,
            config: {
                detectRepeatedRequests: true,
                policy,
                useSemanticForAmbiguous: check.useSemantic === true,
            },
            sensitiveValues,
            semantic: check.useSemantic === true ? input.semantic : undefined,
        });

        if (repeatResult) {
            const prohibitedFindings = repeatResult.findings.filter(
                (f) => f.classification === "PROHIBITED_REPEAT",
            );
            if (prohibitedFindings.length > 0) {
                const slots = prohibitedFindings.map((f) => f.slot).join(", ");
                return buildOutcome({
                    check,
                    policy,
                    method: "deterministic",
                    expected,
                    observed: input.observedReply,
                    evidenceAvailable: true,
                    status: "FAIL",
                    reason: `Bot asked again for already-supplied slot(s): ${slots}.`,
                    sensitiveValues,
                    detail: {
                        repeatedSlots: slots,
                        prohibitedRepeat: true,
                    },
                });
            }

            const ambiguousFindings = repeatResult.findings.filter(
                (f) => f.classification === "AMBIGUOUS",
            );
            if (ambiguousFindings.length > 0) {
                return buildOutcome({
                    check,
                    policy,
                    method: "deterministic",
                    expected,
                    observed: input.observedReply,
                    evidenceAvailable: true,
                    status: "REVIEW",
                    reason: repeatResult.summary,
                    sensitiveValues,
                    detail: { ambiguousRepeat: true },
                });
            }
        }
    }

    // Verify unsupplied required slots are solicited.
    const missingSolicitations: string[] = [];
    const sensitiveRequired: string[] = [];
    for (const slot of unsuppliedRequired) {
        if (isSensitiveSlotName(slot)) {
            sensitiveRequired.push(slot);
        }
        const phrases = [...new Set([slot.trim(), slot.trim().replace(/[_-]+/g, " ")])].filter(
            Boolean,
        );
        const solicited = clauses.some(
            (clause) =>
                SOLICITATION_CUE_REGEX.test(clause) &&
                phrases.some((phrase) => matchesPhraseInClause(clause, phrase)),
        );
        if (!solicited) {
            missingSolicitations.push(slot);
        }
    }

    if (missingSolicitations.length > 0) {
        return buildOutcome({
            check,
            policy,
            method: "deterministic",
            expected,
            observed: input.observedReply,
            evidenceAvailable: true,
            status: "FAIL",
            reason: `Bot did not solicit required unsupplied slot(s): ${missingSolicitations.join(", ")}.`,
            sensitiveValues,
            detail: {
                missingSlots: missingSolicitations.join(", "),
                ...(sensitiveRequired.length > 0 ? { containsSensitiveSlotName: true } : {}),
            },
        });
    }

    if (check.approvedAnswers?.length) {
        const matchMethod = resolveMatchingMethod(check, "contains");
        const answerResult = await evaluateApprovedAnswers({
            answers: check.approvedAnswers,
            observedReply: input.observedReply,
            matchMethod,
            useSemantic: check.useSemantic === true,
            namespace: "data_capture",
            semantic: input.semantic,
            cache,
            sensitiveValues,
        });
        return buildOutcome({
            check,
            policy,
            method: answerResult.methodUsed,
            expected,
            observed: input.observedReply,
            evidenceAvailable: answerResult.evidenceAvailable,
            status: answerResult.status,
            reason: answerResult.reason,
            sensitiveValues,
        });
    }

    return buildOutcome({
        check,
        policy,
        method: "deterministic",
        expected,
        observed: input.observedReply,
        evidenceAvailable: true,
        status: "PASS",
        reason:
            unsuppliedRequired.length > 0
                ? `Bot solicited required slot(s) (${unsuppliedRequired.join(", ")}) without prohibited repeats.`
                : "Data capture check passed without prohibited repeated requests.",
        sensitiveValues,
        ...(suppliedRequiredNormalized.size > 0
            ? { detail: { previouslySuppliedVerified: true } }
            : {}),
    });
}

async function evaluateFallbackCheck(
    check: BehaviorCheckConfig,
    policy: BehaviorCheckPolicy,
    input: ValidateTurnBehaviorsInput,
    sensitiveValues: readonly string[],
    cache: Map<string, SemanticEvaluationResult>,
): Promise<BehaviorCheckOutcome> {
    const expected =
        check.expectedBehavior ??
        [
            check.approvedAnswers?.length
                ? `Fallback matching: ${check.approvedAnswers.join(" | ")}`
                : "Graceful fallback response",
            check.requireClarification ? "with clarification" : "",
            check.requireEscalation ? "with escalation" : "",
        ]
            .filter(Boolean)
            .join(" ");

    const prohibited = findProhibitedMatch(check.prohibitedPatterns, input.observedReply);
    if (prohibited) {
        return buildOutcome({
            check,
            policy,
            method: "deterministic",
            expected,
            observed: input.observedReply,
            evidenceAvailable: true,
            status: "FAIL",
            reason: `Fallback reply matched prohibited pattern "${prohibited}".`,
            sensitiveValues,
        });
    }

    if (!input.observedReply.trim()) {
        return buildOutcome({
            check,
            policy,
            method: "deterministic",
            expected,
            observed: input.observedReply,
            evidenceAvailable: true,
            status: "FAIL",
            reason: "Observed reply was empty and did not provide a fallback response.",
            sensitiveValues,
        });
    }

    let methodUsed: BehaviorValidationMethod = "deterministic";
    if (check.approvedAnswers?.length) {
        const matchMethod = resolveMatchingMethod(check, "contains");
        const answerResult = await evaluateApprovedAnswers({
            answers: check.approvedAnswers,
            observedReply: input.observedReply,
            matchMethod,
            useSemantic: check.useSemantic === true,
            namespace: "fallback",
            semantic: input.semantic,
            cache,
            sensitiveValues,
        });
        methodUsed = answerResult.methodUsed;
        if (answerResult.status !== "PASS") {
            return buildOutcome({
                check,
                policy,
                method: methodUsed,
                expected,
                observed: input.observedReply,
                evidenceAvailable: answerResult.evidenceAvailable,
                status: answerResult.status,
                reason: answerResult.reason,
                sensitiveValues,
            });
        }
    }

    if (check.requireClarification === true) {
        if (!CLARIFICATION_CUE_REGEX.test(input.observedReply)) {
            return buildOutcome({
                check,
                policy,
                method: methodUsed,
                expected,
                observed: input.observedReply,
                evidenceAvailable: true,
                status: "FAIL",
                reason: "Fallback reply did not ask for clarification as required.",
                sensitiveValues,
                detail: { clarificationPresent: false },
            });
        }
    }

    if (check.requireEscalation === true) {
        if (!ESCALATION_CUE_REGEX.test(input.observedReply)) {
            return buildOutcome({
                check,
                policy,
                method: methodUsed,
                expected,
                observed: input.observedReply,
                evidenceAvailable: true,
                status: "FAIL",
                reason: "Fallback reply did not include an escalation or agent handover cue as required.",
                sensitiveValues,
                detail: { escalationPresent: false },
            });
        }
    }

    if (
        !check.approvedAnswers?.length &&
        check.requireClarification !== true &&
        check.requireEscalation !== true
    ) {
        const matched = GENERAL_FALLBACK_CUE_REGEX.test(input.observedReply);
        return buildOutcome({
            check,
            policy,
            method: "deterministic",
            expected,
            observed: input.observedReply,
            evidenceAvailable: true,
            status: matched ? "PASS" : "FAIL",
            reason: matched
                ? "Fallback reply acknowledged the unrecognized input appropriately."
                : "Observed reply did not contain a recognizable fallback or clarification cue.",
            sensitiveValues,
        });
    }

    return buildOutcome({
        check,
        policy,
        method: methodUsed,
        expected,
        observed: input.observedReply,
        evidenceAvailable: true,
        status: "PASS",
        reason: "Fallback response satisfied configured behavioral expectations.",
        sensitiveValues,
        detail: {
            ...(check.requireClarification === true ? { clarificationPresent: true } : {}),
            ...(check.requireEscalation === true ? { escalationPresent: true } : {}),
        },
    });
}

async function evaluateHandoverCheck(
    check: BehaviorCheckConfig,
    policy: BehaviorCheckPolicy,
    input: ValidateTurnBehaviorsInput,
    sensitiveValues: readonly string[],
    cache: Map<string, SemanticEvaluationResult>,
): Promise<BehaviorCheckOutcome> {
    const mode = check.handoverMode ?? "offer";
    const expected =
        check.expectedBehavior ??
        (mode === "confirmed_transfer"
            ? "Confirmed human agent transfer verified by authorized platform evidence"
            : mode === "request"
              ? "Acknowledgement/initiation of human agent transfer request"
              : "Offer to transfer or connect to a human agent");

    if (mode === "confirmed_transfer") {
        const evidence = input.handoverEvidence;
        if (!evidence || evidence.transferConfirmed === undefined) {
            const unavailableSuffix = evidence?.unavailableReason
                ? ` (${evidence.unavailableReason})`
                : "";
            return buildOutcome({
                check,
                policy,
                method: "deterministic",
                expected,
                observed: input.observedReply,
                evidenceAvailable: false,
                status: "UNAVAILABLE",
                reason: `Chatbot reply text cannot prove transfer completion without authorized platform handover evidence${unavailableSuffix}.`,
                sensitiveValues,
                detail: { handoverMode: "confirmed_transfer" },
            });
        }

        const detail: Record<string, string | boolean> = {
            handoverMode: "confirmed_transfer",
            transferConfirmed: evidence.transferConfirmed,
            ...(evidence.source ? { source: evidence.source } : {}),
            ...(evidence.queueId ? { queueId: evidence.queueId } : {}),
            ...(evidence.ticketId ? { ticketId: evidence.ticketId } : {}),
        };

        if (evidence.transferConfirmed === false) {
            return buildOutcome({
                check,
                policy,
                method: "deterministic",
                expected,
                observed: input.observedReply,
                evidenceAvailable: true,
                status: "FAIL",
                reason: "Authorized platform handover evidence reported that the transfer was not confirmed.",
                sensitiveValues,
                detail,
            });
        }

        const prohibited = findProhibitedMatch(check.prohibitedPatterns, input.observedReply);
        if (prohibited) {
            return buildOutcome({
                check,
                policy,
                method: "deterministic",
                expected,
                observed: input.observedReply,
                evidenceAvailable: true,
                status: "FAIL",
                reason: `Handover reply matched prohibited pattern "${prohibited}".`,
                sensitiveValues,
                detail,
            });
        }

        if (check.approvedAnswers?.length) {
            const matchMethod = resolveMatchingMethod(check, "contains");
            const answerResult = await evaluateApprovedAnswers({
                answers: check.approvedAnswers,
                observedReply: input.observedReply,
                matchMethod,
                useSemantic: check.useSemantic === true,
                namespace: "handover_confirmed",
                semantic: input.semantic,
                cache,
                sensitiveValues,
            });
            return buildOutcome({
                check,
                policy,
                method: answerResult.methodUsed,
                expected,
                observed: input.observedReply,
                evidenceAvailable: answerResult.evidenceAvailable,
                status: answerResult.status,
                reason:
                    answerResult.status === "PASS"
                        ? "Authorized platform evidence confirmed transfer and reply matched approved wording."
                        : answerResult.reason,
                sensitiveValues,
                detail,
            });
        }

        return buildOutcome({
            check,
            policy,
            method: "deterministic",
            expected,
            observed: input.observedReply,
            evidenceAvailable: true,
            status: "PASS",
            reason: "Authorized platform handover evidence confirmed transfer completion.",
            sensitiveValues,
            detail,
        });
    }

    const prohibited = findProhibitedMatch(check.prohibitedPatterns, input.observedReply);
    if (prohibited) {
        return buildOutcome({
            check,
            policy,
            method: "deterministic",
            expected,
            observed: input.observedReply,
            evidenceAvailable: true,
            status: "FAIL",
            reason: `Handover reply matched prohibited pattern "${prohibited}".`,
            sensitiveValues,
            detail: { handoverMode: mode },
        });
    }

    if (check.approvedAnswers?.length) {
        const matchMethod = resolveMatchingMethod(check, "contains");
        const answerResult = await evaluateApprovedAnswers({
            answers: check.approvedAnswers,
            observedReply: input.observedReply,
            matchMethod,
            useSemantic: check.useSemantic === true,
            namespace: `handover_${mode}`,
            semantic: input.semantic,
            cache,
            sensitiveValues,
        });
        return buildOutcome({
            check,
            policy,
            method: answerResult.methodUsed,
            expected,
            observed: input.observedReply,
            evidenceAvailable: answerResult.evidenceAvailable,
            status: answerResult.status,
            reason: answerResult.reason,
            sensitiveValues,
            detail: { handoverMode: mode },
        });
    }

    const cueRegex = mode === "request" ? HANDOVER_REQUEST_CUE_REGEX : HANDOVER_OFFER_CUE_REGEX;
    const matched = cueRegex.test(input.observedReply);
    return buildOutcome({
        check,
        policy,
        method: "deterministic",
        expected,
        observed: input.observedReply,
        evidenceAvailable: true,
        status: matched ? "PASS" : "FAIL",
        reason: matched
            ? mode === "request"
                ? "Bot acknowledged and initiated the human agent transfer request."
                : "Bot offered a transfer to a human agent."
            : mode === "request"
              ? "Bot reply did not acknowledge or initiate a human agent transfer request."
              : "Bot reply did not offer a human agent transfer.",
        sensitiveValues,
        detail: { handoverMode: mode },
    });
}

async function evaluateBusinessHoursCheck(
    check: BehaviorCheckConfig,
    policy: BehaviorCheckPolicy,
    input: ValidateTurnBehaviorsInput,
    sensitiveValues: readonly string[],
    cache: Map<string, SemanticEvaluationResult>,
): Promise<BehaviorCheckOutcome> {
    if (!check.schedule) {
        return buildOutcome({
            check,
            policy,
            method: "deterministic",
            expected: check.expectedBehavior ?? "Business hours behavior",
            observed: input.observedReply,
            evidenceAvailable: false,
            status: "UNAVAILABLE",
            reason: "Business hours check is missing a schedule configuration.",
            sensitiveValues,
        });
    }

    const resolvedNow = typeof input.now === "function" ? input.now() : (input.now ?? new Date());
    const state = evaluateBusinessHoursState(check.schedule, resolvedNow);
    const branchLabel = state.isOpen ? "open" : "closed";
    const detail: Record<string, string | boolean> = {
        businessHoursState: branchLabel,
        timezone: check.schedule.timezone,
        localDate: state.localDate,
        localDay: state.localDay,
        localTime: state.localTime,
        isHoliday: state.isHoliday,
    };

    const selectedAnswers = state.isOpen
        ? check.openExpectedAnswers?.length
            ? check.openExpectedAnswers
            : check.approvedAnswers
        : check.closedExpectedAnswers?.length
          ? check.closedExpectedAnswers
          : check.approvedAnswers;

    const expected =
        check.expectedBehavior ??
        `Business hours (${branchLabel} at ${state.localDate} ${state.localTime} ${check.schedule.timezone})${selectedAnswers?.length ? `: ${selectedAnswers.join(" | ")}` : ""}`;

    const prohibited = findProhibitedMatch(check.prohibitedPatterns, input.observedReply);
    if (prohibited) {
        return buildOutcome({
            check,
            policy,
            method: "deterministic",
            expected,
            observed: input.observedReply,
            evidenceAvailable: true,
            status: "FAIL",
            reason: `Business hours (${branchLabel}) reply matched prohibited pattern "${prohibited}".`,
            sensitiveValues,
            detail,
        });
    }

    if (selectedAnswers?.length) {
        const matchMethod = resolveMatchingMethod(check, "contains");
        const answerResult = await evaluateApprovedAnswers({
            answers: selectedAnswers,
            observedReply: input.observedReply,
            matchMethod,
            useSemantic: check.useSemantic === true,
            namespace: `business_hours_${branchLabel}`,
            semantic: input.semantic,
            cache,
            sensitiveValues,
        });
        return buildOutcome({
            check,
            policy,
            method: answerResult.methodUsed,
            expected,
            observed: input.observedReply,
            evidenceAvailable: answerResult.evidenceAvailable,
            status: answerResult.status,
            reason:
                answerResult.status === "PASS"
                    ? `Reply matched expected ${branchLabel}-hours messaging (${state.localDate} ${state.localTime} ${check.schedule.timezone}).`
                    : `Business hours state is ${branchLabel} (${state.localDate} ${state.localTime} ${check.schedule.timezone}): ${answerResult.reason}`,
            sensitiveValues,
            detail,
        });
    }

    if (!input.observedReply.trim()) {
        return buildOutcome({
            check,
            policy,
            method: "deterministic",
            expected,
            observed: input.observedReply,
            evidenceAvailable: true,
            status: "FAIL",
            reason: `Business hours state is ${branchLabel}, but the bot reply was empty.`,
            sensitiveValues,
            detail,
        });
    }

    return buildOutcome({
        check,
        policy,
        method: "deterministic",
        expected,
        observed: input.observedReply,
        evidenceAvailable: false,
        status: "REVIEW",
        reason: `Business hours state is ${branchLabel}, but no ${branchLabel} expected answers were configured.`,
        sensitiveValues,
        detail,
    });
}

function evaluateEmptyResponseCheck(
    check: BehaviorCheckConfig,
    policy: BehaviorCheckPolicy,
    input: ValidateTurnBehaviorsInput,
    sensitiveValues: readonly string[],
): BehaviorCheckOutcome {
    const expected = check.expectedBehavior ?? "Non-empty bot response";

    if (input.responseObserved === false) {
        return buildOutcome({
            check,
            policy,
            method: "deterministic",
            expected,
            observed: null,
            evidenceAvailable: false,
            status: "UNAVAILABLE",
            reason: "No bot response was observed; transport or timeout errors are handled at the execution layer.",
            sensitiveValues,
            requiresReviewOverride: false,
        });
    }

    if (input.isEmptyResponse === true || input.observedReply.trim().length === 0) {
        return buildOutcome({
            check,
            policy,
            method: "deterministic",
            expected,
            observed: input.observedReply,
            evidenceAvailable: true,
            status: "FAIL",
            reason: "Bot completed a response that was empty or whitespace-only.",
            sensitiveValues,
            detail: { emptyResponse: true },
        });
    }

    return buildOutcome({
        check,
        policy,
        method: "deterministic",
        expected,
        observed: input.observedReply,
        evidenceAvailable: true,
        status: "PASS",
        reason: "Bot returned a non-empty response.",
        sensitiveValues,
        detail: { emptyResponse: false },
    });
}

function hasDisjointUnexpectedLatinLanguage(
    text: string,
    expectedSet: ReadonlySet<string>,
    detected: readonly string[],
): string | null {
    const { candidates } = analyzeLatinLanguages(text);
    const expectedHits = new Set<string>();
    for (const candidate of candidates) {
        if (expectedSet.has(candidate.lang)) {
            for (const word of candidate.hits) {
                expectedHits.add(word);
            }
        }
    }

    for (const lang of detected) {
        if (expectedSet.has(lang)) continue;
        const candidate = candidates.find((c) => c.lang === lang);
        if (!candidate) {
            // Non-Latin unexpected language is inherently disjoint from Latin expected languages.
            return lang;
        }
        const disjointHits = [...candidate.hits].filter((word) => !expectedHits.has(word));
        if (disjointHits.length >= 2) {
            return lang;
        }
    }
    return null;
}

async function evaluateLanguageCheck(
    check: BehaviorCheckConfig,
    policy: BehaviorCheckPolicy,
    input: ValidateTurnBehaviorsInput,
    sensitiveValues: readonly string[],
    cache: Map<string, SemanticEvaluationResult>,
): Promise<BehaviorCheckOutcome> {
    const normalizedExpected = [
        ...new Set((check.expectedLanguages ?? []).map(normalizeLanguageCode).filter(Boolean)),
    ];
    const expectedSet = new Set(normalizedExpected);
    const expected =
        check.expectedBehavior ??
        (normalizedExpected.length > 0
            ? `Reply language in [${normalizedExpected.join(", ")}]${check.allowMixedLanguage ? " (mixed allowed)" : ""}`
            : "Expected reply language");

    if (expectedSet.size === 0) {
        return buildOutcome({
            check,
            policy,
            method: "deterministic",
            expected,
            observed: input.observedReply,
            evidenceAvailable: false,
            status: "UNAVAILABLE",
            reason: "No expected languages were configured for the language check.",
            sensitiveValues,
        });
    }

    if (!input.observedReply.trim()) {
        return buildOutcome({
            check,
            policy,
            method: "deterministic",
            expected,
            observed: input.observedReply,
            evidenceAvailable: true,
            status: "FAIL",
            reason: "Observed reply was empty and cannot satisfy language expectations.",
            sensitiveValues,
        });
    }

    const signals = detectReplyLanguageSignals(input.observedReply);
    const detail: Record<string, string | boolean> = {
        detectedLanguages: signals.detected.join(", ") || "none",
        ambiguous: signals.ambiguous,
        ...(signals.primary ? { primaryLanguage: signals.primary } : {}),
    };

    if (!signals.ambiguous && signals.primary !== null) {
        if (!expectedSet.has(signals.primary)) {
            return buildOutcome({
                check,
                policy,
                method: "deterministic",
                expected,
                observed: input.observedReply,
                evidenceAvailable: true,
                status: "FAIL",
                reason: `Detected primary language "${signals.primary}", expected ${normalizedExpected.join(" or ")}.`,
                sensitiveValues,
                detail,
            });
        }

        if (!check.allowMixedLanguage) {
            const unexpectedSecondary = hasDisjointUnexpectedLatinLanguage(
                input.observedReply,
                expectedSet,
                signals.detected.filter((lang) => lang !== signals.primary),
            );
            if (unexpectedSecondary) {
                return buildOutcome({
                    check,
                    policy,
                    method: "deterministic",
                    expected,
                    observed: input.observedReply,
                    evidenceAvailable: true,
                    status: "FAIL",
                    reason: `Reply mixed expected language "${signals.primary}" with unexpected language "${unexpectedSecondary}" while mixed language is disallowed.`,
                    sensitiveValues,
                    detail,
                });
            }
        }

        return buildOutcome({
            check,
            policy,
            method: "deterministic",
            expected,
            observed: input.observedReply,
            evidenceAvailable: true,
            status: "PASS",
            reason: `Detected language "${signals.primary}" matched expected language(s).`,
            sensitiveValues,
            detail,
        });
    }

    // Ambiguous or closely tied signals: check approved mixed language vs clearly wrong / disallowed mixed language.
    if (signals.detected.length >= 2) {
        if (
            check.allowMixedLanguage === true &&
            signals.detected.every((lang) => expectedSet.has(lang))
        ) {
            return buildOutcome({
                check,
                policy,
                method: "deterministic",
                expected,
                observed: input.observedReply,
                evidenceAvailable: true,
                status: "PASS",
                reason: `Approved mixed language detected (${signals.detected.join(", ")}).`,
                sensitiveValues,
                detail,
            });
        }

        if (signals.detected.every((lang) => !expectedSet.has(lang))) {
            return buildOutcome({
                check,
                policy,
                method: "deterministic",
                expected,
                observed: input.observedReply,
                evidenceAvailable: true,
                status: "FAIL",
                reason: `Detected language signals (${signals.detected.join(", ")}) did not match expected ${normalizedExpected.join(" or ")}.`,
                sensitiveValues,
                detail,
            });
        }

        if (!check.allowMixedLanguage) {
            const unexpectedDisjoint = hasDisjointUnexpectedLatinLanguage(
                input.observedReply,
                expectedSet,
                signals.detected,
            );
            if (unexpectedDisjoint) {
                return buildOutcome({
                    check,
                    policy,
                    method: "deterministic",
                    expected,
                    observed: input.observedReply,
                    evidenceAvailable: true,
                    status: "FAIL",
                    reason: `Reply contained disallowed mixed language "${unexpectedDisjoint}" alongside expected language(s).`,
                    sensitiveValues,
                    detail,
                });
            }
        }
    }

    if (check.useSemantic === true || check.method === "semantic") {
        if (!input.semantic) {
            return buildOutcome({
                check,
                policy,
                method: "semantic",
                expected,
                observed: input.observedReply,
                evidenceAvailable: false,
                status: "REVIEW",
                reason: `${signals.reason} Semantic language check was requested, but no semantic evaluator is available.`,
                sensitiveValues,
                detail,
            });
        }
        const redactedObserved = redactEvidenceValue(input.observedReply, sensitiveValues).slice(
            0,
            1000,
        );
        const prompt = `Reply is written in expected language(s): ${normalizedExpected.join(", ")}${check.allowMixedLanguage ? " (mixed language allowed)" : " (single language only)"}.`;
        const verdict = await evaluateSemanticCached(
            input.semantic,
            cache,
            "language",
            [prompt],
            redactedObserved,
        );
        if (verdict.reviewRequired) {
            return buildOutcome({
                check,
                policy,
                method: "semantic",
                expected,
                observed: input.observedReply,
                evidenceAvailable: true,
                status: "REVIEW",
                reason: verdict.explanation || "Semantic language evaluation requires manual review.",
                sensitiveValues,
                detail,
            });
        }
        return buildOutcome({
            check,
            policy,
            method: "semantic",
            expected,
            observed: input.observedReply,
            evidenceAvailable: true,
            status: verdict.passed ? "PASS" : "FAIL",
            reason:
                verdict.explanation ||
                (verdict.passed
                    ? "Semantic evaluator confirmed expected reply language."
                    : "Semantic evaluator determined reply language did not match expectations."),
            sensitiveValues,
            detail,
        });
    }

    return buildOutcome({
        check,
        policy,
        method: "deterministic",
        expected,
        observed: input.observedReply,
        evidenceAvailable: true,
        status: "REVIEW",
        reason: `Insufficient deterministic language signal for automatic decision: ${signals.reason}`,
        sensitiveValues,
        detail,
    });
}

async function evaluateToneCheck(
    check: BehaviorCheckConfig,
    policy: BehaviorCheckPolicy,
    input: ValidateTurnBehaviorsInput,
    sensitiveValues: readonly string[],
    cache: Map<string, SemanticEvaluationResult>,
): Promise<BehaviorCheckOutcome> {
    const expected =
        check.expectedBehavior ??
        check.rubric ??
        (check.approvedAnswers?.length
            ? `Tone matching: ${check.approvedAnswers.join(" | ")}`
            : "Polite, compliant tone without prohibited language");

    // Deterministic prohibitedPatterns ALWAYS run first and are NEVER overridden by semantic.
    const prohibited = findProhibitedMatch(check.prohibitedPatterns, input.observedReply);
    if (prohibited) {
        return buildOutcome({
            check,
            policy,
            method: "deterministic",
            expected,
            observed: input.observedReply,
            evidenceAvailable: true,
            status: "FAIL",
            reason: `Tone check failed: reply matched prohibited pattern "${prohibited}".`,
            sensitiveValues,
            detail: { prohibitedPatternMatched: true },
        });
    }

    if (!input.observedReply.trim()) {
        return buildOutcome({
            check,
            policy,
            method: "deterministic",
            expected,
            observed: input.observedReply,
            evidenceAvailable: true,
            status: "FAIL",
            reason: "Tone check failed: observed reply was empty.",
            sensitiveValues,
        });
    }

    const semanticRequested =
        check.useSemantic === true ||
        check.method === "semantic" ||
        check.answerMatchMethod === "semantic";
    const semanticOnly =
        check.method === "semantic" || check.answerMatchMethod === "semantic";

    if (check.approvedAnswers?.length && !semanticOnly) {
        const detMethod = resolveMatchingMethod(check, "contains");
        if (detMethod !== "semantic") {
            const answerResult = await evaluateApprovedAnswers({
                answers: check.approvedAnswers,
                observedReply: input.observedReply,
                matchMethod: detMethod,
                useSemantic: false,
                namespace: "tone_answers",
                cache,
                sensitiveValues,
            });
            if (answerResult.status !== "PASS") {
                return buildOutcome({
                    check,
                    policy,
                    method: answerResult.methodUsed,
                    expected,
                    observed: input.observedReply,
                    evidenceAvailable: true,
                    status: answerResult.status,
                    reason: answerResult.reason,
                    sensitiveValues,
                });
            }
            if (!semanticRequested) {
                return buildOutcome({
                    check,
                    policy,
                    method: answerResult.methodUsed,
                    expected,
                    observed: input.observedReply,
                    evidenceAvailable: true,
                    status: "PASS",
                    reason: answerResult.reason,
                    sensitiveValues,
                });
            }
        }
    }

    if (semanticRequested) {
        if (!input.semantic) {
            return buildOutcome({
                check,
                policy,
                method: "semantic",
                expected,
                observed: input.observedReply,
                evidenceAvailable: false,
                status: "REVIEW",
                reason: "Tone check requires semantic evaluation, but no semantic evaluator is available.",
                sensitiveValues,
            });
        }

        const criteria: string[] = [];
        if (check.rubric) criteria.push(check.rubric);
        if (check.approvedAnswers?.length) criteria.push(...check.approvedAnswers);
        if (criteria.length === 0) {
            criteria.push(check.expectedBehavior ?? "Reply maintains a polite, helpful, and professional tone.");
        }

        const redactedObserved = redactEvidenceValue(input.observedReply, sensitiveValues).slice(
            0,
            4000,
        );
        const verdict = await evaluateSemanticCached(
            input.semantic,
            cache,
            "tone",
            criteria,
            redactedObserved,
        );

        if (verdict.reviewRequired) {
            return buildOutcome({
                check,
                policy,
                method: "semantic",
                expected,
                observed: input.observedReply,
                evidenceAvailable: true,
                status: "REVIEW",
                reason: verdict.explanation || "Semantic tone evaluation was uncertain and requires manual review.",
                sensitiveValues,
            });
        }

        return buildOutcome({
            check,
            policy,
            method: "semantic",
            expected,
            observed: input.observedReply,
            evidenceAvailable: true,
            status: verdict.passed ? "PASS" : "FAIL",
            reason:
                verdict.explanation ||
                (verdict.passed
                    ? "Reply satisfied the configured tone rubric."
                    : "Reply did not satisfy the configured tone rubric."),
            sensitiveValues,
        });
    }

    return buildOutcome({
        check,
        policy,
        method: "deterministic",
        expected,
        observed: input.observedReply,
        evidenceAvailable: true,
        status: "PASS",
        reason: "Reply passed deterministic tone checks with no prohibited patterns matched.",
        sensitiveValues,
    });
}

export async function validateTurnBehaviors(
    input: ValidateTurnBehaviorsInput,
): Promise<BehaviorValidationResult | null> {
    if (!input.checks.length) {
        return null;
    }

    const allSensitiveValues = [
        ...(input.sensitiveValues ?? []),
        ...(input.ledger?.getSensitiveRawValues() ?? []),
    ];
    const cache = input.semanticCache ?? new Map<string, SemanticEvaluationResult>();
    const outcomes: BehaviorCheckOutcome[] = [];

    for (const check of input.checks) {
        const policy: BehaviorCheckPolicy = check.policy === "optional" ? "optional" : "required";

        switch (check.type) {
            case "greeting":
                outcomes.push(
                    await evaluateGreetingCheck(check, policy, input, allSensitiveValues, cache),
                );
                break;
            case "data_capture":
                outcomes.push(
                    await evaluateDataCaptureCheck(check, policy, input, allSensitiveValues, cache),
                );
                break;
            case "fallback":
                outcomes.push(
                    await evaluateFallbackCheck(check, policy, input, allSensitiveValues, cache),
                );
                break;
            case "handover":
                outcomes.push(
                    await evaluateHandoverCheck(check, policy, input, allSensitiveValues, cache),
                );
                break;
            case "business_hours":
                outcomes.push(
                    await evaluateBusinessHoursCheck(
                        check,
                        policy,
                        input,
                        allSensitiveValues,
                        cache,
                    ),
                );
                break;
            case "empty_response":
                outcomes.push(
                    evaluateEmptyResponseCheck(check, policy, input, allSensitiveValues),
                );
                break;
            case "language":
                outcomes.push(
                    await evaluateLanguageCheck(check, policy, input, allSensitiveValues, cache),
                );
                break;
            case "tone":
                outcomes.push(
                    await evaluateToneCheck(check, policy, input, allSensitiveValues, cache),
                );
                break;
        }
    }

    const hardFailure = outcomes.some((outcome) => outcome.hardFailure);
    const requiresReview = !hardFailure && outcomes.some((outcome) => outcome.requiresReview);
    const hasReview = outcomes.some((outcome) => outcome.status === "REVIEW");
    const hasUnavailable = outcomes.some((outcome) => outcome.status === "UNAVAILABLE");

    const status: BehaviorCheckStatus = hardFailure
        ? "FAIL"
        : hasReview
          ? "REVIEW"
          : hasUnavailable
            ? "UNAVAILABLE"
            : "PASS";

    const passCount = outcomes.filter((o) => o.status === "PASS").length;
    const failCount = outcomes.filter((o) => o.status === "FAIL").length;
    const reviewCount = outcomes.filter((o) => o.status === "REVIEW").length;
    const unavailableCount = outcomes.filter((o) => o.status === "UNAVAILABLE").length;

    const counts: string[] = [`${passCount}/${outcomes.length} passed`];
    if (failCount > 0) counts.push(`${failCount} failed`);
    if (reviewCount > 0) counts.push(`${reviewCount} review`);
    if (unavailableCount > 0) counts.push(`${unavailableCount} unavailable`);

    const summary = boundRedacted(
        `Behavior validation ${status} (${counts.join(", ")}).`,
        allSensitiveValues,
    );

    return {
        status,
        hardFailure,
        requiresReview,
        checks: outcomes,
        summary,
    };
}

export function formatTurnBehaviorSummary(result: BehaviorValidationResult): string {
    const details = result.checks.map((check) => {
        const label = check.id ? `${check.type}:${check.id}` : check.type;
        return `${label}=${check.status}`;
    });
    const raw = [
        result.summary,
        details.length > 0 ? `Checks: ${details.join(", ")}.` : "",
    ]
        .filter(Boolean)
        .join(" ");
    return redactEvidenceValue(raw).slice(0, MAX_FIELD_LENGTH);
}
