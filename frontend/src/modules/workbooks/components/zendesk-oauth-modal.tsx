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
      <DialogContent className="max-h-[88dvh] w-[min(94vw,600px)] max-w-[600px] overflow-x-hidden overflow-y-auto qa-scrollbar">
        <DialogHeader className="min-w-0">
          <DialogTitle className="flex items-center gap-2">
            <KeyRound className="h-5 w-5 text-[var(--gold-primary)]" aria-hidden="true" />
            Connect Your Zendesk Account
          </DialogTitle>
          <DialogDescription>
            This workbook includes steps that verify results in Zendesk. Connect using a saved
            OAuth connection (or add a new one) before starting your test run.
          </DialogDescription>
        </DialogHeader>

        <div className="min-w-0 space-y-4">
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
              Your Zendesk sign-in is used only for this test run and stays hidden for security.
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
