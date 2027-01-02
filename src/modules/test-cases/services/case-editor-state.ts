import { caseKey, planDependencies } from "../../../../apps/worker/src/qa/dependencies.ts";
import {
  conversationBranchEndTarget,
  maxConversationTurns,
  maxExecutedConversationTurns,
  type AutomationReadinessStatus,
  type BehaviorCheckType,
  type BrowserConversation,
  type CaseAnalysisRequirement,
  type ConfigFieldOrigin,
  type ConfigProvenanceSource,
  type ConversationTurn,
  type MatchingMethod,
} from "../../../../apps/worker/src/qa/contracts.ts";
import {
  hasChatTurnFields,
  parseEditableChatDraft,
} from "../../../../apps/worker/src/qa/conversation-fields.ts";
import { hasNluExpectation } from "../../../../apps/worker/src/qa/nlu-validation.ts";
import {
  credentialReviewMarker,
  maskFieldForHiddenEditing,
  restoreHiddenMasksToTokens,
} from "../../../infrastructure/security/qa-credentials.ts";
import type {
  CasePreparation,
  LibraryCase,
  QaCaseContent,
} from "../../reviews/services/qa-workflow.ts";

export type EditableTextFieldName =
  | "title"
  | "precondition"
  | "testData"
  | "steps"
  | "expected"
  | "loginGroup"
  | "skipReason";

export const EDITABLE_TEXT_FIELDS: readonly EditableTextFieldName[] = [
  "title",
  "precondition",
  "testData",
  "steps",
  "expected",
  "loginGroup",
  "skipReason",
];

export type EditorTokenMaps = Record<
  EditableTextFieldName,
  Array<{ mask: string; placeholder: string }>
>;

const TURN_ID_REGEX = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;
const HH_MM_START_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;
const HH_MM_END_REGEX = /^(([01]\d|2[0-3]):[0-5]\d|24:00)$/;
const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const BCP47_LANGUAGE_REGEX = /^[a-z]{2,3}(?:-[a-z0-9]{2,8})?$/i;

function cloneConversation(conversation: BrowserConversation): BrowserConversation {
  return JSON.parse(JSON.stringify(conversation)) as BrowserConversation;
}

function defaultSelectorsForUrl(url: string): Pick<
  BrowserConversation,
  "launcherFrameSelector" | "launcherSelector" | "frameSelector" | "inputSelector" | "sendSelector" | "replySelector" | "submitKey"
> {
  if (!url.startsWith("{{BASE_URL}}")) {
    try {
      const host = new URL(url).hostname.toLowerCase();
      if (host.endsWith(".zendesk.com")) {
        return {
          launcherFrameSelector: 'iframe#launcher, iframe[title*="launch messaging" i]',
          launcherSelector: 'button[aria-label*="Open messaging" i], button',
          frameSelector: 'iframe[title="Messaging window"], iframe[name="Messaging window"]',
          inputSelector: 'textarea[placeholder="Type a message"], textarea[data-garden-id="forms.textarea"][placeholder]',
          sendSelector: 'button[aria-label="Send message"]',
          replySelector: 'xpath=//*[@role="log"]//span[contains(normalize-space(.), "says:")]/following-sibling::*[1][not(normalize-space(.)="Was this helpful?" or normalize-space(.)="Did this answer your question?")]',
          submitKey: "Enter",
        };
      }
    } catch {
      // Fall back to standard hooks if URL cannot be parsed yet.
    }
  }
  return {
    inputSelector: '[data-qa-chat="input"]',
    sendSelector: '[data-qa-chat="send"]',
    replySelector: '[data-qa-chat="reply"]',
  };
}

/**
 * Builds masked editor state for `CaseEditor`.
 * Preserves structured `content.conversation` (AIV-03/04/05) verbatim instead
 * of converting it to lossy text fields and deleting it.
 */
export function buildMaskedEditorState(initial: QaCaseContent): {
  maskedContent: QaCaseContent;
  tokenMaps: EditorTokenMaps;
} {
  const next: QaCaseContent = { ...initial };
  if (initial.conversation) {
    next.conversation = cloneConversation(initial.conversation);
  }

  const tokenMaps = {} as EditorTokenMaps;
  for (const field of EDITABLE_TEXT_FIELDS) {
    const raw = next[field];
    if (typeof raw === "string") {
      const { maskedText, tokenMap } = maskFieldForHiddenEditing(raw);
      (next as unknown as Record<string, unknown>)[field] = maskedText;
      tokenMaps[field] = tokenMap;
    } else {
      tokenMaps[field] = [];
    }
  }
  return { maskedContent: next, tokenMaps };
}

/**
 * Builds the outgoing `QaCaseContent` payload submitted by `CaseEditor`.
 * Restores hidden vault tokens when masked and preserves structured
 * `content.conversation` so text serialization never overwrites it.
 */
