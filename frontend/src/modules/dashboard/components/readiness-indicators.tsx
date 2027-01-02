import {
  CheckCircle2,
  Clock,
  Cpu,
  FileSpreadsheet,
  History,
  KeyRound,
  Wrench,
} from "lucide-react";
import { Card, CardContent } from "@/shared/components/ui/card";
import { cn } from "@/shared/utils/utils";

type FeatureAvailabilityStatus = "Available" | "Coming Soon" | "Setup Required";

interface FeatureOverviewItem {
  id: string;
  label: string;
  status: FeatureAvailabilityStatus;
  description: string;
  footnote?: string;
  icon: React.ComponentType<{ className?: string }>;
}

const FEATURE_OVERVIEW_ITEMS: readonly FeatureOverviewItem[] = [
  {
    id: "workbook-management",
    label: "Test Workbook Management",
    status: "Available",
    description:
      "Import Excel test cases and review their structure and validation results.",
    icon: FileSpreadsheet,
  },
  {
    id: "browser-execution",
    label: "Browser Test Execution",
    status: "Coming Soon",
    description:
      "Run supported test steps against the configured target website.",
    icon: Cpu,
  },
  {
    id: "execution-history",
    label: "Execution History",
    status: "Available",
    description:
      "Review recorded runs, test outcomes, and available execution details.",
    footnote: "Includes simulated demo mode",
    icon: History,
  },
  {
    id: "sign-in-access",
    label: "Sign-In and Access",
    status: "Setup Required",
    description:
      "Access the workspace through the configured authentication service.",
    icon: KeyRound,
  },
] as const;

const STATUS_STYLE: Record<
  FeatureAvailabilityStatus,
  {
    className: string;
    icon: React.ComponentType<{ className?: string }>;
  }
> = {
  Available: {
    className:
      "border-[var(--status-pass-border)] bg-[var(--status-pass-bg)] text-[var(--status-pass-fg)]",
    icon: CheckCircle2,
  },
  "Coming Soon": {
    className:
      "border-[var(--status-queued-border)] bg-[var(--status-queued-bg)] text-[var(--status-queued-fg)]",
    icon: Clock,
  },
  "Setup Required": {
    className:
      "border-[var(--status-flaky-border)] bg-[var(--status-flaky-bg)] text-[var(--status-flaky-fg)]",
    icon: Wrench,
  },
};

export function ReadinessIndicators() {
  return (
    <section aria-label="Workspace capabilities">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {FEATURE_OVERVIEW_ITEMS.map((item) => {
          const Icon = item.icon;
          const statusMeta = STATUS_STYLE[item.status];
          const StatusIcon = statusMeta.icon;

          return (
            <Card key={item.id} className="bg-[var(--surface-elevated)]">
              <CardContent className="flex h-full flex-col justify-between gap-3 p-5">
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)] text-[var(--text-secondary)]">
                      <Icon className="h-4 w-4" aria-hidden="true" />
                    </span>
                    <span
                      className={cn(
                        "inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium",
                        statusMeta.className,
                      )}
                    >
                      <StatusIcon className="h-3 w-3" aria-hidden="true" />
                      {item.status}
                    </span>
                  </div>
                  <div className="space-y-1">
                    <p className="text-sm font-semibold text-[var(--text-primary)]">
                      {item.label}
                    </p>
                    <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
                      {item.description}
                    </p>
                  </div>
                </div>
                {item.footnote ? (
                  <p className="text-[11px] font-medium text-[var(--text-muted)]">
                    {item.footnote}
                  </p>
                ) : null}
              </CardContent>
            </Card>
          );
        })}
      </div>
    </section>
  );
}
