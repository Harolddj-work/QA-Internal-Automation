import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { PageContainer, PageHeader } from "@/components/layout/page-container";
import { readHistoryPage } from "@/components/layout/history-list";
import { Button } from "@/components/ui/button";
import { AdminWorkbench } from "@/features/admin/admin-workbench";
import { AdminDashboard } from "@/features/admin/admin-dashboard";
import { APP_ROUTES } from "@/lib/constants";
import { requireAdminUser } from "@/lib/supabase/require-user";

export const metadata: Metadata = {
  title: "Admin",
};

export default async function AdminPage({ searchParams }: {
  searchParams: Promise<{ usagePage?: string | string[]; projectPage?: string | string[] }>;
}) {
  await requireAdminUser();
  const { usagePage, projectPage } = await searchParams;

  return (
    <PageContainer className="space-y-8">
      <PageHeader
        title="Admin Dashboard"
        description="Review AI usage, manage employee accounts, and check system health."
        actions={
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" asChild>
              <Link href={APP_ROUTES.dashboard}>
                <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                Back to Dashboard
              </Link>
            </Button>
            <Button size="sm" asChild><a href="#employee-management">Manage Employees</a></Button>
          </div>
        }
      />
      <AdminDashboard usagePage={readHistoryPage(usagePage)} projectPage={readHistoryPage(projectPage)} />
      <section id="employee-management" aria-label="Employee management and diagnostics" className="scroll-mt-24">
        <AdminWorkbench />
      </section>
    </PageContainer>
  );
}
