import type { QaCaseContent } from "./contracts.ts";
import {
  applySocialSetup,
  buildSocialUpdates,
  singleSocialSetupSchema,
  socialPlan,
  withSocialSetup,
  type SocialSetup,
  type SocialSetupRequest,
} from "./social-setup.js";
import { isBrowserAuthoringUrl } from "../conversion/utils/browser-authoring.js";
import {
  dynamicChannelLabel,
  inferDynamicChannel,
  type DynamicChannel,
} from "../conversion/utils/dynamic-workflow.js";
import { synthesizeDynamicWorkflowDeterministically } from "../conversion/utils/dynamic-synthesizer.js";
import {
  buildProjectDynamicContext,
  extractReferencedCaseId,
  isInstagramDmOrProfileUrl,
  isInstagramPostUrl,
  isLikelyCreatorCase,
  resolveRootSourceCase,
  type DynamicProjectCase,
} from "../conversion/utils/project-context.js";
import { zendeskOrigin } from "../conversion/utils/social-authoring.js";
import { facebookMessagesUrl, facebookMessengerThreadId } from "../execution/browser-account-session.js";
import { facebookPageKey, facebookPost } from "../execution/facebook-page.js";

export interface SharedSetupCaseLike {
  id: string;
  case_key: string;
  retired?: boolean | undefined;
  content: QaCaseContent;
}

export interface SharedSetupRow<T extends SharedSetupCaseLike = SharedSetupCaseLike> {
  item: T;
  channel: DynamicChannel;
  channelLabel: string;
  isCreator: boolean;
  needsDestination: "url" | "recipient" | null;
  isFollowUp: boolean;
  usesZendesk: boolean;
  currentUrl?: string | undefined;
  currentRecipient?: string | undefined;
  currentZendeskUrl?: string | undefined;
  currentSourceCase?: string | undefined;
  lockedUrl: boolean;
  lockedRecipient: boolean;
  lockedZendeskUrl: boolean;
  lockedSource: boolean;
  legacySocialPlan?: NonNullable<ReturnType<typeof socialPlan>> | undefined;
}

export interface SharedSetupRequest {
  zendeskUrl: string;
  channelDestinations: Partial<Record<DynamicChannel, string>>;
  emailRecipient: string;
  messages: Record<string, string>;
  sources: Record<string, string>;
  overrides: Record<string, { url?: string; recipient?: string; zendeskUrl?: string }>;
}

const EMAIL_ADDRESS_RE = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

function toDynamicCase(item: SharedSetupCaseLike, content: QaCaseContent): DynamicProjectCase {
  return {
    testCaseId: item.case_key,
    channel: content.channel?.trim() || null,
    testScenario: content.title || null,
    preCondition: content.precondition || null,
    testData: content.testData || null,
    testSteps: content.steps || null,
    expectedOutput: content.expected || null,
    ...(content.sourceSheet?.trim() ? { sourceSheet: content.sourceSheet.trim() } : {}),
    ...(content.sourceFile?.trim() ? { sourceFile: content.sourceFile.trim() } : {}),
  };
}

function extractExplicitUrl(testData: string): string | undefined {
  const match = testData.match(/^\s*(?:customer\s+url|url)\s*:\s*([^\r\n]+)/im)?.[1]?.trim();
  if (!match || !isBrowserAuthoringUrl(match) || zendeskOrigin(match)) return undefined;
  return match;
}

function extractExplicitRecipient(testData: string): string | undefined {
  const match = testData.match(/^\s*(?:recipient|to)\s*:\s*([^\r\n]+)/im)?.[1]?.trim();
  return match && EMAIL_ADDRESS_RE.test(match) ? match : undefined;
}

function extractExplicitZendesk(testData: string): string | undefined {
  const match = testData.match(/^\s*zendesk\s+(?:url|subdomain|search)\s*:\s*([^\r\n]+)/im)?.[1]?.trim();
  if (!match) return undefined;
  return zendeskOrigin(match) ?? match;
}

