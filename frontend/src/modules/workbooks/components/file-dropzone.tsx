"use client";

import * as React from "react";
import { CheckCircle2, FileSpreadsheet, Upload, UploadCloud } from "lucide-react";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import { Label } from "@/shared/components/ui/label";
import {
  ACCEPTED_IMPORT_EXTENSIONS,
  MAX_WORKBOOK_FILE_BYTES,
} from "@/shared/constants/import-constants";
import { cn } from "@/shared/utils/utils";
import { formatFileSize } from "@/modules/workbooks/services";

export interface FileDropzoneProps {
  selectedFileName: string | null;
  hasError: boolean;
  isParsing: boolean;
  onFileSelected: (file: File) => void;
}

export function FileDropzone({
  selectedFileName,
  hasError,
  isParsing,
  onFileSelected,
}: FileDropzoneProps) {
  const inputId = React.useId();
  const headingId = React.useId();
  const hintId = React.useId();
  const inputRef = React.useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = React.useState(false);
  const hasSelectedFile = selectedFileName !== null;

  const openFilePicker = () => {
    if (!isParsing) {
      inputRef.current?.click();
    }
  };

  const handleInputChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) {
      onFileSelected(file);
    }
    event.target.value = "";
  };

  const handleDragOver = (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    if (!isParsing && !isDragging) {
      setIsDragging(true);
    }
  };

  const handleDragLeave = (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
      setIsDragging(false);
    }
  };

  const handleDrop = (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    setIsDragging(false);
    if (isParsing) {
      return;
    }
    const file = event.dataTransfer.files?.[0];
    if (file) {
      onFileSelected(file);
    }
  };

  return (
    <div
      role="region"
      aria-labelledby={headingId}
      aria-busy={isParsing}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      onClick={openFilePicker}
      className={cn(
        "group relative flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 text-center transition-all duration-200 focus-within:border-[var(--ring)] focus-within:ring-2 focus-within:ring-[var(--ring)]/30",
        hasSelectedFile ? "py-6 sm:px-8 sm:py-7" : "py-10 sm:px-10 sm:py-12",
        isParsing && "qa-upload-glow cursor-wait border-[var(--primary)]/70",
        isDragging
          ? "qa-upload-glow border-[var(--primary)] bg-[var(--nav-active-bg)]/50"
          : hasError
            ? "border-[var(--status-fail-border)] bg-[var(--surface-elevated)] hover:border-[var(--primary)]/70"
            : "border-[var(--border-subtle)] bg-[var(--surface-elevated)] hover:border-[var(--primary)]/65 hover:bg-[var(--surface-secondary)]/35",
      )}
    >
      <input
        ref={inputRef}
        id={inputId}
        type="file"
        accept={ACCEPTED_IMPORT_EXTENSIONS.join(",")}
        onChange={handleInputChange}
        disabled={isParsing}
        className="sr-only"
        aria-labelledby={headingId}
        aria-describedby={hintId}
      />

      <div className="flex max-w-lg flex-col items-center space-y-3.5">
        <span
          className={cn(
            "flex h-12 w-12 items-center justify-center rounded-2xl border transition-colors",
            isDragging
              ? "border-[var(--primary)] bg-[var(--primary)] text-[var(--primary-foreground)]"
              : "border-[var(--nav-active-border)] bg-[var(--nav-active-bg)] text-[var(--nav-active-fg)] group-hover:border-[var(--primary)]/50",
          )}
        >
          {isParsing ? (
            <FileSpreadsheet className="h-6 w-6 animate-pulse" aria-hidden="true" />
          ) : (
            <UploadCloud className="h-6 w-6" aria-hidden="true" />
          )}
        </span>

        <div className="space-y-1">
          <Label
            htmlFor={inputId}
            id={headingId}
            onClick={(e) => e.stopPropagation()}
            className="block cursor-pointer text-lg font-semibold tracking-tight text-[var(--text-primary)]"
          >
            {isDragging ? "Drop your file here" : "Upload Test Cases"}
          </Label>

          <p className="text-sm font-normal text-[var(--text-secondary)]">
            {hasSelectedFile
              ? "Drop a new file or choose another workbook to replace the current import."
              : "Drag and drop a workbook here, or choose a file from your computer."}
          </p>
        </div>

        <div className="flex flex-col items-center justify-center gap-2 pt-0.5">
          <Button
            type="button"
            disabled={isParsing}
            onClick={(event) => {
              event.stopPropagation();
              openFilePicker();
            }}
          >
            <Upload className="h-4 w-4" aria-hidden="true" />
            {hasSelectedFile ? "Replace File" : "Choose File"}
          </Button>

          <p id={hintId} className="text-xs text-[var(--text-muted)]">
            CSV, XLSX, XLS · Maximum {formatFileSize(MAX_WORKBOOK_FILE_BYTES)}
          </p>
        </div>

        {selectedFileName ? (
          <Badge variant="emerald" className="max-w-full gap-1.5 text-xs">
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="truncate">Selected: {selectedFileName}</span>
          </Badge>
        ) : null}
      </div>
    </div>
  );
}
