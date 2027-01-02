import { setTimeout as delay } from "node:timers/promises";
import type { Page } from "playwright";
import {
  browserAccountForDynamicChannel,
  dynamicChannelLabel,
  type DynamicChannel,
  type DynamicStep,
} from "@qa/backend/contracts/conversion/utils/dynamic-workflow";
import { assertApprovedUrl, type Observation } from "./browser.ts";
import {
  sendCustomerInteraction,
  submitCustomerCsat,
  verifyCustomerReply,
} from "./channel-adapters.ts";
import { facebookPost } from "@qa/backend/contracts/execution/facebook-page";
import { facebookMessagesUrl, facebookMessengerThreadId } from "@qa/backend/contracts/execution/browser-account-session";
import type { RunnerOptions } from "./runner.ts";
import { SubmittedTicketLookupError } from "./zendesk-api.ts";
import {
  findMatchingViewForTicket,
  openTicketEventsInZendeskUi,
  openTicketInZendeskUi,
  openView,
  zendeskClient,
} from "./zendesk-ticket-check.ts";
import {
  asRecord,
  asRecords,
  availabilityChannelFor,
  correlateZendeskTicket,
  discoverSlaPriority,
  dynamicWorkflowPreflight,
  ensure,
  inspectAgentAvailability,
  loadTicketSnapshot,
  needsAgentUi,
  normalizeAgentStatusName,
  normalizeText,
  positiveId,
  resolveAgentStatus,
  resolveZendeskOrigin,
  type DynamicAction,
  type DynamicCheck,
  type DynamicWorkflowRunResult,
  type RecordData,
  type ReportProgress,
  type RoutingContext,
  type TicketSnapshot,
} from "./dynamic-workflow/zendesk-routing.ts";
import {
  extractMissingRequiredFieldFromBanner,
  fillVisibleAsteriskRequiredFields,
  resolveSemanticTarget,
  scrollToCenter,
  setZendeskFieldInUi,
  submitZendeskTicketWithStatus,
  switchComposerToPublicReply,
} from "./dynamic-workflow/zendesk-agent-ui.ts";
import { evaluateDynamicCheck } from "./dynamic-workflow/check-evaluator.ts";

export { dynamicWorkflowPreflight, type DynamicWorkflowRunResult };

