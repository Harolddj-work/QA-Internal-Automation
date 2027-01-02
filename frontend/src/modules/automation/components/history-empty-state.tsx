"use client";

import Link from "next/link";
import { FlaskConical, History, Upload } from "lucide-react";
import { Button } from "@/shared/components/ui/button";
import { Card, CardContent } from "@/shared/components/ui/card";
import { APP_ROUTES } from "@/shared/constants/constants";

export interface HistoryEmptyStateProps {
  onLoadDemo: () => void;
}

export function HistoryEmptyState({ onLoadDemo }: HistoryEmptyStateProps) {
  return (
    <Card>
      <CardContent className="flex flex-col items-center justify-center px-6 py-12 text-center sm:px-10 sm:py-16">
        <span className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl border border-[var(--nav-active-border)] bg-[var(--nav-active-bg)] text-[var(--nav-active-fg)]">
          <History className="h-6 w-6" aria-hidden="true" />
        </span>

        <h2 className="text-xl font-bold tracking-tight text-[var(--text-primary)]">
          No test history yet
        </h2>

        <p className="mt-2 max-w-lg text-sm leading-relaxed text-[var(--text-secondary)]">
          Saved execution history requires a connected run-history backend. To
          run browser tests right now and download an updated{" "}
          <span className="font-medium text-[var(--text-primary)]">.xlsx</span>{" "}
          report, go to Upload Test Cases.
        </p>

        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          <Button asChild>
            <Link href={APP_ROUTES.upload}>
              <Upload className="h-4 w-4" aria-hidden="true" />
              Upload Test Cases
            </Link>
          </Button>

          <Button type="button" variant="secondary" onClick={onLoadDemo}>
            <FlaskConical className="h-4 w-4" aria-hidden="true" />
            Load Demo History
          </Button>
        </div>

        <p className="mt-4 max-w-md text-xs text-[var(--text-muted)]">
          Demo History loads clearly labeled{" "}
          <span className="font-semibold text-[var(--text-secondary)]">
            SIMULATED DATA
          </span>{" "}
          records in your browser so you can preview the run-detail layout.
        </p>
      </CardContent>
    </Card>
  );
}
