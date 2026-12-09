import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { PageContainer, PageHeader } from "@/components/layout/page-container";
import { Button } from "@/components/ui/button";
import { SettingsWorkbench } from "@/features/settings/settings-workbench";
import { APP_ROUTES } from "@/lib/constants";
import { requireUser } from "@/lib/supabase/require-user";

export const metadata: Metadata = {
  title: "Settings",
};

export default async function SettingsPage() {
  await requireUser();

  return (
    <PageContainer className="space-y-8">
      <PageHeader
        title="Settings"
        description="Manage appearance preferences, review server execution rules, and check system connection status."
        actions={
          <Button variant="outline" size="sm" asChild>
            <Link href={APP_ROUTES.dashboard}>
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              Back to Dashboard
            </Link>
          </Button>
        }
      />
      <SettingsWorkbench />
    </PageContainer>
  );
}
