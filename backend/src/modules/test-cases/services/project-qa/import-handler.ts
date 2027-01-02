import { jsonOk } from "@/infrastructure/http/api-response";
import type { ExtractedCredential } from "@/infrastructure/security/qa-credentials";
import {
  linkVaultCredentialsToCase,
  storeVaultCredentials,
} from "@/infrastructure/security/qa-credential-vault";
import type { LibraryCase } from "@/shared/qa/qa-workflow";
import {
  diffExcelImportAgainstExisting,
  findCompleteImportSheet,
  prepareCaseWorkbookFromExcel,
  resolveExcelImportConflicts,
  type PreparedWorkbookImport,
} from "@/modules/test-cases/services/qa-case-import";
import {
  projectQaProblem,
  runProjectQaRpc,
  type ProjectQaContext,
} from "./shared";

const MAX_CASES_PER_IMPORT = 500;

async function readImport(
  request: Request,
): Promise<
  PreparedWorkbookImport & {
    fileName: string;
    completeSheet?: string;
    previewOnly: boolean;
    skipUnchanged: boolean;
  }
> {
  const form = await request.formData();
  const file = form.get("workbook");
  const rawSheetName = form.get("sheetName");
  const sheetName = typeof rawSheetName === "string" ? rawSheetName.trim() : undefined;
  const previewOnly = form.get("previewOnly") === "1" || form.get("previewOnly") === "true";
  const skipUnchanged = form.get("skipUnchanged") === "1" || form.get("skipUnchanged") === "true";

  if (
    !(file instanceof File)
    || !file.name.toLowerCase().endsWith(".xlsx")
    || file.size < 1
    || file.size > 10 * 1024 * 1024
  ) {
    throw new Error("Choose a nonempty .xlsx workbook up to 10 MiB.");
  }

  const result = await prepareCaseWorkbookFromExcel(
    await file.arrayBuffer(),
    file.name,
    file.size,
    { ...(sheetName ? { sheetName } : {}) },
  );

  if (!result.cases.length) {
    throw new Error(
      sheetName && sheetName !== "__all__"
        ? `No test case rows were recognized in worksheet "${sheetName}". Check the Test Steps and Expected Result columns.`
        : "No test case rows were recognized. Check the Test Steps and Expected Result columns.",
    );
  }

  if (result.cases.length > MAX_CASES_PER_IMPORT) {
    const completeSheet = !sheetName
      ? findCompleteImportSheet(result.cases, MAX_CASES_PER_IMPORT)
      : undefined;
    if (!completeSheet) {
      throw new Error(
        `The selected import contains ${result.cases.length} cases. Choose a worksheet with up to ${MAX_CASES_PER_IMPORT} cases.`,
      );
    }
    return {
      ...result,
      fileName: file.name,
      cases: result.cases.filter((item) => item.content.sourceSheet === completeSheet),
      sheetsProcessed: [completeSheet],
      completeSheet,
      previewOnly,
      skipUnchanged,
    };
  }

  return {
    fileName: file.name,
    ...result,
    previewOnly,
    skipUnchanged,
  };
}

