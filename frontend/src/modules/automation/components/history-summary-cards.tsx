import { CheckCircle2, Layers, ListChecks, XCircle } from "lucide-react";
import { Badge } from "@/shared/components/ui/badge";
import { Card, CardContent } from "@/shared/components/ui/card";
import type { HistorySummaryMetrics } from "@/shared/types";

export interface HistorySummaryCardsProps {
  metrics: HistorySummaryMetrics;
}

export function HistorySummaryCards({ metrics }: HistorySummaryCardsProps) {
  const hasSimulatedOnly =
    metrics.simulatedRunsCount > 0 && metrics.realRunsCount === 0;

  return (
    <section aria-label="Execution summary" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold uppercase tracking-wider text-[var(--text-muted)]">
          Execution Summary
        </h2>
        {hasSimulatedOnly ? (
          <Badge variant="gold">
            Based on {metrics.simulatedRunsCount} simulated run
            {metrics.simulatedRunsCount === 1 ? "" : "s"}
          </Badge>
        ) : metrics.simulatedRunsCount > 0 ? (
          <Badge variant="muted">
            Includes {metrics.simulatedRunsCount} simulated run
            {metrics.simulatedRunsCount === 1 ? "" : "s"}
          </Badge>
        ) : null}
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <SummaryCard
          label="Total Runs"
          value={metrics.totalRuns}
          detail={
            metrics.activeOrQueuedRuns > 0
              ? `${metrics.activeOrQueuedRuns} queued or active`
              : "All loaded runs"
          }
          icon={Layers}
        />
        <SummaryCard
          label="Completed Runs"
          value={metrics.completedRuns}
          detail="Execution process finished"
          icon={CheckCircle2}
          valueClass="text-[var(--status-pass-fg)]"
        />
        <SummaryCard
          label="Failed Runs"
          value={metrics.failedRuns}
          detail="Run process terminated early"
          icon={XCircle}
          valueClass="text-[var(--status-fail-fg)]"
        />
        <SummaryCard
          label="Total Test Cases"
          value={metrics.totalTestCases}
          detail="Sum across loaded runs"
          icon={ListChecks}
        />
      </div>
    </section>
  );
}

function SummaryCard({
  label,
  value,
  detail,
  icon: Icon,
  valueClass = "text-[var(--text-primary)]",
}: {
  label: string;
  value: number;
  detail: string;
  icon: React.ComponentType<{ className?: string }>;
  valueClass?: string;
}) {
  return (
    <Card>
      <CardContent className="flex items-start justify-between gap-3 p-5">
        <div className="space-y-1">
          <p className="text-xs font-medium text-[var(--text-muted)]">{label}</p>
          <p className={`text-2xl font-semibold tracking-tight ${valueClass}`}>
            {value}
          </p>
          <p className="text-xs text-[var(--text-secondary)]">{detail}</p>
        </div>
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)] text-[var(--text-secondary)]">
          <Icon className="h-4 w-4" aria-hidden="true" />
        </span>
      </CardContent>
    </Card>
  );
}
