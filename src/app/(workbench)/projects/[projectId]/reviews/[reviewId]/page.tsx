import Link from "next/link";
import { notFound } from "next/navigation";
import { PageContainer, PageHeader } from "@/components/layout/page-container";
import { Button } from "@/components/ui/button";
import { QaReviewDetails } from "@/features/projects/qa-review-details";
import { isValidUuid } from "@/lib/supabase/api-auth-core";
import { requireUser } from "@/lib/supabase/require-user";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { QaReview } from "@/services/projects/qa-workflow";

export default async function ReviewPage({ params }: { params: Promise<{ projectId: string; reviewId: string }> }) {
  const { user } = await requireUser();
  const { projectId, reviewId } = await params;
  if (!isValidUuid(projectId) || !isValidUuid(reviewId)) notFound();
  const db = await createSupabaseServerClient();
  const [review, project, role, member] = await Promise.all([
    db.from("qa_reviews").select("*").eq("id", reviewId).eq("project_id", projectId).maybeSingle(),
    db.from("projects").select("name,qa_senior_id").eq("id", projectId).maybeSingle(),
    db.rpc("qa_role"), db.rpc("qa_project_member", { project: projectId }),
  ]);
  if (review.error || project.error || role.error || member.error) throw new Error("Unable to load the review.");
  if (!review.data || !project.data) notFound();
  const detail = review.data as QaReview;
  const senior = role.data === "qa_senior" && member.data === true && detail.submitted_by !== user.id;
  const assignment = detail.root_run_id === null && senior && project.data.qa_senior_id
    ? await db.rpc("qa_project_assignee", { project: projectId, submitter: detail.submitted_by })
    : null;
  const canActAsSenior = senior && (!assignment || (!assignment.error && assignment.data === user.id));
  return <PageContainer className="space-y-5"><PageHeader title="QA Review" description={project.data.name} actions={
    <Button asChild variant="outline" className="print:hidden"><Link href={`/projects/${projectId}`}>Back to Project</Link></Button>
  } />
    <QaReviewDetails review={detail} canClaim={canActAsSenior && detail.status === "submitted"}
      canReview={canActAsSenior && detail.status === "in_review" && detail.reviewer_id === user.id}
      canCertify={role.data === "qa_manager" && detail.status === "approved"} />
  </PageContainer>;
}
