"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowRight, CheckCircle2, AlertTriangle, X } from "lucide-react";
import { Badge } from "@/shared/components/ui/badge";
import { Button, IconButton } from "@/shared/components/ui/button";
import { AutomationProgressModal } from "@/modules/automation/components/automation-progress-modal";
import { PreparationProgressPanel, type PreparationActivity } from "@/modules/automation/components/preparation-progress-panel";
import { TwoFactorModal } from "@/modules/automation/components/two-factor-modal";
import {
  fetchAutomationChallenge,
  submitAutomationTwoFactorCode,
  type AutomationProgressSnapshot,
  type AutomationTwoFactorChallenge,
} from "@/modules/automation/services/automation-service";

const ACTIVE_RUN_STORAGE_KEY = "qa-active-automation-run";
const ACTIVE_RUN_EVENT = "qa-active-automation-run-change";

export interface ActiveAutomationRun {
  interactionId: string;
  fileName: string | null;
  totalCases: number;
  projectId: string;
  startedAt: number;
}

export interface CompletedAutomationSummary {
  runId: string;
  projectId: string;
  fileName: string | null;
  passed: number;
  failed: number;
  review: number;
  other: number;
}

interface ActiveAutomationContextValue {
  preparation: PreparationActivity | null;
  startPreparation: (activity: PreparationActivity) => AbortSignal;
  finishPreparation: (signal: AbortSignal) => void;
  activeRun: ActiveAutomationRun | null;
  progress: AutomationProgressSnapshot | null;
  challenge: AutomationTwoFactorChallenge | null;
  startActiveRun: (run: Omit<ActiveAutomationRun, "startedAt">) => void;
  finishActiveRun: (interactionId: string, summary?: CompletedAutomationSummary) => void;
}

const ActiveAutomationContext = React.createContext<ActiveAutomationContextValue>({
  preparation: null,
  startPreparation: () => { throw new Error("Missing automation provider."); },
  finishPreparation: () => undefined,
  activeRun: null,
  progress: null,
  challenge: null,
  startActiveRun: () => undefined,
  finishActiveRun: () => undefined,
});

let cachedRawRun: string | null = null;
let cachedParsedRun: ActiveAutomationRun | null = null;

function readStoredActiveRun(): ActiveAutomationRun | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(ACTIVE_RUN_STORAGE_KEY);
    if (raw === cachedRawRun) return cachedParsedRun;
    cachedRawRun = raw;
    if (!raw) {
      cachedParsedRun = null;
      return null;
    }
    const parsed = JSON.parse(raw) as Partial<ActiveAutomationRun>;
    if (
      typeof parsed?.interactionId !== "string"
      || !parsed.interactionId.trim()
      || typeof parsed.projectId !== "string"
      || typeof parsed.startedAt !== "number"
    ) {
      cachedParsedRun = null;
      return null;
    }
    // Expire stale session entries older than 30 minutes
    if (Date.now() - parsed.startedAt > 30 * 60 * 1000) {
      window.sessionStorage.removeItem(ACTIVE_RUN_STORAGE_KEY);
      cachedRawRun = null;
      cachedParsedRun = null;
      return null;
    }
    cachedParsedRun = {
      interactionId: parsed.interactionId,
      fileName: typeof parsed.fileName === "string" ? parsed.fileName : null,
      totalCases: typeof parsed.totalCases === "number" ? parsed.totalCases : 0,
      projectId: parsed.projectId,
      startedAt: parsed.startedAt,
    };
    return cachedParsedRun;
  } catch {
    return null;
  }
}

function subscribeActiveRun(callback: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  window.addEventListener(ACTIVE_RUN_EVENT, callback);
  return () => {
    window.removeEventListener(ACTIVE_RUN_EVENT, callback);
  };
}

function writeStoredActiveRun(run: ActiveAutomationRun | null): void {
  if (typeof window === "undefined") return;
  try {
    if (run) {
      const serialized = JSON.stringify(run);
      window.sessionStorage.setItem(ACTIVE_RUN_STORAGE_KEY, serialized);
      cachedRawRun = serialized;
      cachedParsedRun = run;
    } else {
      window.sessionStorage.removeItem(ACTIVE_RUN_STORAGE_KEY);
      cachedRawRun = null;
      cachedParsedRun = null;
    }
  } catch {
    // Ignore sessionStorage errors
  }
  window.dispatchEvent(new Event(ACTIVE_RUN_EVENT));
}

