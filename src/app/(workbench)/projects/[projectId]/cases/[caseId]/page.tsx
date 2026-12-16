import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageContainer, PageHeader } from "@/shared/components/layout/page-container";
import { Button } from "@/shared/components/ui/button";
import {
  QaCaseVersionHistory,
  type CaseVersionRow,
} from "@/modules/test-cases/components/qa-case-version-history";
import { isValidUuid } from "@/infrastructure/supabase/api-auth-core";
import { requireUser } from "@/infrastructure/supabase/require-user";
import { createSupabaseServerClient } from "@/infrastructure/supabase/server";
import { loadQaCaseCertifications } from "@/modules/test-cases/services/load-qa-case-certifications";

export const metadata: Metadata = {
  title: "Case Version History",
};

export default async function CaseVersionsPage({
  params,
  searchParams,
}: {
  params: Promise<{ projectId: string; caseId: string }>;
  searchParams: Promise<{ version?: string | string[] }>;
}) {
  await requireUser();
  const { projectId, caseId } = await params;
  const { version } = await searchParams;
  if (!isValidUuid(projectId) || !isValidUuid(caseId)) notFound();
  const db = await createSupabaseServerClient();
  const [item, versions, membership, runCertification] = await Promise.all([
    db
      .from("qa_cases")
      .select("case_key,current_version,retired")
      .eq("id", caseId)
      .eq("project_id", projectId)
      .maybeSingle(),
    db
      .from("qa_case_versions")
      .select("*")
      .eq("case_id", caseId)
      .order("version", { ascending: false }),
    db.rpc("qa_project_member", { project: projectId }),
    loadQaCaseCertifications(db, projectId, caseId),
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
        versions={(versions.data ?? []).map(row => ({
          version: row.version, content: row.content, created_at: row.created_at, template_source: row.template_source,
        })) as CaseVersionRow[]}
        focusedVersion={typeof version === "string" ? Number(version) : undefined}
        canReveal={membership.data === true}
        certifications={runCertification.certifications[caseId] ?? []}
        certificationsUnavailable={Boolean(runCertification.error)}
      />
    </PageContainer>
  );
}
