"use client";

import { useRef, useState } from "react";
import { Lock } from "lucide-react";
import type { CaseEnvironmentVariable } from "@/modules/projects/services/project-environment-settings";
import { Input } from "@/shared/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/shared/components/ui/select";
import { Textarea } from "@/shared/components/ui/textarea";

import { cn } from "@/shared/utils/utils";

export function QaCaseTextField({
  id, label, value, maxLength, rows, required, maskedCount, variables, busy, textareaClassName, onValueChange,
}: {
  id: string;
  label: string;
  value: string;
  maxLength: number;
  rows: number;
  required: boolean;
  maskedCount: number;
  variables: readonly CaseEnvironmentVariable[];
  busy: boolean;
  textareaClassName?: string;
  onValueChange: (value: string) => void;
}) {
  const textarea = useRef<HTMLTextAreaElement>(null);
  const pickerOpen = useRef(false);
  const dismissedOutside = useRef(false);
  const insertedAt = useRef<number | null>(null);
  const [insertionError, setInsertionError] = useState(false);

  function insertVariable(token: string) {
    const input = textarea.current;
    // A closed Radix select also reports typeahead matches. Insert only from the open menu.
    if (!input || !pickerOpen.current) return;
    const start = input.selectionStart;
    const end = input.selectionEnd;
    const next = input.value.slice(0, start) + token + input.value.slice(end);
    if (next.length > maxLength) {
      setInsertionError(true);
      return;
    }
    setInsertionError(false);
    insertedAt.current = start + token.length;
    onValueChange(next);
  }

  return (
    <div className="group/case-field grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1.5 text-sm">
      <label className="col-start-1 row-start-1 text-xs font-medium text-[var(--text-secondary)]" htmlFor={id}>{label}</label>
      <Textarea
        ref={textarea}
        id={id}
        className={cn("col-span-2 row-start-2 resize-y leading-relaxed", textareaClassName)}
        rows={rows}
        maxLength={maxLength}
        value={value}
        required={required}
        aria-describedby={insertionError ? `${id}-variable-error` : undefined}
        onChange={(event) => {
          setInsertionError(false);
          onValueChange(event.currentTarget.value);
        }}
      />
      <div className="col-start-2 row-start-1 flex flex-wrap items-center justify-end gap-2">
        {maskedCount > 0 && (
          <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
            <Lock className="h-3 w-3 text-[var(--gold-primary)]" aria-hidden="true" />
            Masked ({maskedCount})
          </span>
        )}
        {variables.length > 0 && (
          <Select
            value=""
            disabled={busy}
            onOpenChange={(open) => {
              pickerOpen.current = open;
              if (open) dismissedOutside.current = false;
            }}
            onValueChange={insertVariable}
          >
            <SelectTrigger
              aria-label={`Insert variable into ${label}`}
              className="invisible h-8 w-auto text-xs group-focus-within/case-field:visible data-[state=open]:visible"
            >
              <SelectValue placeholder="Insert variable" />
            </SelectTrigger>
            <SelectContent
              align="end"
              onPointerDownOutside={() => { dismissedOutside.current = true; }}
              onCloseAutoFocus={(event) => {
                event.preventDefault();
                const input = textarea.current;
                const position = insertedAt.current;
                insertedAt.current = null;
                if (!input || dismissedOutside.current) return;
                input.focus({ preventScroll: true });
                if (position !== null) input.setSelectionRange(position, position);
              }}
            >
              {variables.map(({ token, label: optionLabel }) => (
                <SelectItem key={token} value={token}>{optionLabel}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </div>
      {insertionError && <p id={`${id}-variable-error`} role="alert" className="col-span-2 text-xs text-[var(--status-fail-fg)]">This variable would exceed the {maxLength.toLocaleString()} character limit.</p>}
    </div>
  );
}

export function QaCaseInputField({
  id, label, value, placeholder, maxLength, variables, busy, onValueChange,
}: {
  id: string;
  label: string;
  value: string;
  placeholder?: string;
  maxLength: number;
  variables: readonly CaseEnvironmentVariable[];
  busy: boolean;
  onValueChange: (value: string) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const pickerOpen = useRef(false);
  const dismissedOutside = useRef(false);
  const insertedAt = useRef<number | null>(null);
  const [insertionError, setInsertionError] = useState(false);

  function insertVariable(token: string) {
    const input = inputRef.current;
    // A closed Radix select also reports typeahead matches. Insert only from the open menu.
    if (!input || !pickerOpen.current) return;
    const start = input.selectionStart ?? input.value.length;
    const end = input.selectionEnd ?? start;
    const next = input.value.slice(0, start) + token + input.value.slice(end);
    if (next.length > maxLength) {
      setInsertionError(true);
      return;
    }
    setInsertionError(false);
    insertedAt.current = start + token.length;
    onValueChange(next);
  }

  return (
    <div className="group/case-field grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1 text-xs font-medium">
      <label className="col-start-1 row-start-1" htmlFor={id}>{label}</label>
      <Input
        ref={inputRef}
        id={id}
        className="col-span-2 row-start-2"
        placeholder={placeholder}
        maxLength={maxLength}
        value={value}
        aria-describedby={insertionError ? `${id}-variable-error` : undefined}
        onChange={(event) => {
          setInsertionError(false);
          onValueChange(event.currentTarget.value);
        }}
      />
      <div className="col-start-2 row-start-1 flex flex-wrap items-center justify-end gap-2">
        {variables.length > 0 && (
          <Select
            value=""
            disabled={busy}
            onOpenChange={(open) => {
              pickerOpen.current = open;
              if (open) dismissedOutside.current = false;
            }}
            onValueChange={insertVariable}
          >
            <SelectTrigger
              aria-label={`Insert variable into ${label}`}
              className="invisible h-8 w-auto text-xs group-focus-within/case-field:visible data-[state=open]:visible"
            >
              <SelectValue placeholder="Insert variable" />
            </SelectTrigger>
            <SelectContent
              align="end"
              onPointerDownOutside={() => { dismissedOutside.current = true; }}
              onCloseAutoFocus={(event) => {
                event.preventDefault();
                const input = inputRef.current;
                const position = insertedAt.current;
                insertedAt.current = null;
                if (!input || dismissedOutside.current) return;
                input.focus({ preventScroll: true });
                if (position !== null) input.setSelectionRange(position, position);
              }}
            >
              {variables.map(({ token, label: optionLabel }) => (
                <SelectItem key={token} value={token}>{optionLabel}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </div>
      {insertionError && (
        <p id={`${id}-variable-error`} role="alert" className="col-span-2 text-xs text-[var(--status-fail-fg)]">
          This variable would exceed the {maxLength.toLocaleString()} character limit.
        </p>
      )}
    </div>
  );
}
