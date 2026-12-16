"use client";

import * as React from "react";
import { KeyRound, ShieldCheck } from "lucide-react";
import { Button } from "@/shared/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/shared/components/ui/dialog";
import {
  ZendeskOAuthConnector,
  type ConnectedZendeskOAuth,
} from "@/modules/workbooks/components/zendesk-oauth-connector";

export interface ZendeskOAuthModalProps {
  open: boolean;
  detectedSubdomain: string | null;
  connectedSession: ConnectedZendeskOAuth | null;
  manualKey: string;
  matchedSignals: string[];
  onConnected: (session: ConnectedZendeskOAuth) => void;
  onDisconnected: () => void;
  onChangeManualKey: (nextValue: string) => void;
  onCancel: () => void;
  onConfirm: () => void;
}

export function ZendeskOAuthModal({
  open,
  detectedSubdomain,
  connectedSession,
  manualKey,
  matchedSignals,
  onConnected,
  onDisconnected,
  onChangeManualKey,
  onCancel,
  onConfirm,
}: ZendeskOAuthModalProps) {
  const hasCredential = Boolean(connectedSession) || manualKey.trim().length > 0;

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => { if (!nextOpen) onCancel(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <KeyRound className="h-5 w-5 text-[var(--gold-primary)]" aria-hidden="true" />
            Connect Zendesk OAuth
          </DialogTitle>
          <DialogDescription>
            This workbook includes test steps that use Zendesk OAuth. Connect using a matched
            configuration from your personal OAuth Library (or add a new encrypted config) before
            starting the automation run.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {matchedSignals.length > 0 ? (
            <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/60 p-3 text-xs text-[var(--text-secondary)]">
              <p className="font-medium text-[var(--text-primary)]">Detected in workbook:</p>
              <ul className="mt-1 list-disc space-y-0.5 pl-4">
                {matchedSignals.map((signal) => (
                  <li key={signal}>{signal}</li>
                ))}
              </ul>
            </div>
          ) : null}

          <ZendeskOAuthConnector
            idPrefix="zendesk-oauth-modal"
            detectedSubdomain={detectedSubdomain}
            connectedSession={connectedSession}
            manualKey={manualKey}
            onConnected={onConnected}
            onDisconnected={onDisconnected}
            onChangeManualKey={onChangeManualKey}
          />

          <div className="flex items-start gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/40 p-2.5 text-xs text-[var(--text-secondary)]">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[var(--gold-primary)]" aria-hidden="true" />
            <span>
              The access token is injected only as an ephemeral{" "}
              <code>Authorization: Bearer</code> header for <code>*.zendesk.com</code> requests
              and runtime placeholders during this run.
            </span>
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={onCancel}>
              Cancel
            </Button>
            <Button type="button" disabled={!hasCredential} onClick={onConfirm}>
              Continue &amp; Run Automation
            </Button>
          </DialogFooter>
        </div>
      </DialogContent>
    </Dialog>
  );
}
