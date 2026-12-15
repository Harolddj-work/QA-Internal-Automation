import {
  CANONICAL_FIELD_DEFINITIONS,
  DEFECT_TRACKER_HEADER_MARKERS,
} from "../../../shared/constants/import-constants.ts";
import type {
  CanonicalImportField,
  HeaderDetectionResult,
  HeaderRowCandidate,
} from "../../../shared/types/import.ts";

const WORD_SINGULAR_MAP: Record<string, string> = {
  results: "result",
  steps: "step",
  preconditions: "precondition",
  prerequisites: "prerequisite",
  outcomes: "outcome",
  behaviors: "behavior",
  behaviours: "behaviour",
  labels: "label",
  tags: "tag",
  categories: "category",
  cases: "case",
  scenarios: "scenario",
  inputs: "input",
  actions: "action",
  instructions: "instruction",
  ids: "id",
};

/**
 * Normalizes a header cell by stripping non-breaking/zero-width spaces,
 * converting punctuation and underscores to spaces, collapsing whitespace,
 * and lowercasing.
 */
export function normalizeHeaderText(raw: string): string {
  return raw
    .replace(/[\u00A0\u2007\u202F]/g, " ")
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .replace(/[_/\\.\-:;()[\]]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

export function singularizeHeaderText(normalized: string): string {
  if (!normalized) {
    return "";
  }
  return normalized
    .split(" ")
    .map((word) => WORD_SINGULAR_MAP[word] ?? word)
    .join(" ");
}

function matchesHeaderVariant(normalized: string, candidates: readonly string[]): boolean {
  const singular = singularizeHeaderText(normalized);
  return candidates.some((candidate) => {
    const normCandidate = normalizeHeaderText(candidate);
    return (
      normalized === normCandidate ||
      singular === singularizeHeaderText(normCandidate)
    );
  });
}

interface CellHeaderClassification {
  canonicalField: CanonicalImportField | null;
  matchTier: "exact" | "alias" | "ambiguous" | "defect" | "none";
  score: number;
}

function classifyHeaderCell(raw: string): CellHeaderClassification {
  const normalized = normalizeHeaderText(raw);
  if (!normalized) {
    return { canonicalField: null, matchTier: "none", score: 0 };
  }

  for (const def of CANONICAL_FIELD_DEFINITIONS) {
    if (matchesHeaderVariant(normalized, def.exactNames)) {
      return { canonicalField: def.field, matchTier: "exact", score: 5 };
    }
  }

  for (const def of CANONICAL_FIELD_DEFINITIONS) {
    if (matchesHeaderVariant(normalized, def.aliases)) {
      return { canonicalField: def.field, matchTier: "alias", score: 3.5 };
    }
  }

  if (matchesHeaderVariant(normalized, DEFECT_TRACKER_HEADER_MARKERS)) {
    return { canonicalField: null, matchTier: "defect", score: 2.5 };
  }

  for (const def of CANONICAL_FIELD_DEFINITIONS) {
    if (matchesHeaderVariant(normalized, def.ambiguousAliases)) {
      return { canonicalField: def.field, matchTier: "ambiguous", score: 2 };
    }
  }

  return { canonicalField: null, matchTier: "none", score: 0 };
}

function countNonEmptyCells(row: readonly string[]): number {
  let count = 0;
  for (const cell of row) {
    if (normalizeHeaderText(cell).length > 0 || cell.trim().length > 0) {
      count += 1;
    }
  }
  return count;
}

/**
 * Inspects an initial range of rows to identify the most likely header row
 * without mistaking title/introductory rows for column headers.
 */
export function detectHeaderRow(
  rows: readonly (readonly string[])[],
  maxRowsToInspect = 15,
): HeaderDetectionResult {
  const limit = Math.min(rows.length, maxRowsToInspect);
  const candidates: HeaderRowCandidate[] = [];

  for (let rowIndex = 0; rowIndex < limit; rowIndex += 1) {
    const row = rows[rowIndex] ?? [];
    const trimmedCells = row.map((cell) =>
      cell.replace(/[\u00A0\u2007\u202F]/g, " ").trim(),
    );
    const nonEmptyCells = trimmedCells.filter((c) => c.length > 0);
    if (nonEmptyCells.length === 0) {
      continue;
    }

    const uniqueNormalized = new Set(
      nonEmptyCells.map((c) => normalizeHeaderText(c)).filter(Boolean),
    );

    let score = 0;
    const matchedFields = new Set<CanonicalImportField>();
    let defectMarkerCount = 0;
    let strongTestCaseMatches = 0;

    for (const cell of nonEmptyCells) {
      const classified = classifyHeaderCell(cell);
      score += classified.score;
      if (classified.canonicalField) {
        matchedFields.add(classified.canonicalField);
        if (classified.matchTier === "exact" || classified.matchTier === "alias") {
          strongTestCaseMatches += 1;
        }
      }
      if (classified.matchTier === "defect") {
        defectMarkerCount += 1;
      }
    }

    // Penalize single-cell title/banner rows (e.g. "Megaworld Cognigy UAT (Defect Tracker)")
    if (nonEmptyCells.length === 1) {
      score -= 10;
    } else if (nonEmptyCells.length === 2 && matchedFields.size === 0) {
      score -= 4;
    } else if (nonEmptyCells.length >= 3) {
      score += 2;
    }

    // Reward unique column headers
    if (nonEmptyCells.length >= 2 && uniqueNormalized.size === nonEmptyCells.length) {
      score += 1.5;
    }

    // Reward rows followed closely by populated data rows
    for (let lookahead = 1; lookahead <= 2; lookahead += 1) {
      const nextRow = rows[rowIndex + lookahead];
      if (nextRow && countNonEmptyCells(nextRow) >= 2) {
        score += 1;
        break;
      }
    }

    // Slight preference for earlier rows on exact ties
    score -= rowIndex * 0.05;

    candidates.push({
      rowIndex,
      rowNumber: rowIndex + 1,
      headers: trimmedCells,
      score: Math.round(score * 100) / 100,
      matchedCanonicalFields: Array.from(matchedFields),
    });

    // Attach defect/strong metadata via separate pass on selected candidate
    void defectMarkerCount;
    void strongTestCaseMatches;
  }

  if (candidates.length === 0) {
    return {
      selectedRowIndex: 0,
      selectedRowNumber: 1,
      confidence: "low",
      isUncertain: true,
      isDefectTrackerLike: false,
      reason: "No non-empty rows were found in the selected worksheet.",
      candidates: [],
    };
  }

  const sorted = [...candidates].sort((a, b) => b.score - a.score);
  const best = sorted[0]!;
  const second = sorted[1];

  const bestRow = rows[best.rowIndex] ?? [];
  let defectMarkers = 0;
  let hasTestStepsHeader = false;
  let hasExpectedHeader = false;

  for (const cell of bestRow) {
    const norm = normalizeHeaderText(cell);
    if (!norm) {
      continue;
    }
    if (matchesHeaderVariant(norm, DEFECT_TRACKER_HEADER_MARKERS)) {
      defectMarkers += 1;
    }
    const stepsDef = CANONICAL_FIELD_DEFINITIONS.find((d) => d.field === "steps");
    const expectedDef = CANONICAL_FIELD_DEFINITIONS.find(
      (d) => d.field === "expectedResult",
    );
    if (
      stepsDef &&
      (matchesHeaderVariant(norm, stepsDef.exactNames) ||
        matchesHeaderVariant(norm, stepsDef.aliases))
    ) {
      hasTestStepsHeader = true;
    }
    if (
      expectedDef &&
      (matchesHeaderVariant(norm, expectedDef.exactNames) ||
        matchesHeaderVariant(norm, expectedDef.aliases))
    ) {
      hasExpectedHeader = true;
    }
  }

  const isDefectTrackerLike =
    defectMarkers >= 2 ||
    (defectMarkers >= 1 && (!hasTestStepsHeader || !hasExpectedHeader));

  const scoreGap = second ? best.score - second.score : best.score;
  const isCloseTie =
    Boolean(second) &&
    scoreGap <= 2 &&
    second!.matchedCanonicalFields.length > 0 &&
    second!.headers.filter(Boolean).length >= 3;

  const isUncertain =
    best.score <= 2.5 ||
    isCloseTie ||
    (best.matchedCanonicalFields.length === 0 && !isDefectTrackerLike);

  const confidence: "high" | "medium" | "low" =
    !isUncertain && best.matchedCanonicalFields.length >= 3
      ? "high"
      : !isUncertain
        ? "medium"
        : "low";

  let reason = `Detected column headers on row ${best.rowNumber}.`;
  if (best.rowNumber > 1) {
    reason = `Detected column headers on row ${best.rowNumber} (skipped ${best.rowNumber - 1} preceding title or blank row${best.rowNumber - 1 === 1 ? "" : "s"}).`;
  }
  if (isDefectTrackerLike) {
    reason +=
      " Sheet headers resemble a defect tracker rather than a standard test-case template.";
  } else if (isUncertain) {
    reason =
      "Header row detection is uncertain. Please verify or choose the correct header row.";
  }

  return {
    selectedRowIndex: best.rowIndex,
    selectedRowNumber: best.rowNumber,
    confidence,
    isUncertain,
    isDefectTrackerLike,
    reason,
    candidates: sorted.slice(0, 6),
  };
}
