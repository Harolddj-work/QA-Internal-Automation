"use client";

import * as React from "react";
import {
  BarChart3,
  BookOpen,
  ClipboardCheck,
  FolderOpen,
  PlayCircle,
  Upload,
} from "lucide-react";
import { StatusBadge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/shared/components/ui/dialog";
import type { QaWorkflowStatus } from "@/shared/constants/constants";
import type { TestOutcome } from "@/shared/types";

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
  status: TestOutcome | QaWorkflowStatus;
  summary: string;
}[] = [
  { status: "PASS", summary: "Expected browser UI behavior matched." },
  { status: "FAIL", summary: "Observed behavior did not match expected result." },
  { status: "FLAKY", summary: "Result differed across test attempts." },
  {
    status: "BLOCKED",
    summary: "Blocked by missing prerequisite or environment guard.",
  },
  {
    status: "EXECUTION_ERROR",
    summary: "Execution stopped because of a browser, login, or runtime error.",
  },
  {
    status: "SKIPPED",
    summary: "The run records why the case did not execute.",
  },
] as const;

export interface DashboardGuideCardProps {
  /** Preserved for backward compatibility; dialog always opens collapsed by default. */
  defaultExpanded?: boolean;
}

/**
 * Collapsed-by-default accessible Workflow & Test Result Guide dialog triggered
 * from the Dashboard Overview header, preserving all instructional content
 * without cluttering the primary operational workspace.
 */
export function DashboardGuideCard({
  defaultExpanded = false,
}: DashboardGuideCardProps) {
  const [open, setOpen] = React.useState(defaultExpanded);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button type="button" variant="outline" size="sm">
          <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
          Workflow Guide
        </Button>
      </DialogTrigger>

      <DialogContent size="xl" className="max-h-[85dvh] overflow-y-auto qa-scrollbar">
        <DialogHeader>
          <DialogTitle>How It Works &amp; Test Result Guide</DialogTitle>
          <DialogDescription>
            Quick reference for the end-to-end QA workflow steps and test case
            outcome statuses.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-6 pt-2">
          <section aria-label="QA workflow steps" className="space-y-3">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              Workflow Steps
            </h3>
            <ol className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {WORKFLOW_GUIDE_ITEMS.map((item, index) => {
                const Icon = item.icon;
                return (
                  <li
                    key={item.title}
                    className="flex flex-col gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-3.5"
                  >
                    <div className="flex items-center gap-2">
                      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-[var(--border-subtle)] bg-[var(--surface-secondary)] text-[var(--primary)]">
                        <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                      </span>
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                        Step {index + 1}
                      </span>
                    </div>
                    <div className="space-y-1">
                      <p className="text-xs font-semibold text-[var(--text-primary)]">
                        {item.title}
                      </p>
                      <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
                        {item.description}
                      </p>
                    </div>
                  </li>
                );
              })}
            </ol>
          </section>

          <section
            aria-label="Test result status definitions"
            className="space-y-3 border-t border-[var(--border-subtle)] pt-4"
          >
            <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              Test Result Guide
            </h3>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              {OUTCOME_GUIDE.map((item) => (
                <div
                  key={item.status}
                  className="flex flex-col items-start gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-3 py-2.5"
                >
                  <StatusBadge status={item.status} />
                  <p className="text-xs leading-snug text-[var(--text-secondary)]">
                    {item.summary}
                  </p>
                </div>
              ))}
            </div>
          </section>
        </div>
      </DialogContent>
    </Dialog>
  );
}
