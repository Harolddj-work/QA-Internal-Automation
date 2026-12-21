"use client";

import * as React from "react";
import { AutomationProgressModal } from "@/modules/automation/components/automation-progress-modal";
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

interface ActiveAutomationContextValue {
  activeRun: ActiveAutomationRun | null;
  progress: AutomationProgressSnapshot | null;
  challenge: AutomationTwoFactorChallenge | null;
  startActiveRun: (run: Omit<ActiveAutomationRun, "startedAt">) => void;
  finishActiveRun: (interactionId: string) => void;
}

const ActiveAutomationContext = React.createContext<ActiveAutomationContextValue>({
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
  const seenServerActiveRef = React.useRef(false);

  const startActiveRun = React.useCallback(
    (run: Omit<ActiveAutomationRun, "startedAt">) => {
      const next: ActiveAutomationRun = {
        ...run,
        startedAt: Date.now(),
      };
      seenServerActiveRef.current = false;
      setProgress(null);
      setChallenge(null);
      writeStoredActiveRun(next);
    },
    [],
  );

  const finishActiveRun = React.useCallback((interactionId: string) => {
    const current = readStoredActiveRun();
    if (!current || current.interactionId !== interactionId) {
      return;
    }
    writeStoredActiveRun(null);
    seenServerActiveRef.current = false;
    setProgress(null);
    setChallenge(null);
  }, []);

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
      startActiveRun,
      finishActiveRun,
    }),
    [activeRun, progress, challenge, startActiveRun, finishActiveRun],
  );

  return (
    <ActiveAutomationContext.Provider value={value}>
      {children}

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
    </ActiveAutomationContext.Provider>
  );
}
