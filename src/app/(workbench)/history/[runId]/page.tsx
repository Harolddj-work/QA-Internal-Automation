import type { Metadata } from "next";
import { PageContainer } from "@/components/layout/page-container";
import { RunDetailView } from "@/features/history/run-detail-view";
import { requireUser } from "@/lib/supabase/require-user";

export const metadata: Metadata = {
  title: "Run Details",
};

function safeDecodeRunId(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

export default async function RunDetailPage({
  params,
}: {
  params: Promise<{ runId: string }>;
}) {
  await requireUser();
  const { runId } = await params;
  const decodedRunId = safeDecodeRunId(runId);

  return (
    <PageContainer>
      <RunDetailView runId={decodedRunId} />
    </PageContainer>
  );
}
