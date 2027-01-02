import { jsonOk } from "@/infrastructure/http/api-response";
import { createSupabaseAdminClient } from "@/infrastructure/supabase/admin";
import { isValidUuid } from "@/infrastructure/supabase/api-auth-core";
import { collectVaultTokenIdsFromFields } from "@/infrastructure/security/qa-credentials";
import {
  extractCredentialsFromCaseContent,
  fetchDecryptedCredentials,
  linkVaultCredentialsToCase,
  storeVaultCredentials,
} from "@/infrastructure/security/qa-credential-vault";
import {
  isRecord,
  parseApiValidationConfig,
  parseCaseContent,
  type LibraryCase,
} from "@/shared/qa/qa-workflow";
import {
  projectQaProblem,
  runProjectQaRpc,
  type ProjectQaContext,
} from "./shared";

export async function handleRevealCredentials(
  ctx: ProjectQaContext,
  body: Record<string, unknown>,
): Promise<Response> {
  const { auth, projectId } = ctx;
  const tokenSet = new Set<string>();
  if (Array.isArray(body.tokens)) {
    for (const entry of body.tokens) {
      if (typeof entry === "string" && /^[a-f0-9]{12,36}$/i.test(entry.trim())) {
        tokenSet.add(entry.trim().toLowerCase());
      }
    }
  }
  if (typeof body.caseId === "string" && isValidUuid(body.caseId)) {
    const { data: versionRows, error: versionError } = await auth.supabase
      .from("qa_case_versions")
      .select("content")
      .eq("case_id", body.caseId);
    if (versionError) {
      return projectQaProblem("Unable to verify test case credentials.", 500);
    }
    for (const row of versionRows ?? []) {
      if (isRecord(row.content)) {
        for (const token of collectVaultTokenIdsFromFields(row.content)) {
          tokenSet.add(token);
        }
      }
    }
  }
  if (tokenSet.size === 0) return jsonOk({ credentials: {} });
  if (tokenSet.size > 200) {
    return projectQaProblem("Too many credential tokens requested at once.");
  }

  const decrypted = await fetchDecryptedCredentials(projectId, Array.from(tokenSet));
  const credentials: Record<string, { value: string; label: string }> = {};
  for (const [token, record] of decrypted) {
    credentials[token] = { value: record.value, label: record.label };
  }

  const admin = createSupabaseAdminClient();
  await admin
    .from("audit_logs")
    .insert({
      actor_id: auth.user.id,
      action: "qa.credentials_revealed",
      target_type:
        typeof body.caseId === "string" && isValidUuid(body.caseId) ? "qa_case" : "project",
      target_id:
        typeof body.caseId === "string" && isValidUuid(body.caseId) ? body.caseId : projectId,
      metadata: { projectId, count: decrypted.size },
    })
    .then(() => undefined, () => undefined);

  return jsonOk({ credentials });
}

export async function handleDeleteCase(
  ctx: ProjectQaContext,
  body: Record<string, unknown>,
): Promise<Response> {
  const { auth, projectId } = ctx;
  if (typeof body.id !== "string" || !isValidUuid(body.id)) {
    return projectQaProblem("Invalid case ID.");
  }
  if (typeof body.confirmName !== "string" || !body.confirmName.trim()) {
    return projectQaProblem("Type the exact test case name to confirm deletion.");
  }

  const { data: targetCase, error: lookupError } = await auth.supabase
    .from("qa_case_library")
    .select("id,case_key,content")
    .eq("project_id", projectId)
    .eq("id", body.id)
    .maybeSingle();
  if (lookupError) return projectQaProblem("Unable to verify the test case.", 500);
  if (!targetCase) return projectQaProblem("Test case not found.", 404);

  const content = isRecord(targetCase.content) ? targetCase.content : {};
  const title = typeof content.title === "string" ? content.title.trim() : "";
  const expectedName = title || targetCase.case_key.trim();
  if (body.confirmName.trim() !== expectedName) {
    return projectQaProblem(`Confirmation text does not match "${expectedName}".`);
  }

  const admin = createSupabaseAdminClient();
  const { error: clearClassError } = await admin
    .from("qa_failure_classifications")
    .delete()
    .eq("case_id", body.id);
  if (clearClassError) {
    return projectQaProblem("Unable to remove case failure classifications.", 500);
  }

  const { error: hardDeleteError } = await admin
    .from("qa_cases")
    .delete()
    .eq("id", body.id)
    .eq("project_id", projectId);
  if (hardDeleteError) {
    return projectQaProblem("Unable to permanently delete the test case.", 500);
  }

  await admin
    .from("audit_logs")
    .insert({
      actor_id: auth.user.id,
      action: "qa.case_deleted",
      target_type: "qa_case",
      target_id: body.id,
      metadata: { projectId, caseKey: targetCase.case_key },
    })
    .then(() => undefined, () => undefined);

  return jsonOk({ data: body.id, deleted: true });
}

