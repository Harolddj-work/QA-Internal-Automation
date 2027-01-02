"use client";

import { useEffect, useRef, useState } from "react";
import { readyDependencySelection } from "../services/dependency-selection";
import { formatCredentialsForDisplay } from "@/infrastructure/security/qa-credentials";
import { Button } from "@/shared/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/shared/components/ui/dialog";
import { Input } from "@/shared/components/ui/input";
import { Progress } from "@/shared/components/ui/progress";
import { qaRequest, type CasePreparation, type LibraryCase, type QaCaseContent } from "@/modules/reviews/services/qa-workflow";
import { ticketCheckPrecondition } from "../../../../apps/worker/src/conversion/utils/zendesk-ticket-check";
import { socialPlan } from "../../../../apps/worker/src/qa/social-setup";
import { inferDynamicChannel } from "../../../../apps/worker/src/conversion/utils/dynamic-workflow";
import { dynamicQuestionsFromClarifications } from "../../../../apps/worker/src/conversion/utils/dynamic-synthesizer";
import { isLikelyCreatorCase } from "../../../../apps/worker/src/conversion/utils/project-context";
import { facebookPost } from "../../../../apps/worker/src/execution/facebook-page";
import { facebookPostQuestion, zendeskOrigin } from "../../../../apps/worker/src/conversion/utils/social-authoring";
import { isBrowserAuthoringUrl, savedBrowserAuthoringDestination, writeBrowserAuthoringAnswer, type BrowserAuthoringQuestion } from "../../../../apps/worker/src/conversion/utils/browser-authoring";
import { isReadyImportedDraft, partitionSelectionForExecution } from "../services/case-editor-state";

export interface SavedTicketReference {
  kind: "case" | "ticket";
  value: string;
  rawInputValue: string;
}

export function extractSavedTicketReference(item: LibraryCase, environmentId?: string): SavedTicketReference | null {
  const data = item.content.testData ?? "";
  const sourceMatch = data.match(/^\s*(?:ticket source case|social source case|submission case)\s*:\s*([^\r\n]+)$/im)?.[1]?.trim();
  if (sourceMatch) return { kind: "case", value: sourceMatch, rawInputValue: `case:${sourceMatch}` };
  const ticketIdMatch = data.match(/^\s*ticket id\s*:\s*([1-9]\d*)\s*$/im)?.[1]?.trim();
  if (ticketIdMatch) return { kind: "ticket", value: ticketIdMatch, rawInputValue: ticketIdMatch };
  const socialSource = item.content.socialSetup?.[environmentId || "default"]?.sourceCase?.trim();
  return socialSource ? { kind: "case", value: socialSource, rawInputValue: `case:${socialSource}` } : null;
}