function extractExplicitSourceCase(testData: string): string | undefined {
  return testData.match(/^\s*(?:ticket\s+source\s+case|social\s+source\s+case|submission\s+case)\s*:\s*([^\r\n]+)/im)?.[1]?.trim() || undefined;
}

export function channelDestinationMeta(channel: DynamicChannel): {
  label: string;
  placeholder: string;
  hint?: string;
  inputType: "url" | "email";
} {
  switch (channel) {
    case "facebook_post":
      return {
        label: "Facebook post permalink",
        placeholder: "https://www.facebook.com/…/posts/…",
        hint: "Open the post’s timestamp and copy the URL from the address bar. Workbench comments on that post.",
        inputType: "url",
      };
    case "facebook_messenger":
      return {
        label: "Facebook Messenger conversation URL",
        placeholder: "https://www.facebook.com/messages/t/…",
        hint: "Open the test Messenger thread and paste its direct conversation URL.",
        inputType: "url",
      };
    case "instagram_dm":
      return {
        label: "Instagram DM destination URL",
        placeholder: "https://www.instagram.com/direct/t/… or https://www.instagram.com/…",
        hint: "Paste the Instagram direct thread URL or the test Instagram account profile URL.",
        inputType: "url",
      };
    case "instagram_comment":
      return {
        label: "Instagram post URL",
        placeholder: "https://www.instagram.com/p/…",
        hint: "Paste the direct URL of the Instagram post or reel to comment on.",
        inputType: "url",
      };
    case "email":
      return {
        label: "Email test recipient",
        placeholder: "support-test@example.com",
        hint: "The inbox address that creates tickets in Zendesk for email tests.",
        inputType: "email",
      };
    case "web_form":
      return {
        label: "Web Form URL",
        placeholder: "https://…/requests/new",
        hint: "The web form page URL submitted during testing.",
        inputType: "url",
      };
    case "web_chat":
      return {
        label: "Web Chat URL",
        placeholder: "https://…",
        hint: "The page URL hosting the web chat widget.",
        inputType: "url",
      };
    default:
      return {
        label: `${dynamicChannelLabel(channel)} destination URL`,
        placeholder: "https://…",
        inputType: "url",
      };
  }
}

export function validateChannelDestination(channel: DynamicChannel, raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (channel === "email") {
    if (!EMAIL_ADDRESS_RE.test(trimmed)) {
      throw new Error("Enter a valid recipient email address.");
    }
    return trimmed;
  }
  if (channel === "facebook_post") {
    if (!facebookPost(trimmed)) {
      throw new Error("Paste a direct Facebook post permalink.");
    }
    return trimmed;
  }
  if (channel === "facebook_messenger") {
    const normalized = facebookMessagesUrl(trimmed);
    if (!facebookMessengerThreadId(normalized)) {
      throw new Error("Enter a direct Messenger conversation URL.");
    }
    return normalized;
  }
  if (channel === "instagram_dm") {
    if (!isInstagramDmOrProfileUrl(trimmed)) {
      throw new Error("Enter an Instagram direct thread URL (https://www.instagram.com/direct/t/…) or account profile URL (https://www.instagram.com/<account>/).");
    }
    return trimmed;
  }
  if (channel === "instagram_comment") {
    if (!isInstagramPostUrl(trimmed)) {
      throw new Error("Enter a direct Instagram post or reel URL (https://www.instagram.com/p/…).");
    }
    return trimmed;
  }
  if (!isBrowserAuthoringUrl(trimmed)) {
    throw new Error(`Enter a full HTTP or HTTPS URL for ${dynamicChannelLabel(channel)}.`);
  }
  return trimmed;
}

