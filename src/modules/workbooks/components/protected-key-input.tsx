"use client";

import * as React from "react";
import { Lock, X } from "lucide-react";
import { Button } from "@/shared/components/ui/button";
import { Input } from "@/shared/components/ui/input";
import {
  maskSecretKeepPrefix,
  PROTECTED_KEY_VISIBLE_PREFIX,
} from "@/modules/workbooks/services/auth-requirements";

export interface ProtectedKeyInputProps {
  id: string;
  value: string;
  onChange: (nextValue: string) => void;
  disabled?: boolean;
  placeholder?: string;
  autoFocus?: boolean;
  visiblePrefix?: number;
  helperText?: string;
}

/**
 * Masked secret input that keeps only the first `visiblePrefix` (default 5)
 * characters readable while replacing all remaining characters with bullets.
 * Raw key bytes stay in React memory only and are never rendered in the DOM.
 */
export function ProtectedKeyInput({
  id,
  value,
  onChange,
  disabled = false,
  placeholder = "Paste Zendesk OAuth API key",
  autoFocus = false,
  visiblePrefix = PROTECTED_KEY_VISIBLE_PREFIX,
  helperText,
}: ProtectedKeyInputProps) {
  const inputRef = React.useRef<HTMLInputElement | null>(null);
  const maskedDisplay = maskSecretKeepPrefix(value, visiblePrefix);

  const applyRangeEdit = React.useCallback(
    (start: number, end: number, inserted: string) => {
      const clampedStart = Math.max(0, Math.min(start, value.length));
      const clampedEnd = Math.max(clampedStart, Math.min(end, value.length));
      const next = `${value.slice(0, clampedStart)}${inserted}${value.slice(clampedEnd)}`;
      const nextCaret = clampedStart + inserted.length;
      onChange(next);
      window.requestAnimationFrame(() => {
        const el = inputRef.current;
        if (el) {
          el.setSelectionRange(nextCaret, nextCaret);
        }
      });
    },
    [value, onChange],
  );

  const handlePaste = React.useCallback(
    (event: React.ClipboardEvent<HTMLInputElement>) => {
      event.preventDefault();
      if (disabled) return;
      const pasted = event.clipboardData.getData("text").replace(/[\r\n]+/g, "").trim();
      if (!pasted) return;
      const el = event.currentTarget;
      const start = el.selectionStart ?? value.length;
      const end = el.selectionEnd ?? value.length;
      // If user pastes into an existing key with no selection, replace only selection;
      // if all text is selected (or input is empty), replaces cleanly.
      applyRangeEdit(start, end, pasted);
    },
    [disabled, value.length, applyRangeEdit],
  );

  const handleKeyDown = React.useCallback(
    (event: React.KeyboardEvent<HTMLInputElement>) => {
      if (disabled) return;
      if (event.ctrlKey || event.metaKey || event.altKey) {
        return;
      }

      const el = event.currentTarget;
      const start = el.selectionStart ?? value.length;
      const end = el.selectionEnd ?? value.length;

      if (event.key === "Backspace") {
        event.preventDefault();
        if (start !== end) {
          applyRangeEdit(start, end, "");
        } else if (start > 0) {
          applyRangeEdit(start - 1, start, "");
        }
        return;
      }

      if (event.key === "Delete") {
        event.preventDefault();
        if (start !== end) {
          applyRangeEdit(start, end, "");
        } else if (start < value.length) {
          applyRangeEdit(start, start + 1, "");
        }
        return;
      }

      if (event.key.length === 1) {
        event.preventDefault();
        applyRangeEdit(start, end, event.key);
      }
    },
    [disabled, value.length, applyRangeEdit],
  );

  const handleChange = React.useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      // Fallback for IME / mobile / autofill input where onKeyDown wasn't intercepted.
      if (disabled) return;
      const rawNext = event.target.value;
      if (rawNext === maskedDisplay) return;
      if (rawNext.length === 0) {
        onChange("");
        return;
      }
      // Reconcile appended or deleted suffix without leaking masked bullets.
      if (rawNext.startsWith(maskedDisplay)) {
        const added = rawNext.slice(maskedDisplay.length);
        onChange(value + added);
      } else if (maskedDisplay.startsWith(rawNext)) {
        onChange(value.slice(0, rawNext.length));
      } else if (!rawNext.includes("•")) {
        onChange(rawNext.trim());
      }
    },
    [disabled, maskedDisplay, value, onChange],
  );

  return (
    <div className="min-w-0 w-full space-y-1.5">
      <div className="relative flex min-w-0 w-full items-center gap-2">
        <div className="relative min-w-0 flex-1">
          <Lock
            className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]"
            aria-hidden="true"
          />
          <Input
            ref={inputRef}
            id={id}
            type="text"
            value={maskedDisplay}
            onPaste={handlePaste}
            onKeyDown={handleKeyDown}
            onChange={handleChange}
            onCopy={(event) => event.preventDefault()}
            onCut={(event) => event.preventDefault()}
            placeholder={placeholder}
            disabled={disabled}
            autoFocus={autoFocus}
            autoComplete="off"
            spellCheck={false}
            data-lpignore="true"
            className="w-full min-w-0 pl-9 font-mono text-sm tracking-wider"
          />
        </div>
        {value.length > 0 ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="shrink-0"
            onClick={() => onChange("")}
            disabled={disabled}
            aria-label="Clear Zendesk OAuth API key"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
            Clear
          </Button>
        ) : null}
      </div>
      <p className="break-words text-xs text-[var(--text-muted)]">
        {helperText ??
          (value.length > 0
            ? `Masked for safety · Only the first ${visiblePrefix} characters are shown (${value.length} characters entered).`
            : `Automatically hidden after the first ${visiblePrefix} characters when pasted.`)}
      </p>
    </div>
  );
}
