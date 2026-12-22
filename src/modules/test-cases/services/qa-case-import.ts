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
import { parseWorkbookBuffer, processParsedWorksheet } from "../../workbooks/services/workbook-parser.ts";

const EXCLUDED_SHEET_NAMES = new Set(["faqs", "terms registry"]);

export interface PreparedImportCase {
  key: string;
  needsCredentialReview: boolean;
  extractedCredentials?: ExtractedCredential[];
  content: QaCaseContent;
}

export interface PreparedWorkbookImport {
  cases: PreparedImportCase[];
  availableSheets: string[];
  sheetsProcessed: string[];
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
  options?: { extractCredentials?: boolean },
): {
  needsCredentialReview: boolean;
  extractedCredentials: ExtractedCredential[];
  content: QaCaseContent;
} {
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
          !fields.precondition.trim()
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
        needsCredentialReview
        || !fields.precondition.trim()
        || !fields.steps.trim()
        || !fields.expected.trim(),
    }),
  };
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
 * Ensures uploading a different Excel workbook (or multiple worksheets sharing
 * the same Test Case IDs) never overwrites or collides with cases belonging to
 * another Excel file or manually created cases.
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
    : parsed.sheetNames.filter(
        (name) => !EXCLUDED_SHEET_NAMES.has(name.trim().toLowerCase()),
      );

  return targetSheets.flatMap((sheetName) => {
    const sheet = processParsedWorksheet(parsed, { sheetName });
    return sheet.records.flatMap((row) => {
      if (!row.testCaseId || !row.title) return [];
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
      return [
        {
          key: row.testCaseId,
          ...prepareImportedCase(
            {
              title: row.title,
              precondition: row.preconditions ?? "",
              testData: row.testData ?? "",
              steps: row.stepsOriginal,
              expected: row.expectedResult,
              sourceFile: fileName,
              sourceSheet: sheetName,
              channel,
              actorRole,
            },
            { extractCredentials: options?.extractCredentials },
          ),
        },
      ];
    });
  });
}

/**
 * Parses an Excel workbook using the exact same ExcelJS pipeline header/row
 * logic as Workbook Preview (`apps/worker/src/pipeline/normalize.ts`),
 * preserving worksheet name, source filename, channel, and actor role.
 * Falls back to `prepareCaseWorkbook` if ExcelJS standard headers are absent.
 */
export async function prepareCaseWorkbookFromExcel(
  bytes: ArrayBuffer | Uint8Array,
  fileName: string,
  fileSize: number,
  options?: { sheetName?: string; extractCredentials?: boolean },
): Promise<PreparedWorkbookImport> {
  const extractCredentials = options?.extractCredentials ?? true;
  const buffer = bytes instanceof Uint8Array ? Buffer.from(bytes) : Buffer.from(bytes);
  const requestedSheet =
    options?.sheetName && options.sheetName.trim() && options.sheetName !== "__all__"
      ? options.sheetName.trim()
      : null;

  const workbook = await readWorkbook(buffer);

  const availableSheets = workbook.worksheets
    .map((sheet) => sheet.name)
    .filter((name) => !EXCLUDED_SHEET_NAMES.has(name.trim().toLowerCase()));

  const targetWorksheets = requestedSheet
    ? workbook.worksheets.filter(
        (sheet) => sheet.name.trim().toLowerCase() === requestedSheet.toLowerCase(),
      )
    : workbook.worksheets.filter(
        (sheet) => !EXCLUDED_SHEET_NAMES.has(sheet.name.trim().toLowerCase()),
      );

  if (requestedSheet && targetWorksheets.length === 0) {
    throw new Error(`Worksheet "${requestedSheet}" was not found in ${fileName}.`);
  }

  const imported: PreparedImportCase[] = [];
  const sheetsProcessed: string[] = [];

  for (const worksheet of targetWorksheets) {
    const headerMap = findHeaderMap(worksheet);
    if (!headerMap) continue;
    const rows = extractWorksheetCases(worksheet, headerMap);
    if (!rows.length) continue;
    sheetsProcessed.push(worksheet.name);

    for (const row of rows) {
      const title = (row.testScenario ?? "").trim();
      const key = (row.testCaseId ?? "").trim();
      if (!key || !title) continue;
      imported.push({
        key,
        ...prepareImportedCase(
          {
            title,
            precondition: row.preCondition ?? "",
            testData: row.testData ?? "",
            steps: row.testSteps ?? "",
            expected: row.expectedOutput ?? "",
            sourceFile: fileName,
            sourceSheet: worksheet.name,
            channel: row.channel,
            actorRole: row.actorRole,
          },
          { extractCredentials },
        ),
      });
    }
  }

  if (imported.length === 0) {
    const fallbackCases = prepareCaseWorkbook(bytes, fileName, fileSize, {
      ...options,
      extractCredentials,
    });
    const fallbackSheets = Array.from(
      new Set(
        fallbackCases
          .map((item) => item.content.sourceSheet)
          .filter((name): name is string => Boolean(name)),
      ),
    );
    return {
      cases: fallbackCases,
      availableSheets: availableSheets.length ? availableSheets : fallbackSheets,
      sheetsProcessed: fallbackSheets,
    };
  }

  return {
    cases: imported,
    availableSheets,
    sheetsProcessed,
  };
}
