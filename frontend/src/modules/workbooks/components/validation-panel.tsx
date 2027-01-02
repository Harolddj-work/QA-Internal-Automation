"use client";

import * as React from "react";
import { AlertTriangle, Info, XCircle } from "lucide-react";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/shared/components/ui/card";
import type { ImportValidationIssue, ValidationSeverity } from "@/shared/types";

const SEVERITY_CONFIG: Record<
  ValidationSeverity,
  {
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    badgeClass: string;
  }
> = {
  error: {
    label: "Error",
    icon: XCircle,
    badgeClass:
      "border-[var(--status-fail-border)] bg-[var(--status-fail-bg)] text-[var(--status-fail-fg)]",
  },
  warning: {
    label: "Warning",
    icon: AlertTriangle,
    badgeClass:
      "border-[var(--status-flaky-border)] bg-[var(--status-flaky-bg)] text-[var(--status-flaky-fg)]",
  },
  info: {
    label: "Info",
    icon: Info,
    badgeClass:
      "border-[var(--status-queued-border)] bg-[var(--status-queued-bg)] text-[var(--status-queued-fg)]",
  },
};

const INITIAL_VISIBLE_COUNT = 8;

export interface ValidationPanelProps {
  issues: readonly ImportValidationIssue[];
}

export function ValidationPanel({ issues }: ValidationPanelProps) {
  const [expanded, setExpanded] = React.useState(false);

  if (issues.length === 0) {
    return null;
  }

  const ordered = [...issues].sort((a, b) => {
    const rank = { error: 0, warning: 1, info: 2 };
    return rank[a.severity] - rank[b.severity];
  });

  const visible = expanded ? ordered : ordered.slice(0, INITIAL_VISIBLE_COUNT);
  const hiddenCount = ordered.length - visible.length;

  return (
    <Card>
      <CardHeader className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <CardTitle className="text-base">Validation Summary</CardTitle>
          <CardDescription>
            File-level and row-level checks performed locally against your
            imported workbook.
          </CardDescription>
        </div>
        <Badge variant="muted">{issues.length} total</Badge>
      </CardHeader>

      <CardContent className="space-y-2.5">
        <ul className="space-y-2">
          {visible.map((issue) => {
            const cfg = SEVERITY_CONFIG[issue.severity];
            const Icon = cfg.icon;
            return (
              <li
                key={issue.id}
                className="flex flex-col gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/45 p-3 sm:flex-row sm:items-start sm:justify-between"
              >
                <div className="flex items-start gap-2.5">
                  <span
                    className={`mt-0.5 inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium ${cfg.badgeClass}`}
                  >
                    <Icon className="h-3 w-3" aria-hidden="true" />
                    {cfg.label}
                  </span>
                  <div className="space-y-0.5 text-sm">
                    <p className="font-medium text-[var(--text-primary)]">
                      {issue.message}
                    </p>
                    {issue.remediation ? (
                      <p className="text-xs text-[var(--text-secondary)]">
                        {issue.remediation}
                      </p>
                    ) : null}
                  </div>
                </div>
                <span className="shrink-0 text-[11px] font-medium uppercase tracking-wide text-[var(--text-muted)]">
                  {issue.scope === "file"
                    ? "File"
                    : `Row ${issue.rowNumber ?? "—"}`}
                </span>
              </li>
            );
          })}
        </ul>

        {ordered.length > INITIAL_VISIBLE_COUNT ? (
          <div className="pt-1">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setExpanded((prev) => !prev)}
            >
              {expanded
                ? "Show fewer issues"
                : `Show ${hiddenCount} more issue${hiddenCount === 1 ? "" : "s"}`}
            </Button>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
