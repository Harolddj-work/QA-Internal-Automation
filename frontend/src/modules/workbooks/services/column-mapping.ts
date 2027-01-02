import {
  CANONICAL_FIELD_DEFINITIONS,
  REQUIRED_CANONICAL_FIELDS,
} from "../../../shared/constants/import-constants.ts";
import type { CanonicalImportField, ColumnMapping } from "../../../shared/types/import.ts";
import {
  normalizeHeaderText,
  singularizeHeaderText,
} from "./header-detection.ts";

export interface ColumnDescriptor {
  index: number;
  rawHeader: string;
  normalizedHeader: string;
  storageKey: string;
  isBlank: boolean;
  isDuplicate: boolean;
}

export interface HeaderAnalysis {
  descriptors: ColumnDescriptor[];
  blankColumnNumbers: number[];
  duplicateHeaderNames: string[];
}

export interface AutoMappingResult {
  mapping: ColumnMapping;
  ambiguousFields: Partial<Record<CanonicalImportField, string[]>>;
  missingRequiredFields: CanonicalImportField[];
  needsMappingConfirmation: boolean;
  confidence: "high" | "medium" | "low";
}

export function createEmptyMapping(): ColumnMapping {
  return {
    testCaseId: null,
    title: null,
    preconditions: null,
    steps: null,
    expectedResult: null,
    testData: null,
    priority: null,
    tags: null,
  };
}

/**
 * Analyzes header cells while preserving every column (including blanks and duplicates)
 * under distinct storage keys so no original source values are overwritten.
 */
export function analyzeHeaderRow(
  rawHeaderRow: readonly string[],
  dataRows: readonly (readonly string[])[],
): HeaderAnalysis {
  const maxCols = Math.max(
    rawHeaderRow.length,
    ...dataRows.map((row) => row.length),
    0,
  );

  // Trim trailing completely-empty columns beyond rawHeaderRow that also have no data
  let effectiveCols = maxCols;
  while (effectiveCols > 0) {
    const colIdx = effectiveCols - 1;
    const headerVal = (rawHeaderRow[colIdx] ?? "").trim();
    const hasDataInCol = dataRows.some(
      (row) => (row[colIdx] ?? "").trim().length > 0,
    );
    if (headerVal.length > 0 || hasDataInCol) {
      break;
    }
    effectiveCols -= 1;
  }

  const seenCounts = new Map<string, number>();
  const duplicateSet = new Set<string>();
  const blankColumnNumbers: number[] = [];
  const descriptors: ColumnDescriptor[] = [];

  for (let i = 0; i < effectiveCols; i += 1) {
    const rawHeader = (rawHeaderRow[i] ?? "")
      .replace(/[\u00A0\u2007\u202F]/g, " ")
      .trim();
    const isBlank = rawHeader.length === 0;

    if (isBlank) {
      blankColumnNumbers.push(i + 1);
      descriptors.push({
        index: i,
        rawHeader: "",
        normalizedHeader: "",
        storageKey: `(Blank Column ${i + 1})`,
        isBlank: true,
        isDuplicate: false,
      });
      continue;
    }

    const norm = normalizeHeaderText(rawHeader);
    const prevCount = seenCounts.get(norm) ?? 0;
    const nextCount = prevCount + 1;
    seenCounts.set(norm, nextCount);

    const isDuplicate = nextCount > 1;
    if (isDuplicate) {
      duplicateSet.add(rawHeader);
    }

    const storageKey =
      nextCount === 1 ? rawHeader : `${rawHeader} (${nextCount})`;

    descriptors.push({
      index: i,
      rawHeader,
      normalizedHeader: norm,
      storageKey,
      isBlank: false,
      isDuplicate,
    });
  }

  return {
    descriptors,
    blankColumnNumbers,
    duplicateHeaderNames: Array.from(duplicateSet),
  };
}

function matchesAny(normalized: string, candidates: readonly string[]): boolean {
  const singular = singularizeHeaderText(normalized);
  return candidates.some((candidate) => {
    const normCandidate = normalizeHeaderText(candidate);
    return (
      normalized === normCandidate ||
      singular === singularizeHeaderText(normCandidate)
    );
  });
}

/**
 * Automatically maps recognized source columns to canonical test-case fields.
 * Ambiguous matches (e.g. `Description`, defect-tracker schemas, or multiple
 * competing candidates) flag confirmation instead of silently guessing wrong.
 */
