"use client";

import { useEffect, useRef, useState } from "react";
import { formatCredentialsForDisplay } from "@/infrastructure/security/qa-credentials";
import { Button } from "@/shared/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/shared/components/ui/dialog";
import { Input } from "@/shared/components/ui/input";
import { Progress } from "@/shared/components/ui/progress";
import { qaRequest, type CasePreparation, type LibraryCase } from "@/modules/reviews/services/qa-workflow";
import { ticketCheckPrecondition } from "../../../../apps/worker/src/conversion/utils/zendesk-ticket-check";
import { socialPlan } from "../../../../apps/worker/src/qa/social-setup";
import { facebookPost } from "../../../../apps/worker/src/execution/facebook-page";
import { facebookPostQuestion } from "../../../../apps/worker/src/conversion/utils/social-authoring";
import { savedBrowserAuthoringDestination, writeBrowserAuthoringAnswer, type BrowserAuthoringQuestion } from "../../../../apps/worker/src/conversion/utils/browser-authoring";
import { partitionSelectionForExecution } from "../services/case-editor-state";

export function BrowserPreparationQuestions({ open, cases, reviewIds, readyWithoutReview, preparation, endpoint, onClose, onPrepare, onEdit, onRunReady, onSharedSetup, zendeskSite, environmentId }: {
  zendeskSite?: string | undefined;
  environmentId?: string | undefined;
  open: boolean;
  cases: readonly LibraryCase[];
  reviewIds: readonly string[];
  readyWithoutReview: readonly string[];
  preparation: Readonly<Record<string, CasePreparation>>;
  endpoint: string;
  onClose: () => void;
  onPrepare: (id: string, signal?: AbortSignal) => Promise<CasePreparation>;
  onEdit?: ((item: LibraryCase) => void) | undefined;
  onRunReady?: ((confirmedIds: string[]) => void) | undefined;
  onSharedSetup?: (() => void) | undefined;
}) {
  const [confirmed, setConfirmed] = useState<ReadonlyMap<string, boolean>>(() => new Map());
  const [busy, setBusy] = useState(false);
  const remaining = reviewIds.filter(id => !confirmed.has(id));
  const item = cases.find(candidate => candidate.id === remaining[0]);
  const result = item ? preparation[item.id] : undefined;
  const done = remaining.length === 0;
  const runnable = new Set(partitionSelectionForExecution(cases, preparation).runnable.map(candidate => candidate.id));
  const canConfirm = (id: string) => runnable.has(id) && preparation[id]?.status === "READY"
    && !preparation[id]?.browserQuestions?.length;
  const readyToConfirm = remaining.filter(canConfirm);
  const reviewedReady = reviewIds.filter(id => confirmed.get(id) && canConfirm(id));
  const readyIds = [...readyWithoutReview, ...reviewedReady];

  function confirmAll() {
    setConfirmed(previous => {
      const next = new Map(previous);
      for (const id of readyToConfirm) next.set(id, true);
      return next;
    });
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
          <Button type="button" variant="outline" disabled={busy} onClick={onSharedSetup}>Set up related Facebook cases together</Button>
        )}
        {item && (
          <CaseSetup
            key={item.id}
            item={item}
            cases={cases}
            preparation={result}
            endpoint={endpoint}
            zendeskSite={zendeskSite}
            environmentId={environmentId}
            busy={busy}
            setBusy={setBusy}
            onPrepare={onPrepare}
            onEdit={onEdit}
            onConfirm={ready => setConfirmed(previous => new Map(previous).set(item.id, ready))}
            onConfirmAll={readyToConfirm.length > 1 && canConfirm(item.id) ? confirmAll : undefined}
            readyCount={readyToConfirm.length}
            onClose={onClose}
          />
        )}
        {done && (
          <DialogFooter className="flex-wrap">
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

function CaseSetup({ item, cases, preparation, endpoint, busy, setBusy, onPrepare, onEdit, onConfirm, onConfirmAll, readyCount, onClose, zendeskSite, environmentId }: {
  zendeskSite?: string | undefined;
  environmentId?: string | undefined;
  item: LibraryCase;
  cases: readonly LibraryCase[];
  preparation: CasePreparation | undefined;
  endpoint: string;
  busy: boolean;
  setBusy: (busy: boolean) => void;
  onPrepare: (id: string, signal?: AbortSignal) => Promise<CasePreparation>;
  onEdit?: ((item: LibraryCase) => void) | undefined;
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
  const prompts = result?.browserQuestions ?? [];
  const useConnectedSite = zendeskSite && prompts.some(q => q.sharedKey === facebookPostQuestion.sharedKey);
  const questions = useConnectedSite ? prompts.filter(q => q.field !== "Zendesk URL") : prompts;
  const reasons = result?.reasons.filter(reason => !prompts.some(question => question.prompt === reason)) ?? [];
  const hasAnswers = questions.some(question => answers[question.field]?.trim());
  const ready = result?.status === "READY" && !item.content.draft;
  const skipped = result?.status === "SKIPPED";
  const expected = formatCredentialsForDisplay(item.content.expected);

  async function check(saveAnswers: boolean) {
    setBusy(true);
    setError("");
    try {
      if (saveAnswers) {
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
        if (prompts.some(q => q.field === "Zendesk URL") && !answers["Zendesk URL"]?.trim() && zendeskSite
          && questions.some(q => q.field === "Ticket reference" || q.sharedKey === facebookPostQuestion.sharedKey)) {
          testData = writeBrowserAuthoringAnswer(testData, "Zendesk URL", zendeskSite);
        }
        const completeTicketSetup = item.content.draft && item.content.sourceFile && !item.content.precondition.trim()
          && questions.some(question => question.field === "Ticket reference");
        await qaRequest(endpoint, {
          action: "save", id: item.id, key: item.case_key, version: item.current_version,
          content: { ...item.content, testData, expected, ...(completeTicketSetup ? { precondition: ticketCheckPrecondition, draft: false } : {}) },
        });
        setSaved(true);
        setAnswers({});
      }
      controller.current = new AbortController();
      setChecking(true);
      await onPrepare(item.id, controller.current.signal);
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

      {!saved && questions.map((question, index) => {
        const suggestions = new Set<string>();
        if (question.sharedKey) {
          for (const candidate of cases) {
            if (candidate.id === item.id) continue;
            const { channel, testData, steps, expected } = candidate.content;
            const destination = savedBrowserAuthoringDestination({ channel, testData, testSteps: steps, expectedOutput: expected });
            if (destination && destination.key === question.sharedKey) suggestions.add(destination.url);
          }
        }
        if (question.field === "Zendesk URL" && zendeskSite) suggestions.add("https://" + zendeskSite + ".zendesk.com");
        const suggestion = suggestions.size === 1 ? [...suggestions][0] : undefined;
        const sources = question.field === "Ticket reference" ? cases.filter(candidate => {
          if (candidate.id === item.id || candidate.retired || candidate.content.draft || candidate.content.skipReason) return false;
          const plan = socialPlan(candidate.content, environmentId);
          return plan?.operation === "Post Facebook comment" || plan?.operation === "Send Messenger message"
            || (candidate.content.steps.includes("{{QA_RUN_ID}}") && candidate.content.steps.includes("{{QA_TICKET_ID}}"));
        }) : [];
        const answer = answers[question.field] ?? "";
        const selected = answer.startsWith("case:");
        return (
          <div key={question.field} className="space-y-1.5">
            <label htmlFor={`browser-answer-${index}`} className="block text-sm font-medium">{question.prompt}</label>
            <Input
              id={`browser-answer-${index}`}
              className="min-w-0"
              type={question.field === "URL" ? "url" : question.field === "Recipient" ? "email" : "text"}
              value={selected ? "" : answer}
              placeholder={question.field === "Ticket reference" ? "Ticket ID" : question.sharedKey === facebookPostQuestion.sharedKey ? "https://www.facebook.com/…/posts/…" : undefined}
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
                {sources.map(source => <option key={source.id} value={"case:" + source.case_key}>{source.case_key} ? {source.content.title}</option>)}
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
