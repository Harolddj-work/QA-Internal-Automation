import type {
  BehaviorCheckConfig,
  BehaviorCheckPolicy,
} from "@qa/backend/contracts/qa/contracts";
import { redactEvidenceValue } from "@qa/backend/contracts/execution/evidence";
import type { SemanticEvaluationResult } from "../matching.ts";
import type { BehaviorCheckOutcome } from "@qa/backend/contracts/execution/results";
import {
  boundRedacted,
  buildOutcome,
  evaluateApprovedAnswers,
  evaluateSemanticCached,
  findProhibitedMatch,
  normalizeLanguageCode,
  resolveMatchingMethod,
  type ReplyLanguageSignals,
  type ValidateTurnBehaviorsInput,
} from "./shared.ts";

interface LatinLanguageHitDetail {
  lang: string;
  hits: Set<string>;
}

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


export function evaluateEmptyResponseCheck(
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

export async function evaluateLanguageCheck(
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

export async function evaluateToneCheck(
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

