"use client";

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
  preparing?: boolean;
  detectedSubdomain: string | null;
  accountSession: SignedInZendeskAccount | null;
  apiCallSignals: string[];
  checking?: boolean;
  error?: string;
  onSessionChange: (session: SignedInZendeskAccount | null) => void;
  onCancel: () => void;
  onConfirm: () => void;
}

export function ZendeskAccountModal({
  open,
  preparing = false,
  detectedSubdomain,
  accountSession,
  apiCallSignals,
  checking = false,
  error,
  onSessionChange,
  onCancel,
  onConfirm,
}: ZendeskAccountModalProps) {
  const sessionMatches = Boolean(accountSession && (!detectedSubdomain || accountSession.subdomain === detectedSubdomain));
  return (
    <Dialog open={open} onOpenChange={(nextOpen) => { if (!nextOpen && !checking) onCancel(); }}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Globe className="h-5 w-5 text-[var(--gold-primary)]" aria-hidden="true" />
            Sign in to Your Zendesk Account
          </DialogTitle>
          <DialogDescription>
            The selected cases need a Zendesk browser session. Sign in with the test account for the site and role listed in your test case.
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

          {accountSession && detectedSubdomain && !sessionMatches ? (
            <p role="alert" className="text-sm text-[var(--status-fail-fg)]">
              Your saved session is for {accountSession.subdomain}.zendesk.com. Sign in to {detectedSubdomain}.zendesk.com to continue {preparing ? "preparation" : "this run"}.
            </p>
          ) : !accountSession && (
            <p className="text-sm text-[var(--text-secondary)]">
              Workbench needs a saved browser session. If you already have Zendesk open, use the sign-in button here to connect the account for {preparing ? "preparation" : "this run"}.
            </p>
          )}
          <ZendeskAccountConnector
            key={detectedSubdomain ?? "zendesk"}
            idPrefix="zendesk-account-modal"
            detectedSubdomain={detectedSubdomain}
            accountSession={sessionMatches ? accountSession : null}
            lockSite={Boolean(detectedSubdomain)}
            disabled={checking}
            onSessionChange={onSessionChange}
          />
          {error && <p role="alert" className="text-sm text-[var(--status-fail-fg)]">{error}</p>}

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
            <Button type="button" variant="outline" disabled={checking} onClick={onCancel}>
              {preparing ? "Cancel preparation" : "Cancel"}
            </Button>
            <Button type="button" disabled={!sessionMatches || checking} onClick={onConfirm}>
              {checking ? "Checking sign-in…" : preparing ? "Continue to prepare" : "Continue"}
            </Button>
          </DialogFooter>
        </div>
      </DialogContent>
    </Dialog>
  );
}
