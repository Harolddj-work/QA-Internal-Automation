import * as React from "react";
import { cn } from "@/shared/utils/utils";

function Skeleton({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        "animate-pulse rounded-md bg-[var(--surface-secondary)]/80",
        className,
      )}
      {...props}
    />
  );
}

export { Skeleton };
