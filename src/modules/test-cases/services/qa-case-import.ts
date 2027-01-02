import { resolveBrowserAuthoring } from "../../../../apps/worker/src/conversion/utils/browser-authoring.ts";
import { isTicketCheck, ticketCheckPrecondition } from "../../../../apps/worker/src/conversion/utils/zendesk-ticket-check.ts";
import * as XLSX from "xlsx";
import { executableWorksheets, assertUniqueCaseIds, WorkbookIntegrityError, type CaseLocation } from "../../../../apps/worker/src/pipeline/workbook-integrity.ts";
import {
  parseOptionalWorkbookMetadata,
  parseOptionalWorkbookMetadataFromRows,
  QA_METADATA_SHEET_NAME,
  WorkbookMetadataError,
} from "../../../../apps/worker/src/pipeline/workbook-metadata.ts";
import { readWorkbook } from "../../../../apps/worker/src/pipeline/readWorkbook.ts";
import {
  extractWorksheetCases,
  findHeaderMap,
} from "../../../../apps/worker/src/pipeline/normalize.ts";
import {
  credentialReviewMarker,
  extractCredentialsFromText,
  reviewCredentialText,
  type ExtractedCredential,
} from "../../../infrastructure/security/qa-credentials.ts";
import {
  hasChatTurnFields,
  hasStructuredConversationMetadata,
  resolveBrowserConversation,
} from "../../../../apps/worker/src/qa/conversation-fields.ts";
import { parseCaseContent, type LibraryCase, type QaCaseContent } from "../../reviews/services/qa-workflow.ts";
import {
  parseWorkbookBuffer,
  processParsedWorksheet,
  WorkbookImportError,
} from "../../workbooks/services/workbook-parser.ts";

export interface PreparedImportCase {
  key: string;
  generatedIdentity?: boolean;
  needsCredentialReview: boolean;
  extractedCredentials?: ExtractedCredential[];
  content: QaCaseContent;
}

export interface PreparedWorkbookImport {
  cases: PreparedImportCase[];
  availableSheets: string[];
  sheetsProcessed: string[];
}

export function findCompleteImportSheet(cases: readonly PreparedImportCase[], limit: number): string | undefined {
  const keys = new Set<string>();
  const bySheet = new Map<string, { keys: Set<string>; count: number }>();
  for (const item of cases) {
    const key = item.key.toLowerCase();
    const sheet = item.content.sourceSheet;
    if (!sheet) return undefined;
    keys.add(key);
    const group = bySheet.get(sheet) ?? { keys: new Set<string>(), count: 0 };
    group.keys.add(key);
    group.count += 1;
    bySheet.set(sheet, group);
  }
  const complete = [...bySheet].filter(([, group]) => group.count === keys.size && group.keys.size === keys.size && group.count <= limit);
  return complete.length === 1 ? complete[0]?.[0] : undefined;
}

