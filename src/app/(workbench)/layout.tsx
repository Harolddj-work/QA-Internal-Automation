import { WorkbenchLayout } from "@/shared/components/layout/workbench-layout";
import { requireUser } from "@/infrastructure/supabase/require-user";
import { createSupabaseServerClient } from "@/infrastructure/supabase/server";
import type { QaRole } from "@/modules/reviews/services/qa-workflow";

export default async function WorkbenchGroupLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const { profile } = await requireUser();

  const db = await createSupabaseServerClient();
  const { data, error } = await db.rpc("qa_role");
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
