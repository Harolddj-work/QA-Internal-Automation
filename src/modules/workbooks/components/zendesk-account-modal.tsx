"use client";

import * as React from "react";
import { Globe, ShieldCheck } from "lucide-react";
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
  ZendeskAccountConnector,
  type SignedInZendeskAccount,
} from "@/modules/workbooks/components/zendesk-account-connector";

export interface ZendeskAccountModalProps {
  open: boolean;
  detectedSubdomain: string | null;
  accountSession: SignedInZendeskAccount | null;
  apiCallSignals: string[];
  onSessionChange: (session: SignedInZendeskAccount | null) => void;
  onCancel: () => void;
  onConfirm: () => void;
}

export function ZendeskAccountModal({
  open,
  detectedSubdomain,
  accountSession,
  apiCallSignals,
  onSessionChange,
  onCancel,
  onConfirm,
}: ZendeskAccountModalProps) {
  return (
    <Dialog open={open} onOpenChange={(nextOpen) => { if (!nextOpen) onCancel(); }}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Globe className="h-5 w-5 text-[var(--gold-primary)]" aria-hidden="true" />
            Sign in to Your Zendesk Account
          </DialogTitle>
          <DialogDescription>
            This test calls a Zendesk API directly, so it does not use OAuth. Sign in to your
            Zendesk account once so the browser can access the API during this test run.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {apiCallSignals.length > 0 ? (
            <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/60 p-3 text-xs text-[var(--text-secondary)]">
              <p className="font-medium text-[var(--text-primary)]">Detected in selected tests:</p>
              <ul className="mt-1 list-disc space-y-0.5 pl-4">
                {apiCallSignals.map((signal) => (
                  <li key={signal}>{signal}</li>
                ))}
              </ul>
            </div>
          ) : null}

          <ZendeskAccountConnector
            idPrefix="zendesk-account-modal"
            detectedSubdomain={detectedSubdomain}
            accountSession={accountSession}
            onSessionChange={onSessionChange}
          />

          <div className="flex items-start gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/40 p-2.5 text-xs text-[var(--text-secondary)]">
            <ShieldCheck
              className="mt-0.5 h-4 w-4 shrink-0 text-[var(--gold-primary)]"
              aria-hidden="true"
            />
            <span>
              Your Zendesk login stays encrypted on the server for your account only and is never
              shared with other users.
            </span>
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={onCancel}>
              Cancel
            </Button>
            <Button type="button" disabled={!accountSession} onClick={onConfirm}>
              Continue &amp; Run Tests
            </Button>
          </DialogFooter>
        </div>
      </DialogContent>
    </Dialog>
  );
}
