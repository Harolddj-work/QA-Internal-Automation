"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { AuditLogTable } from "@/modules/administration/components/admin-audit-log-table";
import { historyTimestamp } from "@/shared/components/layout/history-list";
import { Alert, AlertDescription } from "@/shared/components/ui/alert";
import { Button } from "@/shared/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/shared/components/ui/card";
import { Input } from "@/shared/components/ui/input";
import { Pagination } from "@/shared/components/ui/pagination";
import { Table, TableBody, TableCell, TableContainer, TableHead, TableHeader, TableRow } from "@/shared/components/ui/table";
import { templateScopeLabels } from "../services/qa-case-templates";
import { templateActivityActions, templateChangeLabels, templateChangeValue, type TemplateActivityPage } from "../services/qa-template-activity";

const initialFilters = { q: "", action: "", from: "", to: "" };
const fieldClass = "h-9 w-full rounded-md border border-input bg-background px-2 text-sm";

export function QaTemplateActivity({ projectId }: { projectId?: string }) {
  const [filters, setFilters] = useState(initialFilters);
  const [view, setView] = useState({ filters: initialFilters, page: 1, size: 25, snapshot: "", refresh: 0 });
  const [response, setResponse] = useState<{ key: string; data?: TemplateActivityPage; error?: string }>();
  const [newForSnapshot, setNewForSnapshot] = useState("");
  const params = new URLSearchParams({ ...view.filters, page: String(view.page), size: String(view.size) });
  if (projectId) params.set("project", projectId);
  if (view.snapshot) params.set("snapshot", view.snapshot);
  const query = params.toString();
  const key = `${query}:${view.refresh}`;
  const current = response?.key === key ? response : undefined;
  const data = current?.data;
  const snapshot = data?.snapshot;

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const result = await fetch(`/api/qa/template-activity?${query}`, { cache: "no-store", signal: controller.signal });
        const payload = await result.json();
        if (!controller.signal.aborted) {
          setResponse(result.ok ? { key, data: payload } : { key, error: payload.error ?? "Unable to load template activity." });
        }
      } catch {
        if (!controller.signal.aborted) setResponse({ key, error: "Unable to load template activity." });
      }
    }
    void load();
    return () => controller.abort();
  }, [key, query]);

  useEffect(() => {
    if (!snapshot || view.page !== 1) return;
    const controller = new AbortController();
    const poll = async () => {
      if (document.visibilityState !== "visible") return;
      const currentQuery = new URLSearchParams(query);
      currentQuery.set("snapshot", snapshot);
      currentQuery.set("new", "1");
      try {
        const response = await fetch(`/api/qa/template-activity?${currentQuery}`, { cache: "no-store", signal: controller.signal });
        if (response.ok && (await response.json()).hasNew && !controller.signal.aborted) setNewForSnapshot(snapshot);
      } catch {
        // A background check can retry without interrupting the current list.
      }
    };
    const interval = window.setInterval(() => void poll(), 30000);
    return () => { window.clearInterval(interval); controller.abort(); };
  }, [query, snapshot, view.page]);

  function applyFilters(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setView(current => ({ ...current, filters, page: 1, snapshot: "", refresh: current.refresh + 1 }));
  }

  function refresh() {
    setNewForSnapshot("");
    setView(current => ({ ...current, page: 1, snapshot: "", refresh: current.refresh + 1 }));
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Template Activity</CardTitle>
        <CardDescription>{projectId ? "Template changes and cases created in this project." : "Template changes and template use across the Workbench."}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <form onSubmit={applyFilters} className="flex flex-wrap items-end gap-3">
          <label className="grid min-w-52 flex-1 gap-1 text-sm">
            Search
            <Input type="search" maxLength={120} placeholder="Template, case ID, or person" value={filters.q}
              onChange={event => setFilters({ ...filters, q: event.target.value })} />
          </label>
          <label className="grid gap-1 text-sm">
            Event type
            <select className={fieldClass} value={filters.action} onChange={event => setFilters({ ...filters, action: event.target.value })}>
              <option value="">All events</option>
              {Object.entries(templateActivityActions).map(([action, label]) => <option key={action} value={action}>{label}</option>)}
            </select>
          </label>
          <label className="grid gap-1 text-sm">
            From (UTC)
            <Input type="date" value={filters.from} max={filters.to || undefined}
              onChange={event => setFilters({ ...filters, from: event.target.value })} />
          </label>
          <label className="grid gap-1 text-sm">
            To (UTC)
            <Input type="date" value={filters.to} min={filters.from || undefined}
              onChange={event => setFilters({ ...filters, to: event.target.value })} />
          </label>
          <Button type="submit" variant="outline">Apply filters</Button>
        </form>
        {snapshot && newForSnapshot === snapshot && view.page === 1 && (
          <Button type="button" size="sm" variant="outline" onClick={refresh}>New activity available</Button>
        )}
        {!current ? <p role="status" className="text-sm text-muted-foreground">Loading activity…</p>
          : current.error ? (
            <Alert variant="destructive">
              <AlertDescription className="flex flex-wrap items-center gap-2">
                {current.error} <Button type="button" size="sm" variant="outline" onClick={refresh}>Try again</Button>
              </AlertDescription>
            </Alert>
          ) : data && data.logs.length > 0 ? (
            <>
              {projectId ? <TableContainer>
                <Table aria-label="Template activity">
                  <TableHeader>
                    <TableRow>
                      <TableHead>When (UTC)</TableHead>
                      <TableHead>Who</TableHead>
                      <TableHead>Activity</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.logs.map(row => {
                      const changes = row.changes ?? [];
                      const otherFields = row.changedFields?.filter(field => !changes.some(change => change.field === field));
                      return (
                        <TableRow key={row.id}>
                          <TableCell className="whitespace-nowrap text-xs">{historyTimestamp(row.created_at)}</TableCell>
                          <TableCell className="break-words text-sm">{row.actor}</TableCell>
                          <TableCell>
                            <p className="text-sm font-medium">{templateActivityActions[row.action]}</p>
                            <p className="text-xs text-muted-foreground">
                            {row.caseKey && (row.caseId ? (
                                <><Link className="underline underline-offset-2"
                                  href={`/projects/${projectId}/cases/${row.caseId}?version=${row.version ?? 1}#version-${row.version ?? 1}`}>{row.caseKey}</Link>{" · "}</>
                              ) : `${row.caseKey} · `)}
                              {row.templateName ?? (row.scope === "personal" ? "Personal template" : "Template")}
                              {row.scope !== "personal" && ` · ${templateScopeLabels[row.scope]}`}
                              {row.previousScope && row.previousScope !== row.scope && !changes.some(change => change.field === "visibility") &&
                                ` (previously ${templateScopeLabels[row.previousScope]})`}
                            </p>
                            {changes.length > 0 && (
                              <ul className="mt-1 space-y-1 text-xs text-muted-foreground">
                                {changes.map(change => (
                                  <li key={change.field} className="break-words">
                                  <span className="font-medium text-foreground">{templateChangeLabels[change.field]}</span>
                                  {" · "}{templateChangeValue(change.field, change.before)}{" → "}{templateChangeValue(change.field, change.after)}
                                  </li>
                                ))}
                              </ul>
                            )}
                            {otherFields?.length ? (
                              <p className="text-xs text-muted-foreground">Changed {otherFields.map(field => templateChangeLabels[field] ?? field).join(", ")}</p>
                            ) : null}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </TableContainer> : (
                <AuditLogTable label="Template activity" entries={data.logs.map(row => ({
                  id: row.id,
                  createdAt: row.created_at,
                  actor: row.actor.trim() || "System",
                  action: row.action,
                  target: row.caseKey ?? row.templateName ?? (row.scope === "personal" ? "Personal template" : "Template (unavailable)"),
                  targetId: row.caseId,
                  metadata: {
                    visibility: templateScopeLabels[row.scope],
                    ...(row.templateName ? { templateName: row.templateName } : {}),
                    ...(row.caseKey ? { caseKey: row.caseKey, version: row.version } : {}),
                    ...(row.projectId ? { projectId: row.projectId } : {}),
                    ...(row.previousScope && row.previousScope !== row.scope ? { previousVisibility: templateScopeLabels[row.previousScope] } : {}),
                    ...(row.changedFields?.length ? { changedFields: row.changedFields } : {}),
                    ...(row.changes?.length ? { changes: row.changes } : {}),
                  },
                }))} />
              )}
              <Pagination currentPage={view.page} totalItems={data.total} pageSize={view.size}
                pageSizeOptions={[10, 25, 50]} itemLabel="events" ariaLabel="Template activity pages"
                onPageChange={page => setView(current => ({ ...current, page, snapshot: data.snapshot }))}
                onPageSizeChange={size => setView(current => ({ ...current, size, page: 1, snapshot: data.snapshot }))} />
            </>
          ) : <p className="text-sm text-muted-foreground">No template activity matches these filters.</p>}
      </CardContent>
    </Card>
  );
}
