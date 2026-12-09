import type { Metadata } from "next";
import { PageContainer } from "@/components/layout/page-container";
import { WorkbenchOverview } from "@/features/dashboard/workbench-overview";
import { requireUser } from "@/lib/supabase/require-user";

export const metadata: Metadata = {
  title: "Dashboard",
};

export default async function DashboardPage() {
  await requireUser();

  return (
    <PageContainer className="space-y-8">
      <WorkbenchOverview />
    </PageContainer>
  );
}
