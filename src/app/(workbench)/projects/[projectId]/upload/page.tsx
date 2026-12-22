import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PageContainer } from "@/shared/components/layout/page-container";
import { QaCaseLibrary } from "@/modules/test-cases/components/qa-case-library";
import { isValidUuid } from "@/infrastructure/supabase/api-auth-core";
import { requireUser } from "@/infrastructure/supabase/require-user";
import { createSupabaseServerClient } from "@/infrastructure/supabase/server";
import type { ApiValidationResult, LibraryCase, QaReviewCase } from "@/modules/reviews/services/qa-workflow";
import { indexCaseOutcomes } from "@/modules/test-cases/services/qa-case-certification";
import { loadQaCaseCertifications } from "@/modules/test-cases/services/load-qa-case-certifications";
import { projectCaseEnvironmentOptions, projectEnvironmentColumns } from "@/modules/projects/services/project-environment-settings";

export const metadata: Metadata = { title: "Workbook" };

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
  const [project, cases, membership, snapshot, latestReview, runCertification, environments, recentRuns] = await Promise.all([
    supabase.from("projects").select("name,qa_source_base_url").eq("id", projectId).maybeSingle(),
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
    loadQaCaseCertifications(supabase, projectId),
    supabase.from("qa_project_environments").select(projectEnvironmentColumns).eq("project_id", projectId).order("name"),
    supabase
      .from("execution_runs")
      .select("id")
      .eq("project_id", projectId)
      .eq("status", "COMPLETED")
      .order("completed_at", { ascending: false })
      .limit(15),
  ]);
  if (project.error || cases.error || membership.error || environments.error) {
    throw new Error("Unable to load the project workbook and test cases.");
  }
  if (!project.data) notFound();

  const isCertified =
    !latestReview.error &&
    (latestReview.data?.status === "certified" ||
      latestReview.data?.status === "certified_with_exceptions");

  const { edit } = await searchParams;

  const initialOutcomes = indexCaseOutcomes(
    !snapshot.error && Array.isArray(snapshot.data) ? snapshot.data as QaReviewCase[] : [],
  );

  // Hydrate latest per-case Beta API validation results & AIV-06 QA verdict overrides from completed runs
  const outcomeRunIds = [
    ...new Set(
      Object.values(initialOutcomes)
        .map((entry) => entry.runId)
        .filter((id): id is string => typeof id === "string" && id.length > 0),
    ),
  ];
  const recentRunIds = (!recentRuns.error && Array.isArray(recentRuns.data))
    ? recentRuns.data.map((r) => String(r.id))
    : [];
  const [jobsRes, overridesRes] = await Promise.all([
    recentRunIds.length > 0
      ? supabase.from("qa_jobs").select("run_id,result").in("run_id", recentRunIds)
      : Promise.resolve({ data: null, error: null }),
    outcomeRunIds.length > 0
      ? supabase
          .from("qa_verdict_overrides")
          .select("run_id,case_id,override_status")
          .in("run_id", outcomeRunIds)
      : Promise.resolve({ data: null, error: null }),
  ]);

  if (Array.isArray(jobsRes.data)) {
    const jobByRunId = new Map(jobsRes.data.map((j) => [String(j.run_id), j.result]));
    for (const runId of recentRunIds) {
      const resObj = jobByRunId.get(runId) as { cases?: Array<{ caseId?: string; version?: number; apiValidation?: ApiValidationResult }> } | null | undefined;
      if (!Array.isArray(resObj?.cases)) continue;
      for (const c of resObj.cases) {
        if (!c?.caseId || !c.apiValidation?.enabled) continue;
        const existingOutcome = initialOutcomes[c.caseId];
        if (
          existingOutcome
          && !existingOutcome.apiValidation
          && (existingOutcome.runId === runId || existingOutcome.version === c.version)
        ) {
          existingOutcome.apiValidation = c.apiValidation;
        }
      }
    }
  }

  if (!overridesRes.error && Array.isArray(overridesRes.data)) {
    for (const row of overridesRes.data) {
      const existingOutcome = initialOutcomes[row.case_id];
      if (
        existingOutcome
        && existingOutcome.runId === row.run_id
        && (row.override_status === "PASS" || row.override_status === "FAIL")
      ) {
        existingOutcome.status = row.override_status;
      }
    }
  }

  return (
    <PageContainer className="space-y-4 pt-3">
      <QaCaseLibrary
        key={projectId}
        projectId={projectId}
        cases={(cases.data ?? []) as LibraryCase[]}
        canEdit={membership.data === true}
        isCertified={isCertified}
        initialCaseId={edit}
        initialOutcomes={initialOutcomes}
        certifications={runCertification.certifications}
        certificationsUnavailable={Boolean(runCertification.error)}
        {...projectCaseEnvironmentOptions(environments.data ?? [])}
        requiresEnvironment={Boolean(project.data.qa_source_base_url)}
      />
    </PageContainer>
  );
}
