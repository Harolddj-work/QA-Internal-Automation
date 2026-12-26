import type { Metadata } from "next";
import { PageContainer, PageHeader } from "@/shared/components/layout/page-container";
import {
  AdminAiUsageTab,
  type AdminAiUsageBreakdownItem,
  type AdminAiUsageEvent,
  type AdminAiUsageProjectTotal,
  type AdminAiUsageSummary,
} from "@/modules/administration/components/admin-ai-usage-tab";
import { loadEffectiveAiTokenBudgetConfig } from "@/modules/administration/services/ai-token-budget";
import { AdminAuditLogsTab } from "@/modules/administration/components/admin-audit-logs-tab";
import { AdminInvitationsTab } from "@/modules/administration/components/admin-invitations-tab";
import {
  AdminOverviewTab,
  type AdminAiOverviewData,
} from "@/modules/administration/components/admin-overview-tab";
import { AdminUsersTab } from "@/modules/administration/components/admin-users-tab";
import { AdminWorkspaceTabs, readAdminTab } from "@/modules/administration/components/admin-workspace-tabs";
import { TeamCaseTemplates } from "@/modules/test-cases/components/qa-case-templates";
import { QaTemplateActivity } from "@/modules/test-cases/components/qa-template-activity";
import { TabNav } from "@/shared/components/ui/tabs";
import { requireAdminUser } from "@/infrastructure/supabase/require-user";
import { createSupabaseServerClient } from "@/infrastructure/supabase/server";

export const metadata: Metadata = {
  title: "Administration",
};

