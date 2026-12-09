import type { Metadata } from "next";
import Link from "next/link";
import { PageContainer, PageHeader } from "@/components/layout/page-container";
import { Button } from "@/components/ui/button";
import { ProjectForm } from "@/features/projects/project-form";
import { APP_ROUTES } from "@/lib/constants";
import { requireUser } from "@/lib/supabase/require-user";

export const metadata: Metadata = { title: "Create Project" };

export default async function CreateProjectPage() {
  await requireUser();
  return (
    <PageContainer className="space-y-8">
      <PageHeader title="Create Project" actions={<Button variant="outline" asChild><Link href={APP_ROUTES.projects}>Back to Projects</Link></Button>} />
      <ProjectForm />
    </PageContainer>
  );
}
