import { PageContainer } from "@/shared/components/layout/page-container";
import { DashboardSkeleton } from "@/shared/components/ui/skeletons";

export default function DashboardLoading() {
  return (
    <PageContainer>
      <DashboardSkeleton />
    </PageContainer>
  );
}
