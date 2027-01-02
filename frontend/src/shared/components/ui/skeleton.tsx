import * as React from "react";
import { cn } from "@/shared/utils/utils";

function Skeleton({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        "max-w-full animate-pulse rounded-md bg-[var(--surface-secondary)]/80 motion-reduce:animate-none",
        className,
      )}
      {...props}
    />
  );
}

export { Skeleton };
