import { AlertTriangle, CheckCircle2, XCircle } from "lucide-react";
import { IMPORT_READINESS_META } from "@/shared/constants/import-constants";
import { cn } from "@/shared/utils/utils";
import type { ImportReadiness } from "@/shared/types";

const READINESS_ICONS: Record<
  ImportReadiness,
  React.ComponentType<{ className?: string }>
> = {
  READY_FOR_REVIEW: CheckCircle2,
  INCOMPLETE: AlertTriangle,
  INVALID: XCircle,
};

export interface ReadinessBadgeProps {
  readiness: ImportReadiness;
  className?: string;
}

export function ReadinessBadge({ readiness, className }: ReadinessBadgeProps) {
  const meta = IMPORT_READINESS_META[readiness];
  const Icon = READINESS_ICONS[readiness];

  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-medium",
        meta.className,
        className,
      )}
      aria-label={`Readiness: ${meta.label}`}
      title={meta.description}
    >
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>{meta.label}</span>
    </span>
  );
}
