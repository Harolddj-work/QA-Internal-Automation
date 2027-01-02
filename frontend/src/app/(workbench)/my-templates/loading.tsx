import { PageContainer } from "@/shared/components/layout/page-container";
import { TableSkeleton } from "@/shared/components/ui/skeletons";

export default function MyTemplatesLoading() {
  return (
    <PageContainer>
      <TableSkeleton columns={5} rows={5} />
    </PageContainer>
  );
}
