import { Suspense } from "react";
import { DetailPanelSkeleton } from "@/shared/components/ui/skeletons";
import { readWorkspaceProject } from "../../workbench-queries";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  ArrowRight,
  ClipboardCheck,
  Download,
  ExternalLink,
  History,
  Sparkles,
  Users,
} from "lucide-react";
import { PageContainer } from "@/shared/components/layout/page-container";
import {
  HISTORY_PAGE_SIZE,
  HistoryPageLinks,
  historyTimestamp,
  readHistoryPage,
} from "@/shared/components/layout/history-list";
import { Alert, AlertDescription } from "@/shared/components/ui/alert";
import { Badge, StatusBadge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/shared/components/ui/card";
import { EmptyState } from "@/shared/components/ui/empty-state";
import {
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableHeader,
  TableRow,
} from "@/shared/components/ui/table";
import { ProjectMembersPanel } from "@/modules/projects/components/project-members-panel";
import { ProjectActivityDialog } from "@/modules/projects/components/project-activity-dialog";
import { ProjectWorkflowStepper } from "@/modules/projects/components/project-workflow-stepper";
import { CancelRunButton } from "@/modules/automation/components/cancel-run-button";
import { QaTemplateActivity } from "@/modules/test-cases/components/qa-template-activity";
import { TabNav } from "@/shared/components/ui/tabs";
import {
  ProjectReviewHistoryCard,
  QaProjectReview,
} from "@/modules/reviews/components/qa-project-review";
import type { QaWorkflowStatus } from "@/shared/constants/constants";
import { APP_ROUTES } from "@/shared/constants/constants";
import { isValidUuid } from "@/infrastructure/supabase/api-auth-core";
import { requireUser } from "@/infrastructure/supabase/require-user";
import { createSupabaseServerClient } from "@/infrastructure/supabase/server";
import {
  reviewStatusLabels,
  type QaProjectReviewEvent,
  type QaReviewCase,
} from "@/modules/reviews/services/qa-workflow";
import {
  evaluateTokenBudget,
  loadEffectiveAiTokenBudgetConfig,
  resolveProjectTokenThreshold,
} from "@/modules/administration/services/ai-token-budget";

export const metadata: Metadata = { title: "Project Details" };

const formatCost = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 6,
});

type ProjectTab = "overview" | "runs" | "reviews" | "access";

function mapReviewStatusBadge(status: string): QaWorkflowStatus {
  if (status === "certified" || status === "certified_with_exceptions") {
    return "CERTIFIED";
  }
  if (status === "approved" || status === "in_review") {
    return "IN_REVIEW";
  }
  if (status === "returned") {
    return "RETURNED";
  }
  return "AWAITING_REVIEW";
}

function readProjectTab(value: string | string[] | undefined): ProjectTab {
  if (value === "runs" || value === "reviews" || value === "access") {
    return value;
  }
  return "overview";
}

type ProjectPageProps = {
  params: Promise<{ projectId: string }>;
  searchParams: Promise<{
    tab?: string | string[];
    view?: string | string[];
    page?: string | string[];
    reviewPage?: string | string[];
  }>;
};

export default async function ProjectPage(props: ProjectPageProps) {
  const query = await props.searchParams;
  const tab = readProjectTab(query.tab);
  const key = tab === "runs" && query.view === "templates" ? "templates" : tab;
  return (
    <Suspense key={key} fallback={<DetailPanelSkeleton />}>
      <ProjectTabContent {...props} />
    </Suspense>
  );
}

