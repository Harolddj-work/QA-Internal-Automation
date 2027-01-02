"use client";

import * as React from "react";
import * as ProgressPrimitive from "@radix-ui/react-progress";
import { cn } from "@/shared/utils/utils";

export interface ProgressProps
  extends React.ComponentPropsWithoutRef<typeof ProgressPrimitive.Root> {
  indeterminate?: boolean;
}

const Progress = React.forwardRef<
  React.ComponentRef<typeof ProgressPrimitive.Root>,
  ProgressProps
>(({ className, value, indeterminate = false, ...props }, ref) => {
  const clampedValue = Math.min(100, Math.max(0, value ?? 0));
  return (
    <ProgressPrimitive.Root
      ref={ref}
      value={indeterminate ? undefined : clampedValue}
      className={cn(
        "relative h-1.5 w-full overflow-hidden rounded-full bg-[var(--surface-secondary)]",
        className,
      )}
      {...props}
    >
      {indeterminate ? (
        <div className="qa-indeterminate-bar h-full w-2/5 rounded-full bg-[var(--primary)]" />
      ) : (
        <ProgressPrimitive.Indicator
          className="h-full w-full flex-1 rounded-full bg-[var(--primary)] transition-transform duration-300 ease-out"
          style={{ transform: `translateX(-${100 - clampedValue}%)` }}
        />
      )}
    </ProgressPrimitive.Root>
  );
});
Progress.displayName = ProgressPrimitive.Root.displayName;

export { Progress };
