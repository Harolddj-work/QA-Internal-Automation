import Link from "next/link";
import { notFound } from "next/navigation";
import { PageContainer, PageHeader } from "@/components/layout/page-container";
import { Button } from "@/components/ui/button";
import {
  QaCaseVersionHistory,
  type CaseVersionRow,
} from "@/features/projects/qa-case-version-history";
import { isValidUuid } from "@/lib/supabase/api-auth-core";
import { requireUser } from "@/lib/supabase/require-user";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export default async function CaseVersionsPage({
  params,
}: {
  params: Promise<{ projectId: string; caseId: string }>;
}) {
  await requireUser();
  const { projectId, caseId } = await params;
  if (!isValidUuid(projectId) || !isValidUuid(caseId)) notFound();
  const db = await createSupabaseServerClient();
  const [item, versions, membership] = await Promise.all([
    db
      .from("qa_cases")
      .select("case_key,current_version,retired")
      .eq("id", caseId)
      .eq("project_id", projectId)
      .maybeSingle(),
    db
      .from("qa_case_versions")
      .select("version,content,created_at")
      .eq("case_id", caseId)
      .order("version", { ascending: false }),
    db.rpc("qa_project_member", { project: projectId }),
  ]);
  if (item.error || versions.error) throw new Error("Unable to load case versions.");
  const testCase = item.data;
  if (!testCase) notFound();

  return (
    <PageContainer className="space-y-5">
      <PageHeader
        title={`${testCase.case_key} Version History`}
        actions={
          <Button asChild variant="outline">
            <Link href={`/projects/${projectId}/upload`}>Back to Workbook &amp; Test Cases</Link>
          </Button>
        }
      />
      <QaCaseVersionHistory
        projectId={projectId}
        caseId={caseId}
        currentVersion={testCase.current_version}
        versions={(versions.data ?? []) as CaseVersionRow[]}
        canReveal={membership.data === true}
      />
    </PageContainer>
  );
}
