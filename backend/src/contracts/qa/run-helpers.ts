import type { AutoFailureClassification, OutcomeStatus } from "./contracts.ts";

export const QA_RESULTS_BUCKET = "qa-workbench-results";
export const EXCEL_MIME =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
export const CLASSIFIABLE_OUTCOMES: ReadonlySet<OutcomeStatus> = new Set<OutcomeStatus>([
  "FAIL",
  "ERROR",
  "FLAKY",
  "BLOCKED",
]);

export function scrubAutoFailureClassification(
  classification: AutoFailureClassification,
  scrub: (text: string) => string,
): AutoFailureClassification {
  return {
    ...classification,
    reason: scrub(classification.reason),
    evidenceRefs: classification.evidenceRefs.map((ref) => scrub(ref)),
    ...(classification.aiFallbackReason !== undefined
      ? { aiFallbackReason: scrub(classification.aiFallbackReason) }
      : {}),
    ...(classification.selectionRule !== undefined
      ? { selectionRule: scrub(classification.selectionRule) }
      : {}),
    ...(classification.attemptClassifications !== undefined
      ? {
          attemptClassifications: classification.attemptClassifications.map((entry) => ({
            ...entry,
            reason: scrub(entry.reason),
            evidenceRefs: entry.evidenceRefs.map((ref) => scrub(ref)),
          })),
        }
      : {}),
  };
}

export function normalizeOrigins(raw: string): string[] {
  const origins = new Set<string>();
  for (const entry of raw.split(",").map((s) => s.trim()).filter(Boolean)) {
    try {
      const parsed = new URL(entry);
      if (
        ["http:", "https:"].includes(parsed.protocol)
        && parsed.hostname
        && !parsed.username
        && !parsed.password
      ) {
        origins.add(parsed.origin);
      }
    } catch {
      // Skip malformed URLs
    }
  }
  return Array.from(origins);
}

export function normalizeAllowedOriginsStrict(raw: string): string {
  const origins = new Set<string>();
  for (const entry of raw.split(",").map((s) => s.trim()).filter(Boolean)) {
    let parsed: URL;
    try {
      parsed = new URL(entry);
    } catch {
      throw new Error("Invalid origin. Provide HTTP(S) URLs or origins.");
    }
    if (
      !["http:", "https:"].includes(parsed.protocol)
      || !parsed.hostname
      || parsed.username
      || parsed.password
    ) {
      throw new Error("Allowed origins must be HTTP(S) origins without credentials.");
    }
    origins.add(parsed.origin);
  }
  return Array.from(origins).join(",");
}

const HTTP_URL_PATTERN = /https?:\/\/[^\s"'<>`)\]},;]+/gi;

export function extractOriginsFromTexts(texts: Iterable<string | null | undefined>): string[] {
  const origins = new Set<string>();
  for (const text of texts) {
    if (!text || !text.includes("http")) continue;
    const matches = text.match(HTTP_URL_PATTERN);
    if (!matches) continue;
    for (const rawUrl of matches) {
      const cleaned = rawUrl.replace(/[.,;:]+$/, "");
      try {
        const parsed = new URL(cleaned);
        if (
          ["http:", "https:"].includes(parsed.protocol)
          && parsed.hostname
          && !parsed.username
          && !parsed.password
        ) {
          origins.add(parsed.origin);
        }
      } catch {
        // Ignore malformed URLs
      }
    }
  }
  return Array.from(origins);
}
