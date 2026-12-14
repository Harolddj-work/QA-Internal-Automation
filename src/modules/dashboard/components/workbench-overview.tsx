import Link from "next/link";
import {
  Activity,
  ArrowRight,
  ClipboardCheck,
  FileCheck2,
  Folder,
  FolderOpen,
  PlayCircle,
  Plus,
} from "lucide-react";
import { historyTimestamp } from "@/shared/components/layout/history-list";
import { Badge, StatusBadge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/shared/components/ui/card";
import { EmptyState } from "@/shared/components/ui/empty-state";
import { DashboardGuideCard } from "@/modules/dashboard/components/dashboard-guide-card";
import {
  ExecutionOutcomeBar,
  type ExecutionOutcomeCounts,
} from "@/modules/dashboard/components/execution-outcome-bar";
import { APP_ROUTES } from "@/shared/constants/constants";
import type { QaRole } from "@/modules/reviews/services/qa-workflow";
import type { RunStatus } from "@/shared/types";

export interface DashboardRecentProject {
  id: string;
  name: string;
  createdAt: string;
  relation: "Owner" | "Shared" | "Organization";
}

export interface DashboardRecentRun {
  id: string;
  projectId: string | null;
  projectName: string;
  status: RunStatus;
  passed: number;
  failed: number;
  flaky: number;
  cannotRun: number;
  createdAt: string;
  isManagedRun: boolean;
}

export interface DashboardData {
  greetingName: string;
  qaRole: QaRole | null;
  totalProjects: number;
  createdProjects: number;
  sharedProjects: number;
  activeTestCases: number | null;
  totalRuns: number | null;
  pendingReviewsCount: number | null;
  isReviewQueueRole: boolean;
  outcomeCounts: ExecutionOutcomeCounts;
  recentRuns: DashboardRecentRun[];
  recentProjects: DashboardRecentProject[];
  hasDataWarning: boolean;
}

export interface WorkbenchOverviewProps {
  data: DashboardData;
}

export function WorkbenchOverview({ data }: WorkbenchOverviewProps) {
  const reviewQueueLabel =
    data.qaRole === "qa_manager" ? "QA Manager Queue" : "Review Queue";

  return (
    <div className="space-y-6">
      {/* Compact Welcome & Quick Actions Header */}
      <section
        aria-labelledby="dashboard-welcome-title"
        className="flex flex-col gap-4 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-5 shadow-[var(--card-shadow)] sm:flex-row sm:items-center sm:justify-between sm:p-6"
      >
        <div className="min-w-0 space-y-1">
          <h1
            id="dashboard-welcome-title"
            className="text-xl font-bold tracking-tight text-[var(--text-primary)] sm:text-2xl"
          >
            Welcome back, {data.greetingName}
          </h1>
          <p className="text-sm text-[var(--text-secondary)]">
            Monitor QA projects, recent Playwright automation runs, and review
            readiness across your workspace.
          </p>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2.5">
          {data.isReviewQueueRole ? (
            <Button variant="outline" size="sm" asChild>
              <Link href="/reviews">
                <ClipboardCheck className="h-4 w-4" aria-hidden="true" />
                {reviewQueueLabel}
                {data.pendingReviewsCount !== null &&
                data.pendingReviewsCount > 0 ? (
                  <Badge variant="gold" className="ml-0.5 px-1.5 py-0 text-[11px]">
                    {data.pendingReviewsCount}
                  </Badge>
                ) : null}
              </Link>
            </Button>
          ) : null}

          <Button variant="outline" size="sm" asChild>
            <Link href={`${APP_ROUTES.projects}?scope=created&tab=active`}>
              <FolderOpen className="h-4 w-4" aria-hidden="true" />
              Open Projects
            </Link>
          </Button>

          <Button size="sm" asChild>
            <Link href={`${APP_ROUTES.projects}/new`}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              Create Project
            </Link>
          </Button>
        </div>
      </section>

      {/* 4 Compact QA Overview Metric Cards */}
      <section
        aria-label="QA Overview Metrics"
        className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4"
      >
        <Card>
          <CardHeader className="flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-xs font-medium uppercase tracking-wider text-[var(--text-secondary)]">
              Accessible Projects
            </CardTitle>
            <FolderOpen
              className="h-4 w-4 text-[var(--primary)]"
              aria-hidden="true"
            />
          </CardHeader>
          <CardContent className="space-y-1">
            <p className="text-2xl font-bold tabular-nums text-[var(--text-primary)]">
              {data.totalProjects.toLocaleString()}
            </p>
            <p className="text-xs text-[var(--text-muted)]">
              {data.createdProjects.toLocaleString()} created ·{" "}
              {data.sharedProjects.toLocaleString()} shared
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-xs font-medium uppercase tracking-wider text-[var(--text-secondary)]">
              Active Test Cases
            </CardTitle>
            <FileCheck2
              className="h-4 w-4 text-[var(--primary)]"
              aria-hidden="true"
            />
          </CardHeader>
          <CardContent className="space-y-1">
            <p className="text-2xl font-bold tabular-nums text-[var(--text-primary)]">
              {data.activeTestCases === null
                ? "—"
                : data.activeTestCases.toLocaleString()}
            </p>
            <p className="text-xs text-[var(--text-muted)]">
              Non-retired cases across accessible projects
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-xs font-medium uppercase tracking-wider text-[var(--text-secondary)]">
              Execution Runs
            </CardTitle>
            <PlayCircle
              className="h-4 w-4 text-[var(--primary)]"
              aria-hidden="true"
            />
          </CardHeader>
          <CardContent className="space-y-1">
            <p className="text-2xl font-bold tabular-nums text-[var(--text-primary)]">
              {data.totalRuns === null ? "—" : data.totalRuns.toLocaleString()}
            </p>
            <p className="text-xs text-[var(--text-muted)]">
              Playwright automation runs recorded
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-xs font-medium uppercase tracking-wider text-[var(--text-secondary)]">
              {data.isReviewQueueRole ? "Pending Your Review" : "Active QA Reviews"}
            </CardTitle>
            <ClipboardCheck
              className="h-4 w-4 text-[var(--primary)]"
              aria-hidden="true"
            />
          </CardHeader>
          <CardContent className="space-y-1">
            <p className="text-2xl font-bold tabular-nums text-[var(--text-primary)]">
              {data.pendingReviewsCount === null
                ? "—"
                : data.pendingReviewsCount.toLocaleString()}
            </p>
            <p className="text-xs text-[var(--text-muted)]">
              {data.isReviewQueueRole
                ? "Submissions waiting in your review queue"
                : "Submitted or in-review project certifications"}
            </p>
          </CardContent>
        </Card>
      </section>

      {/* Main 2-Column Workspace Grid: Execution Overview + Recent Projects */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Execution Overview */}
        <Card className="lg:col-span-7">
          <CardHeader className="flex-row items-center justify-between gap-3 pb-4">
            <div className="space-y-0.5">
              <CardTitle className="flex items-center gap-2 text-base font-semibold">
                <Activity
                  className="h-4 w-4 text-[var(--primary)]"
                  aria-hidden="true"
                />
                Execution Overview
              </CardTitle>
              <p className="text-xs text-[var(--text-secondary)]">
                Automated browser run outcomes (distinct from QA review certification)
              </p>
            </div>
          </CardHeader>

          <CardContent className="space-y-5">
            <ExecutionOutcomeBar counts={data.outcomeCounts} />

            <div className="border-t border-[var(--border-subtle)]/70 pt-4">
              <p className="mb-3 text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                Recent Execution Runs
              </p>

              {data.recentRuns.length === 0 ? (
                <EmptyState
                  icon={<PlayCircle className="h-5 w-5" />}
                  title="No execution runs yet"
                  description="Open a project, upload or prepare test cases, and start a browser run to see live execution outcomes here."
                  action={
                    <Button variant="outline" size="sm" asChild>
                      <Link href={`${APP_ROUTES.projects}?scope=created&tab=active`}>Browse Projects</Link>
                    </Button>
                  }
                />
              ) : (
                <ul className="divide-y divide-[var(--border-subtle)]/70 rounded-xl border border-[var(--border-subtle)]/80 bg-[var(--surface-secondary)]/20">
                  {data.recentRuns.map((run) => {
                    const href =
                      run.projectId && run.isManagedRun
                        ? `${APP_ROUTES.projects}/${run.projectId}/runs/${run.id}`
                        : run.projectId
                          ? `${APP_ROUTES.projects}/${run.projectId}`
                          : `${APP_ROUTES.projects}?scope=created&tab=active`;

                    return (
                      <li key={run.id}>
                        <Link
                          href={href}
                          className="flex flex-col gap-2 px-3.5 py-3 transition-colors hover:bg-[var(--surface-secondary)]/60 sm:flex-row sm:items-center sm:justify-between"
                        >
                          <div className="min-w-0 space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="truncate text-sm font-medium text-[var(--text-primary)]">
                                {run.projectName}
                              </span>
                              <StatusBadge status={run.status} />
                            </div>
                            <p className="text-xs text-[var(--text-secondary)] tabular-nums">
                              {run.passed} passed · {run.failed} failed ·{" "}
                              {run.flaky} flaky
                              {run.cannotRun > 0
                                ? ` · ${run.cannotRun} unable to run`
                                : ""}
                            </p>
                          </div>
                          <div className="flex shrink-0 items-center gap-2 text-xs text-[var(--text-muted)]">
                            <span>{historyTimestamp(run.createdAt)} UTC</span>
                            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                          </div>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </CardContent>
        </Card>

        {/* Recent Projects */}
        <Card className="lg:col-span-5">
          <CardHeader className="flex-row items-center justify-between gap-3 pb-4">
            <div className="space-y-0.5">
              <CardTitle className="flex items-center gap-2 text-base font-semibold">
                <FolderOpen
                  className="h-4 w-4 text-[var(--primary)]"
                  aria-hidden="true"
                />
                Recent Projects
              </CardTitle>
              <p className="text-xs text-[var(--text-secondary)]">
                Quick access to your latest QA workspaces
              </p>
            </div>
            <Button variant="ghost" size="sm" asChild>
              <Link href={`${APP_ROUTES.projects}?scope=created&tab=active`}>
                View all
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </Button>
          </CardHeader>

          <CardContent>
            {data.recentProjects.length === 0 ? (
              <EmptyState
                icon={<FolderOpen className="h-5 w-5" />}
                title="No projects yet"
                description="Create your first QA project to import workbooks, run Playwright tests, and track certifications."
                action={
                  <Button size="sm" asChild>
                    <Link href={`${APP_ROUTES.projects}/new`}>
                      <Plus className="h-4 w-4" aria-hidden="true" />
                      Create Project
                    </Link>
                  </Button>
                }
              />
            ) : (
              <ul className="space-y-2">
                {data.recentProjects.map((project) => (
                  <li key={project.id}>
                    <Link
                      href={`${APP_ROUTES.projects}/${project.id}`}
                      className="group flex items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)]/80 bg-[var(--surface-secondary)]/25 px-3.5 py-3 transition-colors hover:border-[var(--primary)]/45 hover:bg-[var(--surface-secondary)]/60"
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <Folder
                          className="h-4 w-4 shrink-0 text-[var(--text-muted)] transition-colors group-hover:text-[var(--primary)]"
                          aria-hidden="true"
                        />
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium text-[var(--text-primary)]">
                            {project.name}
                          </p>
                          <p className="text-[11px] text-[var(--text-muted)]">
                            Created {historyTimestamp(project.createdAt)} UTC
                          </p>
                        </div>
                      </div>
                      <Badge
                        variant={
                          project.relation === "Owner" ? "emerald" : "muted"
                        }
                        className="shrink-0 text-[11px]"
                      >
                        {project.relation}
                      </Badge>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Collapsible Supporting Guide (Expanded by default when 0 projects, collapsed when >=1) */}
      <DashboardGuideCard defaultExpanded={data.totalProjects === 0} />
    </div>
  );
}
