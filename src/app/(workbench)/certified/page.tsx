import { createSupabaseServerClient } from "@/infrastructure/supabase/server";
import { readQaRole } from "../workbench-queries";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { PageContainer, PageHeader } from "@/shared/components/layout/page-container";
import { CertifiedProjectsWorkspace } from "@/modules/certification/components/certified-projects-workspace";
import type { CertifiedProjectRecord } from "@/modules/certification/services/certified-projects";
import { requireUser } from "@/infrastructure/supabase/require-user";
import type { QaReviewCase } from "@/modules/reviews/services/qa-workflow";

export const metadata: Metadata = {
  title: "Certified Projects",
};

interface CertifiedReviewRow {
  id: string;
  project_id: string;
  root_run_id: string | null;
  status: "certified" | "certified_with_exceptions";
  manager_id: string | null;
  manager_name: string | null;
  certified_at: string | null;
  submitted_at: string;
  snapshot: QaReviewCase[] | null;
  projects: { name: string } | Array<{ name: string }> | null;
}

export default async function CertifiedProjectsPage() {
  const { user } = await requireUser();
  const [db, role] = await Promise.all([createSupabaseServerClient(), readQaRole()]);
  if (role.error) throw new Error("Unable to verify certification permissions.");
  if (role.data !== "qa_manager") {
    redirect("/projects");
  }

  const { data, error } = await db
    .from("qa_reviews")
    .select(
      "id,project_id,root_run_id,status,manager_id,manager_name,certified_at,submitted_at,snapshot,projects(name)",
    )
    .in("status", ["certified", "certified_with_exceptions"])
    .order("certified_at", { ascending: false, nullsFirst: false })
    .order("id", { ascending: false })
    .limit(200);

  if (error) {
    throw new Error("Unable to load certified projects.");
  }

  const rows = (data ?? []) as unknown as CertifiedReviewRow[];
  const records: CertifiedProjectRecord[] = rows.map((row) => {
    const projectRel = Array.isArray(row.projects)
      ? row.projects[0]
      : row.projects;
    const snapshot = Array.isArray(row.snapshot) ? row.snapshot : [];
    const passedCases = snapshot.filter((c) => c.status === "PASS").length;

    return {
      reviewId: row.id,
      projectId: row.project_id,
      rootRunId: row.root_run_id,
      projectName: projectRel?.name ?? "Untitled Project",
      status: row.status,
      managerId: row.manager_id,
      managerName: row.manager_name?.trim() || "QA Manager",
      certifiedAt: row.certified_at ?? row.submitted_at,
      totalCases: snapshot.length,
      passedCases,
    };
  });

  return (
    <PageContainer className="space-y-6">
      <PageHeader
        title="Certified Projects"
        description="Directory of completed QA certifications and formal release records."
      />
      <CertifiedProjectsWorkspace records={records} viewerId={user.id} />
    </PageContainer>
  );
}
