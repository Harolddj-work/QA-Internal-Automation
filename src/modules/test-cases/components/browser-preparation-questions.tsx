"use client";

import { useState } from "react";
import { readyDependencySelection } from "../services/dependency-selection";
import { formatCredentialsForDisplay } from "@/infrastructure/security/qa-credentials";
import { Button } from "@/shared/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/shared/components/ui/dialog";
import { Input } from "@/shared/components/ui/input";
import { qaRequest, type CasePreparation, type LibraryCase } from "@/modules/reviews/services/qa-workflow";
import { savedBrowserAuthoringDestination, writeBrowserAuthoringAnswer, type BrowserAuthoringQuestion } from "../../../../apps/worker/src/conversion/utils/browser-authoring";

export function BrowserPreparationQuestions({ open, cases, reviewIds, requestedIds, readyWithoutReview, preparation, endpoint, onClose, onPrepare, onEdit, onRunReady }: {
  open: boolean;
  cases: readonly LibraryCase[];
  reviewIds: readonly string[];
  requestedIds?: readonly string[] | undefined;
  readyWithoutReview: readonly string[];
  preparation: Readonly<Record<string, CasePreparation>>;
  endpoint: string;
  onClose: () => void;
  onPrepare: (id: string) => Promise<CasePreparation>;
  onEdit?: ((item: LibraryCase) => void) | undefined;
  onRunReady?: ((confirmedIds: string[]) => void) | undefined;
}) {
  const [confirmed, setConfirmed] = useState<Array<{ id: string; ready: boolean }>>([]);
  const [busy, setBusy] = useState(false);
  const key = reviewIds[confirmed.length];
  const item = cases.find(candidate => candidate.id === key);
  const result = item ? preparation[item.id] : undefined;
  const done = confirmed.length === reviewIds.length;
  const reviewedReady = confirmed.filter(entry => entry.ready).map(entry => entry.id);
  const readyIds = readyDependencySelection(requestedIds, [...readyWithoutReview, ...reviewedReady], cases);

  return (
    <Dialog open={open} onOpenChange={next => { if (!next && !busy) onClose(); }}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>{done ? "Case review complete" : `Review case ${confirmed.length + 1} of ${reviewIds.length}`}</DialogTitle>
          <DialogDescription aria-live="polite">
            {done
              ? `${readyIds.length} ready to run. ${confirmed.length - reviewedReady.length} left out of execution.`
              : item ? `${item.case_key} · ${item.content.title}` : "Loading this test case from the library."}
          </DialogDescription>
        </DialogHeader>

        {item && (
          <CaseSetup
            key={item.id}
            item={item}
            cases={cases}
            preparation={result}
            endpoint={endpoint}
            busy={busy}
            setBusy={setBusy}
            onPrepare={onPrepare}
            onEdit={onEdit}
            onConfirm={ready => setConfirmed(previous => [...previous, { id: item.id, ready }])}
            onClose={onClose}
          />
        )}
        {done && (
          <DialogFooter>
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

function CaseSetup({ item, cases, preparation, endpoint, busy, setBusy, onPrepare, onEdit, onConfirm, onClose }: {
  item: LibraryCase;
  cases: readonly LibraryCase[];
  preparation: CasePreparation | undefined;
  endpoint: string;
  busy: boolean;
  setBusy: (busy: boolean) => void;
  onPrepare: (id: string) => Promise<CasePreparation>;
  onEdit?: ((item: LibraryCase) => void) | undefined;
  onConfirm: (ready: boolean) => void;
  onClose: () => void;
}) {
  const [answers, setAnswers] = useState<Partial<Record<BrowserAuthoringQuestion["field"], string>>>({});
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");
  const result = preparation?.version === item.current_version ? preparation : undefined;
  const questions = result?.browserQuestions ?? [];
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
          testData = writeBrowserAuthoringAnswer(testData, question.field, answer);
          if (!expected.trim() && question.field === "Expected text") expected = `The text ${JSON.stringify(answer)} is visible`;
          if (!expected.trim() && question.field === "Expected reply") expected = "The chatbot replies.";
        }
        await qaRequest(endpoint, {
          action: "save", id: item.id, key: item.case_key, version: item.current_version,
          content: { ...item.content, testData, expected },
        });
        setSaved(true);
        setAnswers({});
      }
      await onPrepare(item.id);
      setSaved(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not check this case.");
    } finally {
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
          {result.reasons.length > 0 && (
            <ul className="list-disc space-y-1 pl-5 text-[var(--text-secondary)]">
              {result.reasons.map(reason => <li key={reason}>{reason}</li>)}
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
        const suggestion = suggestions.size === 1 ? [...suggestions][0] : undefined;
        return (
          <div key={question.field} className="space-y-1.5">
            <label htmlFor={`browser-answer-${index}`} className="block text-sm font-medium">{question.prompt}</label>
            <Input
              id={`browser-answer-${index}`}
              type={question.field === "URL" ? "url" : question.field === "Recipient" ? "email" : "text"}
              value={answers[question.field] ?? ""}
              maxLength={1500}
              disabled={busy || !onEdit}
              onChange={event => {
                const value = event.target.value;
                setAnswers(previous => ({ ...previous, [question.field]: value }));
              }}
            />
            {onEdit && suggestion && !answers[question.field]?.trim() && (
              <Button type="button" size="sm" variant="ghost" disabled={busy} title={suggestion} onClick={() => {
                setAnswers(previous => ({ ...previous, [question.field]: suggestion }));
              }}>Use URL from another case</Button>
            )}
          </div>
        );
      })}

      {busy && <p role="status" className="text-sm">Checking this case…</p>}
      {error && <p role="alert" className="text-sm text-[var(--status-fail-fg)]">{error}</p>}
      <DialogFooter>
        <Button type="button" variant="outline" disabled={busy} onClick={onClose}>Close</Button>
        {onEdit && !saved && <Button type="button" variant="outline" disabled={busy} onClick={() => onEdit(item)}>Edit case</Button>}
        {(!result || saved) ? (
          <Button type="button" disabled={busy} onClick={() => void check(false)}>Check case setup</Button>
        ) : (
          <>
            {onEdit && hasAnswers && <Button type="button" disabled={busy} onClick={() => void check(true)}>Save answers and check</Button>}
            <Button type="button" variant={hasAnswers ? "outline" : "default"} disabled={busy || hasAnswers} onClick={() => onConfirm(ready)}>
              {ready ? "Confirm and continue" : "Leave out and continue"}
            </Button>
          </>
        )}
      </DialogFooter>
    </>
  );
}
