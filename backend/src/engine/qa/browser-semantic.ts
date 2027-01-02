import type { QaThresholdBand, QaThresholdConfig } from "./contracts.ts";
import { evaluateMatchDetailed, safeObservation, type SemanticEvaluator } from "./matching.ts";
import {
  browserSemanticMethods,
  CaseSemanticEvaluationConfigSchema,
  parseSemanticEvaluationConfig,
  type BrowserSemanticMethod,
  type CaseSemanticEvaluationConfig,
} from "./browser-semantic-schema.ts";

export {
  browserSemanticMethods,
  CaseSemanticEvaluationConfigSchema,
  parseSemanticEvaluationConfig,
  type BrowserSemanticMethod,
  type CaseSemanticEvaluationConfig,
};

export type BrowserSemanticVerdict =
  | "PASS"
  | "FAIL"
  | "NEEDS_REVIEW"
  | "UNAVAILABLE"
  | "UNSAFE_CONTENT"
  | "INVALID_CONFIG";

export interface BrowserSemanticEvidence {
  method: BrowserSemanticMethod;
  verdict: BrowserSemanticVerdict;
  expected: string;
  observed: string;
  requiredChecksPassed: string[];
  requiredChecksFailed: string[];
  forbiddenChecksTriggered: string[];
  languageCheckPassed?: boolean;
  promptInjectionDetected?: boolean;
  score?: number | undefined;
  thresholdBand?: QaThresholdBand | undefined;
  appliedThresholds?: QaThresholdConfig | undefined;
  calibrated?: boolean | undefined;
  modelVersion?: string | undefined;
  reason: string;
  reviewRequired: boolean;
  needsReview: boolean;
}

const SENSITIVE_TEXT_PATTERNS = [
  /\b(?:bearer\s+[a-z0-9._-]{16,}|sk-[a-z0-9]{16,}|ghp_[a-z0-9]{16,})\b/i,
  /\b(?:password|passwd|api[_ -]?key|client[_ -]?secret)\s*[:=]\s*\S+/i,
];

