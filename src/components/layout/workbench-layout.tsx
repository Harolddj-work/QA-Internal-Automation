import * as React from "react";
import { WorkbenchHeader } from "@/components/layout/workbench-header";
import type { QaRole } from "@/services/projects/qa-workflow";

export interface WorkbenchLayoutProps {
  children: React.ReactNode;
  qaRole?: QaRole | null;
}

/**
 * Shared layout wrapper for authenticated workbench routes (/dashboard, /upload, /history).
 */
export function WorkbenchLayout({ children, qaRole = null }: WorkbenchLayoutProps) {
  return (
    <div className="flex min-h-screen flex-col bg-[var(--bg-midnight)] text-[var(--text-primary)] print:bg-white print:text-black">
      <div className="contents print:hidden"><WorkbenchHeader qaRole={qaRole} /></div>
      <main id="main-content" className="qa-page-enter flex-1">
        {children}
      </main>
    </div>
  );
}
