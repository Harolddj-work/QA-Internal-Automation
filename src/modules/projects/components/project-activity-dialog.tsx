"use client";

import { useEffect, useRef, useState } from "react";
import { Eye } from "lucide-react";
import { Alert, AlertDescription } from "@/shared/components/ui/alert";
import { Button, IconButton } from "@/shared/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/shared/components/ui/dialog";
import { WorkflowScreenshotGallery } from "@/modules/automation/components/workflow-screenshot-gallery";
import { PROJECT_ACTIVITY_PAGE_SIZE, PROJECT_ACTIVITY_STAGES, type ProjectActivityDetails,
  type ProjectActivityStage } from "@/modules/projects/services/activity-details";

interface ActivityProps {
  projectId: string;
  activityId: string;
  kind: "preparation" | "run";
  workbookName: string | null;
}

const stageOptions = Object.entries(PROJECT_ACTIVITY_STAGES) as Array<[ProjectActivityStage, string]>;

function ActivityStageDetails({ projectId, activityId, kind }: Omit<ActivityProps, "workbookName">) {
  const [stage, setStage] = useState<ProjectActivityStage>("preview");
  const [page, setPage] = useState(1);
  const [response, setResponse] = useState<{ key: string; data?: ProjectActivityDetails; error?: string } | null>(null);
  const key = `${stage}:${page}`;

  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams({ kind, stage, page: String(page) });
    async function loadDetails() {
      try {
        const result = await fetch(`/api/projects/${projectId}/activity/${activityId}?${query}`, { signal: controller.signal });
        const payload = await result.json();
        if (!controller.signal.aborted) {
          setResponse(result.ok ? { key, data: payload } : { key, error: payload.error ?? "Unable to load activity details." });
        }
      } catch {
        if (!controller.signal.aborted) setResponse({ key, error: "Unable to load activity details." });
      }
    }
    void loadDetails();
    return () => controller.abort();
  }, [projectId, activityId, kind, stage, page, key]);

  const current = response?.key === key ? response : null;
  const data = current?.data;
  const pages = data ? Math.ceil(data.total / PROJECT_ACTIVITY_PAGE_SIZE) : 0;

  return (
    <div className="min-h-0 space-y-4 overflow-y-auto pr-1">
      <div role="group" aria-label="Activity detail view" className="flex flex-wrap gap-2">
        {stageOptions.map(([value, label]) => (
          <Button key={value} size="sm" variant={stage === value ? "default" : "outline"} aria-pressed={stage === value}
            onClick={() => { setPage(1); setStage(value); }}>
            {label}
          </Button>
        ))}
      </div>
      {!current ? <p role="status" className="text-sm text-[var(--text-muted)]">Loading {PROJECT_ACTIVITY_STAGES[stage].toLowerCase()}…</p> : null}
      {current?.error ? <Alert variant="destructive"><AlertDescription>{current.error}</AlertDescription></Alert> : null}
      {data && !data.available ? <p className="text-sm text-[var(--text-muted)]">
        {stage === "results" && kind === "preparation" ? "Open an automation run to view results." : "No saved details are available for this stage."}
      </p> : null}
      {data?.available ? (
        <>
          {data.workbookUrl ? <Button variant="outline" size="sm" asChild><a href={data.workbookUrl}>Download Workbook</a></Button> : null}
          {data.cases.length === 0 ? <p className="text-sm text-[var(--text-muted)]">No test cases in this stage.</p> : (
            <ul className="divide-y divide-[var(--border-subtle)] rounded-lg border border-[var(--border-subtle)]">
              {data.cases.map((entry) => <li key={JSON.stringify([entry.sourceSheet, entry.sourceRow, entry.testCaseId])}>
                <details className="p-3 text-sm">
                  <summary className="cursor-pointer space-y-1">
                    <span className="font-medium">{entry.testCaseId}{entry.scenario ? ` · ${entry.scenario}` : ""}</span>
                    <span className="ml-2 text-xs text-[var(--text-muted)]">{entry.sourceSheet} · Row {entry.sourceRow} · {entry.status.replaceAll("_", " ")}</span>
                  </summary>
                  {entry.sections.length ? <dl className="mt-3 space-y-3">
                    {entry.sections.map((section) => <div key={section.label}>
                      <dt className="font-medium">{section.label}</dt>
                      <dd className="whitespace-pre-wrap break-words text-[var(--text-secondary)]">{section.lines.join("\n")}</dd>
                    </div>)}
                  </dl> : <p className="mt-3 text-[var(--text-muted)]">No additional details.</p>}
                  {entry.screenshots?.length ? <div className="mt-4"><WorkflowScreenshotGallery screenshots={entry.screenshots} /></div> : null}
                </details>
              </li>)}
            </ul>
          )}
          {pages > 1 ? <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-[var(--text-muted)]">{data.total.toLocaleString()} cases · Page {page} of {pages}</p>
            <div className="flex gap-2">
              <Button variant="outline" size="sm" disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</Button>
              <Button variant="outline" size="sm" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</Button>
            </div>
          </div> : null}
        </>
      ) : null}
    </div>
  );
}

export function ProjectActivityDialog({ projectId, activityId, kind, workbookName }: ActivityProps) {
  const activity = kind === "preparation" ? "Workbook preparation" : "Automation run";
  const contentRef = useRef<HTMLDivElement>(null);
  return (
    <Dialog>
      <DialogTrigger asChild>
        <IconButton type="button" variant="ghost" size="icon-sm" aria-label={`View details for ${workbookName ?? activity}`}
          title="View activity details">
          <Eye aria-hidden="true" />
        </IconButton>
      </DialogTrigger>
      <DialogContent
        ref={contentRef}
        className="max-h-[85vh] max-w-4xl grid-rows-[auto_minmax(0,1fr)]"
        onEscapeKeyDown={(event) => {
          const focusedDialog = event.target instanceof Element ? event.target.closest('[role="dialog"]') : null;
          if (focusedDialog && focusedDialog !== contentRef.current) event.preventDefault();
        }}
      >
        <DialogHeader className="pr-8">
          <DialogTitle>{workbookName ?? activity}</DialogTitle>
          <DialogDescription>{activity} details</DialogDescription>
        </DialogHeader>
        <ActivityStageDetails projectId={projectId} activityId={activityId} kind={kind} />
      </DialogContent>
    </Dialog>
  );
}