export function prepareImportedCase(
  fields: {
    title: string;
    precondition: string;
    testData: string;
    steps: string;
    expected: string;
    sourceFile?: string;
    sourceSheet?: string;
    channel?: string | null;
    actorRole?: string | null;
  },
  options?: { extractCredentials?: boolean; draft?: boolean },
): {
  needsCredentialReview: boolean;
  extractedCredentials: ExtractedCredential[];
  content: QaCaseContent;
} {
  if (!fields.precondition.trim() && fields.steps.trim() && fields.expected.trim()) {
    const authored = resolveBrowserAuthoring({
      channel: fields.channel, testSteps: fields.steps, expectedOutput: fields.expected, testData: fields.testData,
    });
    if (isTicketCheck(authored.expectedOutput)) {
      fields = { ...fields, precondition: ticketCheckPrecondition };
    }
  }
  if (options?.extractCredentials) {
    const title = extractCredentialsFromText(fields.title);
    const precondition = extractCredentialsFromText(fields.precondition);
    const testData = extractCredentialsFromText(fields.testData);
    const steps = extractCredentialsFromText(fields.steps);
    const expected = extractCredentialsFromText(fields.expected);
    const extractedCredentials = [
      ...title.extracted,
      ...precondition.extracted,
      ...testData.extracted,
      ...steps.extracted,
      ...expected.extracted,
    ];
    return {
      needsCredentialReview: false,
      extractedCredentials,
      content: parseCaseContent({
        title: title.text,
        precondition: precondition.text,
        testData: testData.text,
        steps: steps.text,
        expected: expected.text,
        method: "exact",
        ...(fields.sourceFile?.trim() ? { sourceFile: fields.sourceFile.trim() } : {}),
        ...(fields.sourceSheet?.trim() ? { sourceSheet: fields.sourceSheet.trim() } : {}),
        ...(fields.channel?.trim() ? { channel: fields.channel.trim() } : {}),
        ...(fields.actorRole?.trim() ? { actorRole: fields.actorRole.trim() } : {}),
        draft:
          options.draft === true
          || !fields.steps.trim()
          || !fields.expected.trim(),
      }),
    };
  }

  const title = reviewCredentialText(fields.title);
  const precondition = reviewCredentialText(fields.precondition);
  const testData = reviewCredentialText(fields.testData);
  const steps = reviewCredentialText(fields.steps);
  const expected = reviewCredentialText(fields.expected);
  const needsCredentialReview = [title, precondition, testData, steps, expected].some(
    (field) => field.needsReview,
  );
  return {
    needsCredentialReview,
    extractedCredentials: [],
    content: parseCaseContent({
      title: title.text,
      precondition: precondition.text,
      testData: testData.text,
      steps: steps.text,
      expected: expected.text,
      method: "exact",
      ...(fields.sourceFile?.trim() ? { sourceFile: fields.sourceFile.trim() } : {}),
      ...(fields.sourceSheet?.trim() ? { sourceSheet: fields.sourceSheet.trim() } : {}),
      ...(fields.channel?.trim() ? { channel: fields.channel.trim() } : {}),
      ...(fields.actorRole?.trim() ? { actorRole: fields.actorRole.trim() } : {}),
      draft:
        options?.draft === true
        || needsCredentialReview
        || !fields.steps.trim()
        || !fields.expected.trim(),
    }),
  };
}

function prepareWorksheetCases(
  rows: readonly (Parameters<typeof prepareImportedCase>[0] & { key?: string | null; rowNumber: number })[],
  sheetName: string,
  extractCredentials?: boolean,
): PreparedImportCase[] {
  const usedKeys = new Set(rows.flatMap(row => row.key?.trim() ? [row.key.trim().toLowerCase()] : []));
  const sheetSlug = sheetName.toUpperCase().replace(/[^A-Z0-9]+/g, "-").replace(/^-|-$/g, "") || "SHEET";
  return rows.map(({ key: originalKey, rowNumber, ...fields }) => {
    const title = fields.title.trim();
    let key = originalKey?.trim();
    const generatedIdentity = !key || !title;
    if (!key) {
      const base = `TEMP-${sheetSlug}-${rowNumber}`;
      key = base;
      for (let suffix = 2; usedKeys.has(key.toLowerCase()); suffix += 1) key = `${base}-${suffix}`;
      usedKeys.add(key.toLowerCase());
    }
    return {
      key,
      ...(generatedIdentity ? { generatedIdentity } : {}),
      ...prepareImportedCase({ ...fields, title: title || `${sheetName} row ${rowNumber}` }, { extractCredentials, draft: generatedIdentity }),
    };
  });
}