export function collectSharedSetupRows<T extends SharedSetupCaseLike>(
  cases: readonly T[],
  environmentId?: string,
  connectedZendeskSite?: string | null,
): SharedSetupRow<T>[] {
  const scope = environmentId || "default";
  const eligible = cases.filter(item => !item.retired && !item.content.skipReason && !item.content.conversation);
  const dynamicCases = eligible.map(item => toDynamicCase(item, applySocialSetup(item.content, environmentId)));
  const projectContext = buildProjectDynamicContext(dynamicCases, connectedZendeskSite);

  const rows: SharedSetupRow<T>[] = [];
  for (const item of eligible) {
    const rawData = item.content.testData ?? "";
    const effective = applySocialSetup(item.content, environmentId);
    const savedSetup = item.content.socialSetup?.[scope];
    const legacy = socialPlan(item.content, environmentId);
    const dynCase = toDynamicCase(item, effective);
    const channel: DynamicChannel = legacy
      ? (legacy.platform === "Facebook Post" ? "facebook_post" : "facebook_messenger")
      : inferDynamicChannel(dynCase);
    const draft = legacy ? undefined : synthesizeDynamicWorkflowDeterministically(dynCase, projectContext);
    const isCreator = legacy
      ? legacy.operation !== "Find social ticket"
      : isLikelyCreatorCase(dynCase);

    const needsUrlFromDraft = Boolean(
      draft?.steps.some(
        step => (step.op === "customerSend" || step.op === "customerVerifyReply" || step.op === "customerSubmitCsat")
          && step.channel !== "email"
          && step.channel !== "zendesk_agent",
      ),
    );
    const needsEmailFromDraft = Boolean(
      draft?.steps.some(step => step.op === "customerSend" && step.channel === "email"),
    );

    const needsDestination: "url" | "recipient" | null = legacy
      ? (legacy.operation !== "Find social ticket" ? "url" : null)
      : (needsEmailFromDraft || (isCreator && channel === "email"))
        ? "recipient"
        : (needsUrlFromDraft || (isCreator && channel !== "zendesk_agent" && channel !== "generic_web"))
          ? "url"
          : null;

    const linkedStep = draft?.steps.find(step => step.op === "correlateTicket" && step.strategy === "linked_case");
    const hasExplicitTicketId = /^\s*ticket\s+id\s*:\s*[1-9]\d*/im.test(rawData);
    const isFollowUp = legacy
      ? legacy.operation === "Find social ticket"
      : Boolean(
        !isCreator
        && !hasExplicitTicketId
        && (
          linkedStep
          || (draft?.usesZendesk && !draft.independent)
          || extractReferencedCaseId(dynCase)
        ),
      );

    if (!needsDestination && !isFollowUp) continue;

    const explicitUrl = extractExplicitUrl(rawData);
    const explicitRecipient = extractExplicitRecipient(rawData);
    const explicitZendesk = extractExplicitZendesk(rawData);
    const explicitSource = extractExplicitSourceCase(rawData);
    const replaceFbPage = channel === "facebook_post" && Boolean(explicitUrl && facebookPageKey(explicitUrl));

    const currentUrl = legacy
      ? legacy.data.get("url")
      : (explicitUrl ?? savedSetup?.url ?? projectContext.channelDestinations[channel]);
    const currentRecipient = explicitRecipient ?? savedSetup?.recipient ?? projectContext.emailRecipient;
    const currentZendeskUrl = legacy
      ? (legacy.data.get("zendesk url") || savedSetup?.zendeskUrl || projectContext.zendeskOrigin)
      : (explicitZendesk ?? savedSetup?.zendeskUrl ?? projectContext.zendeskOrigin);
    const currentSourceCase = legacy
      ? (savedSetup?.sourceCase ?? explicitSource)
      : (explicitSource ?? savedSetup?.sourceCase ?? (
        linkedStep && linkedStep.op === "correlateTicket" && linkedStep.sourceCase
          ? linkedStep.sourceCase
          : (isFollowUp ? resolveRootSourceCase(dynCase, projectContext, channel) : undefined)
      ));

    const lockedSource = legacy
      ? /^\s*(?:message text|zendesk search|ticket id)\s*:/im.test(rawData)
      : hasExplicitTicketId;

    rows.push({
      item,
      channel,
      channelLabel: dynamicChannelLabel(channel),
      isCreator,
      needsDestination,
      isFollowUp,
      usesZendesk: legacy ? true : Boolean(draft?.usesZendesk ?? true),
      currentUrl,
      currentRecipient,
      currentZendeskUrl,
      currentSourceCase,
      lockedUrl: Boolean(explicitUrl) && !replaceFbPage,
      lockedRecipient: Boolean(explicitRecipient),
      lockedZendeskUrl: Boolean(explicitZendesk),
      lockedSource,
      ...(legacy ? { legacySocialPlan: legacy } : {}),
    });
  }

  return rows;
}

