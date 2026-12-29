"use client";

import { useEffect, useRef, useState } from "react";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import { browserAccountProviders, type BrowserAccountProvider } from "../../../../apps/worker/src/execution/browser-account-session";

type SessionStatus = { signedIn: boolean; available: boolean };

export function BrowserAccountConnector({
  provider,
  disabled,
  embedded = false,
  requireReconnect = false,
  onStatusChange,
}: {
  provider: BrowserAccountProvider;
  disabled?: boolean;
  embedded?: boolean;
  requireReconnect?: boolean;
  onStatusChange?: (provider: BrowserAccountProvider, signedIn: boolean) => void;
}) {
  const label = browserAccountProviders[provider].label;
  const endpoint = `/api/browser-account-session/${provider}`;
  const [session, setSession] = useState<SessionStatus | null>(null);
  const [busy, setBusy] = useState<"POST" | "DELETE" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), [provider]);

  useEffect(() => {
    const controller = new AbortController();
    fetch(endpoint, { cache: "no-store", signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw new Error(`Could not check ${label} sign-in.`);
        const status = await response.json() as SessionStatus;
        const signedIn = status.signedIn && !requireReconnect;
        setSession({ ...status, signedIn });
        onStatusChange?.(provider, signedIn);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError(`Could not check ${label} sign-in. Reopen Connections to retry.`);
      });
    return () => controller.abort();
  }, [endpoint, label, onStatusChange, provider, requireReconnect]);

  async function update(method: "POST" | "DELETE") {
    const controller = new AbortController();
    pending.current = controller;
    setBusy(method);
    setError(null);
    try {
      const response = await fetch(endpoint, { method, signal: controller.signal });
      const result = await response.json() as SessionStatus & { error?: string };
      if (controller.signal.aborted) return;
      if (!response.ok) throw new Error(result.error ?? `Could not update ${label} sign-in.`);
      setSession(result);
      onStatusChange?.(provider, result.signedIn);
    } catch (err) {
      if (!controller.signal.aborted) setError(err instanceof Error ? err.message : `Could not update ${label} sign-in.`);
    } finally {
      if (pending.current === controller) {
        pending.current = null;
        setBusy(null);
      }
    }
  }

  const body = (
    <div className="space-y-2.5">
      <p className="text-xs text-[var(--text-secondary)]" role="status">
        {busy === "POST"
          ? `Complete sign-in in the ${label} window that opened, including any 2FA prompts.`
          : session?.available === false
            ? "Open the local Workbench to sign in."
            : `Sign in once with a test account and reuse it automatically in ${label} browser tests.`}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="outline" size="sm" disabled={disabled || !session?.available || busy !== null} onClick={() => void update("POST")}>
          {busy === "POST" ? "Waiting for sign-in…" : session?.signedIn ? `Reconnect ${label}` : `Sign in to ${label}`}
        </Button>
        {session?.signedIn && <Button type="button" variant="ghost" size="sm" disabled={disabled || !session.available || busy !== null} onClick={() => void update("DELETE")}>Sign out</Button>}
      </div>
      {error && <p className="text-xs text-[var(--status-fail-fg)]" role="alert">{error}</p>}
    </div>
  );

  if (embedded) return body;

  return (
    <section aria-label={`${label} Account Sign-In`} className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">{label} Account Sign-In</h3>
        {session && <Badge variant={session.signedIn ? "emerald" : "muted"}>{session.signedIn ? "Session saved" : "Signed out"}</Badge>}
      </div>
      {body}
    </section>
  );
}