export function BrowserPreparationQuestions({ open, cases, reviewIds, requestedIds, readyWithoutReview, preparation, endpoint, onClose, onPrepare, onEdit, onRunReady, onSharedSetup, zendeskSite, environmentId }: {
  zendeskSite?: string | undefined;
  environmentId?: string | undefined;
  open: boolean;
  cases: readonly LibraryCase[];
  reviewIds: readonly string[];
  requestedIds?: readonly string[];
  readyWithoutReview: readonly string[];
  preparation: Record<string, CasePreparation>;
  endpoint: string;
  onClose: () => void;
  onPrepare: (id: string, signal?: AbortSignal) => Promise<CasePreparation>;
  onEdit: (id: string) => void;
  onRunReady: (ids: string[]) => void;
  onSharedSetup?: () => void;
}) {
  open: boolean;
  cases: readonly LibraryCase[];
  reviewIds: readonly string[];
  requestedIds?: readonly string[] | undefined;
  readyWithoutReview: readonly string[];
  preparation: Readonly<Record<string, CasePreparation>>;
  endpoint: string;
  onClose: () => void;
  onPrepare: (id: string, signal?: AbortSignal, peerIds?: readonly string[]) => Promise<CasePreparation>;
  onEdit?: ((item: LibraryCase) => void) | undefined;
  onRunReady?: ((confirmedIds: string[]) => void) | undefined;
  onSharedSetup?: (() => void) | undefined;
}) {
  const [confirmed, setConfirmed] = useState<ReadonlyMap<string, boolean>>(() => new Map());
  const [confirmedOrder, setConfirmedOrder] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const remaining = reviewIds.filter(id => !confirmed.has(id));
  const item = cases.find(candidate => candidate.id === remaining[0]);
  const result = item ? preparation[item.id] : undefined;
  const done = confirmed.length === reviewIds.length;
  const reviewedReady = confirmed.filter(entry => entry.ready).map(entry => entry.id);
  const readyIds = readyDependencySelection(requestedIds ?? reviewIds, [...readyWithoutReview, ...reviewedReady], cases);

  function confirmOne(id: string, ready: boolean) {
    setConfirmed(previous => new Map(previous).set(id, ready));
    setConfirmedOrder(previous => [...previous.filter(x => x !== id), id]);
  }

  function goBack() {
    const lastId = confirmedOrder.at(-1);
    if (!lastId) return;
    setConfirmed(previous => {
      const next = new Map(previous);
      next.delete(lastId);
      return next;
    });
    setConfirmedOrder(previous => previous.slice(0, -1));
  }

  function confirmAll() {
    setConfirmed(previous => {
      const next = new Map(previous);
      for (const id of readyToConfirm) next.set(id, true);
      return next;
    });
    setConfirmedOrder(previous => [...previous, ...readyToConfirm.filter(id => !previous.includes(id))]);
  }

  return (
    <Dialog open={open} onOpenChange={next => { if (!next && !busy) onClose(); }}>
      <DialogContent
        size="lg"
        className="grid-cols-1 [overflow-wrap:anywhere] [&_button]:h-auto [&_button]:max-w-full [&_button]:whitespace-normal"
      >
        <DialogHeader className="pr-7">
          <DialogTitle>{done ? "Case review complete" : `Review case ${confirmed.size + 1} of ${reviewIds.length}`}</DialogTitle>
          <DialogDescription aria-live="polite">
            {done
              ? `${readyIds.length} ready to run. ${confirmed.size - reviewedReady.length} left out of execution.`
              : item ? `${item.case_key} · ${item.content.title}` : "Loading this test case from the library."}
          </DialogDescription>
        </DialogHeader>

        {item && onSharedSetup && (
          <Button type="button" variant="outline" disabled={busy} onClick={onSharedSetup}>Set up shared destinations together</Button>
        )}
        {item && (
          <CaseSetup
            key={item.id}
            item={item}
            cases={cases}
            allPreparation={preparation}
            preparation={result}
            endpoint={endpoint}
            zendeskSite={zendeskSite}
            environmentId={environmentId}
            busy={busy}
            setBusy={setBusy}
            onPrepare={onPrepare}
            onEdit={onEdit}
            onBack={confirmedOrder.length > 0 ? goBack : undefined}
            onConfirm={ready => confirmOne(item.id, ready)}
            onConfirmAll={readyToConfirm.length > 1 && canConfirm(item.id) ? confirmAll : undefined}
            readyCount={readyToConfirm.length}
            onClose={onClose}
          />
        )}
        {done && (
          <DialogFooter className="flex-wrap">
            {confirmedOrder.length > 0 && (
              <Button type="button" variant="outline" onClick={goBack}>Back</Button>
            )}
            <Button type="button" variant="outline" onClick={onClose}>Close</Button>
            {onRunReady && readyIds.length > 0 && (
              <Button type="button" onClick={() => onRunReady(readyIds)}>Run {readyIds.length} ready {readyIds.length === 1 ? "case" : "cases"}</Button>
            )}
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}

function CaseSetup({ item, cases, allPreparation, preparation, endpoint, busy, setBusy, onPrepare, onEdit, onBack, onConfirm, onConfirmAll, readyCount, onClose, zendeskSite, environmentId }: {
  zendeskSite?: string | undefined;
  environmentId?: string | undefined;
  item: LibraryCase;
  cases: readonly LibraryCase[];
  allPreparation: Readonly<Record<string, CasePreparation>>;
  preparation: CasePreparation | undefined;
  endpoint: string;
  busy: boolean;
  setBusy: (busy: boolean) => void;
  onPrepare: (id: string, signal?: AbortSignal, peerIds?: readonly string[]) => Promise<CasePreparation>;
  onEdit?: ((item: LibraryCase) => void) | undefined;
  onBack?: (() => void) | undefined;
  onConfirm: (ready: boolean) => void;
  onConfirmAll?: (() => void) | undefined;
  readyCount: number;
  onClose: () => void;
}) {
  const [answers, setAnswers] = useState<Partial<Record<BrowserAuthoringQuestion["field"], string>>>({});
  const [saved, setSaved] = useState(false);
  const [checking, setChecking] = useState(false);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  const [error, setError] = useState("");
  const result = preparation?.version === item.current_version ? preparation : undefined;
  const basePrompts = result?.browserQuestions ?? [];
  const inferredDynamicPrompts = result && result.status !== "READY"
    ? dynamicQuestionsFromClarifications(result.reasons)
    : [];
  const seenPromptFields = new Set(basePrompts.map(q => q.field));
  const prompts = [
    ...basePrompts,
    ...inferredDynamicPrompts.filter(q => !seenPromptFields.has(q.field)),
  ];
  const useConnectedSite = Boolean(zendeskSite);
  const questions = useConnectedSite ? prompts.filter(q => q.field !== "Zendesk URL") : prompts;
  const reasons = result?.reasons.filter(reason => !prompts.some(question => question.prompt === reason)) ?? [];
  const hasAnswers = questions.some(question => answers[question.field]?.trim());
  const ready = result?.status === "READY" && (!item.content.draft || isReadyImportedDraft(item, result));
  const skipped = result?.status === "SKIPPED";
  const expected = formatCredentialsForDisplay(item.content.expected);

  async function check(saveAnswers: boolean) {
    setBusy(true);
    setError("");
    try {
      let peerIds: string[] | undefined;
      if (saveAnswers) {
        const savedSharedChannel = questions.some(
          question => (question.field === "URL" || question.field === "Recipient") && Boolean(answers[question.field]?.trim()),
        );
        let { testData, expected } = item.content;
        for (const question of questions) {
          const answer = answers[question.field]?.trim();
          if (!answer) continue;
          if (question.sharedKey === facebookPostQuestion.sharedKey && !facebookPost(answer)) {
            throw new Error(facebookPostQuestion.prompt);
          }
          testData = writeBrowserAuthoringAnswer(testData, question.field, answer);
          if (!expected.trim() && question.field === "Expected text") expected = `The text ${JSON.stringify(answer)} is visible`;
          if (!expected.trim() && question.field === "Expected reply") expected = "The chatbot replies.";
        }
        if (prompts.some(q => q.field === "Zendesk URL") && !answers["Zendesk URL"]?.trim() && zendeskSite) {
          testData = writeBrowserAuthoringAnswer(testData, "Zendesk URL", zendeskSite);
        }
        const completeTicketSetup = item.content.draft && item.content.sourceFile && !item.content.precondition.trim()
          && questions.some(question => question.field === "Ticket reference");
        const clearImportedDraft = item.content.draft && item.content.sourceFile && !item.content.precondition.trim()
          && item.content.steps.trim() && item.content.expected.trim();
        await qaRequest(endpoint, {
          action: "save", id: item.id, key: item.case_key, version: item.current_version,
          content: {
            ...item.content,
            testData,
            expected,
            ...(completeTicketSetup ? { precondition: ticketCheckPrecondition, draft: false } : clearImportedDraft ? { draft: false } : {}),
          },
        });
        setSaved(true);
        setAnswers({});
        if (savedSharedChannel) {
          const currentChannel = inferDynamicChannel({
            channel: item.content.channel,
            testScenario: item.content.title,
            preCondition: item.content.precondition,
            testSteps: item.content.steps,
            expectedOutput: item.content.expected,
            testData,
            sourceSheet: item.content.sourceSheet,
          });
          peerIds = cases
            .filter(candidate => {
              if (candidate.id === item.id || candidate.retired || candidate.content.skipReason) return false;
              const candidatePrep = allPreparation[candidate.id];
              if (!candidatePrep || candidatePrep.status === "READY") return false;
              const candidatePrompts = [
                ...(candidatePrep.browserQuestions ?? []),
                ...dynamicQuestionsFromClarifications(candidatePrep.reasons),
              ];
              if (!candidatePrompts.some(q => q.field === "URL" || q.field === "Recipient")) return false;
              const candidateChannel = inferDynamicChannel({
                channel: candidate.content.channel,
                testScenario: candidate.content.title,
                preCondition: candidate.content.precondition,
                testSteps: candidate.content.steps,
                expectedOutput: candidate.content.expected,
                testData: candidate.content.testData,
                sourceSheet: candidate.content.sourceSheet,
              });
              return candidateChannel === currentChannel;
            })
            .map(candidate => candidate.id);
        }
      }
      controller.current = new AbortController();
      setChecking(true);
      await onPrepare(item.id, controller.current.signal, peerIds);
      setSaved(false);
    } catch (cause) {
      setError(controller.current?.signal.aborted ? "Preparation cancelled." : cause instanceof Error ? cause.message : "Could not check this case.");
    } finally {
      controller.current = null;
      setChecking(false);
      setBusy(false);
    }
  }

  return (
    <>
      <details className="rounded-md border p-3 text-sm">
        <summary className="cursor-pointer font-medium">Test data, steps and expected result</summary>
        <div className="mt-3 space-y-3 whitespace-pre-wrap">
          {item.content.testData.trim() && <div>
            <p className="font-medium">Test data</p>
            <p>{formatCredentialsForDisplay(item.content.testData)}</p>
          </div>}
          <div>
            <p className="font-medium">Test steps</p>
            <p>{formatCredentialsForDisplay(item.content.steps) || "No test steps entered."}</p>
          </div>
          <div>
            <p className="font-medium">Expected result</p>
            <p>{expected || "No expected result entered."}</p>
          </div>
        </div>
      </details>

      {result && !saved && (
        <div aria-live="polite" className="space-y-2 text-sm">
          <p className="font-medium">{ready ? "Ready to run" : skipped ? "Configured to skip" : "Needs attention before it can run"}</p>
          {ready && result.rewritten && (
            <div className="space-y-2">
              <p className="font-medium">Prepared actions</p>
              <ol className="list-decimal pl-5">
                {result.actions?.map((action, index) => <li key={index}>{action}</li>)}
              </ol>
              <p className="font-medium">Zendesk checks</p>
              <ul className="list-disc pl-5">
                {result.assertions?.map((check, index) => <li key={index}>{check}</li>)}
              </ul>
              {result.actions?.some(action => action.includes("{{QA_RUN_ID}}")) && (
                <p className="text-[var(--text-secondary)]">The worker replaces {"{{QA_RUN_ID}}"} with a fresh reference at run time.</p>
              )}
            </div>
          )}
          {reasons.length > 0 && (
            <ul className="list-disc space-y-1 pl-5 text-[var(--text-secondary)]">
              {reasons.map(reason => <li key={reason}>{reason}</li>)}
            </ul>
          )}
        </div>
      )}

      {!saved && !questions.some(q => q.field === "Ticket reference") && (
        <TicketSourceEditor
          item={item}
          cases={cases}
          endpoint={endpoint}
          environmentId={environmentId}
          canEdit={Boolean(onEdit)}
          disabled={busy}
          onPrepare={onPrepare}
        />
      )}

      {!saved && questions.map((question, index) => {
        const suggestions = new Set<string>();
        if (question.sharedKey) {
          const channelPrefix = question.sharedKey.startsWith("channel:")
            ? question.sharedKey.slice("channel:".length)
            : undefined;
          for (const candidate of cases) {
            if (candidate.id === item.id) continue;
            const { channel, testData, steps, expected } = candidate.content;
            const destination = savedBrowserAuthoringDestination({ channel, testData, testSteps: steps, expectedOutput: expected });
            if (destination && destination.key === question.sharedKey) suggestions.add(destination.url);
            if (channelPrefix) {
              const candidateChannel = inferDynamicChannel({
                channel,
                testScenario: candidate.content.title,
                preCondition: candidate.content.precondition,
                testSteps: steps,
                expectedOutput: expected,
                testData,
                sourceSheet: candidate.content.sourceSheet,
              });
              if (candidateChannel === channelPrefix) {
                const candidateUrl = testData.match(/^\s*(?:customer\s+url|url)\s*:\s*(\S+)\s*$/im)?.[1]?.trim();
                if (candidateUrl && isBrowserAuthoringUrl(candidateUrl) && !zendeskOrigin(candidateUrl)) {
                  suggestions.add(candidateUrl);
                }
              }
            }
          }
        }
        if (question.field === "Zendesk URL" && zendeskSite) suggestions.add("https://" + zendeskSite + ".zendesk.com");
        const suggestion = suggestions.size === 1 ? [...suggestions][0] : undefined;
        const sources = question.field === "Ticket reference" ? listTicketCreationSources(item, cases, environmentId) : [];
        const answer = answers[question.field] ?? "";
        const selected = answer.startsWith("case:");
        const placeholder = question.field === "Ticket reference"
          ? "Ticket ID"
          : question.sharedKey === facebookPostQuestion.sharedKey || question.sharedKey === "channel:facebook_post"
            ? "https://www.facebook.com/…/posts/…"
            : question.sharedKey === "channel:facebook_messenger"
              ? "https://www.facebook.com/messages/t/…"
              : question.sharedKey === "channel:instagram_dm"
                ? "https://www.instagram.com/direct/t/… or https://www.instagram.com/…"
                : question.sharedKey === "channel:instagram_comment"
                  ? "https://www.instagram.com/p/…"
                  : question.field === "URL"
                    ? "https://…"
                    : undefined;
        return (
          <div key={question.field} className="space-y-1.5">
            <label htmlFor={`browser-answer-${index}`} className="block text-sm font-medium">{question.prompt}</label>
            <Input
              id={`browser-answer-${index}`}
              className="min-w-0"
              type={question.field === "URL" ? "url" : question.field === "Recipient" ? "email" : "text"}
              value={selected ? "" : answer}
              placeholder={placeholder}
              maxLength={1500}
              disabled={busy || !onEdit}
              onChange={event => {
                const value = event.target.value;
                setAnswers(previous => ({ ...previous, [question.field]: value }));
              }}
            />
            {sources.length > 0 && (
              <select
                aria-label="Ticket creation case"
                className="w-full min-w-0 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-2 text-sm"
                disabled={busy || !onEdit}
                value={selected ? answer : ""}
                onChange={event => {
                  const value = event.target.value;
                  setAnswers(previous => ({ ...previous, "Ticket reference": value }));
                }}
              >
                <option value="">Or select a ticket creation case</option>
                {sources.map(source => <option key={source.id} value={"case:" + source.case_key}>{source.case_key} · {source.content.title}</option>)}
              </select>
            )}
            {onEdit && suggestion && !answers[question.field]?.trim() && (
              <Button type="button" size="sm" variant="ghost" disabled={busy} title={suggestion} onClick={() => {
                setAnswers(previous => ({ ...previous, [question.field]: suggestion }));
              }}>{question.field === "Zendesk URL" ? "Use connected Zendesk account" : "Use URL from another case"}</Button>
            )}
          </div>
        );
      })}

      {busy && (
        <div className="space-y-2">
          <p role="status" className="text-sm">{checking ? "Preparing browser actions..." : "Saving answers..."}</p>
          <Progress indeterminate aria-label="Preparing this case" />
        </div>
      )}
      {error && <p role="alert" className="text-sm text-[var(--status-fail-fg)]">{error}</p>}
      <DialogFooter className="flex-wrap">
        {checking && <Button type="button" variant="outline" onClick={() => controller.current?.abort()}>Cancel preparation</Button>}
        {onBack && !checking && <Button type="button" variant="outline" disabled={busy} onClick={onBack}>Back</Button>}
        <Button type="button" variant="outline" disabled={busy} onClick={onClose}>Close</Button>
        {onEdit && !saved && <Button type="button" variant="outline" disabled={busy} onClick={() => onEdit(item)}>Edit case</Button>}
        {(!result || saved) ? (
          <Button type="button" disabled={busy} onClick={() => void check(false)}>Check case setup</Button>
        ) : (
          <>
            {onEdit && hasAnswers && <Button type="button" disabled={busy} onClick={() => void check(true)}>Save answers and check</Button>}
            <Button type="button" variant={hasAnswers || onConfirmAll ? "outline" : "default"} disabled={busy || hasAnswers} onClick={() => onConfirm(ready)}>
              {ready ? "Confirm and continue" : "Leave out and continue"}
            </Button>
            {onConfirmAll && (
              <Button type="button" disabled={busy || hasAnswers} onClick={onConfirmAll}>
                Confirm all ready cases ({readyCount})
              </Button>
            )}
          </>
        )}
      </DialogFooter>
    </>
  );
}
