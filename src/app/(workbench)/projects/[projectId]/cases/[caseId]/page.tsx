import Link from "next/link";
import { notFound } from "next/navigation";
import { PageContainer, PageHeader } from "@/components/layout/page-container";
import { Button } from "@/components/ui/button";
import { isValidUuid } from "@/lib/supabase/api-auth-core";
import { requireUser } from "@/lib/supabase/require-user";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { QaCaseContent } from "@/services/projects/qa-workflow";

export default async function CaseVersionsPage({ params }: { params: Promise<{ projectId: string; caseId: string }> }) {
  await requireUser();
  const { projectId, caseId } = await params;
  if (!isValidUuid(projectId) || !isValidUuid(caseId)) notFound();
  const db = await createSupabaseServerClient();
  const [item, versions] = await Promise.all([
    db.from("qa_cases").select("case_key,current_version,retired").eq("id", caseId).eq("project_id", projectId).maybeSingle(),
    db.from("qa_case_versions").select("version,content,created_at").eq("case_id", caseId).order("version", { ascending: false }),
  ]);
  if (item.error || versions.error) throw new Error("Unable to load case versions.");
  const testCase = item.data;
  if (!testCase) notFound();
  return <PageContainer className="space-y-5"><PageHeader title={`${testCase.case_key} Version History`} actions={
    <Button asChild variant="outline"><Link href={`/projects/${projectId}/cases`}>Back to Test Cases</Link></Button>
  } />
    {(versions.data ?? []).map(row => {
      const content = row.content as QaCaseContent;
      return <details open={row.version === testCase.current_version} className="rounded-lg border p-4" key={row.version}>
        <summary className="cursor-pointer font-medium">Version {row.version} · {content.title}</summary>
        <dl className="mt-3 grid gap-4 text-sm md:grid-cols-2">
          {[ ["Saved", new Date(row.created_at).toLocaleString()], ["Default matching method", content.method],
            ["Preconditions", content.precondition], ["Test data", content.testData], ["Steps", content.steps], ["Expected result", content.expected],
            ["Skip reason", content.skipReason], ["Login dependency group", content.loginGroup],
          ].filter(([, value]) => value).map(([label, value]) => <div key={label}><dt className="font-medium">{label}</dt><dd className="whitespace-pre-wrap break-words">{value}</dd></div>)}
        </dl>
      </details>;
    })}
  </PageContainer>;
}
