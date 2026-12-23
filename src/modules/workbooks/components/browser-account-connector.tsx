"use client";

import { useEffect, useState } from "react";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import { browserAccountProviders, type BrowserAccountProvider } from "../../../../apps/worker/src/execution/browser-account-session";

type SessionStatus = { signedIn: boolean; available: boolean };

export function BrowserAccountConnector({ provider, disabled, onStatusChange }: {
  provider: BrowserAccountProvider;
  disabled?: boolean;
  onStatusChange?: (provider: BrowserAccountProvider, signedIn: boolean) => void;
}) {
  const label = browserAccountProviders[provider].label;
  const endpoint = `/api/browser-account-session/${provider}`;
  const [session, setSession] = useState<SessionStatus | null>(null);
  const [busy, setBusy] = useState<"POST" | "DELETE" | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetch(endpoint, { cache: "no-store", signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw new Error(`Could not check ${label} sign-in.`);
        const status = await response.json() as SessionStatus;
        setSession(status);
        onStatusChange?.(provider, status.signedIn);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError(`Could not check ${label} sign-in. Reopen Connections to retry.`);
      });
    return () => controller.abort();
  }, [endpoint, label, onStatusChange, provider]);

  async function update(method: "POST" | "DELETE") {
    setBusy(method);
    setError(null);
    try {
      const response = await fetch(endpoint, { method });
      const result = await response.json() as SessionStatus & { error?: string };
      if (!response.ok) throw new Error(result.error ?? `Could not update ${label} sign-in.`);
      setSession(result);
      onStatusChange?.(provider, result.signedIn);
    } catch (err) {
      setError(err instanceof Error ? err.message : `Could not update ${label} sign-in.`);
    } finally {
      setBusy(null);
    }
  }

  return (
    <section aria-label={`${label} Account Sign-In`} className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">{label} Account Sign-In</h3>
        {session && <Badge variant={session.signedIn ? "emerald" : "muted"}>{session.signedIn ? "Session saved" : "Signed out"}</Badge>}
      </div>
      <p className="text-xs text-[var(--text-secondary)]" role="status">
        {busy === "POST"
          ? `Complete sign-in in the ${label} window, including any verification prompts.`
          : session?.available === false
            ? "Open the local Workbench to sign in."
            : `Use a test account to sign in once and reuse it in ${label} browser tests.`}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" size="sm" disabled={disabled || !session?.available || busy !== null} onClick={() => void update("POST")}>
          {busy === "POST" ? "Waiting for sign-in…" : session?.signedIn ? `Reconnect ${label}` : `Sign in to ${label}`}
        </Button>
        {session?.signedIn && <Button type="button" variant="ghost" size="sm" disabled={disabled || !session.available || busy !== null} onClick={() => void update("DELETE")}>Clear session</Button>}
      </div>
      {error && <p className="text-xs text-red-600 dark:text-red-400" role="alert">{error}</p>}
    </section>
  );
}
