"use client";

import * as React from "react";
import { CheckCircle2, Circle, Clock, LoaderCircle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Progress } from "@/components/ui/progress";
import type {
  AutomationProgressPhase,
  AutomationProgressSnapshot,
} from "@/services/upload/automation-service";

export interface AutomationProgressModalProps {
  open: boolean;
  fileName: string | null;
  progress: AutomationProgressSnapshot | null;
}

const PHASES: Array<{
  key: Exclude<AutomationProgressPhase, "completed">;
  label: string;
  description: string;
}> = [
  {
    key: "pipeline",
    label: "Workbook Pipeline",
    description: "Reading and normalizing Excel sheets & rows",
  },
  {
    key: "conversion",
    label: "Instruction Conversion",
    description: "Compiling test steps into Playwright actions",
  },
  {
    key: "execution",
    label: "Browser Execution",
    description: "Running automated tests in Chromium",
  },
  {
    key: "writeback",
    label: "Excel Writeback",
    description: "Saving results and embedding screenshots",
  },
];

const PHASE_ORDER: Record<AutomationProgressPhase, number> = {
  pipeline: 0,
  conversion: 1,
  execution: 2,
  writeback: 3,
  completed: 4,
};

function formatElapsed(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

export function AutomationProgressModal({
  open,
  fileName,
  progress,
}: AutomationProgressModalProps) {
  const [elapsedSeconds, setElapsedSeconds] = React.useState(0);

  React.useEffect(() => {
    if (!open) {
      setElapsedSeconds(0);
      return;
    }
    const startedAt = Date.now();
    const timer = window.setInterval(() => {
      setElapsedSeconds(Math.floor((Date.now() - startedAt) / 1000));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [open]);

  const currentPhase: AutomationProgressPhase = progress?.phase ?? "pipeline";
  const currentPhaseIdx = PHASE_ORDER[currentPhase] ?? 0;
  const percent = progress?.percent ?? 5;
  const activeDetail =
    progress?.detail ?? "Initializing automation run and preparing worker...";

  return (
    <Dialog open={open}>
      <DialogContent
        onEscapeKeyDown={(event) => event.preventDefault()}
        onPointerDownOutside={(event) => event.preventDefault()}
        onInteractOutside={(event) => event.preventDefault()}
        className="w-[calc(100%-2rem)] max-w-md min-w-0 overflow-hidden [&>button[aria-label='Close dialog']]:hidden"
      >
        <DialogHeader className="min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <DialogTitle className="flex items-center gap-2">
              <LoaderCircle
                className="h-5 w-5 shrink-0 animate-spin text-[var(--gold-primary)]"
                aria-hidden="true"
              />
              Running Automation
            </DialogTitle>
            <div className="flex items-center gap-1.5">
              <Badge variant="muted" className="font-mono">
                <Clock className="mr-1 h-3 w-3" aria-hidden="true" />
                {formatElapsed(elapsedSeconds)}
              </Badge>
              <Badge variant="gold" className="font-mono">
                {percent}%
              </Badge>
            </div>
          </div>
          <DialogDescription className="break-words">
            {fileName
              ? `Executing workbook "${fileName}".`
              : "Executing automated browser test cases."}
          </DialogDescription>
        </DialogHeader>

        <div className="min-w-0 space-y-4">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-medium text-[var(--text-primary)]">
                {progress?.phaseLabel ?? "Starting"}
              </span>
              {progress?.currentCaseIndex && progress?.totalCases ? (
                <span className="font-mono text-[var(--text-muted)]">
                  Case {progress.currentCaseIndex}/{progress.totalCases}
                </span>
              ) : null}
            </div>
            <Progress value={percent} />
            <p className="break-words text-xs text-[var(--text-secondary)]">
              {activeDetail}
            </p>
          </div>

          <ol className="space-y-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/40 p-3">
            {PHASES.map((phase, idx) => {
              const isDone = currentPhaseIdx > idx;
              const isActive = currentPhaseIdx === idx;
              return (
                <li
                  key={phase.key}
                  className="flex items-start gap-2.5 text-xs"
                >
                  {isDone ? (
                    <CheckCircle2
                      className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500"
                      aria-hidden="true"
                    />
                  ) : isActive ? (
                    <LoaderCircle
                      className="mt-0.5 h-4 w-4 shrink-0 animate-spin text-[var(--gold-primary)]"
                      aria-hidden="true"
                    />
                  ) : (
                    <Circle
                      className="mt-0.5 h-4 w-4 shrink-0 text-[var(--text-muted)]/50"
                      aria-hidden="true"
                    />
                  )}
                  <div className="min-w-0 flex-1">
                    <p
                      className={
                        isActive
                          ? "font-semibold text-[var(--text-primary)]"
                          : isDone
                            ? "font-medium text-[var(--text-secondary)]"
                            : "text-[var(--text-muted)]"
                      }
                    >
                      {phase.label}
                    </p>
                    <p className="text-[11px] text-[var(--text-muted)]">
                      {phase.description}
                    </p>
                  </div>
                </li>
              );
            })}
          </ol>

          <p className="text-[11px] text-[var(--text-muted)]">
            If a login test scenario prompts for 2FA, this window will automatically switch to
            the 2FA verification modal.
          </p>
        </div>
      </DialogContent>
    </Dialog>
  );
}
