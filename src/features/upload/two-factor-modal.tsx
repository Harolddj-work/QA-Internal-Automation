"use client";

import * as React from "react";
import { Clock, LoaderCircle, ShieldAlert } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import type { AutomationTwoFactorChallenge } from "@/services/upload/automation-service";

export interface TwoFactorModalProps {
  challenge: AutomationTwoFactorChallenge | null;
  onSubmitCode: (challengeId: string, code: string) => Promise<void>;
  onCancelChallenge: (challengeId: string) => Promise<void>;
}

function formatRemaining(ms: number): string {
  const totalSeconds = Math.max(0, Math.ceil(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

export function TwoFactorModal({
  challenge,
  onSubmitCode,
  onCancelChallenge,
}: TwoFactorModalProps) {
  const [code, setCode] = React.useState("");
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [remainingMs, setRemainingMs] = React.useState(0);

  const challengeId = challenge?.challengeId ?? null;

  React.useEffect(() => {
    setCode("");
    setError(null);
    setIsSubmitting(false);
  }, [challengeId]);

  React.useEffect(() => {
    if (!challenge) {
      setRemainingMs(0);
      return;
    }

    const expiresAtMs = Date.parse(challenge.expiresAt);
    const updateRemaining = () => {
      setRemainingMs(Math.max(0, expiresAtMs - Date.now()));
    };

    updateRemaining();
    const timer = window.setInterval(updateRemaining, 250);
    return () => window.clearInterval(timer);
  }, [challenge]);

  const isExpired = Boolean(challenge) && remainingMs <= 0;
  const totalMs = challenge?.timeoutMs || 120_000;
  const progressPercent = challenge
    ? Math.max(0, Math.min(100, (remainingMs / totalMs) * 100))
    : 0;
  const isUrgent = remainingMs > 0 && remainingMs <= 30_000;

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!challenge || isSubmitting || isExpired) return;
    const trimmed = code.trim();
    if (!trimmed) {
      setError("Enter the 2FA verification code before submitting.");
      return;
    }
    setIsSubmitting(true);
    setError(null);
    try {
      await onSubmitCode(challenge.challengeId, trimmed);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to submit 2FA code.");
      setIsSubmitting(false);
    }
  };

  const handleCancel = async () => {
    if (!challenge || isSubmitting) return;
    setIsSubmitting(true);
    setError(null);
    try {
      await onCancelChallenge(challenge.challengeId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to cancel 2FA challenge.");
      setIsSubmitting(false);
    }
  };

  return (
    <Dialog open={Boolean(challenge)}>
      <DialogContent
        onEscapeKeyDown={(event) => event.preventDefault()}
        onPointerDownOutside={(event) => event.preventDefault()}
        onInteractOutside={(event) => event.preventDefault()}
        className="w-[calc(100%-2rem)] max-w-md min-w-0 overflow-hidden [&>button[aria-label='Close dialog']]:hidden"
      >
        <DialogHeader className="min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <DialogTitle className="flex items-center gap-2">
              <ShieldAlert className="h-5 w-5 shrink-0 text-[var(--gold-primary)]" aria-hidden="true" />
              2FA Verification Required
            </DialogTitle>
            <Badge
              variant={isExpired || isUrgent ? "gold" : "muted"}
              className={
                isExpired || isUrgent
                  ? "border-[var(--status-error-border)] bg-[var(--status-error-bg)] font-mono text-[var(--status-error-text)]"
                  : "font-mono"
              }
            >
              <Clock className="mr-1 h-3 w-3" aria-hidden="true" />
              {formatRemaining(remainingMs)}
            </Badge>
          </div>
          <DialogDescription>
            Automation is paused while logging in. Submit the 2FA code within 2 minutes to
            continue, or this test case will be flagged as failed.
          </DialogDescription>
        </DialogHeader>

        {challenge ? (
          <form onSubmit={(event) => void handleSubmit(event)} className="min-w-0 space-y-4">
            <div className="min-w-0 space-y-1.5 overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/60 p-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-[var(--text-primary)]">
                  {challenge.testCaseId}
                </span>
                <span className="text-[var(--text-muted)]">
                  {challenge.sourceSheet} · Row {challenge.sourceRow} · Attempt {challenge.attempt}
                </span>
              </div>
              <p className="break-words text-[var(--text-secondary)]">{challenge.prompt}</p>
              {challenge.pageUrl ? (
                <p className="break-all font-mono text-[11px] text-[var(--text-muted)]">
                  {challenge.pageUrl}
                </p>
              ) : null}
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
                <span>Time remaining before test case fails</span>
                <span className="font-mono font-semibold text-[var(--text-primary)]">
                  {formatRemaining(remainingMs)} / 2:00
                </span>
              </div>
              <Progress value={progressPercent} />
            </div>

            <div className="space-y-2">
              <Label htmlFor="automation-2fa-code-input">2FA Verification Code</Label>
              <Input
                id="automation-2fa-code-input"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                placeholder="Enter 6-digit code"
                value={code}
                onChange={(event) => {
                  setCode(event.target.value);
                  if (error) setError(null);
                }}
                disabled={isSubmitting || isExpired}
                autoFocus
                className="font-mono text-base tracking-[0.25em]"
              />
            </div>

            {isExpired ? (
              <Alert variant="destructive">
                <AlertDescription>
                  The 2-minute verification window expired. The automation worker is flagging
                  this test case as failed.
                </AlertDescription>
              </Alert>
            ) : null}

            {error ? (
              <Alert variant="destructive">
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            ) : null}

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => void handleCancel()}
                disabled={isSubmitting || isExpired}
              >
                Cancel &amp; Fail Case
              </Button>
              <Button
                type="submit"
                disabled={isSubmitting || isExpired || !code.trim()}
              >
                {isSubmitting ? (
                  <>
                    <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />
                    Submitting…
                  </>
                ) : (
                  "Submit 2FA & Continue"
                )}
              </Button>
            </DialogFooter>
          </form>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
