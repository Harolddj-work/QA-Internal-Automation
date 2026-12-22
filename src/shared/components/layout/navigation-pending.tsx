"use client";

import { useLinkStatus } from "next/link";
import { LoadingStatus } from "@/shared/components/ui/loading-status";

export function NavigationPending() {
  const { pending } = useLinkStatus();
  return pending ? <LoadingStatus label="Loading page…" delayed /> : null;
}
