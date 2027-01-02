export type WorkbookImportLifecycleStatus =
  | "idle"
  | "uploaded"
  | "parsing"
  | "parsed"
  | "saving"
  | "imported"
  | "failed";

export interface WorkbookImportLifecycleState {
  status: WorkbookImportLifecycleStatus;
  uploadSeq: number;
  importedCount: number | null;
  skippedUnchangedCount: number;
  sheetsProcessed: string[];
  errorMessage: string | null;
}

export type WorkbookImportLifecycleEvent =
  | { type: "RESET" }
  | { type: "FILE_SELECTED"; uploadSeq: number }
  | { type: "PARSE_STARTED"; uploadSeq: number }
  | { type: "PARSE_SUCCEEDED"; uploadSeq: number }
  | { type: "PARSE_FAILED"; uploadSeq: number; error: string }
  | { type: "SAVE_STARTED"; uploadSeq: number }
  | { type: "PREVIEW_PENDING"; uploadSeq: number }
  | { type: "PREVIEW_CANCELLED"; uploadSeq: number }
  | {
      type: "SAVE_SUCCEEDED";
      uploadSeq: number;
      importedCount: number;
      skippedUnchangedCount?: number;
      sheetsProcessed?: string[];
    }
  | { type: "SAVE_FAILED"; uploadSeq: number; error: string };

export function createInitialImportLifecycleState(): WorkbookImportLifecycleState {
  return {
    status: "idle",
    uploadSeq: 0,
    importedCount: null,
    skippedUnchangedCount: 0,
    sheetsProcessed: [],
    errorMessage: null,
  };
}

/**
 * Pure state machine for workbook upload, local parsing, preview confirmation,
 * and server persistence. Ignores events from stale upload sequences so an older
 * in-flight request can never overwrite a newer upload's state.
 */
export function transitionImportLifecycle(
  state: WorkbookImportLifecycleState,
  event: WorkbookImportLifecycleEvent,
): WorkbookImportLifecycleState {
  if (event.type === "RESET") {
    return {
      status: "idle",
      uploadSeq: state.uploadSeq + 1,
      importedCount: null,
      skippedUnchangedCount: 0,
      sheetsProcessed: [],
      errorMessage: null,
    };
  }

  if (event.type === "FILE_SELECTED") {
    if (event.uploadSeq < state.uploadSeq) return state;
    return {
      status: "uploaded",
      uploadSeq: event.uploadSeq,
      importedCount: null,
      skippedUnchangedCount: 0,
      sheetsProcessed: [],
      errorMessage: null,
    };
  }

  // Reject stale responses from earlier uploads.
  if (event.uploadSeq !== state.uploadSeq) {
    return state;
  }

  switch (event.type) {
    case "PARSE_STARTED":
      return { ...state, status: "parsing", errorMessage: null };
    case "PARSE_SUCCEEDED":
      return { ...state, status: "parsed", errorMessage: null };
    case "PARSE_FAILED":
      return {
        ...state,
        status: "failed",
        importedCount: null,
        errorMessage: event.error || "Unable to parse the selected workbook.",
      };
    case "SAVE_STARTED":
      return { ...state, status: "saving", errorMessage: null };
    case "PREVIEW_PENDING":
    case "PREVIEW_CANCELLED":
      return { ...state, status: "parsed", errorMessage: null };
    case "SAVE_SUCCEEDED": {
      const skipped = event.skippedUnchangedCount ?? 0;
      if (event.importedCount <= 0 && skipped <= 0) {
        return {
          ...state,
          status: "failed",
          importedCount: 0,
          skippedUnchangedCount: 0,
          sheetsProcessed: event.sheetsProcessed ?? [],
          errorMessage: "No test cases were saved from this workbook.",
        };
      }
      return {
        ...state,
        status: "imported",
        importedCount: event.importedCount,
        skippedUnchangedCount: skipped,
        sheetsProcessed: event.sheetsProcessed ?? [],
        errorMessage: null,
      };
    }
    case "SAVE_FAILED":
      return {
        ...state,
        status: "failed",
        importedCount: null,
        errorMessage: event.error || "Unable to save workbook cases into this project.",
      };
  }
}

export interface ImportSummaryStatusDisplay {
  label: string;
  tone: "pass" | "warning" | "fail" | "info" | "neutral";
}

export function resolveImportStatusDisplay(
  lifecycleStatus: WorkbookImportLifecycleStatus | undefined,
  localSummary: { errorCount: number; warningCount: number },
): ImportSummaryStatusDisplay {
  switch (lifecycleStatus) {
    case "uploaded":
      return { label: "Uploaded", tone: "neutral" };
    case "parsing":
      return { label: "Parsing", tone: "info" };
    case "saving":
      return { label: "Saving", tone: "info" };
    case "imported":
      return { label: "Imported", tone: "pass" };
    case "failed":
      return { label: "Failed", tone: "fail" };
    case "parsed":
      if (localSummary.errorCount > 0) return { label: "Parsed", tone: "fail" };
      if (localSummary.warningCount > 0) return { label: "Parsed", tone: "warning" };
      return { label: "Parsed", tone: "pass" };
    case "idle":
    default:
      if (localSummary.errorCount > 0) return { label: "Parsed with Errors", tone: "fail" };
      if (localSummary.warningCount > 0) return { label: "Parsed with Warnings", tone: "warning" };
      return { label: "Parsed Successfully", tone: "pass" };
  }
}

export function resolveImportLifecycleSubtitle(
  state: WorkbookImportLifecycleState,
  options: { isXlsxFile: boolean; sheetCount: number },
): string | undefined {
  if (!options.isXlsxFile) return undefined;
  switch (state.status) {
    case "uploaded":
      return "Workbook selected — preparing to read file.";
    case "parsing":
      return "Parsing workbook structure in browser...";
    case "parsed":
      return "Parsed locally — not yet saved into this project.";
    case "saving":
      return "Saving workbook cases into this project...";
    case "imported": {
      const saved = state.importedCount ?? 0;
      if (saved === 0 && state.skippedUnchangedCount > 0) {
        return `All ${state.skippedUnchangedCount} ${state.skippedUnchangedCount === 1 ? "case" : "cases"} already up to date in this project.`;
      }
      const sheetNote =
        state.sheetsProcessed.length > 1
          ? ` across ${state.sheetsProcessed.length} worksheets`
          : "";
      return `${saved} ${saved === 1 ? "case" : "cases"} imported${sheetNote} — edit, prepare, or run below.`;
    }
    case "failed":
      return state.errorMessage ?? "Import failed — no cases were saved.";
    case "idle":
    default:
      return undefined;
  }
}
