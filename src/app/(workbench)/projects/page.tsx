import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { NavigationPending } from "@/components/layout/navigation-pending";
import { PageContainer, PageHeader } from "@/components/layout/page-container";
import { HistoryList, HistoryPageLinks, historyTimestamp, readHistoryPage } from "@/components/layout/history-list";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { APP_ROUTES } from "@/lib/constants";
import { isValidUuid } from "@/lib/supabase/api-auth-core";
import { requireUser } from "@/lib/supabase/require-user";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Projects" };
const PROJECT_PAGE_SIZE = 10;
const PROJECT_SCOPES = {
  created: "Created by Me",
  shared: "Shared with Me",
  all: "All Projects",
} as const;

type ProjectScope = keyof typeof PROJECT_SCOPES;

function calendarDate(value: string | string[] | undefined) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return "";
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? value : "";
}

export default async function ProjectsPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { profile } = await requireUser();
  const supabase = await createSupabaseServerClient();
  const filters = await searchParams;
  const page = readHistoryPage(filters.page);
  const start = (page - 1) * PROJECT_PAGE_SIZE;
  const role = await supabase.rpc("qa_role");
  const isAdmin = profile.role === "admin" || role.data === "qa_manager";
  const defaultScope: ProjectScope = isAdmin ? "all" : "created";
  const scope = filters.scope === "created" || filters.scope === "shared" ? filters.scope : defaultScope;
  const availableScopes: ProjectScope[] = isAdmin ? ["all", "created", "shared"] : ["created", "shared"];
  const search = typeof filters.q === "string" ? filters.q.trim().slice(0, 255) : "";
  const ownerId = typeof filters.owner === "string" && isValidUuid(filters.owner) ? filters.owner : "";
  const from = calendarDate(filters.from);
  const to = calendarDate(filters.to);
  const active = Boolean(search || ownerId || from || to);
  const pageHref = (value: number, nextScope: ProjectScope = scope, keepFilters = true) => {
    const params = new URLSearchParams();
    if (nextScope !== defaultScope) params.set("scope", nextScope);
    if (keepFilters) {
      for (const [key, filter] of Object.entries({ q: search, owner: ownerId, from, to })) {
        if (filter) params.set(key, filter);
      }
    }
    if (value > 1) params.set("page", String(value));
    return params.size ? `${APP_ROUTES.projects}?${params}` : APP_ROUTES.projects;
  };

  let query = scope === "shared"
    ? supabase.from("projects").select("id, name, user_id, created_at, owner:profiles!projects_user_id_fkey(email, display_name), project_members!inner(user_id)", { count: "exact" })
      .eq("project_members.user_id", profile.id).neq("user_id", profile.id)
    : supabase.from("projects").select("id, name, user_id, created_at, owner:profiles!projects_user_id_fkey(email, display_name)", { count: "exact" });
  if (scope === "created") query = query.eq("user_id", profile.id);
  if (search) query = query.ilike("name", `%${search.replace(/[\\%_]/g, "\\$&")}%`);
  if (ownerId) query = query.eq("user_id", ownerId);
  if (from) query = query.gte("created_at", `${from}T00:00:00Z`);
  if (to) query = query.lt("created_at", new Date(Date.parse(`${to}T00:00:00Z`) + 86_400_000).toISOString());
  const [{ data, count, error }, ownerOptions] = await Promise.all([
    query.order("created_at", { ascending: false }).order("id").range(start, start + PROJECT_PAGE_SIZE - 1),
    supabase.rpc("project_owner_options"),
  ]);
  if (error?.code === "PGRST103" && page > 1) redirect(pageHref(1));
  const owners: Array<{ id: string; display_name: string | null; email: string }> = ownerOptions.data ?? [];
  const ownerNames = new Map(owners.map((item) => [item.id, item.display_name || item.email]));
  const projects = data ?? [];
  for (const project of projects) {
    const owner = Array.isArray(project.owner) ? project.owner[0] : project.owner;
    if (owner) ownerNames.set(project.user_id, owner.display_name || owner.email);
  }
  // Shared owners may be hidden from the direct profiles relation. The roster is scoped to the project.
  const missingOwners = new Map(projects.filter((project) => !ownerNames.has(project.user_id))
    .map((project) => [project.user_id, project.id]));
  const fallbackOwners = await Promise.all(Array.from(missingOwners, async ([ownerId, projectId]) => {
    const { data: roster } = await supabase.rpc("project_people", { target_project: projectId });
    const owner = (roster as Array<{ is_owner: boolean; display_name: string | null; email: string }> | null)
      ?.find((person) => person.is_owner);
    return [ownerId, owner?.display_name || owner?.email] as const;
  }));
  for (const [id, name] of fallbackOwners) {
    if (name) ownerNames.set(id, name);
  }

  return (
    <PageContainer className="space-y-8">
      <PageHeader title="Projects" description="Open a project to upload workbooks, review results, or check token usage."
        actions={<Button asChild><Link href={`${APP_ROUTES.projects}/new`}>Create Project</Link></Button>} />
      <nav aria-label="Project views" className="flex flex-wrap gap-2">
        {availableScopes.map((view) => (
          <Button key={view} variant={scope === view ? "secondary" : "outline"} size="sm" asChild>
            <Link className="relative" href={pageHref(1, view)} aria-current={scope === view ? "page" : undefined}>
              {PROJECT_SCOPES[view]}
              <NavigationPending />
            </Link>
          </Button>
        ))}
      </nav>
      <form key={pageHref(1)} action={APP_ROUTES.projects} method="get" className="grid items-end gap-3 sm:grid-cols-2 xl:grid-cols-[2fr_1.5fr_1fr_1fr_auto]">
        {scope !== defaultScope ? <input type="hidden" name="scope" value={scope} /> : null}
        <div className="space-y-1.5"><Label htmlFor="project-search">Search projects</Label>
          <Input id="project-search" name="q" type="search" defaultValue={search} maxLength={255} placeholder="Project name" />
        </div>
        <div className="space-y-1.5"><Label htmlFor="project-owner">Owner</Label>
          <select id="project-owner" name="owner" defaultValue={ownerId} disabled={Boolean(ownerOptions.error)}
            className="h-10 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-3 text-sm disabled:opacity-50">
            <option value="">{ownerOptions.error ? "Owner filter unavailable" : "All owners"}</option>
            {owners.map((owner) => <option key={owner.id} value={owner.id}>{owner.display_name ? `${owner.display_name} (${owner.email})` : owner.email}</option>)}
          </select>
        </div>
        <div className="space-y-1.5"><Label htmlFor="project-from">Created from (UTC)</Label>
          <Input id="project-from" type="date" name="from" defaultValue={from} />
        </div>
        <div className="space-y-1.5"><Label htmlFor="project-to">Created through (UTC)</Label>
          <Input id="project-to" type="date" name="to" defaultValue={to} />
        </div>
        <div className="flex gap-2">
          <Button type="submit">Apply Filters</Button>
          {active ? <Button variant="outline" asChild><Link href={pageHref(1, scope, false)}>Clear</Link></Button> : null}
        </div>
      </form>
      {ownerOptions.error ? <Alert variant="warning"><AlertDescription>
        {ownerOptions.error.code === "PGRST202"
          ? isAdmin ? <>Apply <code>20261209000003_project_search.sql</code> in Supabase to enable owner filtering.</>
            : "Owner filtering is waiting for a database update. Contact a workbench administrator."
          : "Owner filtering is temporarily unavailable."}
      </AlertDescription></Alert> : null}
      {error ? <Alert variant="destructive"><AlertDescription>
        {scope === "shared" && error.code === "42501"
          ? isAdmin ? <>Apply <code>20261209000004_project_views.sql</code> in Supabase to enable Shared with Me.</>
            : "Shared with Me is waiting for a database update. Contact a workbench administrator."
          : "Unable to load projects."}
      </AlertDescription></Alert> : (
        <HistoryList title={PROJECT_SCOPES[scope]}
          columns={["Project", "Owner", ...(!isAdmin ? ["Access"] : []), "Created (UTC)"]}
          empty={active ? "No projects match these filters." : scope === "shared" ? "No projects have been shared with you yet." : "No projects yet. Create a project to start uploading workbooks."}
          rows={projects.map((project) => ({ id: project.id, cells: [
              <Link key="project" className="font-medium text-[var(--gold-primary)] hover:underline" href={`${APP_ROUTES.projects}/${project.id}`}>{project.name}</Link>,
              ownerNames.get(project.user_id) ?? "Unavailable",
              ...(!isAdmin ? [project.user_id === profile.id ? "Owner" : "Member"] : []),
              historyTimestamp(project.created_at),
          ] }))}
          footer={<HistoryPageLinks page={page} count={count ?? 0} pageSize={PROJECT_PAGE_SIZE} href={pageHref} />}
        />
      )}
    </PageContainer>
  );
}
