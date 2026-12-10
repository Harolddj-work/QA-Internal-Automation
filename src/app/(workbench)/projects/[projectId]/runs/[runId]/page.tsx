import Link from "next/link";
import { notFound } from "next/navigation";
import { PageContainer, PageHeader } from "@/components/layout/page-container";
import { Button } from "@/components/ui/button";
import { QaRunDetails } from "@/features/projects/qa-run-details";
import { isValidUuid } from "@/lib/supabase/api-auth-core";
import { requireUser } from "@/lib/supabase/require-user";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export default async function ProjectRunPage({ params }: { params: Promise<{ projectId: string; runId: string }> }) {
  await requireUser();
  const { projectId, runId } = await params;
  if (!isValidUuid(projectId) || !isValidUuid(runId)) notFound();
  const db = await createSupabaseServerClient();
  const [run, job, membership, role] = await Promise.all([
    db.from("execution_runs").select("id").eq("id", runId).eq("project_id", projectId).maybeSingle(),
    db.from("qa_jobs").select("run_id").eq("run_id", runId).maybeSingle(),
    db.rpc("qa_project_member", { project: projectId }), db.rpc("qa_role"),
  ]);
  if (run.error || job.error || membership.error || role.error) throw new Error("Unable to load the test run.");
  if (!run.data || !job.data) notFound();
  return <PageContainer className="space-y-6"><PageHeader title="Test Run" actions={<Button asChild variant="outline"><Link href={`/projects/${projectId}`}>Back to Project</Link></Button>} />
    <QaRunDetails projectId={projectId} runId={runId} canRun={membership.data === true}
      canClassify={membership.data === true || role.data === "qa_manager"} />
  </PageContainer>;
}
