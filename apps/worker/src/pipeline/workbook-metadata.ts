import type { Workbook, Worksheet } from "exceljs";
import { caseKey, parseDependencies, planDependencies, type DependencyConfig } from "../qa/dependencies.ts";
import { parseIdentityConfig, type CaseIdentityConfig } from "../qa/identities.ts";
import { parseMutationConfig, type CaseMutationConfig } from "../qa/mutations.ts";
import { parseAsyncVerificationConfig, type CaseAsyncVerificationConfig } from "../qa/async-verification.ts";
import { parseSemanticEvaluationConfig, type CaseSemanticEvaluationConfig } from "../qa/browser-semantic-schema.ts";

export const QA_METADATA_SHEET_NAME = "QA Metadata";
export const SUPPORTED_METADATA_SCHEMA_VERSION = "1.0";

export class WorkbookMetadataError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WorkbookMetadataError";
  }
}

export interface ParsedCaseMetadata {
  caseKey: string;
  caseVersion?: number;
  dependencies?: DependencyConfig;
  identity?: CaseIdentityConfig;
  mutation?: CaseMutationConfig;
  asyncVerification?: CaseAsyncVerificationConfig;
  semanticEvaluation?: CaseSemanticEvaluationConfig;
}

export interface WorkbookMetadataParseResult {
  present: boolean;
  schemaVersion: string | null;
  byCaseKey: Map<string, ParsedCaseMetadata>;
  errors: string[];
}

const normalizeHeader = (raw: string) => raw.trim().toLowerCase().replace(/\s+/g, " ");

function cellText(cell: { text?: string; value?: unknown } | undefined): string {
  if (!cell) return "";
  if (typeof cell.text === "string") return cell.text.trim();
  const val = cell.value;
  if (val === null || val === undefined) return "";
  if (typeof val === "object" && "richText" in (val as Record<string, unknown>)) {
    const rt = (val as { richText?: Array<{ text?: string }> }).richText;
    return Array.isArray(rt) ? rt.map((r) => r.text ?? "").join("").trim() : "";
  }
  return String(val).trim();
}

function parseOptionalJson(raw: string, label: string, rowNumber: number): unknown {
  if (!raw.trim()) return undefined;
  if (raw.length > 16_000) {
    throw new WorkbookMetadataError(`QA Metadata row ${rowNumber} (${label}): exceeds 16,000-character limit.`);
  }
  try {
    return JSON.parse(raw);
  } catch {
    throw new WorkbookMetadataError(`QA Metadata row ${rowNumber} (${label}): must be valid JSON.`);
  }
}

/**
 * Shared deterministic row-based parser used by both ExcelJS and SheetJS paths
 * so both readers enforce identical QA Metadata v1.0 validation rules.
 */
