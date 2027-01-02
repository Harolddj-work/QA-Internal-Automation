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
import type {
  QaProjectReviewEvent,
  QaReview,
} from "@/modules/reviews/services/qa-workflow";
import type { FailureEvidence } from "@/modules/automation/services/failure-evidence";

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
  const [review, project, role, member, people, signaturesRes, eventsRes] = await Promise.all([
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
    db.rpc("qa_project_review_events", { project: projectId }),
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
  const isCertifiedReview =
    detail.status === "certified" ||
    detail.status === "certified_with_exceptions";

  // Only load live mutable qa_failure_classifications for non-certified reviews
  // so historical certified reports never silently change if classifications are edited later.
  const snapshotRunIds = !isCertifiedReview
    ? Array.from(
        new Set(
          detail.snapshot
            .map((row) => row.runId)
            .filter((id): id is string => typeof id === "string" && isValidUuid(id)),
        ),
      )
    : [];
  const [classificationsRes, jobsRes] =
    snapshotRunIds.length > 0
      ? await Promise.all([
          db
            .from("qa_failure_classifications")
            .select("run_id, case_id, category")
            .in("run_id", snapshotRunIds),
          db
            .from("qa_jobs")
            .select("run_id, result")
            .in("run_id", snapshotRunIds),
        ])
      : [
          { data: [] as Array<{ run_id: string; case_id: string; category: string }>, error: null },
          { data: [] as Array<{ run_id: string; result: unknown }>, error: null },
        ];

  const failureClassifications: Record<string, string> = {};
  if (!classificationsRes.error && Array.isArray(classificationsRes.data)) {
    for (const row of classificationsRes.data) {
      failureClassifications[`${row.run_id}:${row.case_id}`] = row.category;
    }
  }

  // Only load live DEF-01 failure evidence for open (non-certified) reviews via RLS-protected qa_jobs.
  const failureEvidenceByKey: Record<string, FailureEvidence> = {};
  if (!jobsRes.error && Array.isArray(jobsRes.data)) {
    for (const jobRow of jobsRes.data) {
      const cases = (jobRow.result as { cases?: Array<{ caseId?: string; failureEvidence?: FailureEvidence }> } | null)?.cases;
      if (!Array.isArray(cases)) continue;
      for (const c of cases) {
        if (typeof c.caseId === "string" && c.failureEvidence && typeof c.failureEvidence === "object") {
          failureEvidenceByKey[`${jobRow.run_id}:${c.caseId}`] = c.failureEvidence;
        }
      }
    }
  }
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

  const allEvents = (!eventsRes.error && Array.isArray(eventsRes.data)
    ? eventsRes.data
    : []) as QaProjectReviewEvent[];
  const reviewEvents = allEvents.filter(
    (entry) =>
      entry.review_id === reviewId ||
      entry.action === "qa.project_reviewer_changed",
  );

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
        events={reviewEvents}
        failureClassifications={failureClassifications}
        failureEvidenceByKey={failureEvidenceByKey}
        review={detail}
        isSubmitter={detail.submitted_by === user.id}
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