function cleanFileStem(fileName: string): string {
  const stem = fileName
    .replace(/\.xlsx$/i, "")
    .replace(/[\r\n]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return stem.slice(0, 48) || "Workbook";
}

function buildSeparatedCaseKey(baseKey: string, suffix: string, counter?: number): string {
  const cleanBase = baseKey.trim().replace(/[\r\n]+/g, " ");
  const cleanSuffix = suffix.trim().replace(/[\r\n]+/g, " ");
  const tail = counter && counter > 1 ? ` [${cleanSuffix} #${counter}]` : ` [${cleanSuffix}]`;
  const maxBaseLen = Math.max(1, 150 - tail.length);
  return `${cleanBase.slice(0, maxBaseLen)}${tail}`.slice(0, 150);
}

/**
 * Within-batch duplicates are rejected before matching existing project cases.
 * Cross-file conflicts remain separate from same-file version updates.
 *
 * Re-uploading the SAME Excel filename & worksheet preserves the original key so
 * matching cases cleanly version in place.
 */
export interface ConversationImportConflict {
  key: string;
  resolution: "preserved_exact" | "preserved_reordered" | "conflict_kept_existing";
  reason: string;
}

export function resolveExcelImportConflicts(
  imported: readonly PreparedImportCase[],
  existingCases: readonly Pick<LibraryCase, "case_key" | "content">[],
  incomingFileName: string,
): {
  cases: PreparedImportCase[];
  separatedCount: number;
  otherFilesDetected: string[];
  conversationConflicts: ConversationImportConflict[];
} {
  assertUniqueCaseIds(imported.map((entry, index) => ({
    testCaseId: entry.key,
    sourceSheet: entry.content.sourceSheet ?? "Import",
    sourceRow: index + 1,
  })));
  const normalizedIncoming = incomingFileName.trim().toLowerCase();
  const fileStem = cleanFileStem(incomingFileName);

  const existingByKey = new Map<string, Pick<LibraryCase, "case_key" | "content">>();
  const otherFiles = new Set<string>();
  for (const item of existingCases) {
    existingByKey.set(item.case_key.trim().toLowerCase(), item);
    const existingFile = item.content.sourceFile?.trim();
    if (existingFile && existingFile.toLowerCase() !== normalizedIncoming) {
      otherFiles.add(existingFile);
    }
  }

  const usedInBatch = new Set<string>();
  const resolved: PreparedImportCase[] = [];
  const conversationConflicts: ConversationImportConflict[] = [];
  let separatedCount = 0;

  for (const entry of imported) {
    const rawKey = entry.key.trim();
    const rawKeyLower = rawKey.toLowerCase();
    const existing = existingByKey.get(rawKeyLower);
    const entrySheet = entry.content.sourceSheet?.trim() ?? "";

    const isLegacyCredentialDraft = Boolean(
      existing
      && !existing.content.sourceFile?.trim()
      && existing.content.draft
      && [
        existing.content.title,
        existing.content.precondition,
        existing.content.testData,
        existing.content.steps,
        existing.content.expected,
      ].some((field) => field.includes(credentialReviewMarker)),
    );

    const isSameFileMatch = Boolean(
      existing
      && (
        isLegacyCredentialDraft
        || (
          existing.content.sourceFile?.trim().toLowerCase() === normalizedIncoming
          && (
            !existing.content.sourceSheet?.trim()
            || !entrySheet
            || existing.content.sourceSheet.trim().toLowerCase() === entrySheet.toLowerCase()
          )
        )
      ),
    );

    const collidesWithOtherSource = Boolean(existing && !isSameFileMatch);
    const collidesInBatch = usedInBatch.has(rawKeyLower);

    let finalKey = rawKey;
    if (collidesWithOtherSource || collidesInBatch) {
      separatedCount += 1;
      const baseSuffix =
        collidesInBatch && entrySheet && !collidesWithOtherSource
          ? entrySheet.slice(0, 48)
          : entrySheet && collidesInBatch
            ? `${fileStem.slice(0, 28)} · ${entrySheet.slice(0, 24)}`
            : fileStem;

      let candidate = buildSeparatedCaseKey(rawKey, baseSuffix);
      let counter = 2;
      while (
        usedInBatch.has(candidate.toLowerCase())
        || (
          existingByKey.has(candidate.toLowerCase())
          && existingByKey.get(candidate.toLowerCase())?.content.sourceFile?.trim().toLowerCase()
            !== normalizedIncoming
        )
      ) {
        candidate = buildSeparatedCaseKey(rawKey, baseSuffix, counter);
        counter += 1;
      }
      finalKey = candidate;
    }

    usedInBatch.add(finalKey.toLowerCase());
    const preservedApiValidation = isSameFileMatch ? existing?.content.apiValidation : undefined;
    let nextContent: QaCaseContent = preservedApiValidation
      ? { ...entry.content, apiValidation: preservedApiValidation }
      : entry.content;

    if (isSameFileMatch && existing?.content.dependencies && !nextContent.dependencies) {
      nextContent = { ...nextContent, dependencies: existing.content.dependencies };
    }
    if (isSameFileMatch && existing?.content.identity && !nextContent.identity) {
      nextContent = { ...nextContent, identity: existing.content.identity };
    }
    if (isSameFileMatch && existing?.content.mutation && !nextContent.mutation) {
      nextContent = { ...nextContent, mutation: existing.content.mutation };
    }
    if (isSameFileMatch && existing?.content.asyncVerification && !nextContent.asyncVerification) {
      nextContent = { ...nextContent, asyncVerification: existing.content.asyncVerification };
    }
    if (isSameFileMatch && existing?.content.semanticEvaluation && !nextContent.semanticEvaluation) {
      nextContent = { ...nextContent, semanticEvaluation: existing.content.semanticEvaluation };
    }
    if (isSameFileMatch && existing?.content.conversation) {
      const existingConversation = existing.content.conversation;
      const hasStructured = hasStructuredConversationMetadata(existingConversation);
      if (!hasChatTurnFields(nextContent)) {
        nextContent = {
          ...nextContent,
          conversation: existingConversation,
          steps: `Navigate to ${existingConversation.url}`,
          expected: "Each bot reply matches its configured expectation.",
        };
      } else {
        try {
          const reconciled = resolveBrowserConversation({
            ...nextContent,
            conversation: existingConversation,
          });
          if (reconciled) {
            nextContent = {
              ...nextContent,
              conversation: reconciled,
              steps: `Navigate to ${reconciled.url}`,
              expected: "Each bot reply matches its configured expectation.",
            };
          }
        } catch (error) {
          const detail = error instanceof Error ? error.message : "Turn inputs changed.";
          nextContent = {
            ...nextContent,
            conversation: existingConversation,
            steps: existing.content.steps,
            expected: existing.content.expected,
            testData: existing.content.testData,
          };
          conversationConflicts.push({
            key: finalKey,
            resolution: "conflict_kept_existing",
            reason: `${finalKey}: Kept existing structured ${hasStructured ? "AIV-03/04/05 " : ""}conversation configuration instead of remapping changed workbook turns (${detail})`,
          });
        }
      }
    }

    resolved.push({
      ...entry,
      key: finalKey,
      content: nextContent,
    });
  }

  return {
    cases: resolved,
    separatedCount,
    otherFilesDetected: Array.from(otherFiles),
    conversationConflicts,
  };
}

export interface ExcelImportDiffSummary {
  totalIncoming: number;
  unchangedCount: number;
  modifiedCount: number;
  addedCount: number;
  unchangedKeys: string[];
  modifiedKeys: string[];
  addedKeys: string[];
}

function normalizeImportComparableText(value: string | null | undefined): string {
  return (value ?? "").replace(/\r\n/g, "\n").trim();
}

function stableCanonicalJson(value: unknown): string {
  if (value === undefined || value === null) return "";
  if (Array.isArray(value)) return `[${value.map(stableCanonicalJson).join(",")}]`;
  if (typeof value === "object") {
    const keys = Object.keys(value as Record<string, unknown>)
      .filter((k) => (value as Record<string, unknown>)[k] !== undefined)
      .sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${stableCanonicalJson((value as Record<string, unknown>)[k])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

/**
 * Compares resolved incoming Excel cases against existing active project cases
 * to identify unchanged, modified, and newly added test cases before import.
 * Rows carrying newly extracted vault credentials are treated as modified so
 * updated secrets are never skipped.
 */
export function diffExcelImportAgainstExisting(
  resolvedCases: readonly PreparedImportCase[],
  existingCases: readonly Pick<LibraryCase, "case_key" | "retired" | "content">[],
): ExcelImportDiffSummary {
  const existingActiveByKey = new Map<string, Pick<LibraryCase, "case_key" | "retired" | "content">>();
  for (const item of existingCases) {
    if (!item.retired) {
      existingActiveByKey.set(item.case_key.trim().toLowerCase(), item);
    }
  }

  const unchangedKeys: string[] = [];
  const modifiedKeys: string[] = [];
  const addedKeys: string[] = [];

  for (const entry of resolvedCases) {
    const keyLower = entry.key.trim().toLowerCase();
    const existing = existingActiveByKey.get(keyLower);
    if (!existing) {
      addedKeys.push(entry.key);
      continue;
    }
    if ((entry.extractedCredentials?.length ?? 0) > 0) {
      modifiedKeys.push(entry.key);
      continue;
    }

    const sameFields =
      normalizeImportComparableText(existing.content.title) === normalizeImportComparableText(entry.content.title)
      && normalizeImportComparableText(existing.content.precondition) === normalizeImportComparableText(entry.content.precondition)
      && normalizeImportComparableText(existing.content.testData) === normalizeImportComparableText(entry.content.testData)
      && normalizeImportComparableText(existing.content.steps) === normalizeImportComparableText(entry.content.steps)
      && normalizeImportComparableText(existing.content.expected) === normalizeImportComparableText(entry.content.expected)
      && normalizeImportComparableText(existing.content.channel) === normalizeImportComparableText(entry.content.channel)
      && normalizeImportComparableText(existing.content.actorRole) === normalizeImportComparableText(entry.content.actorRole)
      && Boolean(existing.content.draft) === Boolean(entry.content.draft)
      && stableCanonicalJson(existing.content.dependencies) === stableCanonicalJson(entry.content.dependencies)
      && stableCanonicalJson(existing.content.identity) === stableCanonicalJson(entry.content.identity)
      && stableCanonicalJson(existing.content.mutation) === stableCanonicalJson(entry.content.mutation)
      && stableCanonicalJson(existing.content.asyncVerification) === stableCanonicalJson(entry.content.asyncVerification)
      && stableCanonicalJson(existing.content.semanticEvaluation) === stableCanonicalJson(entry.content.semanticEvaluation);

    if (sameFields) {
      unchangedKeys.push(entry.key);
    } else {
      modifiedKeys.push(entry.key);
    }
  }

  return {
    totalIncoming: resolvedCases.length,
    unchangedCount: unchangedKeys.length,
    modifiedCount: modifiedKeys.length,
    addedCount: addedKeys.length,
    unchangedKeys,
    modifiedKeys,
    addedKeys,
  };
}

/**
 * Synchronous workbook parser (backward compatible with existing unit tests),
 * also supporting optional worksheet filtering and preserving source metadata.
 */
export function prepareCaseWorkbook(
  bytes: ArrayBuffer | Uint8Array,
  fileName: string,
  fileSize: number,
  options?: { sheetName?: string; extractCredentials?: boolean },
): PreparedImportCase[] {
  const parsed = parseWorkbookBuffer(bytes, fileName, fileSize);
  const requestedSheet =
    options?.sheetName && options.sheetName.trim() && options.sheetName !== "__all__"
      ? options.sheetName.trim()
      : null;

  const targetSheets = requestedSheet
    ? parsed.sheetNames.filter(
        (name) => name.trim().toLowerCase() === requestedSheet.toLowerCase(),
      )
    : parsed.sheetNames;

  if (requestedSheet && !targetSheets.length) throw new RequestedWorksheetNotFoundError(requestedSheet, fileName);
  const locations: CaseLocation[] = [];
  const cases = targetSheets.flatMap((sheetName) => {
    const sheet = processParsedWorksheet(parsed, { sheetName, caseRowsOnly: true });
    const canGenerateIdentity = !sheet.isDefectTrackerLike && Boolean(sheet.mapping.steps && sheet.mapping.expectedResult);
    const rows = sheet.records.filter((row) => canGenerateIdentity || (row.testCaseId && row.title)).map((row) => {
      const channel =
        row.sourceValues.Channel
        ?? row.sourceValues.channel
        ?? undefined;
      const actorRole =
        row.sourceValues["Actor/Role"]
        ?? row.sourceValues["Actor / Role"]
        ?? row.sourceValues.Actor
        ?? row.sourceValues.Role
        ?? undefined;
      return {
        key: row.testCaseId,
        rowNumber: row.sourceRowNumber,
        title: row.title,
        precondition: row.preconditions ?? "",
        testData: row.testData ?? "",
        steps: row.stepsOriginal,
        expected: row.expectedResult,
        sourceFile: fileName,
        sourceSheet: sheetName,
        channel,
        actorRole,
      };
    });
    const entries = prepareWorksheetCases(rows, sheetName, options?.extractCredentials);
    entries.forEach((entry, i) => locations.push({ testCaseId: entry.key, sourceSheet: sheetName, sourceRow: rows[i]!.rowNumber }));
    return entries;
  });
  assertUniqueCaseIds(locations);
  return cases;
}

class RequestedWorksheetNotFoundError extends Error {
  constructor(sheetName: string, fileName: string) {
    super(`Worksheet "${sheetName}" was not found in the sheets eligible for import from ${fileName}.`);
    this.name = "RequestedWorksheetNotFoundError";
  }
}

function prepareCaseWorkbookFallback(
  bytes: ArrayBuffer | Uint8Array,
  fileName: string,
  fileSize: number,
  options: { sheetName?: string; extractCredentials?: boolean },
  requestedSheet: string | null,
  availableSheetsHint: string[] = [],
): PreparedWorkbookImport {
  const parsed = parseWorkbookBuffer(bytes, fileName, fileSize);
  const sheetJsAvailable = parsed.sheetNames;
  if (
    requestedSheet
    && !parsed.sheetNames.some((name) => name.trim().toLowerCase() === requestedSheet.toLowerCase())
  ) {
    throw new RequestedWorksheetNotFoundError(requestedSheet, fileName);
  }

  const fallbackCases = prepareCaseWorkbook(bytes, fileName, fileSize, options);
  if (fallbackCases.length > 0) {
    const rawWb = XLSX.read(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes), { type: "array" });
    const metaSheetName = rawWb.SheetNames.find(
      (name) => name.trim().toLowerCase() === QA_METADATA_SHEET_NAME.toLowerCase(),
    );
    if (metaSheetName) {
      const sheet = rawWb.Sheets[metaSheetName];
      const matrix = sheet
        ? (XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: false, defval: "" }) as unknown[][])
        : [];
      const stringRows = matrix.map((r) => r.map((cell) => String(cell ?? "").trim()));
      const metadata = parseOptionalWorkbookMetadataFromRows(
        stringRows,
        fallbackCases.map((entry) => ({ key: entry.key, version: 1 })),
      );
      if (metadata.errors.length > 0) {
        throw new WorkbookMetadataError(metadata.errors[0]!);
      }
      for (const entry of fallbackCases) {
        const meta = metadata.byCaseKey.get(entry.key.trim().toLowerCase());
        if (!meta) continue;
        entry.content = {
          ...entry.content,
          ...(meta.dependencies ? { dependencies: meta.dependencies } : {}),
          ...(meta.identity ? { identity: meta.identity } : {}),
          ...(meta.mutation ? { mutation: meta.mutation } : {}),
          ...(meta.asyncVerification ? { asyncVerification: meta.asyncVerification } : {}),
          ...(meta.semanticEvaluation ? { semanticEvaluation: meta.semanticEvaluation } : {}),
        };
      }
    }
  }
  const fallbackSheets = Array.from(
    new Set(
      fallbackCases
        .map((item) => item.content.sourceSheet)
        .filter((name): name is string => Boolean(name)),
    ),
  );
  return {
    cases: fallbackCases,
    availableSheets: availableSheetsHint.length
      ? availableSheetsHint
      : sheetJsAvailable.length
        ? sheetJsAvailable
        : fallbackSheets,
    sheetsProcessed: fallbackSheets,
  };
}

/**
 * Parses an Excel workbook using the exact same ExcelJS pipeline header/row
 * logic as Workbook Preview (`apps/worker/src/pipeline/normalize.ts`),
 * preserving worksheet name, source filename, channel, and actor role.
 * Falls back safely to `prepareCaseWorkbook` (SheetJS) if ExcelJS standard
 * headers are absent or ExcelJS encounters a recoverable compatibility error.
 */
export async function prepareCaseWorkbookFromExcel(
  bytes: ArrayBuffer | Uint8Array,
  fileName: string,
  fileSize: number,
  options?: {
    sheetName?: string;
    extractCredentials?: boolean;
    readWorkbookFn?: typeof readWorkbook;
  },
): Promise<PreparedWorkbookImport> {
  const extractCredentials = options?.extractCredentials ?? true;
  const loadWorkbook = options?.readWorkbookFn ?? readWorkbook;
  const buffer = bytes instanceof Uint8Array ? Buffer.from(bytes) : Buffer.from(bytes);
  const requestedSheet =
    options?.sheetName && options.sheetName.trim() && options.sheetName !== "__all__"
      ? options.sheetName.trim()
      : null;

  let availableSheets: string[] = [];
  const locations: CaseLocation[] = [];
  const imported: PreparedImportCase[] = [];
  const sheetsProcessed: string[] = [];
  let excelJsFailure: unknown = null;

  try {
    const workbook = await loadWorkbook(buffer);

    const eligible = executableWorksheets(workbook);
    availableSheets = eligible.map(sheet => sheet.name);
    const targetWorksheets = requestedSheet
      ? eligible.filter(sheet => sheet.name.trim().toLowerCase() === requestedSheet.toLowerCase())
      : eligible;

    if (requestedSheet && targetWorksheets.length === 0) {
      throw new RequestedWorksheetNotFoundError(requestedSheet, fileName);
    }

    for (const worksheet of targetWorksheets) {
      const headerMap = findHeaderMap(worksheet, true);
      if (!headerMap) continue;
      const rows = extractWorksheetCases(worksheet, headerMap, true);
      if (!rows.length) continue;
      sheetsProcessed.push(worksheet.name);

      const entries = prepareWorksheetCases(rows.map(row => ({
        key: row.testCaseId,
        rowNumber: row.sourceRow,
        title: row.testScenario ?? "",
        precondition: row.preCondition ?? "",
        testData: row.testData ?? "",
        steps: row.testSteps ?? "",
        expected: row.expectedOutput ?? "",
        sourceFile: fileName,
        sourceSheet: worksheet.name,
        channel: row.channel,
        actorRole: row.actorRole,
      })), worksheet.name, extractCredentials);
      entries.forEach((entry, i) => locations.push({ testCaseId: entry.key, sourceSheet: worksheet.name, sourceRow: rows[i]!.sourceRow }));
      imported.push(...entries);
    }

    if (imported.length > 0) {
      const metadata = parseOptionalWorkbookMetadata(
        workbook,
        imported.map((entry) => ({ key: entry.key, version: 1 })),
      );
      if (metadata.errors.length > 0) {
        throw new WorkbookMetadataError(metadata.errors[0]!);
      }
      if (metadata.present && metadata.byCaseKey.size > 0) {
        for (const entry of imported) {
          const meta = metadata.byCaseKey.get(entry.key.trim().toLowerCase());
          if (!meta) continue;
          entry.content = {
            ...entry.content,
            ...(meta.dependencies ? { dependencies: meta.dependencies } : {}),
            ...(meta.identity ? { identity: meta.identity } : {}),
            ...(meta.mutation ? { mutation: meta.mutation } : {}),
            ...(meta.asyncVerification ? { asyncVerification: meta.asyncVerification } : {}),
            ...(meta.semanticEvaluation ? { semanticEvaluation: meta.semanticEvaluation } : {}),
          };
        }
      }
    }
  } catch (error) {
    if (
      error instanceof WorkbookIntegrityError
      || error instanceof WorkbookMetadataError
      || error instanceof RequestedWorksheetNotFoundError
    ) {
      throw error;
    }
    excelJsFailure = error;
    console.warn(
      `[qa-case-import] ExcelJS failed for "${fileName}"; attempting SheetJS fallback.`,
      error instanceof Error ? error.message : error,
    );
  }

  if (excelJsFailure || imported.length === 0) {
    try {
      return prepareCaseWorkbookFallback(
        bytes,
        fileName,
        fileSize,
        {
          ...(options?.sheetName ? { sheetName: options.sheetName } : {}),
          extractCredentials,
        },
        requestedSheet,
        availableSheets,
      );
    } catch (fallbackError) {
      if (
        fallbackError instanceof WorkbookIntegrityError
        || fallbackError instanceof WorkbookMetadataError
        || fallbackError instanceof RequestedWorksheetNotFoundError
      ) {
        throw fallbackError;
      }
      if (fallbackError instanceof WorkbookImportError) {
        throw new Error(fallbackError.message, { cause: fallbackError });
      }
      if (excelJsFailure) {
        console.error(
          `[qa-case-import] Both ExcelJS and SheetJS failed for "${fileName}".`,
          { excelJsFailure, fallbackError },
        );
      }
      throw new Error(
        `Unable to read "${fileName}" as a valid Excel workbook. Verify the file is an unencrypted .xlsx workbook with readable worksheets and try again.`,
        { cause: fallbackError },
      );
    }
  }

  assertUniqueCaseIds(locations);
  return {
    cases: imported,
    availableSheets,
    sheetsProcessed,
  };
}
