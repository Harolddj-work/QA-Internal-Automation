import "server-only";

import type { createSupabaseServerClient } from "@/infrastructure/supabase/server";
import {
  projectCaseEnvironmentOptions,
  projectEnvironmentColumns,
} from "@/modules/projects/services/project-environment-settings";
import type {
  ApiValidationResult,
  LibraryCase,
  QaReviewCase,
} from "@/modules/reviews/services/qa-workflow";
import { loadQaCaseCertifications } from "@/modules/test-cases/services/load-qa-case-certifications";
import {
  indexCaseOutcomes,
  type CaseOutcomeMap,
  type CaseRunCertifications,
} from "@/modules/test-cases/services/qa-case-certification";

export type SupabaseServerClient = Awaited<ReturnType<typeof createSupabaseServerClient>>;

type ProjectCaseEnvironmentOptions = ReturnType<typeof projectCaseEnvironmentOptions>;

export interface LoadedProjectWorkbookState {
  projectName: string;
  cases: LibraryCase[];
  canEdit: boolean;
  isCertified: boolean;
  initialOutcomes: CaseOutcomeMap;
  certifications: CaseRunCertifications;
  certificationsUnavailable: boolean;
  environments: ProjectCaseEnvironmentOptions["environments"];
  environmentVariables: ProjectCaseEnvironmentOptions["environmentVariables"];
  requiresEnvironment: boolean;
}

export type LoadProjectWorkbookResult =
  | { ok: true; data: LoadedProjectWorkbookState }
  | { ok: false; reason: "not_found" | "error" };

/**
 * Unified server-side loader for both `/projects/[projectId]/upload` and `/upload?projectId=...`.
 * Hydrates case library rows, project membership, certified lock status, latest execution
 * outcomes, Beta API validation results, AIV-06 verdict overrides, certifications, and environments.
 */
export async function loadProjectWorkbookState(
  supabase: SupabaseServerClient,
  projectId: string,
): Promise<LoadProjectWorkbookResult> {
  const [
    project,
    cases,
    membership,
    snapshot,
    latestReview,
    runCertification,
    environments,
    recentRuns,
  ] = await Promise.all([
    supabase
      .from("projects")
      .select("name,qa_source_base_url")
      .eq("id", projectId)
      .maybeSingle(),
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
    supabase
      .from("qa_project_environments")
      .select(projectEnvironmentColumns)
      .eq("project_id", projectId)
      .order("name"),
    supabase
      .from("execution_runs")
      .select("id")
      .eq("project_id", projectId)
      .eq("status", "COMPLETED")
      .order("completed_at", { ascending: false })
      .limit(15),
  ]);

  if (project.error || cases.error || membership.error || environments.error) {
    return { ok: false, reason: "error" };
  }
  if (!project.data) {
    return { ok: false, reason: "not_found" };
  }

  const isCertified =
    !latestReview.error
    && (latestReview.data?.status === "certified"
      || latestReview.data?.status === "certified_with_exceptions");

  const initialOutcomes = indexCaseOutcomes(
    !snapshot.error && Array.isArray(snapshot.data)
      ? (snapshot.data as QaReviewCase[])
      : [],
  );

  // Hydrate latest per-case Beta API validation results & AIV-06 QA verdict overrides
  const outcomeRunIds = [
    ...new Set(
      Object.values(initialOutcomes)
        .map((entry) => entry.runId)
        .filter((id): id is string => typeof id === "string" && id.length > 0),
    ),
  ];
  const recentRunIds =
    !recentRuns.error && Array.isArray(recentRuns.data)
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
      const resObj = jobByRunId.get(runId) as
        | {
            cases?: Array<{
              caseId?: string;
              version?: number;
              apiValidation?: ApiValidationResult;
            }>;
          }
        | null
        | undefined;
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

  const envOptions = projectCaseEnvironmentOptions(environments.data ?? []);

  return {
    ok: true,
    data: {
      projectName: String(project.data.name),
      cases: (cases.data ?? []) as LibraryCase[],
      canEdit: membership.data === true,
      isCertified,
      initialOutcomes,
      certifications: runCertification.certifications,
      certificationsUnavailable: Boolean(runCertification.error),
      environments: envOptions.environments,
      environmentVariables: envOptions.environmentVariables,
      requiresEnvironment: Boolean(project.data.qa_source_base_url),
    },
  };
}
