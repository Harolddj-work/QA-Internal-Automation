import { PageContainer } from "@/shared/components/layout/page-container";
import { Skeleton } from "@/shared/components/ui/skeleton";

export default function ProjectWorkspaceLoading() {
  return (
    <PageContainer role="status" aria-busy="true" className="space-y-6">
      <span className="sr-only">Loading project workspace</span>
      <div
        aria-hidden="true"
        className="space-y-4 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-6"
      >
        <Skeleton className="h-5 w-40" />
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          {Array.from({ length: 4 }).map((_, index) => (
            <Skeleton key={index} className="h-16 w-full rounded-xl" />
          ))}
        </div>
      </div>

      <div
        aria-hidden="true"
        className="space-y-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-6"
      >
        <Skeleton className="h-5 w-48" />
        <Skeleton className="h-10 w-full rounded-lg" />
        {Array.from({ length: 6 }).map((_, index) => (
          <Skeleton key={index} className="h-12 w-full rounded-lg" />
        ))}
      </div>
    </PageContainer>
  );
}
