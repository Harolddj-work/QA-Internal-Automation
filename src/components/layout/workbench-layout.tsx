import * as React from "react";
import { WorkbenchHeader } from "@/components/layout/workbench-header";

export interface WorkbenchLayoutProps {
  children: React.ReactNode;
}

/**
 * Shared layout wrapper for authenticated workbench routes (/dashboard, /upload, /history).
 */
export function WorkbenchLayout({ children }: WorkbenchLayoutProps) {
  return (
    <div className="flex min-h-screen flex-col bg-[var(--bg-midnight)] text-[var(--text-primary)]">
      <WorkbenchHeader />
      <main id="main-content" className="qa-page-enter flex-1">
        {children}
      </main>
    </div>
  );
}
