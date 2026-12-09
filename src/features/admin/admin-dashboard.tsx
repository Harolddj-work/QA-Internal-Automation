import Link from "next/link";
import { HISTORY_PAGE_SIZE, HistoryList, HistoryPageLinks, historyTimestamp } from "@/components/layout/history-list";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { APP_ROUTES } from "@/lib/constants";
import { createSupabaseServerClient } from "@/lib/supabase/server";

const usd = new Intl.NumberFormat("en-US", {
  style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 6,
});

function tokens(value: number | string) {
  return Number(value).toLocaleString("en-US");
}

function cost(value: number | string | null, unpriced = 0) {
  if (value === null) return unpriced > 0 ? "Rate unavailable" : "—";
  return unpriced > 0 ? `${usd.format(Number(value))} (partial)` : usd.format(Number(value));
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <Card>
      <CardHeader className="pb-2"><CardTitle className="text-sm text-[var(--text-secondary)]">{label}</CardTitle></CardHeader>
      <CardContent className="text-2xl font-semibold tabular-nums">{value}</CardContent>
    </Card>
  );
}

function ProjectLink({ id, name }: { id: string; name: string }) {
  return <Link className="font-medium text-[var(--gold-primary)] hover:underline" href={`${APP_ROUTES.projects}/${id}`}>{name}</Link>;
}

export async function AdminDashboard({ projectPage, usagePage }: { projectPage: number; usagePage: number }) {
  const supabase = await createSupabaseServerClient();
  const projectStart = (projectPage - 1) * HISTORY_PAGE_SIZE;
  const usageStart = (usagePage - 1) * HISTORY_PAGE_SIZE;

  const [employees, projects, runs, totals, activity, projectUsage, history] = await Promise.all([
    supabase.from("profiles").select("id", { count: "exact", head: true }).eq("is_active", true),
    supabase.from("projects").select("id", { count: "exact", head: true }),
    supabase.from("execution_runs").select("id", { count: "exact", head: true }),
    supabase.from("ai_usage_totals").select("*").single(),
    supabase.from("ai_usage_by_activity").select("*").order("activity"),
    supabase.from("ai_usage_by_project").select("*", { count: "exact" })
      .order("total_tokens", { ascending: false }).order("project_id")
      .range(projectStart, projectStart + HISTORY_PAGE_SIZE - 1),
    supabase.from("ai_usage_events").select("*, projects(name)", { count: "exact" })
      .order("created_at", { ascending: false }).order("response_id")
      .range(usageStart, usageStart + HISTORY_PAGE_SIZE - 1),
  ]);

  return (
    <section aria-label="Admin Dashboard" className="space-y-6">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        <Metric label="Active Accounts" value={employees.count === null ? "Unavailable" : tokens(employees.count)} />
        <Metric label="Projects" value={projects.count === null ? "Unavailable" : tokens(projects.count)} />
        <Metric label="Automation Runs" value={runs.count === null ? "Unavailable" : tokens(runs.count)} />
        <Metric label="Total Token Consumption" value={totals.data ? tokens(totals.data.total_tokens) : "Unavailable"} />
        <Metric label="AI Requests" value={totals.data ? tokens(totals.data.requests) : "Unavailable"} />
        <Metric label="Estimated AI Cost (USD)" value={totals.data ? cost(totals.data.estimated_cost_usd, totals.data.unpriced_requests) : "Unavailable"} />
      </div>

      {totals.data?.unpriced_requests > 0 ? (
        <p className="text-sm text-[var(--text-secondary)]">Model rates are missing for {tokens(totals.data.unpriced_requests)} recorded requests.</p>
      ) : null}
      {totals.error || activity.error || projectUsage.error || history.error ? (
        <Alert variant="destructive"><AlertDescription>Some AI usage data could not be loaded.</AlertDescription></Alert>
      ) : null}

      {activity.data ? <HistoryList title="Usage by AI Activity" columns={["Activity", "Requests", "Tokens", "Estimated Cost (USD)"]}
        empty="No AI requests recorded yet."
        rows={activity.data.map((row) => ({ id: row.activity, cells: [
          row.activity, tokens(row.requests), tokens(row.total_tokens), cost(row.estimated_cost_usd, row.unpriced_requests),
        ] }))}
      /> : null}

      {projectUsage.data ? <HistoryList title="Usage by Project" columns={["Project", "Owner", "Requests", "Tokens", "Estimated Cost (USD)"]}
        empty="No project usage on this page."
        rows={projectUsage.data.map((row) => ({ id: row.project_id, cells: [
          <ProjectLink key="project" id={row.project_id} name={row.project_name} />,
          row.owner_email, tokens(row.requests), tokens(row.total_tokens), cost(row.estimated_cost_usd, row.unpriced_requests),
        ] }))}
        footer={<HistoryPageLinks page={projectPage} count={projectUsage.count ?? 0} href={(value) => `${APP_ROUTES.admin}?projectPage=${value}&usagePage=${usagePage}`} />}
      /> : null}

      {history.data ? <HistoryList title="AI Usage History" columns={["Date (UTC)", "Project", "Activity", "Model", "Input", "Output", "Total", "Estimated Cost (USD)"]}
        empty="No AI requests on this page."
        rows={history.data.map((row) => {
          const project = Array.isArray(row.projects) ? row.projects[0] : row.projects;
          return { id: row.response_id, cells: [
            historyTimestamp(row.created_at),
            <ProjectLink key="project" id={row.project_id} name={project?.name ?? "Project"} />,
            row.activity, row.model, tokens(row.input_tokens), tokens(row.output_tokens), tokens(row.total_tokens),
            cost(row.estimated_cost_usd, row.estimated_cost_usd === null ? 1 : 0),
          ] };
        })}
        footer={<HistoryPageLinks page={usagePage} count={history.count ?? 0} href={(value) => `${APP_ROUTES.admin}?projectPage=${projectPage}&usagePage=${value}`} />}
      /> : null}
    </section>
  );
}
