import { failureCategories } from "../../../../apps/worker/src/qa/contracts.ts";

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
