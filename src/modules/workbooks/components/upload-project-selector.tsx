"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, Loader2 } from "lucide-react";
import { Button } from "@/shared/components/ui/button";
import { SelectField } from "@/shared/components/ui/select-field";
import { APP_ROUTES } from "@/shared/constants/constants";

export interface UploadProjectOption {
  id: string;
  name: string;
}

export function UploadProjectSelector({
  projects,
  selectedProjectId,
}: {
  projects: readonly UploadProjectOption[];
  selectedProjectId: string;
}) {
  const router = useRouter();
  const [isPending, startTransition] = React.useTransition();

  function handleSelect(nextId: string) {
    if (!nextId || nextId === selectedProjectId) return;
    startTransition(() => {
      router.push(`${APP_ROUTES.upload}?projectId=${encodeURIComponent(nextId)}`);
    });
  }

  return (
    <div className="flex flex-wrap items-center gap-3">
      <div className="min-w-[240px] flex-1">
        <SelectField
          name="projectId"
          value={selectedProjectId}
          onValueChange={handleSelect}
          disabled={isPending}
          placeholder="Select a project"
          aria-label="Select a project"
          className="w-full"
          options={projects.map((project) => ({
            value: project.id,
            label: project.name,
          }))}
        />
      </div>

      {isPending && (
        <span className="inline-flex items-center gap-1.5 text-xs text-[var(--text-secondary)]">
          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          Loading project…
        </span>
      )}

      {selectedProjectId && !isPending && (
        <Button variant="outline" size="sm" asChild className="shrink-0">
          <Link href={`${APP_ROUTES.projects}/${selectedProjectId}`}>
            Open Project Overview
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </Button>
      )}
    </div>
  );
}
