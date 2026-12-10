import Link from "next/link";
import { notFound } from "next/navigation";
import { PageContainer, PageHeader } from "@/components/layout/page-container";
import { Button } from "@/components/ui/button";
import { QaCaseLibrary } from "@/features/projects/qa-case-library";
import { isValidUuid } from "@/lib/supabase/api-auth-core";
import { requireUser } from "@/lib/supabase/require-user";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { LibraryCase } from "@/services/projects/qa-workflow";

export default async function ProjectCasesPage({ params, searchParams }: { params: Promise<{ projectId: string }>; searchParams: Promise<{ edit?: string }> }) {
  await requireUser();
  const { projectId } = await params;
  if (!isValidUuid(projectId)) notFound();
  const db = await createSupabaseServerClient();
  const [project, cases, membership] = await Promise.all([
    db.from("projects").select("name").eq("id", projectId).maybeSingle(),
    db.from("qa_case_library").select("id,case_key,current_version,retired,content").eq("project_id", projectId).order("case_key"),
    db.rpc("qa_project_member", { project: projectId }),
  ]);
  if (project.error || cases.error || membership.error) throw new Error("Unable to load the test case library.");
  if (!project.data) notFound();
  const { edit } = await searchParams;
  return <PageContainer className="space-y-6"><PageHeader title="Test Cases" description={project.data.name}
    actions={<Button asChild variant="outline"><Link href={`/projects/${projectId}`}>Back to Project</Link></Button>} />
    <QaCaseLibrary projectId={projectId} cases={(cases.data ?? []) as LibraryCase[]} canEdit={membership.data === true} initialCaseId={edit} />
  </PageContainer>;
}
