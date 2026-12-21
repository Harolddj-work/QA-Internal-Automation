"use client";

import * as React from "react";
import { RotateCcw, Search } from "lucide-react";
import { Button } from "@/shared/components/ui/button";
import { Card, CardContent } from "@/shared/components/ui/card";
import { Input } from "@/shared/components/ui/input";
import { Label } from "@/shared/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/shared/components/ui/select";
import { DEFAULT_HISTORY_FILTERS } from "@/modules/automation/services";
import type {
  HistoryExecutionMode,
  HistoryFilterOptions,
  RunStatus,
} from "@/shared/types";

export interface HistoryFiltersBarProps {
  filters: HistoryFilterOptions;
  onChange: (next: HistoryFilterOptions) => void;
  onReset: () => void;
}

export function HistoryFiltersBar({
  filters,
  onChange,
  onReset,
}: HistoryFiltersBarProps) {
  const searchId = React.useId();
  const statusId = React.useId();
  const modeId = React.useId();
  const fromId = React.useId();
  const toId = React.useId();

  const hasActiveFilters =
    filters.searchQuery.trim().length > 0 ||
    filters.runStatus !== DEFAULT_HISTORY_FILTERS.runStatus ||
    filters.executionMode !== DEFAULT_HISTORY_FILTERS.executionMode ||
    Boolean(filters.dateFrom) ||
    Boolean(filters.dateTo);

  return (
    <Card>
      <CardContent className="p-4 sm:p-5">
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-12">
          <div className="space-y-1.5 lg:col-span-4">
            <Label htmlFor={searchId} className="text-xs font-medium">
              Search runs
            </Label>
            <div className="relative">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]"
                aria-hidden="true"
              />
              <Input
                id={searchId}
                type="search"
                value={filters.searchQuery}
                onChange={(e) =>
                  onChange({ ...filters, searchQuery: e.target.value })
                }
                placeholder="Run ID, name, file, or environment..."
                className="pl-9"
              />
            </div>
          </div>

          <div className="space-y-1.5 lg:col-span-2">
            <Label htmlFor={statusId} className="text-xs font-medium">
              Run status
            </Label>
            <Select
              value={filters.runStatus}
              onValueChange={(value) =>
                onChange({
                  ...filters,
                  runStatus: value as "ALL" | RunStatus,
                })
              }
            >
              <SelectTrigger id={statusId} aria-label="Filter by run status">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">All Statuses</SelectItem>
                <SelectItem value="QUEUED">Queued</SelectItem>
                <SelectItem value="RUNNING">Running</SelectItem>
                <SelectItem value="COMPLETED">Completed</SelectItem>
                <SelectItem value="FAILED">Failed</SelectItem>
                <SelectItem value="CANCELLED">Cancelled</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5 lg:col-span-2">
            <Label htmlFor={modeId} className="text-xs font-medium">
              Execution mode
            </Label>
            <Select
              value={filters.executionMode}
              onValueChange={(value) =>
                onChange({
                  ...filters,
                  executionMode: value as "ALL" | HistoryExecutionMode,
                })
              }
            >
              <SelectTrigger
                id={modeId}
                aria-label="Filter by execution mode"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">All Modes</SelectItem>
                <SelectItem value="REAL">Real</SelectItem>
                <SelectItem value="SIMULATED">Simulated</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5 lg:col-span-2">
            <Label htmlFor={fromId} className="text-xs font-medium">
              From date
            </Label>
            <Input
              id={fromId}
              type="date"
              value={filters.dateFrom ?? ""}
              onChange={(e) =>
                onChange({ ...filters, dateFrom: e.target.value })
              }
            />
          </div>

          <div className="space-y-1.5 lg:col-span-2">
            <Label htmlFor={toId} className="text-xs font-medium">
              To date
            </Label>
            <Input
              id={toId}
              type="date"
              value={filters.dateTo ?? ""}
              onChange={(e) => onChange({ ...filters, dateTo: e.target.value })}
            />
          </div>
        </div>

        {hasActiveFilters ? (
          <div className="mt-4 flex justify-end border-t border-[var(--border-subtle)]/70 pt-3">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={onReset}
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              Reset Filters
            </Button>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
