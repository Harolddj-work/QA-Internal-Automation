import { createSupabaseAdminClient } from "@/infrastructure/supabase/admin";
import { sanitizeAuditMetadata } from "@/infrastructure/supabase/audit-metadata";
import { isValidUuid } from "@/infrastructure/supabase/api-auth-core";
import { requireApiAdminUser } from "@/infrastructure/supabase/require-api-user";

export const runtime = "nodejs";

export interface AdminAuditLogItem {
  id: string;
  actor_id: string | null;
  actor_email: string | null;
  actor_name: string | null;
  action: string;
  target_type: string | null;
  target_id: string | null;
  target_label: string;
  metadata: Record<string, unknown>;
  created_at: string;
}

function textValue(value: unknown): string | undefined {
  return typeof value === "string" ? value.trim() || undefined : undefined;
}

export async function GET(request: Request): Promise<Response> {
  const auth = await requireApiAdminUser();
  if (!auth.ok) {
    return auth.response;
  }

  try {
    const supabaseAdmin = createSupabaseAdminClient();
    const everyoneTemplates = new URL(request.url).searchParams.get("view") === "everyone-templates";
    const query = supabaseAdmin
      .from("audit_logs")
      .select("id, actor_id, action, target_type, target_id, metadata, created_at")
      .order("created_at", { ascending: false })
      .order("id", { ascending: false });
    if (everyoneTemplates) {
      query.eq("target_type", "qa_case_template")
        .in("action", ["qa.template_created", "qa.template_edited", "qa.template_retired"])
        .or("metadata->>scope.eq.team,metadata->>previousScope.eq.team");
    }
    const { data: logs, error } = await query.limit(everyoneTemplates ? 5 : 30);

    if (error) {
      return Response.json(
        { error: "Unable to load audit logs." },
        { status: 500, headers: { "Cache-Control": "private, no-store" } },
      );
    }

    const rows = (logs ?? []).map(row => ({ ...row, metadata: sanitizeAuditMetadata(row.metadata) }));
    const uniqueIds = (values: unknown[]) => [...new Set(values.filter(
      (id): id is string => typeof id === "string" && isValidUuid(id),
    ))];
    const targetIds = (type: string) => rows.filter(row => row.target_type === type).map(row => row.target_id);
    const profileIds = uniqueIds([
      ...rows.map(row => row.actor_id), ...targetIds("profile"),
      ...rows.filter(row => row.action === "qa.member_added" || row.action === "qa.member_removed")
        .map(row => row.metadata.userId),
    ]);
    const caseIds = uniqueIds(targetIds("qa_case"));
    const projectIds = uniqueIds([...targetIds("project"), ...rows.map(row => row.metadata.projectId)]);
    const runIds = uniqueIds(targetIds("execution_run"));
    const [profiles, cases, projects, runs] = await Promise.all([
      profileIds.length ? supabaseAdmin.from("profiles").select("id,email,display_name").in("id", profileIds) : null,
      caseIds.length ? supabaseAdmin.from("qa_cases").select("id,case_key").in("id", caseIds) : null,
      projectIds.length ? supabaseAdmin.from("projects").select("id,name").in("id", projectIds) : null,
      runIds.length ? supabaseAdmin.from("execution_runs").select("id,metadata").in("id", runIds) : null,
    ]);
    const people = new Map((profiles?.data ?? []).map(row => [row.id, row]));
    const caseKeys = new Map((cases?.data ?? []).map(row => [row.id, row.case_key]));
    const projectNames = new Map((projects?.data ?? []).map(row => [row.id, row.name]));
    const runNames = new Map((runs?.data ?? []).map(row => [row.id, textValue(row.metadata?.sourceFileName)]));

    const items: AdminAuditLogItem[] = rows.map(row => {
      const target = row.target_id ?? "";
      const actor = people.get(row.actor_id ?? "");
      const projectName = projectNames.get(row.target_type === "project" ? target : textValue(row.metadata.projectId) ?? "");
      const memberEvent = row.action === "qa.member_added" || row.action === "qa.member_removed";
      const person = people.get(memberEvent ? textValue(row.metadata.userId) ?? "" : target);
      const personName = textValue(person?.display_name) ?? textValue(person?.email);
      let targetLabel: string;
      switch (row.target_type) {
        case "qa_case":
          targetLabel = textValue(row.metadata.caseKey) ?? caseKeys.get(target) ?? "Test case (unavailable)";
          break;
        case "qa_case_template":
          targetLabel = textValue(row.metadata.templateName) ?? (row.metadata.scope === "personal" ? "Personal template" : "Template (unavailable)");
          break;
        case "project": {
          const personLabel = memberEvent ? personName ?? "Project member" : textValue(row.metadata.reviewerName);
          targetLabel = [personLabel, projectName].filter(Boolean).join(" · ") || "Project (unavailable)";
          break;
        }
        case "profile":
          targetLabel = textValue(row.metadata.email) ?? personName ?? "User (unavailable)";
          break;
        case "qa_review":
          targetLabel = projectName ? `${projectName} · QA review` : "QA review";
          break;
        case "execution_run":
          targetLabel = runNames.get(target) ?? (projectName ? `${projectName} · Test run` : "Test run");
          break;
        default:
          targetLabel = textValue(row.metadata.email) ?? textValue(row.metadata.reviewerName)
            ?? (row.target_type ? row.target_type.replaceAll("_", " ") : "—");
      }
      return { ...row, actor_email: actor?.email ?? null, actor_name: textValue(actor?.display_name) ?? null, target_label: targetLabel };
    });

    return Response.json(
      { logs: items },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch {
    return Response.json(
      { error: "Unable to load audit logs." },
      { status: 500, headers: { "Cache-Control": "private, no-store" } },
    );
  }
}
