"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/shared/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/shared/components/ui/dialog";

export function CancelRunButton({
  target,
  label,
  onCancelled,
}: {
  target: { runId: string } | { interactionId: string };
  label?: string;
  onCancelled?: () => void;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [cancelled, setCancelled] = useState(false);
  const [error, setError] = useState("");

  async function cancel() {
    setPending(true);
    setError("");
    const endpoint = "runId" in target
      ? `/api/qa/runs/${target.runId}`
      : `/api/automation/interaction/${target.interactionId}`;
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "runId" in target ? "cancel" : "cancel-run" }),
      });
      if (!response.ok) {
        const result = await response.json().catch(() => null);
        if (response.status === 409) router.refresh();
        throw new Error(result?.error ?? "Unable to cancel this run.");
      }
      setOpen(false);
      setCancelled(true);
      router.refresh();
      onCancelled?.();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to cancel this run.");
    } finally {
      setPending(false);
    }
  }

  if (cancelled) return <span role="status" className="text-xs text-[var(--text-secondary)]">Run cancelled</span>;

  return (
    <Dialog open={open} onOpenChange={next => {
      if (!pending) {
        setError("");
        setOpen(next);
      }
    }}>
      <DialogTrigger asChild>
        <Button type="button" variant="outline" size="sm" aria-label={label ? `Cancel run for ${label}` : undefined}>
          Cancel run
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>Cancel this run?</DialogTitle>
          <DialogDescription>
            The run will stop. Actions already sent to the target system can still take effect.
          </DialogDescription>
        </DialogHeader>
        {error && <p role="alert" className="text-sm text-[var(--destructive)]">{error}</p>}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={pending}>Keep running</Button>
          <Button type="button" variant="destructive" onClick={() => void cancel()} disabled={pending}>
            {pending ? "Cancelling…" : "Cancel run"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
