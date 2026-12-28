"use client";

import * as React from "react";
import { NavigationLink } from "@/shared/components/layout/navigation-link";
import { NavigationPending } from "@/shared/components/layout/navigation-pending";
import { cn } from "@/shared/utils/utils";

interface TabsContextValue {
  activeValue: string;
  baseId: string;
  setActiveValue: (value: string) => void;
}

const TabsContext = React.createContext<TabsContextValue | null>(null);

function useTabsContext(): TabsContextValue {
  const ctx = React.useContext(TabsContext);
  if (!ctx) {
    throw new Error("Tabs subcomponents must be rendered inside <Tabs>");
  }
  return ctx;
}

export interface TabsProps extends React.HTMLAttributes<HTMLDivElement> {
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
}

/**
 * Accessible controlled or uncontrolled Tabs container with WAI-ARIA roles
 * and Left/Right/Home/End keyboard navigation.
 */
export function Tabs({
  value,
  defaultValue = "",
  onValueChange,
  className,
  children,
  ...props
}: TabsProps) {
  const [uncontrolledValue, setUncontrolledValue] = React.useState(defaultValue);
  const baseId = React.useId();
  const isControlled = value !== undefined;
  const activeValue = isControlled ? value : uncontrolledValue;

  const setActiveValue = React.useCallback(
    (next: string) => {
      if (!isControlled) {
        setUncontrolledValue(next);
      }
      onValueChange?.(next);
    },
    [isControlled, onValueChange],
  );

  const contextValue = React.useMemo<TabsContextValue>(
    () => ({ activeValue, baseId, setActiveValue }),
    [activeValue, baseId, setActiveValue],
  );

  return (
    <TabsContext.Provider value={contextValue}>
      <div className={cn("space-y-4", className)} {...props}>
        {children}
      </div>
    </TabsContext.Provider>
  );
}

export interface TabsListProps extends React.HTMLAttributes<HTMLDivElement> {
  "aria-label"?: string;
}

export function TabsList({
  className,
  onKeyDown,
  children,
  ...props
}: TabsListProps) {
  const listRef = React.useRef<HTMLDivElement>(null);

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    onKeyDown?.(event);
    if (event.defaultPrevented) return;

    const triggers = Array.from(
      listRef.current?.querySelectorAll<HTMLButtonElement>(
        '[role="tab"]:not([disabled])',
      ) ?? [],
    );
    if (triggers.length === 0) return;

    const currentIndex = triggers.findIndex(
      (node) => node === document.activeElement,
    );
    if (currentIndex === -1) return;

    let nextIndex: number | null = null;
    if (event.key === "ArrowRight") {
      nextIndex = (currentIndex + 1) % triggers.length;
    } else if (event.key === "ArrowLeft") {
      nextIndex = (currentIndex - 1 + triggers.length) % triggers.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = triggers.length - 1;
    }

    if (nextIndex !== null) {
      event.preventDefault();
      const target = triggers[nextIndex];
      target?.focus();
      target?.click();
    }
  };

  return (
    <div
      ref={listRef}
      role="tablist"
      aria-orientation="horizontal"
      onKeyDown={handleKeyDown}
      className={cn(
        "qa-scrollbar flex items-center gap-1 overflow-x-auto border-b border-[var(--border-subtle)] pb-px",
        className,
      )}
      {...props}
    >
      {children}
    </div>
  );
}

export interface TabsTriggerProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  value: string;
}

export function TabsTrigger({
  value,
  className,
  onClick,
  children,
  ...props
}: TabsTriggerProps) {
  const { activeValue, baseId, setActiveValue } = useTabsContext();
  const isSelected = activeValue === value;

  return (
    <button
      type="button"
      role="tab"
      id={`${baseId}-tab-${value}`}
      aria-selected={isSelected}
      aria-controls={`${baseId}-panel-${value}`}
      tabIndex={isSelected ? 0 : -1}
      onClick={(event) => {
        onClick?.(event);
        if (!event.defaultPrevented) {
          setActiveValue(value);
        }
      }}
      className={cn(
        "relative inline-flex shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap border-b-2 px-3.5 py-2.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] focus-visible:ring-offset-1 focus-visible:ring-offset-[var(--bg-midnight)] disabled:pointer-events-none disabled:opacity-50",
        isSelected
          ? "border-[var(--primary)] text-[var(--text-primary)] font-semibold"
          : "border-transparent text-[var(--text-secondary)] hover:border-[var(--border-subtle)] hover:text-[var(--text-primary)]",
        className,
      )}
      {...props}
    >
      {children}
    </button>
  );
}

export interface TabsContentProps extends React.HTMLAttributes<HTMLDivElement> {
  value: string;
}

export function TabsContent({
  value,
  className,
  children,
  ...props
}: TabsContentProps) {
  const { activeValue, baseId } = useTabsContext();
  const isSelected = activeValue === value;

  if (!isSelected) {
    return null;
  }

  return (
    <div
      role="tabpanel"
      id={`${baseId}-panel-${value}`}
      aria-labelledby={`${baseId}-tab-${value}`}
      tabIndex={0}
      className={cn(
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] rounded-lg",
        className,
      )}
      {...props}
    >
      {children}
    </div>
  );
}

export interface TabNavItem {
  local?: boolean;
  href: string;
  label: string;
  active?: boolean;
  badge?: React.ReactNode;
}

export interface TabNavProps {
  local?: boolean;
  items: readonly TabNavItem[];
  "aria-label": string;
  className?: string;
}

/**
 * Route-based horizontal tab bar matching the visual styling of <TabsList>
 * for URL-driven sub-navigation.
 */
export function TabNav({
  local = false,
  items,
  "aria-label": ariaLabel,
  className,
}: TabNavProps) {
  return (
    <nav
      aria-label={ariaLabel}
      className={cn(
        "qa-scrollbar flex items-center gap-1 overflow-x-auto border-b border-[var(--border-subtle)] pb-px",
        className,
      )}
    >
      {items.map((item) => (
        <NavigationLink
          key={item.href}
          href={item.href}
          prefetch={local || item.local ? false : undefined}
          onNavigate={local || item.local ? (event) => {
            event.preventDefault();
            if (!item.active) window.history.pushState(null, "", item.href);
          } : undefined}
          aria-current={item.active ? "page" : undefined}
          className={cn(
            "inline-flex shrink-0 items-center gap-2 whitespace-nowrap border-b-2 px-3.5 py-2.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] focus-visible:ring-offset-1 focus-visible:ring-offset-[var(--bg-midnight)]",
            item.active
              ? "border-[var(--primary)] font-semibold text-[var(--text-primary)]"
              : "border-transparent text-[var(--text-secondary)] hover:border-[var(--border-subtle)] hover:text-[var(--text-primary)]",
          )}
        >
          <span>{item.label}</span>
          {item.badge}
          <NavigationPending />
        </NavigationLink>
      ))}
    </nav>
  );
}
