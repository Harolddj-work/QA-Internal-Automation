"use client";

import * as React from "react";
import {
  BarChart3,
  BookOpen,
  ChevronDown,
  ChevronRight,
  ClipboardCheck,
  FolderOpen,
  PlayCircle,
  Upload,
} from "lucide-react";
import { StatusBadge } from "@/shared/components/ui/badge";
import { Card, CardContent } from "@/shared/components/ui/card";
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
  defaultExpanded: boolean;
}

/**
 * Collapsible onboarding workflow and semantic test result reference card.
 * Defaults expanded for users with 0 accessible projects and collapsed for
 * users with 1+ accessible projects.
 */
export function DashboardGuideCard({
  defaultExpanded,
}: DashboardGuideCardProps) {
  const [expanded, setExpanded] = React.useState(defaultExpanded);
  const contentId = React.useId();

  return (
    <Card>
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls={contentId}
        onClick={() => setExpanded((prev) => !prev)}
        className="flex w-full cursor-pointer items-center justify-between gap-3 rounded-xl px-5 py-4 text-left transition-colors hover:bg-[var(--surface-secondary)]/35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <span
            aria-hidden="true"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)] text-[var(--text-secondary)]"
          >
            <BookOpen className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <p className="text-sm font-semibold text-[var(--text-primary)]">
              How It Works &amp; Test Result Guide
            </p>
            <p className="truncate text-xs text-[var(--text-secondary)]">
              Quick reference for the QA workflow steps and outcome badges
            </p>
          </div>
        </div>
        <span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-[var(--text-secondary)]">
          <span className="hidden sm:inline">
            {expanded ? "Hide guide" : "Show guide"}
          </span>
          {expanded ? (
            <ChevronDown className="h-4 w-4" aria-hidden="true" />
          ) : (
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
          )}
        </span>
      </button>

      {expanded ? (
        <CardContent
          id={contentId}
          className="space-y-6 border-t border-[var(--border-subtle)]/70 pt-5"
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-5">
            {WORKFLOW_GUIDE_ITEMS.map((item, index) => {
              const Icon = item.icon;
              return (
                <div
                  key={item.title}
                  className="flex flex-col gap-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/30 p-3.5"
                >
                  <div className="flex items-center gap-2">
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-[var(--nav-active-border)] bg-[var(--nav-active-bg)] text-[var(--nav-active-fg)]">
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
                  <StatusBadge status={item.status} />
                  <p className="text-xs leading-snug text-[var(--text-secondary)]">
                    {item.summary}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </CardContent>
      ) : null}
    </Card>
  );
}