export function buildOutgoingCaseContent(input: {
  content: QaCaseContent;
  overrides: ReadonlyArray<[string, MatchingMethod]>;
  showCredentials: boolean;
  tokenMaps: EditorTokenMaps;
  draftOverride?: boolean | undefined;
}): QaCaseContent {
  const outgoing: QaCaseContent = {
    ...input.content,
    ...(input.draftOverride !== undefined ? { draft: input.draftOverride } : {}),
    assertionMethods: Object.fromEntries(input.overrides),
  };

  if (!input.showCredentials) {
    for (const field of EDITABLE_TEXT_FIELDS) {
      const val = outgoing[field];
      if (typeof val === "string") {
        (outgoing as unknown as Record<string, unknown>)[field] = restoreHiddenMasksToTokens(
          val,
          input.tokenMaps[field] ?? [],
        );
      }
    }
  }

  if (input.content.conversation) {
    const conv = cloneConversation(input.content.conversation);
    outgoing.conversation = conv;
    outgoing.steps = `Navigate to ${conv.url || "{{BASE_URL}}/chat"}`;
    outgoing.expected = "Each bot reply matches its configured expectation.";
    if (!outgoing.precondition.trim()) {
      outgoing.precondition = "Open the configured chat in a fresh browser session.";
    }
  }

  return outgoing;
}

export function generateNextTurnId(turns: readonly ConversationTurn[]): string {
  const existing = new Set(turns.map((turn) => turn.id?.trim()).filter(Boolean));
  let counter = turns.length + 1;
  while (existing.has(`turn_${counter}`)) {
    counter += 1;
  }
  return `turn_${counter}`;
}

export function createDefaultConversationFromContent(
  content: QaCaseContent,
  overrides?: Readonly<Record<string, MatchingMethod>>,
): BrowserConversation {
  if (content.conversation) {
    const cloned = cloneConversation(content.conversation);
    const seen = new Set<string>();
    cloned.turns = cloned.turns.map((turn, index) => {
      if (turn.id?.trim() && !seen.has(turn.id.trim())) {
        seen.add(turn.id.trim());
        return turn;
      }
      let candidate = `turn_${index + 1}`;
      let suffix = 2;
      while (seen.has(candidate)) {
        candidate = `turn_${index + 1}_${suffix}`;
        suffix += 1;
      }
      seen.add(candidate);
      return { ...turn, id: candidate };
    });
    return cloned;
  }

  const parsedDraft = hasChatTurnFields(content)
    ? parseEditableChatDraft({
      ...content,
      assertionMethods: overrides ?? content.assertionMethods,
    })
    : null;

  const url = parsedDraft?.chatUrl?.trim() || "{{BASE_URL}}/chat";
  const selectors = defaultSelectorsForUrl(url);
  const baseTurns: ConversationTurn[] = parsedDraft?.turns.length
    ? parsedDraft.turns
    : [{ input: "", method: content.method, answers: [""] }];

  return {
    url,
    ...selectors,
    turns: baseTurns.map((turn, index) => ({
      ...turn,
      id: turn.id?.trim() || `turn_${index + 1}`,
      answers: turn.answers.length > 0 ? [...turn.answers] : [""],
    })),
  };
}

export function reorderConversationTurns(
  turns: readonly ConversationTurn[],
  fromIndex: number,
  toIndex: number,
): ConversationTurn[] {
  if (
    fromIndex === toIndex
    || fromIndex < 0
    || toIndex < 0
    || fromIndex >= turns.length
    || toIndex >= turns.length
  ) {
    return [...turns];
  }
  const next = [...turns];
  const [moved] = next.splice(fromIndex, 1);
  if (moved) {
    next.splice(toIndex, 0, moved);
  }
  return next;
}

export function findTurnBranchReferences(
  conversation: BrowserConversation,
  turnId: string,
): string[] {
  const target = turnId.trim();
  if (!target) return [];
  const refs: string[] = [];
  if (conversation.startTurnId?.trim() === target) {
    refs.push("Chat settings → Starting message");
  }
  for (const [index, turn] of conversation.turns.entries()) {
    if (turn.id?.trim() === target) continue;
    const label = turn.id?.trim() ? `Message ${index + 1} (${turn.id.trim()})` : `Message ${index + 1}`;
    if (turn.defaultNextTurnId?.trim() === target) {
      refs.push(`${label} → Next message`);
    }
    for (const [ruleIdx, rule] of (turn.branches ?? []).entries()) {
      if (rule.nextTurnId.trim() === target) {
        refs.push(`${label} → Flow rule ${ruleIdx + 1}`);
      }
    }
  }
  return refs;
}

function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat(undefined, { timeZone });
    return true;
  } catch {
    return false;
  }
}

