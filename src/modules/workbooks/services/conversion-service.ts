import type {
  PlannedAction,
  PlannedAssertion,
} from "../../../../apps/worker/src/conversion/types/conversion.types.ts";

export type ConversionStatus =
  | "READY"
  | "NEEDS_CLARIFICATION"
  | "UNSUPPORTED"
  | "INVALID"
  | "CONVERSION_ERROR"
  | "SKIPPED_ALREADY_PASSED";

export interface ConvertedTestCase {
  testCaseId: string;
  sourceSheet: string;
  sourceRow: number;
  scenario: string | null;
  status: ConversionStatus;
  clarificationQuestions: string[];
  actions: PlannedAction[];
  assertions: PlannedAssertion[];
}

export interface WorkbookConversionResult {
  sourceFileName: string;
  pipeline: {
    totalTestCases: number;
    readyForPlanning: number;
    needsManualReview: number;
    skippedAlreadyPassed: number;
  };
  summary: {
    convertedReady: number;
    needsClarification: number;
    unsupported: number;
    invalid: number;
    conversionErrors: number;
  };
  testCases: ConvertedTestCase[];
  reusedCachedPreparation?: boolean;
}

export async function runWorkbookConversion(file: File, projectId: string): Promise<WorkbookConversionResult> {
  const body = new FormData();
  body.set("workbook", file);
  body.set("projectId", projectId);

  const response = await fetch("/api/conversions", {
    method: "POST",
    body,
  });
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new Error(`Workbook conversion returned an unreadable response (HTTP ${response.status}).`);
  }

  if (!response.ok) {
    const message = typeof payload === "object" && payload !== null
      && "error" in payload && typeof payload.error === "string"
      ? payload.error
      : `Workbook conversion failed with HTTP ${response.status}.`;
    throw new Error(message);
  }

  return payload as WorkbookConversionResult;
}