export async function runDynamicWorkflow(
  page: Page,
  action: DynamicAction,
  checks: readonly DynamicCheck[],
  options: RunnerOptions,
  report?: ReportProgress,
): Promise<DynamicWorkflowRunResult> {
  const navUrl = URL.parse(page.url())?.href;
  dynamicWorkflowPreflight(action, navUrl, options, checks);

  const zendeskOrigin = action.usesZendesk ? resolveZendeskOrigin(action, navUrl, options) : undefined;
  const zendesk = zendeskOrigin ? await zendeskClient(page, zendeskOrigin, options, Boolean(options.storageState)) : undefined;

  // Prepare Agent A / Agent B availability changes with guaranteed restoration in finally
  const statusRestorers: Array<() => Promise<void>> = [];
  let routingCtx: RoutingContext | undefined;

  const statusSteps = action.steps.filter((s): s is Extract<DynamicStep, { op: "setAgentStatus" }> => s.op === "setAgentStatus");
  const availChannel = availabilityChannelFor(action.channel);

  try {
    if (statusSteps.length > 0 && zendeskOrigin && zendesk) {
      let agentAInfo: Awaited<ReturnType<typeof resolveAgentStatus>> | undefined;
      let agentBInfo: Awaited<ReturnType<typeof resolveAgentStatus>> | undefined;

      for (const step of statusSteps) {
        if (step.actor === "agent_a") {
          const agentAClient = await zendeskClient(page, zendeskOrigin, options, true, true);
          await report?.(`Setting Agent A status to "${step.status}"...`);
          agentAInfo = await resolveAgentStatus(agentAClient, step.status, availChannel, "Agent A");
          await agentAClient("/api/v2/agent_availabilities/agent_statuses/agents/me", agentAInfo.statusId);
          const restoreId = agentAInfo.currentStatusId;
          if (restoreId && restoreId !== agentAInfo.statusId) {
            statusRestorers.push(async () => {
              await agentAClient("/api/v2/agent_availabilities/agent_statuses/agents/me", restoreId).catch(() => undefined);
            });
          }
        } else {
          ensure(options.transferStorageState, "Connect Agent B (Transfer Only) in Workbook → Connections.");
          const agentBClient = await zendeskClient(page, zendeskOrigin, { ...options, storageState: options.transferStorageState }, true, true);
          await report?.(`Setting Agent B status to "${step.status}"...`);
          agentBInfo = await resolveAgentStatus(agentBClient, step.status, availChannel, "Agent B (Transfer Only)");
          await agentBClient("/api/v2/agent_availabilities/agent_statuses/agents/me", agentBInfo.statusId);
          const restoreId = agentBInfo.currentStatusId;
          if (restoreId && restoreId !== agentBInfo.statusId) {
            statusRestorers.push(async () => {
              await agentBClient("/api/v2/agent_availabilities/agent_statuses/agents/me", restoreId).catch(() => undefined);
            });
          }
        }
      }

      if (agentAInfo && agentBInfo && agentAInfo.agentId === agentBInfo.agentId) {
        throw new SubmittedTicketLookupError(
          `Agent A and Agent B (Transfer Only) are signed in as the same Zendesk user (#${agentAInfo.agentId}). Sign in with a second, separate Zendesk agent account for Agent B in Workbook → Connections.`,
        );
      }

      if (agentAInfo) {
        const availA = await inspectAgentAvailability(zendesk, agentAInfo.agentId, availChannel);
        if (availA.maxCapacity !== null && availA.workItems >= availA.maxCapacity) {
          const agentLabel = agentAInfo.agentName ? `Agent A (${agentAInfo.agentName})` : "Agent A";
          const qaReason = `${agentLabel} is Online, but their Zendesk queue is already at full capacity (${availA.workItems} of ${availA.maxCapacity} active tickets). Zendesk cannot assign a new test ticket until existing tickets in their queue are solved/closed or unassigned backlog tickets are cleared.`;
          const outcomes: Observation[] = checks.map((check, idx) => ({
            passed: false,
            detail: idx === 0 || check.kind === "routing" || check.kind === "assignment"
              ? qaReason
              : `Not checked because ${agentLabel}'s Zendesk queue is already at full capacity (${availA.workItems} of ${availA.maxCapacity} active tickets).`,
          }));
          return {
            outcomes,
            detail: qaReason,
          };
        }
        routingCtx = {
          agentAId: agentAInfo.agentId,
          ...(agentAInfo.agentName ? { agentAName: agentAInfo.agentName } : {}),
          agentAStatus: availA.status || agentAInfo.statusName.toLowerCase(),
          agentALoad: availA.workItems,
          agentACapacity: availA.maxCapacity,
          agentAGroups: availA.groups,
          agentASkills: availA.skills,
          ...(agentBInfo
            ? {
              agentBId: agentBInfo.agentId,
              ...(agentBInfo.agentName ? { agentBName: agentBInfo.agentName } : {}),
              agentBStatus: agentBInfo.statusName.toLowerCase(),
            }
            : {}),
          agentBAssigned: false,
        };
      }
    }

    let snapshot: TicketSnapshot | undefined;
    let createdInRun = false;
    const state: {
      sentReplyText?: string;
      customerReplyVerified?: boolean;
      csatSubmittedRating?: string;
      csatSubmittedComment?: string;
      eventsOpened?: boolean;
      escalatedFormName?: string;
      appliedMacroTitle?: string;
      sessionEndedClicked?: boolean;
    } = {};

    const ensureTicketOpen = async () => {
      if (!snapshot && zendesk) {
        snapshot = await correlateZendeskTicket(zendesk, action, createdInRun, options, report);
      }
      if (snapshot && zendeskOrigin && options.storageState && typeof page.goto === "function") {
        await openTicketInZendeskUi(page, zendeskOrigin, snapshot.id, Math.max(options.timeout, options.assertionTimeout), options.signal);
      }
    };

    for (const step of action.steps) {
      options.signal?.throwIfAborted();
      try {
      switch (step.op) {
        case "setAgentStatus":
          // Already applied above with guaranteed restoration
          break;

        case "customerSend": {
          const text = step.text || action.message || `QA automated test ${action.reference ?? ""}`.trim();
          const destUrl = step.destinationUrl || action.customerUrl;
          await report?.(`Sending customer interaction via ${dynamicChannelLabel(step.channel)}...`);
          const summary = await sendCustomerInteraction(page, {
            channel: step.channel,
            url: destUrl,
            message: text,
            reference: action.reference,
            recipient: step.recipient || action.params.recipient || action.params.to,
            subject: step.subject || action.params.subject,
          }, options);
          createdInRun = true;
          await report?.(summary);
          break;
        }

        case "correlateTicket": {
          ensure(zendesk, "Zendesk client is required to correlate the ticket.");
          if (step.strategy === "linked_case" && !action.ticketId && !step.ticketId) {
            throw new SubmittedTicketLookupError(
              `Select the ticket creation case ${step.sourceCase ?? action.sourceCaseKey ?? "upstream"} in the same run.`,
            );
          }
          const effectiveAction = step.ticketId ? { ...action, ticketId: step.ticketId } : action;
          snapshot = await correlateZendeskTicket(zendesk, effectiveAction, createdInRun, options, report);
          await report?.(`Correlated Zendesk ticket #${snapshot.id}.`);
          break;
        }

        case "observeOffer": {
          ensure(zendesk && zendeskOrigin, "Zendesk is required to observe Omnichannel offer.");
          if (typeof page.goto === "function" && !page.url().startsWith(zendeskOrigin)) {
            await page.goto(`${zendeskOrigin}/agent/`, { waitUntil: "domcontentloaded", timeout: options.timeout });
          }
          const offerDeadline = Date.now() + 20_000;
          while (Date.now() < offerDeadline) {
            options.signal?.throwIfAborted();
            const acceptBtn = page.getByRole("button", { name: /^accept$/i }).filter({ visible: true }).first();
            if (step.accept && await acceptBtn.isVisible({ timeout: 500 }).catch(() => false)) {
              await acceptBtn.click({ timeout: options.timeout });
              await delay(1500, undefined, { signal: options.signal });
              break;
            }
            if (snapshot) {
              snapshot = await loadTicketSnapshot(zendesk, snapshot.id);
              if (snapshot.ticket.assignee_id) break;
            }
            await delay(1500, undefined, { signal: options.signal });
          }
          break;
        }

        case "openTicket":
          await ensureTicketOpen();
          break;

        case "openTicketEvents":
          await ensureTicketOpen();
          state.eventsOpened = await openTicketEventsInZendeskUi(page, options.timeout, options.signal);
          break;

        case "openView": {
          ensure(zendesk && zendeskOrigin, "Zendesk is required to open a view.");
          if (snapshot) {
            const resolved = await findMatchingViewForTicket(zendesk, step.viewName, snapshot.id, undefined, options.signal);
            await openView(page, resolved.view.title, resolved.view.id, zendeskOrigin, options.timeout, options.signal);
          }
          break;
        }

        case "switchForm": {
          await ensureTicketOpen();
          ensure(zendesk && snapshot, "A ticket is required to switch ticket forms.");
          const formsResp = await zendesk("/api/v2/ticket_forms.json").catch(() => ({ ticket_forms: [] }));
          const forms = asRecords(formsResp.ticket_forms).filter(f => f.active !== false);
          const wanted = normalizeText(step.formName);
          const matched = forms.find(f => normalizeText(String(f.name ?? "")) === wanted)
            ?? forms.find(f => normalizeText(String(f.name ?? "")).includes(wanted))
            ?? forms.find(f => /escalat/i.test(wanted) && /escalat|non[- ]?fcr/i.test(String(f.name ?? "")));
          if (matched?.name) {
            state.escalatedFormName = String(matched.name);
            await setZendeskFieldInUi(page, "Form", String(matched.name), options.timeout, options.signal);
          }
          break;
        }

        case "applyMacro": {
          await ensureTicketOpen();
          ensure(zendesk, "Zendesk is required to apply a macro.");
          const macrosResp = await zendesk("/api/v2/macros/active.json").catch(() => ({ macros: [] }));
          const macros = asRecords(macrosResp.macros);
          const query = normalizeText(step.macroQuery || step.category || "fcr");
          const chosen = macros.find(m => normalizeText(String(m.title ?? "")).includes(query))
            ?? macros[0];
          if (chosen?.title) {
            const fullTitle = String(chosen.title);
            const leafTitle = fullTitle.split("::").map(part => part.trim()).filter(Boolean).at(-1) ?? fullTitle;
            state.appliedMacroTitle = fullTitle;
            await report?.(`Applying Zendesk macro "${leafTitle}"...`);

            const macroTrigger = page.locator([
              '[data-test-id="ticket-footer-macro-menu-autocomplete"]',
              'button[aria-label*="Apply macro" i]',
              'input[placeholder*="Apply macro" i]',
            ].join(", "))
              .or(page.getByRole("button", { name: /apply macro/i }))
              .or(page.getByText("Apply macro", { exact: true }))
              .filter({ visible: true })
              .first();

            if (await macroTrigger.isVisible({ timeout: 5000 }).catch(() => false)) {
              await macroTrigger.click({ timeout: options.timeout });
              await delay(400, undefined, { signal: options.signal });

              // Type the leaf macro title into the active macro search input
              const searchBox = page.locator([
                '[data-test-id="ticket-footer-macro-menu-autocomplete"] input:visible',
                'input[placeholder*="Apply macro" i]:visible',
                'input[aria-label*="Apply macro" i]:visible',
                'input[aria-autocomplete="list"]:visible',
              ].join(", ")).first();
              if (await searchBox.isVisible({ timeout: 1000 }).catch(() => false)) {
                await searchBox.fill(leafTitle, { timeout: 3000 }).catch(() => undefined);
              } else {
                await page.keyboard?.type(leafTitle, { delay: 15 }).catch(() => undefined);
              }
              await delay(600, undefined, { signal: options.signal });

              const leafExact = new RegExp(`^${leafTitle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i");
              const item = page.getByRole("option", { name: leafExact })
                .or(page.getByRole("menuitem", { name: leafExact }))
                .or(page.getByText(leafTitle, { exact: true }))
                .or(page.getByText(leafTitle, { exact: false }))
                .filter({ visible: true })
                .first();
              if (await item.isVisible({ timeout: 3000 }).catch(() => false)) {
                await item.click({ timeout: Math.min(options.timeout, 5000) });
                await delay(800, undefined, { signal: options.signal });
              } else {
                // Fallback: press Enter on the top filtered match, or close via Escape
                await page.keyboard?.press("Enter").catch(() => undefined);
                await delay(500, undefined, { signal: options.signal });
                await page.keyboard?.press("Escape").catch(() => undefined);
                await delay(250, undefined, { signal: options.signal });
              }
            }
          }
          break;
        }

        case "fillRequiredFields": {
          await ensureTicketOpen();
          ensure(zendesk && snapshot, "A ticket is required to complete required fields.");

          // Ensure ticket has an assignee ("take it") since Assignee* is required before solving/closing
          if (!snapshot.ticket.assignee_id) {
            const takeIt = page.getByRole("button", { name: /^take it$/i })
              .or(page.getByText("take it", { exact: true }))
              .filter({ visible: true })
              .first();
            if (await takeIt.isVisible({ timeout: 1500 }).catch(() => false)) {
              await scrollToCenter(takeIt);
              await takeIt.click({ timeout: 4000 }).catch(() => undefined);
              await delay(300, undefined, { signal: options.signal });
            }
          }

          const formId = Number(snapshot.ticket.ticket_form_id);
          const formResp = formId > 0 ? await zendesk(`/api/v2/ticket_forms/${formId}.json`).catch(() => ({} as RecordData)) : ({} as RecordData);
          const form = asRecord(formResp.ticket_form);
          const formFieldIds = Array.isArray(form.ticket_field_ids) ? form.ticket_field_ids.map(Number) : [];
          const fieldsResp = await zendesk("/api/v2/ticket_fields.json").catch(() => ({ ticket_fields: [] }));
          const defsById = new Map<number, RecordData>();
          for (const def of asRecords(fieldsResp.ticket_fields)) {
            if (Number.isSafeInteger(Number(def.id))) defsById.set(Number(def.id), def);
          }
          const customFields = asRecords(snapshot.ticket.custom_fields);
          const systemTypes = new Set(["subject", "description", "status", "tickettype", "group", "assignee", "requester"]);
          for (const fid of formFieldIds) {
            const def = defsById.get(fid);
            if (!def || def.required !== true || def.active === false) continue;
            const fieldType = String(def.type ?? "").toLowerCase();
            if (systemTypes.has(fieldType)) continue;
            const title = String(def.title ?? "").trim();
            if (!title) continue;
            const existing = customFields.find(c => Number(c.id) === fid)?.value;
            if (existing !== null && existing !== undefined && String(existing).trim() !== "" && String(existing).trim() !== "-") continue;
            const overrideVal = step.overrides?.[title];
            const optionsList = asRecords(def.custom_field_options);
            const chosenValue = overrideVal
              || String(optionsList[0]?.name ?? optionsList[0]?.value ?? "QA Automated");
            await setZendeskFieldInUi(page, title, chosenValue, options.timeout, options.signal, {
              skipIfPopulated: true,
              allowFirstOption: !overrideVal,
            });
          }
          // Also auto-fill any conditional required fields marked with "*" in the live ticket form DOM
          await fillVisibleAsteriskRequiredFields(page, options.timeout, options.signal, step.overrides);
          break;
        }

        case "setField": {
          await ensureTicketOpen();
          ensure(zendesk && snapshot, "A ticket is required to set a ticket field.");
          let valueToSet = step.value;
          if (!valueToSet && normalizeText(step.fieldName) === "priority" && action.params["auto priority"] !== "yes") {
            const currentPriority = String(snapshot.ticket.priority ?? "").trim();
            if (!currentPriority) {
              valueToSet = await discoverSlaPriority(zendesk);
              if (valueToSet) {
                valueToSet = valueToSet.charAt(0).toUpperCase() + valueToSet.slice(1);
                await report?.(`Setting Priority to "${valueToSet}" so Zendesk attaches the matching SLA policy.`);
              }
            }
          }
          if (valueToSet) {
            const changed = await setZendeskFieldInUi(page, step.fieldName, valueToSet, options.timeout, options.signal);
            if (changed) {
              const currentStatus = String(snapshot.ticket.status ?? "open") as "new" | "open" | "pending" | "hold" | "solved" | "closed";
              await submitZendeskTicketWithStatus(page, currentStatus === "new" ? "open" : currentStatus, options.timeout, options.signal);
              snapshot = await loadTicketSnapshot(zendesk, snapshot.id);
            }
          }
          break;
        }

        case "sendPublicReply": {
          await ensureTicketOpen();
          const replyText = step.text
            || action.params["public reply"]
            || `QA automated public reply ${action.reference ?? ""}`.trim();
          state.sentReplyText = replyText;

          await switchComposerToPublicReply(page, options.timeout, options.signal);

          const composer = page.locator([
            '[data-test-id="omnicomposer-rich-text-ckeditor"][contenteditable="true"]',
            '[data-test-id="omnicomposer-rich-text-ckeditor"] [contenteditable="true"]',
            '[data-test-id="omnicomposer-rich-text-ckeditor"] .ck-content',
            '[data-test-id="omnicomposer-textarea"]',
            '[role="textbox"][aria-label*="Public reply" i]',
            '[role="textbox"][aria-label*="Reply" i]',
            '[role="textbox"][aria-label*="Comment" i]',
            '[role="textbox"][contenteditable="true"]',
            '.ck-editor__editable[contenteditable="true"]',
          ].join(", ")).filter({ visible: true }).last();
          await composer.waitFor({ state: "visible", timeout: options.timeout });
          await scrollToCenter(composer);
          await composer.click({ timeout: options.timeout });
          await composer.fill(replyText, { timeout: options.timeout }).catch(async () => {
            await page.keyboard?.insertText(replyText);
          });
          const hasExplicitStatusStep = action.steps.some(s => s.op === "setStatus");
          if (!hasExplicitStatusStep) {
            const sendBtn = page.getByRole("button", { name: /^send$/i })
              .or(page.getByRole("button", { name: /^submit(?:\s+as\s+.+)?$/i }))
              .filter({ visible: true })
              .first();
            await sendBtn.click({ timeout: options.timeout });
            await delay(1200, undefined, { signal: options.signal });
          }
          break;
        }

        case "setStatus": {
          await ensureTicketOpen();
          await submitZendeskTicketWithStatus(page, step.status, options.timeout, options.signal);
          if (zendesk && snapshot) {
            await delay(1000, undefined, { signal: options.signal });
            snapshot = await loadTicketSnapshot(zendesk, snapshot.id);
          }
          break;
        }

        case "endSession": {
          await ensureTicketOpen();
          const endBtn = page.getByRole("button", { name: /^(?:end session|end conversation|close session)$/i })
            .filter({ visible: true })
            .first();
          if (await endBtn.isVisible({ timeout: 3000 }).catch(() => false)) {
            await endBtn.click({ timeout: options.timeout });
            const confirm = page.getByRole("button", { name: /^(?:end session|confirm|yes|end)$/i }).filter({ visible: true }).last();
            if (await confirm.isVisible({ timeout: 2000 }).catch(() => false)) {
              await confirm.click({ timeout: options.timeout });
            }
            state.sessionEndedClicked = true;
            await delay(1500, undefined, { signal: options.signal });
          }
          if (zendesk && snapshot) {
            snapshot = await loadTicketSnapshot(zendesk, snapshot.id);
          }
          break;
        }

        case "customerVerifyReply": {
          const expectedReply = step.expectedText || state.sentReplyText || action.params["public reply"] || "";
          if (expectedReply) {
            await report?.(`Verifying agent reply on customer ${dynamicChannelLabel(step.channel)}...`);
            await verifyCustomerReply(page, {
              channel: step.channel,
              url: action.customerUrl,
              expectedReply,
              subject: action.params.subject,
            }, options);
            state.customerReplyVerified = true;
          }
          break;
        }

        case "customerSubmitCsat": {
          await report?.(`Submitting ${step.rating} CSAT rating via ${dynamicChannelLabel(step.channel)}...`);
          const submitted = await submitCustomerCsat(page, {
            channel: step.channel,
            url: action.customerUrl,
            rating: step.rating,
            comment: step.comment,
          }, options);
          state.csatSubmittedRating = submitted.ratingClicked;
          if (step.comment) state.csatSubmittedComment = step.comment;
          await delay(2000, undefined, { signal: options.signal });
          if (zendesk && snapshot) {
            snapshot = await loadTicketSnapshot(zendesk, snapshot.id);
          }
          break;
        }

        case "navigate": {
          assertApprovedUrl(step.url, options.origins);
          await page.goto(step.url, { waitUntil: "domcontentloaded", timeout: options.timeout });
          break;
        }

        case "clickSemantic": {
          const loc = await resolveSemanticTarget(page, step.target, step.role);
          await loc.click({ timeout: options.timeout });
          break;
        }

        case "fillSemantic": {
          const loc = await resolveSemanticTarget(page, step.target);
          await loc.fill(step.value, { timeout: options.timeout });
          break;
        }

        case "selectSemantic": {
          const loc = await resolveSemanticTarget(page, step.target);
          const tag = await loc.evaluate(el => el.tagName.toLowerCase()).catch(() => "");
          if (tag === "select") {
            await loc.selectOption({ label: step.option }, { timeout: options.timeout }).catch(async () => {
              await loc.selectOption(step.option, { timeout: options.timeout });
            });
          } else {
            await loc.click({ timeout: options.timeout });
            const opt = page.getByRole("option", { name: new RegExp(`^${step.option.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i") })
              .or(page.getByText(step.option, { exact: true }))
              .filter({ visible: true })
              .first();
            await opt.click({ timeout: options.timeout });
          }
          break;
        }

        case "waitVisible": {
          const loc = await resolveSemanticTarget(page, step.target);
          await loc.waitFor({ state: "visible", timeout: options.timeout });
          break;
        }
      }
      } catch (stepError) {
        if (stepError instanceof SubmittedTicketLookupError) throw stepError;
        const msg = stepError instanceof Error ? stepError.message.split("\n")[0] : String(stepError);
        throw new SubmittedTicketLookupError(`Step "${step.op}" failed: ${msg}`);
      }
    }

    // If routing or assignment check is requested and ticket is still unassigned, keep Agent A online up to 45s polling every 2s.
    const wantsRoutingPoll = checks.some(c => c.kind === "routing" || c.kind === "assignment");
    if (wantsRoutingPoll && zendesk && snapshot && !snapshot.ticket.assignee_id) {
      const routeDeadline = Date.now() + 45_000;
      await report?.(`Waiting up to 45s for Omnichannel routing on Zendesk ticket #${snapshot.id}...`);
      while (Date.now() < routeDeadline) {
        options.signal?.throwIfAborted();
        await delay(2000, undefined, { signal: options.signal });
        snapshot = await loadTicketSnapshot(zendesk, snapshot.id);
        if (snapshot.ticket.assignee_id) break;
      }
    } else if (zendesk && snapshot) {
      // Refresh ticket snapshot before evaluating assertions
      snapshot = await loadTicketSnapshot(zendesk, snapshot.id);
    }

    // Open ticket in Zendesk UI (and Events panel when helpful) for visual screenshot evidence
    const needsEventsPanel = checks.some(c =>
      ["events", "schedule", "trigger", "tags", "sla", "csat_sent", "csat_rating", "csat_feedback", "session_ended", "routing"].includes(c.kind),
    );
    if (snapshot && zendeskOrigin && options.storageState && typeof page.goto === "function") {
      const checksOnlyView = checks.length > 0 && checks.every(c => c.kind === "view");
      if (!checksOnlyView) {
        await openTicketInZendeskUi(page, zendeskOrigin, snapshot.id, Math.max(options.timeout, options.assertionTimeout), options.signal).catch(() => undefined);
        if (needsEventsPanel && !state.eventsOpened) {
          state.eventsOpened = await openTicketEventsInZendeskUi(page, options.timeout, options.signal);
        }
      }
    }

    const outcomes: Observation[] = [];
    for (const check of checks) {
      const outcome = await evaluateDynamicCheck(page, zendesk, action, check, snapshot, routingCtx, state, options);
      outcomes.push(outcome);
    }

    // Open Ticket Events on any failure so QA screenshot includes full trigger/schedule/tag context
    if (snapshot && zendeskOrigin && options.storageState && !state.eventsOpened && outcomes.some(o => !o.passed)) {
      await openTicketInZendeskUi(page, zendeskOrigin, snapshot.id, Math.min(options.timeout, 8000), options.signal).catch(() => undefined);
      await openTicketEventsInZendeskUi(page, Math.min(options.timeout, 5000), options.signal).catch(() => false);
    }

    let requesterName: string | undefined;
    if (zendesk && snapshot?.ticket.requester_id) {
      try {
        const u = asRecord((await zendesk(`/api/v2/users/${positiveId(snapshot.ticket.requester_id)}.json`)).user);
        if (typeof u.name === "string" && u.name.trim()) requesterName = u.name.trim();
      } catch {
        // optional
      }
    }

    return {
      ...(snapshot ? { id: snapshot.id } : {}),
      ...(requesterName ? { requesterName } : {}),
      outcomes,
      detail: snapshot ? `Completed dynamic workflow on Zendesk ticket #${snapshot.id}.` : "Completed dynamic browser workflow.",
    };
  } finally {
    for (const restore of statusRestorers.reverse()) {
      await restore().catch(() => undefined);
    }
  }
}

