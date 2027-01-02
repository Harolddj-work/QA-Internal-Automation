import { jsonOk } from "@/infrastructure/http/api-response";
import { isValidUuid } from "@/infrastructure/supabase/api-auth-core";
import { redactSecretValuesInText } from "@/infrastructure/security/qa-credentials";
import { hydrateCaseContentsWithVault } from "@/infrastructure/security/qa-credential-vault";
import { getProjectQaPolicy } from "@/modules/projects/services/project-qa-policy";
import { prepareLibraryCases } from "@/modules/test-cases/services/qa-preparation";
import {
  detectCaseListAuthRequirements,
  detectWorkbookConnections,
} from "@/modules/connections/services/auth-requirements";
import { getBrowserAccountSessionStatus } from "@/modules/connections/services/browser-account-session";
import { getUserEmailConnection } from "@/modules/connections/services/email-connection-store";
import {
  getZendeskAccountSessionStatus,
  listZendeskAccountSessions,
  transferAgentSessionKey,
  validateZendeskAccountSession,
} from "@/modules/connections/services/zendesk-account-session";
import {
  browserAccountForAuthoringSource,
  resolveBrowserAuthoring,
} from "@qa/backend/contracts/conversion/utils/browser-authoring";
import {
  browserAccountForDynamicChannel,
  inferDynamicChannel,
} from "@qa/backend/contracts/conversion/utils/dynamic-workflow";
import {
  browserAccountProviders,
  type BrowserAccountProvider,
} from "@qa/backend/contracts/execution/browser-account-session";
import {
  applyProjectEnvironment,
  caseUsesEnvironmentVariables,
  type RunEnvironment,
} from "@qa/backend/contracts/qa/project-environment";
import { applySocialSetup } from "@qa/backend/contracts/qa/social-setup";
import type { LibraryCase } from "@/shared/qa/qa-workflow";
import {
  projectQaProblem,
  promoteReadyImportedDrafts,
  type ProjectQaContext,
} from "./shared";

