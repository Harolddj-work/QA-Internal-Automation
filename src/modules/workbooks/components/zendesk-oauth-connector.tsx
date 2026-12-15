"use client";

import * as React from "react";
import {
  CheckCircle2,
  ExternalLink,
  LoaderCircle,
  LogOut,
  ShieldCheck,
} from "lucide-react";
import { Alert, AlertDescription } from "@/shared/components/ui/alert";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import { Input } from "@/shared/components/ui/input";
import { Label } from "@/shared/components/ui/label";
import { ProtectedKeyInput } from "@/modules/workbooks/components/protected-key-input";

export interface ConnectedZendeskOAuth {
  sessionId: string;
  maskedPreview: string;
  subdomain: string;
  scope: string;
}

interface OAuthStatusResponse {
  configured: boolean;
  defaultSubdomain: string | null;
  scope: string;
  redirectUri: string;
}

export interface ZendeskOAuthConnectorProps {
  idPrefix: string;
  detectedSubdomain: string | null;
  connectedSession: ConnectedZendeskOAuth | null;
  manualKey: string;
  disabled?: boolean;
  onConnected: (session: ConnectedZendeskOAuth) => void;
  onDisconnected: () => void;
  onChangeManualKey: (nextValue: string) => void;
}

export function ZendeskOAuthConnector({
  idPrefix,
  detectedSubdomain,
  connectedSession,
  manualKey,
  disabled = false,
  onConnected,
  onDisconnected,
  onChangeManualKey,
}: ZendeskOAuthConnectorProps) {
  const [status, setStatus] = React.useState<OAuthStatusResponse | null>(null);
  const [subdomain, setSubdomain] = React.useState(detectedSubdomain ?? "");
  const [isConnecting, setIsConnecting] = React.useState(false);
  const [connectError, setConnectError] = React.useState<string | null>(null);
  const [showManual, setShowManual] = React.useState(false);

  React.useEffect(() => {
    let active = true;
    fetch("/api/oauth/zendesk/status", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: OAuthStatusResponse | null) => {
        if (!active || !data) return;
        setStatus(data);
        // Prefer server-configured ZENDESK_OAUTH_SUBDOMAIN (primary Zendesk account)
        // over workbook-extracted secondary Help Center brand subdomains.
        if (data.defaultSubdomain) {
          setSubdomain(data.defaultSubdomain);
        } else if (detectedSubdomain) {
          setSubdomain((prev) => prev || detectedSubdomain);
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [detectedSubdomain]);

  React.useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      const data = event.data as Record<string, unknown> | null;
      if (!data || data.type !== "zendesk-oauth-complete") return;

      setIsConnecting(false);
      if (
        data.ok === true
        && typeof data.sessionId === "string"
        && typeof data.maskedPreview === "string"
        && typeof data.subdomain === "string"
        && typeof data.scope === "string"
      ) {
        setConnectError(null);
        onConnected({
          sessionId: data.sessionId,
          maskedPreview: data.maskedPreview,
          subdomain: data.subdomain,
          scope: data.scope,
        });
      } else {
        setConnectError(
          typeof data.error === "string"
            ? data.error
            : "Zendesk OAuth authorization failed.",
        );
      }
    };

    window.addEventListener("message", handleMessage);
    return () => window.removeEventListener("message", handleMessage);
  }, [onConnected]);

  const handleConnectClick = () => {
    const cleanedSubdomain = subdomain.trim().toLowerCase().replace(/\.zendesk\.com$/i, "");
    if (!cleanedSubdomain) {
      setConnectError("Enter your primary Zendesk subdomain (for example: con-blinkcx1).");
      return;
    }
    setConnectError(null);
    setIsConnecting(true);

    const startUrl = `/api/oauth/zendesk/start?subdomain=${encodeURIComponent(cleanedSubdomain)}`;
    const popup = window.open(
      startUrl,
      "zendesk-oauth-connect",
      "width=620,height=740,noopener=no,noreferrer=no",
    );

    if (!popup) {
      setIsConnecting(false);
      setConnectError("Popup was blocked by your browser. Allow popups and try again.");
      return;
    }

    const closeWatcher = window.setInterval(() => {
      if (popup.closed) {
        window.clearInterval(closeWatcher);
        setIsConnecting(false);
      }
    }, 500);
  };

  const handleDisconnect = async () => {
    if (connectedSession) {
      await fetch(
        `/api/oauth/zendesk/status?sessionId=${encodeURIComponent(connectedSession.sessionId)}`,
        { method: "DELETE" },
      ).catch(() => undefined);
    }
    onDisconnected();
  };

  if (connectedSession) {
    return (
      <div className="space-y-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/50 p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-medium text-[var(--text-primary)]">
            <CheckCircle2 className="h-4 w-4 text-emerald-500" aria-hidden="true" />
            <span>Connected to {connectedSession.subdomain}.zendesk.com</span>
          </div>
          <div className="flex items-center gap-2">
            <Badge variant="emerald">Scope: {connectedSession.scope}</Badge>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void handleDisconnect()}
              disabled={disabled}
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              Disconnect
            </Button>
          </div>
        </div>
        <div className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
          <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-[var(--gold-primary)]" aria-hidden="true" />
          <span>
            Protected token: <code className="font-mono">{connectedSession.maskedPreview}</code>{" "}
            (stored server-side in memory only; first 5 characters shown).
          </span>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
        <div className="flex-1 space-y-1">
          <Label htmlFor={`${idPrefix}-subdomain`} className="text-xs text-[var(--text-secondary)]">
            Zendesk Subdomain
          </Label>
          <div className="flex items-center">
            <Input
              id={`${idPrefix}-subdomain`}
              type="text"
              placeholder="con-blinkcx1"
              value={subdomain}
              onChange={(event) => {
                setSubdomain(event.target.value);
                if (connectError) setConnectError(null);
              }}
              disabled={disabled || isConnecting}
              className="rounded-r-none font-mono text-sm"
            />
            <span className="inline-flex h-9 items-center rounded-r-md border border-l-0 border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-2.5 text-xs text-[var(--text-muted)]">
              .zendesk.com
            </span>
          </div>
        </div>

        <Button
          type="button"
          onClick={handleConnectClick}
          disabled={disabled || isConnecting || status?.configured === false}
        >
          {isConnecting ? (
            <>
              <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />
              Waiting for Zendesk…
            </>
          ) : (
            <>
              <ExternalLink className="h-4 w-4" aria-hidden="true" />
              Connect Zendesk OAuth
            </>
          )}
        </Button>
      </div>

      {status?.configured === false ? (
        <Alert variant="warning">
          <AlertDescription className="text-xs">
            Set <code>ZENDESK_OAUTH_CLIENT_ID</code> (and{" "}
            <code>ZENDESK_OAUTH_CLIENT_SECRET</code> if Confidential),{" "}
            <code>ZENDESK_OAUTH_SUBDOMAIN</code>, and <code>ZENDESK_OAUTH_SCOPES</code> in your
            root <code>.env</code>, add <code>{status.redirectUri}</code> to your Zendesk OAuth
            client&apos;s Redirect URLs, and restart <code>npm run dev</code>.
          </AlertDescription>
        </Alert>
      ) : null}

      {connectError ? (
        <Alert variant="destructive">
          <AlertDescription className="text-xs">{connectError}</AlertDescription>
        </Alert>
      ) : null}

      <div className="space-y-2 border-t border-[var(--border-subtle)] pt-2.5">
        <button
          type="button"
          onClick={() => setShowManual((prev) => !prev)}
          className="text-xs font-medium text-[var(--text-secondary)] underline-offset-2 hover:text-[var(--text-primary)] hover:underline"
        >
          {showManual || manualKey.length > 0
            ? "Hide manual OAuth token paste"
            : "Or paste an existing OAuth access token manually"}
        </button>

        {showManual || manualKey.length > 0 ? (
          <ProtectedKeyInput
            id={`${idPrefix}-manual-key`}
            value={manualKey}
            onChange={onChangeManualKey}
            disabled={disabled}
          />
        ) : null}
      </div>
    </div>
  );
}
