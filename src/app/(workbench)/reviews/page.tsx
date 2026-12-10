import Link from "next/link";
import { redirect } from "next/navigation";
import { PageContainer, PageHeader } from "@/components/layout/page-container";
import { HistoryList, HistoryPageLinks, readHistoryPage } from "@/components/layout/history-list";
import { requireUser } from "@/lib/supabase/require-user";
import { createSupabaseServerClient } from "@/lib/supabase/server";

const limit = 20;
export default async function ReviewQueuePage({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  await requireUser();
  const db = await createSupabaseServerClient();
  const role = await db.rpc("qa_role");
  if (role.error) throw new Error("Unable to verify review permissions.");
  if (role.data !== "qa_senior" && role.data !== "qa_manager") redirect("/projects");
  const manager = role.data === "qa_manager";
  const page = readHistoryPage((await searchParams).page);
  const query = db.from("qa_review_queue").select("id,project_id,status,submitted_at,project_name", { count: "exact" });
  const { data, count, error } = await query.order("submitted_at").order("id").range((page - 1) * limit, page * limit - 1);
  if (error) throw new Error("Unable to load the review queue.");
  return <PageContainer className="space-y-6"><PageHeader title={manager ? "QA Manager Queue" : "Review Queue"} />
    <HistoryList title="Pending submissions" columns={["Project", "Status", "Submitted", "Review"]} empty={manager ? "No projects are waiting for QA Manager review." : "No projects are waiting for you. The project owner can assign you as QA Senior and grant project access in one step. A submitted project assigned to you will appear here."} rows={(data ?? []).map(item => ({
      id: item.id, cells: [item.project_name,
        item.status === "in_review" ? "In review" : "Awaiting review",
        new Date(item.submitted_at).toLocaleString(),
        <Link key="review" className="underline" href={`/projects/${item.project_id}/reviews/${item.id}`}>Open Review</Link>],
    }))} footer={<HistoryPageLinks page={page} count={count ?? 0} href={next => `/reviews?page=${next}`} pageSize={limit} />} />
  </PageContainer>;
}
