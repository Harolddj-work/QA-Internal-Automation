import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { PageContainer, PageHeader } from "@/shared/components/layout/page-container";
import { Button } from "@/shared/components/ui/button";
import { QaReviewDetails } from "@/modules/reviews/components/qa-review-details";
import { isValidUuid } from "@/infrastructure/supabase/api-auth-core";
import { requireUser } from "@/infrastructure/supabase/require-user";
import { createSupabaseServerClient } from "@/infrastructure/supabase/server";
import type { QaReviewSignatureRecord } from "@/modules/reviews/services/qa-signature";
import type { QaReview } from "@/modules/reviews/services/qa-workflow";

export const metadata: Metadata = {
  title: "QA Review & Certification",
};

interface ProjectPersonRow {
  id: string;
  display_name: string | null;
  email: string;
}

function formatPersonName(person: ProjectPersonRow | undefined): string | null {
  if (!person) return null;
  return person.display_name?.trim() || person.email;
}

export default async function ReviewPage({
  params,
}: {
  params: Promise<{ projectId: string; reviewId: string }>;
}) {
  const { user, profile } = await requireUser();
  const { projectId, reviewId } = await params;
  if (!isValidUuid(projectId) || !isValidUuid(reviewId)) notFound();
  const db = await createSupabaseServerClient();
  const [review, project, role, member, people, signaturesRes] = await Promise.all([
    db
      .from("qa_reviews")
      .select("*")
      .eq("id", reviewId)
      .eq("project_id", projectId)
      .maybeSingle(),
    db
      .from("projects")
      .select("name,qa_senior_id")
      .eq("id", projectId)
      .maybeSingle(),
    db.rpc("qa_role"),
    db.rpc("qa_project_member", { project: projectId }),
    db.rpc("project_people", { target_project: projectId }),
    db
      .from("qa_review_signatures")
      .select("id, review_id, action, revision, signer_id, signer_name, signer_role, signature_data, signed_at")
      .eq("review_id", reviewId)
      .order("revision", { ascending: false })
      .order("signed_at", { ascending: false }),
  ]);
  if (review.error || project.error || role.error || member.error) {
    throw new Error("Unable to load the review.");
  }
  if (!review.data || !project.data) notFound();

  // Gracefully treat missing qa_review_signatures table before migration 20261215000001 is applied.
  const signatures: QaReviewSignatureRecord[] =
    !signaturesRes.error && Array.isArray(signaturesRes.data)
      ? (signaturesRes.data as QaReviewSignatureRecord[])
      : [];
  const viewerName = profile.display_name?.trim() || profile.email;

  const detail = review.data as QaReview;
  const senior =
    role.data === "qa_senior" &&
    member.data === true &&
    detail.submitted_by !== user.id;
  const assignment =
    detail.root_run_id === null && senior && project.data.qa_senior_id
      ? await db.rpc("qa_project_assignee", {
          project: projectId,
          submitter: detail.submitted_by,
        })
      : null;
  const canActAsSenior =
    senior && (!assignment || (!assignment.error && assignment.data === user.id));

  const roster = (!people.error && Array.isArray(people.data)
    ? people.data
    : []) as ProjectPersonRow[];
  const personById = new Map(roster.map((person) => [person.id, person]));
  const submittedByName = detail.submitted_by
    ? formatPersonName(personById.get(detail.submitted_by))
    : null;
  const reviewerId = detail.reviewer_id ?? project.data.qa_senior_id ?? null;
  const reviewerName = reviewerId
    ? formatPersonName(personById.get(reviewerId))
    : null;

  return (
    <PageContainer className="space-y-6 print:max-w-none print:p-0">
      <PageHeader
        className="print:hidden"
        title="QA Review"
        description={project.data.name}
        actions={
          <Button asChild variant="outline" size="sm">
            <Link href={`/projects/${projectId}?tab=reviews`}>
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              Reviews
            </Link>
          </Button>
        }
      />
      <QaReviewDetails
        projectName={project.data.name}
        submittedByName={submittedByName}
        reviewerName={reviewerName}
        viewerName={viewerName}
        signatures={signatures}
        review={detail}
        canClaim={canActAsSenior && detail.status === "submitted"}
        canReview={
          canActAsSenior &&
          detail.status === "in_review" &&
          detail.reviewer_id === user.id
        }
        canCertify={role.data === "qa_manager" && detail.status === "approved"}
      />
    </PageContainer>
  );
}
