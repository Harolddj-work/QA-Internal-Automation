import {
  failureCategories,
  type AutoFailureClassification,
  type FailureClassificationOverrideRecord,
  type FailureClassificationSource,
} from "../../../../apps/worker/src/qa/contracts.ts";

export type FailureCategory = (typeof failureCategories)[number];

export const UNCLASSIFIED_CATEGORY = "Unclassified" as const;

export type FailureCategoryFilter =
  | "ALL"
  | FailureCategory
  | typeof UNCLASSIFIED_CATEGORY;

const CLASSIFIABLE_FAILURE_STATUSES = new Set([
  "FAIL",
  "ERROR",
  "FLAKY",
  "BLOCKED",
]);

const VALID_CATEGORY_SET = new Set<string>(failureCategories);

export interface FailureCategoryCount {
  category: FailureCategory;
  count: number;
}

export interface FailureClassificationSummary {
  totalFailures: number;
  classifiedCount: number;
  unclassifiedCount: number;
  percentClassified: number;
  categories: FailureCategoryCount[];
}

export interface ClassifiableCaseLike {
  caseId: string;
  status: string;
  runId?: string | null;
  failureCategory?: string | null;
  autoFailureClassification?: AutoFailureClassification | null;
}

export interface ResolvedFailureClassification {
  effectiveCategory: FailureCategory | typeof UNCLASSIFIED_CATEGORY;
  originalCategory: FailureCategory | typeof UNCLASSIFIED_CATEGORY | null;
  source: FailureClassificationSource | "unclassified";
  systemReason: string | null;
  evidenceRefs: string[];
  overrideReason: string | null;
  overrideActorId: string | null;
  overrideActorEmail: string | null;
  overriddenAt: string | null;
  isOverridden: boolean;
  classifierVersion: string | null;
  attemptClassifications: NonNullable<AutoFailureClassification["attemptClassifications"]>;
  selectionRule: string | null;
}

/**
 * Returns true when a review snapshot explicitly recorded frozen failureCategory
 * metadata for its classifiable cases at certification time.
 */
export function hasFrozenSnapshotClassifications(
  items: readonly ClassifiableCaseLike[],
): boolean {
  const classifiable = items.filter((item) =>
    isClassifiableFailureStatus(item.status),
  );
  if (classifiable.length === 0) return true;
  return classifiable.some((item) =>
    Object.prototype.hasOwnProperty.call(item, "failureCategory"),
  );
}

/**
 * Extracts a caseId-keyed classification map from frozen snapshot entries.
 */
export function extractFrozenSnapshotClassifications(
  items: readonly ClassifiableCaseLike[],
): Record<string, string> {
  const map: Record<string, string> = {};
  for (const item of items) {
    if (!isClassifiableFailureStatus(item.status)) continue;
    const normalized = normalizeFailureCategory(item.failureCategory);
    if (normalized) {
      map[item.caseId] = normalized;
    }
  }
  return map;
}

export function isClassifiableFailureStatus(status: string): boolean {
  return CLASSIFIABLE_FAILURE_STATUSES.has(status);
}

export function normalizeFailureCategory(
  value: string | undefined | null,
): FailureCategory | null {
  if (typeof value !== "string") return null;
  return VALID_CATEGORY_SET.has(value) ? (value as FailureCategory) : null;
}

function lookupClassification(
  item: ClassifiableCaseLike,
  classifications: Readonly<Record<string, string>>,
  keyMode: "caseId" | "runAndCase",
): FailureCategory | null {
  const raw =
    keyMode === "runAndCase"
      ? item.runId
        ? classifications[`${item.runId}:${item.caseId}`]
        : undefined
      : classifications[item.caseId];
  return normalizeFailureCategory(raw);
}

/**
 * Computes complete failure-category counts and classification progress
 * across the entire authorized dataset (never a paginated slice).
 */
export function summarizeFailureClassifications(
  items: readonly ClassifiableCaseLike[],
  classifications: Readonly<Record<string, string>>,
  keyMode: "caseId" | "runAndCase" = "caseId",
): FailureClassificationSummary {
  const countMap = new Map<FailureCategory, number>(
    failureCategories.map((category) => [category, 0]),
  );

  let totalFailures = 0;
  let classifiedCount = 0;
  let unclassifiedCount = 0;

  for (const item of items) {
    if (!isClassifiableFailureStatus(item.status)) continue;
    totalFailures += 1;
    const category = lookupClassification(item, classifications, keyMode);
    if (category) {
      classifiedCount += 1;
      countMap.set(category, (countMap.get(category) ?? 0) + 1);
    } else {
      unclassifiedCount += 1;
    }
  }

  const percentClassified =
    totalFailures > 0 ? Math.round((classifiedCount / totalFailures) * 100) : 0;

  return {
    totalFailures,
    classifiedCount,
    unclassifiedCount,
    percentClassified,
    categories: failureCategories.map((category) => ({
      category,
      count: countMap.get(category) ?? 0,
    })),
  };
}

/**
 * Filters a list of execution cases by failure classification category.
 * Returns all items when filter is "ALL".
 */
export function filterCasesByFailureCategory<T extends ClassifiableCaseLike>(
  items: readonly T[],
  classifications: Readonly<Record<string, string>>,
  categoryFilter: FailureCategoryFilter,
  keyMode: "caseId" | "runAndCase" = "caseId",
): T[] {
  if (categoryFilter === "ALL") {
    return [...items];
  }

  return items.filter((item) => {
    if (!isClassifiableFailureStatus(item.status)) return false;
    const category = lookupClassification(item, classifications, keyMode);
    if (categoryFilter === UNCLASSIFIED_CATEGORY) {
      return category === null;
    }
    return category === categoryFilter;
  });
}

