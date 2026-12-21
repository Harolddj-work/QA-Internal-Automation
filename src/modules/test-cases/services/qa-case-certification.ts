import {
  isRecord,
  type ApiValidationResult,
  type LibraryCase,
  type QaReviewCase,
} from "../../reviews/services/qa-workflow.ts";
import { isRunReviewCertified } from "../../reviews/services/run-certification.ts";

export interface CaseRunCertification {
  version: number;
  runId: string;
  acceptedWithException: boolean;
}

export type CaseRunCertifications = Record<string, CaseRunCertification[]>;

export interface CertifiedRunReviewRow {
  root_run_id: string | null;
  status: string;
  snapshot: unknown;
  exceptions: unknown;
}

export type CaseOutcomeEntry = Pick<QaReviewCase, "version" | "status" | "runId"> & {
  apiValidation?: ApiValidationResult;
};

export type CaseOutcomeMap = Record<string, CaseOutcomeEntry>;

export function indexCaseOutcomes(snapshot: readonly QaReviewCase[]): CaseOutcomeMap {
  return Object.fromEntries(snapshot.map(({ caseId, version, status, runId }) => [caseId, { version, status, runId }]));
}

export function currentCaseOutcome(item: Pick<LibraryCase, "id" | "current_version">, outcomes: CaseOutcomeMap) {
  const outcome = outcomes[item.id];
  return outcome?.version === item.current_version ? outcome : undefined;
}

export function indexCaseRunCertifications(newestFirst: readonly CertifiedRunReviewRow[]): CaseRunCertifications {
  const byCase = new Map<string, Map<number, CaseRunCertification>>();
  for (const { root_run_id, status, snapshot, exceptions } of newestFirst) {
    if (!root_run_id || !isRunReviewCertified(status) || !Array.isArray(snapshot)) continue;

    for (const item of snapshot) {
      if (!isRecord(item) || typeof item.caseId !== "string" || typeof item.version !== "number") continue;
      const waiver = isRecord(exceptions) ? exceptions[item.caseId] : undefined;
      const acceptedWithException = (item.status === "FLAKY" || item.status === "SKIPPED")
        && typeof waiver === "string" && Boolean(waiver.trim());
      if (item.status !== "PASS" && !acceptedWithException) continue;

      const versions = byCase.get(item.caseId) ?? new Map<number, CaseRunCertification>();
      if (!versions.has(item.version)) {
        versions.set(item.version, { version: item.version, runId: root_run_id, acceptedWithException });
      }
      byCase.set(item.caseId, versions);
    }
  }

  return Object.fromEntries(
    [...byCase].map(([id, versions]) => [id, [...versions.values()].sort((a, b) => b.version - a.version)]),
  );
}