export default async function AdminPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string | string[]; view?: string | string[] }>;
}) {
  // Server-side authoritative system administrator check (QA Manager alone cannot access)
  await requireAdminUser();
  const params = await searchParams;
  const activeTab = readAdminTab(params.tab);
  const showTemplateActivity = params.view === "templates";

  const supabase = await createSupabaseServerClient();

  let projectsCount: number | null = null;
  let runsCount: number | null = null;
  let aiOverview: AdminAiOverviewData = {
    totalTokens: 0,
    requests: 0,
    estimatedCostUsd: null,
    unpricedRequests: 0,
    byActivity: [],
    topProjects: [],
    loadError: false,
  };

  let aiEvents: AdminAiUsageEvent[] = [];
  let aiSummary: AdminAiUsageSummary | null = null;
  let aiProjectTotals: AdminAiUsageProjectTotal[] = [];
  let aiActivityTotals: AdminAiUsageBreakdownItem[] = [];
  let aiModelTotals: AdminAiUsageBreakdownItem[] = [];
  let totalRecordedEvents = 0;
  let aiLoadError = false;
  const aiBudgetConfig = await loadEffectiveAiTokenBudgetConfig(supabase);

  if (activeTab === "overview") {
    const [projectsRes, runsRes, totalsRes, activityRes, topProjectsRes] =
      await Promise.all([
        supabase.from("projects").select("id", { count: "exact", head: true }),
        supabase
          .from("execution_runs")
          .select("id", { count: "exact", head: true }),
        supabase.from("ai_usage_totals").select("*").single(),
        supabase.from("ai_usage_by_activity").select("*").order("activity"),
        supabase
          .from("ai_usage_by_project")
          .select("*")
          .order("total_tokens", { ascending: false })
          .order("project_id")
          .limit(5),
      ]);

    projectsCount = projectsRes.count ?? null;
    runsCount = runsRes.count ?? null;
    aiOverview = {
      totalTokens: totalsRes.data ? Number(totalsRes.data.total_tokens) : 0,
      requests: totalsRes.data ? Number(totalsRes.data.requests) : 0,
      estimatedCostUsd:
        totalsRes.data?.estimated_cost_usd != null
          ? Number(totalsRes.data.estimated_cost_usd)
          : null,
      unpricedRequests: totalsRes.data
        ? Number(totalsRes.data.unpriced_requests)
        : 0,
      byActivity: (activityRes.data ?? []).map((row) => ({
        activity: String(row.activity),
        requests: Number(row.requests),
        totalTokens: Number(row.total_tokens),
      })),
      topProjects: (topProjectsRes.data ?? []).map((row) => ({
        projectId: String(row.project_id),
        projectName: String(row.project_name),
        totalTokens: Number(row.total_tokens),
        requests: Number(row.requests),
      })),
      loadError: Boolean(
        totalsRes.error || activityRes.error || topProjectsRes.error,
      ),
    };
  } else if (activeTab === "ai-usage") {
    const [totalsRes, eventsRes, projectTotalsRes, activityTotalsRes, modelTotalsRes] = await Promise.all([
      supabase.from("ai_usage_totals").select("*").single(),
      supabase
        .from("ai_usage_events")
        .select("*, projects(name)", { count: "exact" })
        .order("created_at", { ascending: false })
        .order("response_id")
        .limit(200),
      supabase
        .from("ai_usage_by_project")
        .select("*")
        .order("total_tokens", { ascending: false })
        .order("project_id"),
      supabase
        .from("ai_usage_by_activity")
        .select("*")
        .order("total_tokens", { ascending: false }),
      supabase
        .from("ai_usage_by_model")
        .select("*")
        .order("total_tokens", { ascending: false }),
    ]);

    aiLoadError = Boolean(
      totalsRes.error || eventsRes.error || projectTotalsRes.error || activityTotalsRes.error,
    );
    totalRecordedEvents = eventsRes.count ?? 0;
    if (totalsRes.data) {
      aiSummary = {
        totalTokens: Number(totalsRes.data.total_tokens),
        inputTokens:
          totalsRes.data.input_tokens != null
            ? Number(totalsRes.data.input_tokens)
            : null,
        outputTokens:
          totalsRes.data.output_tokens != null
            ? Number(totalsRes.data.output_tokens)
            : null,
        cachedInputTokens:
          totalsRes.data.cached_input_tokens != null
            ? Number(totalsRes.data.cached_input_tokens)
            : null,
        reasoningTokens:
          totalsRes.data.reasoning_tokens != null
            ? Number(totalsRes.data.reasoning_tokens)
            : null,
        requests: Number(totalsRes.data.requests),
        estimatedCostUsd:
          totalsRes.data.estimated_cost_usd != null
            ? Number(totalsRes.data.estimated_cost_usd)
            : null,
        unpricedRequests: Number(totalsRes.data.unpriced_requests),
      };
    }

    aiProjectTotals = (projectTotalsRes.data ?? []).map((row) => ({
      projectId: String(row.project_id),
      projectName: String(row.project_name),
      totalTokens: Number(row.total_tokens),
      requests: Number(row.requests),
    }));

    aiActivityTotals = (activityTotalsRes.data ?? []).map((row) => ({
      label: String(row.activity),
      totalTokens: Number(row.total_tokens),
      requests: Number(row.requests),
    }));

    if (!modelTotalsRes.error && modelTotalsRes.data) {
      aiModelTotals = modelTotalsRes.data.map((row) => ({
        label: String(row.model),
        totalTokens: Number(row.total_tokens),
        requests: Number(row.requests),
      }));
    }

    aiEvents = (eventsRes.data ?? []).map((row) => {
      const projectRel = Array.isArray(row.projects)
        ? row.projects[0]
        : row.projects;
      return {
        responseId: String(row.response_id),
        projectId: String(row.project_id),
        projectName: projectRel?.name ? String(projectRel.name) : "Project",
        activity: String(row.activity),
        model: String(row.model),
        inputTokens: Number(row.input_tokens),
        outputTokens: Number(row.output_tokens),
        totalTokens: Number(row.total_tokens),
        cachedInputTokens:
          row.cached_input_tokens != null ? Number(row.cached_input_tokens) : 0,
        reasoningTokens:
          row.reasoning_tokens != null ? Number(row.reasoning_tokens) : 0,
        estimatedCostUsd:
          row.estimated_cost_usd != null
            ? Number(row.estimated_cost_usd)
            : null,
        createdAt: String(row.created_at),
      };
    });
  }

  return (
    <PageContainer className="space-y-6">
      <div className="space-y-4">
        <PageHeader
          title="Administration"
          description="Manage employee accounts, invitations, team templates, OpenAI token usage, and audit trails."
        />
        <AdminWorkspaceTabs activeTab={activeTab} />
      </div>

      {activeTab === "overview" ? (
        <AdminOverviewTab
          projectsCount={projectsCount}
          runsCount={runsCount}
          aiOverview={aiOverview}
        />
      ) : null}

      {activeTab === "users" ? <AdminUsersTab /> : null}

      {activeTab === "invitations" ? <AdminInvitationsTab /> : null}

      {activeTab === "templates" ? <TeamCaseTemplates /> : null}

      {activeTab === "ai-usage" ? (
        <AdminAiUsageTab
          events={aiEvents}
          allTimeSummary={aiSummary}
          projectTotals={aiProjectTotals}
          activityTotals={aiActivityTotals}
          modelTotals={aiModelTotals}
          budgetConfig={aiBudgetConfig}
          totalRecordedEvents={totalRecordedEvents}
          loadError={aiLoadError}
        />
      ) : null}

      {activeTab === "audit-logs" && (
        <>
          <TabNav aria-label="Audit log views" items={[
            { label: "All events", href: "/admin?tab=audit-logs", active: !showTemplateActivity },
            { label: "Template Activity", href: "/admin?tab=audit-logs&view=templates", active: showTemplateActivity },
          ]} />
          {showTemplateActivity ? <QaTemplateActivity /> : <AdminAuditLogsTab />}
        </>
      )}
    </PageContainer>
  );
}
