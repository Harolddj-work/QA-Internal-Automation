"use client";

import * as React from "react";
import { historyRepository } from "@/modules/automation/services";
import type { ExecutionHistoryRun } from "@/shared/types";

function subscribeNoop(): () => void {
  return () => {};
}

export function useHistoryRuns(): {
  runs: readonly ExecutionHistoryRun[];
  isHydrated: boolean;
} {
  const runs = React.useSyncExternalStore(
    historyRepository.subscribe,
    historyRepository.getSnapshot,
    historyRepository.getServerSnapshot,
  );

  const isHydrated = React.useSyncExternalStore(
    subscribeNoop,
    () => true,
    () => false,
  );

  return { runs, isHydrated };
}
