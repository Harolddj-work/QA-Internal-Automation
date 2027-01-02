"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Camera,
  CheckCircle2,
  Globe,
  KeyRound,
  Mail,
  MessageCircle,
  Music2,
  Plug,
  Plus,
  RotateCcw,
  Sparkles,
  Trash2,
} from "lucide-react";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/shared/components/ui/dialog";
import { SelectField } from "@/shared/components/ui/select-field";
import {
  ALL_WORKBOOK_CONNECTION_IDS,
  type DetectedConnectionUsage,
  type WorkbookConnectionId,
} from "@/modules/workbooks/services/auth-requirements";
import {
  ZendeskAccountConnector,
  type SignedInZendeskAccount,
} from "@/modules/workbooks/components/zendesk-account-connector";
import {
  ZendeskOAuthConnector,
  type ConnectedZendeskOAuth,
} from "@/modules/workbooks/components/zendesk-oauth-connector";
import {
  EmailConnector,
  type ConnectedEmailAccount,
} from "@/modules/workbooks/components/email-connector";
import { BrowserAccountConnector } from "@/modules/workbooks/components/browser-account-connector";
import type { BrowserAccountProvider } from "../../../../apps/worker/src/execution/browser-account-session";

interface ConnectionMeta {
  id: WorkbookConnectionId;
  label: string;
  shortDescription: string;
  icon: typeof Globe;
}

export const CONNECTION_CATALOG: Record<WorkbookConnectionId, ConnectionMeta> = {
  zendesk_account: {
    id: "zendesk_account",
    label: "Zendesk Account",
    shortDescription: "Sign in once for Zendesk Agent Workspace and ticket checks.",
    icon: Globe,
  },
  zendesk_oauth: {
    id: "zendesk_oauth",
    label: "Zendesk OAuth",
    shortDescription: "Connect via OAuth token for Zendesk API verification.",
    icon: KeyRound,
  },
  gmail: {
    id: "gmail",
    label: "Gmail (Browser Sign-In)",
    shortDescription: "Sign in once to Gmail in a local browser window (no App Password needed).",
    icon: Mail,
  },
  email_smtp: {
    id: "email_smtp",
    label: "Email (SMTP / IMAP)",
    shortDescription: "Send test emails and check replies in the background via SMTP/IMAP.",
    icon: Mail,
  },
  facebook: {
    id: "facebook",
    label: "Facebook / Messenger",
    shortDescription: "Reuse a saved Facebook & Messenger test account session.",
    icon: MessageCircle,
  },
  instagram: {
    id: "instagram",
    label: "Instagram",
    shortDescription: "Reuse a saved Instagram test account session.",
    icon: Camera,
  },
  tiktok: {
    id: "tiktok",
    label: "TikTok",
    shortDescription: "Reuse a saved TikTok test account session.",
    icon: Music2,
  },
};

interface StoredConnectionPrefs {
  added: WorkbookConnectionId[];
  dismissed: WorkbookConnectionId[];
}

function prefsStorageKey(projectId: string): string {
  return `qa_project_connections_v1:${projectId}`;
}

function readPrefs(projectId: string): StoredConnectionPrefs {
  if (typeof window === "undefined") return { added: [], dismissed: [] };
  try {
    const raw = window.localStorage.getItem(prefsStorageKey(projectId));
    if (!raw) return { added: [], dismissed: [] };
    const parsed = JSON.parse(raw) as Partial<StoredConnectionPrefs>;
    return {
      added: Array.isArray(parsed.added) ? parsed.added : [],
      dismissed: Array.isArray(parsed.dismissed) ? parsed.dismissed : [],
    };
  } catch {
    return { added: [], dismissed: [] };
  }
}

function writePrefs(projectId: string, prefs: StoredConnectionPrefs): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(prefsStorageKey(projectId), JSON.stringify(prefs));
  } catch {
    // Ignore storage quota errors
  }
}

export interface WorkbookConnectionsDialogProps {
  projectId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  disabled?: boolean;
  requiresEnvironment: boolean;
  detected: Record<WorkbookConnectionId, DetectedConnectionUsage>;
  zendeskSubdomain: string | null;
  zendeskApiSubdomain: string | null;
  zendeskAccountSession: SignedInZendeskAccount | null;
  onZendeskAccountChange: (next: SignedInZendeskAccount | null) => void;
  requiresTransferAgent?: boolean;
  connectedOAuth: ConnectedZendeskOAuth | null;
  manualOAuthKey: string;
  onOAuthConnected: (session: ConnectedZendeskOAuth) => void;
  onOAuthDisconnected: () => void;
  onChangeManualOAuthKey: (next: string) => void;
  emailAccount: ConnectedEmailAccount | null;
  onEmailAccountChange: (next: ConnectedEmailAccount | null) => void;
  browserAccountSignedIn: Partial<Record<BrowserAccountProvider, boolean>>;
  onBrowserAccountStatusChange: (provider: BrowserAccountProvider, signedIn: boolean) => void;
}

