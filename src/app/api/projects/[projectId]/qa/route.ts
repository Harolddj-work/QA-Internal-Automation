import { isValidUuid } from "@/lib/supabase/api-auth-core";
import { requireApiUser } from "@/lib/supabase/require-api-user";
import { isRecord, parseCaseContent, type LibraryCase } from "@/services/projects/qa-workflow";
import { prepareCaseWorkbook } from "@/services/projects/qa-case-import";
import { prepareLibraryCases } from "@/services/projects/qa-preparation";

export const runtime = "nodejs";
const privateHeaders = { "Cache-Control": "private, no-store" };
const problem = (error: string, status = 400) => Response.json({ error }, { status, headers: privateHeaders });

async function readImport(request: Request) {
  const form = await request.formData();
  const file = form.get("workbook");
  if (!(file instanceof File) || !file.name.toLowerCase().endsWith(".xlsx") || file.size < 1 || file.size > 4 * 1024 * 1024) {
    throw new Error("Choose a nonempty .xlsx workbook up to 4 MiB.");
  }
  const cases = prepareCaseWorkbook(await file.arrayBuffer(), file.name, file.size);
  if (!cases.length) throw new Error("No test cases with IDs and titles were found.");
  return cases;
}

export async function POST(request: Request, context: { params: Promise<{ projectId: string }> }) {
  const auth = await requireApiUser();
  if (!auth.ok) return auth.response;
  const { projectId } = await context.params;
  if (!isValidUuid(projectId)) return problem("Project not found.", 404);
  const { data: access, error: accessError } = await auth.supabase.rpc("qa_project_member", { project: projectId });
  if (accessError) return problem("Unable to verify project membership.", 500);
  if (!access) return problem("Project membership is required.", 403);
  try {
    let rpc: string;
    let args: Record<string, unknown> = { project: projectId };
    let credentialReviewCount = 0;
    if (request.headers.get("content-type")?.includes("multipart/form-data")) {
      rpc = "qa_import_cases";
      const imported = await readImport(request);
      credentialReviewCount = imported.filter(item => item.needsCredentialReview).length;
      args.imported = imported.map(({ key, content }) => ({ key, content }));
    } else {
      const body: unknown = await request.json();
      if (!isRecord(body)) return problem("Enter a valid request.");
      if (body.action === "prepare") {
        if (!Array.isArray(body.selected) || body.selected.length < 1 || body.selected.length > 500
          || !body.selected.every(id => typeof id === "string" && isValidUuid(id))) return problem("Select between 1 and 500 cases to prepare.");
        const selected = [...new Set(body.selected)] as string[];
        const batchSize = 100;
        const requests = Array.from({ length: Math.ceil(selected.length / batchSize) }, (_, offset) => auth.supabase.from("qa_case_library")
          .select("id,case_key,current_version,retired,content").eq("project_id", projectId).eq("retired", false)
          .in("id", selected.slice(offset * batchSize, (offset + 1) * batchSize)));
        const batches = await Promise.all(requests);
        if (batches.some(batch => batch.error)) return problem("Unable to load cases for preparation.", 500);
        const cases = new Map((batches.flatMap(batch => batch.data ?? []) as LibraryCase[]).map(item => [item.id, item]));
        const ordered = selected.flatMap(id => { const item = cases.get(id); return item ? [item] : []; });
        if (ordered.length !== selected.length) return problem("Some cases are unavailable. Refresh the case library and select them again.", 409);
        const preparation = await prepareLibraryCases(ordered);
        return Response.json({ preparation }, { headers: privateHeaders });
      }
      if (body.action === "save") {
        if (typeof body.key !== "string" || !body.key.trim() || body.key.trim().length > 150 || /[\r\n]/.test(body.key)) return problem("Enter a case ID of 1 to 150 characters.");
        if (body.id !== undefined && (typeof body.id !== "string" || !isValidUuid(body.id) || !Number.isSafeInteger(body.version))) return problem("Invalid case version.");
        rpc = "qa_save_case";
        args = { ...args, case_key: body.key.trim(), content: parseCaseContent(body.content), ...(body.id ? { target: body.id, expected_version: body.version } : {}) };
      } else if (body.action === "remove") {
        if (typeof body.id !== "string" || !isValidUuid(body.id)) return problem("Invalid case ID.");
        if (body.deleteDraft === true) return problem("Drafts can be retired to keep their case history.");
        rpc = "qa_remove_case";
        args = { ...args, target: body.id };
      } else if (body.action === "restore") {
        if (typeof body.id !== "string" || !isValidUuid(body.id)) return problem("Invalid case ID.");
        rpc = "qa_restore_case";
        args = { ...args, target: body.id };
      } else if (body.action === "run") {
        if (body.selected !== undefined && (!Array.isArray(body.selected) || body.selected.length < 1 || body.selected.length > 500 || !body.selected.every(id => typeof id === "string" && isValidUuid(id)))) return problem("Choose valid test cases.");
        if (body.previous !== undefined && (typeof body.previous !== "string" || !isValidUuid(body.previous))) return problem("Invalid previous run.");
        rpc = "qa_enqueue";
        args = { ...args, ...(body.selected ? { selected: [...new Set(body.selected as string[])] } : {}), ...(body.previous ? { previous: body.previous } : {}) };
      } else {
        return problem("Unsupported project action.");
      }
    }
    const { data, error } = await auth.supabase.rpc(rpc, args);
    if (error) {
      if (rpc === "qa_restore_case" && (error.code === "PGRST202" || error.code === "42883")) return problem("This database is missing Unretire. Apply 20261210000003_project_review.sql in the Supabase project used by the workbench.", 503);
      if (error.code === "23505") return problem("That case ID already exists in this project.", 409);
      if (error.code === "40001") return problem(error.message, 409);
      if (error.code === "22023") return problem(error.message);
      if (error.code === "42501") return problem("Project membership is required.", 403);
      return problem("Unable to save the project change.", 500);
    }
    return Response.json({ data, ...(rpc === "qa_import_cases" ? { credentialReviewCount } : {}) }, { headers: privateHeaders });
  } catch (error) {
    return problem(error instanceof Error ? error.message : "Unable to read the request.");
  }
}
