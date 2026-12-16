"use client";

import * as React from "react";
import Link from "next/link";
import {
  CheckCircle2,
  ExternalLink,
  KeyRound,
  LoaderCircle,
  Lock,
  LogOut,
  Plus,
  ShieldCheck,
  Sparkles,
  Users,
} from "lucide-react";
import { Alert, AlertDescription } from "@/shared/components/ui/alert";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import { Label } from "@/shared/components/ui/label";
import { APP_ROUTES } from "@/shared/constants/constants";
import { ProtectedKeyInput } from "@/modules/workbooks/components/protected-key-input";
import { OAuthConfigDialog } from "@/modules/oauth-library/components/oauth-config-dialog";
import {
  matchOAuthConfigForWorkbook,
  type OAuthLibraryConfig,
  type OAuthMatchReason,
} from "@/modules/oauth-library/services/oauth-library-core";
import { fetchOAuthLibraryConfigs } from "@/modules/oauth-library/services/oauth-library-client";

export interface ConnectedZendeskOAuth {
  sessionId: string;
  maskedPreview: string;
  subdomain: string;
  scope: string;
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

const MATCH_REASON_LABELS: Record<Exclude<OAuthMatchReason, "none">, string> = {
  "primary-subdomain": "Auto-matched by Zendesk subdomain",
  "brand-subdomain": "Auto-matched by associated brand",
  "single-available": "Auto-selected from OAuth Library",
};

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
  const [libraryState, setLibraryState] = React.useState<{
    loadedKey: string | null;
    configs: OAuthLibraryConfig[];
    error: string | null;
  }>({
    loadedKey: null,
    configs: [],
    error: null,
  });
  const [selectedConfigId, setSelectedConfigId] = React.useState<string>("");
  const [matchReason, setMatchReason] = React.useState<OAuthMatchReason>("none");
  const [isAddDialogOpen, setIsAddDialogOpen] = React.useState(false);

  const [isConnecting, setIsConnecting] = React.useState(false);
  const [connectError, setConnectError] = React.useState<string | null>(null);
  const [showManual, setShowManual] = React.useState(false);

  const loadKey = detectedSubdomain ?? "__none__";
  const isLoadingLibrary = libraryState.loadedKey !== loadKey;
  const libraryConfigs = libraryState.configs;
  const libraryError = libraryState.error;

  // Check if matching OAuth is available in the user's OAuth Library (personal + shared).
  React.useEffect(() => {
    let active = true;

    fetchOAuthLibraryConfigs()
      .then((configs) => {
        if (!active) return;
        setLibraryState({ loadedKey: loadKey, configs, error: null });
        const match = matchOAuthConfigForWorkbook(configs, detectedSubdomain, "zendesk");
        setMatchReason(match.matchReason);
        if (match.matched) {
          setSelectedConfigId(match.matched.id);
        } else if (configs[0]) {
          setSelectedConfigId(configs[0].id);
        } else {
          setSelectedConfigId("");
        }
      })
      .catch((err) => {
        if (!active) return;
        setLibraryState({
          loadedKey: loadKey,
          configs: [],
          error: err instanceof Error ? err.message : "Unable to check your OAuth Library.",
        });
      });

    return () => {
      active = false;
    };
  }, [detectedSubdomain, loadKey]);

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

  const selectedConfig = React.useMemo(
    () => libraryConfigs.find((cfg) => cfg.id === selectedConfigId) ?? null,
    [libraryConfigs, selectedConfigId],
  );

