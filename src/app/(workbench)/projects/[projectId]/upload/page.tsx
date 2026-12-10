import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageContainer, PageHeader } from "@/components/layout/page-container";
import { Button } from "@/components/ui/button";
import { WorkbookUploadWorkbench } from "@/features/upload/workbook-upload-workbench";
import { APP_ROUTES } from "@/lib/constants";
import { isValidUuid } from "@/lib/supabase/api-auth-core";
import { requireUser } from "@/lib/supabase/require-user";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Upload Workbook" };

export default async function ProjectUploadPage({ params }: { params: Promise<{ projectId: string }> }) {
  await requireUser();
  const { projectId } = await params;
  if (!isValidUuid(projectId)) notFound();

  const supabase = await createSupabaseServerClient();
  const { data: project, error } = await supabase.from("projects").select("name").eq("id", projectId).maybeSingle();
  if (error) throw new Error("Unable to verify project access.");
  if (!project) notFound();

  return (
    <PageContainer className="space-y-8">
      <PageHeader title="Upload Workbook" description={project.name}
        actions={<div className="flex flex-wrap gap-2">
          <Button variant="outline" asChild><Link href={`${APP_ROUTES.projects}/${projectId}`}>Back to Project</Link></Button>
          <Button asChild><Link href={`${APP_ROUTES.projects}/${projectId}/cases`}>Import into Test Cases</Link></Button>
        </div>} />
      <WorkbookUploadWorkbench key={projectId} projectId={projectId} />
    </PageContainer>
  );
}
