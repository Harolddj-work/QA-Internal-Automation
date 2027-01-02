import { readQaRole } from "../workbench-queries";
import type { Metadata } from "next";
import { PageContainer } from "@/shared/components/layout/page-container";
import {
  WorkbenchOverview,
  type DashboardData,
  type DashboardRecentProject,
  type DashboardRecentRun,
} from "@/modules/dashboard/components/workbench-overview";
import { requireUser } from "@/infrastructure/supabase/require-user";
import { createSupabaseServerClient } from "@/infrastructure/supabase/server";
import type { QaRole } from "@/modules/reviews/services/qa-workflow";
import type { RunStatus } from "@/shared/types";

export const metadata: Metadata = {
  title: "Dashboard",
};

const VALID_RUN_STATUSES = new Set<RunStatus>([
  "QUEUED",
  "RUNNING",
  "COMPLETED",
  "FAILED",
  "CANCELLED",
]);

function normalizeRunStatus(value: unknown): RunStatus {
  if (typeof value === "string" && VALID_RUN_STATUSES.has(value as RunStatus)) {
    return value as RunStatus;
  }
  return "QUEUED";
}

export default async function DashboardPage() {
  const { profile } = await requireUser();
  const supabase = await createSupabaseServerClient();

  async function loadReviews() {
    const qaRoleResult = await readQaRole();
    const qaRole: QaRole | null =
      !qaRoleResult.error &&
      (qaRoleResult.data === "qa" ||
        qaRoleResult.data === "qa_senior" ||
        qaRoleResult.data === "qa_manager")
        ? qaRoleResult.data
        : null;
    const isReviewQueueRole =
      qaRole === "qa_senior" || qaRole === "qa_manager";
    const reviewsRes = await (isReviewQueueRole
      ? supabase
          .from("qa_review_queue")
          .select("id", { count: "exact", head: true })
      : supabase
          .from("qa_reviews")
          .select("id", { count: "exact", head: true })
          .in("status", ["submitted", "in_review", "approved"]));
    return { qaRole, isReviewQueueRole, reviewsRes };
  }

  const [
    totalProjectsRes,
    createdProjectsRes,
    membershipsRes,
    recentProjectsRes,
    activeCasesRes,
    totalRunsRes,
    completedRunsRes,
    recentRunsRes,
    { qaRole, isReviewQueueRole, reviewsRes },
  ] = await Promise.all([
    supabase.from("projects").select("id", { count: "exact", head: true }),
    supabase
      .from("projects")
      .select("id", { count: "exact", head: true })
      .eq("user_id", profile.id),
    supabase
      .from("project_members")
      .select("project_id")
      .eq("user_id", profile.id),
    supabase
      .from("projects")
      .select("id, name, user_id, created_at")
      .order("created_at", { ascending: false })
      .order("id")
      .limit(6),
    supabase
      .from("qa_cases")
      .select("id", { count: "exact", head: true })
      .eq("retired", false),
    supabase
      .from("execution_runs")
      .select("id", { count: "exact", head: true }),
    supabase
      .from("execution_runs")
      .select("passed_cases, failed_cases, flaky_cases, cannot_run_cases")
      .eq("status", "COMPLETED")
      .order("created_at", { ascending: false })
      .limit(25),
    supabase
      .from("execution_runs")
      .select(
        "id, project_id, status, passed_cases, failed_cases, flaky_cases, cannot_run_cases, created_at, projects(name)",
      )
      .order("created_at", { ascending: false })
      .limit(5),
    loadReviews(),
  ]);

  const memberProjectIds = new Set(
    (membershipsRes.data ?? []).map((row) => row.project_id as string),
  );

  const recentRunIds = (recentRunsRes.data ?? []).map(
    (run) => run.id as string,
  );
  const [sharedRes, managedJobsRes] = await Promise.all([
    !membershipsRes.error && memberProjectIds.size > 0
      ? supabase
          .from("projects")
          .select("id", { count: "exact", head: true })
          .in("id", Array.from(memberProjectIds))
          .neq("user_id", profile.id)
      : null,
    recentRunIds.length > 0
      ? supabase.from("qa_jobs").select("run_id").in("run_id", recentRunIds)
      : null,
  ]);
  const sharedProjectsCount = sharedRes?.count ?? 0;
  const managedRunIds = new Set(
    (managedJobsRes?.data ?? []).map((job) => job.run_id as string),
  );

  const outcomeCounts = (completedRunsRes.data ?? []).reduce(
    (acc, row) => ({
      passed: acc.passed + Number(row.passed_cases ?? 0),
      failed: acc.failed + Number(row.failed_cases ?? 0),
      flaky: acc.flaky + Number(row.flaky_cases ?? 0),
      cannotRun: acc.cannotRun + Number(row.cannot_run_cases ?? 0),
    }),
    { passed: 0, failed: 0, flaky: 0, cannotRun: 0 },
  );

  const recentRuns: DashboardRecentRun[] = (recentRunsRes.data ?? []).map(
    (row) => {
      const projectRecord = Array.isArray(row.projects)
        ? row.projects[0]
        : row.projects;
      const projectName =
        projectRecord && typeof projectRecord.name === "string"
          ? projectRecord.name
          : "Project";

      return {
        id: row.id as string,
        projectId: typeof row.project_id === "string" ? row.project_id : null,
        projectName,
        status: normalizeRunStatus(row.status),
        passed: Number(row.passed_cases ?? 0),
        failed: Number(row.failed_cases ?? 0),
        flaky: Number(row.flaky_cases ?? 0),
        cannotRun: Number(row.cannot_run_cases ?? 0),
        createdAt: String(row.created_at),
        isManagedRun: managedRunIds.has(row.id as string),
      };
    },
  );

  const recentProjects: DashboardRecentProject[] = (
    recentProjectsRes.data ?? []
  ).map((project) => ({
    id: project.id as string,
    name: String(project.name),
    createdAt: String(project.created_at),
    relation:
      project.user_id === profile.id
        ? "Owner"
        : memberProjectIds.has(project.id as string)
          ? "Shared"
          : "Organization",
  }));

  const greetingName =
    profile.display_name?.trim() ||
    profile.email.split("@")[0] ||
    "QA Engineer";

  const dashboardData: DashboardData = {
    greetingName,
    isAdmin: profile.role === "admin",
    qaRole,
    totalProjects: totalProjectsRes.count ?? recentProjects.length,
    createdProjects: createdProjectsRes.count ?? 0,
    sharedProjects: sharedProjectsCount,
    activeTestCases: activeCasesRes.error ? null : (activeCasesRes.count ?? 0),
    totalRuns: totalRunsRes.error ? null : (totalRunsRes.count ?? 0),
    pendingReviewsCount: reviewsRes.error ? null : (reviewsRes.count ?? 0),
    isReviewQueueRole,
    outcomeCounts,
    recentRuns,
    recentProjects,
    hasDataWarning: Boolean(
      totalProjectsRes.error ||
        recentProjectsRes.error ||
        recentRunsRes.error,
    ),
  };

  return (
    <PageContainer>
      <WorkbenchOverview data={dashboardData} />
    </PageContainer>
  );
}
