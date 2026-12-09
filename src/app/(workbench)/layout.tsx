import { WorkbenchLayout } from "@/components/layout/workbench-layout";
import { requireUser } from "@/lib/supabase/require-user";

export default async function WorkbenchGroupLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  await requireUser();

  return <WorkbenchLayout>{children}</WorkbenchLayout>;
}
