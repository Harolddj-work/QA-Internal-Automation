import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { PageContainer } from "@/shared/components/layout/page-container";
import { Breadcrumbs } from "@/shared/components/ui/breadcrumbs";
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
  title: "Version History",
};

function parseVersionParam(raw: string | string[] | undefined): {
  requestedVersion?: number;
  invalidParam: boolean;
} {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (value === undefined || value.trim() === "") {
    return { invalidParam: false };
  }
  if (!/^\d+$/.test(value.trim())) {
    return { invalidParam: true };
  }
  const parsed = Number(value.trim());
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    return { invalidParam: true };
  }
  return { requestedVersion: parsed, invalidParam: false };
}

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
      .select("version,content,created_at,template_source")
      .eq("case_id", caseId)
      .order("version", { ascending: false }),
    db.rpc("qa_project_member", { project: projectId }),
    loadQaCaseCertifications(db, projectId, caseId),
  ]);

  if (item.error || versions.error) {
    throw new Error("Unable to load case versions.");
  }
  const testCase = item.data;
  if (!testCase) notFound();

  const { requestedVersion, invalidParam } = parseVersionParam(version);
  const workbookHref = `/projects/${projectId}/upload`;

  return (
    <PageContainer className="space-y-4 pt-3">
      {/* Compact Page Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0 space-y-1">
          <Breadcrumbs
            items={[
              { label: "Workbook", href: workbookHref },
              { label: testCase.case_key },
              { label: "Version History" },
            ]}
          />
          <h2 className="text-lg font-semibold tracking-tight text-[var(--text-primary)]">
            Version History
          </h2>
          <p className="text-xs text-[var(--text-secondary)]">
            Review previous revisions of this test case.
          </p>
        </div>
        <div className="flex shrink-0 items-center">
          <Button asChild variant="outline" size="sm">
            <Link href={workbookHref}>
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              Back to Workbook
            </Link>
          </Button>
        </div>
      </div>

      <QaCaseVersionHistory
        projectId={projectId}
        caseId={caseId}
        caseKey={testCase.case_key}
        retired={Boolean(testCase.retired)}
        currentVersion={testCase.current_version}
        versions={(versions.data ?? []).map((row) => ({
          version: row.version,
          content: row.content,
          created_at: row.created_at,
          template_source: row.template_source,
        })) as CaseVersionRow[]}
        focusedVersion={requestedVersion}
        requestedVersionInvalid={invalidParam}
        canReveal={membership.data === true}
        certifications={runCertification.certifications[caseId] ?? []}
        certificationsUnavailable={Boolean(runCertification.error)}
      />
    </PageContainer>
  );
}