async function ProjectTabContent({ params, searchParams }: ProjectPageProps) {
  const { profile } = await requireUser();
  const { projectId } = await params;
  if (!isValidUuid(projectId)) notFound();

  const supabase = await createSupabaseServerClient();
  const { data: project, error: projectError } = await readWorkspaceProject(projectId);
  if (projectError) throw new Error("Unable to load the workbook project.");
  if (!project) notFound();

  const query = await searchParams;
  const activeTab = readProjectTab(query.tab);
  const showTemplateActivity = activeTab === "runs" && query.view === "templates";
  const page = readHistoryPage(query.page);
  const reviewPage = readHistoryPage(query.reviewPage);
  const start = (page - 1) * HISTORY_PAGE_SIZE;

  const historyHref = (
    tab: ProjectTab,
    activityPage: number,
    nextReviewPage: number,
  ) => {
    const search = new URLSearchParams();
    if (tab !== "overview") search.set("tab", tab);
    if (activityPage > 1) search.set("page", String(activityPage));
    if (nextReviewPage > 1) search.set("reviewPage", String(nextReviewPage));
    return `${APP_ROUTES.projects}/${projectId}${search.size ? `?${search}` : ""}`;
  };

  const canManage =
    project.user_id === profile.id || profile.role === "admin";

  // Members viewing template activity do not need run history or job payloads.
  const templateMember = showTemplateActivity
    ? await supabase.rpc("qa_project_member", { project: projectId })
    : null;
  const overview = activeTab === "overview";
  const [
    history, usage, people, reviews,
    currentReview,
    snapshot,
    assignment,
    seniorOptions,
    seniorCandidates,
    events,
    membership,
    budgetConfig,
  ] = await Promise.all([
    activeTab === "runs" && templateMember?.data !== true ? supabase
      .from("project_activity")
      .select("*", { count: "exact" })
      .eq("project_id", projectId)
      .order("created_at", { ascending: false })
      .order("id")
      .order("activity")
      .range(start, start + HISTORY_PAGE_SIZE - 1) : null,
    overview ? supabase
      .from("project_ai_usage_by_activity")
      .select("*")
      .eq("project_id", projectId)
      .order("activity") : null,
    overview || activeTab === "access" ? supabase.rpc("project_people", { target_project: projectId }) : null,
    activeTab === "reviews" ? supabase
      .from("qa_reviews")
      .select("id,root_run_id,status,submitted_at,manager_name,certified_at", {
        count: "exact",
      })
      .eq("project_id", projectId)
      .order("submitted_at", { ascending: false })
      .order("id")
      .range(
        (reviewPage - 1) * HISTORY_PAGE_SIZE,
        reviewPage * HISTORY_PAGE_SIZE - 1,
      ) : null,
    overview ? supabase
      .from("qa_reviews")
      .select("id,status,submitted_by,decision_note")
      .eq("project_id", projectId)
      .is("root_run_id", null)
      .order("submitted_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(1)
      .maybeSingle() : null,
    overview ? supabase.rpc("qa_project_review_snapshot", { project: projectId }) : null,
    overview ? supabase
      .from("projects")
      .select("qa_senior_id")
      .eq("id", projectId)
      .maybeSingle() : null,
    overview ? supabase.rpc("qa_project_seniors", { project: projectId }) : null,
    overview && canManage
      ? supabase.rpc("qa_project_senior_candidates", { project: projectId })
      : null,
    activeTab === "reviews" ? supabase.rpc("qa_project_review_events", { project: projectId }) : null,
    templateMember ?? (overview || activeTab === "runs" ? supabase.rpc("qa_project_member", { project: projectId }) : null),
    overview ? loadEffectiveAiTokenBudgetConfig(supabase) : null,
  ]);

  const runIds = (history?.data ?? [])
    .filter((entry) => entry.activity === "Automation run")
    .map((entry) => entry.id);
  const activeRunIds = (history?.data ?? [])
    .filter(entry => entry.activity === "Automation run" && (entry.status === "QUEUED" || entry.status === "RUNNING"))
    .map(entry => entry.id);
  const [jobs, runOverridesRes, ownActiveRuns] = runIds.length
    ? await Promise.all([
        supabase.from("qa_jobs").select("run_id,selection,result").in("run_id", runIds),
        supabase
          .from("qa_verdict_overrides")
          .select("run_id,case_id,override_status")
          .in("run_id", runIds),
        activeRunIds.length
          ? supabase.from("execution_runs").select("id").in("id", activeRunIds)
              .eq("user_id", profile.id).in("status", ["QUEUED", "RUNNING"])
          : null,
      ])
    : [null, null, null];
  const managedRuns = new Set((jobs?.data ?? []).map((job) => job.run_id));
  const overridesByRun = new Map<string, Map<string, string>>();
  if (runOverridesRes && !runOverridesRes.error && Array.isArray(runOverridesRes.data)) {
    for (const row of runOverridesRes.data) {
      let map = overridesByRun.get(row.run_id);
      if (!map) {
        map = new Map<string, string>();
        overridesByRun.set(row.run_id, map);
      }
      map.set(row.case_id, row.override_status);
    }
  }
  interface RunHistoryCaseChip {
    caseId: string;
    key: string;
    title: string;
    status?: string;
    overridden?: boolean;
  }
  const runCasesByRunId = new Map<string, RunHistoryCaseChip[]>();
  const runNeedsReviewCountByRunId = new Map<string, number>();
  const runOverrideCountByRunId = new Map<string, number>();
  for (const job of jobs?.data ?? []) {
    const rawSelection = Array.isArray(job.selection)
      ? (job.selection as Array<{ caseId?: string; key?: string; content?: { title?: string } }>)
      : [];
    const rawResultCases =
      job.result && typeof job.result === "object" && Array.isArray((job.result as { cases?: unknown }).cases)
        ? ((job.result as { cases: Array<{ caseId?: string; key?: string; title?: string; status?: string }> }).cases)
        : [];
    const resultByCaseId = new Map<string, { key?: string; title?: string; status?: string }>();
    for (const item of rawResultCases) {
      if (item.caseId) resultByCaseId.set(item.caseId, item);
    }
    const runOverrideMap = overridesByRun.get(job.run_id);
    const chips: RunHistoryCaseChip[] = [];
    const seen = new Set<string>();
    for (const snap of rawSelection) {
      if (!snap.caseId || !snap.key || seen.has(snap.caseId)) continue;
      seen.add(snap.caseId);
      const resItem = resultByCaseId.get(snap.caseId);
      const overrideStatus = runOverrideMap?.get(snap.caseId);
      chips.push({
        caseId: snap.caseId,
        key: snap.key,
        title: (snap.content?.title ?? resItem?.title ?? "").trim(),
        status: overrideStatus ?? resItem?.status,
        ...(overrideStatus ? { overridden: true } : {}),
      });
    }
    for (const item of rawResultCases) {
      if (!item.caseId || !item.key || seen.has(item.caseId)) continue;
      seen.add(item.caseId);
      const overrideStatus = runOverrideMap?.get(item.caseId);
      chips.push({
        caseId: item.caseId,
        key: item.key,
        title: (item.title ?? "").trim(),
        status: overrideStatus ?? item.status,
        ...(overrideStatus ? { overridden: true } : {}),
      });
    }
    if (chips.length > 0) {
      runCasesByRunId.set(job.run_id, chips);
      const needsReviewCount = chips.filter((c) => c.status === "NEEDS_REVIEW").length;
      if (needsReviewCount > 0) runNeedsReviewCountByRunId.set(job.run_id, needsReviewCount);
      const overrideCount = chips.filter((c) => c.overridden).length;
      if (overrideCount > 0) runOverrideCountByRunId.set(job.run_id, overrideCount);
    }
  }
  const cancellableRuns = new Set((ownActiveRuns?.data ?? []).map(run => run.id));

  const roster: Array<{
    id: string;
    email: string;
    display_name: string | null;
    is_owner: boolean;
  }> = people?.data ?? [];
  const workflowError = [
    currentReview,
    snapshot,
    assignment,
    seniorOptions,
    seniorCandidates,
    membership,
  ].find((result) => result?.error)?.error;

  const totals = (usage?.data ?? []).reduce(
    (sum, row) => ({
      requests: sum.requests + Number(row.requests),
      tokens: sum.tokens + Number(row.total_tokens),
      cachedInputTokens: sum.cachedInputTokens + Number(row.cached_input_tokens ?? 0),
      reasoningTokens: sum.reasoningTokens + Number(row.reasoning_tokens ?? 0),
      cost:
        row.estimated_cost_usd === null
          ? sum.cost
          : (sum.cost ?? 0) + Number(row.estimated_cost_usd),
      unpriced: sum.unpriced + Number(row.unpriced_requests),
    }),
    { requests: 0, tokens: 0, cachedInputTokens: 0, reasoningTokens: 0, cost: null as number | null, unpriced: 0 },
  );

  return (
    <PageContainer className="space-y-4 pt-3">
      {/* Tab 1: Overview */}
      {overview && budgetConfig ? (
        <>
          {workflowError ? (
            <Alert variant="destructive">
              <AlertDescription>
                {["PGRST202", "PGRST204", "42703", "42883"].includes(
                  workflowError.code,
                )
                  ? "Project-wide review needs the project review database migration. Apply it in Supabase and refresh."
                  : "Unable to load project review. Refresh to try again."}
              </AlertDescription>
            </Alert>
          ) : (
            <>
              <ProjectWorkflowStepper
                projectId={projectId}
                snapshot={(snapshot?.data ?? []) as QaReviewCase[]}
                assignee={assignment?.data?.qa_senior_id ?? null}
                reviewStatus={currentReview?.data?.status}
                reviewId={currentReview?.data?.id}
              />
              <div id="project-review" className="scroll-mt-20">
                <QaProjectReview
                  projectId={projectId}
                  current={currentReview?.data ?? null}
                  snapshot={(snapshot?.data ?? []) as QaReviewCase[]}
                  assignee={assignment?.data?.qa_senior_id ?? null}
                  seniors={seniorOptions?.data ?? []}
                  candidates={seniorCandidates?.data ?? []}
                  canSubmit={membership?.data === true}
                  canAssign={canManage}
                  viewerId={profile.id}
                />
              </div>
            </>
          )}

          {/* Consolidated Project Details + Compact Token Usage */}
          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader className="flex-row items-center justify-between gap-3">
                <CardTitle className="text-base font-semibold">
                  Project Details
                </CardTitle>
                <Button variant="ghost" size="sm" asChild>
                  <Link href={`${APP_ROUTES.projects}/${projectId}?tab=access`}>
                    <Users className="h-3.5 w-3.5" aria-hidden="true" />
                    {roster.length} {roster.length === 1 ? "member" : "members"}
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Link>
                </Button>
              </CardHeader>
              <CardContent className="space-y-4 text-sm">
                <p className="whitespace-pre-wrap break-words text-[var(--text-secondary)]">
                  {project.description || "No description provided."}
                </p>
                <dl className="grid grid-cols-2 gap-4 border-t border-[var(--border-subtle)]/70 pt-3">
                  <div>
                    <dt className="text-xs text-[var(--text-muted)]">
                      Created
                    </dt>
                    <dd className="mt-0.5 text-sm font-medium tabular-nums text-[var(--text-primary)]">
                      {historyTimestamp(project.created_at)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-[var(--text-muted)]">
                      Quick Action
                    </dt>
                    <dd className="mt-0.5">
                      <Link
                        href={`${APP_ROUTES.projects}/${projectId}/upload`}
                        className="inline-flex items-center gap-1 text-sm font-medium text-[var(--link-accent)] hover:text-[var(--link-accent-hover)] hover:underline"
                      >
                        Workbook &amp; Test Cases
                        <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                      </Link>
                    </dd>
                  </div>
                </dl>
              </CardContent>
            </Card>

            {usage?.error ? (
              <Alert variant="destructive">
                <AlertDescription>
                  Unable to load project token usage.
                </AlertDescription>
              </Alert>
            ) : (() => {
              const projectThreshold = resolveProjectTokenThreshold(projectId, budgetConfig);
              const projectBudget = evaluateTokenBudget(
                totals.tokens,
                projectThreshold,
                budgetConfig.warningPercent,
              );
              const barColor =
                projectBudget.status === "exceeded"
                  ? "bg-[var(--status-fail-fg)]"
                  : projectBudget.status === "warning"
                    ? "bg-[var(--status-flaky-fg)]"
                    : "bg-emerald-500";
              return (
              <Card>
                <CardHeader className="flex-row flex-wrap items-center justify-between gap-3">
                  <CardTitle className="flex items-center gap-2 text-base font-semibold">
                    <Sparkles
                      className="h-4 w-4 text-[var(--primary)]"
                      aria-hidden="true"
                    />
                    Token Usage
                  </CardTitle>
                  <Badge
                    variant="muted"
                    className={
                      projectBudget.status === "exceeded"
                        ? "border-[var(--status-fail-border)] bg-[var(--status-fail-bg)] text-[11px] text-[var(--status-fail-fg)]"
                        : projectBudget.status === "warning"
                          ? "border-[var(--status-flaky-border)] bg-[var(--status-flaky-bg)] text-[11px] text-[var(--status-flaky-fg)]"
                          : "border-[var(--status-pass-border)] bg-[var(--status-pass-bg)] text-[11px] text-[var(--status-pass-fg)]"
                    }
                  >
                    {projectBudget.status === "exceeded"
                      ? "Threshold reached · Non-blocking"
                      : projectBudget.status === "warning"
                        ? "Approaching threshold"
                        : "Within threshold"}
                  </Badge>
                </CardHeader>
                <CardContent className="space-y-4">
                  <dl className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
                    <div className="rounded-lg border border-[var(--border-subtle)]/70 bg-[var(--surface-secondary)]/25 p-3">
                      <dt className="text-xs text-[var(--text-muted)]">
                        Tokens used
                      </dt>
                      <dd className="mt-0.5 text-lg font-semibold tabular-nums text-[var(--text-primary)]">
                        {projectBudget.used.toLocaleString()}
                      </dd>
                    </div>
                    <div className="rounded-lg border border-[var(--border-subtle)]/70 bg-[var(--surface-secondary)]/25 p-3">
                      <dt className="text-xs text-[var(--text-muted)]">
                        {projectBudget.overBy > 0 ? "Over threshold by" : "Tokens remaining"}
                      </dt>
                      <dd
                        className={`mt-0.5 text-lg font-semibold tabular-nums ${
                          projectBudget.overBy > 0
                            ? "text-[var(--status-fail-fg)]"
                            : "text-emerald-600 dark:text-emerald-400"
                        }`}
                      >
                        {projectBudget.overBy > 0
                          ? `+${projectBudget.overBy.toLocaleString()}`
                          : projectBudget.remaining.toLocaleString()}
                      </dd>
                    </div>
                    <div className="rounded-lg border border-[var(--border-subtle)]/70 bg-[var(--surface-secondary)]/25 p-3">
                      <dt className="text-xs text-[var(--text-muted)]">
                        AI requests
                      </dt>
                      <dd className="mt-0.5 text-lg font-semibold tabular-nums text-[var(--text-primary)]">
                        {totals.requests.toLocaleString()}
                      </dd>
                    </div>
                    <div className="rounded-lg border border-[var(--border-subtle)]/70 bg-[var(--surface-secondary)]/25 p-3">
                      <dt className="text-xs text-[var(--text-muted)]">
                        Estimated cost
                      </dt>
                      <dd className="mt-0.5 text-lg font-semibold tabular-nums text-[var(--text-primary)]">
                        {totals.cost === null
                          ? totals.unpriced
                            ? "Rate unavailable"
                            : "—"
                          : formatCost.format(totals.cost)}
                        {totals.cost !== null && totals.unpriced
                          ? " (partial)"
                          : ""}
                      </dd>
                    </div>
                  </dl>
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-secondary)]">
                      <span>
                        Project soft threshold ({projectBudget.percentUsed}% used)
                      </span>
                      <span className="tabular-nums text-[var(--text-muted)]">
                        {projectBudget.used.toLocaleString()} /{" "}
                        {projectBudget.limit.toLocaleString()} tokens
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--surface-secondary)]">
                      <div
                        className={`h-full rounded-full ${barColor}`}
                        style={{
                          width: `${projectBudget.used > 0 ? Math.max(2, projectBudget.barPercent) : 0}%`,
                        }}
                      />
                    </div>
                    <p className="text-[11px] text-[var(--text-muted)]">
                      Advisory only — reaching this threshold never blocks test runs.
                      {totals.cachedInputTokens > 0 || totals.reasoningTokens > 0 ? (
                        <span className="ml-1 tabular-nums">
                          ({[
                            totals.cachedInputTokens > 0 ? `${totals.cachedInputTokens.toLocaleString()} cached input` : null,
                            totals.reasoningTokens > 0 ? `${totals.reasoningTokens.toLocaleString()} reasoning` : null,
                          ].filter(Boolean).join(" · ")})
                        </span>
                      ) : null}
                    </p>
                  </div>
                  {usage?.data?.length ? (
                    <ul className="divide-y divide-[var(--border-subtle)] border-t border-[var(--border-subtle)] text-xs">
                      {usage?.data.map((row) => (
                        <li
                          key={row.activity}
                          className="flex justify-between gap-3 py-2 text-[var(--text-secondary)]"
                        >
                          <span>{row.activity}</span>
                          <span className="font-medium tabular-nums text-[var(--text-primary)]">
                            {Number(row.total_tokens).toLocaleString()} tokens
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </CardContent>
              </Card>
              );
            })()}
          </div>
        </>
      ) : null}

      {/* Tab 3: Runs & History */}
      {activeTab === "runs" && membership?.data === true && (
        <TabNav aria-label="Project history views" items={[
          { label: "Runs", href: historyHref("runs", 1, reviewPage), active: !showTemplateActivity },
          { label: "Template Activity", href: `${APP_ROUTES.projects}/${projectId}?tab=runs&view=templates`, active: showTemplateActivity },
        ]} />
      )}
      {showTemplateActivity && membership?.data === true && <QaTemplateActivity projectId={projectId} />}
      {activeTab === "runs" && (!showTemplateActivity || membership?.data !== true) ? (
        history?.error ? (
          <Alert variant="destructive">
            <AlertDescription>Unable to load project activity.</AlertDescription>
          </Alert>
        ) : (
          <Card>
            <CardHeader className="flex-row flex-wrap items-center justify-between gap-3">
              <div className="space-y-0.5">
                <CardTitle className="flex items-center gap-2 text-base font-semibold">
                  <History
                    className="h-4 w-4 text-[var(--primary)]"
                    aria-hidden="true"
                  />
                  Runs &amp; History
                </CardTitle>
                <p className="text-xs text-[var(--text-secondary)]">
                  Execution runs and workbook preparations recorded for this project.
                </p>
              </div>
              {(history?.count ?? 0) > 0 ? (
                <Badge variant="muted" className="tabular-nums">
                  {(history?.count ?? 0).toLocaleString()}{" "}
                  {(history?.count ?? 0) === 1 ? "record" : "records"}
                </Badge>
              ) : null}
            </CardHeader>
            <CardContent className="space-y-4">
              {(history?.data ?? []).length === 0 ? (
                <EmptyState
                  icon={<History className="h-5 w-5" aria-hidden="true" />}
                  title={
                    page > 1
                      ? "No activity on this page"
                      : "No execution history yet"
                  }
                  description={
                    page > 1
                      ? "Try returning to an earlier page to view recorded runs."
                      : "Upload a workbook and run test cases to start recording execution history and evidence."
                  }
                  action={
                    page > 1 ? (
                      <Button variant="outline" size="sm" asChild>
                        <Link href={historyHref("runs", 1, reviewPage)}>
                          First
                        </Link>
                      </Button>
                    ) : (
                      <Button variant="outline" size="sm" asChild>
                        <Link href={`${APP_ROUTES.projects}/${projectId}/upload`}>
                          Workbook
                        </Link>
                      </Button>
                    )
                  }
                />
              ) : (
                <TableContainer>
                  <Table aria-label="Runs & History">
                    <TableHeader>
                      <TableRow className="hover:bg-transparent">
                        <TableHead>Test Cases &amp; Activity</TableHead>
                        <TableHead>Date</TableHead>
                        <TableHead>Status</TableHead>
                        <TableHead>Results</TableHead>
                        <TableHead className="text-right">Actions</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {(history?.data ?? []).map((entry) => {
                        const isCompletedRun =
                          entry.status === "COMPLETED" &&
                          entry.activity === "Automation run";
                        const canDownloadWorkbook =
                          isCompletedRun && Boolean(entry.output_file_name);
                        const runCases = runCasesByRunId.get(entry.id) ?? [];
                        const needsReviewCount = runNeedsReviewCountByRunId.get(entry.id) ?? 0;
                        const overrideCount = runOverrideCountByRunId.get(entry.id) ?? 0;
                        const visibleChips = runCases.slice(0, 4);
                        const hiddenChips = runCases.slice(4);
                        const chipTone = (status?: string) => {
                          if (status === "PASS") {
                            return "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300";
                          }
                          if (status === "FAIL" || status === "ERROR") {
                            return "border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300";
                          }
                          if (status === "NEEDS_REVIEW" || status === "FLAKY") {
                            return "border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-300";
                          }
                          return "border-[var(--border-subtle)] bg-[var(--surface-secondary)]/60 text-[var(--text-primary)]";
                        };

                        return (
                          <TableRow key={`${entry.activity}:${entry.id}`}>
                            <TableCell className="max-w-[380px]">
                              <div className="space-y-1.5">
                                {runCases.length === 1 ? (
                                  <div className="space-y-0.5">
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <Link
                                        href={`/projects/${projectId}/runs/${entry.id}#${encodeURIComponent(runCases[0]!.key)}`}
                                        className={`inline-flex items-center rounded border px-1.5 py-0.5 font-mono text-[11px] font-semibold hover:underline ${chipTone(runCases[0]!.status)}`}
                                        title={runCases[0]!.title ? `${runCases[0]!.key} · ${runCases[0]!.title}` : runCases[0]!.key}
                                      >
                                        {runCases[0]!.key}
                                      </Link>
                                      {runCases[0]!.title ? (
                                        <span
                                          className="truncate text-sm font-medium text-[var(--text-primary)]"
                                          title={runCases[0]!.title}
                                        >
                                          {runCases[0]!.title}
                                        </span>
                                      ) : null}
                                    </div>
                                    <div className="flex flex-wrap items-center gap-1.5 text-xs text-[var(--text-muted)]">
                                      <span>{entry.activity}</span>
                                      {entry.workbook_name ? (
                                        <span className="truncate" title={entry.workbook_name}>
                                          · {entry.workbook_name}
                                        </span>
                                      ) : null}
                                    </div>
                                  </div>
                                ) : runCases.length > 1 ? (
                                  <div className="space-y-1">
                                    <div className="flex flex-wrap items-center gap-1">
                                      {visibleChips.map((tc) => (
                                        <Link
                                          key={tc.caseId}
                                          href={`/projects/${projectId}/runs/${entry.id}#${encodeURIComponent(tc.key)}`}
                                          className={`inline-flex items-center rounded border px-1.5 py-0.5 font-mono text-[11px] font-medium hover:underline ${chipTone(tc.status)}`}
                                          title={`${tc.key}${tc.title ? ` · ${tc.title}` : ""}${tc.status ? ` (${tc.status})` : ""}`}
                                        >
                                          {tc.key}
                                        </Link>
                                      ))}
                                      {hiddenChips.length > 0 ? (
                                        <details className="inline-block">
                                          <summary className="cursor-pointer list-none rounded border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] select-none">
                                            +{hiddenChips.length} more
                                          </summary>
                                          <div className="mt-1.5 flex flex-wrap gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-2">
                                            {hiddenChips.map((tc) => (
                                              <Link
                                                key={tc.caseId}
                                                href={`/projects/${projectId}/runs/${entry.id}#${encodeURIComponent(tc.key)}`}
                                                className={`inline-flex items-center rounded border px-1.5 py-0.5 font-mono text-[11px] font-medium hover:underline ${chipTone(tc.status)}`}
                                                title={`${tc.key}${tc.title ? ` · ${tc.title}` : ""}${tc.status ? ` (${tc.status})` : ""}`}
                                              >
                                                {tc.key}
                                              </Link>
                                            ))}
                                          </div>
                                        </details>
                                      ) : null}
                                    </div>
                                    <div className="flex flex-wrap items-center gap-1.5 text-xs text-[var(--text-muted)]">
                                      <span className="truncate font-medium text-[var(--text-secondary)]" title={entry.workbook_name ?? undefined}>
                                        {entry.workbook_name ?? entry.activity}
                                      </span>
                                      <span className="tabular-nums">
                                        · {runCases.length} cases
                                      </span>
                                    </div>
                                  </div>
                                ) : (
                                  <div className="space-y-1">
                                    <p
                                      className="truncate font-medium text-[var(--text-primary)]"
                                      title={entry.workbook_name ?? undefined}
                                    >
                                      {entry.workbook_name ?? "—"}
                                    </p>
                                    <div className="flex flex-wrap items-center gap-1.5 text-xs text-[var(--text-muted)]">
                                      <span>{entry.activity}</span>
                                      {entry.total_cases !== null ? (
                                        <span className="tabular-nums">
                                          · {entry.total_cases}{" "}
                                          {entry.total_cases === 1 ? "case" : "cases"}
                                        </span>
                                      ) : null}
                                    </div>
                                  </div>
                                )}
                              </div>
                            </TableCell>
                            <TableCell className="whitespace-nowrap text-xs tabular-nums text-[var(--text-secondary)]">
                              {historyTimestamp(entry.created_at)}
                            </TableCell>
                            <TableCell className="whitespace-nowrap">
                              <StatusBadge status={entry.status} />
                            </TableCell>
                            <TableCell>
                              {entry.ready_cases !== null ? (
                                <span className="text-xs font-medium tabular-nums text-[var(--text-secondary)]">
                                  {entry.ready_cases} ready
                                </span>
                              ) : isCompletedRun ? (
                                <div className="flex flex-wrap items-center gap-1.5 text-xs tabular-nums">
                                  <span className="rounded-md bg-emerald-500/10 px-2 py-0.5 font-medium text-emerald-600 dark:text-emerald-300">
                                    {entry.passed_cases ?? 0} passed
                                  </span>
                                  {(entry.failed_cases ?? 0) > 0 ? (
                                    <span className="rounded-md bg-rose-500/10 px-2 py-0.5 font-medium text-rose-600 dark:text-rose-300">
                                      {entry.failed_cases} failed
                                    </span>
                                  ) : null}
                                  {needsReviewCount > 0 ? (
                                    <span className="rounded-md bg-amber-500/10 px-2 py-0.5 font-medium text-amber-700 dark:text-amber-300">
                                      {needsReviewCount} needs review
                                    </span>
                                  ) : null}
                                  {(entry.flaky_cases ?? 0) > 0 ? (
                                    <span className="rounded-md bg-amber-500/10 px-2 py-0.5 font-medium text-amber-700 dark:text-amber-300">
                                      {entry.flaky_cases} flaky
                                    </span>
                                  ) : null}
                                  {(entry.cannot_run_cases ?? 0) > 0 ? (
                                    <span className="rounded-md bg-[var(--surface-secondary)] px-2 py-0.5 font-medium text-[var(--text-secondary)]">
                                      {entry.cannot_run_cases} unable to run
                                    </span>
                                  ) : null}
                                  {overrideCount > 0 ? (
                                    <span className="rounded-md border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/60 px-2 py-0.5 font-medium text-[var(--text-primary)]">
                                      {overrideCount} overridden
                                    </span>
                                  ) : null}
                                </div>
                              ) : (
                                <span className="text-xs text-[var(--text-muted)]">
                                  —
                                </span>
                              )}
                            </TableCell>
                            <TableCell className="whitespace-nowrap text-right">
                              <div className="inline-flex items-center justify-end gap-1.5">
                                {membership?.data === true && cancellableRuns.has(entry.id) && (
                                  <CancelRunButton target={{ runId: entry.id }} label={entry.workbook_name ?? "automation"} />
                                )}
                                {managedRuns.has(entry.id) ? (
                                  <Button
                                    variant="outline"
                                    size="sm"
                                    asChild
                                    title="Open test run details"
                                  >
                                    <Link
                                      href={`/projects/${projectId}/runs/${entry.id}`}
                                    >
                                      <ExternalLink
                                        className="h-3.5 w-3.5"
                                        aria-hidden="true"
                                      />
                                      Open
                                    </Link>
                                  </Button>
                                ) : (
                                  <ProjectActivityDialog
                                    projectId={projectId}
                                    activityId={entry.id}
                                    kind={
                                      entry.activity === "Automation run"
                                        ? "run"
                                        : "preparation"
                                    }
                                    workbookName={entry.workbook_name}
                                  />
                                )}
                                {canDownloadWorkbook ? (
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    asChild
                                    title="Download Excel results workbook"
                                  >
                                    <a
                                      href={`/api/automation/${entry.id}/workbook`}
                                    >
                                      <Download
                                        className="h-3.5 w-3.5"
                                        aria-hidden="true"
                                      />
                                      Download
                                    </a>
                                  </Button>
                                ) : null}
                              </div>
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </TableContainer>
              )}
              <HistoryPageLinks
                page={page}
                count={history?.count ?? 0}
                href={(value) => historyHref("runs", value, reviewPage)}
              />
            </CardContent>
          </Card>
        )
      ) : null}

      {/* Tab 4: Reviews */}
      {activeTab === "reviews" ? (
        <div className="space-y-6">
          {reviews?.error ? (
            <Alert variant="destructive">
              <AlertDescription>Unable to load QA reviews.</AlertDescription>
            </Alert>
          ) : (
            <Card>
              <CardHeader className="flex-row flex-wrap items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <CardTitle className="flex items-center gap-2 text-base font-semibold">
                    <ClipboardCheck
                      className="h-4 w-4 text-[var(--primary)]"
                      aria-hidden="true"
                    />
                    QA Reviews and Certifications
                  </CardTitle>
                  <p className="text-xs text-[var(--text-secondary)]">
                    Formal QA submissions, senior reviews, and manager certifications for this project.
                  </p>
                </div>
                {(reviews?.count ?? 0) > 0 ? (
                  <Badge variant="muted" className="tabular-nums">
                    {(reviews?.count ?? 0).toLocaleString()}{" "}
                    {(reviews?.count ?? 0) === 1 ? "review" : "reviews"}
                  </Badge>
                ) : null}
              </CardHeader>
              <CardContent className="space-y-4">
                {(reviews?.data ?? []).length === 0 ? (
                  <EmptyState
                    icon={<ClipboardCheck className="h-5 w-5" aria-hidden="true" />}
                    title={
                      reviewPage > 1
                        ? "No reviews on this page"
                        : "No QA submissions yet"
                    }
                    description={
                      reviewPage > 1
                        ? "Return to an earlier page to view submitted QA reviews."
                        : "Submit this project from the Overview tab to begin QA Senior review and certification."
                    }
                    action={
                      reviewPage > 1 ? (
                        <Button variant="outline" size="sm" asChild>
                          <Link href={historyHref("reviews", page, 1)}>
                            First
                          </Link>
                        </Button>
                      ) : (
                        <Button variant="outline" size="sm" asChild>
                          <Link href={`${APP_ROUTES.projects}/${projectId}#project-review`}>
                            Overview
                          </Link>
                        </Button>
                      )
                    }
                  />
                ) : (
                  <TableContainer>
                    <Table aria-label="QA Reviews and Certifications">
                      <TableHeader>
                        <TableRow className="hover:bg-transparent">
                          <TableHead>Submitted</TableHead>
                          <TableHead>Scope</TableHead>
                          <TableHead>Status</TableHead>
                          <TableHead>Released By</TableHead>
                          <TableHead className="text-right">Actions</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {(reviews?.data ?? []).map((item) => {
                          const statusLabel =
                            reviewStatusLabels[item.status] ?? item.status;
                          return (
                            <TableRow key={item.id}>
                              <TableCell className="whitespace-nowrap text-xs font-medium tabular-nums text-[var(--text-primary)]">
                                {historyTimestamp(item.submitted_at)}
                              </TableCell>
                              <TableCell className="whitespace-nowrap">
                                {item.root_run_id ? (
                                  <Link
                                    href={`/projects/${projectId}/runs/${item.root_run_id}`}
                                    className="inline-flex items-center"
                                  >
                                    <Badge variant="emerald" className="font-mono text-[11px]">
                                      Run {item.root_run_id.slice(0, 8)}
                                    </Badge>
                                  </Link>
                                ) : (
                                  <Badge variant="muted" className="text-[11px]">
                                    Project
                                  </Badge>
                                )}
                              </TableCell>
                              <TableCell>
                                <div className="flex flex-wrap items-center gap-2">
                                  <StatusBadge
                                    status={mapReviewStatusBadge(item.status)}
                                  />
                                  <span className="text-xs text-[var(--text-secondary)]">
                                    {statusLabel}
                                  </span>
                                </div>
                              </TableCell>
                              <TableCell className="text-sm text-[var(--text-primary)]">
                                {item.certified_at && item.manager_name ? (
                                  <div className="space-y-0.5">
                                    <p className="font-medium">
                                      {item.manager_name}
                                    </p>
                                    <p className="text-xs tabular-nums text-[var(--text-muted)]">
                                      {historyTimestamp(item.certified_at)}
                                    </p>
                                  </div>
                                ) : (
                                  <span className="text-xs text-[var(--text-muted)]">
                                    —
                                  </span>
                                )}
                              </TableCell>
                              <TableCell className="whitespace-nowrap text-right">
                                <Button
                                  variant="outline"
                                  size="sm"
                                  asChild
                                  title="Open QA review and certification details"
                                >
                                  <Link
                                    href={`/projects/${projectId}/reviews/${item.id}`}
                                  >
                                    <ExternalLink
                                      className="h-3.5 w-3.5"
                                      aria-hidden="true"
                                    />
                                    Open
                                  </Link>
                                </Button>
                              </TableCell>
                            </TableRow>
                          );
                        })}
                      </TableBody>
                    </Table>
                  </TableContainer>
                )}
                <HistoryPageLinks
                  page={reviewPage}
                  count={reviews?.count ?? 0}
                  href={(value) => historyHref("reviews", page, value)}
                />
              </CardContent>
            </Card>
          )}

          {!workflowError ? (
            <ProjectReviewHistoryCard
              projectId={projectId}
              events={(events?.data ?? []) as QaProjectReviewEvent[]}
            />
          ) : null}
        </div>
      ) : null}

      {/* Tab 5: Members & Access */}
      {activeTab === "access" ? (
        <ProjectMembersPanel
          projectId={projectId}
          projectName={project.name}
          roster={roster}
          canManage={canManage}
          loadError={Boolean(people?.error)}
        />
      ) : null}
    </PageContainer>
  );
}