export function WorkbookConnectionsDialog({
  projectId,
  open,
  onOpenChange,
  disabled = false,
  requiresEnvironment,
  detected,
  zendeskSubdomain,
  zendeskApiSubdomain,
  zendeskAccountSession,
  onZendeskAccountChange,
  requiresTransferAgent = false,
  connectedOAuth,
  manualOAuthKey,
  onOAuthConnected,
  onOAuthDisconnected,
  onChangeManualOAuthKey,
  emailAccount,
  onEmailAccountChange,
  browserAccountSignedIn,
  onBrowserAccountStatusChange,
}: WorkbookConnectionsDialogProps) {
  const [prefs, setPrefs] = useState<StoredConnectionPrefs>(() => readPrefs(projectId));
  const [pendingAdd, setPendingAdd] = useState<string>("");
  const [removingId, setRemovingId] = useState<WorkbookConnectionId | null>(null);
  const [transferAgentSession, setTransferAgentSession] = useState<SignedInZendeskAccount | null>(null);
  const [showTransferAgent, setShowTransferAgent] = useState<boolean>(requiresTransferAgent);

  useEffect(() => {
    if (requiresTransferAgent) setShowTransferAgent(true);
  }, [requiresTransferAgent]);

  useEffect(() => {
    if (!open) return;
    let active = true;
    fetch("/api/zendesk-session?agent=transfer", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!active || !data) return;
        if (data.signedIn) {
          setTransferAgentSession(data as SignedInZendeskAccount);
          setShowTransferAgent(true);
        } else {
          setTransferAgentSession(null);
        }
      })
      .catch(() => {});
    return () => { active = false; };
  }, [open]);

  const updatePrefs = useCallback(
    (updater: (prev: StoredConnectionPrefs) => StoredConnectionPrefs) => {
      setPrefs((prev) => {
        const next = updater(prev);
        writePrefs(projectId, next);
        return next;
      });
    },
    [projectId],
  );

  const isConnected = useCallback(
    (id: WorkbookConnectionId): boolean => {
      switch (id) {
        case "zendesk_account":
          return Boolean(zendeskAccountSession);
        case "zendesk_oauth":
          return Boolean(connectedOAuth || manualOAuthKey.trim());
        case "email_smtp":
          return Boolean(emailAccount);
        case "gmail":
        case "facebook":
        case "instagram":
        case "tiktok":
          return Boolean(browserAccountSignedIn[id]);
      }
    },
    [
      zendeskAccountSession,
      connectedOAuth,
      manualOAuthKey,
      emailAccount,
      browserAccountSignedIn,
    ],
  );

  const availableIds = useMemo(
    () =>
      ALL_WORKBOOK_CONNECTION_IDS.filter(
        (id) => !(id === "zendesk_oauth" && requiresEnvironment),
      ),
    [requiresEnvironment],
  );

  // Visible cards: (auto-detected & not dismissed) OR manually added OR currently connected
  const visibleIds = useMemo(() => {
    const addedSet = new Set(prefs.added);
    const dismissedSet = new Set(prefs.dismissed);
    return availableIds.filter((id) => {
      if (isConnected(id)) return true;
      if (addedSet.has(id)) return true;
      if (detected[id]?.detected && !dismissedSet.has(id)) return true;
      return false;
    });
  }, [availableIds, prefs.added, prefs.dismissed, detected, isConnected]);

  const addableIds = useMemo(
    () => availableIds.filter((id) => !visibleIds.includes(id)),
    [availableIds, visibleIds],
  );

  const dismissedDetectedCount = useMemo(
    () =>
      availableIds.filter(
        (id) => detected[id]?.detected && prefs.dismissed.includes(id) && !visibleIds.includes(id),
      ).length,
    [availableIds, detected, prefs.dismissed, visibleIds],
  );

  const handleAddConnection = (idRaw: string) => {
    const id = idRaw as WorkbookConnectionId;
    if (!availableIds.includes(id)) return;
    updatePrefs((prev) => ({
      added: prev.added.includes(id) ? prev.added : [...prev.added, id],
      dismissed: prev.dismissed.filter((item) => item !== id),
    }));
    setPendingAdd("");
  };

  const handleRemoveConnection = async (id: WorkbookConnectionId) => {
    setRemovingId(id);
    try {
      // If currently connected, clear/disconnect the active session cleanly first
      if (isConnected(id)) {
        if (id === "zendesk_account") {
          await fetch("/api/zendesk-session", { method: "DELETE" }).catch(() => {});
          onZendeskAccountChange(null);
        } else if (id === "zendesk_oauth") {
          onOAuthDisconnected();
          onChangeManualOAuthKey("");
        } else if (id === "email_smtp") {
          await fetch("/api/email-connection", { method: "DELETE" }).catch(() => {});
          onEmailAccountChange(null);
        } else if (id === "gmail" || id === "facebook" || id === "instagram" || id === "tiktok") {
          await fetch(`/api/browser-account-session/${id}`, { method: "DELETE" }).catch(() => {});
          onBrowserAccountStatusChange(id, false);
        }
      }
      updatePrefs((prev) => ({
        added: prev.added.filter((item) => item !== id),
        dismissed: detected[id]?.detected
          ? prev.dismissed.includes(id)
            ? prev.dismissed
            : [...prev.dismissed, id]
          : prev.dismissed,
      }));
    } finally {
      setRemovingId(null);
    }
  };

  const handleRestoreDetected = () => {
    updatePrefs((prev) => ({
      ...prev,
      dismissed: [],
    }));
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        size="xl"
        className="max-h-[88dvh] w-[min(94vw,680px)] max-w-[680px] overflow-x-hidden overflow-y-auto qa-scrollbar"
      >
        <DialogHeader className="min-w-0">
          <DialogTitle className="flex items-center gap-2">
            <Plug className="h-4 w-4 text-[var(--primary)]" aria-hidden="true" />
            Connections
          </DialogTitle>
          <DialogDescription>
            Connections needed by your test cases appear automatically. Add extra
            accounts or remove ones you don&apos;t need.
          </DialogDescription>
        </DialogHeader>

        {/* Add Connection Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/30 px-3 py-2.5">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
            <SelectField
              aria-label="Add a connection"
              placeholder={
                addableIds.length > 0
                  ? "Choose a connection to add..."
                  : "All connection types are already shown"
              }
              value={pendingAdd}
              disabled={disabled || addableIds.length === 0}
              onValueChange={(next) => {
                setPendingAdd(next);
                if (next) handleAddConnection(next);
              }}
              className="h-8 min-w-[220px] flex-1 text-xs"
              options={addableIds.map((id) => {
                const info = CONNECTION_CATALOG[id];
                const usage = detected[id];
                return {
                  value: id,
                  label: usage?.detected
                    ? `${info.label} (detected in ${usage.caseCount} ${usage.caseCount === 1 ? "case" : "cases"})`
                    : info.label,
                };
              })}
            />
            {pendingAdd && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-8 text-xs"
                onClick={() => handleAddConnection(pendingAdd)}
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                Add
              </Button>
            )}
          </div>
          {dismissedDetectedCount > 0 && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-8 text-xs"
              onClick={handleRestoreDetected}
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              Show detected ({dismissedDetectedCount})
            </Button>
          )}
        </div>

        {/* Active / Auto-Detected Connections List */}
        <div className="min-w-0 space-y-3 pt-1">
          {visibleIds.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[var(--border-subtle)] bg-[var(--surface-secondary)]/20 px-5 py-8 text-center">
              <CheckCircle2
                className="mx-auto h-6 w-6 text-[var(--status-pass-fg)]"
                aria-hidden="true"
              />
              <p className="mt-2 text-sm font-medium text-[var(--text-primary)]">
                No sign-in connections needed right now
              </p>
              <p className="mt-1 text-xs text-[var(--text-secondary)]">
                Your current test cases don&apos;t require any saved account sessions.
                Use the dropdown above if you want to add Zendesk, Gmail, or another connection.
              </p>
            </div>
          ) : (
            visibleIds.map((id) => {
              const meta = CONNECTION_CATALOG[id];
              const Icon = meta.icon;
              const usage = detected[id];
              const connected = isConnected(id);
              const isRemoving = removingId === id;

              return (
                <section
                  key={id}
                  aria-label={meta.label}
                  className="min-w-0 space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <Icon
                          className="h-4 w-4 shrink-0 text-[var(--primary)]"
                          aria-hidden="true"
                        />
                        <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                          {meta.label}
                        </h3>
                        {id === "zendesk_account" && zendeskAccountSession ? (
                          <Badge
                            variant={
                              zendeskAccountSession.verificationState === "verified"
                                ? "emerald"
                                : zendeskAccountSession.verificationState === "unavailable"
                                  ? "gold"
                                  : "muted"
                            }
                            className="text-[11px]"
                          >
                            {zendeskAccountSession.verificationState === "verified"
                              ? "Verified"
                              : zendeskAccountSession.verificationState === "unavailable"
                                ? "Unavailable"
                                : "Saved"}
                          </Badge>
                        ) : connected ? (
                          <Badge variant="emerald" className="text-[11px]">
                            Connected
                          </Badge>
                        ) : usage?.detected ? (
                          <Badge variant="gold" className="inline-flex items-center gap-1 text-[11px]">
                            <Sparkles className="h-2.5 w-2.5" aria-hidden="true" />
                            Needed by {usage.caseCount} {usage.caseCount === 1 ? "case" : "cases"}
                          </Badge>
                        ) : (
                          <Badge variant="muted" className="text-[11px]">
                            Optional
                          </Badge>
                        )}
                      </div>
                      <p className="text-xs text-[var(--text-secondary)]">
                        {meta.shortDescription}
                      </p>
                    </div>

                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={disabled || isRemoving}
                      title={connected ? `Disconnect and remove ${meta.label}` : `Remove ${meta.label}`}
                      onClick={() => void handleRemoveConnection(id)}
                      className="h-7 px-2 text-xs text-[var(--text-muted)] hover:text-[var(--status-fail-fg)]"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{isRemoving ? "Removing…" : "Remove"}</span>
                    </Button>
                  </div>

                  {id === "zendesk_account" && (
                    <div className="space-y-3">
                      <ZendeskAccountConnector
                        idPrefix="zendesk-account-inline"
                        detectedSubdomain={zendeskApiSubdomain}
                        accountSession={zendeskAccountSession}
                        disabled={disabled}
                        onSessionChange={onZendeskAccountChange}
                      />
                      {showTransferAgent || transferAgentSession ? (
                        <div className="space-y-2 rounded-lg border border-dashed border-[var(--border-subtle)] bg-[var(--surface-secondary)]/25 p-3">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <span className="text-xs font-semibold text-[var(--text-primary)]">
                                Agent B — Transfer Only (2-Agent Routing)
                              </span>
                              {requiresTransferAgent && !transferAgentSession ? (
                                <Badge variant="gold" className="text-[10.5px]">
                                  Required for 2-agent routing tests
                                </Badge>
                              ) : null}
                            </div>
                          </div>
                          <ZendeskAccountConnector
                            idPrefix="zendesk-transfer-agent-inline"
                            detectedSubdomain={zendeskAccountSession?.subdomain ?? zendeskApiSubdomain}
                            accountSession={transferAgentSession}
                            disabled={disabled}
                            lockSite={Boolean(zendeskAccountSession?.subdomain)}
                            transferAgent
                            onSessionChange={setTransferAgentSession}
                          />
                        </div>
                      ) : (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-7 px-2 text-xs text-[var(--text-secondary)]"
                          onClick={() => setShowTransferAgent(true)}
                        >
                          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                          Add Agent B (Transfer Only) for 2-agent Omnichannel tests
                        </Button>
                      )}
                    </div>
                  )}

                  {id === "zendesk_oauth" && (
                    <ZendeskOAuthConnector
                      idPrefix="zendesk-oauth-inline"
                      detectedSubdomain={zendeskSubdomain}
                      connectedSession={connectedOAuth}
                      manualKey={manualOAuthKey}
                      disabled={disabled}
                      onConnected={onOAuthConnected}
                      onDisconnected={onOAuthDisconnected}
                      onChangeManualKey={onChangeManualOAuthKey}
                    />
                  )}

                  {id === "email_smtp" && (
                    <EmailConnector
                      idPrefix="workbook-email-inline"
                      emailAccount={emailAccount}
                      disabled={disabled}
                      onConnectionChange={onEmailAccountChange}
                    />
                  )}

                  {(id === "gmail" || id === "facebook" || id === "instagram" || id === "tiktok") && (
                    <BrowserAccountConnector
                      provider={id}
                      disabled={disabled}
                      embedded
                      onStatusChange={onBrowserAccountStatusChange}
                    />
                  )}
                </section>
              );
            })
          )}
        </div>

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => onOpenChange(false)}
          >
            Done
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
