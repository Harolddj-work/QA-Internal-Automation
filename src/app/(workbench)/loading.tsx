import { PageContainer } from "@/shared/components/layout/page-container";
import { Skeleton } from "@/shared/components/ui/skeleton";

export default function WorkbenchLoading() {
  return (
    <PageContainer role="status" className="space-y-8">
      <span className="sr-only">Loading page</span>
      <div aria-hidden="true" className="space-y-3">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-4 w-72 max-w-full" />
      </div>
      <Skeleton aria-hidden="true" className="h-48 w-full rounded-xl" />
    </PageContainer>
  );
}
