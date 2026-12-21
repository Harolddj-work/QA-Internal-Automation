import { notFound } from "next/navigation";
import { isValidUuid } from "@/infrastructure/supabase/api-auth-core";
import { requireUser } from "@/infrastructure/supabase/require-user";
import { createSupabaseServerClient } from "@/infrastructure/supabase/server";
import { ProjectEnvironments } from "@/modules/projects/components/project-environments";
import { projectEnvironmentColumns } from "@/modules/projects/services/project-environment-settings";
import { PageContainer } from "@/shared/components/layout/page-container";
import type { ProjectEnvironment } from "../../../../../../apps/worker/src/qa/project-environment.ts";

export default async function ProjectEnvironmentsPage({ params }: { params: Promise<{ projectId: string }> }) {
  const { profile } = await requireUser();
  const { projectId } = await params;
  if (!isValidUuid(projectId)) notFound();
  const supabase = await createSupabaseServerClient();
  const [project, environments, membership] = await Promise.all([
    supabase.from("projects").select("name,user_id,qa_source_base_url").eq("id", projectId).maybeSingle(),
    supabase.from("qa_project_environments").select(projectEnvironmentColumns).eq("project_id", projectId).order("name"),
    supabase.rpc("qa_project_member", { project: projectId }),
  ]);
  if (project.error || environments.error || membership.error) throw new Error("Unable to load project environments.");
  if (!project.data) notFound();
  return (
    <PageContainer className="space-y-4 pt-3">
      <ProjectEnvironments
        key={projectId}
        projectId={projectId}
        projectName={project.data.name}
        sourceBaseUrl={project.data.qa_source_base_url}
        environments={environments.data as ProjectEnvironment[]}
        canManage={project.data.user_id === profile.id || profile.role === "admin"}
        canDuplicate={membership.data === true || profile.role === "admin"}
      />
    </PageContainer>
  );
}
