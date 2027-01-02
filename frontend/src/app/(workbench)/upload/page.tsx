import { ArrowLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { PageContainer, PageHeader } from "@/shared/components/layout/page-container";
import { Button } from "@/shared/components/ui/button";
import { QaCaseLibrary } from "@/modules/test-cases/components/qa-case-library";
import { loadProjectWorkbookState } from "@/modules/test-cases/services/load-project-workbook-state";
import { UploadProjectSelector } from "@/modules/workbooks/components/upload-project-selector";
import { APP_ROUTES } from "@/shared/constants/constants";
import { requireUser } from "@/infrastructure/supabase/require-user";
import { createSupabaseServerClient } from "@/infrastructure/supabase/server";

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
  const { user } = await requireUser();

  const supabase = await createSupabaseServerClient();
  const params = await searchParams;

  const { data: projects, error } = await supabase
    .from("projects")
    .select("id,name")
    .order("name", { ascending: true });

  if (error) {
    console.error("Unable to load projects:", error);
  }

  const availableProjects = (projects ?? []).map((p) => ({
    id: String(p.id),
    name: String(p.name),
  }));

  const selectedProject = availableProjects.find(
    (project) => project.id === params.projectId,
  );

  const loaded = selectedProject
    ? await loadProjectWorkbookState(supabase, selectedProject.id)
    : null;

  return (
    <PageContainer className="space-y-6">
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

      <div className="space-y-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-5">
        <h2 className="text-sm font-semibold text-[var(--text-primary)]">
          Select Project
        </h2>

        <p className="text-xs text-[var(--text-secondary)]">
          Choose a project to load its workbook cases, environments, certifications, and automation results immediately.
        </p>

        {error ? (
          <p className="text-sm text-[var(--status-fail-fg)]">
            Unable to load projects.
          </p>
        ) : availableProjects.length === 0 ? (
          <p className="text-sm text-[var(--text-secondary)]">
            No accessible projects found. Contact your administrator.
          </p>
        ) : (
          <UploadProjectSelector
            projects={availableProjects}
            selectedProjectId={selectedProject?.id ?? ""}
          />
        )}
      </div>

      {selectedProject ? (
        !loaded || !loaded.ok ? (
          <p className="text-sm text-[var(--status-fail-fg)]">
            Unable to load the project workbook and test cases.
          </p>
        ) : (
          <QaCaseLibrary
            key={user.id + ":" + selectedProject.id}
            userId={user.id}
            projectId={selectedProject.id}
            cases={loaded.data.cases}
            canEdit={loaded.data.canEdit}
            isCertified={loaded.data.isCertified}
            initialCaseId={params.edit}
            initialOutcomes={loaded.data.initialOutcomes}
            certifications={loaded.data.certifications}
            certificationsUnavailable={loaded.data.certificationsUnavailable}
            environments={loaded.data.environments}
            environmentVariables={loaded.data.environmentVariables}
            requiresEnvironment={loaded.data.requiresEnvironment}
          />
        )
      ) : (
        <p className="text-sm text-[var(--text-secondary)]">
          Select a project above to upload workbooks and manage test cases.
        </p>
      )}
    </PageContainer>
  );
}
