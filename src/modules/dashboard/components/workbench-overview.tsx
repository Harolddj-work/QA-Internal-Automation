import Link from "next/link";
import {
  Activity,
  ArrowRight,
  Award,
  ClipboardCheck,
  FileCheck2,
  Folder,
  FolderOpen,
  History,
  KeyRound,
  Mail,
  PlayCircle,
  Plus,
  Shield,
  Sparkles,
  Users,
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
  isAdmin: boolean;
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

function getRoleSummary(data: DashboardData): {
  roleLabel: string;
  subtitle: string;
} {
  if (data.isAdmin) {
    return {
      roleLabel: "Admin",
      subtitle:
        "Oversee workspace activity, user access, AI usage, and QA delivery health.",
    };
  }
  if (data.qaRole === "qa_manager") {
    return {
      roleLabel: "QA Manager",
      subtitle:
        "Review approved submissions, issue final certifications, and track execution quality.",
    };
  }
  if (data.qaRole === "qa_senior") {
    return {
      roleLabel: "QA Senior",
      subtitle:
        "Inspect pending QA submissions, review failure evidence, and advance projects to certification.",
    };
  }
  return {
    roleLabel: "QA Engineer",
    subtitle:
      "Prepare workbooks, run Playwright suites, classify failures, and submit projects for review.",
  };
}

const ADMIN_SHORTCUTS = [
  { label: "Users", href: "/admin?tab=users", icon: Users },
  { label: "Invitations", href: "/admin?tab=invitations", icon: Mail },
  { label: "AI Usage", href: "/admin?tab=ai-usage", icon: Sparkles },
  { label: "Audit Logs", href: "/admin?tab=audit-logs", icon: History },
  { label: "OAuth Library", href: "/oauth-library", icon: KeyRound },
] as const;

export function WorkbenchOverview({ data }: WorkbenchOverviewProps) {
  const reviewQueueLabel =
    data.qaRole === "qa_manager" ? "QA Manager Queue" : "Review Queue";
  const { roleLabel, subtitle } = getRoleSummary(data);

  return (
    <div className="space-y-4">
      {/* Compact Workspace Header */}
      <section
        aria-labelledby="dashboard-welcome-title"
        className="flex flex-col gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-4 py-3.5 shadow-[var(--card-shadow)] sm:flex-row sm:items-center sm:justify-between"
      >
        <div className="min-w-0 space-y-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <h1
              id="dashboard-welcome-title"
              className="text-lg font-semibold tracking-tight text-[var(--text-primary)] sm:text-xl"
            >
              Welcome back, {data.greetingName}
            </h1>
            <Badge variant="muted" className="text-[11px] font-medium">
              {roleLabel}
            </Badge>
          </div>
          <p className="text-xs text-[var(--text-secondary)] sm:text-sm">
            {subtitle}
          </p>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {data.isAdmin ? (
            <Button size="sm" asChild>
              <Link href="/admin">
                <Shield className="h-3.5 w-3.5" aria-hidden="true" />
                Admin Console
              </Link>
            </Button>
          ) : null}

          {data.isReviewQueueRole ? (
            <Button
              variant={data.isAdmin ? "outline" : "default"}
              size="sm"
              asChild
            >
              <Link href="/reviews">
                <ClipboardCheck className="h-3.5 w-3.5" aria-hidden="true" />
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

          {data.qaRole === "qa_manager" ? (
            <Button variant="outline" size="sm" asChild>
              <Link href={`${APP_ROUTES.projects}?scope=created&tab=certified`}>
                <Award className="h-3.5 w-3.5" aria-hidden="true" />
                Certified
              </Link>
            </Button>
          ) : null}

          <Button variant="outline" size="sm" asChild>
            <Link href={`${APP_ROUTES.projects}?scope=created&tab=active`}>
              <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
              Projects
            </Link>
          </Button>

          <Button
            variant={data.isAdmin || data.isReviewQueueRole ? "outline" : "default"}
            size="sm"
            asChild
          >
            <Link href={`${APP_ROUTES.projects}/new`}>
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              New Project
            </Link>
          </Button>
        </div>
      </section>

      {/* Unified High-Density KPI Strip */}
      <section
        aria-label="QA Overview Metrics"
        className="grid grid-cols-2 divide-y divide-[var(--border-subtle)] rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] shadow-[var(--card-shadow)] sm:divide-y-0 xl:grid-cols-4 xl:divide-x"
      >
        <Link
          href={`${APP_ROUTES.projects}?scope=created&tab=active`}
          className="group flex flex-col justify-between gap-1 px-4 py-3 transition-colors hover:bg-[var(--surface-secondary)]/40"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
              Accessible Projects
            </span>
            <FolderOpen
              className="h-3.5 w-3.5 text-[var(--primary)]"
              aria-hidden="true"
            />
          </div>
          <p className="text-2xl font-bold tabular-nums text-[var(--text-primary)]">
            {data.totalProjects.toLocaleString()}
          </p>
          <p className="text-xs text-[var(--text-muted)]">
            {data.createdProjects.toLocaleString()} personal ·{" "}
            {data.sharedProjects.toLocaleString()} shared
          </p>
        </Link>

        <div className="flex flex-col justify-between gap-1 px-4 py-3 sm:border-l sm:border-[var(--border-subtle)] xl:border-l-0">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
              Active Test Cases
            </span>
            <FileCheck2
              className="h-3.5 w-3.5 text-[var(--primary)]"
              aria-hidden="true"
            />
          </div>
          <p className="text-2xl font-bold tabular-nums text-[var(--text-primary)]">
            {data.activeTestCases === null
              ? "—"
              : data.activeTestCases.toLocaleString()}
          </p>
          <p className="text-xs text-[var(--text-muted)]">
            Non-retired cases across workspace
          </p>
        </div>

        <div className="flex flex-col justify-between gap-1 border-t border-[var(--border-subtle)] px-4 py-3 xl:border-t-0">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
              Execution Runs
            </span>
            <PlayCircle
              className="h-3.5 w-3.5 text-[var(--primary)]"
              aria-hidden="true"
            />
          </div>
          <p className="text-2xl font-bold tabular-nums text-[var(--text-primary)]">
            {data.totalRuns === null ? "—" : data.totalRuns.toLocaleString()}
          </p>
          <p className="text-xs text-[var(--text-muted)]">
            Playwright automation runs recorded
          </p>
        </div>

        {data.isReviewQueueRole ? (
          <Link
            href="/reviews"
            className="group flex flex-col justify-between gap-1 border-t border-[var(--border-subtle)] px-4 py-3 transition-colors hover:bg-[var(--surface-secondary)]/40 sm:border-l xl:border-l-0 xl:border-t-0"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                Pending Your Review
              </span>
              <ClipboardCheck
                className="h-3.5 w-3.5 text-[var(--primary)]"
                aria-hidden="true"
              />
            </div>
            <div className="flex items-baseline gap-2">
              <p className="text-2xl font-bold tabular-nums text-[var(--text-primary)]">
                {data.pendingReviewsCount === null
                  ? "—"
                  : data.pendingReviewsCount.toLocaleString()}
              </p>
              {data.pendingReviewsCount !== null && data.pendingReviewsCount > 0 ? (
                <span className="inline-flex items-center gap-0.5 text-xs font-medium text-[var(--primary)] group-hover:underline">
                  Open queue
                  <ArrowRight className="h-3 w-3" aria-hidden="true" />
                </span>
              ) : null}
            </div>
            <p className="text-xs text-[var(--text-muted)]">
              {data.qaRole === "qa_manager"
                ? "Approved projects awaiting certification"
                : "Submissions awaiting senior QA review"}
            </p>
          </Link>
        ) : (
          <div className="flex flex-col justify-between gap-1 border-t border-[var(--border-subtle)] px-4 py-3 sm:border-l xl:border-l-0 xl:border-t-0">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                Active QA Reviews
              </span>
              <ClipboardCheck
                className="h-3.5 w-3.5 text-[var(--primary)]"
                aria-hidden="true"
              />
            </div>
            <p className="text-2xl font-bold tabular-nums text-[var(--text-primary)]">
              {data.pendingReviewsCount === null
                ? "—"
                : data.pendingReviewsCount.toLocaleString()}
            </p>
            <p className="text-xs text-[var(--text-muted)]">
              Submitted or in-review certifications
            </p>
          </div>
        )}
      </section>

      {/* Admin Quick Navigation Strip */}
      {data.isAdmin ? (
        <section
          aria-label="Administration shortcuts"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-3.5 py-2.5"
        >
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
            <Shield className="h-3.5 w-3.5 text-[var(--primary)]" aria-hidden="true" />
            Administration
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            {ADMIN_SHORTCUTS.map(({ label, href, icon: Icon }) => (
              <Button key={href} variant="ghost" size="sm" className="h-7 px-2.5 text-xs" asChild>
                <Link href={href}>
                  <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                  {label}
                </Link>
              </Button>
            ))}
          </div>
        </section>
      ) : null}

      {/* Main 2-Column Workspace Grid: Execution Overview + Recent Projects */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Execution Overview */}
        <Card className="lg:col-span-7">
          <CardHeader className="flex-row items-center justify-between gap-3 pb-3">
            <div className="space-y-0.5">
              <CardTitle className="flex items-center gap-2 text-sm font-semibold">
                <Activity
                  className="h-4 w-4 text-[var(--primary)]"
                  aria-hidden="true"
                />
                Execution Overview
              </CardTitle>
              <p className="text-xs text-[var(--text-secondary)]">
                Automated browser run outcomes across recent completed runs
              </p>
            </div>
          </CardHeader>

          <CardContent className="space-y-4">
            <ExecutionOutcomeBar counts={data.outcomeCounts} />

            <div className="border-t border-[var(--border-subtle)]/70 pt-3">
              <p className="mb-2.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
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
                <ul className="divide-y divide-[var(--border-subtle)]/70 rounded-lg border border-[var(--border-subtle)]/80 bg-[var(--surface-secondary)]/20">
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
                          className="flex flex-col gap-1.5 px-3 py-2.5 transition-colors hover:bg-[var(--surface-secondary)]/60 sm:flex-row sm:items-center sm:justify-between"
                        >
                          <div className="min-w-0 space-y-0.5">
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
          <CardHeader className="flex-row items-center justify-between gap-3 pb-3">
            <div className="space-y-0.5">
              <CardTitle className="flex items-center gap-2 text-sm font-semibold">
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
              <ul className="divide-y divide-[var(--border-subtle)]/70 rounded-lg border border-[var(--border-subtle)]/80 bg-[var(--surface-secondary)]/20">
                {data.recentProjects.map((project) => (
                  <li key={project.id}>
                    <Link
                      href={`${APP_ROUTES.projects}/${project.id}`}
                      className="group flex items-center justify-between gap-3 px-3 py-2.5 transition-colors hover:bg-[var(--surface-secondary)]/60"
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
