import { ArrowLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { PageContainer, PageHeader } from "@/components/layout/page-container";
import { Button } from "@/components/ui/button";
import { WorkbookUploadWorkbench } from "@/features/upload/workbook-upload-workbench";
import { APP_ROUTES } from "@/lib/constants";
import { requireUser } from "@/lib/supabase/require-user";
import { requireApiUser } from "@/lib/supabase/require-api-user";

export const metadata: Metadata = {
  title: "Upload Workbook",
};

type UploadPageProps = {
  searchParams: Promise<{
    projectId?: string;
  }>;
};

export default async function UploadPage({
  searchParams,
}: UploadPageProps) {
  await requireUser();

  const auth = await requireApiUser();

  if (!auth.ok) {
    return (
      <PageContainer>
        <p>Unable to authenticate your session.</p>
      </PageContainer>
    );
  }

  const params = await searchParams;

  const { data: projects, error } = await auth.supabase
    .from("projects")
    .select("id, name")
    .order("name", { ascending: true });

  if (error) {
    console.error("Unable to load projects:", error);
  }

  const availableProjects = projects ?? [];

  const selectedProject = availableProjects.find(
    (project) => project.id === params.projectId,
  );

  return (
    <PageContainer className="space-y-8">
      <PageHeader
        title="Upload Test Cases"
        description="Import your Excel or CSV workbook, review readiness and validation details, and prepare eligible cases for browser testing."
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
          Choose the project where your automation results
          will be recorded.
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
        <WorkbookUploadWorkbench
          key={selectedProject.id}
          projectId={selectedProject.id}
        />
      ) : (
        <p className="text-sm text-muted-foreground">
          Select a project to begin uploading test cases.
        </p>
      )}
    </PageContainer>
  );
}
