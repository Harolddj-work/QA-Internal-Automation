"use client";

import * as React from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  LoaderCircle,
  LogOut,
  RefreshCw,
  ShieldCheck,
  UserCheck,
  XCircle,
} from "lucide-react";
import { Alert, AlertDescription } from "@/shared/components/ui/alert";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import { Input } from "@/shared/components/ui/input";
import { Label } from "@/shared/components/ui/label";
import {
  resolveZendeskConnectionBadge,
  type ZendeskSessionVerificationState,
} from "@/modules/workbooks/services/zendesk-session-core";

export interface SignedInZendeskAccount {
  signedIn: true;
  identityKey?: string;
  subdomain: string;
  accountName: string | null;
  accountEmail: string | null;
  role: string | null;
  signedInAt: string;
  expiresAt: string;
  lastVerifiedAt?: string | null;
  verificationState?: Exclude<ZendeskSessionVerificationState, "verifying" | "disconnected">;
}

export interface ZendeskAccountConnectorProps {
  idPrefix: string;
  detectedSubdomain: string | null;
  accountSession: SignedInZendeskAccount | null;
  identityKey?: string;
  disabled?: boolean;
  lockSite?: boolean;
  onSessionChange: (session: SignedInZendeskAccount | null) => void;
}

function formatVerifiedTime(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

export function ZendeskAccountConnector({
  idPrefix,
  detectedSubdomain,
  accountSession,
  identityKey,
  disabled = false,
  lockSite = false,
  onSessionChange,
}: ZendeskAccountConnectorProps) {
  const [activeIdentity, setActiveIdentity] = React.useState(identityKey?.trim() || "default");
  const normalizedAlias = activeIdentity.trim().toLowerCase() || "default";
  const [aliasSessions, setAliasSessions] = React.useState<Record<string, SignedInZendeskAccount | null>>({});
  const [loadingAlias, setLoadingAlias] = React.useState(false);
  const effectiveSession = normalizedAlias === "default"
    ? accountSession
    : (Object.hasOwn(aliasSessions, normalizedAlias) ? aliasSessions[normalizedAlias]! : null);
  const [subdomainInput, setSubdomainInput] = React.useState(
    detectedSubdomain ?? "",
  );
  const [hasTyped, setHasTyped] = React.useState(false);
  const [isSigningIn, setIsSigningIn] = React.useState(false);
  const [isSigningOut, setIsSigningOut] = React.useState(false);
  const [isVerifying, setIsVerifying] = React.useState(false);
  const [expiredNotice, setExpiredNotice] = React.useState<string | null>(null);
  const [verificationNotice, setVerificationNotice] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const verifyInFlightRef = React.useRef(false);

  const setEffectiveSession = (next: SignedInZendeskAccount | null) => {
    if (normalizedAlias === "default") {
      onSessionChange(next);
    } else {
      setAliasSessions((prev) => ({ ...prev, [normalizedAlias]: next }));
    }
  };

  const loadAliasStatus = async (alias: string) => {
    const clean = alias.trim().toLowerCase() || "default";
    if (clean === "default") return;
    if (!/^[a-z][a-z0-9_-]{0,47}$/i.test(clean)) {
      setError("Identity alias must start with a letter and use letters, digits, hyphens, or underscores.");
      return;
    }
    setError(null);
    setLoadingAlias(true);
    try {
      const res = await fetch(`/api/zendesk-session?identityKey=${encodeURIComponent(clean)}`, { cache: "no-store" });
      const data = (await res.json().catch(() => null)) as SignedInZendeskAccount | { signedIn?: false } | null;
      if (res.ok && data && "signedIn" in data && data.signedIn) {
        setAliasSessions((prev) => ({ ...prev, [clean]: data }));
      } else {
        setAliasSessions((prev) => ({ ...prev, [clean]: null }));
      }
    } catch {
      setError("Unable to load status for this identity alias.");
    } finally {
      setLoadingAlias(false);
    }
  };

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
    setExpiredNotice(null);
    setVerificationNotice(null);
    setIsSigningIn(true);
    try {
      const response = await fetch("/api/zendesk-session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          subdomain: cleaned,
          ...(normalizedAlias !== "default" ? { identityKey: normalizedAlias } : {}),
        }),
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

      setEffectiveSession(payload);
    } catch {
      setError("Could not connect to the sign-in service. Please try again.");
    } finally {
      setIsSigningIn(false);
    }
  };

  const handleVerify = async () => {
    if (verifyInFlightRef.current || !effectiveSession) return;
    verifyInFlightRef.current = true;
    setIsVerifying(true);
    setError(null);
    setVerificationNotice(null);
    setExpiredNotice(null);
    try {
      const query = new URLSearchParams({ verify: "1", subdomain: effectiveSession.subdomain });
      if (normalizedAlias !== "default") query.set("identityKey", normalizedAlias);
      const response = await fetch(`/api/zendesk-session?${query.toString()}`, {
        cache: "no-store",
      });
      const payload = (await response.json().catch(() => null)) as
        | (SignedInZendeskAccount & { verificationOutcome?: string; verificationMessage?: string })
        | { signedIn?: false; verificationState?: string; verificationOutcome?: string; reason?: string }
        | null;

      if (!response.ok || !payload) {
        setVerificationNotice("Unable to verify Zendesk session right now. Try again shortly.");
        return;
      }

      if ("signedIn" in payload && payload.signedIn) {
        setEffectiveSession({
          signedIn: true,
          ...(normalizedAlias !== "default" ? { identityKey: normalizedAlias } : {}),
          subdomain: payload.subdomain,
          accountName: payload.accountName,
          accountEmail: payload.accountEmail,
          role: payload.role,
          signedInAt: payload.signedInAt,
          expiresAt: payload.expiresAt,
          lastVerifiedAt: payload.lastVerifiedAt ?? null,
          verificationState: payload.verificationState ?? "saved",
        });
        if (payload.verificationMessage) {
          setVerificationNotice(payload.verificationMessage);
        }
        return;
      }

      setEffectiveSession(null);
      setExpiredNotice(
        (payload && "reason" in payload && payload.reason)
          || "Your Zendesk session is no longer valid. Reconnect your account before running test cases.",
      );
    } catch {
      setVerificationNotice("Network error while verifying Zendesk session. Saved session was preserved.");
    } finally {
      verifyInFlightRef.current = false;
      setIsVerifying(false);
    }
  };

  const handleSignOut = async () => {
    setIsSigningOut(true);
    setError(null);
    setExpiredNotice(null);
    setVerificationNotice(null);
    try {
      const delQuery = normalizedAlias !== "default" ? `?identityKey=${encodeURIComponent(normalizedAlias)}` : "";
      await fetch(`/api/zendesk-session${delQuery}`, { method: "DELETE" });
      setEffectiveSession(null);
    } catch {
      setError("Unable to clear your saved Zendesk session.");
    } finally {
      setIsSigningOut(false);
    }
  };

  const identityBar = (
    <div className="flex flex-wrap items-center gap-2">
      <Label htmlFor={`${idPrefix}-identity-alias`} className="text-xs text-[var(--text-secondary)]">
        Identity alias
      </Label>
      <Input
        id={`${idPrefix}-identity-alias`}
        className="h-8 w-40 text-xs"
        value={activeIdentity}
        disabled={disabled || isSigningIn || isSigningOut}
        placeholder="default"
        onChange={(e) => setActiveIdentity(e.target.value)}
      />
      {normalizedAlias !== "default" && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={disabled || loadingAlias || isSigningIn}
          onClick={() => void loadAliasStatus(activeIdentity)}
        >
          {loadingAlias ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : "Check alias"}
        </Button>
      )}
      <span className="text-[11px] text-[var(--text-muted)]">
        Use &ldquo;default&rdquo; or a named alias (e.g. primary, observer)
      </span>
    </div>
  );

  if (effectiveSession) {
    const who =
      effectiveSession.accountName && effectiveSession.accountEmail
        ? `${effectiveSession.accountName} (${effectiveSession.accountEmail})`
        : effectiveSession.accountEmail || effectiveSession.accountName || "Signed-in Zendesk user";
    const effectiveState: ZendeskSessionVerificationState = isVerifying
      ? "verifying"
      : (effectiveSession.verificationState ?? (effectiveSession.lastVerifiedAt ? "verified" : "saved"));
    const badge = resolveZendeskConnectionBadge(effectiveState);
    const badgeVariant =
      badge.tone === "emerald"
        ? "emerald"
        : badge.tone === "amber"
          ? "gold"
          : "muted";
    const badgeClassName =
      badge.tone === "destructive"
        ? "border-[var(--status-fail-border)] bg-[var(--status-fail-bg)] text-[var(--status-fail-fg)]"
        : undefined;
    const verifiedLabel = formatVerifiedTime(effectiveSession.lastVerifiedAt);

    return (
      <div className="space-y-2.5">
        {identityBar}
        <div className="space-y-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/50 p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-medium text-[var(--text-primary)]">
              {effectiveState === "verified" ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-500" aria-hidden="true" />
              ) : effectiveState === "unavailable" ? (
                <AlertTriangle className="h-4 w-4 text-amber-500" aria-hidden="true" />
              ) : (
                <ShieldCheck className="h-4 w-4 text-[var(--text-muted)]" aria-hidden="true" />
              )}
              <span>{effectiveSession.subdomain}.zendesk.com</span>
              {normalizedAlias !== "default" && (
                <Badge variant="muted">Identity: {normalizedAlias}</Badge>
              )}
            </div>
          <div className="flex items-center gap-2">
            <Badge variant={badgeVariant} className={badgeClassName}>{badge.label}</Badge>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={disabled || isVerifying || isSigningOut}
              onClick={() => void handleVerify()}
            >
              {isVerifying ? (
                <LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              Verify
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={disabled || isSigningOut || isVerifying}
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

        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[var(--text-secondary)]">
          <UserCheck className="h-3.5 w-3.5 shrink-0 text-[var(--gold-primary)]" aria-hidden="true" />
          <span>
            Account: <strong className="text-[var(--text-primary)]">{who}</strong>
            {effectiveSession.role ? ` · Role: ${effectiveSession.role}` : ""}
            {verifiedLabel ? ` · Verified at ${verifiedLabel}` : " · Not yet verified"}
          </span>
        </div>

        {verificationNotice ? (
          <p className="text-xs text-amber-600 dark:text-amber-400">
            {verificationNotice}
          </p>
        ) : null}

        {error ? (
          <Alert variant="destructive">
            <AlertDescription className="text-xs">{error}</AlertDescription>
          </Alert>
        ) : null}
        </div>
      </div>
    );
  }

  return (
    <div className="min-w-0 space-y-3">
      {identityBar}
      {expiredNotice ? (
        <Alert variant="destructive">
          <XCircle className="h-4 w-4" aria-hidden="true" />
          <AlertDescription className="flex flex-wrap items-center gap-2 text-xs">
            <Badge
              variant="muted"
              className="border-[var(--status-fail-border)] bg-[var(--status-fail-bg)] text-[10.5px] text-[var(--status-fail-fg)]"
            >
              Expired
            </Badge>
            <span>{expiredNotice}</span>
          </AlertDescription>
        </Alert>
      ) : null}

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
              readOnly={lockSite}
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
              {expiredNotice ? "Reconnect" : "Sign in to Zendesk"}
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
            window will close automatically once Agent Workspace is ready.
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
            Your session is encrypted and verified before execution.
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