export function validateConversationDraft(conversation: BrowserConversation): string[] {
  const errors: string[] = [];
  const url = conversation.url.trim();
  if (!url || url.length > 1000) {
    errors.push("Chat URL must contain 1 to 1000 characters.");
  } else {
    try {
      const expanded = url.replace(/^\{\{BASE_URL\}\}(?=\/|$)/, "https://environment.invalid");
      const parsed = new URL(expanded);
      if (!/^https?:\/\//i.test(expanded) || /[\s\\]/.test(expanded) || parsed.username || parsed.password) {
        errors.push("Enter an HTTP or HTTPS Chat URL, or start it with {{BASE_URL}}.");
      }
    } catch {
      errors.push("Enter an HTTP or HTTPS Chat URL, or start it with {{BASE_URL}}.");
    }
  }

  if (!conversation.inputSelector.trim()) errors.push("Message input selector is required.");
  if (!conversation.sendSelector.trim()) errors.push("Send button selector is required.");
  if (!conversation.replySelector.trim()) errors.push("Bot reply selector is required.");

  if (!conversation.turns.length || conversation.turns.length > maxConversationTurns) {
    errors.push(`Enter 1 to ${maxConversationTurns} conversation turns.`);
  }

  const seenIds = new Set<string>();
  for (const [index, turn] of conversation.turns.entries()) {
    const label = `Turn ${index + 1}`;
    if (turn.id !== undefined && turn.id.trim()) {
      const trimmedId = turn.id.trim();
      if (!TURN_ID_REGEX.test(trimmedId)) {
        errors.push(`${label} ID "${trimmedId}" must use letters, digits, dots, underscores, or hyphens (max 64 chars).`);
      } else if (seenIds.has(trimmedId)) {
        errors.push(`Duplicate turn ID "${trimmedId}".`);
      } else {
        seenIds.add(trimmedId);
      }
    }
    if (!turn.input.trim()) {
      errors.push(`${label} customer message is required.`);
    }
    if (!turn.setupTurn) {
      if (!turn.answers.length || turn.answers.every((ans) => !ans.trim())) {
        errors.push(`${label} requires at least one expected reply.`);
      } else if (turn.method === "regex") {
        try {
          new RegExp(turn.answers[0] ?? "", "u");
        } catch {
          errors.push(`${label} has an invalid regular expression.`);
        }
      }
    }
    if (turn.nlu?.minConfidence !== undefined) {
      if (
        typeof turn.nlu.minConfidence !== "number"
        || !Number.isFinite(turn.nlu.minConfidence)
        || turn.nlu.minConfidence < 0
        || turn.nlu.minConfidence > 1
      ) {
        errors.push(`${label} minimum confidence must be between 0.00 and 1.00.`);
      }
    }
    for (const [ruleIdx, rule] of (turn.branches ?? []).entries()) {
      if (!rule.when.replyMatch && !rule.when.nluIntent?.trim()) {
        errors.push(`${label} branch ${ruleIdx + 1} must define a reply match and/or verified intent.`);
      }
      if (rule.when.replyMatch?.method === "regex") {
        try {
          new RegExp(rule.when.replyMatch.expected, "u");
        } catch {
          errors.push(`${label} branch ${ruleIdx + 1} has an invalid regex.`);
        }
      }
    }
    validateBehaviorList(turn.behaviorChecks, label, errors);
  }

  validateBehaviorList(conversation.behaviorChecks, "Conversation", errors);

  if (conversation.startTurnId?.trim() && !seenIds.has(conversation.startTurnId.trim())) {
    errors.push(`Start turn "${conversation.startTurnId}" does not match any turn ID.`);
  }

  if (conversation.maxExecutedTurns !== undefined) {
    if (
      !Number.isSafeInteger(conversation.maxExecutedTurns)
      || conversation.maxExecutedTurns < 1
      || conversation.maxExecutedTurns > maxExecutedConversationTurns
    ) {
      errors.push(`Max executed turns must be an integer between 1 and ${maxExecutedConversationTurns}.`);
    }
  }

  if (conversation.multiBubbleSettleMs !== undefined) {
    if (
      !Number.isSafeInteger(conversation.multiBubbleSettleMs)
      || conversation.multiBubbleSettleMs < 0
      || conversation.multiBubbleSettleMs > 3000
    ) {
      errors.push("Multi-bubble settle time must be between 0 and 3000 ms.");
    }
  }

  for (const [index, turn] of conversation.turns.entries()) {
    const label = `Turn ${index + 1}`;
    for (const [ruleIdx, rule] of (turn.branches ?? []).entries()) {
      if (rule.nextTurnId !== conversationBranchEndTarget && !seenIds.has(rule.nextTurnId)) {
        errors.push(`${label} branch ${ruleIdx + 1} points to missing turn "${rule.nextTurnId}".`);
      }
    }
    if (
      turn.defaultNextTurnId
      && turn.defaultNextTurnId !== conversationBranchEndTarget
      && !seenIds.has(turn.defaultNextTurnId)
    ) {
      errors.push(`${label} default next turn points to missing turn "${turn.defaultNextTurnId}".`);
    }
    if (turn.id && turn.defaultNextTurnId === turn.id) {
      const hasExit = (turn.branches ?? []).some((rule) => rule.nextTurnId !== turn.id);
      if (!hasExit) {
        errors.push(`${label} ("${turn.id}") has an unconditional self-loop without an exit branch.`);
      }
    }
  }

  return errors;
}

