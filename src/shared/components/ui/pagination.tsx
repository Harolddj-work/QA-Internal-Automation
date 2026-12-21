"use client";

import * as React from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/shared/components/ui/button";
import { Label } from "@/shared/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/shared/components/ui/select";
import {
  getPageNumbers,
  getPaginationBounds,
  PAGE_SIZE_OPTIONS,
} from "@/shared/utils/pagination";
import { cn } from "@/shared/utils/utils";

export interface PaginationProps {
  currentPage: number;
  totalItems: number;
  pageSize: number;
  pageSizeOptions?: readonly number[];
  itemLabel?: string;
  ariaLabel?: string;
  onPageChange: (page: number) => void;
  onPageSizeChange: (pageSize: number) => void;
  compact?: boolean;
  className?: string;
}

export function Pagination({
  currentPage,
  totalItems,
  pageSize,
  pageSizeOptions = PAGE_SIZE_OPTIONS,
  itemLabel = "items",
  ariaLabel = "Pagination",
  onPageChange,
  onPageSizeChange,
  compact = false,
  className,
}: PaginationProps) {
  const selectId = React.useId();
  const bounds = getPaginationBounds(currentPage, pageSize, totalItems);
  const pageTokens = getPageNumbers(bounds.currentPage, bounds.totalPages);

  if (totalItems <= 0) {
    return null;
  }

  if (compact) {
    return (
      <div
        className={cn(
          "space-y-2.5 border-t border-[var(--border-subtle)]/70 pt-3",
          className,
        )}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs tabular-nums text-[var(--text-secondary)]">
            <span className="font-semibold text-[var(--text-primary)]">
              {bounds.displayStart}–{bounds.displayEnd}
            </span>{" "}
            of{" "}
            <span className="font-semibold text-[var(--text-primary)]">
              {totalItems}
            </span>{" "}
            {itemLabel}
          </p>
          <div className="flex items-center gap-1.5">
            <Label
              htmlFor={selectId}
              className="whitespace-nowrap text-xs font-medium text-[var(--text-muted)]"
            >
              Rows
            </Label>
            <Select
              value={String(pageSize)}
              onValueChange={(value) => {
                const nextSize = Number(value);
                if (Number.isInteger(nextSize) && nextSize > 0) {
                  onPageSizeChange(nextSize);
                }
              }}
            >
              <SelectTrigger
                id={selectId}
                className="h-7 w-[64px] px-2 text-xs tabular-nums"
                aria-label="Rows per page"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {pageSizeOptions.map((option) => (
                  <SelectItem
                    key={option}
                    value={String(option)}
                    className="text-xs tabular-nums"
                  >
                    {option}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        <nav
          aria-label={ariaLabel}
          className="flex items-center justify-between gap-1"
        >
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={bounds.currentPage <= 1}
            onClick={() => onPageChange(bounds.currentPage - 1)}
            aria-label="Previous page"
            className="h-7 gap-1 px-2 text-xs"
          >
            <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Prev
          </Button>
          <div className="flex flex-wrap items-center justify-center gap-1">
            {pageTokens.map((token, index) =>
              token === "ellipsis" ? (
                <span
                  key={`ellipsis-${index}`}
                  className="px-1 text-xs text-[var(--text-muted)]"
                  aria-hidden="true"
                >
                  …
                </span>
              ) : (
                <Button
                  key={token}
                  type="button"
                  variant={token === bounds.currentPage ? "default" : "ghost"}
                  size="sm"
                  onClick={() => onPageChange(token)}
                  aria-current={token === bounds.currentPage ? "page" : undefined}
                  aria-label={`Page ${token}`}
                  className="h-7 min-w-7 px-2 text-xs tabular-nums"
                >
                  {token}
                </Button>
              ),
            )}
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={bounds.currentPage >= bounds.totalPages}
            onClick={() => onPageChange(bounds.currentPage + 1)}
            aria-label="Next page"
            className="h-7 gap-1 px-2 text-xs"
          >
            Next
            <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
        </nav>
      </div>
    );
  }

  return (
    <div
      className={cn(
        "flex flex-col gap-3 border-t border-[var(--border-subtle)]/70 pt-3.5 sm:flex-row sm:items-center sm:justify-between",
        className,
      )}
    >
      <p className="text-xs tabular-nums text-[var(--text-secondary)]">
        Showing{" "}
        <span className="font-semibold text-[var(--text-primary)]">
          {bounds.displayStart}–{bounds.displayEnd}
        </span>{" "}
        of{" "}
        <span className="font-semibold text-[var(--text-primary)]">
          {totalItems}
        </span>{" "}
        {itemLabel}
      </p>

      <div className="flex flex-wrap items-center gap-3 sm:justify-end">
        <div className="flex items-center gap-2">
          <Label
            htmlFor={selectId}
            className="text-xs font-medium text-[var(--text-muted)] whitespace-nowrap"
          >
            Rows per page
          </Label>
          <Select
            value={String(pageSize)}
            onValueChange={(value) => {
              const nextSize = Number(value);
              if (Number.isInteger(nextSize) && nextSize > 0) {
                onPageSizeChange(nextSize);
              }
            }}
          >
            <SelectTrigger
              id={selectId}
              className="h-8 w-[74px] text-xs tabular-nums"
              aria-label="Rows per page"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {pageSizeOptions.map((option) => (
                <SelectItem
                  key={option}
                  value={String(option)}
                  className="text-xs tabular-nums"
                >
                  {option}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <nav
          aria-label={ariaLabel}
          className="flex flex-wrap items-center gap-1"
        >
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={bounds.currentPage <= 1}
            onClick={() => onPageChange(bounds.currentPage - 1)}
            aria-label="Previous page"
            className="h-8 gap-1 px-2.5 text-xs"
          >
            <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">Previous</span>
          </Button>

          <div className="flex items-center gap-1">
            {pageTokens.map((token, index) =>
              token === "ellipsis" ? (
                <span
                  key={`ellipsis-${index}`}
                  aria-hidden="true"
                  className="px-1.5 text-xs text-[var(--text-muted)] select-none"
                >
                  …
                </span>
              ) : (
                <Button
                  key={token}
                  type="button"
                  variant={token === bounds.currentPage ? "default" : "outline"}
                  size="sm"
                  onClick={() => onPageChange(token)}
                  aria-label={`Page ${token}`}
                  aria-current={
                    token === bounds.currentPage ? "page" : undefined
                  }
                  className="h-8 min-w-8 px-2 text-xs tabular-nums"
                >
                  {token}
                </Button>
              ),
            )}
          </div>

          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={bounds.currentPage >= bounds.totalPages}
            onClick={() => onPageChange(bounds.currentPage + 1)}
            aria-label="Next page"
            className="h-8 gap-1 px-2.5 text-xs"
          >
            <span className="hidden sm:inline">Next</span>
            <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
        </nav>
      </div>
    </div>
  );
}
