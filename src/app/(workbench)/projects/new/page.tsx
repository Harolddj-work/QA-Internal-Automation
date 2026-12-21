import type { Metadata } from "next";
import Link from "next/link";
import { PageContainer, PageHeader } from "@/shared/components/layout/page-container";
import { Button } from "@/shared/components/ui/button";
import { ProjectForm } from "@/modules/projects/components/project-form";
import { APP_ROUTES } from "@/shared/constants/constants";
import { requireUser } from "@/infrastructure/supabase/require-user";

export const metadata: Metadata = { title: "Create Project" };

export default async function CreateProjectPage() {
  await requireUser();
  return (
    <PageContainer width="narrow" className="space-y-6">
      <PageHeader title="Create Project" actions={<Button variant="outline" asChild><Link href={`${APP_ROUTES.projects}?scope=created&tab=active`}>Back to Projects</Link></Button>} />
      <ProjectForm />
    </PageContainer>
  );
}
