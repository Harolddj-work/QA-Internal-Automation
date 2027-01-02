import { isValidUuid } from "@/infrastructure/supabase/api-auth-core";
import { createSupabaseAdminClient } from "@/infrastructure/supabase/admin";
import { requireApiUser } from "@/infrastructure/supabase/require-api-user";
import { isRecord, parseApiValidationConfig, parseCaseContent, type LibraryCase } from "@/modules/reviews/services/qa-workflow";
import {
  diffExcelImportAgainstExisting,
  findCompleteImportSheet,
  prepareCaseWorkbookFromExcel,
  resolveExcelImportConflicts,
  type ExcelImportDiffSummary,
  type PreparedWorkbookImport,
} from "@/modules/test-cases/services/qa-case-import";
import {
  collectVaultTokenIdsFromFields,
  credentialReviewMarker,
  redactSecretValuesInText,
  type ExtractedCredential,
} from "@/infrastructure/security/qa-credentials";
import {
  extractCredentialsFromCaseContent,
  fetchDecryptedCredentials,
  hydrateCaseContentsWithVault,
  linkVaultCredentialsToCase,
  rollbackVaultCredentials,
  storeVaultCredentials,
} from "@/infrastructure/security/qa-credential-vault";
import { executeQaRunDirectly } from "@/modules/automation/services/qa-direct-runner";
import { isExecutionRunCancelled } from "@/modules/automation/services/run-cancellation";
import { getProjectQaPolicy } from "@/modules/projects/services/project-qa-policy";
import { applySocialSetup } from "../../../../../../apps/worker/src/qa/social-setup.js";
import { prepareLibraryCases } from "@/modules/test-cases/services/qa-preparation";
import { findMissingDynamicDependency, toDynamicProjectCase } from "@/modules/test-cases/services/dynamic-dependencies";
import { detectCaseListAuthRequirements, detectWorkbookConnections } from "@/modules/workbooks/services/auth-requirements";
import { getBrowserAccountSessionStatus, verifyBrowserAccountSessions } from "@/modules/workbooks/services/browser-account-session";
import { getUserEmailConnection } from "@/modules/workbooks/services/email-connection-store";
import {
  getZendeskAccountSessionStatus,
  listZendeskAccountSessions,
  transferAgentSessionKey,
  validateZendeskAccountSession,
} from "@/modules/workbooks/services/zendesk-account-session";
import { browserAccountForDynamicChannel, inferDynamicChannel } from "../../../../../../apps/worker/src/conversion/utils/dynamic-workflow.ts";
import type { DynamicProjectCase } from "../../../../../../apps/worker/src/conversion/utils/project-context.ts";
import { getZendeskOAuthSession, getZendeskOAuthSessionToken } from "@/modules/workbooks/services/zendesk-oauth-store";
import { applyProjectEnvironment, caseUsesEnvironmentVariables, type RunEnvironment } from "../../../../../../apps/worker/src/qa/project-environment.ts";
import { browserAccountForAuthoringSource, resolveBrowserAuthoring } from "../../../../../../apps/worker/src/conversion/utils/browser-authoring.ts";
import { parseTestData } from "../../../../../../apps/worker/src/conversion/utils/explicit.grammar.ts";
import { browserAccountProviders, type BrowserAccountProvider } from "../../../../../../apps/worker/src/execution/browser-account-session.ts";
import type { EffectiveRunConfigSnapshot, QaCaseSnapshot } from "../../../../../../apps/worker/src/qa/contracts.ts";

export const runtime = "nodejs";
export const maxDuration = 300;

const privateHeaders = { "Cache-Control": "private, no-store" };

function isPromotableImportedDraft(item: LibraryCase): boolean {
  if (!item.content.draft) return false;
  if (!item.content.sourceFile?.trim()) return false;
  if (!item.content.steps.trim() || !item.content.expected.trim()) return false;
  const fields = [
    item.content.title,
    item.content.precondition,
    item.content.testData,
    item.content.steps,
    item.content.expected,
    item.content.loginGroup ?? "",
    item.content.skipReason ?? "",
  ];
  return !fields.some((field) => field.includes(credentialReviewMarker));
}

