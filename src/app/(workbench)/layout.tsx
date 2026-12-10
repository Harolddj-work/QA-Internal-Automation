import { WorkbenchLayout } from "@/components/layout/workbench-layout";
import { requireUser } from "@/lib/supabase/require-user";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export default async function WorkbenchGroupLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  await requireUser();

  const db = await createSupabaseServerClient();
  const { data } = await db.rpc("qa_role");
  return <WorkbenchLayout qaRole={data === "qa_senior" || data === "qa_manager" ? data : null}>{children}</WorkbenchLayout>;
}
