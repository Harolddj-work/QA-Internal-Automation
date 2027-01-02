import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { PageContainer, PageHeader } from "@/shared/components/layout/page-container";
import { Button } from "@/shared/components/ui/button";
import { QaRunDetails } from "@/modules/automation/components/qa-run-details";
import { isValidUuid } from "@/infrastructure/supabase/api-auth-core";
import { requireUser } from "@/infrastructure/supabase/require-user";
import { createSupabaseServerClient } from "@/infrastructure/supabase/server";

export const metadata: Metadata = {
  title: "Test Run Details",
};

export default async function ProjectRunPage({
  params,
}: {
  params: Promise<{ projectId: string; runId: string }>;
}) {
  const { user } = await requireUser();
  const { projectId, runId } = await params;
  if (!isValidUuid(projectId) || !isValidUuid(runId)) notFound();
  const db = await createSupabaseServerClient();
  const [run, job, project, membership, role] = await Promise.all([
    db
      .from("execution_runs")
      .select("id")
      .eq("id", runId)
      .eq("project_id", projectId)
      .maybeSingle(),
    db.from("qa_jobs").select("run_id").eq("run_id", runId).maybeSingle(),
    db.from("projects").select("name,qa_senior_id").eq("id", projectId).maybeSingle(),
    db.rpc("qa_project_member", { project: projectId }),
    db.rpc("qa_role"),
  ]);
  if (run.error || job.error || project.error || membership.error || role.error) {
    throw new Error("Unable to load the test run.");
  }
  if (!run.data || !job.data || !project.data) notFound();

  return (
    <PageContainer className="space-y-6 print:max-w-none print:p-0">
      <PageHeader
        className="print:hidden"
        title="Test Run"
        description={`${project.data.name} · Inspect execution outcomes, failure classifications, exports, and screenshot evidence.`}
        actions={
          <Button asChild variant="outline" size="sm">
            <Link href={`/projects/${projectId}?tab=runs`}>
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              Runs
            </Link>
          </Button>
        }
      />
      <QaRunDetails
        projectId={projectId}
        projectName={project.data.name}
        runId={runId}
        viewerId={user.id}
        canRun={membership.data === true}
        canClassify={membership.data === true || role.data === "qa_manager"}
        defaultSeniorId={project.data.qa_senior_id}
      />
    </PageContainer>
  );
}
