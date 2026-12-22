"use client";

import { LoaderCircle } from "lucide-react";
import { useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { cn } from "@/shared/utils/utils";

const subscribe = () => () => {};

export function LoadingStatus({
  label = "Loading…",
  delayed = false,
}: {
  label?: string;
  delayed?: boolean;
}) {
  const container = useSyncExternalStore(subscribe, () => document.body, () => null);
  if (!container) return null;

  return createPortal(
    <div
      role="status"
      className={cn(
        "pointer-events-none fixed bottom-[max(1rem,env(safe-area-inset-bottom))] left-1/2 z-[60] flex w-max max-w-[calc(100%-2rem)] -translate-x-1/2 items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-4 py-3 text-sm font-medium text-[var(--text-primary)] shadow-xl print:hidden",
        delayed && "loading-popup-delayed",
      )}
    >
      <LoaderCircle className="size-4 shrink-0 motion-safe:animate-spin" aria-hidden="true" />
      <span>{label}</span>
    </div>,
    container,
  );
}
