"use client";

import { useCallback, useState } from "react";
import { Button } from "@/shared/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/shared/components/ui/dialog";
import type { BrowserAccountProvider } from "../../../../apps/worker/src/execution/browser-account-session";
import { BrowserAccountConnector } from "./browser-account-connector";

export function BrowserAccountRunDialog({ providers, onClose, onContinue, preparing = false, onStatusChange }: {
  preparing?: boolean;
  onStatusChange?: (provider: BrowserAccountProvider, signedIn: boolean) => void;
  providers: BrowserAccountProvider[];
  onClose: () => void;
  onContinue: () => void;
}) {
  const [signedIn, setSignedIn] = useState<Partial<Record<BrowserAccountProvider, boolean>>>({});
  const handleStatus = useCallback((provider: BrowserAccountProvider, ready: boolean) => {
    setSignedIn(current => ({ ...current, [provider]: ready }));
    onStatusChange?.(provider, ready);
  }, [onStatusChange]);

  return (
    <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
      <DialogContent size="lg" className="max-h-[85dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{preparing ? "Sign in before preparing" : "Sign in before running"}</DialogTitle>
          <DialogDescription>Complete sign-in for the accounts used by the selected cases. Continue once their sessions are saved.</DialogDescription>
        </DialogHeader>
        {providers.map(provider => <BrowserAccountConnector key={provider} provider={provider} requireReconnect={!preparing} onStatusChange={handleStatus} />)}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>{preparing ? "Cancel preparation" : "Cancel run"}</Button>
          <Button type="button" disabled={!providers.every(provider => signedIn[provider])} onClick={onContinue}>{preparing ? "Continue to prepare" : "Continue to run"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
