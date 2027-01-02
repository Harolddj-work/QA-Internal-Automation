import type { Metadata } from "next";
import { PageContainer, PageHeader } from "@/shared/components/layout/page-container";
import { requireUser } from "@/infrastructure/supabase/require-user";
import { fetchBackendJson } from "@/lib/backend-client";
import type { OAuthLibraryConfig } from "@/modules/oauth-library/services/oauth-library-core";
import { OAuthLibraryWorkbench } from "@/modules/oauth-library/components/oauth-library-workbench";

export const metadata: Metadata = {
  title: "OAuth Library",
};

export default async function OAuthLibraryPage() {
  await requireUser();
  const result = await fetchBackendJson<{ configs: OAuthLibraryConfig[] }>("/api/oauth-library");

  const initialConfigs = result.ok ? result.data.configs ?? [] : [];
  const initialError = result.ok ? null : result.error;

  return (
    <PageContainer className="space-y-6">
      <PageHeader
        title="OAuth Library"
        description="Save your personal Zendesk connections in one place and choose which teammates can use them."
      />
      <OAuthLibraryWorkbench
        initialConfigs={initialConfigs}
        initialError={initialError}
      />
    </PageContainer>
  );
}
