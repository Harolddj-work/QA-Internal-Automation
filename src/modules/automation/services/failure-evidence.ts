import { isClassifiableFailureStatus } from "./failure-classification.ts";
import type {
  AttemptLogEntry,
  EvidenceCoverageSummary,
  FailureEvidence,
  TargetEnvironmentMetadata,
} from "../../../../apps/worker/src/execution/evidence.ts";

export type {
  AttemptLogEntry,
  EvidenceCoverageSummary,
  FailureEvidence,
  TargetEnvironmentMetadata,
};

export interface EvidenceCaseLike {
  caseId: string;
  status: string;
  failureEvidence?: FailureEvidence | undefined;
}

export interface RunEvidenceCoverageView extends EvidenceCoverageSummary {
  state: "no_failures" | "historical_unrecorded" | "recorded";
  completePercent: number;
}

const MISSING_FIELD_LABELS: Record<string, string> = {
  failedStep: "Failed step",
  expectedVsActual: "Expected vs. actual",
  visualOrTranscript: "Screenshot / transcript",
  logs: "Execution logs",
  environment: "Target environment",
  build: "Target build",
  failureEvidence: "Structured evidence",
};

export function formatMissingEvidenceField(field: string): string {
  return MISSING_FIELD_LABELS[field] ?? field;
}

/**
 * Computes run-level DEF-01 evidence coverage across the full authorized case list
 * (never from paginated rows), distinguishing zero-failure runs and historical runs
 * executed before DEF-01 capture existed.
 */
export function summarizeRunEvidenceCoverage(
  cases: readonly EvidenceCaseLike[],
): RunEvidenceCoverageView {
  const failures = cases.filter((item) => isClassifiableFailureStatus(item.status));
  const totalFailures = failures.length;

  if (totalFailures === 0) {
    return {
      state: "no_failures",
      totalFailures: 0,
      withEvidenceCount: 0,
      completeEvidenceCount: 0,
      incompleteEvidenceCount: 0,
      coveragePercent: 100,
      completePercent: 100,
      missingByField: {},
    };
  }

  let withEvidenceCount = 0;
  let completeEvidenceCount = 0;
  const missingByField: Record<string, number> = {};

  for (const item of failures) {
    const ev = item.failureEvidence;
    if (!ev) {
      missingByField.failureEvidence = (missingByField.failureEvidence ?? 0) + 1;
      continue;
    }
    withEvidenceCount += 1;
    if (ev.availability?.complete === true) {
      completeEvidenceCount += 1;
    }
    for (const field of ev.availability?.missingFields ?? []) {
      missingByField[field] = (missingByField[field] ?? 0) + 1;
    }
  }

  const incompleteEvidenceCount = totalFailures - completeEvidenceCount;
  const coveragePercent = Math.round((withEvidenceCount / totalFailures) * 100);
  const completePercent = Math.round((completeEvidenceCount / totalFailures) * 100);

  return {
    state: withEvidenceCount === 0 ? "historical_unrecorded" : "recorded",
    totalFailures,
    withEvidenceCount,
    completeEvidenceCount,
    incompleteEvidenceCount,
    coveragePercent,
    completePercent,
    missingByField,
  };
}
