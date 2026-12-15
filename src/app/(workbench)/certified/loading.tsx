import { PageContainer } from "@/shared/components/layout/page-container";
import { Skeleton } from "@/shared/components/ui/skeleton";

export default function CertifiedProjectsLoading() {
  return (
    <PageContainer role="status" aria-busy="true" className="space-y-5">
      <span className="sr-only">Loading certified projects directory</span>
      <div
        aria-hidden="true"
        className="space-y-4 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-5"
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-2">
            <Skeleton className="h-7 w-56" />
            <Skeleton className="h-4 w-80 max-w-full" />
          </div>
          <Skeleton className="h-9 w-64 rounded-lg" />
        </div>
        <div className="flex gap-2 border-t border-[var(--border-subtle)]/70 pt-3">
          <Skeleton className="h-9 w-36 rounded-lg" />
          <Skeleton className="h-9 w-32 rounded-lg" />
        </div>
      </div>
      <div
        aria-hidden="true"
        className="space-y-2.5 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)]/65 p-5"
      >
        <Skeleton className="h-10 w-full rounded-lg" />
        {Array.from({ length: 8 }).map((_, index) => (
          <Skeleton key={index} className="h-12 w-full rounded-lg" />
        ))}
      </div>
    </PageContainer>
  );
}
