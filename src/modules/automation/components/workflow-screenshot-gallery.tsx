"use client";

import * as React from "react";
import Image from "next/image";
import { ImageOff } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/shared/components/ui/dialog";
import type { WorkflowScreenshotPreview } from "@/modules/automation/services/automation-service";

export function WorkflowScreenshotGallery({
  screenshots,
}: {
  screenshots: WorkflowScreenshotPreview[];
}) {
  const [failedUrls, setFailedUrls] = React.useState<Set<string>>(() => new Set());

  if (!screenshots.length) return null;

  const markFailed = (url: string) => {
    setFailedUrls((current) => {
      if (current.has(url)) return current;
      const next = new Set(current);
      next.add(url);
      return next;
    });
  };

  return (
    <ul
      aria-label="Screenshots"
      className={
        screenshots.length === 1
          ? "max-w-sm"
          : "grid max-w-3xl gap-3 sm:grid-cols-2"
      }
    >
      {screenshots.map(({ url, attempt, status, maskedCategories }) => {
        const isUnavailable = failedUrls.has(url);

        if (isUnavailable) {
          return (
            <li key={url}>
              <div
                role="status"
                aria-label={`Screenshot unavailable for attempt ${attempt} (${status})`}
                className="overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/60"
              >
                <div className="flex aspect-video flex-col items-center justify-center gap-2 px-4 text-center">
                  <div className="flex h-9 w-9 items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--surface-primary)] text-[var(--text-muted)]">
                    <ImageOff className="h-4 w-4" aria-hidden="true" />
                  </div>
                  <div className="space-y-0.5">
                    <p className="text-xs font-medium text-[var(--text-primary)]">
                      Screenshot unavailable
                    </p>
                    <p className="text-[11px] text-[var(--text-muted)]">
                      The image could not be loaded or its link has expired.
                    </p>
                  </div>
                </div>
                <span className="block border-t border-[var(--border-subtle)]/70 px-2.5 py-1.5 text-xs text-[var(--text-secondary)]">
                  Attempt {attempt} · {status}
                </span>
              </div>
            </li>
          );
        }

        return (
          <li key={url}>
            <Dialog>
              <DialogTrigger asChild>
                <button
                  type="button"
                  aria-label={`Enlarge screenshot from attempt ${attempt} (${status})`}
                  className="block w-full cursor-zoom-in overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)] text-left transition-colors hover:border-[var(--primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--primary)]"
                >
                  <span className="relative block aspect-video">
                    <Image
                      src={url}
                      alt=""
                      unoptimized
                      fill
                      sizes="(min-width: 640px) 384px, 100vw"
                      className="object-contain"
                      onError={() => markFailed(url)}
                    />
                  </span>
                  <span className="block border-t border-[var(--border-subtle)]/70 px-2.5 py-1.5 text-xs text-[var(--text-secondary)]">
                    Attempt {attempt} · {status}
                    {maskedCategories?.length ? ` · Masked ${maskedCategories.join(", ")}` : ""}
                  </span>
                </button>
              </DialogTrigger>
              <DialogContent className="max-h-[90dvh] max-w-6xl overflow-auto">
                <DialogHeader className="pr-8">
                  <DialogTitle>Screenshot</DialogTitle>
                  <DialogDescription>
                    Attempt {attempt} · {status}
                  </DialogDescription>
                </DialogHeader>
                <div className="relative h-[min(70dvh,48rem)] overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)]">
                  <Image
                    src={url}
                    alt={`Screenshot from attempt ${attempt}`}
                    unoptimized
                    fill
                    sizes="(min-width: 1152px) 1104px, 100vw"
                    className="object-contain"
                    onError={() => markFailed(url)}
                  />
                </div>
              </DialogContent>
            </Dialog>
          </li>
        );
      })}
    </ul>
  );
}