function validateBehaviorList(
  checks: BrowserConversation["behaviorChecks"],
  scopeLabel: string,
  errors: string[],
) {
  for (const [idx, check] of (checks ?? []).entries()) {
    const label = `${scopeLabel} behavior check ${idx + 1} (${check.type})`;
    if (check.type === "business_hours") {
      if (!check.schedule) {
        errors.push(`${label} requires a schedule with timezone and operating windows.`);
      } else {
        if (!check.schedule.timezone.trim() || !isValidTimeZone(check.schedule.timezone.trim())) {
          errors.push(`${label} timezone "${check.schedule.timezone}" is not a valid IANA timezone.`);
        }
        if (!check.schedule.windows.length) {
          errors.push(`${label} requires at least one operating-hours window.`);
        }
        for (const [wIdx, win] of check.schedule.windows.entries()) {
          if (!win.days.length) errors.push(`${label} window ${wIdx + 1} needs at least one day.`);
          if (!HH_MM_START_REGEX.test(win.start)) errors.push(`${label} window ${wIdx + 1} start must be HH:MM.`);
          if (!HH_MM_END_REGEX.test(win.end)) errors.push(`${label} window ${wIdx + 1} end must be HH:MM (up to 24:00).`);
        }
        for (const holiday of check.schedule.holidays ?? []) {
          if (!ISO_DATE_REGEX.test(holiday)) {
            errors.push(`${label} holiday "${holiday}" must use YYYY-MM-DD format.`);
          }
        }
      }
    }
    if (check.type === "language") {
      if (!check.expectedLanguages?.length) {
        errors.push(`${label} requires at least one expected language tag.`);
      } else {
        for (const tag of check.expectedLanguages) {
          if (!BCP47_LANGUAGE_REGEX.test(tag)) {
            errors.push(`${label} has invalid language tag "${tag}".`);
          }
        }
      }
    }
    if (check.type === "tone") {
      if (!check.prohibitedPatterns?.length && !check.approvedAnswers?.length && !check.rubric?.trim()) {
        errors.push(`${label} requires prohibited patterns, approved examples, or a rubric.`);
      }
    }
    for (const pattern of check.prohibitedPatterns ?? []) {
      try {
        new RegExp(pattern, "u");
      } catch {
        errors.push(`${label} has an invalid prohibited regex pattern.`);
      }
    }
  }
}

export interface ConversationFlowSummaryItem {
  index: number;
  id: string;
  inputPreview: string;
  nextLabel: string;
  checks: string[];
}

export interface ConversationConfigurationReview {
  messageCount: number;
  responseCheckCount: number;
  acceptAnyReplyCount: number;
  intentCheckCount: number;
  trackedDetails: string[];
  memoryCheckEnabled: boolean;
  behaviorCheckCount: number;
  behaviorTypes: BehaviorCheckType[];
  flowRuleCount: number;
  blockingErrors: string[];
  warnings: string[];
  flowSummary: ConversationFlowSummaryItem[];
}

