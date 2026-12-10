import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageContainer, PageHeader } from "@/components/layout/page-container";
import { HISTORY_PAGE_SIZE, HistoryList, HistoryPageLinks, historyTimestamp, readHistoryPage } from "@/components/layout/history-list";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ProjectForm } from "@/features/projects/project-form";
import { ProjectActivityDialog } from "@/features/projects/project-activity-dialog";
import { QaProjectReview } from "@/features/projects/qa-project-review";
import { APP_ROUTES } from "@/lib/constants";
import { isValidUuid } from "@/lib/supabase/api-auth-core";
import { requireUser } from "@/lib/supabase/require-user";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { reviewStatusLabels, type QaProjectReviewEvent, type QaReviewCase } from "@/services/projects/qa-workflow";

export const metadata: Metadata = { title: "Project Details" };

const formatCost = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 6 });

export default async function ProjectPage({ params, searchParams }: {
  params: Promise<{ projectId: string }>;
  searchParams: Promise<{ page?: string | string[]; reviewPage?: string | string[] }>;
}) {
  const { profile } = await requireUser();
  const { projectId } = await params;
  if (!isValidUuid(projectId)) notFound();

  const supabase = await createSupabaseServerClient();
  const { data: project, error: projectError } = await supabase.from("projects")
    .select("name, description, user_id, created_at").eq("id", projectId).maybeSingle();
  if (projectError) throw new Error("Unable to load the workbook project.");
  if (!project) notFound();

  const query = await searchParams;
  const page = readHistoryPage(query.page);
  const reviewPage = readHistoryPage(query.reviewPage);
  const start = (page - 1) * HISTORY_PAGE_SIZE;
  const historyHref = (activityPage: number, nextReviewPage: number) => {
    const search = new URLSearchParams();
    if (activityPage > 1) search.set("page", String(activityPage));
    if (nextReviewPage > 1) search.set("reviewPage", String(nextReviewPage));
    return `${APP_ROUTES.projects}/${projectId}${search.size ? `?${search}` : ""}`;
  };
  const [history, usage, people, reviews] = await Promise.all([
    supabase.from("project_activity").select("*", { count: "exact" })
      .eq("project_id", projectId).order("created_at", { ascending: false }).order("id").order("activity")
      .range(start, start + HISTORY_PAGE_SIZE - 1),
    supabase.from("project_ai_usage_by_activity").select("*").eq("project_id", projectId).order("activity"),
    supabase.rpc("project_people", { target_project: projectId }),
    supabase.from("qa_reviews").select("id,status,submitted_at,manager_name,certified_at", { count: "exact" })
      .eq("project_id", projectId).order("submitted_at", { ascending: false }).order("id")
      .range((reviewPage - 1) * HISTORY_PAGE_SIZE, reviewPage * HISTORY_PAGE_SIZE - 1),
  ]);
  const runIds = (history.data ?? []).filter(entry => entry.activity === "Automation run").map(entry => entry.id);
  const jobs = runIds.length ? await supabase.from("qa_jobs").select("run_id").in("run_id", runIds) : null;
  const managedRuns = new Set((jobs?.data ?? []).map(job => job.run_id));
  const roster: Array<{ id: string; email: string; display_name: string | null; is_owner: boolean }> = people.data ?? [];
  const members = roster.filter((person) => !person.is_owner);
  const canManage = project.user_id === profile.id || profile.role === "admin";
  const [currentReview, snapshot, assignment, seniorOptions, seniorCandidates, events, membership] = await Promise.all([
    supabase.from("qa_reviews").select("id,status,submitted_by").eq("project_id", projectId).is("root_run_id", null)
      .order("submitted_at", { ascending: false }).order("id", { ascending: false }).limit(1).maybeSingle(),
    supabase.rpc("qa_project_review_snapshot", { project: projectId }),
    supabase.from("projects").select("qa_senior_id").eq("id", projectId).maybeSingle(),
    supabase.rpc("qa_project_seniors", { project: projectId }),
    canManage ? supabase.rpc("qa_project_senior_candidates", { project: projectId }) : null,
    supabase.rpc("qa_project_review_events", { project: projectId }),
    supabase.rpc("qa_project_member", { project: projectId }),
  ]);
  const workflowError = [currentReview, snapshot, assignment, seniorOptions, seniorCandidates, events, membership].find(result => result?.error)?.error;
  const totals = (usage.data ?? []).reduce((sum, row) => ({
    requests: sum.requests + Number(row.requests),
    tokens: sum.tokens + Number(row.total_tokens),
    cost: row.estimated_cost_usd === null ? sum.cost : (sum.cost ?? 0) + Number(row.estimated_cost_usd),
    unpriced: sum.unpriced + Number(row.unpriced_requests),
  }), { requests: 0, tokens: 0, cost: null as number | null, unpriced: 0 });

  const projectContent = (
    <>
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>Project Details</CardTitle></CardHeader>
          <CardContent className="space-y-4 text-sm">
            <p className="whitespace-pre-wrap break-words">{project.description || "No description."}</p>
            <dl className="space-y-1">
              <dt className="text-[var(--text-muted)]">Created (UTC)</dt>
              <dd>{historyTimestamp(project.created_at)}</dd>
            </dl>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex-row items-center justify-between gap-3">
            <CardTitle>Project Access</CardTitle>
            {canManage && !people.error ? <Button variant="outline" size="sm" asChild><a href="#manage-access">Manage Access</a></Button> : null}
          </CardHeader>
          <CardContent className="text-sm">
            {people.error ? <p>Unable to load project members.</p> : (
              <ul className="divide-y divide-[var(--border-subtle)]">
                {roster.map((person) => <li key={person.id} className="flex items-start justify-between gap-3 py-2">
                  <div className="min-w-0 break-words">
                    <p className="font-medium">{person.display_name || person.email}</p>
                    {person.display_name ? <p className="text-xs text-[var(--text-muted)]">{person.email}</p> : null}
                  </div>
                  <span className="text-xs text-[var(--text-secondary)]">{person.is_owner ? "Owner" : "Member"}</span>
                </li>)}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
      {usage.error ? <Alert variant="destructive"><AlertDescription>Unable to load project token usage.</AlertDescription></Alert> : (
        <Card>
          <CardHeader><CardTitle>Token Usage</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            <dl className="grid gap-4 text-sm sm:grid-cols-3">
              <div><dt className="text-[var(--text-muted)]">Total tokens</dt><dd className="text-lg font-semibold">{totals.tokens.toLocaleString()}</dd></div>
              <div><dt className="text-[var(--text-muted)]">AI requests</dt><dd className="text-lg font-semibold">{totals.requests.toLocaleString()}</dd></div>
              <div><dt className="text-[var(--text-muted)]">Estimated cost</dt><dd className="text-lg font-semibold">
                {totals.cost === null ? (totals.unpriced ? "Rate unavailable" : "—") : formatCost.format(totals.cost)}
                {totals.cost !== null && totals.unpriced ? " (partial)" : ""}
              </dd></div>
            </dl>
            {usage.data?.length ? <ul className="divide-y divide-[var(--border-subtle)] border-t border-[var(--border-subtle)] text-sm">
              {usage.data.map((row) => <li key={row.activity} className="flex justify-between gap-3 py-2">
                <span>{row.activity}</span><span>{Number(row.total_tokens).toLocaleString()} tokens</span>
              </li>)}
            </ul> : null}
          </CardContent>
        </Card>
      )}
      {history.error ? <Alert variant="destructive"><AlertDescription>Unable to load project activity.</AlertDescription></Alert> : (
        <HistoryList title="Project Activity" columns={["Workbook", "Activity", "Date (UTC)", "Status", "Cases", "Results", "Details"]}
          empty="No activity on this page."
          rows={(history.data ?? []).map((entry) => ({ id: `${entry.activity}:${entry.id}`, cells: [
            entry.workbook_name ?? "—",
            entry.activity,
            historyTimestamp(entry.created_at),
            <StatusBadge key="status" status={entry.status} />,
            entry.total_cases ?? "—",
            entry.ready_cases !== null ? `${entry.ready_cases} ready`
              : entry.status === "COMPLETED" && entry.activity === "Automation run" ? (
                <div key="results" className="space-y-1">
                  <p>{entry.passed_cases} passed · {entry.failed_cases} failed · {entry.flaky_cases} flaky · {entry.cannot_run_cases} unable to run</p>
                  {entry.output_file_name ? <a className="text-[var(--gold-primary)] hover:underline" href={`/api/automation/${entry.id}/workbook`}>Download Workbook</a> : null}
                </div>
              ) : "—",
            managedRuns.has(entry.id) ? <Link key="details" className="underline" href={`/projects/${projectId}/runs/${entry.id}`}>Open Test Run</Link>
              : <ProjectActivityDialog key="details" projectId={projectId} activityId={entry.id}
                kind={entry.activity === "Automation run" ? "run" : "preparation"} workbookName={entry.workbook_name} />,
          ] }))}
          footer={<HistoryPageLinks page={page} count={history.count ?? 0} href={value => historyHref(value, reviewPage)} />}
        />
      )}
      {reviews.error ? <Alert variant="destructive"><AlertDescription>Unable to load QA reviews.</AlertDescription></Alert> : (
        <HistoryList title="QA Reviews and Certifications" columns={["Submitted", "Status", "Released by", "Details"]} empty="No QA submissions yet."
          rows={(reviews.data ?? []).map(item => ({ id: item.id, cells: [historyTimestamp(item.submitted_at), reviewStatusLabels[item.status] ?? item.status,
            item.certified_at ? item.manager_name : "—", <Link key="review" className="underline" href={`/projects/${projectId}/reviews/${item.id}`}>Open Review</Link>], }))}
          footer={<HistoryPageLinks page={reviewPage} count={reviews.count ?? 0} href={value => historyHref(page, value)} />} />
      )}
      {canManage && !people.error ? <section id="manage-access" className="scroll-mt-24">
        <ProjectForm projectId={projectId} members={members} />
      </section> : null}
    </>
  );

  return (
    <PageContainer className="space-y-8">
      <PageHeader title={project.name} actions={
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" asChild><Link href={APP_ROUTES.projects}>Back to Projects</Link></Button>
          <Button asChild><Link href={`${APP_ROUTES.projects}/${projectId}/cases`}>Test Cases</Link></Button>
          <Button variant="outline" asChild><Link href={`${APP_ROUTES.projects}/${projectId}/upload`}>Workbook Preview</Link></Button>
        </div>
      } />
      {workflowError ? <>
        <Alert variant="destructive"><AlertDescription>
          {["PGRST202", "PGRST204", "42703", "42883"].includes(workflowError.code)
            ? "Project-wide review needs the project review database migration. Apply it in Supabase and refresh."
            : "Unable to load project review. Refresh to try again."}
        </AlertDescription></Alert>
        {projectContent}
      </> : <QaProjectReview projectId={projectId} current={currentReview.data}
        snapshot={(snapshot.data ?? []) as QaReviewCase[]} assignee={assignment.data?.qa_senior_id ?? null}
        seniors={seniorOptions.data ?? []} candidates={seniorCandidates?.data ?? []} events={(events.data ?? []) as QaProjectReviewEvent[]}
        canSubmit={membership.data === true} canAssign={canManage} viewerId={profile.id}>
        {projectContent}
      </QaProjectReview>}
    </PageContainer>
  );
}
