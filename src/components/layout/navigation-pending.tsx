"use client";

import { useLinkStatus } from "next/link";

export function NavigationPending() {
  const { pending } = useLinkStatus();
  if (!pending) return null;

  return (
    <span
      role="status"
      className="pointer-events-none absolute inset-x-2 bottom-0 h-0.5 rounded bg-[var(--gold-primary)] motion-safe:animate-pulse"
    >
      <span className="sr-only">Loading page</span>
    </span>
  );
}