export function autoMapColumns(
  descriptors: readonly ColumnDescriptor[],
  options: { isDefectTrackerLike: boolean; isHeaderUncertain: boolean },
): AutoMappingResult {
  const mapping = createEmptyMapping();
  const usedColumns = new Set<string>();
  const ambiguousFields: Partial<Record<CanonicalImportField, string[]>> = {};

  const nonBlank = descriptors.filter((d) => !d.isBlank);

  // Pass 1: exact canonical matches
  for (const def of CANONICAL_FIELD_DEFINITIONS) {
    const matches = nonBlank.filter(
      (d) =>
        !usedColumns.has(d.storageKey) &&
        matchesAny(d.normalizedHeader, def.exactNames),
    );
    if (matches.length === 1) {
      const chosen = matches[0]!;
      mapping[def.field] = chosen.storageKey;
      usedColumns.add(chosen.storageKey);
    } else if (matches.length > 1) {
      ambiguousFields[def.field] = matches.map((m) => m.storageKey);
    }
  }

  // Pass 2: strong unambiguous aliases
  for (const def of CANONICAL_FIELD_DEFINITIONS) {
    if (mapping[def.field] !== null) {
      continue;
    }
    const matches = nonBlank.filter(
      (d) =>
        !usedColumns.has(d.storageKey) &&
        matchesAny(d.normalizedHeader, def.aliases),
    );
    if (matches.length === 1) {
      const chosen = matches[0]!;
      mapping[def.field] = chosen.storageKey;
      usedColumns.add(chosen.storageKey);
    } else if (matches.length > 1) {
      // Pick first as tentative suggestion, but require user confirmation
      const chosen = matches[0]!;
      mapping[def.field] = chosen.storageKey;
      usedColumns.add(chosen.storageKey);
      ambiguousFields[def.field] = matches.map((m) => m.storageKey);
    }
  }

  // Pass 3: ambiguous aliases (never silently assign defect descriptions as steps/title)
  for (const def of CANONICAL_FIELD_DEFINITIONS) {
    if (mapping[def.field] !== null) {
      continue;
    }
    const matches = nonBlank.filter(
      (d) =>
        !usedColumns.has(d.storageKey) &&
        matchesAny(d.normalizedHeader, def.ambiguousAliases),
    );
    if (matches.length > 0) {
      ambiguousFields[def.field] = matches.map((m) => m.storageKey);

      // For non-defect-tracker sheets with a single optional ambiguous match,
      // pre-fill optional fields (testData/priority/tags) OR title only when not a defect tracker,
      // while keeping needsMappingConfirmation = true so the user confirms!
      if (!options.isDefectTrackerLike && matches.length === 1) {
        const chosen = matches[0]!;
        mapping[def.field] = chosen.storageKey;
        usedColumns.add(chosen.storageKey);
      }
    }
  }

  const missingRequiredFields = REQUIRED_CANONICAL_FIELDS.filter(
    (field) => !mapping[field],
  );

  const hasAmbiguity = Object.keys(ambiguousFields).length > 0;
  const needsMappingConfirmation =
    missingRequiredFields.length > 0 ||
    hasAmbiguity ||
    options.isDefectTrackerLike ||
    options.isHeaderUncertain;

  const confidence: "high" | "medium" | "low" =
    !needsMappingConfirmation
      ? "high"
      : missingRequiredFields.length === 0
        ? "medium"
        : "low";

  return {
    mapping,
    ambiguousFields,
    missingRequiredFields,
    needsMappingConfirmation,
    confidence,
  };
}

/**
 * Checks whether a user-supplied mapping assigns the same source column
 * to more than one canonical field.
 */
export function findDuplicateColumnAssignments(
  mapping: ColumnMapping,
): Array<{ column: string; fields: CanonicalImportField[] }> {
  const byColumn = new Map<string, CanonicalImportField[]>();

  for (const [field, column] of Object.entries(mapping) as Array<
    [CanonicalImportField, string | null]
  >) {
    if (!column) {
      continue;
    }
    const list = byColumn.get(column) ?? [];
    list.push(field);
    byColumn.set(column, list);
  }

  const conflicts: Array<{ column: string; fields: CanonicalImportField[] }> = [];
  for (const [column, fields] of byColumn.entries()) {
    if (fields.length > 1) {
      conflicts.push({ column, fields });
    }
  }
  return conflicts;
}
