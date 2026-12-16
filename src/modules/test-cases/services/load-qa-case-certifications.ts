import "server-only";

import type { PostgrestError, SupabaseClient } from "@supabase/supabase-js";
import { indexCaseRunCertifications, type CaseRunCertifications, type CertifiedRunReviewRow } from "./qa-case-certification.ts";

export async function loadQaCaseCertifications(db: SupabaseClient, projectId: string, caseId?: string): Promise<{
  certifications: CaseRunCertifications;
  error: PostgrestError | null;
}> {
  const reviews: CertifiedRunReviewRow[] = [];
  const pageSize = 100;

  for (let offset = 0; ; offset += pageSize) {
    const query = db.from("qa_reviews")
      .select("root_run_id,status,snapshot,exceptions")
      .eq("project_id", projectId)
      .not("root_run_id", "is", null)
      .in("status", ["certified", "certified_with_exceptions"]);
    if (caseId) query.contains("snapshot", JSON.stringify([{ caseId }]));

    const { data, error } = await query
      .order("certified_at", { ascending: false, nullsFirst: false })
      .order("id", { ascending: false })
      .range(offset, offset + pageSize - 1);

    if (error) return { certifications: {}, error };
    reviews.push(...data);
    if (data.length < pageSize) break;
  }

  return { certifications: indexCaseRunCertifications(reviews), error: null };
}