export function reviewConversationConfiguration(
  conversation: BrowserConversation,
): ConversationConfigurationReview {
  const blockingErrors = validateConversationDraft(conversation);
  const warnings: string[] = [];

  const detailSet = new Set<string>();
  for (const slot of conversation.contextSlots ?? []) {
    if (slot.name.trim()) detailSet.add(slot.name.trim());
  }

  let responseCheckCount = 0;
  let acceptAnyReplyCount = 0;
  let intentCheckCount = 0;
  let flowRuleCount = 0;
  let behaviorCheckCount = conversation.behaviorChecks?.length ?? 0;
  let usesAiMeaning = false;
  let hasConfirmedTransfer = false;
  let memoryCheckEnabled = conversation.contextValidation?.detectRepeatedRequests === true;
  if (conversation.contextValidation?.useSemanticForAmbiguous === true) {
    usesAiMeaning = true;
  }

  const behaviorTypeSet = new Set<BehaviorCheckType>();
  for (const check of conversation.behaviorChecks ?? []) {
    behaviorTypeSet.add(check.type);
    if (check.type === "handover" && check.handoverMode === "confirmed_transfer") {
      hasConfirmedTransfer = true;
    }
    if (check.useSemantic === true || check.answerMatchMethod === "semantic" || check.method === "semantic") {
      usesAiMeaning = true;
    }
  }

  const idToIndex = new Map<string, number>();
  conversation.turns.forEach((turn, idx) => {
    const id = turn.id?.trim();
    if (id) idToIndex.set(id, idx);
  });

  const labelForTarget = (target: string | undefined, currentIdx: number): string => {
    if (!target) {
      return currentIdx + 1 < conversation.turns.length
        ? `Message ${currentIdx + 2}`
        : "End conversation";
    }
    if (target === conversationBranchEndTarget) return "End conversation";
    const targetIdx = idToIndex.get(target);
    return targetIdx !== undefined ? `Message ${targetIdx + 1}` : `Unknown (${target})`;
  };

  const flowSummary: ConversationFlowSummaryItem[] = [];

  conversation.turns.forEach((turn, idx) => {
    if (turn.setupTurn) {
      acceptAnyReplyCount += 1;
    } else {
      responseCheckCount += 1;
      if (turn.method === "semantic") usesAiMeaning = true;
    }

    const checks: string[] = [];
    if (turn.setupTurn) {
      checks.push("Accept any reply");
    } else {
      checks.push(turn.method === "semantic" ? "Meaning (AI)" : "Reply check");
    }

    if (hasNluExpectation(turn.nlu)) {
      intentCheckCount += 1;
      checks.push("Intent");
    }

    for (const supplied of turn.suppliesContext ?? []) {
      if (supplied.slot.trim()) detailSet.add(supplied.slot.trim());
    }
    if ((turn.suppliesContext?.length ?? 0) > 0 || turn.contextValidation?.detectRepeatedRequests === true) {
      checks.push("Memory");
    }
    if (turn.contextValidation?.detectRepeatedRequests === true) {
      memoryCheckEnabled = true;
    }
    if (turn.contextValidation?.useSemanticForAmbiguous === true) {
      usesAiMeaning = true;
    }

    const turnBehaviors = turn.behaviorChecks ?? [];
    if (turnBehaviors.length > 0) {
      behaviorCheckCount += turnBehaviors.length;
      checks.push(`Behavior (${turnBehaviors.length})`);
      for (const check of turnBehaviors) {
        behaviorTypeSet.add(check.type);
        if (check.type === "handover" && check.handoverMode === "confirmed_transfer") {
          hasConfirmedTransfer = true;
        }
        if (check.useSemantic === true || check.answerMatchMethod === "semantic" || check.method === "semantic") {
          usesAiMeaning = true;
        }
      }
    }

    const branchCount = turn.branches?.length ?? 0;
    flowRuleCount += branchCount;
    if (branchCount > 0 || turn.defaultNextTurnId) {
      checks.push(branchCount > 0 ? `Flow (${branchCount})` : "Flow");
    }

    const rawPreview = turn.input.trim();
    const inputPreview = rawPreview.length > 48 ? `${rawPreview.slice(0, 48)}…` : rawPreview || "(empty message)";
    const defaultNext = labelForTarget(turn.defaultNextTurnId, idx);
    const nextLabel = branchCount > 0
      ? `${branchCount} rule${branchCount === 1 ? "" : "s"} · otherwise ${defaultNext}`
      : defaultNext;

    flowSummary.push({
      index: idx,
      id: turn.id?.trim() || `turn_${idx + 1}`,
      inputPreview,
      nextLabel,
      checks,
    });
  });

  if (conversation.url.trim().startsWith("{{BASE_URL}}")) {
    warnings.push("Chat URL uses {{BASE_URL}}. Select a Project Environment before running this test.");
  }
  if (intentCheckCount > 0) {
    warnings.push(
      "Intent validation requires your connected chatbot platform to expose NLU metadata during execution. Availability is not verified until a run executes.",
    );
  }
  if (hasConfirmedTransfer) {
    warnings.push(
      "Confirmed agent transfer checks require authorized platform transfer evidence; chatbot text alone will not pass.",
    );
  }
  if (usesAiMeaning) {
    warnings.push("AI-based meaning evaluation is enabled for one or more checks in this conversation.");
  }

  // Check reachability when explicit flow rules or startTurnId exist.
  const hasExplicitFlow = Boolean(
    conversation.startTurnId?.trim()
    || conversation.turns.some((t) => (t.branches?.length ?? 0) > 0 || Boolean(t.defaultNextTurnId)),
  );
  if (hasExplicitFlow && conversation.turns.length > 1) {
    const startIdx = conversation.startTurnId?.trim()
      ? (idToIndex.get(conversation.startTurnId.trim()) ?? 0)
      : 0;
    const reachable = new Set<number>();
    const queue = [startIdx];
    while (queue.length > 0) {
      const curr = queue.shift()!;
      if (reachable.has(curr) || curr < 0 || curr >= conversation.turns.length) continue;
      reachable.add(curr);
      const turn = conversation.turns[curr]!;
      for (const rule of turn.branches ?? []) {
        const nextIdx = idToIndex.get(rule.nextTurnId);
        if (nextIdx !== undefined && !reachable.has(nextIdx)) queue.push(nextIdx);
      }
      if (turn.defaultNextTurnId) {
        if (turn.defaultNextTurnId !== conversationBranchEndTarget) {
          const nextIdx = idToIndex.get(turn.defaultNextTurnId);
          if (nextIdx !== undefined && !reachable.has(nextIdx)) queue.push(nextIdx);
        }
      } else if (curr + 1 < conversation.turns.length && !reachable.has(curr + 1)) {
        queue.push(curr + 1);
      }
    }
    const unreachableNums = conversation.turns
      .map((_, idx) => idx)
      .filter((idx) => !reachable.has(idx))
      .map((idx) => `Message ${idx + 1}`);
    if (unreachableNums.length > 0) {
      warnings.push(`Unreachable from starting message: ${unreachableNums.join(", ")}.`);
    }
  }

  return {
    messageCount: conversation.turns.length,
    responseCheckCount,
    acceptAnyReplyCount,
    intentCheckCount,
    trackedDetails: [...detailSet],
    memoryCheckEnabled,
    behaviorCheckCount,
    behaviorTypes: [...behaviorTypeSet],
    flowRuleCount,
    blockingErrors,
    warnings,
    flowSummary,
  };
}
export interface ConversationValidationSummary {
  turnCount: number;
  hasStableIds: boolean;
  intentTurnCount: number;
  branchTurnCount: number;
  contextSlotCount: number;
  hasRepeatedRequestCheck: boolean;
  hasInitialGreeting: boolean;
  behaviorTypes: BehaviorCheckType[];
}

