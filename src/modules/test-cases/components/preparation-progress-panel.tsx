"use client";

import { useEffect, useState } from "react";
import { AlertCircle, CheckCircle2, Clock, LoaderCircle, Maximize2, Minus, X } from "lucide-react";
import { Badge } from "@/shared/components/ui/badge";
import { Button, IconButton } from "@/shared/components/ui/button";
import { Progress } from "@/shared/components/ui/progress";
import { preparationLabels, type CasePreparation } from "@/modules/reviews/services/qa-workflow";

export interface PreparationActivity {
  startedAt: number;
  cases: { id: string; key: string }[];
  outcome?: { results: CasePreparation[] } | { error: string } | { cancelled: true };
}

export function PreparationProgressPanel({ activity, onDismiss, onReview, onCancel }: {
  activity: PreparationActivity;
  onDismiss?: () => void;
  onReview?: (result: CasePreparation) => void;
  onCancel?: () => void;
}) {
  const [minimized, setMinimized] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const { cases, outcome } = activity;
  const preparing = !outcome;
  const results = outcome && "results" in outcome ? outcome.results : [];
  const byId = new Map(results.map(result => [result.id, result]));
  const failure = outcome && "error" in outcome ? outcome.error : undefined;
  const cancelled = outcome && "cancelled" in outcome;
  const ready = results.filter(result => result.status === "READY").length;
  const skipped = results.filter(result => result.status === "SKIPPED").length;
  const attention = results.length - ready - skipped;
  const title = preparing ? "Preparing test cases" : cancelled ? "Preparation cancelled" : failure ? "Preparation failed" : "Preparation complete";
  const label = cases.length === 1 ? cases[0]!.key : cases.length + " test cases";
  const time = Math.floor(elapsed / 60) + ":" + String(elapsed % 60).padStart(2, "0");

  useEffect(() => {
    if (!preparing) return;
    const interval = window.setInterval(() => setElapsed(Math.floor((Date.now() - activity.startedAt) / 1000)), 1000);
    return () => window.clearInterval(interval);
  }, [preparing, activity.startedAt]);

  if (minimized && preparing) {
    return (
      <button
        type="button"
        aria-label="Open preparation progress"
        onClick={() => setMinimized(false)}
        className="fixed bottom-4 right-4 z-50 flex max-w-[calc(100vw-2rem)] items-center gap-2 rounded-full border border-[var(--nav-active-border)] bg-[var(--surface-elevated)] px-4 py-2 text-xs font-semibold text-[var(--text-primary)] shadow-xl focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
      >
        <LoaderCircle className="h-4 w-4 animate-spin text-[var(--primary)]" aria-hidden="true" />
        <span className="truncate">Preparing {label}</span>
        <span className="tabular-nums text-[var(--text-muted)]">{time}</span>
        <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
    );
  }

  return (
    <aside
      aria-label="Test case preparation"
      className="fixed bottom-4 right-4 z-50 w-[calc(100vw-2rem)] max-w-md max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] text-[var(--text-primary)] shadow-2xl"
    >
      <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--surface-secondary)]/45 px-4 py-3">
        <div className="flex min-w-0 items-center gap-2">
          {preparing ? <LoaderCircle className="h-4 w-4 shrink-0 animate-spin text-[var(--primary)]" aria-hidden="true" />
            : cancelled ? <X className="h-4 w-4 shrink-0 text-[var(--text-muted)]" aria-hidden="true" />
            : failure ? <AlertCircle className="h-4 w-4 shrink-0 text-[var(--status-fail-fg)]" aria-hidden="true" />
            : <CheckCircle2 className="h-4 w-4 shrink-0 text-[var(--status-pass-fg)]" aria-hidden="true" />}
          <strong role="status" className="text-sm">{title}</strong>
          <Badge variant="muted" className="shrink-0 font-mono text-[11px]">
            <Clock className="h-3 w-3" aria-hidden="true" />{time}
          </Badge>
        </div>
        <IconButton
          size="icon-sm"
          variant="ghost"
          aria-label={preparing ? "Minimize preparation progress" : "Dismiss preparation result"}
          onClick={preparing ? () => setMinimized(true) : onDismiss}
        >
          {preparing ? <Minus className="h-4 w-4" /> : <X className="h-4 w-4" />}
        </IconButton>
      </div>
      <div className="space-y-3 p-4 text-xs">
        {preparing ? (
          <>
            <p className="break-words font-medium">{label}</p>
            <Progress indeterminate aria-label="Preparing test cases" />
            <p className="text-[var(--text-secondary)]">Checking test data and converting steps into browser actions and assertions.</p>
          </>
        ) : cancelled ? (
          <p className="text-[var(--text-secondary)]">No new preparation results were applied.</p>
        ) : failure ? (
          <p role="alert" className="break-words text-[var(--status-fail-fg)]">{failure}</p>
        ) : (
          <div role="status" className="flex flex-wrap gap-2">
            <Badge variant="emerald">{ready} ready</Badge>
            {attention > 0 && <Badge variant="gold">{attention} need attention</Badge>}
            {skipped > 0 && <Badge variant="muted">{skipped} skipped</Badge>}
          </div>
        )}
        {!cancelled && !failure && (!preparing || cases.length > 1) && (
          <details open={!preparing}>
            <summary className="cursor-pointer font-medium text-[var(--text-secondary)]">
              {preparing ? "Selected cases" : "Case results"}
            </summary>
            <ul className="qa-scrollbar mt-2 max-h-[min(16rem,35vh)] divide-y divide-[var(--border-subtle)] overflow-y-auto">
              {cases.map(item => {
                const result = byId.get(item.id);
                return (
                  <li key={item.id} className="flex items-center justify-between gap-2 py-1.5">
                    <span className="min-w-0 break-words font-medium">{item.key}</span>
                    {result && (
                      <Button size="sm" variant="ghost" className="h-auto shrink-0 px-2 py-1 text-xs" onClick={() => onReview?.(result)}
                        aria-label={"Review " + item.key + " - " + preparationLabels[result.status]}>
                        {preparationLabels[result.status]}
                      </Button>
                    )}
                  </li>
                );
              })}
            </ul>
          </details>
        )}
      </div>
      {preparing && onCancel && (
        <div className="flex justify-end border-t border-[var(--border-subtle)] px-4 py-3">
          <Button type="button" variant="outline" size="sm" onClick={onCancel}>Cancel preparation</Button>
        </div>
      )}
    </aside>
  );
}
