"use client";

import type { CasePreparation } from "@/shared/qa/qa-workflow";

export function PreparationDetails({ preparation }: { preparation: CasePreparation }) {
  const reasons = [...new Set([
    ...preparation.reasons,
    ...(preparation.browserQuestions?.map(question => question.prompt) ?? []),
    ...(preparation.analysis?.missingRequirements.filter(requirement => requirement.severity === "blocking")
      .map(requirement => requirement.message) ?? []),
  ])];
  const hasActions = Boolean(preparation.actions?.length);
  const hasAssertions = Boolean(preparation.assertions?.length);

  if (!reasons.length && !hasActions && !hasAssertions) {
    return (
      <p className="text-sm text-[var(--text-secondary)]">
        No additional preparation notes, actions, or assertions were recorded for this case.
      </p>
    );
  }

  return (
    <div className="space-y-4 text-sm">
      {reasons.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-xs font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
            {preparation.readiness === "needs_human_input" || preparation.status === "NEEDS_CLARIFICATION" || preparation.status === "CREDENTIAL_REVIEW"
              ? "Why this case needs review" : "Notes & Warnings"}
          </p>
          <ul className="list-disc space-y-1 pl-5 text-[var(--text-primary)]">
            {reasons.map((reason) => (
              <li key={reason}>{reason}</li>
            ))}
          </ul>
        </div>
      )}
      {hasActions && (
        <div className="space-y-1.5">
          <p className="text-xs font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
            Actions
          </p>
          <ol className="list-decimal space-y-1 pl-5 text-[var(--text-primary)]">
            {preparation.actions!.map((action, index) => (
              <li key={index}>{action}</li>
            ))}
          </ol>
        </div>
      )}
      {hasAssertions && (
        <div className="space-y-1.5">
          <p className="text-xs font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
            Assertions
          </p>
          <ol className="list-decimal space-y-1 pl-5 text-[var(--text-primary)]">
            {preparation.assertions!.map((assertion, index) => (
              <li key={index}>{assertion}</li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}