export function useActiveAutomation(): ActiveAutomationContextValue {
  return React.useContext(ActiveAutomationContext);
}

/**
 * Persistent workbench-level automation progress & 2FA overlay provider.
 * Rendered outside `<main>` in WorkbenchLayout so the floating bottom-right
 * mini button stays fixed to the viewport while scrolling and persists across
 * client-side page navigations until the run finishes.
 */
export function ActiveAutomationProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const activeRun = React.useSyncExternalStore(
    subscribeActiveRun,
    readStoredActiveRun,
    () => null,
  );
  const [progress, setProgress] = React.useState<AutomationProgressSnapshot | null>(null);
  const [challenge, setChallenge] = React.useState<AutomationTwoFactorChallenge | null>(null);
  const [completedToast, setCompletedToast] = React.useState<CompletedAutomationSummary | null>(null);
  const seenServerActiveRef = React.useRef(false);
  const [preparation, setPreparation] = React.useState<PreparationActivity | null>(null);
  const preparingRequest = React.useRef<AbortController | null>(null);

  const startPreparation = React.useCallback((activity: PreparationActivity) => {
    preparingRequest.current?.abort();
    const controller = new AbortController();
    preparingRequest.current = controller;
    setPreparation(activity);
    setCompletedToast(null);
    return controller.signal;
  }, []);

  const finishPreparation = React.useCallback((signal: AbortSignal) => {
    if (preparingRequest.current?.signal !== signal) return;
    preparingRequest.current = null;
    setPreparation(null);
  }, []);

  React.useEffect(() => () => preparingRequest.current?.abort(), []);

  const startActiveRun = React.useCallback(
    (run: Omit<ActiveAutomationRun, "startedAt">) => {
      const next: ActiveAutomationRun = {
        ...run,
        startedAt: Date.now(),
      };
      seenServerActiveRef.current = false;
      setProgress(null);
      setChallenge(null);
      setCompletedToast(null);
      writeStoredActiveRun(next);
    },
    [],
  );

  const finishActiveRun = React.useCallback(
    (interactionId: string, summary?: CompletedAutomationSummary) => {
      const current = readStoredActiveRun();
      if (summary) {
        setCompletedToast(summary);
      }
      if (!current || current.interactionId !== interactionId) {
        return;
      }
      writeStoredActiveRun(null);
      seenServerActiveRef.current = false;
      setProgress(null);
      setChallenge(null);
    },
    [],
  );

  React.useEffect(() => {
    if (!activeRun) return;
    let cancelled = false;
    const { interactionId, startedAt } = activeRun;

    const poll = async () => {
      try {
        const result = await fetchAutomationChallenge(interactionId);
        if (cancelled) return;
        if (result.active) {
          seenServerActiveRef.current = true;
          setChallenge(result.challenge);
          if (result.progress) {
            setProgress(result.progress);
          }
          return;
        }
        // If server already marked the interaction inactive after we saw it active
        // (or after a 15s grace period for startup), automatically clear the indicator.
        if (seenServerActiveRef.current || Date.now() - startedAt > 15_000) {
          seenServerActiveRef.current = false;
          setChallenge(null);
          setProgress(null);
          if (readStoredActiveRun()?.interactionId === interactionId) {
            writeStoredActiveRun(null);
          }
        }
      } catch {
        // Ignore transient polling errors
      }
    };

    void poll();
    const timer = window.setInterval(() => {
      void poll();
    }, 900);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [activeRun]);

  const handleSubmitTwoFactorCode = React.useCallback(
    async (challengeId: string, code: string) => {
      if (!activeRun) return;
      await submitAutomationTwoFactorCode(activeRun.interactionId, { challengeId, code });
      setChallenge(null);
    },
    [activeRun],
  );

  const handleCancelTwoFactorChallenge = React.useCallback(
    async (challengeId: string) => {
      if (!activeRun) return;
      await submitAutomationTwoFactorCode(activeRun.interactionId, {
        challengeId,
        cancel: true,
      });
      setChallenge(null);
    },
    [activeRun],
  );

  const value = React.useMemo<ActiveAutomationContextValue>(
    () => ({
      activeRun,
      progress,
      challenge,
      preparation,
      startPreparation,
      finishPreparation,
      startActiveRun,
      finishActiveRun,
    }),
    [activeRun, progress, challenge, preparation, startPreparation, finishPreparation, startActiveRun, finishActiveRun],
  );

  return (
    <ActiveAutomationContext.Provider value={value}>
      {children}

      {preparation && !challenge && (
        <PreparationProgressPanel
          key={preparation.startedAt}
          activity={preparation}
          onCancel={() => preparingRequest.current?.abort()}
        />
      )}

      {activeRun && (
        <AutomationProgressModal
          key={activeRun.interactionId}
          interactionId={activeRun.interactionId}
          onCancelled={() => finishActiveRun(activeRun.interactionId)}
          fileName={activeRun.fileName}
          progress={progress}
          totalCasesOverride={activeRun.totalCases}
          suspended={Boolean(challenge)}
        />
      )}

      {challenge && (
        <TwoFactorModal
          key={challenge.challengeId}
          challenge={challenge}
          onSubmitCode={handleSubmitTwoFactorCode}
          onCancelChallenge={handleCancelTwoFactorChallenge}
        />
      )}

      {!activeRun && !preparation && completedToast && (
        <aside
          role="status"
          aria-live="polite"
          aria-label="Automation run completed"
          className="fixed bottom-4 right-4 z-50 w-[calc(100vw-2rem)] max-w-sm rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-4 shadow-2xl"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-start gap-2.5 min-w-0">
              {completedToast.failed > 0 ? (
                <AlertTriangle
                  className="mt-0.5 h-4 w-4 shrink-0 text-[var(--status-fail-fg)]"
                  aria-hidden="true"
                />
              ) : (
                <CheckCircle2
                  className="mt-0.5 h-4 w-4 shrink-0 text-[var(--status-pass-fg)]"
                  aria-hidden="true"
                />
              )}
              <div className="min-w-0 space-y-1">
                <p className="text-xs font-semibold text-[var(--text-primary)]">
                  Test Run Complete
                </p>
                {completedToast.fileName ? (
                  <p className="truncate text-[11px] text-[var(--text-secondary)]">
                    {completedToast.fileName}
                  </p>
                ) : null}
              </div>
            </div>
            <IconButton
              size="icon-sm"
              variant="ghost"
              aria-label="Dismiss completion notice"
              onClick={() => setCompletedToast(null)}
              className="h-6 w-6 rounded-md"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </IconButton>
          </div>

          <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
            <Badge
              variant="muted"
              className="border-[var(--status-pass-border)] bg-[var(--status-pass-bg)] text-[11px] tabular-nums text-[var(--status-pass-fg)]"
            >
              {completedToast.passed} Passed
            </Badge>
            {completedToast.failed > 0 ? (
              <Badge
                variant="muted"
                className="border-[var(--status-fail-border)] bg-[var(--status-fail-bg)] text-[11px] tabular-nums text-[var(--status-fail-fg)]"
              >
                {completedToast.failed} Failed
              </Badge>
            ) : null}
            {completedToast.review > 0 ? (
              <Badge
                variant="muted"
                className="border-[var(--status-flaky-border)] bg-[var(--status-flaky-bg)] text-[11px] tabular-nums text-[var(--status-flaky-fg)]"
              >
                {completedToast.review} Review
              </Badge>
            ) : null}
          </div>

          <div className="mt-3 flex items-center justify-end gap-2">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => setCompletedToast(null)}
            >
              Dismiss
            </Button>
            <Button
              size="sm"
              asChild
              onClick={() => setCompletedToast(null)}
            >
              <Link href={`/projects/${completedToast.projectId}/runs/${completedToast.runId}`}>
                View Run Report
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </Button>
          </div>
        </aside>
      )}
    </ActiveAutomationContext.Provider>
  );
}
