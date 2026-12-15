import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Breadcrumbs } from "@/shared/components/ui/breadcrumbs";
import { Button } from "@/shared/components/ui/button";
import { ProjectWorkspaceTabs } from "@/modules/projects/components/project-workspace-tabs";
import { APP_ROUTES } from "@/shared/constants/constants";
import { isValidUuid } from "@/infrastructure/supabase/api-auth-core";
import { requireUser } from "@/infrastructure/supabase/require-user";
import { createSupabaseServerClient } from "@/infrastructure/supabase/server";

export default async function ProjectWorkspaceLayout({
  children,
  params,
}: Readonly<{
  children: React.ReactNode;
  params: Promise<{ projectId: string }>;
}>) {
  const { profile } = await requireUser();
  const { projectId } = await params;
  if (!isValidUuid(projectId)) notFound();

  const supabase = await createSupabaseServerClient();
  const [{ data: project, error }, { data: certifiedReview }] = await Promise.all([
    supabase
      .from("projects")
      .select("name, user_id")
      .eq("id", projectId)
      .maybeSingle(),
    supabase
      .from("qa_reviews")
      .select("id")
      .eq("project_id", projectId)
      .is("root_run_id", null)
      .in("status", ["certified", "certified_with_exceptions"])
      .limit(1)
      .maybeSingle(),
  ]);

  if (error) throw new Error("Unable to load the workbook project.");
  if (!project) notFound();

  const isOwnedByUser = project.user_id === profile.id;
  const returnTab = certifiedReview ? "certified" : "active";
  const projectsReturnHref = isOwnedByUser
    ? `${APP_ROUTES.projects}?scope=created&tab=${returnTab}`
    : `${APP_ROUTES.projects}?scope=shared&tab=${returnTab}`;
  const projectsReturnLabel = isOwnedByUser ? "Personal Projects" : "Shared with Me";

  return (
    <div className="min-w-0">
      <div className="mx-auto w-full max-w-[1400px] px-4 pt-6 sm:px-6 lg:px-8 lg:pt-8 print:hidden">
        <div className="space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0 space-y-1.5">
              <Breadcrumbs
                items={[
                  { label: projectsReturnLabel, href: projectsReturnHref },
                  { label: project.name },
                ]}
              />
              <h1 className="truncate text-2xl font-bold tracking-tight text-[var(--text-primary)] sm:text-3xl">
                {project.name}
              </h1>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <Button variant="outline" size="sm" asChild>
                <Link href={projectsReturnHref}>
                  <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                  Back to Projects
                </Link>
              </Button>
            </div>
          </div>

          <ProjectWorkspaceTabs projectId={projectId} />
        </div>
      </div>

      {children}
    </div>
  );
}
