import type { Metadata } from "next";
import { requireUser } from "@/infrastructure/supabase/require-user";
import { PersonalCaseTemplates } from "@/modules/test-cases/components/qa-case-templates";
import { PageContainer, PageHeader } from "@/shared/components/layout/page-container";

export const metadata: Metadata = {
  title: "My Templates",
};

export default async function MyTemplatesPage() {
  await requireUser();

  return (
    <PageContainer className="space-y-6">
      <PageHeader
        title="My Templates"
        description="Create and manage personal test case templates you can use across your projects."
      />
      <PersonalCaseTemplates />
    </PageContainer>
  );
}
