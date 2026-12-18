"use client";

import { useState, type ReactNode } from "react";
import { Eye } from "lucide-react";
import { historyTimestamp } from "@/shared/components/layout/history-list";
import { Button } from "@/shared/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/shared/components/ui/dialog";
import { Table, TableBody, TableCell, TableContainer, TableEmptyRow, TableHead, TableHeader, TableRow, TableSkeletonRows } from "@/shared/components/ui/table";
import { isRecord } from "@/modules/reviews/services/qa-workflow";
import { templateActivityActions, templateChangeLabels, templateChangeValue, type TemplateActivityAction } from "@/modules/test-cases/services/qa-template-activity";

export interface AuditTableEntry {
  id: string;
  createdAt: string;
  actor: string;
  action: string;
  target: string;
  targetId?: string | null;
  metadata: Record<string, unknown>;
}

export function formatAuditAction(action: string): string {
  if (Object.hasOwn(templateActivityActions, action)) return templateActivityActions[action as TemplateActivityAction];
  return action.replace(/^qa\./, "QA ").replace(/^admin\./, "Admin ").replace(/[._]/g, " ").replace(/\b\w/g, ch => ch.toUpperCase());
}

export function AuditLogTable({
  entries,
  label,
  loading = false,
  emptyState,
}: {
  entries: AuditTableEntry[];
  label: string;
  loading?: boolean;
  emptyState?: {
    icon?: ReactNode;
    title: string;
    description?: string;
    action?: ReactNode;
  };
}) {
  const [selected, setSelected] = useState<AuditTableEntry | null>(null);
  const metadata = Object.fromEntries(Object.entries(selected?.metadata ?? {}).filter(
    ([key]) => !/(password|secret|token|api[_-]?key|session|cookie|credential|authorization)/i.test(key),
  ));
  const changes = Array.isArray(metadata.changes) ? metadata.changes.filter(isRecord) : [];

  return (
    <>
      <TableContainer>
        <Table aria-label={label}>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead>Date &amp; Time (UTC)</TableHead>
              <TableHead>Actor</TableHead>
              <TableHead>Action</TableHead>
              <TableHead>Target</TableHead>
              <TableHead className="text-right">Details</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading ? (
              <TableSkeletonRows columns={5} rows={6} />
            ) : entries.length === 0 ? (
              <TableEmptyRow
                colSpan={5}
                icon={emptyState?.icon}
                title={emptyState?.title ?? "No audit logs available"}
                description={emptyState?.description ?? "Recorded events will appear here automatically."}
                action={emptyState?.action}
              />
            ) : (
              entries.map(entry => (
                <TableRow key={entry.id}>
                  <TableCell className="whitespace-nowrap text-xs tabular-nums text-muted-foreground">{historyTimestamp(entry.createdAt)}</TableCell>
                  <TableCell className="max-w-[200px] truncate text-xs" title={entry.actor}>{entry.actor}</TableCell>
                  <TableCell className="whitespace-nowrap font-medium">{formatAuditAction(entry.action)}</TableCell>
                  <TableCell className="max-w-[240px] truncate text-xs" title={entry.target}>{entry.target}</TableCell>
                  <TableCell className="text-right">
                    <Button variant="ghost" size="sm" onClick={() => setSelected(entry)} aria-label={`View details for ${entry.target}`}>
                      <Eye className="h-3.5 w-3.5" aria-hidden="true" /> View
                    </Button>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </TableContainer>
      <Dialog open={selected !== null} onOpenChange={open => { if (!open) setSelected(null); }}>
        <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{selected ? formatAuditAction(selected.action) : "Audit event"}</DialogTitle>
            <DialogDescription>{selected && `${historyTimestamp(selected.createdAt)} UTC · ${selected.actor}`}</DialogDescription>
          </DialogHeader>
          {selected && (
            <div className="space-y-3 text-sm">
              <dl className="grid grid-cols-2 gap-3 rounded-md border bg-muted/20 p-3">
                <div><dt className="text-muted-foreground">Target</dt><dd className="break-words">{selected.target}</dd></div>
                <div><dt className="text-muted-foreground">Event code</dt><dd className="break-all font-mono text-xs">{selected.action}</dd></div>
                {selected.targetId && <div className="col-span-2"><dt className="text-muted-foreground">Target ID</dt>
                  <dd className="break-all font-mono text-xs">{selected.targetId}</dd></div>}
              </dl>
              {changes.length > 0 && (
                <ul className="space-y-1 rounded-md border p-3">
                  {changes.map(change => typeof change.field === "string" && typeof change.before === "string" && typeof change.after === "string" && (
                    <li key={change.field} className="break-words">
                      <strong>{templateChangeLabels[change.field] ?? change.field}</strong>
                      {" · "}{templateChangeValue(change.field, change.before)}{" → "}{templateChangeValue(change.field, change.after)}
                    </li>
                  ))}
                </ul>
              )}
              {Object.keys(metadata).length > 0 && (
                <details className="rounded-md border p-3">
                  <summary className="cursor-pointer font-medium">Event metadata</summary>
                  <pre className="mt-2 max-h-48 overflow-auto text-xs">{JSON.stringify(metadata, null, 2)}</pre>
                </details>
              )}
            </div>
          )}
          <DialogFooter><Button variant="outline" onClick={() => setSelected(null)}>Close</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