export async function handlePrepareOrCheckAccounts(
  ctx: ProjectQaContext,
  body: Record<string, unknown>,
  environmentId: string | undefined,
): Promise<Response> {
  const { auth, projectId, signal } = ctx;

  if (
    !Array.isArray(body.selected)
    || body.selected.length < 1
    || body.selected.length > 500
    || !body.selected.every((id) => typeof id === "string" && isValidUuid(id))
  ) {
    return projectQaProblem("Select between 1 and 500 test cases.");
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
  if (batches.some((batch) => batch.error)) {
    return projectQaProblem("Unable to load cases for preparation.", 500);
  }

  const cases = new Map(
    (batches.flatMap((batch) => batch.data ?? []) as LibraryCase[]).map((item) => [item.id, item]),
  );
  const ordered = selected.flatMap((id) => {
    const item = cases.get(id);
    return item ? [item] : [];
  });
  if (ordered.length !== selected.length) {
    return projectQaProblem(
      "Some cases are unavailable. Refresh the case library and select them again.",
      409,
    );
  }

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
    const { data: envData, error: environmentError } = await auth.supabase.rpc(
      "qa_project_run_environment",
      { project: projectId, target: environmentId },
    );
    if (environmentError) {
      return projectQaProblem(
        environmentError.code === "22023"
          ? environmentError.message
          : "Unable to load the project environment.",
        environmentError.code === "22023" ? 400 : 500,
      );
    }
    environment = (envData as RunEnvironment | null) ?? null;
  } else if (
    ordered.some((item) => !item.content.skipReason?.trim() && caseUsesEnvironmentVariables(item.content))
  ) {
    return projectQaProblem(
      "Select a project environment before preparing cases that use environment variables (such as {{BASE_URL}}).",
    );
  }

  const preparing = body.action === "prepare";
  const missingLogins = new Map<string, string>();

  if (!preparing || body.checkAccounts === true || body.deterministicOnly === true) {
    const candidates = ordered.filter((item) => !item.content.skipReason?.trim());
    const contents = candidates.map((item) =>
      environment ? applyProjectEnvironment(item.content, environment) : applySocialSetup(item.content),
    );
    const required = new Set<BrowserAccountProvider>();
    const staffSites = new Set<string>();
    const staffRoles = new Set<string>();
    const loginCases = new Map<string, BrowserAccountProvider | "zendesk">();

    for (const [index, content] of contents.entries()) {
      const source = {
        channel: content.channel,
        testData: content.testData,
        testSteps: content.steps,
        expectedOutput: content.expected,
      };
      const login = preparing ? resolveBrowserAuthoring(source).sessionProvider : undefined;
      const provider =
        !preparing || body.checkAccounts === true ? browserAccountForAuthoringSource(source) : login;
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
        if (
          dynProvider
          && /\b(?:customer\s+sends?|send|post|comment|trigger|reply|csat)\b/i.test(
            `${content.steps}\n${content.expected}`,
          )
        ) {
          required.add(dynProvider);
        }
      }

      if (login) loginCases.set(candidates[index]!.id, login);
      const requirements = detectCaseListAuthRequirements([content]);
      if (requirements.requiresStrictBrowserSession) {
        if (requirements.zendeskStaffSubdomain) staffSites.add(requirements.zendeskStaffSubdomain);
        if (content.actorRole?.trim()) {
          staffRoles.add(content.actorRole.trim().replace(/\s+/g, " "));
        }
      }
    }

    const zendesk = detectCaseListAuthRequirements(contents);
    const needsStaffSession = Boolean(
      zendesk.zendeskStaffSubdomain && [...loginCases.values()].includes("zendesk"),
    );
    for (const role of staffRoles) {
      zendesk.apiCallSignals.push(`Role listed in the test cases: ${role}`);
    }

    if (staffSites.size > 1 && (!preparing || (body.checkAccounts === true && needsStaffSession))) {
      return projectQaProblem(
        `Run the Zendesk staff cases separately for each site: ${Array.from(staffSites).join(", ")}. Each run uses one saved Zendesk browser session.`,
      );
    }

    if (
      environment
      && (!preparing || (body.checkAccounts === true && needsStaffSession))
      && (zendesk.requiresStrictBrowserSession
        || ((zendesk.requiresZendeskOAuth || zendesk.requiresZendeskAccountLogin)
          && environment.auth_mode !== "zendesk_oauth"))
    ) {
      return projectQaProblem(
        "The selected environment does not reuse a saved Zendesk browser session. For Zendesk staff pages, clear the environment selection to use Zendesk Account Sign-In, or configure Browser login with explicit login steps. For API checks, configure Zendesk OAuth in the environment.",
      );
    }

    const accountSite =
      zendesk.zendeskStaffSubdomain ?? zendesk.zendeskApiSubdomain ?? connectedZendeskSite;
    const namedAliases = new Set<string>();
    for (const content of contents) {
      if (content.identity?.primary && content.identity.primary.trim().toLowerCase() !== "default") {
        namedAliases.add(content.identity.primary.trim().toLowerCase());
      }
      if (content.identity?.observer && content.identity.observer.trim().toLowerCase() !== "default") {
        namedAliases.add(content.identity.observer.trim().toLowerCase());
      }
    }

    const [statuses, savedAccount, accountValidation, transferAccount, namedIdentityChecks] =
      await Promise.all([
        Promise.all(
          Array.from(required, async (provider) => ({
            provider,
            ...(await getBrowserAccountSessionStatus(provider, auth.user.id)),
          })),
        ),
        preparing && needsStaffSession && !environment
          ? getZendeskAccountSessionStatus(auth.user.id)
          : null,
        !preparing && !environment && zendesk.requiresZendeskAccountLogin
          ? validateZendeskAccountSession(auth.user.id, { expectedSubdomain: accountSite })
          : null,
        !preparing && !environment && zendesk.requiresZendeskTransferAgent
          ? validateZendeskAccountSession(transferAgentSessionKey(auth.user.id), {
              expectedSubdomain: accountSite,
            })
          : null,
        !environment && namedAliases.size > 0
          ? Promise.all(
              Array.from(namedAliases, async (alias) => {
                const res = await validateZendeskAccountSession(auth.user.id, {
                  identityKey: alias,
                  expectedSubdomain: accountSite,
                });
                const ok =
                  (res.outcome === "valid"
                    || res.outcome === "unavailable"
                    || res.outcome === "permission_denied")
                  && Boolean(res.session)
                  && (!accountSite || res.session?.subdomain === accountSite);
                return { alias, ok, outcome: res.outcome, reason: res.reason ?? null };
              }),
            )
          : Promise.resolve([]),
      ]);

    const emailConnection = getUserEmailConnection(auth.user.id);
    const hasEmailConnection = Boolean(emailConnection);
    const workbookConnections = detectWorkbookConnections(contents);
    const requiresEmailConnection = workbookConnections.email_smtp.detected;
    const missingIdentities = namedIdentityChecks.filter((c) => !c.ok);
    const account = savedAccount?.signedIn ? savedAccount : accountValidation?.session ?? null;
    const hasZendeskAccount = Boolean(
      account
      && (!accountSite || account.subdomain === accountSite)
      && (preparing
        || accountValidation?.outcome === "valid"
        || accountValidation?.outcome === "unavailable"
        || accountValidation?.outcome === "permission_denied"),
    );
    const hasTransferAgent = Boolean(
      transferAccount?.session
      && (!accountSite || transferAccount.session.subdomain === accountSite)
      && (transferAccount.outcome === "valid"
        || transferAccount.outcome === "unavailable"
        || transferAccount.outcome === "permission_denied"),
    );
    const missing = statuses.filter((status) => !status.signedIn).map((status) => status.provider);

    if (!preparing) {
      return jsonOk({
        missing,
        zendesk,
        zendeskAccount: account,
        hasZendeskAccount,
        requiresTransferAgent: Boolean(zendesk.requiresZendeskTransferAgent),
        hasTransferAgent,
        hasEmailConnection,
        requiresEmailConnection,
        missingIdentities,
        ...(accountValidation
          ? {
              zendeskValidationOutcome: accountValidation.outcome,
              ...(accountValidation.reason
                ? { zendeskValidationReason: accountValidation.reason }
                : {}),
            }
          : {}),
      });
    }

    if (body.checkAccounts === true && (missing.length || (needsStaffSession && !hasZendeskAccount))) {
      return jsonOk({
        ...(needsStaffSession ? { zendeskAccount: account } : {}),
        signIn: {
          providers: missing,
          zendeskSite: needsStaffSession && !hasZendeskAccount ? accountSite : null,
        },
      });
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
    ? new Set(
        (await listZendeskAccountSessions(auth.user.id)).map(
          (s) => s.identityKey?.trim().toLowerCase() || "default",
        ),
      )
    : undefined;

  signal.throwIfAborted();
  const rawPreparation = await prepareLibraryCases(
    hydratedCases,
    projectId,
    environment ?? undefined,
    {
      ...(hasPolicy ? { projectPolicy: policyState.policy } : {}),
      ...(policyState.policyVersion ? { policyVersion: policyState.policyVersion } : {}),
      ...(policyState.policyHash ? { policyHash: policyState.policyHash } : {}),
      ...(typeof environmentId === "string" ? { environmentId } : {}),
      signal,
      ...(body.deterministicOnly === true ? { deterministicOnly: true } : {}),
      projectContextCases: allProjectCases,
      connectedZendeskSite,
      hasEmailConnection,
      ...(savedZendeskIdentities ? { connectedZendeskIdentities: savedZendeskIdentities } : {}),
    },
  );
  signal.throwIfAborted();

  const readyPreparedIds = new Set(
    rawPreparation
      .filter((entry) => entry.status === "READY" && !missingLogins.has(entry.id))
      .map((entry) => entry.id),
  );
  if (readyPreparedIds.size > 0) {
    await promoteReadyImportedDrafts(ordered.filter((item) => readyPreparedIds.has(item.id))).catch(
      () => undefined,
    );
  }

  const preparation = secretValues.length
    ? rawPreparation.map((entry) => ({
        ...entry,
        reasons: entry.reasons.map((r) => redactSecretValuesInText(r, secretValues)),
        ...(entry.browserQuestions
          ? {
              browserQuestions: entry.browserQuestions.map((question) => ({
                field: question.field,
                prompt: redactSecretValuesInText(question.prompt, secretValues),
                ...(question.sharedKey
                  ? { sharedKey: redactSecretValuesInText(question.sharedKey, secretValues) }
                  : {}),
              })),
            }
          : {}),
        ...(entry.actions
          ? { actions: entry.actions.map((a) => redactSecretValuesInText(a, secretValues)) }
          : {}),
        ...(entry.assertions
          ? { assertions: entry.assertions.map((a) => redactSecretValuesInText(a, secretValues)) }
          : {}),
      }))
    : rawPreparation;

  return jsonOk({
    preparation: preparation.map((entry) => {
      const reason = missingLogins.get(entry.id);
      return reason && entry.status === "READY"
        ? {
            ...entry,
            status: "NEEDS_CLARIFICATION",
            readiness: "needs_human_input",
            reasons: [reason],
          }
        : entry;
    }),
  });
}
