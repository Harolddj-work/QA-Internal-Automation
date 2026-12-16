import type { Metadata } from "next";
import { PageContainer, PageHeader } from "@/shared/components/layout/page-container";
import { requireUser } from "@/infrastructure/supabase/require-user";
import { createSupabaseServerClient } from "@/infrastructure/supabase/server";
import { listAccessibleOAuthConfigs } from "@/modules/oauth-library/services/oauth-library-server";
import { OAuthLibraryWorkbench } from "@/modules/oauth-library/components/oauth-library-workbench";

export const metadata: Metadata = {
  title: "OAuth Library",
};

export default async function OAuthLibraryPage() {
  const { user } = await requireUser();
  const supabase = await createSupabaseServerClient();
  const result = await listAccessibleOAuthConfigs(supabase, user.id);

  const initialConfigs = result.ok ? result.configs : [];
  const initialError = result.ok
    ? null
    : result.code === "42P01"
        || result.code === "PGRST205"
        || /oauth_configs/i.test(result.error)
      ? "OAuth Library database tables are not yet provisioned. Apply migration supabase/migrations/20261215000002_oauth_library.sql."
      : "Unable to load OAuth Library configurations.";

  return (
    <PageContainer className="space-y-6">
      <PageHeader
        title="OAuth Library"
        description="Manage your personal, encrypted Zendesk OAuth configurations and control which teammates can access them."
      />
      <OAuthLibraryWorkbench
        initialConfigs={initialConfigs}
        initialError={initialError}
      />
    </PageContainer>
  );
}
