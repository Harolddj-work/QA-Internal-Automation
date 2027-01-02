import { PageContainer } from "@/shared/components/layout/page-container";
import { FormSkeleton } from "@/shared/components/ui/skeletons";

export default function SettingsLoading() {
  return (
    <PageContainer width="narrow">
      <FormSkeleton fields={4} />
    </PageContainer>
  );
}
