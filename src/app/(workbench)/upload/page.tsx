import { ArrowLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { PageContainer, PageHeader } from "@/shared/components/layout/page-container";
import { Button } from "@/shared/components/ui/button";
import { QaCaseLibrary } from "@/modules/test-cases/components/qa-case-library";
import { APP_ROUTES } from "@/shared/constants/constants";
import { requireUser } from "@/infrastructure/supabase/require-user";
import { createSupabaseServerClient } from "@/infrastructure/supabase/server";
import type { LibraryCase, QaReviewCase } from "@/modules/reviews/services/qa-workflow";
import { indexCaseOutcomes, type CaseOutcomeMap, type CaseRunCertifications } from "@/modules/test-cases/services/qa-case-certification";
import { loadQaCaseCertifications } from "@/modules/test-cases/services/load-qa-case-certifications";
import { projectCaseEnvironmentOptions, projectEnvironmentColumns } from "@/modules/projects/services/project-environment-settings";

export const metadata: Metadata = {
  title: "Workbook & Test Cases",
};

type UploadPageProps = {
  searchParams: Promise<{
    projectId?: string;
    edit?: string;
  }>;
};

export default async function UploadPage({
  searchParams,
}: UploadPageProps) {
  await requireUser();

  const supabase = await createSupabaseServerClient();
  const params = await searchParams;

  const { data: projects, error } = await supabase
    .from("projects")
    .select("id,name,qa_source_base_url")
    .order("name", { ascending: true });

  if (error) {
    console.error("Unable to load projects:", error);
  }

  const availableProjects = projects ?? [];

  const selectedProject = availableProjects.find(
    (project) => project.id === params.projectId,
  );

  let projectCases: LibraryCase[] = [];
  let canEdit = false;
  let initialOutcomes: CaseOutcomeMap = {};
  let certifications: CaseRunCertifications = {};
  let certificationsUnavailable = false;
  let loadError = false;
  let environmentOptions = projectCaseEnvironmentOptions([]);

  if (selectedProject) {
    const [casesRes, membershipRes, snapshotRes, runCertification, environments] = await Promise.all([
      supabase
        .from("qa_case_library")
        .select("id,case_key,current_version,retired,content")
        .eq("project_id", selectedProject.id)
        .order("case_key"),
      supabase.rpc("qa_project_member", { project: selectedProject.id }),
      supabase.rpc("qa_project_review_snapshot", { project: selectedProject.id }),
      loadQaCaseCertifications(supabase, selectedProject.id),
      supabase.from("qa_project_environments").select(projectEnvironmentColumns).eq("project_id", selectedProject.id).order("name"),
    ]);

    if (casesRes.error || membershipRes.error || environments.error) {
      loadError = true;
    } else {
      projectCases = (casesRes.data ?? []) as LibraryCase[];
      canEdit = membershipRes.data === true;
      environmentOptions = projectCaseEnvironmentOptions(environments.data ?? []);
      if (!snapshotRes.error && Array.isArray(snapshotRes.data)) {
        initialOutcomes = indexCaseOutcomes(snapshotRes.data as QaReviewCase[]);
      }
      certifications = runCertification.certifications;
      certificationsUnavailable = Boolean(runCertification.error);
    }
  }

  return (
    <PageContainer className="space-y-8">
      <PageHeader
        title="Workbook & Test Cases"
        description="Upload your Excel workbook, edit test cases directly, filter by file, worksheet, or status, retire or delete cases, and prepare or run browser tests inline."
        actions={
          <Button variant="outline" size="sm" asChild>
            <Link href={APP_ROUTES.dashboard}>
              <ArrowLeft
                className="h-4 w-4"
                aria-hidden="true"
              />
              Back to Dashboard
            </Link>
          </Button>
        }
      />

      <div className="space-y-3 rounded-lg border p-5">
        <h2 className="text-sm font-semibold">
          Select Project
        </h2>

        <p className="text-sm text-muted-foreground">
          Choose the project where your workbook test cases and automation results will be saved.
        </p>

        {error ? (
          <p className="text-sm text-red-500">
            Unable to load projects.
          </p>
        ) : availableProjects.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No accessible projects found. Contact your
            administrator.
          </p>
        ) : (
          <form method="GET" className="flex gap-3">
            <select
              name="projectId"
              defaultValue={selectedProject?.id ?? ""}
              className="w-full rounded-md border bg-background p-2 text-sm"
              required
            >
              <option value="" disabled>
                Select a project
              </option>

              {availableProjects.map((project) => (
                <option
                  key={project.id}
                  value={project.id}
                >
                  {project.name}
                </option>
              ))}
            </select>

            <Button type="submit">
              Select Project
            </Button>
          </form>
        )}
      </div>

      {selectedProject ? (
        loadError ? (
          <p className="text-sm text-red-500">
            Unable to load the project workbook and test cases.
          </p>
        ) : (
          <QaCaseLibrary
            key={selectedProject.id}
            projectId={selectedProject.id}
            cases={projectCases}
            canEdit={canEdit}
            initialCaseId={params.edit}
            initialOutcomes={initialOutcomes}
            certifications={certifications}
            certificationsUnavailable={certificationsUnavailable}
            {...environmentOptions}
            requiresEnvironment={Boolean(selectedProject.qa_source_base_url)}
          />
        )
      ) : (
        <p className="text-sm text-muted-foreground">
          Select a project to upload workbooks and manage test cases.
        </p>
      )}
    </PageContainer>
  );
}
