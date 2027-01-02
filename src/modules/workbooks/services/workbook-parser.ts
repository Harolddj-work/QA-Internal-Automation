import { assertUniqueCaseIds, eligibleSheets, WorkbookIntegrityError } from "../../../../apps/worker/src/pipeline/workbook-integrity.ts";
import * as XLSX from "xlsx";
import {
  ACCEPTED_IMPORT_EXTENSIONS,
  MAX_WORKBOOK_FILE_BYTES,
} from "../../../shared/constants/import-constants.ts";
import type {
  ColumnMapping,
  ImportProcessingResult,
  ImportValidationIssue,
  ParsedWorkbookResult,
  ParsedWorksheetData,
  SupportedImportFormat,
} from "../../../shared/types/import.ts";
import {
  analyzeHeaderRow,
  autoMapColumns,
  findDuplicateColumnAssignments,
} from "./column-mapping.ts";
import { detectHeaderRow } from "./header-detection.ts";
import {
  validateImportedRecords,
  validateImportFileStructure,
} from "./import-validation.ts";
import {
  isRowCompletelyEmpty,
  normalizeImportedRecords,
} from "./test-case-normalization.ts";

export class WorkbookImportError extends Error {
  readonly code: string;
  readonly remediation: string;

  constructor(code: string, message: string, remediation: string) {
    super(message);
    this.name = "WorkbookImportError";
    this.code = code;
    this.remediation = remediation;
  }
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function detectFormatFromFileName(
  fileName: string,
): SupportedImportFormat | null {
  const lower = fileName.trim().toLowerCase();
  if (lower.endsWith(".csv")) {
    return "csv";
  }
  if (lower.endsWith(".xlsx")) {
    return "xlsx";
  }
  if (lower.endsWith(".xls")) {
    return "xls";
  }
  return null;
}

export function validateImportFileMeta(file: {
  name: string;
  size: number;
}): SupportedImportFormat {
  const format = detectFormatFromFileName(file.name);
  if (!format) {
    throw new WorkbookImportError(
      "UNSUPPORTED_EXTENSION",
      `Unsupported file format for "${file.name}".`,
      `Select a workbook with one of the supported extensions: ${ACCEPTED_IMPORT_EXTENSIONS.join(", ")}.`,
    );
  }

  if (file.size <= 0) {
    throw new WorkbookImportError(
      "EMPTY_FILE",
      `The selected file "${file.name}" is empty (0 bytes).`,
      "Select a non-empty CSV or Excel workbook containing test-case rows.",
    );
  }

  if (file.size > MAX_WORKBOOK_FILE_BYTES) {
    throw new WorkbookImportError(
      "FILE_TOO_LARGE",
      `The selected file "${file.name}" (${formatFileSize(file.size)}) exceeds the ${formatFileSize(MAX_WORKBOOK_FILE_BYTES)} browser limit.`,
      "Split large workbooks into smaller sheets or remove unused columns before importing.",
    );
  }

  return format;
}

function validateFileContentSignature(
  bytes: Uint8Array,
  format: SupportedImportFormat,
  fileName: string,
): void {
  if (bytes.length === 0) {
    throw new WorkbookImportError(
      "EMPTY_FILE",
      `The selected file "${fileName}" contains no readable data.`,
      "Choose a valid, non-empty CSV or Excel file.",
    );
  }

  const startsWith = (prefix: number[]): boolean =>
    bytes.length >= prefix.length &&
    prefix.every((byte, idx) => bytes[idx] === byte);

  const isZip = startsWith([0x50, 0x4b]); // PK..
  const isPdf = startsWith([0x25, 0x50, 0x44, 0x46]); // %PDF
  const isPng = startsWith([0x89, 0x50, 0x4e, 0x47]);
  const isJpeg = startsWith([0xff, 0xd8, 0xff]);
  const isOle2 = startsWith([0xd0, 0xcf, 0x11, 0xe0]);

  if (format === "xlsx" && !isZip) {
    throw new WorkbookImportError(
      "MALFORMED_XLSX",
      `"${fileName}" does not appear to be a valid .xlsx workbook.`,
      "Re-save the file as an Excel Workbook (.xlsx) or export it as .csv and try again.",
    );
  }

  if (format === "xls") {
    const textHead = new TextDecoder("utf-8", { fatal: false })
      .decode(bytes.subarray(0, 64))
      .trimStart();
    const isXmlOrHtmlTable =
      textHead.startsWith("<?xml") ||
      textHead.toLowerCase().startsWith("<html") ||
      textHead.toLowerCase().startsWith("<table");
    if (!isOle2 && !isXmlOrHtmlTable) {
      throw new WorkbookImportError(
        "MALFORMED_XLS",
        `"${fileName}" does not appear to be a valid .xls workbook.`,
        "Re-save the file as .xlsx or .csv and try again.",
      );
    }
  }

  if (format === "csv") {
    if (isZip || isPdf || isPng || isJpeg || isOle2) {
      throw new WorkbookImportError(
        "BINARY_AS_CSV",
        `"${fileName}" contains binary file data rather than plain-text CSV content.`,
        "Select a valid UTF-8 CSV file or save the file with its original .xlsx/.xls extension.",
      );
    }
    const isUtf16 =
      startsWith([0xff, 0xfe]) || startsWith([0xfe, 0xff]);
    if (!isUtf16) {
      const sampleLen = Math.min(bytes.length, 4096);
      for (let i = 0; i < sampleLen; i += 1) {
        if (bytes[i] === 0x00) {
          throw new WorkbookImportError(
            "MALFORMED_CSV",
            `"${fileName}" contains unexpected binary null bytes and cannot be parsed as CSV.`,
            "Export the spreadsheet as standard UTF-8 CSV or .xlsx.",
          );
        }
      }
    }
  }
}

function normalizeCellValue(cell: unknown): string {
  if (cell === null || cell === undefined) {
    return "";
  }
  return String(cell).replace(/\r\n?/g, "\n");
}

function extractSheetRows(worksheet: XLSX.WorkSheet): string[][] {
  const rawGrid = XLSX.utils.sheet_to_json<unknown[]>(worksheet, {
    header: 1,
    defval: "",
    raw: false,
    blankrows: true,
  });

  return rawGrid.map((row) =>
    Array.isArray(row) ? row.map(normalizeCellValue) : [],
  );
}

/**
 * Parses a local CSV, XLSX, or XLS byte buffer completely in memory without
 * transmitting data externally or evaluating spreadsheet formulas as code.
 */
export function parseWorkbookBuffer(
  input: ArrayBuffer | Uint8Array,
  fileName: string,
  fileSizeBytes: number,
): ParsedWorkbookResult {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const format = validateImportFileMeta({
    name: fileName,
    size: fileSizeBytes || bytes.byteLength,
  });
  validateFileContentSignature(bytes, format, fileName);

  const isUtf16Csv =
    format === "csv" &&
    bytes.length >= 2 &&
    ((bytes[0] === 0xff && bytes[1] === 0xfe) ||
      (bytes[0] === 0xfe && bytes[1] === 0xff));

  let workbook: XLSX.WorkBook;
  try {
    workbook = XLSX.read(bytes, {
      type: "array",
      cellFormula: false,
      cellHTML: false,
      raw: false,
      ...(format === "csv" && !isUtf16Csv ? { codepage: 65001 } : {}),
    });
  } catch {
    throw new WorkbookImportError(
      "PARSE_FAILED",
      `Unable to parse "${fileName}". The file may be corrupted or encrypted.`,
      "Verify the file opens cleanly in Excel or export an unencrypted .xlsx / .csv copy.",
    );
  }

  if (!workbook.SheetNames || workbook.SheetNames.length === 0) {
    throw new WorkbookImportError(
      "NO_WORKSHEETS",
      `"${fileName}" does not contain any readable worksheets.`,
      "Ensure the workbook has at least one populated sheet.",
    );
  }

  const worksheets: Record<string, ParsedWorksheetData> = Object.create(null);
  const isCsv = format === "csv";
  const rawSheetNames = isCsv ? [workbook.SheetNames[0]!] : workbook.SheetNames;

  for (const sheetName of rawSheetNames) {
    const sheet = workbook.Sheets[sheetName];
    if (!sheet) {
      continue;
    }
    const rows = extractSheetRows(sheet);
    const nonEmptyRows = rows.filter((row) => !isRowCompletelyEmpty(row));

    if (nonEmptyRows.length === 0 && !isCsv) {
      worksheets[sheetName] = {
        name: sheetName,
        totalRawRows: rows.length,
        rows,
        plausibleDataRows: 0,
        headerDetection: detectHeaderRow(rows),
      };
      continue;
    }

    const headerDetection = detectHeaderRow(rows);
    const plausibleDataRows = rows
      .slice(headerDetection.selectedRowIndex + 1)
      .filter((row) => !isRowCompletelyEmpty(row)).length;

    const displayName = isCsv ? "CSV Data" : sheetName;
    worksheets[displayName] = {
      name: displayName,
      totalRawRows: rows.length,
      rows,
      plausibleDataRows,
      headerDetection,
    };
  }

  const sheetNames = isCsv ? Object.keys(worksheets)
    : eligibleSheets(rawSheetNames, name => Array.from({ length: 11 }, (_, index) =>
        normalizeCellValue(workbook.Sheets[name]?.[XLSX.utils.encode_cell({ r: 0, c: index })]?.v),
      )).filter(name => Object.hasOwn(worksheets, name));
  for (const name of Object.keys(worksheets)) {
    if (!sheetNames.includes(name)) delete worksheets[name];
  }
  if (sheetNames.length === 0) {
    throw new WorkbookImportError(
      "EMPTY_WORKBOOK",
      `"${fileName}" has no readable data.`,
      "Ensure the workbook contains column headers and test-case rows.",
    );
  }

  // Pick the most plausible worksheet automatically (prefer sheets with data & strong headers)
  let selectedSheetName = sheetNames[0]!;
  let bestSheetScore = -Infinity;

  for (const name of sheetNames) {
    const ws = worksheets[name]!;
    const topCandidateScore = ws.headerDetection.candidates[0]?.score ?? -10;
    const sheetScore =
      (ws.plausibleDataRows > 0 ? 10 : 0) +
      topCandidateScore +
      Math.min(ws.plausibleDataRows, 10) * 0.2;
    if (sheetScore > bestSheetScore) {
      bestSheetScore = sheetScore;
      selectedSheetName = name;
    }
  }

  const selectedWs = worksheets[selectedSheetName]!;
  const hasAnyContent = Object.values(worksheets).some((ws) =>
    ws.rows.some((row) => !isRowCompletelyEmpty(row)),
  );

  if (!hasAnyContent) {
    throw new WorkbookImportError(
      "EMPTY_CONTENT",
      `"${fileName}" contains no populated cells.`,
      "Add column headers and test-case rows before uploading.",
    );
  }

  const fileIssues: ImportValidationIssue[] = [];
  if (!isCsv && sheetNames.length > 1) {
    const populatedSheets = sheetNames.filter(
      (n) => (worksheets[n]?.plausibleDataRows ?? 0) > 0,
    );
    fileIssues.push({
      id: "file-multi-sheet",
      scope: "file",
      severity: "info",
      code: "MULTIPLE_WORKSHEETS",
      message: `Workbook contains ${sheetNames.length} worksheets (${populatedSheets.length} with data rows). Automatically selected "${selectedSheetName}".`,
      remediation:
        "Use the Worksheet selector if your test cases are on a different tab.",
    });
  }

  if (selectedWs.plausibleDataRows === 0 && selectedWs.rows.length > 0) {
    // Keep going so header-only files show cleanly with NO_DATA_ROWS validation error
  }

  return {
    fileName,
    fileSizeBytes: fileSizeBytes || bytes.byteLength,
    format,
    sheetNames: isCsv ? [] : sheetNames,
    selectedSheetName,
    worksheets,
    fileIssues,
  };
}

/**
 * Processes a parsed worksheet using either auto-detected or user-selected
 * header row and column mapping, revalidating all rows without re-reading the file.
 */
export function processParsedWorksheet(
  parsed: ParsedWorkbookResult,
  options?: {
    sheetName?: string;
    headerRowIndexOverride?: number;
    mappingOverride?: ColumnMapping;
    caseRowsOnly?: boolean;
  },
): ImportProcessingResult {
  const sheetName = options?.sheetName || parsed.selectedSheetName;
  const worksheet = parsed.worksheets[sheetName];
  if (!Object.hasOwn(parsed.worksheets, sheetName) || !worksheet) {
    throw new WorkbookImportError(
      "SHEET_NOT_FOUND",
      `Worksheet "${sheetName}" is missing or ineligible for import.`,
      "Select another worksheet or upload the workbook again.",
    );
  }

  const headerDetection = worksheet.headerDetection;
  const headerRowIndex =
    options?.headerRowIndexOverride !== undefined &&
    options.headerRowIndexOverride >= 0 &&
    options.headerRowIndexOverride < worksheet.rows.length
      ? options.headerRowIndexOverride
      : headerDetection.selectedRowIndex;

  const rawHeaderRow = worksheet.rows[headerRowIndex] ?? [];
  const dataRowsBelow = worksheet.rows.slice(headerRowIndex + 1);

  const headerAnalysis = analyzeHeaderRow(rawHeaderRow, dataRowsBelow);
  const autoMapped = autoMapColumns(headerAnalysis.descriptors, {
    isDefectTrackerLike: headerDetection.isDefectTrackerLike,
    isHeaderUncertain:
      options?.headerRowIndexOverride === undefined &&
      headerDetection.isUncertain,
  });

  const activeMapping = options?.mappingOverride ?? autoMapped.mapping;
  const missingRequiredFields = (
    ["title", "steps", "expectedResult"] as const
  ).filter((field) => !activeMapping[field]);

  const normalization = normalizeImportedRecords({
    sheetName,
    headerRowIndex,
    rows: worksheet.rows,
    descriptors: headerAnalysis.descriptors,
    mapping: activeMapping,
    caseRowsOnly: options?.caseRowsOnly,
  });

  const structureIssues = validateImportFileStructure({
    sheetName,
    headerAnalysis,
    headerDetection:
      options?.headerRowIndexOverride !== undefined
        ? {
            ...headerDetection,
            selectedRowIndex: headerRowIndex,
            selectedRowNumber: headerRowIndex + 1,
            isUncertain: false,
          }
        : headerDetection,
    mapping: activeMapping,
    ambiguousFields: options?.mappingOverride ? {} : autoMapped.ambiguousFields,
    missingRequiredFields,
    totalDataRecords: normalization.records.length,
  });

  const combinedFileIssues = [...parsed.fileIssues, ...structureIssues];
  const validated = validateImportedRecords({
    sheetName,
    records: normalization.records,
    mapping: activeMapping,
    fileIssues: combinedFileIssues,
    skippedEmptyRowCount: normalization.skippedEmptyRowCount,
  });

  const mappingConflicts = findDuplicateColumnAssignments(activeMapping);
  const needsMappingConfirmation =
    missingRequiredFields.length > 0 ||
    mappingConflicts.length > 0 ||
    (options?.mappingOverride === undefined &&
      autoMapped.needsMappingConfirmation);

  return {
    sheetName,
    headerRowIndex,
    headerRowNumber: headerRowIndex + 1,
    originalHeaders: headerAnalysis.descriptors.map((d) => d.storageKey),
    mapping: activeMapping,
    needsMappingConfirmation,
    mappingConfidence:
      missingRequiredFields.length === 0 && mappingConflicts.length === 0
        ? autoMapped.confidence
        : "low",
    ambiguousFields: options?.mappingOverride ? {} : autoMapped.ambiguousFields,
    missingRequiredFields,
    isDefectTrackerLike: headerDetection.isDefectTrackerLike,
    records: validated.records,
    fileIssues: combinedFileIssues,
    rowIssues: validated.rowIssues,
    allIssues: [...combinedFileIssues, ...validated.rowIssues],
    summary: validated.summary,
  };
}

function readFileArrayBufferWithProgress(
  file: File,
  onReadProgress?: (percent: number) => void,
): Promise<ArrayBuffer> {
  if (typeof FileReader === "undefined") {
    return file.arrayBuffer();
  }

  return new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onprogress = (event) => {
      if (onReadProgress && event.lengthComputable && event.total > 0) {
        const percent = Math.min(
          100,
          Math.max(0, Math.round((event.loaded / event.total) * 100)),
        );
        onReadProgress(percent);
      }
    };
    reader.onload = () => {
      if (reader.result instanceof ArrayBuffer) {
        onReadProgress?.(100);
        resolve(reader.result);
      } else {
        reject(new Error("Unexpected file reader result"));
      }
    };
    reader.onerror = () => {
      reject(reader.error ?? new Error("Failed to read file"));
    };
    reader.readAsArrayBuffer(file);
  });
}

