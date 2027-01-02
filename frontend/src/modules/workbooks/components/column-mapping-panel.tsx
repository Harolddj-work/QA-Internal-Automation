"use client";

import { AlertTriangle, RotateCcw } from "lucide-react";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/shared/components/ui/card";
import { Label } from "@/shared/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/shared/components/ui/select";
import { CANONICAL_FIELD_DEFINITIONS } from "@/shared/constants/import-constants";
import type {
  CanonicalImportField,
  ColumnMapping,
  ImportProcessingResult,
  ParsedWorksheetData,
} from "@/shared/types";

const UNMAPPED_VALUE = "__UNMAPPED__";

export interface ColumnMappingPanelProps {
  worksheet: ParsedWorksheetData;
  result: ImportProcessingResult;
  onChangeHeaderRow: (rowIndex: number) => void;
  onChangeMapping: (field: CanonicalImportField, column: string | null) => void;
  onResetAutoMapping: () => void;
}

export function ColumnMappingPanel({
  worksheet,
  result,
  onChangeHeaderRow,
  onChangeMapping,
  onResetAutoMapping,
}: ColumnMappingPanelProps) {
  const maxSelectableRows = Math.min(worksheet.rows.length, 15);
  const selectableRowIndices = Array.from(
    { length: maxSelectableRows },
    (_, i) => i,
  ).filter((idx) => (worksheet.rows[idx] ?? []).some((c) => c.trim().length > 0));

  const assignedColumns = new Map<string, CanonicalImportField>();
  for (const [field, col] of Object.entries(result.mapping) as Array<
    [CanonicalImportField, string | null]
  >) {
    if (col) {
      assignedColumns.set(col, field);
    }
  }

  return (
    <Card className="border-[var(--gold-badge-border)]">
      <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <CardTitle className="text-base">
              Header Row &amp; Column Mapping
            </CardTitle>
            {result.needsMappingConfirmation ? (
              <Badge variant="gold">
                <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                Confirmation Needed
              </Badge>
            ) : (
              <Badge variant="emerald">Auto-Mapped</Badge>
            )}
          </div>
          <CardDescription>
            Confirm which spreadsheet row contains column headings and map your
            source columns to canonical test-case fields. Unmapped columns remain
            preserved in original source data.
          </CardDescription>
        </div>

        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={onResetAutoMapping}
        >
          <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
          Reset Auto-Detection
        </Button>
      </CardHeader>

      <CardContent className="space-y-6">
        <div className="flex flex-col gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/60 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-0.5">
            <Label htmlFor="header-row-select" className="text-sm font-medium">
              Header Row Position
            </Label>
            <p className="text-xs text-[var(--text-secondary)]">
              {worksheet.headerDetection.reason}
            </p>
          </div>
          <Select
            value={String(result.headerRowIndex)}
            onValueChange={(val) => onChangeHeaderRow(Number(val))}
          >
            <SelectTrigger
              id="header-row-select"
              className="h-9 w-full sm:w-[260px]"
              aria-label="Select header row"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {selectableRowIndices.map((idx) => {
                const preview = (worksheet.rows[idx] ?? [])
                  .map((c) => c.trim())
                  .filter(Boolean)
                  .slice(0, 3)
                  .join(", ");
                return (
                  <SelectItem key={idx} value={String(idx)}>
                    Row {idx + 1}
                    {preview ? ` — ${preview}` : ""}
                  </SelectItem>
                );
              })}
            </SelectContent>
          </Select>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {CANONICAL_FIELD_DEFINITIONS.map((def) => {
            const currentVal = result.mapping[def.field];
            const ambiguousList = result.ambiguousFields[def.field];
            const isMissingRequired = def.required && !currentVal;

            return (
              <div key={def.field} className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <Label
                    htmlFor={`map-${def.field}`}
                    className="text-xs font-semibold text-[var(--text-primary)]"
                  >
                    {def.label}
                    {def.required ? (
                      <span className="ml-1 text-[var(--status-fail-fg)]">*</span>
                    ) : null}
                  </Label>
                  {isMissingRequired ? (
                    <span className="text-[11px] font-medium text-[var(--status-flaky-fg)]">
                      Required
                    </span>
                  ) : null}
                </div>

                <Select
                  value={currentVal ?? UNMAPPED_VALUE}
                  onValueChange={(val) =>
                    onChangeMapping(
                      def.field,
                      val === UNMAPPED_VALUE ? null : val,
                    )
                  }
                >
                  <SelectTrigger
                    id={`map-${def.field}`}
                    aria-label={`Map ${def.label}`}
                    className={
                      isMissingRequired
                        ? "border-[var(--status-flaky-border)]"
                        : undefined
                    }
                  >
                    <SelectValue placeholder="Unmapped" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={UNMAPPED_VALUE}>
                      — Unmapped —
                    </SelectItem>
                    {result.originalHeaders.map((header) => {
                      const usedBy = assignedColumns.get(header);
                      const disabled =
                        usedBy !== undefined && usedBy !== def.field;
                      return (
                        <SelectItem
                          key={header}
                          value={header}
                          disabled={disabled}
                        >
                          {header}
                          {disabled ? " (already mapped)" : ""}
                        </SelectItem>
                      );
                    })}
                  </SelectContent>
                </Select>

                <p className="text-[11px] leading-snug text-[var(--text-muted)]">
                  {ambiguousList && ambiguousList.length > 0
                    ? `Ambiguous candidate${ambiguousList.length === 1 ? "" : "s"}: ${ambiguousList.join(", ")}`
                    : def.description}
                </p>
              </div>
            );
          })}
        </div>
      </CardContent>
    </Card>
  );
}

export function getActiveFieldMappingValue(
  mapping: ColumnMapping,
  field: CanonicalImportField,
): string | null {
  return mapping[field];
}
