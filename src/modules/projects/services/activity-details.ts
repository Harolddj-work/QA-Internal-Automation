import type { WorkflowScreenshotPreview } from "@/modules/automation/services/automation-service";

export const PROJECT_ACTIVITY_STAGES = {
  preview: "Test Case Preview",
  prepared: "Prepared Test Cases",
  report: "Preparation Report",
  results: "Results",
} as const;

export type ProjectActivityStage = keyof typeof PROJECT_ACTIVITY_STAGES;

export const PROJECT_ACTIVITY_PAGE_SIZE = 10;

export interface ProjectActivityCase {
  testCaseId: string;
  sourceSheet: string;
  sourceRow: number;
  scenario?: string | null;
  status: string;
  sections: Array<{ label: string; lines: string[] }>;
  screenshots?: WorkflowScreenshotPreview[];
}

export interface ProjectActivityDetails {
  available: boolean;
  total: number;
  cases: ProjectActivityCase[];
  workbookUrl?: string;
}
