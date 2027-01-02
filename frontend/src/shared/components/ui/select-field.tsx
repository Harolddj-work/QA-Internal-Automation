"use client";

import * as React from "react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/shared/components/ui/select";
import { cn } from "@/shared/utils/utils";

export interface SelectFieldOption {
  value: string;
  label: React.ReactNode;
  disabled?: boolean;
}

export interface SelectFieldProps {
  options: readonly SelectFieldOption[];
  value?: string | undefined;
  defaultValue?: string | undefined;
  onValueChange?: ((value: string) => void) | undefined;
  placeholder?: string | undefined;
  /** Rendered as a hidden input so native GET/POST forms keep working. */
  name?: string | undefined;
  id?: string | undefined;
  disabled?: boolean | undefined;
  required?: boolean | undefined;
  className?: string | undefined;
  contentClassName?: string | undefined;
  "aria-label"?: string | undefined;
}

// Radix Select forbids empty-string item values, but our filters use "" for "All".
const EMPTY = "__empty__";

/**
 * Shared single-choice dropdown (Radix Select). Use for short option lists and
 * filters. Keeps "" as a valid value so existing URL/query semantics are
 * unchanged, and emits a hidden input for plain `<form>` submission so empty
 * values serialize as "" rather than the internal sentinel.
 */
export function SelectField({
  options,
  value,
  defaultValue,
  onValueChange,
  placeholder,
  name,
  id,
  disabled,
  required,
  className,
  contentClassName,
  "aria-label": ariaLabel,
}: SelectFieldProps) {
  const hasEmptyOption = options.some((option) => option.value === "");
  const toInternal = (val: string | undefined) => {
    if (val === undefined) return undefined;
    if (val === "") return hasEmptyOption ? EMPTY : undefined;
    return val;
  };
  const fromInternal = (val: string) => (val === EMPTY ? "" : val);

  const [uncontrolledValue, setUncontrolledValue] = React.useState<string>(
    defaultValue ?? "",
  );
  const externalValue = value !== undefined ? value : uncontrolledValue;
  const internalValue = toInternal(value);
  const internalDefault = toInternal(defaultValue);

  return (
    <>
      {name ? <input type="hidden" name={name} value={externalValue} /> : null}
      <Select
        {...(internalValue !== undefined ? { value: internalValue } : {})}
        {...(internalDefault !== undefined ? { defaultValue: internalDefault } : {})}
        {...(disabled !== undefined ? { disabled } : {})}
        {...(required !== undefined ? { required } : {})}
        onValueChange={(next) => {
          const decoded = fromInternal(next);
          if (value === undefined) {
            setUncontrolledValue(decoded);
          }
          onValueChange?.(decoded);
        }}
      >
        <SelectTrigger
          {...(id ? { id } : {})}
          aria-label={ariaLabel}
          className={cn("min-w-[8rem]", className)}
        >
          <SelectValue placeholder={placeholder} />
        </SelectTrigger>
        <SelectContent className={contentClassName}>
          {options.map((option) => (
            <SelectItem
              key={option.value || EMPTY}
              value={option.value === "" ? EMPTY : option.value}
              disabled={option.disabled}
            >
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </>
  );
}

