import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { PageContainer, PageHeader } from "@/components/layout/page-container";
import { Button } from "@/components/ui/button";
import { AdminWorkbench } from "@/features/admin/admin-workbench";
import { APP_ROUTES } from "@/lib/constants";
import { requireAdminUser } from "@/lib/supabase/require-user";

export const metadata: Metadata = {
  title: "Admin",
};

export default async function AdminPage() {
  await requireAdminUser();

  return (
    <PageContainer className="space-y-8">
      <PageHeader
        title="Admin & Diagnostics"
        description="Inspect worker readiness, sanitized environment configuration, and system health."
        actions={
          <Button variant="outline" size="sm" asChild>
            <Link href={APP_ROUTES.dashboard}>
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              Back to Dashboard
            </Link>
          </Button>
        }
      />
      <AdminWorkbench />
    </PageContainer>
  );
}
