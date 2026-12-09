import type { Metadata } from "next";
import Link from "next/link";
import { PageContainer, PageHeader } from "@/components/layout/page-container";
import { HISTORY_PAGE_SIZE, HistoryList, HistoryPageLinks, historyTimestamp, readHistoryPage } from "@/components/layout/history-list";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { APP_ROUTES } from "@/lib/constants";
import { requireUser } from "@/lib/supabase/require-user";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Projects" };

export default async function ProjectsPage({ searchParams }: {
  searchParams: Promise<{ page?: string | string[] }>;
}) {
  const { profile } = await requireUser();
  const supabase = await createSupabaseServerClient();
  const page = readHistoryPage((await searchParams).page);
  const start = (page - 1) * HISTORY_PAGE_SIZE;
  const isAdmin = profile.role === "admin";
  const { data, count, error } = await supabase.from("projects")
    .select("id, name, user_id, created_at, owner:profiles!projects_user_id_fkey(email, display_name)", { count: "exact" })
    .order("created_at", { ascending: false }).order("id").range(start, start + HISTORY_PAGE_SIZE - 1);

  return (
    <PageContainer className="space-y-8">
      <PageHeader title="Projects" description="Open a project to upload workbooks, review results, or check token usage."
        actions={<Button asChild><Link href={`${APP_ROUTES.projects}/new`}>Create Project</Link></Button>} />
      {error ? <Alert variant="destructive"><AlertDescription>Unable to load projects.</AlertDescription></Alert> : (
        <HistoryList title={isAdmin ? "All Projects" : "My Projects"}
          columns={["Project", isAdmin ? "Owner" : "Access", "Created (UTC)"]}
          empty="No projects on this page. Create a project to start uploading workbooks."
          rows={(data ?? []).map((project) => {
            const owner = Array.isArray(project.owner) ? project.owner[0] : project.owner;
            return { id: project.id, cells: [
              <Link key="project" className="font-medium text-[var(--gold-primary)] hover:underline" href={`${APP_ROUTES.projects}/${project.id}`}>{project.name}</Link>,
              isAdmin ? owner?.display_name || owner?.email || "Unavailable" : project.user_id === profile.id ? "Owner" : "Member",
              historyTimestamp(project.created_at),
            ] };
          })}
          footer={<HistoryPageLinks page={page} count={count ?? 0} href={(value) => `${APP_ROUTES.projects}?page=${value}`} />}
        />
      )}
    </PageContainer>
  );
}