  const handleConnectClick = () => {
    if (!selectedConfig) {
      setConnectError("Add or select an OAuth configuration from your Library first.");
      return;
    }

    setConnectError(null);
    setIsConnecting(true);

    const startUrl = `/api/oauth/zendesk/start?configId=${encodeURIComponent(selectedConfig.id)}`;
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

  const handleNewConfigSaved = (created: OAuthLibraryConfig) => {
    setLibraryState((prev) => ({
      loadedKey: loadKey,
      configs: [created, ...prev.configs.filter((item) => item.id !== created.id)],
      error: null,
    }));
    setSelectedConfigId(created.id);
    setMatchReason("primary-subdomain");
    setConnectError(null);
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
        <div
          className="flex items-center gap-2 text-xs text-[var(--text-secondary)] select-none"
          onCopy={(event) => event.preventDefault()}
          onCut={(event) => event.preventDefault()}
          onContextMenu={(event) => event.preventDefault()}
          draggable={false}
        >
          <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-[var(--gold-primary)]" aria-hidden="true" />
          <span>
            Protected token:{" "}
            <code className="font-mono">{connectedSession.maskedPreview}</code>{" "}
            (stored server-side only; non-copyable).
          </span>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {isLoadingLibrary ? (
        <div className="flex items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/40 px-3 py-2.5 text-xs text-[var(--text-secondary)]">
          <LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          Checking your OAuth Library for a matching configuration…
        </div>
      ) : libraryConfigs.length > 0 ? (
        <div className="space-y-3">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
            <div className="flex-1 space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Label htmlFor={`${idPrefix}-library-select`} className="text-xs text-[var(--text-secondary)]">
                  OAuth Library Configuration
                </Label>
                {matchReason !== "none" ? (
                  <Badge variant="emerald" className="text-[10px]">
                    <Sparkles className="mr-1 h-3 w-3" aria-hidden="true" />
                    {MATCH_REASON_LABELS[matchReason]}
                  </Badge>
                ) : detectedSubdomain ? (
                  <Badge variant="gold" className="text-[10px]">
                    No exact match for {detectedSubdomain}
                  </Badge>
                ) : null}
              </div>

              <select
                id={`${idPrefix}-library-select`}
                value={selectedConfigId}
                disabled={disabled || isConnecting}
                onChange={(event) => {
                  setSelectedConfigId(event.target.value);
                  setConnectError(null);
                }}
                className="flex h-9 w-full rounded-md border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-3 py-1 text-sm text-[var(--text-primary)] shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {libraryConfigs.map((cfg) => (
                  <option key={cfg.id} value={cfg.id}>
                    {cfg.name} — {cfg.subdomain}.zendesk.com
                    {cfg.isOwner ? " (Personal)" : ` (Shared by ${cfg.owner?.displayName || cfg.owner?.email || "Owner"})`}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center gap-2">
              <Button
                type="button"
                onClick={handleConnectClick}
                disabled={disabled || isConnecting || !selectedConfig}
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
          </div>

          {selectedConfig ? (
            <div
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/40 px-3 py-2 text-xs text-[var(--text-secondary)] select-none"
              onCopy={(event) => event.preventDefault()}
              onCut={(event) => event.preventDefault()}
              onContextMenu={(event) => event.preventDefault()}
              draggable={false}
            >
              <div className="flex flex-wrap items-center gap-2">
                <Lock className="h-3.5 w-3.5 text-[var(--gold-primary)]" aria-hidden="true" />
                <span>
                  {selectedConfig.hasClientSecret
                    ? `Encrypted secret (${selectedConfig.secretMaskedPreview || "••••••••••••"})`
                    : "Public PKCE client"}
                </span>
                <span>·</span>
                <span className="font-mono">Scope: {selectedConfig.scopes}</span>
                {!selectedConfig.isOwner ? (
                  <>
                    <span>·</span>
                    <span className="inline-flex items-center gap-1">
                      <Users className="h-3 w-3" aria-hidden="true" />
                      Shared
                    </span>
                  </>
                ) : null}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setIsAddDialogOpen(true)}
                  disabled={disabled || isConnecting}
                  className="font-medium text-[var(--gold-primary)] underline-offset-2 hover:underline"
                >
                  + Add OAuth
                </button>
                <span>·</span>
                <Link
                  href={APP_ROUTES.oauthLibrary}
                  className="font-medium text-[var(--text-secondary)] underline-offset-2 hover:text-[var(--text-primary)] hover:underline"
                >
                  Manage Library
                </Link>
              </div>
            </div>
          ) : null}
        </div>
      ) : (
        <div className="space-y-2.5 rounded-lg border border-dashed border-[var(--border-subtle)] bg-[var(--surface-secondary)]/40 p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="space-y-0.5">
              <p className="flex items-center gap-1.5 text-sm font-medium text-[var(--text-primary)]">
                <KeyRound className="h-4 w-4 text-[var(--gold-primary)]" aria-hidden="true" />
                No OAuth configuration in your Library
              </p>
              <p className="text-xs text-[var(--text-secondary)]">
                {detectedSubdomain
                  ? `Add a personal OAuth config prefilled for ${detectedSubdomain}.zendesk.com. It will be encrypted and stored in the database.`
                  : "Add a personal Zendesk OAuth config to your Library. It will be encrypted and stored in the database."}
              </p>
            </div>
            <Button
              type="button"
              size="sm"
              disabled={disabled}
              onClick={() => setIsAddDialogOpen(true)}
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              Add OAuth
            </Button>
          </div>
        </div>
      )}

      {libraryError ? (
        <Alert variant="warning">
          <AlertDescription className="text-xs">{libraryError}</AlertDescription>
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

      <OAuthConfigDialog
        open={isAddDialogOpen}
        mode="create"
        prefillSubdomain={detectedSubdomain}
        onOpenChange={setIsAddDialogOpen}
        onSaved={handleNewConfigSaved}
      />
    </div>
  );
}