export async function handleBulkUpdateApiValidation(
  ctx: ProjectQaContext,
  body: Record<string, unknown>,
): Promise<Response> {
  const { auth, projectId } = ctx;
  if (
    !Array.isArray(body.caseIds)
    || body.caseIds.length < 1
    || body.caseIds.length > 500
    || !body.caseIds.every((id) => typeof id === "string" && isValidUuid(id))
  ) {
    return projectQaProblem("Select between 1 and 500 test cases to update.");
  }

  const targetIds = [...new Set(body.caseIds as string[])];
  const nextApiValidation = parseApiValidationConfig(body.apiValidation);
  const preserveEnabledFlag = body.preserveEnabled === true;

  const { data: rows, error: loadErr } = await auth.supabase
    .from("qa_case_library")
    .select("id,case_key,current_version,retired,content")
    .eq("project_id", projectId)
    .eq("retired", false)
    .in("id", targetIds);
  if (loadErr) return projectQaProblem("Unable to load test cases for API validation update.", 500);

  const targetCases = (rows ?? []) as LibraryCase[];
  if (targetCases.length === 0) {
    return projectQaProblem("No matching active test cases found.", 404);
  }

  const admin = createSupabaseAdminClient();
  let updatedCount = 0;
  for (const item of targetCases) {
    const currentConfig = item.content.apiValidation;
    const mergedConfig = nextApiValidation
      ? {
          ...nextApiValidation,
          enabled: preserveEnabledFlag
            ? Boolean(currentConfig?.enabled)
            : nextApiValidation.enabled,
        }
      : undefined;
    const updatedContent = {
      ...item.content,
      ...(mergedConfig ? { apiValidation: mergedConfig } : {}),
    };
    if (!mergedConfig) delete updatedContent.apiValidation;

    const { error: saveErr } = await admin
      .from("qa_case_versions")
      .update({ content: updatedContent })
      .eq("case_id", item.id)
      .eq("version", item.current_version);
    if (saveErr) {
      return projectQaProblem("Unable to update API validation on one or more test cases.", 500);
    }
    updatedCount += 1;
  }

  return jsonOk({ updatedCount });
}

export async function handleSaveCase(
  ctx: ProjectQaContext,
  body: Record<string, unknown>,
): Promise<Response> {
  const { auth, projectId } = ctx;
  if (
    typeof body.key !== "string"
    || !body.key.trim()
    || body.key.trim().length > 150
    || /[\r\n]/.test(body.key)
  ) {
    return projectQaProblem("Enter a case ID of 1 to 150 characters.");
  }
  if (
    body.id !== undefined
    && (typeof body.id !== "string" || !isValidUuid(body.id) || !Number.isSafeInteger(body.version))
  ) {
    return projectQaProblem("Invalid case version.");
  }
  if (body.templateId !== undefined && (typeof body.templateId !== "string" || !isValidUuid(body.templateId))) {
    return projectQaProblem("Invalid source template.");
  }
  if (!isRecord(body.content)) {
    return projectQaProblem("Enter the test case details.");
  }

  const { sanitized, extracted } = extractCredentialsFromCaseContent(body.content);
  const parsedContent = parseCaseContent(sanitized);
  let newlyStoredTokens: string[] = [];
  let vaultedCredentialCount = 0;

  if (extracted.length > 0) {
    await storeVaultCredentials({
      projectId,
      caseId: typeof body.id === "string" ? body.id : null,
      userId: auth.user.id,
      credentials: extracted,
    });
    newlyStoredTokens = extracted.map((c) => c.token);
    vaultedCredentialCount = extracted.length;
  }

  const editingFromTemplate = body.id !== undefined && body.templateId !== undefined;
  const rpc = editingFromTemplate
    ? "qa_apply_template_to_case"
    : body.templateId
      ? "qa_save_case_from_template"
      : "qa_save_case";

  const rpcResult = await runProjectQaRpc(
    ctx,
    rpc,
    {
      project: projectId,
      case_key: body.key.trim(),
      content: parsedContent,
      ...(body.id ? { target: body.id, expected_version: body.version } : {}),
      ...(body.templateId ? { source_template: body.templateId } : {}),
    },
    newlyStoredTokens,
  );
  if (!rpcResult.ok) return rpcResult.response;

  if (typeof rpcResult.data === "string" && newlyStoredTokens.length > 0) {
    await linkVaultCredentialsToCase(projectId, rpcResult.data, newlyStoredTokens).catch(
      () => undefined,
    );
  }

  return jsonOk({
    data: rpcResult.data,
    ...(vaultedCredentialCount > 0 ? { vaultedCredentialCount } : {}),
  });
}

export async function handleRemoveCase(
  ctx: ProjectQaContext,
  body: Record<string, unknown>,
): Promise<Response> {
  if (typeof body.id !== "string" || !isValidUuid(body.id)) {
    return projectQaProblem("Invalid case ID.");
  }
  if (body.deleteDraft === true) {
    return projectQaProblem("Drafts can be retired to keep their case history.");
  }
  const rpcResult = await runProjectQaRpc(ctx, "qa_remove_case", {
    project: ctx.projectId,
    target: body.id,
  });
  if (!rpcResult.ok) return rpcResult.response;
  return jsonOk({ data: rpcResult.data });
}

export async function handleRetireCases(
  ctx: ProjectQaContext,
  body: Record<string, unknown>,
): Promise<Response> {
  if (
    !Array.isArray(body.selected)
    || !body.selected.length
    || !body.selected.every((id) => typeof id === "string" && isValidUuid(id))
  ) {
    return projectQaProblem("Choose valid test cases to retire.");
  }
  const rpcResult = await runProjectQaRpc(ctx, "qa_retire_cases", {
    project: ctx.projectId,
    targets: [...new Set(body.selected as string[])],
  });
  if (!rpcResult.ok) return rpcResult.response;
  return jsonOk({ retiredCount: rpcResult.data });
}

export async function handleRestoreCase(
  ctx: ProjectQaContext,
  body: Record<string, unknown>,
): Promise<Response> {
  if (typeof body.id !== "string" || !isValidUuid(body.id)) {
    return projectQaProblem("Invalid case ID.");
  }
  const rpcResult = await runProjectQaRpc(ctx, "qa_restore_case", {
    project: ctx.projectId,
    target: body.id,
  });
  if (!rpcResult.ok) return rpcResult.response;
  return jsonOk({ data: rpcResult.data });
}
