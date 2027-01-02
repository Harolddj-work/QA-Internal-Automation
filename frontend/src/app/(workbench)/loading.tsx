import { PageContainer } from "@/shared/components/layout/page-container";
import { PageSkeleton } from "@/shared/components/ui/skeletons";

export default function WorkbenchLoading() {
  return (
    <PageContainer>
      <PageSkeleton />
    </PageContainer>
  );
}