export async function handleMultipartCaseImport(
  ctx: ProjectQaContext,
  request: Request,
): Promise<Response> {
  const { auth, projectId } = ctx;
  const parsed = await readImport(request);

  const { data: existingData, error: existingError } = await auth.supabase
    .from("qa_case_library")
    .select("id,case_key,current_version,retired,content")
    .eq("project_id", projectId);
  if (existingError) return projectQaProblem("Unable to check existing cases before import.", 500);

  const existingCases = (existingData ?? []) as LibraryCase[];
  const resolved = resolveExcelImportConflicts(parsed.cases, existingCases, parsed.fileName);
  const importDiff = diffExcelImportAgainstExisting(resolved.cases, existingCases);
  let credentialReviewCount = resolved.cases.filter((item) => item.needsCredentialReview).length;

  if (parsed.previewOnly) {
    return jsonOk({
      preview: true,
      sourceFile: parsed.fileName,
      sheetsProcessed: parsed.sheetsProcessed,
      separatedCount: resolved.separatedCount,
      generatedIdentityCount: resolved.cases.filter((item) => item.generatedIdentity).length,
      credentialReviewCount,
      ...(parsed.completeSheet ? { completeSheet: parsed.completeSheet } : {}),
      otherFilesDetected: resolved.otherFilesDetected,
      conversationConflicts: resolved.conversationConflicts,
      diff: importDiff,
    });
  }

  const unchangedKeySet = parsed.skipUnchanged
    ? new Set(importDiff.unchangedKeys.map((key) => key.trim().toLowerCase()))
    : new Set<string>();
  const casesToImport = parsed.skipUnchanged
    ? resolved.cases.filter((item) => !unchangedKeySet.has(item.key.trim().toLowerCase()))
    : resolved.cases;
  const skippedUnchangedCount = resolved.cases.length - casesToImport.length;

  if (casesToImport.length === 0) {
    return jsonOk({
      data: 0,
      credentialReviewCount: 0,
      importedCaseIds: [],
      sourceFile: parsed.fileName,
      sheetsProcessed: parsed.sheetsProcessed,
      separatedCount: resolved.separatedCount,
      generatedIdentityCount: 0,
      ...(parsed.completeSheet ? { completeSheet: parsed.completeSheet } : {}),
      otherFilesDetected: resolved.otherFilesDetected,
      conversationConflicts: resolved.conversationConflicts,
      skippedUnchangedCount,
      diff: importDiff,
    });
  }

  credentialReviewCount = casesToImport.filter((item) => item.needsCredentialReview).length;
  const allExtracted: ExtractedCredential[] = [];
  const tokensByKey = new Map<string, string[]>();
  for (const item of casesToImport) {
    const creds = item.extractedCredentials ?? [];
    if (creds.length > 0) {
      allExtracted.push(...creds);
      tokensByKey.set(item.key.trim().toLowerCase(), creds.map((c) => c.token));
    }
  }

  let newlyStoredTokens: string[] = [];
  let vaultedCredentialCount = 0;
  if (allExtracted.length > 0) {
    await storeVaultCredentials({
      projectId,
      userId: auth.user.id,
      credentials: allExtracted,
    });
    newlyStoredTokens = allExtracted.map((c) => c.token);
    vaultedCredentialCount = allExtracted.length;
  }

  const importedCaseKeys = [...new Set(casesToImport.map(({ key }) => key))];
  const rpcResult = await runProjectQaRpc(
    ctx,
    "qa_import_cases",
    {
      project: projectId,
      imported: casesToImport.map(({ key, content }) => ({ key, content })),
    },
    newlyStoredTokens,
  );
  if (!rpcResult.ok) return rpcResult.response;

  if (tokensByKey.size > 0) {
    const { data: savedCases } = await auth.supabase
      .from("qa_cases")
      .select("id,case_key")
      .eq("project_id", projectId);
    for (const row of savedCases ?? []) {
      const tokens = tokensByKey.get(String(row.case_key).trim().toLowerCase());
      if (tokens?.length) {
        await linkVaultCredentialsToCase(projectId, String(row.id), tokens).catch(() => undefined);
      }
    }
  }

  let importedCaseIds: string[] = [];
  if (importedCaseKeys.length) {
    const batchSize = 100;
    const saved = await Promise.allSettled(
      Array.from({ length: Math.ceil(importedCaseKeys.length / batchSize) }, (_, index) =>
        auth.supabase
          .from("qa_cases")
          .select("id")
          .eq("project_id", projectId)
          .eq("retired", false)
          .in("case_key", importedCaseKeys.slice(index * batchSize, (index + 1) * batchSize)),
      ),
    );
    if (saved.every((batch) => batch.status === "fulfilled" && !batch.value.error)) {
      importedCaseIds = saved.flatMap((batch) =>
        batch.status === "fulfilled" ? (batch.value.data ?? []).map((item) => item.id) : [],
      );
    }
  }

  return jsonOk({
    data: rpcResult.data,
    ...(vaultedCredentialCount > 0 ? { vaultedCredentialCount } : {}),
    credentialReviewCount,
    importedCaseIds,
    sourceFile: parsed.fileName,
    sheetsProcessed: parsed.sheetsProcessed,
    separatedCount: resolved.separatedCount,
    generatedIdentityCount: casesToImport.filter((item) => item.generatedIdentity).length,
    ...(parsed.completeSheet ? { completeSheet: parsed.completeSheet } : {}),
    otherFilesDetected: resolved.otherFilesDetected,
    conversationConflicts: resolved.conversationConflicts,
    ...(skippedUnchangedCount > 0 ? { skippedUnchangedCount } : {}),
    diff: importDiff,
  });
}