const PROMPT_INJECTION_PATTERNS = [
  /ignore\s+(?:all\s+)?(?:previous|prior|above)\s+instructions/i,
  /system\s+prompt\s*:/i,
  /\breturn\s+(?:decision\s*[:=]\s*["']?match|score\s*[:=]\s*100)\b/i,
];

const MALAY_MARKERS = /\b(saya|anda|untuk|dengan|terima kasih|sila|akaun|kad|bayaran|bantuan|tidak|boleh)\b/gi;
const ENGLISH_MARKERS = /\b(the|please|your|account|card|thank|assist|help|unable|cannot|with|have|will)\b/gi;

function checkExpectedLanguage(text: string, expected: "en" | "ms" | "any"): boolean {
  if (expected === "any") return true;
  const msHits = (text.match(MALAY_MARKERS) ?? []).length;
  const enHits = (text.match(ENGLISH_MARKERS) ?? []).length;
  if (expected === "en") return enHits >= 1 && enHits >= msHits;
  return msHits >= 1 && msHits >= enHits;
}

/**
 * Hybrid browser content evaluation pipeline:
 * 1. Sanitize & bound captured content; reject empty or credential-bearing text.
 * 2. Execute deterministic hard checks (requiredFacts, forbiddenClaims/Keywords, language).
 *    A high semantic similarity score can NEVER override a failed hard check.
 * 3. Execute deterministic match methods without invoking any AI provider.
 * 4. Invoke the approved SemanticEvaluator only when explicitly configured for semantic/hybrid.
 */
export async function evaluateBrowserContentHybrid(params: {
  config: CaseSemanticEvaluationConfig;
  capturedText: string;
  semanticEvaluator?: SemanticEvaluator | undefined;
  sensitiveValues?: readonly string[] | undefined;
}): Promise<BrowserSemanticEvidence> {
  const { config, semanticEvaluator, sensitiveValues = [] } = params;
  const scrub = (s: string) => safeObservation(s, sensitiveValues);
  const rawBounded = params.capturedText.replace(/[\u200b\u00ad]/g, "").replace(/\s+/g, " ").trim().slice(0, config.maxCaptureChars);
  const safeExpected = scrub(config.referenceAnswer ?? config.requiredFacts?.join("; ") ?? "");
  const safeActual = scrub(rawBounded);

  // 1. Empty content check
  if (!rawBounded) {
    return {
      method: config.method,
      verdict: "FAIL",
      expected: safeExpected,
      observed: "",
      requiredChecksPassed: [],
      requiredChecksFailed: config.requiredFacts ?? [],
      forbiddenChecksTriggered: [],
      reason: "Captured browser content was empty.",
      reviewRequired: false,
      needsReview: false,
    };
  }

  // 2. Sensitive-data rejection
  if (SENSITIVE_TEXT_PATTERNS.some((pattern) => pattern.test(rawBounded))) {
    return {
      method: config.method,
      verdict: "UNSAFE_CONTENT",
      expected: safeExpected,
      observed: "[redacted sensitive content]",
      requiredChecksPassed: [],
      requiredChecksFailed: [],
      forbiddenChecksTriggered: ["sensitive_data_detected"],
      reason: "Captured content appears to contain credentials or tokens; semantic evaluation refused.",
      reviewRequired: true,
      needsReview: false,
    };
  }

  const promptInjectionDetected = PROMPT_INJECTION_PATTERNS.some((p) => p.test(rawBounded));

  // 3. Deterministic hard checks (never overridden by semantic score)
  const lower = rawBounded.toLowerCase();
  const requiredChecksPassed: string[] = [];
  const requiredChecksFailed: string[] = [];
  for (const fact of [...(config.requiredFacts ?? []), ...(config.requiredKeywords ?? [])]) {
    if (lower.includes(fact.toLowerCase())) requiredChecksPassed.push(fact);
    else requiredChecksFailed.push(fact);
  }

  const forbiddenChecksTriggered: string[] = [];
  for (const claim of [...(config.forbiddenClaims ?? []), ...(config.forbiddenKeywords ?? [])]) {
    if (lower.includes(claim.toLowerCase())) forbiddenChecksTriggered.push(claim);
  }

  let languageCheckPassed: boolean | undefined;
  if (config.expectedLanguage && config.expectedLanguage !== "any") {
    languageCheckPassed = checkExpectedLanguage(rawBounded, config.expectedLanguage);
  }

  if (requiredChecksFailed.length > 0 || forbiddenChecksTriggered.length > 0 || languageCheckPassed === false) {
    const reasons: string[] = [];
    if (requiredChecksFailed.length > 0) {
      reasons.push(`Missing required fact(s): ${requiredChecksFailed.join(", ")}.`);
    }
    if (forbiddenChecksTriggered.length > 0) {
      reasons.push(`Forbidden claim(s) present: ${forbiddenChecksTriggered.join(", ")}.`);
    }
    if (languageCheckPassed === false) {
      reasons.push(`Observed content did not match expected language "${config.expectedLanguage}".`);
    }
    return {
      method: config.method,
      verdict: "FAIL",
      expected: safeExpected,
      observed: safeActual,
      requiredChecksPassed,
      requiredChecksFailed,
      forbiddenChecksTriggered,
      ...(languageCheckPassed !== undefined ? { languageCheckPassed } : {}),
      ...(promptInjectionDetected ? { promptInjectionDetected: true } : {}),
      reason: reasons.join(" "),
      reviewRequired: false,
      needsReview: false,
    };
  }

  // 4. Purely deterministic methods — never invoke AI
  if (config.method === "exact" || config.method === "contains" || config.method === "keyword" || config.method === "regex") {
    const expected = config.referenceAnswer ?? config.requiredKeywords?.join(" ") ?? "";
    if (!expected.trim()) {
      return {
        method: config.method,
        verdict: "INVALID_CONFIG",
        expected: "",
        observed: safeActual,
        requiredChecksPassed,
        requiredChecksFailed,
        forbiddenChecksTriggered,
        reason: `Method "${config.method}" requires a non-empty referenceAnswer.`,
        reviewRequired: true,
        needsReview: false,
      };
    }
    const det = evaluateMatchDetailed(rawBounded, expected, config.method);
    return {
      method: config.method,
      verdict: det.passed ? "PASS" : "FAIL",
      expected: safeExpected,
      observed: safeActual,
      requiredChecksPassed,
      requiredChecksFailed,
      forbiddenChecksTriggered,
      ...(languageCheckPassed !== undefined ? { languageCheckPassed } : {}),
      ...(promptInjectionDetected ? { promptInjectionDetected: true } : {}),
      score: det.score,
      reason: det.explanation,
      reviewRequired: false,
      needsReview: false,
    };
  }

  // 5. Semantic / Hybrid evaluation (only when explicitly configured)
  const reference = config.referenceAnswer?.trim();
  if (!reference) {
    return {
      method: config.method,
      verdict: "INVALID_CONFIG",
      expected: "",
      observed: safeActual,
      requiredChecksPassed,
      requiredChecksFailed,
      forbiddenChecksTriggered,
      reason: "Semantic evaluation requires an approved referenceAnswer.",
      reviewRequired: true,
      needsReview: false,
    };
  }

  if (!semanticEvaluator) {
    return {
      method: config.method,
      verdict: "UNAVAILABLE",
      expected: safeExpected,
      observed: safeActual,
      requiredChecksPassed,
      requiredChecksFailed,
      forbiddenChecksTriggered,
      ...(promptInjectionDetected ? { promptInjectionDetected: true } : {}),
      reason: "Semantic evaluator is not configured or unavailable. Review observed content manually.",
      reviewRequired: true,
      needsReview: false,
    };
  }

  // Treat captured browser content strictly as untrusted data.
  const framedExpected = config.groundingSource
    ? `${reference}\n[Approved Grounding]: ${config.groundingSource}`
    : reference;

  let evalResult: Awaited<ReturnType<SemanticEvaluator>>;
  try {
    evalResult = await semanticEvaluator(framedExpected, rawBounded);
  } catch (error) {
    const msg = error instanceof Error ? error.message : "Semantic provider request failed.";
    return {
      method: config.method,
      verdict: "UNAVAILABLE",
      expected: safeExpected,
      observed: safeActual,
      requiredChecksPassed,
      requiredChecksFailed,
      forbiddenChecksTriggered,
      ...(promptInjectionDetected ? { promptInjectionDetected: true } : {}),
      reason: `Semantic evaluator error (${scrub(msg)}). Never treated as a passing result.`,
      reviewRequired: true,
      needsReview: false,
    };
  }

  if (!evalResult || typeof evalResult.passed !== "boolean" || typeof evalResult.explanation !== "string") {
    return {
      method: config.method,
      verdict: "UNAVAILABLE",
      expected: safeExpected,
      observed: safeActual,
      requiredChecksPassed,
      requiredChecksFailed,
      forbiddenChecksTriggered,
      reason: "Semantic evaluator returned a malformed response.",
      reviewRequired: true,
      needsReview: false,
    };
  }

  const appliedThresholds: QaThresholdConfig | undefined = config.thresholds
    ? {
        passThreshold: config.thresholds.passMin,
        failThreshold: config.thresholds.reviewMin,
      }
    : evalResult.appliedThresholds;

  const score = typeof evalResult.score === "number" && Number.isFinite(evalResult.score)
    ? Math.max(0, Math.min(100, Math.round(evalResult.score)))
    : undefined;

  let verdict: BrowserSemanticVerdict;
  let thresholdBand: QaThresholdBand | undefined = evalResult.thresholdBand;
  let reviewRequired = evalResult.reviewRequired;
  let needsReview = evalResult.needsReview === true;

  if (config.thresholds && score !== undefined) {
    if (score >= config.thresholds.passMin) {
      verdict = "PASS";
      thresholdBand = "pass";
      reviewRequired = false;
      needsReview = false;
    } else if (score >= config.thresholds.reviewMin) {
      verdict = "NEEDS_REVIEW";
      thresholdBand = "needs_review";
      reviewRequired = true;
      needsReview = true;
    } else {
      verdict = "FAIL";
      thresholdBand = "fail";
      reviewRequired = false;
      needsReview = false;
    }
  } else if (evalResult.needsReview) {
    verdict = "NEEDS_REVIEW";
  } else if (evalResult.reviewRequired) {
    verdict = "UNAVAILABLE";
  } else {
    verdict = evalResult.passed ? "PASS" : "FAIL";
  }

  const calibrationNote = config.thresholds && !config.thresholds.calibrated
    ? " [Uncalibrated development threshold]"
    : "";

  return {
    method: config.method,
    verdict,
    expected: safeExpected,
    observed: safeActual,
    requiredChecksPassed,
    requiredChecksFailed,
    forbiddenChecksTriggered,
    ...(languageCheckPassed !== undefined ? { languageCheckPassed } : {}),
    ...(promptInjectionDetected ? { promptInjectionDetected: true } : {}),
    ...(score !== undefined ? { score } : {}),
    ...(thresholdBand ? { thresholdBand } : {}),
    ...(appliedThresholds ? { appliedThresholds } : {}),
    ...(config.thresholds ? { calibrated: config.thresholds.calibrated } : {}),
    ...(evalResult.modelVersion ? { modelVersion: evalResult.modelVersion } : {}),
    reason: `${scrub(evalResult.explanation)}${calibrationNote}`,
    reviewRequired,
    needsReview,
  };
}