async function promoteReadyImportedDrafts(cases: readonly LibraryCase[]): Promise<void> {
  const candidates = cases.filter(isPromotableImportedDraft);
  if (candidates.length === 0) return;
  const admin = createSupabaseAdminClient();
  await Promise.all(
    candidates.map(async (item) => {
      await admin
        .from("qa_case_versions")
        .update({ content: { ...item.content, draft: false } })
        .eq("case_id", item.id)
        .eq("version", item.current_version);
    }),
  );
}
const MAX_CASES_PER_IMPORT = 500;
const problem = (error: string, status = 400) => Response.json({ error }, { status, headers: privateHeaders });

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

  if (!(file instanceof File) || !file.name.toLowerCase().endsWith(".xlsx") || file.size < 1 || file.size > 10 * 1024 * 1024) {
    throw new Error("Choose a nonempty .xlsx workbook up to 10 MiB.");
  }
  const result = await prepareCaseWorkbookFromExcel(await file.arrayBuffer(), file.name, file.size, {
    ...(sheetName ? { sheetName } : {}),
  });
  if (!result.cases.length) {
    throw new Error(
      sheetName && sheetName !== "__all__"
        ? `No test case rows were recognized in worksheet "${sheetName}". Check the Test Steps and Expected Result columns.`
        : "No test case rows were recognized. Check the Test Steps and Expected Result columns.",
    );
  }

  if (result.cases.length > MAX_CASES_PER_IMPORT) {
    const completeSheet = !sheetName ? findCompleteImportSheet(result.cases, MAX_CASES_PER_IMPORT) : undefined;
    if (!completeSheet) {
      throw new Error(`The selected import contains ${result.cases.length} cases. Choose a worksheet with up to ${MAX_CASES_PER_IMPORT} cases.`);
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
    let vaultedCredentialCount = 0;
    let newlyStoredTokens: string[] = [];
    let importedCredentialTokensByKey: Map<string, string[]> | null = null;
    let importSummary: {
      sourceFile: string;
      sheetsProcessed: string[];
      separatedCount: number;
      generatedIdentityCount: number;
      completeSheet?: string;
      otherFilesDetected: string[];
      conversationConflicts: Array<{ key: string; resolution: string; reason: string }>;
      skippedUnchangedCount?: number;
      diff?: ExcelImportDiffSummary;
    } | null = null;
    let importedCaseKeys: string[] = [];
    let runOptions: {
      interactionId: string | null;
      allowedOrigins: string | null;
      zendeskOAuthKey: string | null;
      zendeskSubdomain: string | null;
      previousRunId: string | null;
      projectContextCases?: DynamicProjectCase[] | undefined;
    } | null = null;

    if (request.headers.get("content-type")?.includes("multipart/form-data")) {
      rpc = "qa_import_cases";
      const parsed = await readImport(request);

      // Load existing project cases to detect different Excel uploads and separate colliding IDs.
      const { data: existingData, error: existingError } = await auth.supabase
        .from("qa_case_library")
        .select("id,case_key,current_version,retired,content")
        .eq("project_id", projectId);
      if (existingError) return problem("Unable to check existing cases before import.", 500);

      const existingCases = (existingData ?? []) as LibraryCase[];
      const resolved = resolveExcelImportConflicts(
        parsed.cases,
        existingCases,
        parsed.fileName,
      );
      const importDiff = diffExcelImportAgainstExisting(resolved.cases, existingCases);
      credentialReviewCount = resolved.cases.filter((item) => item.needsCredentialReview).length;

      if (parsed.previewOnly) {
        return Response.json(
          {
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
          },
          { headers: privateHeaders },
        );
      }

      const unchangedKeySet = parsed.skipUnchanged
        ? new Set(importDiff.unchangedKeys.map((key) => key.trim().toLowerCase()))
        : new Set<string>();
      const casesToImport = parsed.skipUnchanged
        ? resolved.cases.filter((item) => !unchangedKeySet.has(item.key.trim().toLowerCase()))
        : resolved.cases;
      const skippedUnchangedCount = resolved.cases.length - casesToImport.length;

      if (casesToImport.length === 0) {
        return Response.json(
          {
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
          },
          { headers: privateHeaders },
        );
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
      if (allExtracted.length > 0) {
        await storeVaultCredentials({
          projectId,
          userId: auth.user.id,
          credentials: allExtracted,
        });
        newlyStoredTokens = allExtracted.map((c) => c.token);
        vaultedCredentialCount = allExtracted.length;
        importedCredentialTokensByKey = tokensByKey;
      }

      args.imported = casesToImport.map(({ key, content }) => ({ key, content }));
      importedCaseKeys = [...new Set(casesToImport.map(({ key }) => key))];
      importSummary = {
        sourceFile: parsed.fileName,
        sheetsProcessed: parsed.sheetsProcessed,
        separatedCount: resolved.separatedCount,
        generatedIdentityCount: casesToImport.filter((item) => item.generatedIdentity).length,
        ...(parsed.completeSheet ? { completeSheet: parsed.completeSheet } : {}),
        otherFilesDetected: resolved.otherFilesDetected,
        conversationConflicts: resolved.conversationConflicts,
        ...(skippedUnchangedCount > 0 ? { skippedUnchangedCount } : {}),
        diff: importDiff,
      };
    } else {
      const body: unknown = await request.json();
      if (!isRecord(body)) return problem("Enter a valid request.");
      const environmentId = body.environmentId;
      if (environmentId !== undefined && (typeof environmentId !== "string" || !isValidUuid(environmentId))) {
        return problem("Choose a valid project environment.");
      }

      if (body.action === "prepare" || body.action === "check_browser_accounts") {
        if (
          !Array.isArray(body.selected)
          || body.selected.length < 1
          || body.selected.length > 500
          || !body.selected.every((id) => typeof id === "string" && isValidUuid(id))
        ) {
          return problem("Select between 1 and 500 test cases.");
        }
        const selected = [...new Set(body.selected)] as string[];
        const batchSize = 100;
        const requests = Array.from({ length: Math.ceil(selected.length / batchSize) }, (_, offset) =>
          auth.supabase
            .from("qa_case_library")
            .select("id,case_key,current_version,retired,content")
            .eq("project_id", projectId)
            .eq("retired", false)
            .in("id", selected.slice(offset * batchSize, (offset + 1) * batchSize)),
        );
        const batches = await Promise.all(requests);
        if (batches.some((batch) => batch.error)) return problem("Unable to load cases for preparation.", 500);
        const cases = new Map(
          (batches.flatMap((batch) => batch.data ?? []) as LibraryCase[]).map((item) => [item.id, item]),
        );
        const ordered = selected.flatMap((id) => {
          const item = cases.get(id);
          return item ? [item] : [];
        });
        if (ordered.length !== selected.length) {
          return problem("Some cases are unavailable. Refresh the case library and select them again.", 409);
        }
        // Load all active cases in the project as read-only context for dynamic workflow resolution
        // (never executes or returns unselected cases).
        const { data: allLibraryRows } = await auth.supabase
          .from("qa_case_library")
          .select("id,case_key,current_version,retired,content")
          .eq("project_id", projectId)
          .eq("retired", false);
        const allProjectCases = ((allLibraryRows ?? []) as LibraryCase[]).length
          ? (allLibraryRows as LibraryCase[])
          : ordered;
        const savedZendeskStatus = !environmentId
          ? await getZendeskAccountSessionStatus(auth.user.id)
          : null;
        const connectedZendeskSite = savedZendeskStatus?.signedIn ? savedZendeskStatus.subdomain : null;
        let environment: RunEnvironment | null = null;
        if (environmentId) {
          const { data: envData, error: environmentError } = await auth.supabase.rpc("qa_project_run_environment", {
            project: projectId,
            target: environmentId,
          });
          if (environmentError) return problem(environmentError.code === "22023" ? environmentError.message : "Unable to load the project environment.", environmentError.code === "22023" ? 400 : 500);
          environment = (envData as RunEnvironment | null) ?? null;
        } else if (
          ordered.some((item) => !item.content.skipReason?.trim() && caseUsesEnvironmentVariables(item.content))
        ) {
          return problem("Select a project environment before preparing cases that use environment variables (such as {{BASE_URL}}).");
        }
        if (body.action === "check_browser_accounts") {
          const included = ordered.filter(item => !item.content.skipReason?.trim() && !item.content.draft);
          for (const item of included) {
            const links = parseTestData(item.content.testData).filter(entry => /^(?:instagram\s+send\s+case|zendesk\s+reply\s+case)$/i.test(entry.key));
            for (const link of links) {
              const matches = included.filter(candidate => candidate !== item && candidate.case_key.trim().toLowerCase() === link.value.trim().toLowerCase());
              if (matches.length !== 1) {
                const role = /^instagram/i.test(link.key) ? "Instagram sender" : "Zendesk reply case";
                return problem(`Select the linked ${role} "${link.value}" with "${item.case_key}" in the same run. It must succeed before the linked check can start.`);
              }
            }
          }
        }
        const preparing = body.action === "prepare";
        const missingLogins = new Map<string, string>();
        if (!preparing || body.checkAccounts === true || body.deterministicOnly === true) {
          const candidates = ordered.filter(item => !item.content.skipReason?.trim());
          const contents = candidates.map(item => environment ? applyProjectEnvironment(item.content, environment) : applySocialSetup(item.content));
          const required = new Set<BrowserAccountProvider>();
          const staffSites = new Set<string>();
          const staffRoles = new Set<string>();
          const loginCases = new Map<string, BrowserAccountProvider | "zendesk">();
          for (const [index, content] of contents.entries()) {
            const source = {
              channel: content.channel, testData: content.testData, testSteps: content.steps, expectedOutput: content.expected,
            };
            const login = preparing ? resolveBrowserAuthoring(source).sessionProvider : undefined;
            const provider = !preparing || body.checkAccounts === true ? browserAccountForAuthoringSource(source) : login;
            if (provider && provider !== "zendesk") required.add(provider);
            if (!preparing) {
              const dynChan = inferDynamicChannel({
                channel: content.channel,
                testScenario: content.title,
                preCondition: content.precondition,
                testSteps: content.steps,
                expectedOutput: content.expected,
                testData: content.testData,
                sourceSheet: content.sourceSheet,
              });
              const dynProvider = browserAccountForDynamicChannel(dynChan);
              if (dynProvider && /\b(?:customer\s+sends?|send|post|comment|trigger|reply|csat)\b/i.test(`${content.steps}\n${content.expected}`)) {
                required.add(dynProvider);
              }
            }
            if (login) loginCases.set(candidates[index]!.id, login);
            const requirements = detectCaseListAuthRequirements([content]);
            if (requirements.requiresStrictBrowserSession) {
              if (requirements.zendeskStaffSubdomain) staffSites.add(requirements.zendeskStaffSubdomain);
              if (content.actorRole?.trim()) staffRoles.add(content.actorRole.trim().replace(/\s+/g, " "));
            }
          }
          const zendesk = detectCaseListAuthRequirements(contents);
          const needsStaffSession = Boolean(zendesk.zendeskStaffSubdomain && [...loginCases.values()].includes("zendesk"));
          for (const role of staffRoles) zendesk.apiCallSignals.push(`Role listed in the test cases: ${role}`);
          if (staffSites.size > 1 && (!preparing || (body.checkAccounts === true && needsStaffSession))) {
            return problem(`Run the Zendesk staff cases separately for each site: ${Array.from(staffSites).join(", ")}. Each run uses one saved Zendesk browser session.`);
          }
          if (environment && (!preparing || (body.checkAccounts === true && needsStaffSession)) && (zendesk.requiresStrictBrowserSession || ((zendesk.requiresZendeskOAuth || zendesk.requiresZendeskAccountLogin) && environment.auth_mode !== "zendesk_oauth"))) {
            return problem("The selected environment does not reuse a saved Zendesk browser session. For Zendesk staff pages, clear the environment selection to use Zendesk Account Sign-In, or configure Browser login with explicit login steps. For API checks, configure Zendesk OAuth in the environment.");
          }
          const accountSite = zendesk.zendeskStaffSubdomain ?? zendesk.zendeskApiSubdomain ?? connectedZendeskSite;
          const namedAliases = new Set<string>();
          for (const content of contents) {
            if (content.identity?.primary && content.identity.primary.trim().toLowerCase() !== "default") namedAliases.add(content.identity.primary.trim().toLowerCase());
            if (content.identity?.observer && content.identity.observer.trim().toLowerCase() !== "default") namedAliases.add(content.identity.observer.trim().toLowerCase());
          }
          const [statuses, savedAccount, accountValidation, transferAccount, namedIdentityChecks] = await Promise.all([
            preparing
              ? Promise.all(Array.from(required, async provider => ({
                  provider,
                  outcome: (await getBrowserAccountSessionStatus(provider, auth.user.id)).signedIn
                    ? "valid" as const
                    : "reconnect" as const,
                })))
              : verifyBrowserAccountSessions(auth.user.id, required, request.signal),
            // Preparation only needs a saved session for the site. Run checks verify it live.
            preparing && needsStaffSession && !environment
              ? getZendeskAccountSessionStatus(auth.user.id)
              : null,
            !preparing && !environment && zendesk.requiresZendeskAccountLogin
              ? validateZendeskAccountSession(auth.user.id, { expectedSubdomain: accountSite, forceRefresh: true })
              : null,
            !preparing && !environment && zendesk.requiresZendeskTransferAgent
              ? validateZendeskAccountSession(transferAgentSessionKey(auth.user.id), { expectedSubdomain: accountSite })
              : null,
            !environment && namedAliases.size > 0
              ? Promise.all(Array.from(namedAliases, async alias => {
                  const res = await validateZendeskAccountSession(auth.user.id, { identityKey: alias, expectedSubdomain: accountSite });
                  const ok = (res.outcome === "valid" || res.outcome === "unavailable" || res.outcome === "permission_denied")
                    && Boolean(res.session) && (!accountSite || res.session?.subdomain === accountSite);
                  return { alias, ok, outcome: res.outcome, reason: res.reason ?? null };
                }))
              : Promise.resolve([]),
          ]);
          const emailConnection = getUserEmailConnection(auth.user.id);
          const hasEmailConnection = Boolean(emailConnection);
          const workbookConnections = detectWorkbookConnections(contents);
          const requiresEmailConnection = workbookConnections.email_smtp.detected;
          const missingIdentities = namedIdentityChecks.filter(c => !c.ok);
          const account = savedAccount?.signedIn ? savedAccount : accountValidation?.session ?? null;
          const hasZendeskAccount = Boolean(
            account
            && (!accountSite || account.subdomain === accountSite)
            && (preparing || accountValidation?.outcome === "valid"),
          );
          const hasTransferAgent = Boolean(
            transferAccount?.session
            && (!accountSite || transferAccount.session.subdomain === accountSite)
            && (transferAccount.outcome === "valid" || transferAccount.outcome === "unavailable" || transferAccount.outcome === "permission_denied"),
          );
          const missing = statuses.filter(status => status.outcome === "reconnect").map(status => status.provider);
          if (!preparing) {
            const unavailable = statuses.filter(status => status.outcome === "unavailable")
              .map(status => browserAccountProviders[status.provider].label);
            if (unavailable.length) {
              return problem(`Workbench couldn't verify the saved sign-in for ${unavailable.join(", ")}. Retry the run when the connection is available.`, 503);
            }
            if (accountValidation?.outcome === "unavailable" || accountValidation?.outcome === "permission_denied") {
              return problem(
                accountValidation.reason ?? "Workbench couldn't verify Zendesk Account Sign-In. Check the sandbox connection and try again.",
                accountValidation.outcome === "permission_denied" ? 403 : 503,
              );
            }
            return Response.json({
              missing, zendesk, zendeskAccount: account, hasZendeskAccount,
              requiresTransferAgent: Boolean(zendesk.requiresZendeskTransferAgent), hasTransferAgent,
              hasEmailConnection, requiresEmailConnection, missingIdentities,
              ...(accountValidation ? {
                  zendeskValidationOutcome: accountValidation.outcome,
                  ...(accountValidation.reason ? { zendeskValidationReason: accountValidation.reason } : {}),
                }
                : {}),
            }, { headers: privateHeaders });
          }
          if (body.checkAccounts === true && (missing.length || (needsStaffSession && !hasZendeskAccount))) {
            return Response.json({
              ...(needsStaffSession ? { zendeskAccount: account } : {}),
              signIn: { providers: missing, zendeskSite: needsStaffSession && !hasZendeskAccount ? accountSite : null },
            }, { headers: privateHeaders });
          }
          for (const [id, login] of loginCases) {
            if (login === "zendesk" ? needsStaffSession && !hasZendeskAccount : missing.includes(login)) {
              const label = login === "zendesk" ? "Zendesk" : browserAccountProviders[login].label;
              missingLogins.set(id, "Choose Prepare to sign in to " + label + " with the test account.");
            }
          }
        }
        const { items: hydratedCases, secretValues } = environment
          ? { items: ordered, secretValues: [] }
          : await hydrateCaseContentsWithVault(projectId, ordered);
        const policyState = await getProjectQaPolicy(auth.supabase, projectId);
        const hasPolicy = Object.keys(policyState.policy).length > 0;
        const hasEmailConnection = Boolean(getUserEmailConnection(auth.user.id));
        const savedZendeskIdentities = !environment
          ? new Set((await listZendeskAccountSessions(auth.user.id)).map(s => s.identityKey?.trim().toLowerCase() || "default"))
          : undefined;
        request.signal.throwIfAborted();
        const rawPreparation = await prepareLibraryCases(
          hydratedCases,
          projectId,
          environment ?? undefined,
          {
            ...(hasPolicy ? { projectPolicy: policyState.policy } : {}),
            ...(policyState.policyVersion ? { policyVersion: policyState.policyVersion } : {}),
            ...(policyState.policyHash ? { policyHash: policyState.policyHash } : {}),
            ...(typeof environmentId === "string" ? { environmentId } : {}),
            signal: request.signal,
            ...(body.deterministicOnly === true ? { deterministicOnly: true } : {}),
            projectContextCases: allProjectCases,
            connectedZendeskSite,
            hasEmailConnection,
            ...(savedZendeskIdentities ? { connectedZendeskIdentities: savedZendeskIdentities } : {}),
          },
        );
        request.signal.throwIfAborted();
        const readyPreparedIds = new Set(
          rawPreparation
            .filter((entry) => entry.status === "READY" && !missingLogins.has(entry.id))
            .map((entry) => entry.id),
        );
        if (readyPreparedIds.size > 0) {
          await promoteReadyImportedDrafts(ordered.filter((item) => readyPreparedIds.has(item.id))).catch(() => undefined);
        }
        const preparation = secretValues.length
          ? rawPreparation.map((entry) => ({
            ...entry,
            reasons: entry.reasons.map((r) => redactSecretValuesInText(r, secretValues)),
            ...(entry.browserQuestions ? {
              browserQuestions: entry.browserQuestions.map(question => ({
                field: question.field,
                prompt: redactSecretValuesInText(question.prompt, secretValues),
                ...(question.sharedKey ? { sharedKey: redactSecretValuesInText(question.sharedKey, secretValues) } : {}),
              })),
            } : {}),
            ...(entry.actions
              ? { actions: entry.actions.map((a) => redactSecretValuesInText(a, secretValues)) }
              : {}),
            ...(entry.assertions
              ? {
                assertions: entry.assertions.map((a) =>
                  redactSecretValuesInText(a, secretValues),
                ),
              }
              : {}),
          }))
          : rawPreparation;
        return Response.json({
          preparation: preparation.map(entry => {
            const reason = missingLogins.get(entry.id);
            return reason && entry.status === "READY"
              ? { ...entry, status: "NEEDS_CLARIFICATION", readiness: "needs_human_input", reasons: [reason] }
              : entry;
          })
        }, { headers: privateHeaders });
      }

      if (body.action === "reveal_credentials") {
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
            return problem("Unable to verify test case credentials.", 500);
          }
          for (const row of versionRows ?? []) {
            if (isRecord(row.content)) {
              for (const token of collectVaultTokenIdsFromFields(row.content)) {
                tokenSet.add(token);
              }
            }
          }
        }
        if (tokenSet.size === 0) {
          return Response.json({ credentials: {} }, { headers: privateHeaders });
        }
        if (tokenSet.size > 200) {
          return problem("Too many credential tokens requested at once.");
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
            target_type: typeof body.caseId === "string" && isValidUuid(body.caseId) ? "qa_case" : "project",
            target_id: typeof body.caseId === "string" && isValidUuid(body.caseId) ? body.caseId : projectId,
            metadata: { projectId, count: decrypted.size },
          })
          .then(() => undefined, () => undefined);
        return Response.json({ credentials }, { headers: privateHeaders });
      }

      if (body.action === "delete") {
        if (typeof body.id !== "string" || !isValidUuid(body.id)) {
          return problem("Invalid case ID.");
        }
        if (typeof body.confirmName !== "string" || !body.confirmName.trim()) {
          return problem("Type the exact test case name to confirm deletion.");
        }
        const { data: targetCase, error: lookupError } = await auth.supabase
          .from("qa_case_library")
          .select("id,case_key,content")
          .eq("project_id", projectId)
          .eq("id", body.id)
          .maybeSingle();
        if (lookupError) return problem("Unable to verify the test case.", 500);
        if (!targetCase) return problem("Test case not found.", 404);

        const content = isRecord(targetCase.content) ? targetCase.content : {};
        const title = typeof content.title === "string" ? content.title.trim() : "";
        const expectedName = title || targetCase.case_key.trim();
        if (body.confirmName.trim() !== expectedName) {
          return problem(`Confirmation text does not match "${expectedName}".`);
        }

        // Permanently delete using existing Supabase tables only (no custom DB RPCs/migrations).
        // Project membership and exact case-name confirmation have already been verified above.
        const admin = createSupabaseAdminClient();
        const { error: clearClassError } = await admin
          .from("qa_failure_classifications")
          .delete()
          .eq("case_id", body.id);
        if (clearClassError) {
          return problem("Unable to remove case failure classifications.", 500);
        }

        const { error: hardDeleteError } = await admin
          .from("qa_cases")
          .delete()
          .eq("id", body.id)
          .eq("project_id", projectId);
        if (hardDeleteError) {
          return problem("Unable to permanently delete the test case.", 500);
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
        return Response.json({ data: body.id, deleted: true }, { headers: privateHeaders });
      }

      if (body.action === "bulk_update_api_validation") {
        if (
          !Array.isArray(body.caseIds)
          || body.caseIds.length < 1
          || body.caseIds.length > 500
          || !body.caseIds.every((id) => typeof id === "string" && isValidUuid(id))
        ) {
          return problem("Select between 1 and 500 test cases to update.");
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
        if (loadErr) return problem("Unable to load test cases for API validation update.", 500);

        const targetCases = (rows ?? []) as LibraryCase[];
        if (targetCases.length === 0) {
          return problem("No matching active test cases found.", 404);
        }

        // Update apiValidation in place on the current version row without incrementing
        // current_version or creating a new version history entry (project membership
        // has already been verified above via qa_project_member).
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
          if (!mergedConfig) {
            delete updatedContent.apiValidation;
          }
          const { error: saveErr } = await admin
            .from("qa_case_versions")
            .update({ content: updatedContent })
            .eq("case_id", item.id)
            .eq("version", item.current_version);
          if (saveErr) {
            return problem("Unable to update API validation on one or more test cases.", 500);
          }
          updatedCount += 1;
        }
        return Response.json({ updatedCount }, { headers: privateHeaders });
      }

      if (body.action === "save") {
        if (typeof body.key !== "string" || !body.key.trim() || body.key.trim().length > 150 || /[\r\n]/.test(body.key)) {
          return problem("Enter a case ID of 1 to 150 characters.");
        }
        if (body.id !== undefined && (typeof body.id !== "string" || !isValidUuid(body.id) || !Number.isSafeInteger(body.version))) {
          return problem("Invalid case version.");
        }
        if (body.templateId !== undefined && (typeof body.templateId !== "string" || !isValidUuid(body.templateId))) {
          return problem("Invalid source template.");
        }
        if (!isRecord(body.content)) {
          return problem("Enter the test case details.");
        }
        const { sanitized, extracted } = extractCredentialsFromCaseContent(body.content);
        const parsedContent = parseCaseContent(sanitized);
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
        rpc = editingFromTemplate ? "qa_apply_template_to_case"
          : body.templateId ? "qa_save_case_from_template" : "qa_save_case";
        args = {
          ...args,
          case_key: body.key.trim(),
          content: parsedContent,
          ...(body.id ? { target: body.id, expected_version: body.version } : {}),
          ...(body.templateId ? { source_template: body.templateId } : {}),
        };
      } else if (body.action === "remove") {
        if (typeof body.id !== "string" || !isValidUuid(body.id)) return problem("Invalid case ID.");
        if (body.deleteDraft === true) return problem("Drafts can be retired to keep their case history.");
        rpc = "qa_remove_case";
        args = { ...args, target: body.id };
      } else if (body.action === "retire_cases") {
        if (!Array.isArray(body.selected) || !body.selected.length ||
          !body.selected.every((id) => typeof id === "string" && isValidUuid(id))) {
          return problem("Choose valid test cases to retire.");
        }
        rpc = "qa_retire_cases";
        args = { ...args, targets: [...new Set(body.selected as string[])] };
      } else if (body.action === "restore") {
        if (typeof body.id !== "string" || !isValidUuid(body.id)) return problem("Invalid case ID.");
        rpc = "qa_restore_case";
        args = { ...args, target: body.id };
      } else if (body.action === "run") {
        if (
          body.selected !== undefined
          && (
            !Array.isArray(body.selected)
            || body.selected.length < 1
            || body.selected.length > 500
            || !body.selected.every((id) => typeof id === "string" && isValidUuid(id))
          )
        ) {
          return problem("Choose valid test cases.");
        }
        if (body.previous !== undefined && (typeof body.previous !== "string" || !isValidUuid(body.previous))) {
          return problem("Invalid previous run.");
        }

        let interactionId: string | null = null;
        if (typeof body.interactionId === "string" && body.interactionId.trim()) {
          if (!isValidUuid(body.interactionId.trim())) {
            return problem("Invalid automation interaction identifier.");
          }
          interactionId = body.interactionId.trim();
        }

        let zendeskOAuthKey =
          typeof body.zendeskOAuthKey === "string" && body.zendeskOAuthKey.trim()
            ? body.zendeskOAuthKey.trim()
            : null;
        let zendeskSubdomain =
          typeof body.zendeskSubdomain === "string" && body.zendeskSubdomain.trim()
            ? body.zendeskSubdomain.trim().toLowerCase()
            : null;
        if (
          !zendeskOAuthKey
          && typeof body.zendeskOAuthSessionId === "string"
          && body.zendeskOAuthSessionId.trim()
        ) {
          const sessionId = body.zendeskOAuthSessionId.trim();
          if (!isValidUuid(sessionId)) {
            return problem("Invalid Zendesk OAuth session identifier.");
          }
          const oauthSession = getZendeskOAuthSession(sessionId, auth.user.id);
          if (oauthSession) {
            zendeskOAuthKey = oauthSession.accessToken;
            if (!zendeskSubdomain) {
              zendeskSubdomain = oauthSession.subdomain;
            }
          } else if (body.requiresOAuthStrictly === true) {
            return problem("Your Zendesk OAuth session expired. Please reconnect and retry.", 401);
          }
        }

        const allowedOrigins =
          typeof body.allowedOrigins === "string" && body.allowedOrigins.trim()
            ? body.allowedOrigins.trim()
            : null;

        // Enforce strict dependency guard (never silently auto-run unselected upstream cases)
        // and build read-only project context for dynamic workflows.
        let projectContextCases: DynamicProjectCase[] | undefined;
        const { data: activeRows } = await auth.supabase
          .from("qa_case_library")
          .select("id,case_key,current_version,retired,content")
          .eq("project_id", projectId)
          .eq("retired", false);
        const allActiveCases = (activeRows ?? []) as LibraryCase[];
        if (allActiveCases.length > 0) {
          const envIdStr = typeof environmentId === "string" ? environmentId : undefined;
          projectContextCases = allActiveCases.map((item) => toDynamicProjectCase(item, envIdStr));
          if (Array.isArray(body.selected) && body.selected.length > 0) {
            const selectedSet = new Set(body.selected as string[]);
            const selectedLibraryCases = allActiveCases.filter((item) => selectedSet.has(item.id));
            const savedStatus = !envIdStr ? await getZendeskAccountSessionStatus(auth.user.id) : null;
            const connectedSite = zendeskSubdomain || (savedStatus?.signedIn ? savedStatus.subdomain : null);
            const missingDep = findMissingDynamicDependency(
              selectedLibraryCases,
              allActiveCases,
              envIdStr,
              connectedSite,
            );
            if (missingDep) {
              return problem(missingDep.message, 400);
            }
            // Promote imported rows that were only marked draft because Pre-Condition was blank
            // before calling qa_enqueue (which rejects content @> '{"draft":true}').
            await promoteReadyImportedDrafts(selectedLibraryCases);
          } else {
            await promoteReadyImportedDrafts(allActiveCases);
          }
        }

        rpc = "qa_enqueue";
        args = {
          ...args,
          ...(body.selected ? { selected: [...new Set(body.selected as string[])] } : {}),
          ...(body.previous ? { previous: body.previous } : {}),
          ...(environmentId ? { target_environment: environmentId } : {}),
        };
        runOptions = {
          interactionId,
          allowedOrigins,
          zendeskOAuthKey,
          zendeskSubdomain,
          previousRunId: typeof body.previous === "string" ? body.previous : null,
          projectContextCases,
        };
      } else {
        return problem("Unsupported project action.");
      }
    }

    const { data, error } = await auth.supabase.rpc(rpc, args);
    if (error) {
      if (newlyStoredTokens.length > 0) {
        await rollbackVaultCredentials(projectId, newlyStoredTokens).catch(() => undefined);
      }
      if (rpc === "qa_restore_case" && (error.code === "PGRST202" || error.code === "42883")) {
        return problem("This database is missing Unretire. Apply 20261210000003_project_review.sql in the Supabase project used by the workbench.", 503);
      }
      if (rpc === "qa_retire_cases" && (error.code === "PGRST202" || error.code === "42883")) {
        return problem("Apply the bulk case retirement migration before retiring multiple cases.", 503);
      }
      if (rpc === "qa_apply_template_to_case" && (error.code === "PGRST202" || error.code === "42883")) {
        return problem("Apply Supabase migration 20261217000001_apply_templates_to_existing_cases.sql before applying a template to an existing case.", 503);
      }
      if (rpc === "qa_save_case_from_template" && (error.code === "PGRST202" || error.code === "42883")) {
        return problem("Apply the template activity migration before saving cases from a template.", 503);
      }
      if (
        rpc === "qa_enqueue"
        && !args.target_environment
        && !args.previous
        && error.code === "22023"
        && /Select a project environment before preparing or running cases\./i.test(error.message)
      ) {
        return problem("Apply Supabase migration 20261221000001_optional_environment_when_no_variables.sql to run cases without an environment on projects that have environments configured.", 503);
      }
      if (error.code === "23505") return problem("That case ID already exists in this project.", 409);
      if (error.code === "40001") return problem(error.message, 409);
      if (error.code === "22023") return problem(error.message);
      if (error.code === "42501") return problem("Project membership is required.", 403);
      return problem("Unable to save the project change.", 500);
    }

    // Link newly stored encrypted credentials to their committed case_id(s) for CASCADE cleanup.
    if ((rpc === "qa_save_case" || rpc === "qa_save_case_from_template" || rpc === "qa_apply_template_to_case") && typeof data === "string" && newlyStoredTokens.length > 0) {
      await linkVaultCredentialsToCase(projectId, data, newlyStoredTokens).catch(() => undefined);
    } else if (
      rpc === "qa_import_cases"
      && importedCredentialTokensByKey
      && importedCredentialTokensByKey.size > 0
    ) {
      const { data: savedCases } = await auth.supabase
        .from("qa_cases")
        .select("id,case_key")
        .eq("project_id", projectId);
      for (const row of savedCases ?? []) {
        const tokens = importedCredentialTokensByKey.get(String(row.case_key).trim().toLowerCase());
        if (tokens?.length) {
          await linkVaultCredentialsToCase(projectId, String(row.id), tokens).catch(() => undefined);
        }
      }
    }

    if (rpc === "qa_enqueue" && typeof data === "string" && runOptions) {
      // On retry runs, copy frozen AUTO-1B effectiveConfigSnapshot entries from the parent run's
      // qa_jobs.selection (matching caseId + version) so retries execute the exact original config.
      if (runOptions.previousRunId) {
        try {
          const admin = createSupabaseAdminClient();
          const [{ data: parentJob }, { data: retryJob }] = await Promise.all([
            admin.from("qa_jobs").select("selection").eq("run_id", runOptions.previousRunId).maybeSingle(),
            admin.from("qa_jobs").select("selection").eq("run_id", data).maybeSingle(),
          ]);
          if (Array.isArray(parentJob?.selection) && Array.isArray(retryJob?.selection)) {
            const parentSnapshots = new Map<string, EffectiveRunConfigSnapshot>();
            for (const entry of parentJob.selection as QaCaseSnapshot[]) {
              if (entry?.caseId && entry.effectiveConfigSnapshot) {
                parentSnapshots.set(`${entry.caseId}:${entry.version}`, entry.effectiveConfigSnapshot);
              }
            }
            if (parentSnapshots.size > 0) {
              let copiedAny = false;
              const nextSelection = (retryJob.selection as QaCaseSnapshot[]).map((entry) => {
                if (!entry || entry.effectiveConfigSnapshot) return entry;
                const frozen = parentSnapshots.get(`${entry.caseId}:${entry.version}`);
                if (!frozen) return entry;
                copiedAny = true;
                return { ...entry, effectiveConfigSnapshot: frozen };
              });
              if (copiedAny) {
                await admin.from("qa_jobs").update({ selection: nextSelection }).eq("run_id", data);
              }
            }
          }
        } catch {
          // Safe best-effort: legacy pre-AUTO-1B parent runs without snapshots still retry cleanly.
        }
      }

      const run = await executeQaRunDirectly({
        runId: data,
        projectId,
        userId: auth.user.id,
        interactionId: runOptions.interactionId,
        allowedOrigins: runOptions.allowedOrigins,
        zendeskOAuthKey: runOptions.zendeskOAuthKey,
        zendeskSubdomain: runOptions.zendeskSubdomain,
        projectContextCases: runOptions.projectContextCases,
      });
      const cancelled = !run && await isExecutionRunCancelled(auth.supabase, data);
      return Response.json({ data, ...(run ? { run } : {}), ...(cancelled ? { status: "CANCELLED" } : {}) }, { headers: privateHeaders });
    }

    if (rpc === "qa_retire_cases") {
      return Response.json({ retiredCount: data }, { headers: privateHeaders });
    }

    let importedCaseIds: string[] = [];
    if (rpc === "qa_import_cases" && importedCaseKeys.length) {
      const batchSize = 100;
      const saved = await Promise.allSettled(Array.from({ length: Math.ceil(importedCaseKeys.length / batchSize) }, (_, index) =>
        auth.supabase.from("qa_cases").select("id")
          .eq("project_id", projectId)
          .eq("retired", false)
          .in("case_key", importedCaseKeys.slice(index * batchSize, (index + 1) * batchSize)),
      ));
      if (saved.every(batch => batch.status === "fulfilled" && !batch.value.error)) {
        importedCaseIds = saved.flatMap(batch => batch.status === "fulfilled" ? (batch.value.data ?? []).map(item => item.id) : []);
      }
    }

    return Response.json(
      {
        data,
        ...(vaultedCredentialCount > 0 ? { vaultedCredentialCount } : {}),
        ...(rpc === "qa_import_cases"
          ? { credentialReviewCount, importedCaseIds, ...(importSummary ?? {}) }
          : {}),
      },
      { headers: privateHeaders },
    );
  } catch (error) {
    if (request.signal.aborted) return new Response(null, { status: 499 });
    return problem(error instanceof Error ? error.message : "Unable to read the request.");
  }
}
