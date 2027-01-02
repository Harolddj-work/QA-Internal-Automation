import { readQaRole } from "./workbench-queries";
import { WorkbenchLayout } from "@/shared/components/layout/workbench-layout";
import { requireUser } from "@/infrastructure/supabase/require-user";
import type { QaRole } from "@/modules/reviews/services/qa-workflow";

export default async function WorkbenchGroupLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const { profile } = await requireUser();

  const { data, error } = await readQaRole();
  const qaRole: QaRole | null =
    !error && (data === "qa" || data === "qa_senior" || data === "qa_manager")
      ? data
      : null;

  return (
    <WorkbenchLayout
      user={{
        displayName: profile.display_name,
        email: profile.email,
        systemRole: profile.role,
      }}
      qaRole={qaRole}
    >
      {children}
    </WorkbenchLayout>
  );
}