function normalizeAutoCategory(
  auto: AutoFailureClassification | null | undefined,
): FailureCategory | typeof UNCLASSIFIED_CATEGORY | null {
  if (!auto) return null;
  const normalized = normalizeFailureCategory(auto.category);
  return normalized ?? UNCLASSIFIED_CATEGORY;
}

/**
 * Resolves the effective failure classification for a single case, combining
 * automatic classification provenance with any QA manual override/reset record.
 *
 * Precedence:
 * 1. Active manual override (`manualCategory` or `overrideRecord` with action === "override")
 *    takes precedence as `effectiveCategory` while preserving `originalCategory`,
 *    `systemReason`, `evidenceRefs`, and `overrideReason`.
 * 2. Automatic classification (`item.autoFailureClassification`) when no manual override exists
 *    (or after a reset restores automatic provenance).
 * 3. Historical manual classification lacking `autoFailureClassification` reports
 *    `source: "historical"` (never fabricates automatic provenance).
 */
export function resolveCaseFailureClassification(
  item: ClassifiableCaseLike,
  manualCategory?: string | null,
  overrideRecord?: FailureClassificationOverrideRecord | null,
): ResolvedFailureClassification {
  const auto = item.autoFailureClassification ?? null;
  const originalCategory = normalizeAutoCategory(auto);
  const systemReason = auto?.reason ?? null;
  const evidenceRefs = Array.isArray(auto?.evidenceRefs)
    ? [...auto.evidenceRefs]
    : [];
  const classifierVersion = auto?.classifierVersion ?? null;
  const attemptClassifications = Array.isArray(auto?.attemptClassifications)
    ? [...auto.attemptClassifications]
    : [];
  const selectionRule = auto?.selectionRule ?? null;

  const isReset = overrideRecord?.action === "reset";
  const normalizedManual = normalizeFailureCategory(
    manualCategory ??
      (overrideRecord?.action === "override"
        ? overrideRecord.effectiveCategory
        : null),
  );

  // If a reset occurred and the remaining manual category (if any) equals the
  // restored automatic category, treat it as non-overridden automatic provenance.
  const treatedAsManualOverride =
    normalizedManual !== null &&
    !(isReset && auto !== null && normalizedManual === originalCategory);

  if (treatedAsManualOverride && normalizedManual !== null) {
    if (auto !== null || overrideRecord?.action === "override") {
      return {
        effectiveCategory: normalizedManual,
        originalCategory,
        source: "manual_override",
        systemReason,
        evidenceRefs,
        overrideReason:
          overrideRecord?.action === "override" ? overrideRecord.reason : null,
        overrideActorId:
          overrideRecord?.action === "override" ? overrideRecord.actorId : null,
        overrideActorEmail:
          overrideRecord?.action === "override"
            ? (overrideRecord.actorEmail ?? null)
            : null,
        overriddenAt:
          overrideRecord?.action === "override"
            ? overrideRecord.updatedAt
            : null,
        isOverridden: true,
        classifierVersion,
        attemptClassifications,
        selectionRule,
      };
    }

    // Historical run without automatic classification and without override metadata
    return {
      effectiveCategory: normalizedManual,
      originalCategory: null,
      source: "historical",
      systemReason: null,
      evidenceRefs: [],
      overrideReason: null,
      overrideActorId: null,
      overrideActorEmail: null,
      overriddenAt: null,
      isOverridden: false,
      classifierVersion: null,
      attemptClassifications: [],
      selectionRule: null,
    };
  }

  if (auto !== null) {
    const autoValidCategory = normalizeFailureCategory(auto.category);
    return {
      effectiveCategory: autoValidCategory ?? UNCLASSIFIED_CATEGORY,
      originalCategory,
      source: autoValidCategory ? auto.source : "unclassified",
      systemReason,
      evidenceRefs,
      overrideReason: null,
      overrideActorId: null,
      overrideActorEmail: null,
      overriddenAt: null,
      isOverridden: false,
      classifierVersion,
      attemptClassifications,
      selectionRule,
    };
  }

  return {
    effectiveCategory: UNCLASSIFIED_CATEGORY,
    originalCategory: null,
    source: "unclassified",
    systemReason: null,
    evidenceRefs: [],
    overrideReason: null,
    overrideActorId: null,
    overrideActorEmail: null,
    overriddenAt: null,
    isOverridden: false,
    classifierVersion: null,
    attemptClassifications: [],
    selectionRule: null,
  };
}

/**
 * Merges automatic failure classifications from execution case items with
 * manual QA classifications (`qa_failure_classifications`). Manual overrides
 * always take precedence when present, while unclassified failures without
 * overrides inherit valid automatic categories so summary counts and filters
 * reflect automatic + overridden classifications immediately.
 */
export function buildEffectiveClassificationMap(
  items: readonly ClassifiableCaseLike[],
  manualClassifications: Readonly<Record<string, string>>,
  keyMode: "caseId" | "runAndCase" = "caseId",
): Record<string, string> {
  const effective: Record<string, string> = {};
  for (const item of items) {
    if (!isClassifiableFailureStatus(item.status)) continue;
    const key =
      keyMode === "runAndCase"
        ? item.runId
          ? `${item.runId}:${item.caseId}`
          : null
        : item.caseId;
    if (!key) continue;

    const manual = normalizeFailureCategory(manualClassifications[key]);
    if (manual) {
      effective[key] = manual;
      continue;
    }

    const autoCategory = normalizeFailureCategory(
      item.autoFailureClassification?.category,
    );
    if (autoCategory) {
      effective[key] = autoCategory;
    }
  }
  return effective;
}