export function summarizeConversationValidations(
  conversation: BrowserConversation | undefined,
): ConversationValidationSummary | null {
  if (!conversation) return null;
  const behaviorTypeSet = new Set<BehaviorCheckType>();
  let hasInitialGreeting = false;
  for (const check of conversation.behaviorChecks ?? []) {
    behaviorTypeSet.add(check.type);
    if (check.stage === "initial_greeting") hasInitialGreeting = true;
  }
  let intentTurnCount = 0;
  let branchTurnCount = 0;
  let hasRepeatedRequestCheck = conversation.contextValidation?.detectRepeatedRequests === true;
  for (const turn of conversation.turns) {
    if (hasNluExpectation(turn.nlu)) intentTurnCount += 1;
    if (turn.branches?.length || turn.defaultNextTurnId) branchTurnCount += 1;
    if (turn.contextValidation?.detectRepeatedRequests === true) hasRepeatedRequestCheck = true;
    for (const check of turn.behaviorChecks ?? []) {
      behaviorTypeSet.add(check.type);
      if (check.stage === "initial_greeting") hasInitialGreeting = true;
    }
  }
  return {
    turnCount: conversation.turns.length,
    hasStableIds: conversation.turns.every((turn) => Boolean(turn.id?.trim())),
    intentTurnCount,
    branchTurnCount,
    contextSlotCount: conversation.contextSlots?.length ?? 0,
    hasRepeatedRequestCheck,
    hasInitialGreeting,
    behaviorTypes: [...behaviorTypeSet],
  };
}

export const READINESS_DISPLAY_LABELS: Record<AutomationReadinessStatus, string> = {
  auto_ready: "Ready",
  auto_ready_with_warnings: "Warning",
  needs_human_input: "Review",
  unsupported_or_unavailable: "Unsupported",
  invalid: "Invalid",
};

export const PROVENANCE_DISPLAY_LABELS: Record<ConfigProvenanceSource, string> = {
  auto_derived: "Auto",
  ai_assisted: "Auto",
  system_safeguard: "Auto",
  explicit_workbook: "Workbook",
  project_policy: "Policy",
  manual_override: "Custom",
};

export function getProvenanceLabel(
  origin: Pick<ConfigFieldOrigin, "source" | "explicitDisabled">,
): string {
  if (origin.source === "manual_override" && origin.explicitDisabled) {
    return "Disabled";
  }
  return PROVENANCE_DISPLAY_LABELS[origin.source];
}

export interface ExceptionRequirementClassification {
  kind: "qa_actionable" | "platform_limitation" | "structural_error";
  targetTab: "conversation" | "validation" | "review";
  targetSection?: string | undefined;
}

export function classifyExceptionRequirement(
  req: CaseAnalysisRequirement,
): ExceptionRequirementClassification {
  if (
    req.requiredEvidence === true
    || req.code === "REQUIRED_NLU_METADATA_UNAVAILABLE"
    || req.code === "REQUIRED_HANDOVER_EVIDENCE_UNAVAILABLE"
  ) {
    const isNlu =
      req.code === "REQUIRED_NLU_METADATA_UNAVAILABLE"
      || req.code.includes("NLU")
      || req.field.toLowerCase().includes("nlu");
    return {
      kind: "platform_limitation",
      targetTab: "validation",
      targetSection: isNlu ? "intent" : "behavior",
    };
  }

  if (
    req.code === "CREDENTIAL_REVIEW_REQUIRED"
    || req.code === "INVALID_CONVERSATION_GRAPH"
  ) {
    return {
      kind: "structural_error",
      targetTab: "review",
    };
  }

  if (req.code === "MISSING_BUSINESS_HOURS_SCHEDULE") {
    return {
      kind: "qa_actionable",
      targetTab: "validation",
      targetSection: "behavior",
    };
  }

  if (req.code === "AMBIGUOUS_CONDITIONAL_BRANCH") {
    return {
      kind: "qa_actionable",
      targetTab: "validation",
      targetSection: "flow",
    };
  }

  if (req.code === "MISSING_NLU_EXPECTATION") {
    return {
      kind: "qa_actionable",
      targetTab: "validation",
      targetSection: "intent",
    };
  }

  return {
    kind: "qa_actionable",
    targetTab: "review",
  };
}

