import { PageContainer } from "@/shared/components/layout/page-container";
import { FormSkeleton } from "@/shared/components/ui/skeletons";

export default function NewProjectLoading() {
  return (
    <PageContainer width="narrow">
      <FormSkeleton fields={3} />
    </PageContainer>
  );
}