export function parseOptionalWorkbookMetadataFromRows(
  rows: readonly (readonly string[])[],
  importedCases: readonly { key: string; version?: number }[],
): WorkbookMetadataParseResult {
  const headerRow = rows[0];
  if (!headerRow || headerRow.every((c) => !c.trim())) {
    return {
      present: true,
      schemaVersion: null,
      byCaseKey: new Map(),
      errors: ["QA Metadata worksheet is missing row 1 headers."],
    };
  }

  const columns = new Map<string, number>();
  headerRow.forEach((raw, idx) => {
    const name = normalizeHeader(raw);
    if (name) columns.set(name, idx);
  });

  if (!columns.has("test case id") || !columns.has("schema version")) {
    return {
      present: true,
      schemaVersion: null,
      byCaseKey: new Map(),
      errors: ['QA Metadata worksheet must include at least "Schema Version" and "Test Case ID" headers in row 1.'],
    };
  }

  const importedByKey = new Map(importedCases.map((c) => [caseKey(c.key), c]));
  const byCaseKey = new Map<string, ParsedCaseMetadata>();
  const errors: string[] = [];
  let detectedVersion: string | null = null;

  for (let i = 1; i < rows.length; i += 1) {
    const rowNumber = i + 1;
    const row = rows[i] ?? [];
    const readCol = (header: string): string => {
      const colIdx = columns.get(header);
      if (colIdx === undefined) return "";
      return (row[colIdx] ?? "").trim();
    };

    const rawId = readCol("test case id");
    const rawVersion = readCol("schema version");
    if (!rawId && !rawVersion) continue;

    if (rawVersion !== SUPPORTED_METADATA_SCHEMA_VERSION) {
      errors.push(
        `QA Metadata row ${rowNumber}: unsupported Schema Version "${rawVersion || "(empty)"}". Expected "${SUPPORTED_METADATA_SCHEMA_VERSION}".`,
      );
      continue;
    }
    detectedVersion = rawVersion;

    if (!rawId) {
      errors.push(`QA Metadata row ${rowNumber}: Test Case ID is required.`);
      continue;
    }

    const normalizedId = caseKey(rawId);
    if (byCaseKey.has(normalizedId)) {
      errors.push(`QA Metadata row ${rowNumber}: duplicate metadata entry for Test Case ID "${rawId}".`);
      continue;
    }
    if (importedCases.length > 0 && !importedByKey.has(normalizedId)) {
      errors.push(`QA Metadata row ${rowNumber}: referenced Test Case ID "${rawId}" was not found in imported test cases.`);
      continue;
    }

    try {
      const entry: ParsedCaseMetadata = { caseKey: rawId };

      const caseVersionRaw = readCol("case version");
      if (caseVersionRaw) {
        const parsedVer = Number.parseInt(caseVersionRaw, 10);
        if (!Number.isSafeInteger(parsedVer) || parsedVer < 1) {
          throw new WorkbookMetadataError(`QA Metadata row ${rowNumber}: Case Version must be a positive integer.`);
        }
        entry.caseVersion = parsedVer;
      }

      const requiresJson = parseOptionalJson(readCol("requires (json)"), "Requires (JSON)", rowNumber);
      const outputsJson = parseOptionalJson(readCol("outputs (json)"), "Outputs (JSON)", rowNumber);
      if (requiresJson !== undefined || outputsJson !== undefined) {
        entry.dependencies = parseDependencies({
          ...(requiresJson !== undefined ? { requires: requiresJson } : {}),
          ...(outputsJson !== undefined ? { outputs: outputsJson } : {}),
        });
      }

      const primary = readCol("primary identity");
      const observer = readCol("observer identity");
      const domain = readCol("observer domain");
      const observerCheck = parseOptionalJson(readCol("observer check (json)"), "Observer Check (JSON)", rowNumber);
      if (primary || observer || domain || observerCheck !== undefined) {
        entry.identity = parseIdentityConfig({
          ...(primary ? { primary } : {}),
          ...(observer ? { observer } : {}),
          ...(domain ? { domain } : {}),
          ...(observerCheck !== undefined ? { observerCheck } : {}),
        });
      }

      const mutationMode = readCol("mutation mode");
      const resourceType = readCol("resource type");
      const uniqueNamePrefix = readCol("unique name prefix");
      const cleanupPolicy = readCol("cleanup policy");
      if (mutationMode && mutationMode !== "read_only") {
        entry.mutation = parseMutationConfig({
          mode: mutationMode,
          ...(resourceType ? { resourceType } : {}),
          ...(uniqueNamePrefix ? { uniqueNamePrefix } : {}),
          ...(cleanupPolicy ? { cleanup: { policy: cleanupPolicy, verifyRestoration: true } } : {}),
        });
      }

      const asyncJson = parseOptionalJson(readCol("async verification (json)"), "Async Verification (JSON)", rowNumber);
      if (asyncJson !== undefined) {
        entry.asyncVerification = parseAsyncVerificationConfig(asyncJson);
      }

      const semanticJson = parseOptionalJson(readCol("semantic evaluation (json)"), "Semantic Evaluation (JSON)", rowNumber);
      if (semanticJson !== undefined) {
        entry.semanticEvaluation = parseSemanticEvaluationConfig(semanticJson);
      }

      byCaseKey.set(normalizedId, entry);
    } catch (err) {
      errors.push(err instanceof Error ? err.message : `QA Metadata row ${rowNumber}: invalid configuration.`);
    }
  }

  if (errors.length === 0 && byCaseKey.size > 0 && importedCases.length > 0) {
    const nodes = importedCases.map((c) => {
      const meta = byCaseKey.get(caseKey(c.key));
      return {
        key: c.key,
        version: meta?.caseVersion ?? c.version ?? 1,
        config: meta?.dependencies,
      };
    });
    const plan = planDependencies(nodes);
    for (const [k, err] of plan.errors) {
      errors.push(`QA Metadata dependency validation (${k}): ${err}`);
    }
  }

  return {
    present: true,
    schemaVersion: detectedVersion,
    byCaseKey,
    errors,
  };
}

/**
 * Parses the optional versioned `QA Metadata` worksheet deterministically.
 */
export function parseOptionalWorkbookMetadata(
  workbook: Workbook,
  importedCases: readonly { key: string; version?: number }[],
): WorkbookMetadataParseResult {
  const sheet: Worksheet | undefined = workbook.worksheets.find(
    (ws) => normalizeHeader(ws.name) === normalizeHeader(QA_METADATA_SHEET_NAME),
  );
  if (!sheet) {
    return { present: false, schemaVersion: null, byCaseKey: new Map(), errors: [] };
  }

  const rows: string[][] = [];
  const maxCol = Math.max(1, sheet.columnCount);
  sheet.eachRow({ includeEmpty: false }, (row) => {
    const line: string[] = [];
    for (let c = 1; c <= maxCol; c += 1) {
      line.push(cellText(row.getCell(c)));
    }
    rows.push(line);
  });
  return parseOptionalWorkbookMetadataFromRows(rows, importedCases);
}