export function buildSharedSetupUpdates<T extends SharedSetupCaseLike>(
  rows: readonly SharedSetupRow<T>[],
  input: SharedSetupRequest,
  environmentId?: string,
): { updates: Map<string, QaCaseContent>; affectedIds: string[] } {
  const scope = environmentId || "default";
  const updates = new Map<string, QaCaseContent>();
  const affectedIds = new Set<string>();

  const normalizedZendesk = input.zendeskUrl.trim()
    ? zendeskOrigin(input.zendeskUrl.trim())
    : undefined;
  if (input.zendeskUrl.trim() && !normalizedZendesk) {
    throw new Error("Enter a valid Zendesk test subdomain or HTTPS account URL.");
  }

  // Validate any provided shared channel destinations up front so errors are clear.
  const validatedDestinations: Partial<Record<DynamicChannel, string>> = {};
  for (const [ch, raw] of Object.entries(input.channelDestinations) as Array<[DynamicChannel, string | undefined]>) {
    if (!raw?.trim()) continue;
    validatedDestinations[ch] = validateChannelDestination(ch, raw);
  }
  const validatedRecipient = input.emailRecipient.trim()
    ? validateChannelDestination("email", input.emailRecipient)
    : undefined;

  // 1) Delegate legacy Facebook socialPlan rows to buildSocialUpdates when their destination is available.
  const legacyRows = rows.filter(row => row.legacySocialPlan);
  if (legacyRows.length > 0) {
    const legacyPostUrl = validatedDestinations.facebook_post ?? "";
    const legacyMessengerUrl = validatedDestinations.facebook_messenger ?? "";
    const readyLegacyCreators = legacyRows.filter(row => {
      if (row.legacySocialPlan?.operation === "Find social ticket") return false;
      const override = input.overrides[row.item.id];
      const url = override?.url?.trim() || (row.channel === "facebook_post" ? legacyPostUrl : legacyMessengerUrl) || row.currentUrl;
      const zd = override?.zendeskUrl?.trim() || normalizedZendesk || row.currentZendeskUrl;
      return Boolean(url && zd);
    });
    const readyCreatorKeys = new Set(readyLegacyCreators.map(row => row.item.case_key));
    const readyLegacyChecks = legacyRows.filter(row => {
      if (row.legacySocialPlan?.operation !== "Find social ticket") return false;
      const src = input.sources[row.item.id];
      return !src || readyCreatorKeys.has(src);
    });
    const legacySubset = [...readyLegacyCreators, ...readyLegacyChecks];
    if (readyLegacyCreators.length > 0) {
      const legacyReq: SocialSetupRequest = {
        zendeskUrl: normalizedZendesk ?? "",
        postUrl: legacyPostUrl,
        messengerUrl: legacyMessengerUrl,
        messages: input.messages,
        sources: Object.fromEntries(
          Object.entries(input.sources).filter(([id, src]) =>
            readyLegacyChecks.some(r => r.item.id === id) && readyCreatorKeys.has(src),
          ),
        ),
        overrides: Object.fromEntries(
          Object.entries(input.overrides).map(([id, ov]) => [id, {
            ...(ov.url ? { url: ov.url } : {}),
            ...(ov.zendeskUrl ? { zendeskUrl: ov.zendeskUrl } : {}),
          }]),
        ),
      };
      const legacyUpdates = buildSocialUpdates(
        legacySubset.map(row => row.item),
        legacyReq,
        environmentId,
      );
      for (const [id, content] of legacyUpdates) {
        updates.set(id, content);
      }
      for (const row of legacySubset) {
        affectedIds.add(row.item.id);
      }
    }
  }

  // 2) Update all dynamic rows (Instagram DM, Instagram Comment, Email, Web Form, Web Chat, dynamic Facebook, etc.).
  const dynamicRows = rows.filter(row => !row.legacySocialPlan);
  for (const row of dynamicRows) {
    const existing = row.item.content.socialSetup?.[scope] ?? {};
    const override = input.overrides[row.item.id];
    const nextSettings: SocialSetup = { ...existing };
    let nextTestData = row.item.content.testData;
    let touched = false;

    if (row.needsDestination === "url" && !row.lockedUrl) {
      const rawTarget = override?.url?.trim() || validatedDestinations[row.channel] || "";
      if (rawTarget) {
        const validated = override?.url?.trim()
          ? validateChannelDestination(row.channel, rawTarget)
          : rawTarget;
        nextSettings.url = validated;
        touched = true;
      }
    }

    if (row.needsDestination === "recipient" && !row.lockedRecipient) {
      const rawTarget = override?.recipient?.trim() || validatedRecipient || "";
      if (rawTarget) {
        const validated = override?.recipient?.trim()
          ? validateChannelDestination("email", rawTarget)
          : rawTarget;
        nextSettings.recipient = validated;
        touched = true;
      }
    }

    if (row.usesZendesk && !row.lockedZendeskUrl) {
      const rawZd = override?.zendeskUrl?.trim() || normalizedZendesk || "";
      if (rawZd) {
        const origin = zendeskOrigin(rawZd);
        if (!origin) throw new Error(`Enter a valid Zendesk account URL for ${row.item.case_key}.`);
        nextSettings.zendeskUrl = origin;
        touched = true;
      }
    }

    if (row.isFollowUp && !row.lockedSource) {
      const desiredSource = input.sources[row.item.id]?.trim();
      if (desiredSource) {
        nextSettings.sourceCase = desiredSource;
        // Clear any stale source-case line in Test Data if it conflicts with the newly chosen source.
        const explicitSource = extractExplicitSourceCase(nextTestData);
        if (explicitSource && explicitSource.toLowerCase() !== desiredSource.toLowerCase()) {
          nextTestData = nextTestData
            .split(/\r?\n/)
            .filter(line => !/^\s*(?:ticket\s+source\s+case|social\s+source\s+case|submission\s+case)\s*:/i.test(line))
            .join("\n")
            .trim();
        }
        touched = true;
      }
    }

    if (!touched) continue;

    const parsed = singleSocialSetupSchema.parse(nextSettings);
    const shouldClearImportedDraft = Boolean(
      row.item.content.draft
      && row.item.content.sourceFile?.trim()
      && !row.item.content.precondition.trim()
      && row.item.content.steps.trim()
      && row.item.content.expected.trim(),
    );
    const baseContent = (nextTestData !== row.item.content.testData || shouldClearImportedDraft)
      ? {
        ...row.item.content,
        testData: nextTestData,
        ...(shouldClearImportedDraft ? { draft: false } : {}),
      }
      : row.item.content;
    const nextContent = withSocialSetup(baseContent, parsed, environmentId);
    affectedIds.add(row.item.id);
    if (
      nextContent.testData !== row.item.content.testData
      || nextContent.draft !== row.item.content.draft
      || JSON.stringify(nextContent.socialSetup) !== JSON.stringify(row.item.content.socialSetup)
    ) {
      updates.set(row.item.id, nextContent);
    }
  }

  return { updates, affectedIds: [...affectedIds] };
}
