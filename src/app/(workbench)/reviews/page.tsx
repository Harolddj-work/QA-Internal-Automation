import { createSupabaseServerClient } from "@/infrastructure/supabase/server";
import { readQaRole } from "../workbench-queries";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ClipboardCheck, ExternalLink } from "lucide-react";
import { PageContainer, PageHeader } from "@/shared/components/layout/page-container";
import {
  HistoryPageLinks,
  historyTimestamp,
  readHistoryPage,
} from "@/shared/components/layout/history-list";
import { Badge, StatusBadge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/shared/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableEmptyRow,
  TableHead,
  TableHeader,
  TableRow,
} from "@/shared/components/ui/table";
import { requireUser } from "@/infrastructure/supabase/require-user";

export const metadata: Metadata = {
  title: "Review Queue",
};

const limit = 10;

export default async function ReviewQueuePage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string }>;
}) {
  await requireUser();
  const [db, role] = await Promise.all([createSupabaseServerClient(), readQaRole()]);
  if (role.error) throw new Error("Unable to verify review permissions.");
  if (role.data !== "qa_senior" && role.data !== "qa_manager") {
    redirect("/projects");
  }
  const manager = role.data === "qa_manager";
  const page = readHistoryPage((await searchParams).page);
  const query = db
    .from("qa_review_queue")
    .select("id,project_id,status,submitted_at,project_name", {
      count: "exact",
    });
  const { data, count, error } = await query
    .order("submitted_at")
    .order("id")
    .range((page - 1) * limit, page * limit - 1);
  if (error) throw new Error("Unable to load the review queue.");

  const items = data ?? [];
  const reviewIds = items.map((item) => item.id);
  const scopeRes =
    reviewIds.length > 0
      ? await db
          .from("qa_reviews")
          .select("id,root_run_id")
          .in("id", reviewIds)
      : { data: [], error: null };
  const runIdByReviewId = new Map<string, string | null>(
    ((scopeRes.data ?? []) as Array<{ id: string; root_run_id: string | null }>).map(
      (row) => [row.id, row.root_run_id],
    ),
  );

  return (
    <PageContainer className="space-y-6">
      <PageHeader
        title={manager ? "QA Manager Queue" : "Review Queue"}
        description={
          manager
            ? "Approved projects awaiting final QA Manager certification."
            : "Submitted projects assigned to you for QA Senior review."
        }
      />
      <Card>
        <CardHeader className="flex-row flex-wrap items-center justify-between gap-3">
          <CardTitle className="flex items-center gap-2 text-base font-semibold">
            <ClipboardCheck
              className="h-4 w-4 text-[var(--primary)]"
              aria-hidden="true"
            />
            Pending Submissions
          </CardTitle>
          {(count ?? 0) > 0 ? (
            <Badge variant="muted" className="tabular-nums">
              {(count ?? 0).toLocaleString()}{" "}
              {(count ?? 0) === 1 ? "review" : "reviews"}
            </Badge>
          ) : null}
        </CardHeader>
        <CardContent className="space-y-4">
          <TableContainer>
            <Table aria-label="Pending submissions">
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>Project</TableHead>
                  <TableHead>Scope</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Submitted</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.length === 0 ? (
                  <TableEmptyRow
                    colSpan={5}
                    icon={<ClipboardCheck className="h-5 w-5" aria-hidden="true" />}
                    title={
                      manager
                        ? "No projects awaiting certification"
                        : "No pending reviews"
                    }
                    description={
                      manager
                        ? "Approved projects ready for QA Manager certification will appear here."
                        : "Submitted projects assigned to you for QA Senior review will appear here."
                    }
                  />
                ) : (
                  items.map((item) => {
                    const rootRunId = runIdByReviewId.get(item.id) ?? null;
                    return (
                    <TableRow key={item.id}>
                      <TableCell className="font-medium text-[var(--text-primary)]">
                        {item.project_name}
                      </TableCell>
                      <TableCell className="whitespace-nowrap">
                        <Badge variant={rootRunId ? "emerald" : "muted"} className="text-[11px]">
                          {rootRunId ? `Run ${rootRunId.slice(0, 8)}` : "Project"}
                        </Badge>
                      </TableCell>
                      <TableCell className="whitespace-nowrap">
                        <StatusBadge
                          status={
                            item.status === "in_review"
                              ? "IN_REVIEW"
                              : "AWAITING_REVIEW"
                          }
                        />
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-xs tabular-nums text-[var(--text-secondary)]">
                        {historyTimestamp(item.submitted_at)}
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-right">
                        <Button
                          variant="outline"
                          size="sm"
                          asChild
                          title="Open QA review details"
                        >
                          <Link
                            href={`/projects/${item.project_id}/reviews/${item.id}`}
                          >
                            <ExternalLink
                              className="h-3.5 w-3.5"
                              aria-hidden="true"
                            />
                            Open
                          </Link>
                        </Button>
                      </TableCell>
                    </TableRow>
                    );
                  })
                )}
              </TableBody>
            </Table>
          </TableContainer>
          <HistoryPageLinks
            page={page}
            count={count ?? 0}
            href={(next) => `/reviews?page=${next}`}
            pageSize={limit}
          />
        </CardContent>
      </Card>
    </PageContainer>
  );
}
