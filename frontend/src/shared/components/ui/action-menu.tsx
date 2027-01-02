"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { MoreHorizontal } from "lucide-react";
import { IconButton } from "@/shared/components/ui/button";
import { cn } from "@/shared/utils/utils";

export interface ActionMenuItem {
  id: string;
  label: string;
  icon?: React.ReactNode;
  href?: string;
  onSelect?: () => void;
  disabled?: boolean;
  destructive?: boolean;
}

export interface ActionMenuProps {
  items: readonly ActionMenuItem[];
  triggerLabel?: string;
  align?: "left" | "right";
  className?: string;
}

interface FloatingPosition {
  top?: number;
  bottom?: number;
  left: number;
  openUpward: boolean;
}

/**
 * Accessible floating overflow action menu rendered in a document.body portal
 * with automatic upward flipping near the bottom of the viewport so menus on
 * final table rows never clip or cause unwanted scrollbars.
 */
export function ActionMenu({
  items,
  triggerLabel = "More actions",
  align = "right",
  className,
}: ActionMenuProps) {
  const [open, setOpen] = React.useState(false);
  const [position, setPosition] = React.useState<FloatingPosition | null>(null);
  const menuId = React.useId();
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const menuRef = React.useRef<HTMLDivElement>(null);

  const getEnabledItems = React.useCallback((): HTMLElement[] => {
    return Array.from(
      menuRef.current?.querySelectorAll<HTMLElement>(
        '[role="menuitem"]:not([aria-disabled="true"]):not([disabled])',
      ) ?? [],
    );
  }, []);

  const closeMenu = React.useCallback((returnFocus: boolean) => {
    setOpen(false);
    if (returnFocus) {
      window.requestAnimationFrame(() => {
        triggerRef.current?.focus();
      });
    }
  }, []);

  const computePosition = React.useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const menuWidth = menuRef.current?.offsetWidth || 176;
    const estimatedHeight =
      menuRef.current?.offsetHeight || Math.max(44, items.length * 36 + 12);
    const gap = 6;
    const viewportPadding = 8;

    const spaceBelow = window.innerHeight - rect.bottom - viewportPadding;
    const spaceAbove = rect.top - viewportPadding;
    const openUpward = spaceBelow < estimatedHeight + gap && spaceAbove > spaceBelow;

    const rawLeft = align === "right" ? rect.right - menuWidth : rect.left;
    const left = Math.max(
      viewportPadding,
      Math.min(rawLeft, window.innerWidth - menuWidth - viewportPadding),
    );

    setPosition(
      openUpward
        ? {
            bottom: window.innerHeight - rect.top + gap,
            left,
            openUpward: true,
          }
        : {
            top: rect.bottom + gap,
            left,
            openUpward: false,
          },
    );
  }, [align, items.length]);

  React.useLayoutEffect(() => {
    if (!open) return;
    computePosition();
    const raf = window.requestAnimationFrame(() => {
      computePosition();
      const enabled = getEnabledItems();
      enabled[0]?.focus();
    });
    return () => window.cancelAnimationFrame(raf);
  }, [open, computePosition, getEnabledItems]);

  React.useEffect(() => {
    if (!open) return;

    const handleOutside = (event: Event) => {
      if (!(event.target instanceof Node)) return;
      if (
        !triggerRef.current?.contains(event.target) &&
        !menuRef.current?.contains(event.target)
      ) {
        setOpen(false);
      }
    };

    const handleReposition = () => computePosition();

    document.addEventListener("pointerdown", handleOutside);
    document.addEventListener("focusin", handleOutside);
    window.addEventListener("resize", handleReposition);
    window.addEventListener("scroll", handleReposition, true);
    return () => {
      document.removeEventListener("pointerdown", handleOutside);
      document.removeEventListener("focusin", handleOutside);
      window.removeEventListener("resize", handleReposition);
      window.removeEventListener("scroll", handleReposition, true);
    };
  }, [open, computePosition]);

  const handleMenuKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      closeMenu(true);
      return;
    }

    if (event.key === "Tab") {
      setOpen(false);
      return;
    }

    const enabled = getEnabledItems();
    if (enabled.length === 0) return;

    const currentIndex = enabled.findIndex(
      (node) => node === document.activeElement,
    );

    let nextIndex: number | null = null;
    if (event.key === "ArrowDown") {
      nextIndex = currentIndex === -1 ? 0 : (currentIndex + 1) % enabled.length;
    } else if (event.key === "ArrowUp") {
      nextIndex =
        currentIndex === -1
          ? enabled.length - 1
          : (currentIndex - 1 + enabled.length) % enabled.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = enabled.length - 1;
    }

    if (nextIndex !== null) {
      event.preventDefault();
      enabled[nextIndex]?.focus();
    }
  };

  if (items.length === 0) {
    return null;
  }

  const menuPortal =
    open && typeof document !== "undefined"
      ? createPortal(
          <div
            ref={menuRef}
            id={menuId}
            role="menu"
            aria-label={triggerLabel}
            onKeyDown={handleMenuKeyDown}
            style={{
              position: "fixed",
              top: position?.top,
              bottom: position?.bottom,
              left: position?.left ?? -9999,
            }}
            className="z-[60] min-w-44 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-1.5 shadow-2xl"
          >
            {items.map((item) => {
              const itemClass = cn(
                "flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]",
                item.destructive
                  ? "text-[var(--status-fail-fg)] hover:bg-[var(--status-fail-bg)] focus-visible:bg-[var(--status-fail-bg)]"
                  : "text-[var(--text-primary)] hover:bg-[var(--surface-secondary)] focus-visible:bg-[var(--surface-secondary)]",
                item.disabled && "pointer-events-none opacity-50",
              );

              if (item.href && !item.disabled) {
                return (
                  <Link
                    key={item.id}
                    href={item.href}
                    role="menuitem"
                    tabIndex={-1}
                    className={itemClass}
                    onClick={() => closeMenu(false)}
                  >
                    {item.icon ? (
                      <span className="shrink-0" aria-hidden="true">
                        {item.icon}
                      </span>
                    ) : null}
                    <span>{item.label}</span>
                  </Link>
                );
              }

              return (
                <button
                  key={item.id}
                  type="button"
                  role="menuitem"
                  tabIndex={-1}
                  disabled={item.disabled}
                  aria-disabled={item.disabled || undefined}
                  className={itemClass}
                  onClick={() => {
                    if (item.disabled) return;
                    closeMenu(true);
                    item.onSelect?.();
                  }}
                >
                  {item.icon ? (
                    <span className="shrink-0" aria-hidden="true">
                      {item.icon}
                    </span>
                  ) : null}
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>,
          document.body,
        )
      : null;

  return (
    <div className={cn("relative inline-flex", className)}>
      <IconButton
        ref={triggerRef}
        size="icon-sm"
        variant="outline"
        aria-label={triggerLabel}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen((prev) => !prev)}
        onKeyDown={(event) => {
          if (!open && event.key === "ArrowDown") {
            event.preventDefault();
            setOpen(true);
          }
        }}
      >
        <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
      </IconButton>

      {menuPortal}
    </div>
  );
}
