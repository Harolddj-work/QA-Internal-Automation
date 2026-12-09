import Link from "next/link";
import { History, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { APP_ROUTES } from "@/lib/constants";

export function DashboardHero() {
  return (
    <section
      aria-labelledby="workbench-hero-title"
      className="workbench-hero-bg relative overflow-hidden rounded-2xl border border-[var(--border-subtle)] px-6 py-7 shadow-[var(--card-shadow)] sm:px-8 sm:py-9"
    >
      <div className="relative z-10 max-w-2xl space-y-4">
        <h1
          id="workbench-hero-title"
          className="text-2xl font-bold tracking-tight text-[var(--text-primary)] sm:text-3xl"
        >
          QA Automation Workbench
        </h1>
        <p className="text-sm leading-relaxed text-[var(--text-secondary)] sm:text-base">
          Upload your test cases, prepare them for automation, run supported
          browser tests, and review the results.
        </p>
        <div className="flex flex-wrap items-center gap-3 pt-1">
          <Button asChild>
            <Link href={APP_ROUTES.upload}>
              <Upload className="h-4 w-4" aria-hidden="true" />
              Upload Test Cases
            </Link>
          </Button>
          <Button variant="secondary" asChild>
            <Link href={APP_ROUTES.history}>
              <History className="h-4 w-4" aria-hidden="true" />
              View History
            </Link>
          </Button>
        </div>
      </div>
    </section>
  );
}