export interface ExcludedExecutionCase {
  item: LibraryCase;
  readinessLabel: string;
  reason: string;
  kind: "qa_actionable" | "platform_limitation" | "structural_error" | "skipped";
  requirement?: CaseAnalysisRequirement | undefined;
}

export interface ExecutionSelectionPartition {
  runnable: LibraryCase[];
  unprepared: LibraryCase[];
  excluded: ExcludedExecutionCase[];
}

function lookupPreparationForCase(
  item: LibraryCase,
  preparedById: ReadonlyMap<string, CasePreparation> | Record<string, CasePreparation>,
): CasePreparation | undefined {
  const entry = preparedById instanceof Map
    ? preparedById.get(item.id)
    : (preparedById as Record<string, CasePreparation | undefined>)[item.id];
  if (!entry) return undefined;
  return entry.version === item.current_version ? entry : undefined;
}

function selectPrimaryRequirement(
  preparation: CasePreparation,
): CaseAnalysisRequirement | undefined {
  const requirements = preparation.analysis?.missingRequirements;
  if (!requirements?.length) return undefined;
  return (
    requirements.find((req) => req.severity === "blocking")
    ?? requirements.find((req) => req.requiredEvidence === true)
    ?? requirements[0]
  );
}

// The selection UI also lists cases awaiting preparation. Dispatch is stricter.
export function preparedBulkSelection(cases: readonly LibraryCase[], prepared: Record<string, CasePreparation>, allowedIds: readonly string[]) {
  const allowed = new Set(allowedIds);
  const candidates = partitionSelectionForExecution(cases, prepared).runnable.filter(item => allowed.has(item.id) && lookupPreparationForCase(item, prepared)?.status === "READY");
  const errors = candidates.some(item => item.content.dependencies !== undefined)
    ? planDependencies(candidates.map(item => ({ key: item.case_key, version: item.current_version, config: item.content.dependencies }))).errors
    : new Map<string, string>();
  const selected = candidates.filter(item => !errors.has(caseKey(item.case_key))).map(item => item.id);
  const included = new Set(selected);
  return { selected, errors, excluded: cases.filter(item => !included.has(item.id)) };
}

export function isReadyImportedDraft(item: LibraryCase, preparation: CasePreparation | undefined): boolean {
  if (!item.content.draft || !item.content.sourceFile?.trim() || preparation?.status !== "READY") return false;
  if (!item.content.steps.trim() || !item.content.expected.trim()) return false;
  const fields = [item.content.title, item.content.precondition, item.content.testData, item.content.steps, item.content.expected, item.content.loginGroup ?? "", item.content.skipReason ?? ""];
  return !fields.some(field => field.includes(credentialReviewMarker));
}

