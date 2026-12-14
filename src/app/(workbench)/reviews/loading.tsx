import { PageContainer } from "@/shared/components/layout/page-container";
import { Skeleton } from "@/shared/components/ui/skeleton";

export default function ReviewsLoading() {
  return (
    <PageContainer role="status" aria-busy="true" className="space-y-5">
      <span className="sr-only">Loading review queue</span>
      <div aria-hidden="true" className="space-y-2">
        <Skeleton className="h-7 w-52" />
        <Skeleton className="h-4 w-80 max-w-full" />
      </div>
      <div
        aria-hidden="true"
        className="space-y-2.5 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-5"
      >
        <Skeleton className="h-10 w-full rounded-lg" />
        {Array.from({ length: 8 }).map((_, index) => (
          <Skeleton key={index} className="h-12 w-full rounded-lg" />
        ))}
      </div>
    </PageContainer>
  );
}
