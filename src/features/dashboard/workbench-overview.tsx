import {
  BarChart3,
  ClipboardCheck,
  FolderOpen,
  PlayCircle,
  Upload,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { DashboardHero } from "@/features/dashboard/dashboard-hero";
import { outcomeLabels } from "@/services/projects/qa-workflow";

const WORKFLOW_GUIDE_ITEMS: readonly {
  title: string;
  description: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  {
    title: "Create or Open a Project",
    description: "Create a project and add the people who need access.",
    icon: FolderOpen,
  },
  {
    title: "Create or Import Test Cases",
    description:
      "Create cases in the project or import Excel rows into the versioned library.",
    icon: Upload,
  },
  {
    title: "Review Test Readiness",
    description:
      "Check missing details, validation issues, and cases that need more information.",
    icon: ClipboardCheck,
  },
  {
    title: "Prepare and Run Tests",
    description:
      "Run selected cases in the background against the approved QA target.",
    icon: PlayCircle,
  },
  {
    title: "Review and Certify Results",
    description:
      "Review evidence, rerun failures, and submit the completed suite for senior approval and manager certification.",
    icon: BarChart3,
  },
] as const;

const OUTCOME_GUIDE: readonly {
  status: keyof typeof outcomeLabels;
  summary: string;
}[] = [
  {
    status: "PASS",
    summary: "Expected browser UI behavior matched.",
  },
  {
    status: "FAIL",
    summary: "Observed behavior did not match expected result.",
  },
  {
    status: "FLAKY",
    summary: "Result differed across test attempts.",
  },
  {
    status: "BLOCKED",
    summary: "Blocked by missing prerequisite or environment guard.",
  },
  { status: "ERROR", summary: "Execution stopped because of a browser, login, or runtime error." },
  { status: "SKIPPED", summary: "The run records why the case did not execute." },
] as const;

export function WorkbenchOverview() {
  return (
    <div className="space-y-6">
      <DashboardHero />

      <Card>
        <CardHeader className="pb-4">
          <CardTitle className="text-base font-semibold">
            How It Works &amp; Test Guide
          </CardTitle>
        </CardHeader>

        <CardContent className="space-y-6">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {WORKFLOW_GUIDE_ITEMS.map((item, index) => {
              const Icon = item.icon;
              return (
                <div
                  key={item.title}
                  className="group flex items-start gap-3.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/35 p-4 transition-colors duration-150 hover:border-[var(--primary)]/45 hover:bg-[var(--surface-secondary)]/65"
                >
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[var(--nav-active-border)] bg-[var(--nav-active-bg)] text-[var(--nav-active-fg)] transition-colors group-hover:border-[var(--primary)]/60">
                    <Icon className="h-4 w-4" aria-hidden="true" />
                  </span>
                  <div className="min-w-0 space-y-1">
                    <p className="text-sm font-semibold text-[var(--text-primary)]">
                      {index + 1}. {item.title}
                    </p>
                    <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
                      {item.description}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="border-t border-[var(--border-subtle)]/70 pt-4">
            <p className="mb-3 text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              Test Result Guide
            </p>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              {OUTCOME_GUIDE.map((item) => (
                <div
                  key={item.status}
                  className="flex flex-col items-start gap-1.5 rounded-lg border border-[var(--border-subtle)]/80 bg-[var(--surface-secondary)]/25 px-3 py-2.5"
                >
                  <Badge variant={item.status === "PASS" ? "emerald" : item.status === "FLAKY" ? "gold" : "muted"}>{outcomeLabels[item.status]}</Badge>
                  <p className="text-xs leading-snug text-[var(--text-secondary)]">
                    {item.summary}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
