import { TableSkeleton } from "@/shared/components/ui/skeletons";

export default function ProjectCasesLoading() {
  return <TableSkeleton showHeader={false} columns={6} rows={7} />;
}
