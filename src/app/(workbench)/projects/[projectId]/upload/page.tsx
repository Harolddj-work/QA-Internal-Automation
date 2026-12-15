import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PageContainer } from "@/shared/components/layout/page-container";
import { QaCaseLibrary } from "@/modules/test-cases/components/qa-case-library";
import { isValidUuid } from "@/infrastructure/supabase/api-auth-core";
import { requireUser } from "@/infrastructure/supabase/require-user";
import { createSupabaseServerClient } from "@/infrastructure/supabase/server";
import type { LibraryCase, QaReviewCase } from "@/modules/reviews/services/qa-workflow";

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
  const [project, cases, membership, snapshot, latestReview] = await Promise.all([
    supabase.from("projects").select("name").eq("id", projectId).maybeSingle(),
    supabase
      .from("qa_case_library")
      .select("id,case_key,current_version,retired,content")
      .eq("project_id", projectId)
      .order("case_key"),
    supabase.rpc("qa_project_member", { project: projectId }),
    supabase.rpc("qa_project_review_snapshot", { project: projectId }),
    supabase
      .from("qa_reviews")
      .select("status")
      .eq("project_id", projectId)
      .is("root_run_id", null)
      .order("submitted_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);
  if (project.error || cases.error || membership.error) {
    throw new Error("Unable to load the project workbook and test cases.");
  }
  if (!project.data) notFound();

  const isCertified =
    !latestReview.error &&
    (latestReview.data?.status === "certified" ||
      latestReview.data?.status === "certified_with_exceptions");

  const { edit } = await searchParams;

  const initialOutcomes: Record<string, { status: QaReviewCase["status"]; runId: string | null }> = {};
  if (!snapshot.error && Array.isArray(snapshot.data)) {
    for (const row of snapshot.data as QaReviewCase[]) {
      initialOutcomes[row.caseId] = { status: row.status, runId: row.runId };
    }
  }

  return (
    <PageContainer className="space-y-6 pt-6">
      <QaCaseLibrary
        key={projectId}
        projectId={projectId}
        cases={(cases.data ?? []) as LibraryCase[]}
        canEdit={membership.data === true}
        isCertified={isCertified}
        initialCaseId={edit}
        initialOutcomes={initialOutcomes}
      />
    </PageContainer>
  );
}
