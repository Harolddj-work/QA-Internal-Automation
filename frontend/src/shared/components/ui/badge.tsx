import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import {
  AlertOctagon,
  AlertTriangle,
  Award,
  Ban,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Loader2,
  MinusCircle,
  RotateCcw,
  XCircle,
} from "lucide-react";
import {
  QA_WORKFLOW_STATUS_META,
  RUN_STATUS_META,
  TEST_OUTCOME_META,
  type QaWorkflowStatus,
} from "@/shared/constants/constants";
import { cn } from "@/shared/utils/utils";
import type { RunStatus, TestOutcome } from "@/shared/types";

const badgeVariants = cva(
  "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium tracking-wide transition-colors",
  {
    variants: {
      variant: {
        default:
          "border-[var(--border-subtle)] bg-[var(--surface-secondary)] text-[var(--text-primary)]",
        gold: "border-[var(--gold-badge-border)] bg-[var(--gold-badge-bg)] text-[var(--gold-badge-fg)]",
        emerald:
          "border-[var(--emerald-badge-border)] bg-[var(--emerald-badge-bg)] text-[var(--emerald-badge-fg)]",
        muted:
          "border-[var(--border-subtle)]/80 bg-transparent text-[var(--text-secondary)]",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  },
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

function Badge({ className, variant, ...props }: BadgeProps) {
  return (
    <span className={cn(badgeVariants({ variant }), className)} {...props} />
  );
}

type StatusValue = TestOutcome | RunStatus | QaWorkflowStatus;

const STATUS_ICONS: Record<StatusValue, React.ComponentType<{ className?: string }>> = {
  PASS: CheckCircle2,
  COMPLETED: CheckCircle2,
  FAIL: XCircle,
  FAILED: XCircle,
  CANCELLED: Ban,
  FLAKY: AlertTriangle,
  CANNOT_RUN: Ban,
  RUNNING: Loader2,
  QUEUED: Clock,
  EXECUTION_ERROR: AlertOctagon,
  NEEDS_REVIEW: Clock,
  BLOCKED: Ban,
  SKIPPED: MinusCircle,
  AWAITING_REVIEW: Clock,
  IN_REVIEW: ClipboardCheck,
  CERTIFIED: Award,
  RETURNED: RotateCcw,
};

export interface StatusBadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  status: StatusValue;
}

/**
 * Accessible status badge that pairs semantic color tokens with an icon and text label.
 */
function StatusBadge({ status, className, ...props }: StatusBadgeProps) {
  const meta =
    status in TEST_OUTCOME_META
      ? TEST_OUTCOME_META[status as TestOutcome]
      : status in RUN_STATUS_META
        ? RUN_STATUS_META[status as RunStatus]
        : QA_WORKFLOW_STATUS_META[status as QaWorkflowStatus];

  const Icon = STATUS_ICONS[status];

  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium tracking-wide",
        meta.className,
        className,
      )}
      aria-label={`Status: ${meta.label}`}
      title={meta.description}
      {...props}
    >
      <Icon
        aria-hidden="true"
        className={cn("h-3.5 w-3.5", status === "RUNNING" && "animate-spin")}
      />
      <span>{meta.label}</span>
    </span>
  );
}

export { Badge, StatusBadge, badgeVariants };
