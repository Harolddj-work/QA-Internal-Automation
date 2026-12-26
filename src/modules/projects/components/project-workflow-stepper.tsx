import Link from "next/link";
import { AlertTriangle, ArrowRight, CheckCircle2, Circle, Sparkles } from "lucide-react";
import { Button } from "@/shared/components/ui/button";
import { Card, CardContent } from "@/shared/components/ui/card";
import type { QaReviewCase } from "@/modules/reviews/services/qa-workflow";
import {
  buildProjectWorkflowGuide,
  type WorkflowStepStatus,
} from "@/modules/projects/services/project-workflow-steps";
import { cn } from "@/shared/utils/utils";

function StepIcon({ status }: { status: WorkflowStepStatus }) {
  if (status === "done") {
    return (
      <CheckCircle2
        className="h-4 w-4 shrink-0 text-[var(--status-pass-fg)]"
        aria-hidden="true"
      />
    );
  }
  if (status === "attention") {
    return (
      <AlertTriangle
        className="h-4 w-4 shrink-0 text-[var(--status-flaky-fg)]"
        aria-hidden="true"
      />
    );
  }
  if (status === "current") {
    return (
      <Sparkles
        className="h-4 w-4 shrink-0 text-[var(--primary)]"
        aria-hidden="true"
      />
    );
  }
  return (
    <Circle
      className="h-4 w-4 shrink-0 text-[var(--text-muted)]/60"
      aria-hidden="true"
    />
  );
}

export function ProjectWorkflowStepper({
  projectId,
  snapshot,
  assignee,
  reviewStatus,
  reviewId,
}: {
  projectId: string;
  snapshot: readonly QaReviewCase[];
  assignee: string | null;
  reviewStatus: string | null | undefined;
  reviewId: string | null | undefined;
}) {
  const guide = buildProjectWorkflowGuide({
    projectId,
    snapshot,
    assignee,
    reviewStatus,
    reviewId,
  });

  return (
    <Card aria-label="Project QA workflow progress">
      <CardContent className="space-y-3.5 p-4">
        {guide.nextAction && (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 space-y-0.5">
              <p className="text-sm font-semibold text-[var(--text-primary)]">
                {guide.nextAction.headline}
              </p>
              <p className="text-xs text-[var(--text-secondary)]">
                {guide.nextAction.detail}
              </p>
            </div>
            <Button
              size="sm"
              variant={guide.isCertified ? "outline" : "default"}
              asChild
              className="shrink-0"
            >
              <Link href={guide.nextAction.ctaHref}>
                {guide.nextAction.ctaLabel}
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </Button>
          </div>
        )}

        <ol className="grid gap-2 border-t border-[var(--border-subtle)]/70 pt-3 sm:grid-cols-2 lg:grid-cols-4">
          {guide.steps.map((step, index) => (
            <li key={step.key} className="min-w-0">
              <Link
                href={step.href}
                className={cn(
                  "flex min-w-0 items-start gap-2.5 rounded-lg border px-3 py-2 text-left transition-colors hover:bg-[var(--surface-secondary)]/45",
                  step.status === "current"
                    ? "border-[var(--primary)]/50 bg-[var(--primary)]/[0.06]"
                    : step.status === "attention"
                      ? "border-[var(--status-flaky-border)] bg-[var(--status-flaky-bg)]/45"
                      : step.status === "done"
                        ? "border-[var(--status-pass-border)]/60 bg-[var(--status-pass-bg)]/30"
                        : "border-[var(--border-subtle)]/70 bg-[var(--surface-secondary)]/20",
                )}
              >
                <span className="mt-0.5">
                  <StepIcon status={step.status} />
                </span>
                <span className="min-w-0 space-y-0.5">
                  <span className="block truncate text-xs font-semibold text-[var(--text-primary)]">
                    {index + 1}. {step.label}
                  </span>
                  <span className="block truncate text-[11px] text-[var(--text-secondary)]">
                    {step.detail}
                  </span>
                </span>
              </Link>
            </li>
          ))}
        </ol>
      </CardContent>
    </Card>
  );
}
