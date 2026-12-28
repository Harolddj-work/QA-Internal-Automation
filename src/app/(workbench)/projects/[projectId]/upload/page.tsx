import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PageContainer } from "@/shared/components/layout/page-container";
import { QaCaseLibrary } from "@/modules/test-cases/components/qa-case-library";
import { loadProjectWorkbookState } from "@/modules/test-cases/services/load-project-workbook-state";
import { isValidUuid } from "@/infrastructure/supabase/api-auth-core";
import { requireUser } from "@/infrastructure/supabase/require-user";
import { createSupabaseServerClient } from "@/infrastructure/supabase/server";

export const metadata: Metadata = { title: "Workbook" };

export default async function ProjectUploadPage({
  params,
  searchParams,
}: {
  params: Promise<{ projectId: string }>;
  searchParams: Promise<{ edit?: string }>;
}) {
  const { user } = await requireUser();
  const { projectId } = await params;
  if (!isValidUuid(projectId)) notFound();

  const supabase = await createSupabaseServerClient();
  const [loaded, { edit }] = await Promise.all([
    loadProjectWorkbookState(supabase, projectId),
    searchParams,
  ]);

  if (!loaded.ok) {
    if (loaded.reason === "not_found") notFound();
    throw new Error("Unable to load the project workbook and test cases.");
  }

  return (
    <PageContainer className="space-y-4 pt-3">
      <QaCaseLibrary
        key={user.id + ":" + projectId}
        userId={user.id}
        projectId={projectId}
        cases={loaded.data.cases}
        canEdit={loaded.data.canEdit}
        isCertified={loaded.data.isCertified}
        initialCaseId={edit}
        initialOutcomes={loaded.data.initialOutcomes}
        certifications={loaded.data.certifications}
        certificationsUnavailable={loaded.data.certificationsUnavailable}
        environments={loaded.data.environments}
        environmentVariables={loaded.data.environmentVariables}
        requiresEnvironment={loaded.data.requiresEnvironment}
      />
    </PageContainer>
  );
}
