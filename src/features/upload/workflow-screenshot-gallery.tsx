import Image from "next/image";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import type { WorkflowScreenshotPreview } from "@/services/upload/automation-service";

export function WorkflowScreenshotGallery({ screenshots }: { screenshots: WorkflowScreenshotPreview[] }) {
  if (!screenshots.length) return null;

  return (
    <ul aria-label="Screenshots" className={screenshots.length === 1 ? "max-w-sm" : "grid max-w-3xl gap-3 sm:grid-cols-2"}>
      {screenshots.map(({ url, attempt, status }) => (
        <li key={url}>
          <Dialog>
            <DialogTrigger asChild>
              <button
                type="button"
                aria-label={`Enlarge screenshot from attempt ${attempt} (${status})`}
                className="block w-full cursor-zoom-in overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)] text-left hover:border-[var(--primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--primary)]"
              >
                <span className="relative block aspect-video">
                  <Image src={url} alt="" unoptimized fill
                    sizes="(min-width: 640px) 384px, 100vw" className="object-contain" />
                </span>
                <span className="block px-2 py-1.5 text-xs text-[var(--text-secondary)]">Attempt {attempt} · {status}</span>
              </button>
            </DialogTrigger>
            <DialogContent className="max-h-[90dvh] max-w-6xl overflow-auto">
              <DialogHeader className="pr-8">
                <DialogTitle>Screenshot</DialogTitle>
                <DialogDescription>Attempt {attempt} · {status}</DialogDescription>
              </DialogHeader>
              <div className="relative h-[min(70dvh,48rem)] overflow-hidden rounded-lg bg-[var(--surface-secondary)]">
                <Image src={url} alt={`Screenshot from attempt ${attempt}`} unoptimized fill
                  sizes="(min-width: 1152px) 1104px, 100vw" className="object-contain" />
              </div>
            </DialogContent>
          </Dialog>
        </li>
      ))}
    </ul>
  );
}
