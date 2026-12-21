"use client";

import * as React from "react";
import {
  CheckCircle2,
  ExternalLink,
  LoaderCircle,
  LogOut,
  ShieldCheck,
  UserCheck,
} from "lucide-react";
import { Alert, AlertDescription } from "@/shared/components/ui/alert";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import { Input } from "@/shared/components/ui/input";
import { Label } from "@/shared/components/ui/label";

export interface SignedInZendeskAccount {
  signedIn: true;
  subdomain: string;
  accountName: string | null;
  accountEmail: string | null;
  role: string | null;
  signedInAt: string;
  expiresAt: string;
}

export interface ZendeskAccountConnectorProps {
  idPrefix: string;
  detectedSubdomain: string | null;
  accountSession: SignedInZendeskAccount | null;
  disabled?: boolean;
  onSessionChange: (session: SignedInZendeskAccount | null) => void;
}

export function ZendeskAccountConnector({
  idPrefix,
  detectedSubdomain,
  accountSession,
  disabled = false,
  onSessionChange,
}: ZendeskAccountConnectorProps) {
  const [subdomainInput, setSubdomainInput] = React.useState(
    detectedSubdomain ?? "",
  );
  const [hasTyped, setHasTyped] = React.useState(false);
  const [isSigningIn, setIsSigningIn] = React.useState(false);
  const [isSigningOut, setIsSigningOut] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const effectiveSubdomain = hasTyped
    ? subdomainInput
    : (detectedSubdomain ?? subdomainInput);

  const handleSignIn = async () => {
    const cleaned = effectiveSubdomain
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\//i, "")
      .split("/")[0]!
      .replace(/\.zendesk\.com$/i, "")
      .trim();

    if (!cleaned) {
      setError("Enter your Zendesk site name (for example: con-blinkcx1).");
      return;
    }

    setError(null);
    setIsSigningIn(true);
    try {
      const response = await fetch("/api/zendesk-session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ subdomain: cleaned }),
      });
      const payload = (await response.json().catch(() => null)) as
        | SignedInZendeskAccount
        | { error?: string }
        | null;

      if (!response.ok || !payload || !("signedIn" in payload) || !payload.signedIn) {
        const message =
          payload && "error" in payload && typeof payload.error === "string"
            ? payload.error
            : "Unable to complete Zendesk sign-in.";
        setError(message);
        return;
      }

      onSessionChange(payload);
    } catch {
      setError("Could not connect to the sign-in service. Please try again.");
    } finally {
      setIsSigningIn(false);
    }
  };

  const handleSignOut = async () => {
    setIsSigningOut(true);
    setError(null);
    try {
      await fetch("/api/zendesk-session", { method: "DELETE" });
      onSessionChange(null);
    } catch {
      setError("Unable to clear your saved Zendesk session.");
    } finally {
      setIsSigningOut(false);
    }
  };

  if (accountSession) {
    const who =
      accountSession.accountName && accountSession.accountEmail
        ? `${accountSession.accountName} (${accountSession.accountEmail})`
        : accountSession.accountEmail || accountSession.accountName || "Signed-in Zendesk user";

    return (
      <div className="space-y-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/50 p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-medium text-[var(--text-primary)]">
            <CheckCircle2 className="h-4 w-4 text-emerald-500" aria-hidden="true" />
            <span>Signed in to {accountSession.subdomain}.zendesk.com</span>
          </div>
          <div className="flex items-center gap-2">
            <Badge variant="emerald">Ready for API calls</Badge>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={disabled || isSigningOut}
              onClick={() => void handleSignOut()}
            >
              {isSigningOut ? (
                <LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              Sign out
            </Button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--text-secondary)]">
          <UserCheck className="h-3.5 w-3.5 shrink-0 text-[var(--gold-primary)]" aria-hidden="true" />
          <span>
            Signed in as <strong className="text-[var(--text-primary)]">{who}</strong>
            {accountSession.role ? ` · Role: ${accountSession.role}` : ""}. Direct Zendesk API test
            cases will use this account automatically (no OAuth needed).
          </span>
        </div>
      </div>
    );
  }

  return (
    <div className="min-w-0 space-y-3">
      <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-end">
        <div className="min-w-0 flex-1 space-y-1">
          <Label
            htmlFor={`${idPrefix}-zendesk-site`}
            className="text-xs text-[var(--text-secondary)]"
          >
            Zendesk Site
          </Label>
          <div className="flex min-w-0 items-center">
            <Input
              id={`${idPrefix}-zendesk-site`}
              type="text"
              placeholder="con-blinkcx1"
              value={effectiveSubdomain}
              onChange={(event) => {
                setHasTyped(true);
                setSubdomainInput(event.target.value);
                if (error) setError(null);
              }}
              disabled={disabled || isSigningIn}
              className="min-w-0 flex-1 rounded-r-none font-mono text-sm"
            />
            <span className="inline-flex h-9 shrink-0 items-center rounded-r-md border border-l-0 border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-2.5 text-xs text-[var(--text-muted)]">
              .zendesk.com
            </span>
          </div>
        </div>

        <Button
          type="button"
          className="shrink-0"
          onClick={() => void handleSignIn()}
          disabled={disabled || isSigningIn}
        >
          {isSigningIn ? (
            <>
              <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />
              Waiting for sign-in…
            </>
          ) : (
            <>
              <ExternalLink className="h-4 w-4" aria-hidden="true" />
              Sign in to Zendesk
            </>
          )}
        </Button>
      </div>

      {isSigningIn ? (
        <div className="flex items-start gap-2 rounded-lg border border-amber-500/35 bg-amber-500/10 p-2.5 text-xs text-[var(--text-secondary)]">
          <LoaderCircle
            className="mt-0.5 h-3.5 w-3.5 shrink-0 animate-spin text-amber-500"
            aria-hidden="true"
          />
          <span>
            A Zendesk browser window just opened. Sign in normally (password, SSO, or 2FA)—the
            window will close automatically once you&apos;re in.
          </span>
        </div>
      ) : (
        <div className="flex items-start gap-2 text-xs text-[var(--text-muted)]">
          <ShieldCheck
            className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--gold-primary)]"
            aria-hidden="true"
          />
          <span>
            Opens a browser window so you can log in normally (supports password, SSO, and 2FA).
            Your session is encrypted and used only for your direct Zendesk API test cases.
          </span>
        </div>
      )}

      {error ? (
        <Alert variant="destructive">
          <AlertDescription className="text-xs">{error}</AlertDescription>
        </Alert>
      ) : null}
    </div>
  );
}
