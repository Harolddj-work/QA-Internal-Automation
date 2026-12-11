import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageContainer, PageHeader } from "@/components/layout/page-container";
import { Button } from "@/components/ui/button";
import { QaCaseLibrary } from "@/features/projects/qa-case-library";
import { APP_ROUTES } from "@/lib/constants";
import { isValidUuid } from "@/lib/supabase/api-auth-core";
import { requireUser } from "@/lib/supabase/require-user";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { LibraryCase, QaReviewCase } from "@/services/projects/qa-workflow";

export const metadata: Metadata = { title: "Workbook & Test Cases" };

export default async function ProjectUploadPage({
  params,
  searchParams,
}: {
  params: Promise<{ projectId: string }>;
  searchParams: Promise<{ edit?: string }>;
}) {
  await requireUser();
  const { projectId } = await params;
  if (!isValidUuid(projectId)) notFound();

  const supabase = await createSupabaseServerClient();
  const [project, cases, membership, snapshot] = await Promise.all([
    supabase.from("projects").select("name").eq("id", projectId).maybeSingle(),
    supabase
      .from("qa_case_library")
      .select("id,case_key,current_version,retired,content")
      .eq("project_id", projectId)
      .order("case_key"),
    supabase.rpc("qa_project_member", { project: projectId }),
    supabase.rpc("qa_project_review_snapshot", { project: projectId }),
  ]);
  if (project.error || cases.error || membership.error) {
    throw new Error("Unable to load the project workbook and test cases.");
  }
  if (!project.data) notFound();

  const { edit } = await searchParams;

  const initialOutcomes: Record<string, { status: QaReviewCase["status"]; runId: string | null }> = {};
  if (!snapshot.error && Array.isArray(snapshot.data)) {
    for (const row of snapshot.data as QaReviewCase[]) {
      initialOutcomes[row.caseId] = { status: row.status, runId: row.runId };
    }
  }

  return (
    <PageContainer className="space-y-6">
      <PageHeader
        title="Workbook & Test Cases"
        description={project.data.name}
        actions={
          <Button variant="outline" asChild>
            <Link href={`${APP_ROUTES.projects}/${projectId}`}>Back to Project</Link>
          </Button>
        }
      />
      <QaCaseLibrary
        key={projectId}
        projectId={projectId}
        cases={(cases.data ?? []) as LibraryCase[]}
        canEdit={membership.data === true}
        initialCaseId={edit}
        initialOutcomes={initialOutcomes}
      />
    </PageContainer>
  );
}
