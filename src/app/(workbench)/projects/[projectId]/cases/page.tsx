import { notFound, redirect } from "next/navigation";
import { APP_ROUTES } from "@/lib/constants";
import { isValidUuid } from "@/lib/supabase/api-auth-core";
import { requireUser } from "@/lib/supabase/require-user";

export default async function ProjectCasesPage({
  params,
  searchParams,
}: {
  params: Promise<{ projectId: string }>;
  searchParams: Promise<{ edit?: string }>;
}) {
  await requireUser();
  const { projectId } = await params;
  if (!isValidUuid(projectId)) notFound();

  const { edit } = await searchParams;
  const query = edit ? `?edit=${encodeURIComponent(edit)}` : "";
  redirect(`${APP_ROUTES.projects}/${projectId}/upload${query}`);
}
