import Link from "next/link";
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Award,
  CheckCircle2,
  ClipboardCheck,
  FileCheck2,
  FolderOpen,
  History,
  KeyRound,
  Mail,
  PlayCircle,
  Plus,
  Shield,
  Sparkles,
  Users,
  XCircle,
} from "lucide-react";
import { historyTimestamp } from "@/shared/components/layout/history-list";
import { Alert, AlertDescription } from "@/shared/components/ui/alert";
import { Badge, StatusBadge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/shared/components/ui/card";
import { EmptyState } from "@/shared/components/ui/empty-state";
import {
  Table,
  TableBody,
  TableCell,
  TableEmptyRow,
  TableHead,
  TableHeader,
  TableRow,
} from "@/shared/components/ui/table";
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

function getRoleContext(data: DashboardData): {
  roleLabel: string;
  subtitle: string;
  reviewDescription: string;
} {
  if (data.isAdmin) {
    return {
      roleLabel: "Admin",
      subtitle:
        "Monitor QA workspace activity, execution health, and team operations.",
      reviewDescription: data.isReviewQueueRole
        ? "Submissions waiting in your review queue"
        : "Submitted, in-review, or approved reviews",
    };
  }
  if (data.qaRole === "qa_manager") {
    return {
      roleLabel: "QA Manager",
      subtitle:
        "Track execution health, review approved submissions, and issue certifications.",
      reviewDescription: "Approved projects awaiting manager certification",
    };
  }
  if (data.qaRole === "qa_senior") {
    return {
      roleLabel: "QA Senior",
      subtitle:
        "Review submitted projects, inspect failure evidence, and advance approvals.",
      reviewDescription: "Submissions awaiting senior QA review",
    };
  }
  return {
    roleLabel: "QA Engineer",
    subtitle:
      "Track accessible projects, Playwright execution health, and review status.",
    reviewDescription: "Submitted, in-review, or approved reviews",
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
  const { roleLabel, subtitle, reviewDescription } = getRoleContext(data);

  const hasIncompleteAttentionData =
    data.hasDataWarning || data.pendingReviewsCount === null;
  const unableToRunCount = data.outcomeCounts.cannotRun;
  const failedCount = data.outcomeCounts.failed;
  const reviewCount = data.pendingReviewsCount ?? 0;
  const isAllClear =
    !hasIncompleteAttentionData &&
    unableToRunCount === 0 &&
    failedCount === 0 &&
    reviewCount === 0;

  return (
    <div className="dashboard-enter space-y-6">
      {/* Borderless Overview Header */}
      <header
        aria-labelledby="dashboard-overview-title"
        className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between"
      >
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1
              id="dashboard-overview-title"
              className="text-2xl font-semibold tracking-tight text-[var(--text-primary)]"
            >
              Overview
            </h1>
            <Badge variant="muted" className="text-[11px] font-medium">
              {roleLabel}
            </Badge>
          </div>
          <p className="text-sm text-[var(--text-secondary)]">{subtitle}</p>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <DashboardGuideCard />

          {data.isReviewQueueRole ? (
            <Button variant="outline" size="sm" asChild>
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

          {data.isAdmin ? (
            <Button variant="outline" size="sm" asChild>
              <Link href="/admin">
                <Shield className="h-3.5 w-3.5" aria-hidden="true" />
                Admin Console
              </Link>
            </Button>
          ) : null}

          <Button size="sm" asChild>
            <Link href={`${APP_ROUTES.projects}/new`}>
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              New Project
            </Link>
          </Button>
        </div>
      </header>

      {/* Non-blocking Partial Data Warning */}
      {data.hasDataWarning ? (
        <Alert variant="warning" role="status">
          <AlertTriangle className="h-4 w-4" aria-hidden="true" />
          <AlertDescription>
            Some workspace metrics could not be loaded completely. Refresh the
            page to retry.
          </AlertDescription>
        </Alert>
      ) : null}

      {/* Four Independent Compact KPI Cards */}
      <section
        aria-label="Key metrics"
        className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4"
      >
        <Link
          href={`${APP_ROUTES.projects}?scope=created&tab=active`}
          className="dashboard-enter dashboard-kpi-1 dashboard-kpi-card group flex flex-col justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-4 shadow-[var(--card-shadow)] hover:border-[var(--primary)]/45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-[var(--text-secondary)]">
              Accessible Projects
            </span>
            <FolderOpen
              className="h-4 w-4 text-[var(--text-muted)] transition-colors group-hover:text-[var(--primary)]"
              aria-hidden="true"
            />
          </div>
          <p className="text-2xl font-semibold tracking-tight tabular-nums text-[var(--text-primary)]">
            {data.totalProjects.toLocaleString()}
          </p>
          <p className="text-xs text-[var(--text-muted)] tabular-nums">
            {data.createdProjects.toLocaleString()} personal ·{" "}
            {data.sharedProjects.toLocaleString()} shared
          </p>
        </Link>

        <div className="dashboard-enter dashboard-kpi-2 flex flex-col justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-4 shadow-[var(--card-shadow)]">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-[var(--text-secondary)]">
              Active Test Cases
            </span>
            <FileCheck2
              className="h-4 w-4 text-[var(--text-muted)]"
              aria-hidden="true"
            />
          </div>
          <p className="text-2xl font-semibold tracking-tight tabular-nums text-[var(--text-primary)]">
            {data.activeTestCases === null
              ? "—"
              : data.activeTestCases.toLocaleString()}
          </p>
          <p className="text-xs text-[var(--text-muted)]">
            Non-retired cases across accessible projects
          </p>
        </div>

        <div className="dashboard-enter dashboard-kpi-3 flex flex-col justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-4 shadow-[var(--card-shadow)]">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-[var(--text-secondary)]">
              Execution Runs
            </span>
            <PlayCircle
              className="h-4 w-4 text-[var(--text-muted)]"
              aria-hidden="true"
            />
          </div>
          <p className="text-2xl font-semibold tracking-tight tabular-nums text-[var(--text-primary)]">
            {data.totalRuns === null ? "—" : data.totalRuns.toLocaleString()}
          </p>
          <p className="text-xs text-[var(--text-muted)]">
            Total Playwright automation runs recorded
          </p>
        </div>

        {data.isReviewQueueRole ? (
          <Link
            href="/reviews"
            className="dashboard-enter dashboard-kpi-4 dashboard-kpi-card group flex flex-col justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-4 shadow-[var(--card-shadow)] hover:border-[var(--primary)]/45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-[var(--text-secondary)]">
                Pending Your Review
              </span>
              <ClipboardCheck
                className="h-4 w-4 text-[var(--text-muted)] transition-colors group-hover:text-[var(--primary)]"
                aria-hidden="true"
              />
            </div>
            <div className="flex items-baseline justify-between gap-2">
              <p className="text-2xl font-semibold tracking-tight tabular-nums text-[var(--text-primary)]">
                {data.pendingReviewsCount === null
                  ? "—"
                  : data.pendingReviewsCount.toLocaleString()}
              </p>
              {data.pendingReviewsCount !== null &&
              data.pendingReviewsCount > 0 ? (
                <span className="inline-flex items-center gap-0.5 text-xs font-medium text-[var(--primary)] group-hover:underline">
                  Open queue
                  <ArrowRight className="h-3 w-3" aria-hidden="true" />
                </span>
              ) : null}
            </div>
            <p className="text-xs text-[var(--text-muted)]">
              {reviewDescription}
            </p>
          </Link>
        ) : (
          <div className="dashboard-enter dashboard-kpi-4 flex flex-col justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-4 shadow-[var(--card-shadow)]">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-[var(--text-secondary)]">
                Active QA Reviews
              </span>
              <ClipboardCheck
                className="h-4 w-4 text-[var(--text-muted)]"
                aria-hidden="true"
              />
            </div>
            <p className="text-2xl font-semibold tracking-tight tabular-nums text-[var(--text-primary)]">
              {data.pendingReviewsCount === null
                ? "—"
                : data.pendingReviewsCount.toLocaleString()}
            </p>
            <p className="text-xs text-[var(--text-muted)]">
              {reviewDescription}
            </p>
          </div>
        )}
      </section>

      {/* Compact Admin Shortcuts (Authorized Admins Only) */}
      {data.isAdmin ? (
        <nav
          aria-label="Administration shortcuts"
          className="flex flex-wrap items-center gap-x-4 gap-y-2 border-y border-[var(--border-subtle)]/70 py-2.5 text-xs"
        >
          <span className="font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            Admin
          </span>
          {ADMIN_SHORTCUTS.map(({ label, href, icon: Icon }) => (
            <Link
              key={href}
              href={href}
              className="inline-flex items-center gap-1.5 font-medium text-[var(--text-secondary)] transition-colors hover:text-[var(--primary)] focus-visible:outline-none focus-visible:underline"
            >
              <Icon className="h-3.5 w-3.5" aria-hidden="true" />
              {label}
            </Link>
          ))}
        </nav>
      ) : null}

      {/* Middle 12-Column Row: Execution Health (Donut) + Needs Attention */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <Card className="lg:col-span-7">
          <CardHeader className="pb-3">
            <CardTitle className="text-sm font-semibold text-[var(--text-primary)]">
              Execution Health
            </CardTitle>
            <p className="text-xs text-[var(--text-secondary)]">
              Test case outcomes across recent completed runs (separate from run
              lifecycle status)
            </p>
          </CardHeader>
          <CardContent>
            <ExecutionOutcomeBar counts={data.outcomeCounts} />
          </CardContent>
        </Card>

        <Card className="lg:col-span-5">
          <CardHeader className="pb-3">
            <CardTitle className="text-sm font-semibold text-[var(--text-primary)]">
              Needs Attention
            </CardTitle>
            <p className="text-xs text-[var(--text-secondary)]">
              Operational items from recent completed runs and active reviews
            </p>
          </CardHeader>
          <CardContent>
            {hasIncompleteAttentionData ? (
              <div className="flex items-start gap-2.5 rounded-lg border border-[var(--status-flaky-border)] bg-[var(--surface-primary)] p-3 text-xs text-[var(--text-secondary)]">
                <AlertTriangle
                  className="mt-0.5 h-4 w-4 shrink-0 text-[var(--status-flaky-fg)]"
                  aria-hidden="true"
                />
                <div className="space-y-0.5">
                  <p className="font-medium text-[var(--text-primary)]">
                    Attention summary incomplete
                  </p>
                  <p>
                    One or more workspace queries did not return complete data.
                    Reload to verify current counts.
                  </p>
                </div>
              </div>
            ) : isAllClear ? (
              <div className="flex items-start gap-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-3.5 text-xs text-[var(--text-secondary)]">
                <CheckCircle2
                  className="mt-0.5 h-4 w-4 shrink-0 text-[var(--status-pass-fg)]"
                  aria-hidden="true"
                />
                <div className="space-y-0.5">
                  <p className="font-medium text-[var(--text-primary)]">
                    No immediate items require attention
                  </p>
                  <p>
                    Zero unable-to-run results, zero failed case results, and no
                    pending review actions right now.
                  </p>
                </div>
              </div>
            ) : (
              <ul className="divide-y divide-[var(--border-subtle)]/70">
                <li className="flex items-center justify-between gap-3 py-2.5 first:pt-0">
                  <div className="flex min-w-0 items-start gap-2.5">
                    <AlertCircle
                      className="mt-0.5 h-4 w-4 shrink-0 text-[var(--status-cannot-run-fg)]"
                      aria-hidden="true"
                    />
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-[var(--text-primary)]">
                        Unable-to-run results
                      </p>
                      <p className="text-[11px] text-[var(--text-muted)]">
                        Blocked by prerequisites or environment guards in recent
                        runs
                      </p>
                    </div>
                  </div>
                  <span className="shrink-0 text-sm font-semibold tabular-nums text-[var(--text-primary)]">
                    {unableToRunCount.toLocaleString()}
                  </span>
                </li>

                <li className="flex items-center justify-between gap-3 py-2.5">
                  <div className="flex min-w-0 items-start gap-2.5">
                    <XCircle
                      className="mt-0.5 h-4 w-4 shrink-0 text-[var(--status-fail-fg)]"
                      aria-hidden="true"
                    />
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-[var(--text-primary)]">
                        Failed test results
                      </p>
                      <p className="text-[11px] text-[var(--text-muted)]">
                        Recorded across latest 25 completed runs — inspect
                        evidence to classify
                      </p>
                    </div>
                  </div>
                  <span className="shrink-0 text-sm font-semibold tabular-nums text-[var(--text-primary)]">
                    {failedCount.toLocaleString()}
                  </span>
                </li>

                <li className="flex items-center justify-between gap-3 py-2.5 last:pb-0">
                  <div className="flex min-w-0 items-start gap-2.5">
                    <ClipboardCheck
                      className="mt-0.5 h-4 w-4 shrink-0 text-[var(--primary)]"
                      aria-hidden="true"
                    />
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-[var(--text-primary)]">
                        {data.isReviewQueueRole
                          ? "Pending your review"
                          : "Active QA reviews"}
                      </p>
                      <p className="text-[11px] text-[var(--text-muted)]">
                        {reviewDescription}
                      </p>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <span className="text-sm font-semibold tabular-nums text-[var(--text-primary)]">
                      {reviewCount.toLocaleString()}
                    </span>
                    {data.isReviewQueueRole ? (
                      <Link
                        href="/reviews"
                        className="inline-flex items-center gap-0.5 text-xs font-medium text-[var(--primary)] hover:underline"
                      >
                        Review
                        <ArrowRight className="h-3 w-3" aria-hidden="true" />
                      </Link>
                    ) : null}
                  </div>
                </li>
              </ul>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Bottom 12-Column Row: Recent Executions Table + Recent Projects List */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <Card className="overflow-hidden lg:col-span-8">
          <CardHeader className="flex-row items-center justify-between gap-3 pb-3">
            <div className="space-y-0.5">
              <CardTitle className="text-sm font-semibold text-[var(--text-primary)]">
                Recent Executions
              </CardTitle>
              <p className="text-xs text-[var(--text-secondary)]">
                Latest Playwright runs with lifecycle status and case outcomes
              </p>
            </div>
          </CardHeader>

          <CardContent className="p-0">
            <div className="w-full overflow-x-auto qa-scrollbar">
              <Table aria-label="Recent executions">
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead>Project</TableHead>
                    <TableHead>Lifecycle</TableHead>
                    <TableHead>Case Outcomes</TableHead>
                    <TableHead>Executed (UTC)</TableHead>
                    <TableHead className="text-right">Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.recentRuns.length === 0 ? (
                    <TableEmptyRow
                      colSpan={5}
                      icon={<PlayCircle className="h-5 w-5" aria-hidden="true" />}
                      title="No execution runs yet"
                      description="Open a project, prepare test cases, and start a browser run to view live results here."
                      action={
                        <Button variant="outline" size="sm" asChild>
                          <Link
                            href={`${APP_ROUTES.projects}?scope=created&tab=active`}
                          >
                            Browse Projects
                          </Link>
                        </Button>
                      }
                    />
                  ) : (
                    data.recentRuns.map((run) => {
                      const href =
                        run.projectId && run.isManagedRun
                          ? `${APP_ROUTES.projects}/${run.projectId}/runs/${run.id}`
                          : run.projectId
                            ? `${APP_ROUTES.projects}/${run.projectId}`
                            : `${APP_ROUTES.projects}?scope=created&tab=active`;

                      return (
                        <TableRow key={run.id}>
                          <TableCell className="max-w-[200px] truncate font-medium text-[var(--text-primary)]">
                            {run.projectName}
                          </TableCell>
                          <TableCell className="whitespace-nowrap">
                            <StatusBadge status={run.status} />
                          </TableCell>
                          <TableCell className="whitespace-nowrap text-xs tabular-nums text-[var(--text-secondary)]">
                            <span className="font-medium text-[var(--status-pass-fg)]">
                              {run.passed} passed
                            </span>
                            {" · "}
                            <span
                              className={
                                run.failed > 0
                                  ? "font-medium text-[var(--status-fail-fg)]"
                                  : undefined
                              }
                            >
                              {run.failed} failed
                            </span>
                            {run.flaky > 0 ? ` · ${run.flaky} flaky` : ""}
                            {run.cannotRun > 0
                              ? ` · ${run.cannotRun} unable to run`
                              : ""}
                          </TableCell>
                          <TableCell className="whitespace-nowrap text-xs tabular-nums text-[var(--text-muted)]">
                            {historyTimestamp(run.createdAt)}
                          </TableCell>
                          <TableCell className="whitespace-nowrap text-right">
                            <Link
                              href={href}
                              className="inline-flex items-center gap-1 text-xs font-medium text-[var(--primary)] hover:underline"
                            >
                              {run.projectId && run.isManagedRun
                                ? "Inspect"
                                : "Open"}
                              <ArrowRight
                                className="h-3 w-3"
                                aria-hidden="true"
                              />
                            </Link>
                          </TableCell>
                        </TableRow>
                      );
                    })
                  )}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>

        <Card className="lg:col-span-4">
          <CardHeader className="flex-row items-center justify-between gap-2 pb-3">
            <div className="space-y-0.5">
              <CardTitle className="text-sm font-semibold text-[var(--text-primary)]">
                Recent Projects
              </CardTitle>
              <p className="text-xs text-[var(--text-secondary)]">
                Latest accessible workspaces
              </p>
            </div>
            <Link
              href={`${APP_ROUTES.projects}?scope=created&tab=active`}
              className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-[var(--primary)] hover:underline"
            >
              View all
              <ArrowRight className="h-3 w-3" aria-hidden="true" />
            </Link>
          </CardHeader>

          <CardContent className="pt-0">
            {data.recentProjects.length === 0 ? (
              <EmptyState
                variant="embedded"
                icon={<FolderOpen className="h-5 w-5" aria-hidden="true" />}
                title="No projects yet"
                description="Create a project to import workbooks and run Playwright suites."
                action={
                  <Button size="sm" asChild>
                    <Link href={`${APP_ROUTES.projects}/new`}>
                      <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                      New Project
                    </Link>
                  </Button>
                }
              />
            ) : (
              <ul className="divide-y divide-[var(--border-subtle)]/70">
                {data.recentProjects.map((project) => (
                  <li key={project.id}>
                    <Link
                      href={`${APP_ROUTES.projects}/${project.id}`}
                      className="group flex items-center justify-between gap-3 py-2.5 transition-colors hover:text-[var(--primary)] focus-visible:outline-none focus-visible:underline"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-[var(--text-primary)] transition-colors group-hover:text-[var(--primary)]">
                          {project.name}
                        </p>
                        <p className="text-[11px] tabular-nums text-[var(--text-muted)]">
                          {historyTimestamp(project.createdAt)} UTC
                        </p>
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
    </div>
  );
}
