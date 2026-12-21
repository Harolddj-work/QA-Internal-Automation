"use client";

import * as React from "react";
import { WorkbenchHeader } from "@/shared/components/layout/workbench-header";
import { ActiveAutomationProvider } from "@/modules/automation/components/active-automation-provider";
import {
  WorkbenchSidebar,
  type WorkbenchUserContext,
} from "@/shared/components/layout/workbench-sidebar";
import type { QaRole } from "@/modules/reviews/services/qa-workflow";

const SIDEBAR_STORAGE_KEY = "paw-sidebar-collapsed";
const SIDEBAR_CHANGE_EVENT = "paw-sidebar-change";

function readSidebarCollapsed(): boolean {
  if (typeof window === "undefined") {
    return false;
  }
  try {
    return window.localStorage.getItem(SIDEBAR_STORAGE_KEY) === "true";
  } catch {
    return false;
  }
}

function subscribeSidebarCollapsed(callback: () => void): () => void {
  if (typeof window === "undefined") {
    return () => {};
  }
  const handleStorage = (event: StorageEvent) => {
    if (event.key === SIDEBAR_STORAGE_KEY) {
      callback();
    }
  };
  window.addEventListener(SIDEBAR_CHANGE_EVENT, callback);
  window.addEventListener("storage", handleStorage);
  return () => {
    window.removeEventListener(SIDEBAR_CHANGE_EVENT, callback);
    window.removeEventListener("storage", handleStorage);
  };
}

function writeSidebarCollapsed(next: boolean): void {
  if (typeof window === "undefined") {
    return;
  }
  try {
    window.localStorage.setItem(SIDEBAR_STORAGE_KEY, String(next));
  } catch {
    // Ignore storage quota or private browsing errors.
  }
  window.dispatchEvent(new Event(SIDEBAR_CHANGE_EVENT));
}

export interface WorkbenchLayoutProps {
  children: React.ReactNode;
  user?: WorkbenchUserContext | null;
  qaRole?: QaRole | null;
}

/**
 * Shared responsive widget-panel shell for authenticated workbench routes:
 * floating rounded left sidebar (desktop) + slide-over drawer (tablet/mobile)
 * + floating rounded top utility header + main content region.
 */
export function WorkbenchLayout({
  children,
  user = null,
  qaRole = null,
}: WorkbenchLayoutProps) {
  const collapsed = React.useSyncExternalStore(
    subscribeSidebarCollapsed,
    readSidebarCollapsed,
    () => false,
  );
  const [mobileOpen, setMobileOpen] = React.useState(false);

  const handleToggleCollapse = React.useCallback(() => {
    writeSidebarCollapsed(!readSidebarCollapsed());
  }, []);

  return (
    <ActiveAutomationProvider>
      <div className="flex h-dvh overflow-hidden bg-[var(--bg-deep)] p-2 text-[var(--text-primary)] lg:gap-2 print:block print:h-auto print:gap-0 print:overflow-visible print:bg-white print:p-0 print:text-black">
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:border focus:border-[var(--border-subtle)] focus:bg-[var(--surface-elevated)] focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-[var(--text-primary)] focus:shadow-lg focus:outline-none focus:ring-2 focus:ring-[var(--ring)] print:hidden"
        >
          Skip to main content
        </a>
        <WorkbenchSidebar
          user={user}
          qaRole={qaRole}
          collapsed={collapsed}
          onToggleCollapse={handleToggleCollapse}
          mobileOpen={mobileOpen}
          onCloseMobile={() => setMobileOpen(false)}
        />

        <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2 print:block print:gap-0">
          <WorkbenchHeader
            user={user}
            qaRole={qaRole}
            mobileMenuOpen={mobileOpen}
            onOpenMobileMenu={() => setMobileOpen(true)}
          />
          <main
            id="main-content"
            className="qa-page-enter qa-scrollbar min-h-0 min-w-0 flex-1 overflow-y-auto rounded-xl bg-[var(--bg-midnight)]/75 print:overflow-visible print:rounded-none print:bg-white"
          >
            {children}
          </main>
        </div>
      </div>
    </ActiveAutomationProvider>
  );
}
