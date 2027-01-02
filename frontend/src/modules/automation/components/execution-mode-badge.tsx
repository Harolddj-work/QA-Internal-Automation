import { FlaskConical, ShieldCheck } from "lucide-react";
import { cn } from "@/shared/utils/utils";
import type { HistoryExecutionMode } from "@/shared/types";

export interface ExecutionModeBadgeProps {
  mode: HistoryExecutionMode;
  className?: string;
}

export function ExecutionModeBadge({
  mode,
  className,
}: ExecutionModeBadgeProps) {
  const isSimulated = mode === "SIMULATED";

  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-medium tracking-wide",
        isSimulated
          ? "border-[var(--gold-badge-border)] bg-[var(--gold-badge-bg)] text-[var(--gold-badge-fg)]"
          : "border-[var(--emerald-badge-border)] bg-[var(--emerald-badge-bg)] text-[var(--emerald-badge-fg)]",
        className,
      )}
      aria-label={
        isSimulated
          ? "Execution mode: Simulated data"
          : "Execution mode: Real execution"
      }
    >
      {isSimulated ? (
        <FlaskConical className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      ) : (
        <ShieldCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      )}
      <span>{isSimulated ? "SIMULATED DATA" : "REAL"}</span>
    </span>
  );
}
