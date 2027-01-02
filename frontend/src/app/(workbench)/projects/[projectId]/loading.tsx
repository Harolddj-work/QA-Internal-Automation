import { PageContainer } from "@/shared/components/layout/page-container";
import { DetailPanelSkeleton } from "@/shared/components/ui/skeletons";

export default function ProjectDetailLoading() {
  return (
    <PageContainer>
      <DetailPanelSkeleton />
    </PageContainer>
  );
}
