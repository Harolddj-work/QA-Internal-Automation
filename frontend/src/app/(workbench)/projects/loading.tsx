import { PageContainer } from "@/shared/components/layout/page-container";
import { TableSkeleton } from "@/shared/components/ui/skeletons";

export default function ProjectsLoading() {
  return (
    <PageContainer>
      <TableSkeleton columns={5} rows={6} />
    </PageContainer>
  );
}