export function partitionSelectionForExecution(
  cases: readonly LibraryCase[],
  preparedById: ReadonlyMap<string, CasePreparation> | Record<string, CasePreparation>,
): ExecutionSelectionPartition {
  const runnable: LibraryCase[] = [];
  const unprepared: LibraryCase[] = [];
  const excluded: ExcludedExecutionCase[] = [];

  for (const item of cases) {
    if (item.retired) continue;

    const preparation = lookupPreparationForCase(item, preparedById);

    if (item.content.draft && !isReadyImportedDraft(item, preparation)) {
      continue;
    }

    if (!preparation) {
      if (item.content.skipReason?.trim()) {
        excluded.push({
          item,
          readinessLabel: "Skipped",
          reason: item.content.skipReason.trim(),
          kind: "skipped",
        });
      } else {
        unprepared.push(item);
      }
      continue;
    }

    if (preparation.status === "SKIPPED") {
      excluded.push({
        item,
        readinessLabel: "Skipped",
        reason:
          preparation.reasons[0]
          || item.content.skipReason?.trim()
          || "Configured to skip during execution.",
        kind: "skipped",
      });
      continue;
    }

    const primaryReq = selectPrimaryRequirement(preparation);

    if (preparation.status === "CREDENTIAL_REVIEW") {
      excluded.push({
        item,
        readinessLabel: preparation.readiness
          ? READINESS_DISPLAY_LABELS[preparation.readiness]
          : "Review",
        reason:
          primaryReq?.message
          || preparation.reasons[0]
          || "Credential review is required before execution.",
        kind: "structural_error",
        ...(primaryReq ? { requirement: primaryReq } : {}),
      });
      continue;
    }

    if (preparation.readiness) {
      if (
        preparation.readiness === "auto_ready"
        || preparation.readiness === "auto_ready_with_warnings"
      ) {
        if (
          preparation.status === "UNSUPPORTED"
          || preparation.status === "INVALID"
          || preparation.status === "CONVERSION_ERROR"
          || preparation.status === "NEEDS_CLARIFICATION"
        ) {
          // Respect explicit blocking preparation status if present.
        } else {
          runnable.push(item);
          continue;
        }
      }

      if (preparation.readiness === "needs_human_input") {
        const classified = primaryReq ? classifyExceptionRequirement(primaryReq) : null;
        excluded.push({
          item,
          readinessLabel: READINESS_DISPLAY_LABELS.needs_human_input,
          reason:
            primaryReq?.message
            || preparation.reasons[0]
            || "Needs human review before execution.",
          kind: classified?.kind ?? "qa_actionable",
          ...(primaryReq ? { requirement: primaryReq } : {}),
        });
        continue;
      }

      if (preparation.readiness === "unsupported_or_unavailable") {
        excluded.push({
          item,
          readinessLabel: READINESS_DISPLAY_LABELS.unsupported_or_unavailable,
          reason:
            primaryReq?.message
            || preparation.reasons[0]
            || "Required platform evidence or capability is unavailable.",
          kind: "platform_limitation",
          ...(primaryReq ? { requirement: primaryReq } : {}),
        });
        continue;
      }

      if (preparation.readiness === "invalid") {
        excluded.push({
          item,
          readinessLabel: READINESS_DISPLAY_LABELS.invalid,
          reason:
            primaryReq?.message
            || preparation.reasons[0]
            || "Test case configuration is invalid.",
          kind: "structural_error",
          ...(primaryReq ? { requirement: primaryReq } : {}),
        });
        continue;
      }
    }

    if (preparation.status === "READY") {
      runnable.push(item);
      continue;
    }

    if (preparation.status === "NEEDS_CLARIFICATION") {
      const classified = primaryReq ? classifyExceptionRequirement(primaryReq) : null;
      excluded.push({
        item,
        readinessLabel: "Review",
        reason:
          primaryReq?.message
          || preparation.reasons[0]
          || "Needs clarification before execution.",
        kind: classified?.kind ?? "qa_actionable",
        ...(primaryReq ? { requirement: primaryReq } : {}),
      });
      continue;
    }

    if (preparation.status === "UNSUPPORTED") {
      excluded.push({
        item,
        readinessLabel: "Unsupported",
        reason:
          primaryReq?.message
          || preparation.reasons[0]
          || "Unsupported instructions.",
        kind: "platform_limitation",
        ...(primaryReq ? { requirement: primaryReq } : {}),
      });
      continue;
    }

    excluded.push({
      item,
      readinessLabel: "Invalid",
      reason:
        primaryReq?.message
        || preparation.reasons[0]
        || "Invalid test case instructions.",
      kind: "structural_error",
      ...(primaryReq ? { requirement: primaryReq } : {}),
    });
  }

  return { runnable, unprepared, excluded };
}

export function hasManualConversationOverrides(
  conversation: BrowserConversation,
): boolean {
  if (
    (conversation.contextSlots?.length ?? 0) > 0
    || conversation.contextValidation !== undefined
    || (conversation.disabledAutoBehaviorChecks?.length ?? 0) > 0
    || (conversation.behaviorChecks?.length ?? 0) > 0
    || conversation.maxExecutedTurns !== undefined
    || conversation.multiBubbleSettleMs !== undefined
  ) {
    return true;
  }
  return conversation.turns.some(
    (turn) =>
      turn.nlu !== undefined
      || (turn.suppliesContext?.length ?? 0) > 0
      || turn.contextValidation !== undefined
      || (turn.behaviorChecks?.length ?? 0) > 0
      || (turn.recallExpectations?.length ?? 0) > 0,
  );
}

export function resetConversationOverridesToAuto(
  conversation: BrowserConversation,
): BrowserConversation {
  const next = cloneConversation(conversation);
  delete next.contextSlots;
  delete next.contextValidation;
  delete next.disabledAutoBehaviorChecks;
  delete next.behaviorChecks;
  delete next.maxExecutedTurns;
  delete next.multiBubbleSettleMs;

  next.turns = next.turns.map((turn) => {
    const cleaned: ConversationTurn = { ...turn };
    delete cleaned.nlu;
    delete cleaned.suppliesContext;
    delete cleaned.contextValidation;
    delete cleaned.behaviorChecks;
    delete cleaned.recallExpectations;
    return cleaned;
  });

  return next;
}