export async function parseBrowserWorkbookFile(
  file: File,
  options?: {
    onReadProgress?: (percent: number) => void;
    onStageChange?: (stage: "reading" | "parsing") => void;
  },
): Promise<ParsedWorkbookResult> {
  validateImportFileMeta({ name: file.name, size: file.size });
  options?.onStageChange?.("reading");
  const buffer = await readFileArrayBufferWithProgress(
    file,
    options?.onReadProgress,
  );
  options?.onStageChange?.("parsing");
  try {
    const parsed = parseWorkbookBuffer(buffer, file.name, file.size);
    if (parsed.format === "xlsx") validateWorkbookSelection(parsed);
    return parsed;
  } catch (error) {
    if (error instanceof WorkbookIntegrityError) {
      throw new WorkbookImportError("WORKBOOK_INTEGRITY", error.message, "Correct the workbook before importing.");
    }
    throw error;
  }
}

/** Validate the same import scope as the server, retaining physical row numbers. */
export function validateWorkbookSelection(parsed: ParsedWorkbookResult, names = parsed.sheetNames) {
  const locations = names.flatMap(sheetName => {
    const sheet = processParsedWorksheet(parsed, { sheetName, caseRowsOnly: true });
    return sheet.records.map(record => ({
      testCaseId: record.testCaseId ?? "",
      sourceSheet: sheetName,
      sourceRow: record.sourceRowNumber,
    }));
  });
  assertUniqueCaseIds(locations);
}
