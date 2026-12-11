"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  AlertCircle,
  Download,
  Eye,
  EyeOff,
  FileSpreadsheet,
  Globe,
  KeyRound,
  Lock,
  Play,
  RotateCcw,
  ShieldCheck,
  Trash2,
  X,
} from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { AutomationProgressModal } from "@/features/upload/automation-progress-modal";
import { ColumnMappingPanel } from "@/features/upload/column-mapping-panel";
import { FileDropzone } from "@/features/upload/file-dropzone";
import { ImportSummaryBar } from "@/features/upload/import-summary-bar";
import { TwoFactorModal } from "@/features/upload/two-factor-modal";
import {
  UploadedFileCard,
  type UploadedFileStatus,
} from "@/features/upload/uploaded-file-card";
import { ValidationPanel } from "@/features/upload/validation-panel";
import { WorkflowScreenshotGallery } from "@/features/upload/workflow-screenshot-gallery";
import {
  ZendeskOAuthConnector,
  type ConnectedZendeskOAuth,
} from "@/features/upload/zendesk-oauth-connector";
import { ZendeskOAuthModal } from "@/features/upload/zendesk-oauth-modal";
import {
  matchingMethods,
  outcomeLabels,
  outcomeStatuses,
  preparationLabels,
  qaRequest,
  type CasePreparation,
  type LibraryCase,
  type QaCaseContent,
  type QaResultCase,
  type QaReviewCase,
} from "@/services/projects/qa-workflow";
import {
  collectVaultTokenIdsFromFields,
  containsSensitiveCredentials,
  credentialReviewMarker,
  formatCredentialsForDisplay,
  formatVaultPlaceholder,
  maskFieldForHiddenEditing,
  restoreHiddenMasksToTokens,
} from "@/services/projects/qa-credentials";
import {
  parseBrowserWorkbookFile,
  processParsedWorksheet,
  WorkbookImportError,
} from "@/services/upload";
import {
  detectWorkbookAuthRequirements,
  detectWorkbookAuthRequirementsFromTexts,
} from "@/services/upload/auth-requirements";
import {
  fetchAutomationChallenge,
  submitAutomationTwoFactorCode,
  workflowScreenshotPreviews,
  type AutomationProgressSnapshot,
  type AutomationTwoFactorChallenge,
} from "@/services/upload/automation-service";
import type {
  CanonicalImportField,
  ColumnMapping,
  ParsedWorkbookResult,
} from "@/types";

const blank: QaCaseContent = {
  title: "",
  precondition: "",
  testData: "",
  steps: "",
  expected: "",
  method: "exact",
  assertionMethods: {},
  draft: false,
};

const fieldClass = "w-full rounded-md border border-input bg-background px-3 py-2 text-sm";
const selectClass = "h-10 rounded-md border border-input bg-background px-3 py-1.5 text-sm";

const textFields = [
  ["precondition", "Preconditions", 4000],
  ["testData", "Test data", 4000],
  ["steps", "Test steps", 12000],
  ["expected", "Expected result", 8000],
] as const;

const MANUAL_FILE_FILTER = "__manual__";

type OutcomeFilterValue =
  | "all"
  | "failed"
  | "failed_any"
  | "passed"
  | "flaky"
  | "not_run"
  | "needs_attention";

type CaseOutcomeMap = Record<string, { status: QaReviewCase["status"]; runId: string | null }>;

interface InlineRunResult {
  runId: string;
  status: "COMPLETED";
  generatedAt: string;
  counts: Record<QaResultCase["status"], number>;
  cases: QaResultCase[];
  workbookUrl: string;
}

function extractOriginsFromTexts(texts: Iterable<string>): string[] {
  const originSet = new Set<string>();
  const urlKeyPattern = /\bURL\s*[:=]\s*(https?:\/\/[^\s"'<>`)\]},;]+)/gi;
  const generalUrlPattern = /https?:\/\/[^\s"'<>`)\]},;]+/gi;

  const addCandidate = (raw: string) => {
    const cleaned = raw.replace(/[.,;:]+$/, "");
    try {
      const parsedUrl = new URL(cleaned);
      if (
        ["http:", "https:"].includes(parsedUrl.protocol)
        && parsedUrl.hostname
        && !parsedUrl.username
        && !parsedUrl.password
      ) {
        originSet.add(parsedUrl.origin);
      }
    } catch {
      // Ignore malformed URL strings.
    }
  };

  for (const text of texts) {
    if (!text || !text.includes("http")) continue;
    for (const match of text.matchAll(urlKeyPattern)) {
      if (match[1]) addCandidate(match[1]);
    }
    for (const match of text.matchAll(generalUrlPattern)) {
      if (match[0]) addCandidate(match[0]);
    }
  }

  return Array.from(originSet);
}

function extractWorkbookOrigins(parsed: ParsedWorkbookResult): string[] {
  const cells: string[] = [];
  for (const sheet of Object.values(parsed.worksheets)) {
    for (const row of sheet.rows) {
      for (const cell of row) {
        if (cell) cells.push(cell);
      }
    }
  }
  return extractOriginsFromTexts(cells);
}

function extractCaseOrigins(cases: LibraryCase[]): string[] {
  const texts: string[] = [];
  for (const item of cases) {
    if (item.retired) continue;
    texts.push(
      item.content.title,
      item.content.precondition,
      item.content.testData,
      item.content.steps,
      item.content.expected,
    );
  }
  return extractOriginsFromTexts(texts);
}

function mergeOriginStrings(existingCsv: string, incoming: string[]): string {
  const existing = existingCsv
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
  const seen = new Set(existing);
  for (const origin of incoming) {
    if (!seen.has(origin)) {
      seen.add(origin);
      existing.push(origin);
    }
  }
  return existing.join(", ");
}

function needsCredentialReview(content: QaCaseContent): boolean {
  return [content.title, content.precondition, content.testData, content.steps, content.expected].some(
    (field) => field.includes(credentialReviewMarker),
  );
}

function getDeleteConfirmationName(item: LibraryCase): string {
  return item.content.title.trim() || item.case_key.trim();
}

function outcomeBadgeVariant(status: QaReviewCase["status"]): "emerald" | "gold" | "muted" {
  if (status === "PASS") return "emerald";
  if (status === "FAIL" || status === "ERROR" || status === "BLOCKED" || status === "FLAKY") {
    return "gold";
  }
  return "muted";
}

function outcomeDisplayLabel(status: QaReviewCase["status"]): string {
  if (status === "NOT_RUN") return "Not run";
  return outcomeLabels[status] ?? status;
}

export function QaCaseLibrary({
  projectId,
  cases,
  canEdit,
  initialCaseId,
  initialOutcomes = {},
}: {
  projectId: string;
  cases: LibraryCase[];
  canEdit: boolean;
  initialCaseId?: string | undefined;
  initialOutcomes?: CaseOutcomeMap;
}) {
  const router = useRouter();
  const path = `/api/projects/${projectId}/qa`;

  // Editable case state & filters
  const [editor, setEditor] = useState<LibraryCase | "new" | null>(() =>
    canEdit ? cases.find((item) => item.id === initialCaseId && !item.retired) ?? null : null,
  );
  const [selected, setSelected] = useState<string[]>([]);
  const [filter, setFilter] = useState("");
  const [fileFilter, setFileFilter] = useState("all");
  const [sheetFilter, setSheetFilter] = useState("all");
  const [outcomeFilter, setOutcomeFilter] = useState<OutcomeFilterValue>("all");
  const [showRetired, setShowRetired] = useState(false);

  // Unified Workbook Upload & Preview state
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [selectedFileMeta, setSelectedFileMeta] = useState<{ name: string; size: number } | null>(null);
  const [parsingPhase, setParsingPhase] = useState<
    "idle" | "reading" | "parsing" | "validating" | "importing"
  >("idle");
  const [readProgress, setReadProgress] = useState<number | null>(null);
  const [parseError, setParseError] = useState<{
    message: string;
    remediation?: string;
    recoverable: boolean;
  } | null>(null);
  const [parsedWorkbook, setParsedWorkbook] = useState<ParsedWorkbookResult | null>(null);
  const [selectedSheetName, setSelectedSheetName] = useState<string>("");
  const [headerRowOverride, setHeaderRowOverride] = useState<number | undefined>(undefined);
  const [mappingOverride, setMappingOverride] = useState<ColumnMapping | undefined>(undefined);

  // Execution, Allowed Origins, and Zendesk OAuth state
  const [allowedOrigins, setAllowedOrigins] = useState(() => extractCaseOrigins(cases).join(", "));
  const [busy, setBusy] = useState(false);
  const [isRunning, setIsRunning] = useState(false);
  const [runningLabel, setRunningLabel] = useState<string | null>(null);
  const [activeInteractionId, setActiveInteractionId] = useState<string | null>(null);
  const [activeProgress, setActiveProgress] = useState<AutomationProgressSnapshot | null>(null);
  const [activeTwoFactorChallenge, setActiveTwoFactorChallenge] =
    useState<AutomationTwoFactorChallenge | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [prepared, setPrepared] = useState<Record<string, CasePreparation>>({});
  const [retirement, setRetirement] = useState<LibraryCase | null>(null);
  const [deletionTarget, setDeletionTarget] = useState<LibraryCase | null>(null);
  const [deleteConfirmText, setDeleteConfirmText] = useState("");

  // Inline execution results & latest per-case outcomes
  const [liveOutcomes, setLiveOutcomes] = useState<CaseOutcomeMap>(initialOutcomes);
  const [inlineRun, setInlineRun] = useState<InlineRunResult | null>(null);

  // Zendesk OAuth state (shared across inline card + modal)
  const [connectedOAuth, setConnectedOAuth] = useState<ConnectedZendeskOAuth | null>(null);
  const [manualOAuthKey, setManualOAuthKey] = useState("");
  const [pendingRunPayload, setPendingRunPayload] = useState<{
    selected?: string[];
    previous?: string;
    label: string;
    matchedSignals: string[];
    detectedSubdomain: string | null;
  } | null>(null);

  // Credential visibility guardrail state (masked with asterisks by default)
  const [revealedCaseIds, setRevealedCaseIds] = useState<Record<string, boolean>>({});
  const [decryptedByToken, setDecryptedByToken] = useState<Record<string, string>>({});
  const [revealingKey, setRevealingKey] = useState<string | null>(null);

  const dropzoneRef = useRef<HTMLDivElement>(null);
  const resultsSection = useRef<HTMLDivElement>(null);

  const revealVaultTokens = useCallback(
    async (tokens: string[], caseId?: string): Promise<Record<string, string>> => {
      const missing = tokens.filter((token) => !Object.prototype.hasOwnProperty.call(decryptedByToken, token));
      if (missing.length === 0) return decryptedByToken;
      const key = caseId ?? "editor";
      setRevealingKey(key);
      setError("");
      try {
        const res = await qaRequest<{
          credentials?: Record<string, { value: string; label: string }>;
        }>(path, {
          action: "reveal_credentials",
          tokens: missing,
          ...(caseId ? { caseId } : {}),
        });
        const merged = { ...decryptedByToken };
        for (const [token, entry] of Object.entries(res.credentials ?? {})) {
          merged[token.toLowerCase()] = entry.value;
        }
        setDecryptedByToken(merged);
        return merged;
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : "Unable to reveal encrypted credentials.");
        throw cause;
      } finally {
        setRevealingKey(null);
      }
    },
    [path, decryptedByToken],
  );

  const handleToggleCasePreviewCredentials = useCallback(
    async (item: LibraryCase) => {
      const currentlyRevealed = Boolean(revealedCaseIds[item.id]);
      if (currentlyRevealed) {
        setRevealedCaseIds((current) => ({ ...current, [item.id]: false }));
        return;
      }
      const tokens = collectVaultTokenIdsFromFields(
        item.content as unknown as Record<string, unknown>,
      );
      if (tokens.length > 0) {
        try {
          await revealVaultTokens(tokens, item.id);
        } catch {
          return;
        }
      }
      setRevealedCaseIds((current) => ({ ...current, [item.id]: true }));
    },
    [revealedCaseIds, revealVaultTokens],
  );

  // Poll live progress & 2FA challenge while a direct QA run is executing
  useEffect(() => {
    if (!isRunning || !activeInteractionId) return;
    let cancelled = false;
    let inFlight = false;

    const poll = async () => {
      if (cancelled || inFlight) return;
      inFlight = true;
      try {
        const result = await fetchAutomationChallenge(activeInteractionId);
        if (!cancelled) {
          setActiveTwoFactorChallenge(result.challenge);
          if (result.progress) setActiveProgress(result.progress);
        }
      } catch {
        // Ignore transient polling failures
      } finally {
        inFlight = false;
      }
    };

    void poll();
    const timer = window.setInterval(() => {
      void poll();
    }, 900);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [isRunning, activeInteractionId]);

  const outcomes = useMemo<CaseOutcomeMap>(
    () => ({ ...initialOutcomes, ...liveOutcomes }),
    [initialOutcomes, liveOutcomes],
  );

  // Distinct Excel files & worksheets in the project library
  const availableSourceFiles = useMemo(() => {
    const files = new Set<string>();
    let hasManual = false;
    for (const item of cases) {
      const sourceFile = item.content.sourceFile?.trim();
      if (sourceFile) files.add(sourceFile);
      else hasManual = true;
    }
    return {
      files: Array.from(files).sort((a, b) => a.localeCompare(b)),
      hasManual,
    };
  }, [cases]);

  const availableWorksheets = useMemo(() => {
    const sheets = new Set<string>();
    for (const item of cases) {
      if (fileFilter !== "all") {
        const itemFile = item.content.sourceFile?.trim() || "";
        if (fileFilter === MANUAL_FILE_FILTER && itemFile) continue;
        if (fileFilter !== MANUAL_FILE_FILTER && itemFile !== fileFilter) continue;
      }
      const sourceSheet = item.content.sourceSheet?.trim();
      if (sourceSheet) sheets.add(sourceSheet);
    }
    return Array.from(sheets).sort((a, b) => a.localeCompare(b));
  }, [cases, fileFilter]);

  const effectiveSheetFilter =
    sheetFilter === "all" || availableWorksheets.includes(sheetFilter) ? sheetFilter : "all";

  const active = useMemo(() => cases.filter((item) => !item.retired), [cases]);
  const retiredCount = cases.length - active.length;

  const prepFor = useCallback(
    (item: LibraryCase) =>
      prepared[item.id]?.version === item.current_version ? prepared[item.id] : undefined,
    [prepared],
  );

  const visible = useMemo(() => {
    const query = filter.trim().toLowerCase();
    return cases.filter((item) => {
      // "Show retired only" shows ONLY retired cases; unchecked shows ONLY active cases.
      if (showRetired ? !item.retired : item.retired) return false;

      if (query) {
        const haystack = `${item.case_key} ${item.content.title} ${item.content.sourceFile ?? ""} ${item.content.sourceSheet ?? ""}`.toLowerCase();
        if (!haystack.includes(query)) return false;
      }

      if (fileFilter !== "all") {
        const itemFile = item.content.sourceFile?.trim() || "";
        if (fileFilter === MANUAL_FILE_FILTER) {
          if (itemFile) return false;
        } else if (itemFile !== fileFilter) {
          return false;
        }
      }

      if (effectiveSheetFilter !== "all") {
        if ((item.content.sourceSheet?.trim() || "") !== effectiveSheetFilter) return false;
      }

      if (outcomeFilter !== "all") {
        const latest = outcomes[item.id]?.status ?? "NOT_RUN";
        const prep = prepFor(item);
        if (outcomeFilter === "failed") {
          if (latest !== "FAIL") return false;
        } else if (outcomeFilter === "failed_any") {
          if (!["FAIL", "ERROR", "BLOCKED", "FLAKY"].includes(latest)) return false;
        } else if (outcomeFilter === "passed") {
          if (latest !== "PASS") return false;
        } else if (outcomeFilter === "flaky") {
          if (latest !== "FLAKY") return false;
        } else if (outcomeFilter === "not_run") {
          if (latest !== "NOT_RUN") return false;
        } else if (outcomeFilter === "needs_attention") {
          const needsAttention =
            item.content.draft
            || (prep && prep.status !== "READY" && prep.status !== "SKIPPED");
          if (!needsAttention) return false;
        }
      }

      return true;
    });
  }, [cases, showRetired, filter, fileFilter, effectiveSheetFilter, outcomeFilter, outcomes, prepFor]);

  const visibleActive = useMemo(() => visible.filter((item) => !item.retired), [visible]);
  const selectedActive = useMemo(
    () => selected.filter((id) => active.some((item) => item.id === id)),
    [selected, active],
  );
  const ready = useMemo(
    () =>
      active.filter((item) => {
        const preparation = prepFor(item);
        return (
          !item.content.draft
          && (!preparation || preparation.status === "READY" || preparation.status === "SKIPPED")
        );
      }),
    [active, prepFor],
  );
  const failedActiveIds = useMemo(
    () =>
      active
        .filter((item) => {
          const st = outcomes[item.id]?.status;
          return st === "FAIL" || st === "ERROR" || st === "BLOCKED";
        })
        .map((item) => item.id),
    [active, outcomes],
  );
  const selectedReady = useMemo(
    () => selected.filter((id) => ready.some((item) => item.id === id)),
    [selected, ready],
  );
  const allVisibleSelected =
    visibleActive.length > 0 && visibleActive.every((item) => selected.includes(item.id));
  const preparationIds = selectedActive.length ? selectedActive : visibleActive.map((item) => item.id);

  const hasActiveFilters =
    Boolean(filter.trim())
    || fileFilter !== "all"
    || effectiveSheetFilter !== "all"
    || outcomeFilter !== "all"
    || showRetired;

  // Workbook preview processing & Zendesk OAuth detection across workbook + saved active cases
  const processingResult = useMemo(() => {
    if (!parsedWorkbook || !selectedSheetName) return null;
    return processParsedWorksheet(parsedWorkbook, {
      sheetName: selectedSheetName,
      headerRowIndexOverride: headerRowOverride,
      mappingOverride,
    });
  }, [parsedWorkbook, selectedSheetName, headerRowOverride, mappingOverride]);

  const activeWorksheet =
    parsedWorkbook && selectedSheetName
      ? parsedWorkbook.worksheets[selectedSheetName] ?? null
      : null;

  const projectAuthRequirements = useMemo(() => {
    const workbookAuth = detectWorkbookAuthRequirements(parsedWorkbook);
    const caseTexts = active.flatMap((item) => [
      item.content.title,
      item.content.precondition,
      item.content.testData,
      item.content.steps,
      item.content.expected,
    ]);
    const casesAuth = detectWorkbookAuthRequirementsFromTexts(caseTexts);
    return {
      requiresZendeskOAuth: workbookAuth.requiresZendeskOAuth || casesAuth.requiresZendeskOAuth,
      zendeskSubdomain: workbookAuth.zendeskSubdomain ?? casesAuth.zendeskSubdomain,
      matchedSignals: Array.from(
        new Set([...workbookAuth.matchedSignals, ...casesAuth.matchedSignals]),
      ),
    };
  }, [parsedWorkbook, active]);

  const isLocalParsing = parsingPhase !== "idle";
  const isBusy = busy || isRunning || isLocalParsing;
  const isXlsxFile = Boolean(selectedFile?.name.toLocaleLowerCase().endsWith(".xlsx"));
  const needsAutomaticMappingFix = Boolean(processingResult?.needsMappingConfirmation);

  const resetWorkbookPreview = useCallback(() => {
    setSelectedFile(null);
    setSelectedFileMeta(null);
    setParsingPhase("idle");
    setReadProgress(null);
    setParseError(null);
    setParsedWorkbook(null);
    setSelectedSheetName("");
    setHeaderRowOverride(undefined);
    setMappingOverride(undefined);
  }, []);

  const submit = useCallback(
    async (body: Record<string, unknown> | FormData, notice: string) => {
      setBusy(true);
      setMessage("");
      setError("");
      try {
        const response = await qaRequest<{
          data?: string | number;
          deleted?: boolean;
          credentialReviewCount?: number;
          vaultedCredentialCount?: number;
          sourceFile?: string;
          sheetsProcessed?: string[];
          separatedCount?: number;
          otherFilesDetected?: string[];
          preparation?: CasePreparation[];
        }>(path, body);

        if (response.preparation) {
          setPrepared((current) => ({
            ...current,
            ...Object.fromEntries(response.preparation!.map((item) => [item.id, item])),
          }));
          const passed = response.preparation.filter((item) => item.status === "READY").length;
          const skipped = response.preparation.filter((item) => item.status === "SKIPPED").length;
          setMessage(
            `${passed} ready for execution, ${response.preparation.length - passed - skipped} need attention, ${skipped} configured to skip.`,
          );
          return;
        }

        if (response.deleted && typeof response.data === "string") {
          setSelected((current) => current.filter((id) => id !== response.data));
          setDeletionTarget(null);
          setDeleteConfirmText("");
          setMessage("Test case permanently deleted.");
          router.refresh();
          return;
        }

        if (typeof response.data === "number") {
          const sheetsNote = response.sheetsProcessed?.length
            ? ` (${response.sheetsProcessed.join(", ")})`
            : "";
          const separatedNote =
            response.separatedCount && response.separatedCount > 0
              ? ` Separated ${response.separatedCount} colliding case ID${response.separatedCount === 1 ? "" : "s"} from existing files.`
              : response.otherFilesDetected?.length
                ? ` Kept separate from existing workbooks (${response.otherFilesDetected.join(", ")}).`
                : "";
          const vaultNotice =
            (response.vaultedCredentialCount ?? 0) > 0
              ? ` Encrypted ${response.vaultedCredentialCount} credential${response.vaultedCredentialCount === 1 ? "" : "s"} in separate vault.`
              : "";
          const reviewNotice =
            (response.credentialReviewCount ?? 0) > 0
              ? ` ${response.credentialReviewCount} saved as drafts with suspected credentials removed.`
              : "";
          setMessage(
            `${response.data} ${response.data === 1 ? "case" : "cases"} loaded from ${response.sourceFile ?? "workbook"}${sheetsNote} — ready to edit, filter, retire, or run below.${separatedNote}${vaultNotice}${reviewNotice}`,
          );
          if (response.sourceFile) {
            setFileFilter(response.sourceFile);
            setSheetFilter(
              response.sheetsProcessed && response.sheetsProcessed.length === 1
                ? (response.sheetsProcessed[0] ?? "all")
                : "all",
            );
            setShowRetired(false);
          }
          router.refresh();
          return;
        }

        const savedVaultNotice =
          (response.vaultedCredentialCount ?? 0) > 0
            ? ` ${response.vaultedCredentialCount} credential${response.vaultedCredentialCount === 1 ? "" : "s"} extracted & encrypted in vault.`
            : "";
        setMessage(`${notice}${savedVaultNotice}`);
        setEditor(null);
        setRetirement(null);
        router.refresh();
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : "Unable to update the case library.");
      } finally {
        setBusy(false);
      }
    },
    [path, router],
  );

  const importWorkbookFile = useCallback(
    async (file: File, sheetName?: string) => {
      const formData = new FormData();
      formData.set("workbook", file);
      if (sheetName) {
        formData.set("sheetName", sheetName);
      }
      await submit(formData, "Workbook cases loaded.");
    },
    [submit],
  );

  const handleWorkbookSelected = useCallback(
    async (file: File) => {
      setSelectedFile(file);
      setSelectedFileMeta({ name: file.name, size: file.size });
      setParseError(null);
      setError("");
      setMessage("");
      setParsedWorkbook(null);
      setSelectedSheetName("");
      setHeaderRowOverride(undefined);
      setMappingOverride(undefined);
      setReadProgress(0);
      setParsingPhase("reading");

      try {
        const parsed = await parseBrowserWorkbookFile(file, {
          onReadProgress: (percent) => setReadProgress(percent),
          onStageChange: (stage) => setParsingPhase(stage),
        });

        setParsingPhase("validating");
        processParsedWorksheet(parsed, { sheetName: parsed.selectedSheetName });
        setParsedWorkbook(parsed);
        setSelectedSheetName(parsed.selectedSheetName);

        const detectedOrigins = extractWorkbookOrigins(parsed);
        if (detectedOrigins.length > 0) {
          setAllowedOrigins((current) => mergeOriginStrings(current, detectedOrigins));
        }

        if (canEdit && file.name.toLocaleLowerCase().endsWith(".xlsx")) {
          setParsingPhase("importing");
          await importWorkbookFile(file);
        }
      } catch (err) {
        if (err instanceof WorkbookImportError) {
          const nonRecoverableCodes = new Set([
            "UNSUPPORTED_EXTENSION",
            "EMPTY_FILE",
            "FILE_TOO_LARGE",
            "BINARY_AS_CSV",
            "MALFORMED_XLSX",
            "MALFORMED_XLS",
          ]);
          setParseError({
            message: err.message,
            remediation: err.remediation,
            recoverable: !nonRecoverableCodes.has(err.code),
          });
        } else {
          setParseError({
            message: "The selected file could not be read as a valid Excel or CSV workbook.",
            remediation: "Verify the file is not corrupted or password-protected and try again.",
            recoverable: true,
          });
        }
      } finally {
        setParsingPhase("idle");
        setReadProgress(null);
      }
    },
    [canEdit, importWorkbookFile],
  );

  const handleSelectPreviewSheet = useCallback(
    (sheetName: string) => {
      if (!parsedWorkbook) return;
      setSelectedSheetName(sheetName);
      setHeaderRowOverride(undefined);
      setMappingOverride(undefined);
      // Keep the editable table below synchronized with the selected worksheet if present.
      if (availableWorksheets.includes(sheetName)) {
        setSheetFilter(sheetName);
      }
    },
    [parsedWorkbook, availableWorksheets],
  );

  const handleChangeHeaderRow = useCallback((rowIndex: number) => {
    setHeaderRowOverride(rowIndex);
    setMappingOverride(undefined);
  }, []);

  const handleChangeMapping = useCallback(
    (field: CanonicalImportField, column: string | null) => {
      if (!processingResult) return;
      setMappingOverride({
        ...processingResult.mapping,
        [field]: column,
      });
    },
    [processingResult],
  );

  const handleResetAutoMapping = useCallback(() => {
    setHeaderRowOverride(undefined);
    setMappingOverride(undefined);
  }, []);

  const handleReplaceFileAction = useCallback(() => {
    resetWorkbookPreview();
    dropzoneRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [resetWorkbookPreview]);

  const executeRunDirect = useCallback(
    async (
      payload: { selected?: string[]; previous?: string; label: string },
      oauthOverrides?: { oauthKey?: string; oauthSessionId?: string },
    ) => {
      const interactionId = crypto.randomUUID();
      const effectiveKey = (oauthOverrides?.oauthKey ?? manualOAuthKey).trim();
      const effectiveSession = (oauthOverrides?.oauthSessionId ?? connectedOAuth?.sessionId ?? "").trim();

      setBusy(true);
      setIsRunning(true);
      setRunningLabel(payload.label);
      setActiveInteractionId(interactionId);
      setActiveProgress(null);
      setActiveTwoFactorChallenge(null);
      setError("");
      setMessage("");

      try {
        const response = await qaRequest<{ data: string; run?: InlineRunResult }>(path, {
          action: "run",
          ...(payload.selected ? { selected: payload.selected } : {}),
          ...(payload.previous ? { previous: payload.previous } : {}),
          interactionId,
          ...(allowedOrigins.trim() ? { allowedOrigins: allowedOrigins.trim() } : {}),
          ...(effectiveKey ? { zendeskOAuthKey: effectiveKey } : {}),
          ...(!effectiveKey && effectiveSession ? { zendeskOAuthSessionId: effectiveSession } : {}),
        });

        if (response.run) {
          setInlineRun(response.run);
          setLiveOutcomes((current) => {
            const next = { ...current };
            for (const row of response.run!.cases) {
              next[row.caseId] = { status: row.status, runId: response.run!.runId };
            }
            return next;
          });
          const c = response.run.counts;
          setMessage(
            `Test run completed: ${c.PASS ?? 0} passed · ${c.FAIL ?? 0} failed · ${c.FLAKY ?? 0} flaky · ${(c.ERROR ?? 0) + (c.BLOCKED ?? 0)} error/blocked.`,
          );
          router.refresh();
          window.setTimeout(() => {
            resultsSection.current?.scrollIntoView({ behavior: "smooth", block: "start" });
          }, 100);
        }
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : "Test execution failed.");
      } finally {
        setIsRunning(false);
        setBusy(false);
        setRunningLabel(null);
        setActiveInteractionId(null);
        setActiveProgress(null);
        setActiveTwoFactorChallenge(null);
      }
    },
    [path, allowedOrigins, manualOAuthKey, connectedOAuth, router],
  );

  function startRun(payload: { selected?: string[]; previous?: string; label: string }) {
    if (isBusy) return;
    const targetCases = payload.selected
      ? cases.filter((item) => payload.selected!.includes(item.id))
      : active;
    const texts = targetCases.flatMap((item) => [
      item.content.title,
      item.content.precondition,
      item.content.testData,
      item.content.steps,
      item.content.expected,
    ]);
    const authReq = detectWorkbookAuthRequirementsFromTexts(texts);
    if (authReq.requiresZendeskOAuth && !connectedOAuth && !manualOAuthKey.trim()) {
      setPendingRunPayload({
        ...payload,
        matchedSignals: authReq.matchedSignals,
        detectedSubdomain: authReq.zendeskSubdomain,
      });
      return;
    }
    void executeRunDirect(payload);
  }

  const handleSubmitTwoFactorCode = useCallback(
    async (challengeId: string, code: string) => {
      if (!activeInteractionId) return;
      await submitAutomationTwoFactorCode(activeInteractionId, { challengeId, code });
      setActiveTwoFactorChallenge(null);
    },
    [activeInteractionId],
  );

  const handleCancelTwoFactorChallenge = useCallback(
    async (challengeId: string) => {
      if (!activeInteractionId) return;
      await submitAutomationTwoFactorCode(activeInteractionId, { challengeId, cancel: true });
      setActiveTwoFactorChallenge(null);
    },
    [activeInteractionId],
  );

  let fileCardStatus: UploadedFileStatus = "selected";
  let fileCardDetail = "Waiting to open file";
  if (parsingPhase === "reading") {
    fileCardStatus = "reading";
    fileCardDetail = "Reading file bytes in your browser";
  } else if (parsingPhase === "parsing") {
    fileCardStatus = "parsing";
    fileCardDetail = "Opening workbook and detecting worksheets & columns";
  } else if (parsingPhase === "validating") {
    fileCardStatus = "validating";
    fileCardDetail = "Normalizing rows and checking readiness";
  } else if (parsingPhase === "importing") {
    fileCardStatus = "validating";
    fileCardDetail = "Saving workbook cases into your project library for live editing";
  } else if (parseError) {
    fileCardStatus = "failed";
    fileCardDetail = parseError.message;
  } else if (processingResult) {
    const { summary } = processingResult;
    const issueTotal = summary.errorCount + summary.warningCount;
    const hasAttentionItems =
      issueTotal > 0
      || processingResult.needsMappingConfirmation
      || summary.incompleteCount > 0
      || summary.invalidCount > 0;

    if (hasAttentionItems) {
      fileCardStatus = "needs_attention";
      fileCardDetail = `${summary.totalDataRecords} record${summary.totalDataRecords === 1 ? "" : "s"} parsed · ${summary.readyForReviewCount} ready · ${issueTotal} issue${issueTotal === 1 ? "" : "s"}`;
    } else {
      fileCardStatus = "ready";
      fileCardDetail = `${summary.totalDataRecords} test case${summary.totalDataRecords === 1 ? "" : "s"} loaded and editable below`;
    }
  }

  const expectedDeleteName = deletionTarget ? getDeleteConfirmationName(deletionTarget) : "";
  const deleteMatches = deletionTarget !== null && deleteConfirmText.trim() === expectedDeleteName;

  return (
    <div className="space-y-6">
      {/* Unified Workbook Upload Dropzone & Live Summary */}
      {canEdit && (
        <div className="space-y-4">
          <div ref={dropzoneRef}>
            <FileDropzone
              selectedFileName={selectedFileMeta?.name ?? null}
              hasError={parseError !== null}
              isParsing={isBusy}
              onFileSelected={(file) => void handleWorkbookSelected(file)}
            />
          </div>

          <div className="sr-only" aria-live="polite" aria-atomic="true">
            {selectedFileMeta
              ? `${selectedFileMeta.name}: ${fileCardDetail}`
              : "No workbook selected."}
          </div>

          {selectedFileMeta && (isLocalParsing || parseError || !parsedWorkbook) ? (
            <UploadedFileCard
              fileName={selectedFileMeta.name}
              fileSize={selectedFileMeta.size}
              status={fileCardStatus}
              readProgress={readProgress}
              statusDetail={fileCardDetail}
              canRetry={Boolean(parseError?.recoverable && selectedFile)}
              onRetry={
                selectedFile ? () => void handleWorkbookSelected(selectedFile) : undefined
              }
              onRemove={resetWorkbookPreview}
            />
          ) : null}

          {parseError ? (
            <Alert variant="destructive">
              <AlertCircle className="h-4 w-4" aria-hidden="true" />
              <AlertTitle>Unable to Open File</AlertTitle>
              <AlertDescription className="space-y-1">
                <p>{parseError.message}</p>
                {parseError.remediation ? (
                  <p className="text-xs opacity-90">{parseError.remediation}</p>
                ) : null}
              </AlertDescription>
            </Alert>
          ) : null}

          {parsedWorkbook && processingResult && activeWorksheet && selectedFileMeta ? (
            <div className="space-y-4">
              <ImportSummaryBar
                fileName={selectedFileMeta.name}
                fileSize={selectedFileMeta.size}
                parsed={parsedWorkbook}
                result={processingResult}
                onSelectSheet={handleSelectPreviewSheet}
                onReplaceFile={handleReplaceFileAction}
              />

              {!isXlsxFile ? (
                <Alert variant="warning">
                  <AlertCircle className="h-4 w-4" aria-hidden="true" />
                  <AlertTitle>Excel (.xlsx) Required to Save &amp; Edit in Project</AlertTitle>
                  <AlertDescription>
                    This file was previewed in-browser, but saving editable cases and running
                    browser automation requires an <code>.xlsx</code> workbook.
                  </AlertDescription>
                </Alert>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/15 px-3.5 py-2.5 text-xs text-muted-foreground">
                  <span className="flex items-center gap-1.5">
                    <FileSpreadsheet className="h-3.5 w-3.5 text-[var(--gold-primary)]" aria-hidden="true" />
                    Workbook cases are saved directly into this project — edit, filter, retire, prepare, or run them below.
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    {parsedWorkbook.sheetNames.length > 1 && selectedFile && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={isBusy}
                        onClick={() => void importWorkbookFile(selectedFile, selectedSheetName)}
                      >
                        Re-import &ldquo;{selectedSheetName}&rdquo; Only
                      </Button>
                    )}
                    {selectedFile && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={isBusy}
                        onClick={() => void importWorkbookFile(selectedFile)}
                      >
                        Re-import All Sheets
                      </Button>
                    )}
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      disabled={isBusy}
                      onClick={resetWorkbookPreview}
                    >
                      <X className="h-3.5 w-3.5" aria-hidden="true" />
                      Dismiss Summary
                    </Button>
                  </div>
                </div>
              )}

              {needsAutomaticMappingFix ? (
                <div className="space-y-3">
                  <Alert variant="warning">
                    <AlertCircle className="h-4 w-4" aria-hidden="true" />
                    <AlertTitle>Column Confirmation Needed</AlertTitle>
                    <AlertDescription>
                      Some required columns (Test Case Title, Test Steps, or Expected Result) could
                      not be matched automatically. Review the column mapping below.
                    </AlertDescription>
                  </Alert>
                  <ColumnMappingPanel
                    worksheet={activeWorksheet}
                    result={processingResult}
                    onChangeHeaderRow={handleChangeHeaderRow}
                    onChangeMapping={handleChangeMapping}
                    onResetAutoMapping={handleResetAutoMapping}
                  />
                </div>
              ) : null}

              <ValidationPanel issues={processingResult.allIssues} />
            </div>
          ) : null}
        </div>
      )}

      {/* Feedback Alerts */}
      {message && (
        <p role="status" className="text-sm font-medium text-emerald-400">
          {message}
        </p>
      )}
      {error && (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" aria-hidden="true" />
          <AlertTitle>Action Could Not Be Completed</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {active.some((item) => item.content.draft && needsCredentialReview(item.content)) && (
        <Alert variant="warning">
          <AlertCircle className="h-4 w-4" aria-hidden="true" />
          <AlertTitle>Legacy Credential-Review Drafts Detected</AlertTitle>
          <AlertDescription>
            {active.filter((item) => item.content.draft && needsCredentialReview(item.content)).length}{" "}
            case(s) were saved as drafts from an earlier import with{" "}
            <code>{credentialReviewMarker}</code>. Re-upload the Excel workbook above to
            automatically extract and encrypt their credentials into the separate vault and mark
            them ready (make sure migration <code>20261211000001_qa_case_credentials.sql</code> is
            applied in Supabase), or click <strong>Edit</strong> on a case to replace the marked
            fields.
          </AlertDescription>
        </Alert>
      )}

      {/* Primary Actions Bar */}
      {canEdit && (
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => setEditor("new")} disabled={isBusy}>
            New Custom Test Case
          </Button>
          <Button
            variant="outline"
            disabled={isBusy || !preparationIds.length}
            onClick={() => void submit({ action: "prepare", selected: preparationIds }, "")}
          >
            Prepare Test Cases{selectedActive.length ? ` (${selectedActive.length})` : ""}
          </Button>
          <Button
            variant="outline"
            disabled={isBusy || !ready.length}
            onClick={() =>
              startRun({
                selected: ready.map((item) => item.id),
                label: `All ready cases (${ready.length})`,
              })
            }
          >
            <Play className="h-3.5 w-3.5" aria-hidden="true" />
            Run All Ready Cases ({ready.length})
          </Button>
          <Button
            variant="outline"
            disabled={isBusy || !selectedReady.length}
            onClick={() =>
              startRun({
                selected: selectedReady,
                label: `Selected cases (${selectedReady.length})`,
              })
            }
          >
            <Play className="h-3.5 w-3.5" aria-hidden="true" />
            Run Selected ({selectedReady.length})
          </Button>
          {failedActiveIds.length > 0 && (
            <Button
              variant="outline"
              disabled={isBusy}
              onClick={() => {
                setShowRetired(false);
                setOutcomeFilter("failed_any");
                setSelected(failedActiveIds);
              }}
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              Select Failed ({failedActiveIds.length})
            </Button>
          )}
        </div>
      )}

      {/* Inline Test Run Results (runs directly here without navigating away) */}
      {inlineRun && (
        <div ref={resultsSection} className="scroll-mt-24">
          <InlineRunResultsPanel
            projectId={projectId}
            run={inlineRun}
            casesById={new Map(cases.map((c) => [c.id, c]))}
            decryptedByToken={decryptedByToken}
            onRevealTokens={revealVaultTokens}
            canEdit={canEdit}
            busy={isBusy}
            onRerunFailed={() =>
              startRun({
                previous: inlineRun.runId,
                label: `Rerun failed (${inlineRun.counts.FAIL ?? 0})`,
              })
            }
            onDismiss={() => setInlineRun(null)}
          />
        </div>
      )}

      {/* Uploaded Workbooks Quick Switcher (keeps multiple Excel files clearly separated) */}
      {availableSourceFiles.files.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="font-medium text-muted-foreground">Workbooks in project:</span>
          <Button
            type="button"
            size="sm"
            variant={fileFilter === "all" ? "secondary" : "outline"}
            className="h-7 px-2.5 text-xs"
            onClick={() => {
              setFileFilter("all");
              setSheetFilter("all");
            }}
          >
            All ({cases.length})
          </Button>
          {availableSourceFiles.files.map((fileName) => {
            const count = cases.filter((c) => (c.content.sourceFile?.trim() || "") === fileName).length;
            return (
              <Button
                key={fileName}
                type="button"
                size="sm"
                variant={fileFilter === fileName ? "secondary" : "outline"}
                className="h-7 px-2.5 text-xs"
                onClick={() => {
                  setFileFilter(fileName);
                  setSheetFilter("all");
                }}
              >
                <FileSpreadsheet className="h-3 w-3" aria-hidden="true" />
                {fileName} ({count})
              </Button>
            );
          })}
          {availableSourceFiles.hasManual && (
            <Button
              type="button"
              size="sm"
              variant={fileFilter === MANUAL_FILE_FILTER ? "secondary" : "outline"}
              className="h-7 px-2.5 text-xs"
              onClick={() => {
                setFileFilter(MANUAL_FILE_FILTER);
                setSheetFilter("all");
              }}
            >
              Custom Cases ({cases.filter((c) => !c.content.sourceFile?.trim()).length})
            </Button>
          )}
        </div>
      )}

      {/* Filter Bar: Search, Excel File, Worksheet, Outcome/Failed, Show Retired Only */}
      <div className="flex flex-wrap items-center gap-3 rounded-lg border bg-muted/15 p-3">
        <Input
          className="min-w-[200px] max-w-xs flex-1"
          aria-label="Search test cases"
          placeholder="Search by case ID, title, file, or sheet"
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
        />

        {(availableSourceFiles.files.length > 0 || availableSourceFiles.hasManual) && (
          <select
            aria-label="Filter by Excel workbook"
            className={selectClass}
            value={fileFilter}
            onChange={(event) => {
              setFileFilter(event.target.value);
              setSheetFilter("all");
            }}
          >
            <option value="all">All Excel files</option>
            {availableSourceFiles.files.map((fileName) => (
              <option key={fileName} value={fileName}>
                {fileName}
              </option>
            ))}
            {availableSourceFiles.hasManual && (
              <option value={MANUAL_FILE_FILTER}>Manual / Custom cases</option>
            )}
          </select>
        )}

        {availableWorksheets.length > 0 && (
          <select
            aria-label="Filter by worksheet"
            className={selectClass}
            value={effectiveSheetFilter}
            onChange={(event) => setSheetFilter(event.target.value)}
          >
            <option value="all">All worksheets</option>
            {availableWorksheets.map((sheetName) => (
              <option key={sheetName} value={sheetName}>
                {sheetName}
              </option>
            ))}
          </select>
        )}

        <select
          aria-label="Filter by status or outcome"
          className={selectClass}
          value={outcomeFilter}
          onChange={(event) => setOutcomeFilter(event.target.value as OutcomeFilterValue)}
        >
          <option value="all">All statuses</option>
          <option value="failed">Failed only</option>
          <option value="failed_any">Failed / Error / Blocked / Flaky</option>
          <option value="passed">Passed</option>
          <option value="flaky">Flaky</option>
          <option value="not_run">Not run yet</option>
          <option value="needs_attention">Draft / Needs attention</option>
        </select>

        <label className="flex cursor-pointer items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={showRetired}
            onChange={(event) => setShowRetired(event.target.checked)}
          />
          Show retired only ({retiredCount})
        </label>

        {hasActiveFilters && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => {
              setFilter("");
              setFileFilter("all");
              setSheetFilter("all");
              setOutcomeFilter("all");
              setShowRetired(false);
            }}
          >
            Clear filters
          </Button>
        )}
      </div>

      {/* Unified Editable Workbook Preview & Test Cases Table */}
      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full text-left text-sm">
          <thead className="border-b bg-muted/30">
            <tr>
              {canEdit && (
                <th className="p-3" scope="col">
                  <input
                    type="checkbox"
                    aria-label="Select all visible cases"
                    disabled={!visibleActive.length || isBusy}
                    checked={allVisibleSelected}
                    onChange={(event) => {
                      const checked = event.currentTarget.checked;
                      const ids = new Set(visibleActive.map((item) => item.id));
                      setSelected((current) =>
                        checked
                          ? [...new Set([...current, ...ids])]
                          : current.filter((id) => !ids.has(id)),
                      );
                    }}
                  />{" "}
                  Select
                </th>
              )}
              <th className="p-3" scope="col">Case</th>
              <th className="p-3" scope="col">Version</th>
              <th className="p-3" scope="col">Status &amp; Last Run</th>
              <th className="p-3" scope="col">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {visible.map((item) => {
              const preparation = prepFor(item);
              const latest = outcomes[item.id];
              const caseTokens = collectVaultTokenIdsFromFields(
                item.content as unknown as Record<string, unknown>,
              );
              const hasSensitiveFields =
                caseTokens.length > 0
                || [
                  item.content.title,
                  item.content.precondition,
                  item.content.testData,
                  item.content.steps,
                  item.content.expected,
                ].some((value) => containsSensitiveCredentials(value));
              const isCaseRevealed = Boolean(revealedCaseIds[item.id]);
              const displayField = (value: string) =>
                formatCredentialsForDisplay(value, {
                  revealed: isCaseRevealed,
                  decryptedByToken,
                });
              return (
                <tr key={item.id}>
                  {canEdit && (
                    <td className="p-3 align-top">
                      <input
                        type="checkbox"
                        aria-label={`Select ${item.case_key}`}
                        disabled={item.retired || isBusy}
                        checked={selectedActive.includes(item.id)}
                        onChange={(event) => {
                          const checked = event.currentTarget.checked;
                          setSelected((current) =>
                            checked
                              ? [...current.filter((id) => id !== item.id), item.id]
                              : current.filter((id) => id !== item.id),
                          );
                        }}
                      />
                    </td>
                  )}
                  <td className="p-3 align-top">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">{item.case_key}</span>
                      <span>{displayField(item.content.title)}</span>
                    </div>
                    {(item.content.sourceFile || item.content.sourceSheet || caseTokens.length > 0) && (
                      <div className="mt-1 flex flex-wrap gap-1.5 text-[11px] text-muted-foreground">
                        {item.content.sourceFile && (
                          <Badge variant="muted" className="text-[11px] font-normal">
                            File: {item.content.sourceFile}
                          </Badge>
                        )}
                        {item.content.sourceSheet && (
                          <Badge variant="muted" className="text-[11px] font-normal">
                            Sheet: {item.content.sourceSheet}
                          </Badge>
                        )}
                        {caseTokens.length > 0 && (
                          <Badge variant="muted" className="inline-flex items-center gap-1 text-[11px] font-normal">
                            <Lock className="h-3 w-3 text-[var(--gold-primary)]" aria-hidden="true" />
                            {caseTokens.length} encrypted {caseTokens.length === 1 ? "credential" : "credentials"}
                          </Badge>
                        )}
                      </div>
                    )}
                    <details className="mt-1.5 text-muted-foreground">
                      <summary className="cursor-pointer">Preview details</summary>
                      <div className="mt-1.5 space-y-1.5 text-xs">
                        {hasSensitiveFields && (
                          <div className="flex flex-wrap items-center justify-between gap-2 rounded border bg-muted/20 px-2.5 py-1.5">
                            <span className="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground">
                              <ShieldCheck className="h-3.5 w-3.5 text-[var(--gold-primary)]" aria-hidden="true" />
                              {isCaseRevealed
                                ? "Credentials visible — hide before sharing screen."
                                : "Credentials masked with asterisks for security."}
                            </span>
                            {canEdit && (
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                className="h-6 px-2 text-[11px]"
                                disabled={revealingKey === item.id}
                                onClick={() => void handleToggleCasePreviewCredentials(item)}
                              >
                                {isCaseRevealed ? (
                                  <>
                                    <EyeOff className="h-3 w-3" aria-hidden="true" />
                                    Hide credentials
                                  </>
                                ) : (
                                  <>
                                    <Eye className="h-3 w-3" aria-hidden="true" />
                                    {revealingKey === item.id ? "Loading…" : "Show credentials"}
                                  </>
                                )}
                              </Button>
                            )}
                          </div>
                        )}
                        {item.content.precondition && (
                          <div>
                            <span className="font-medium text-foreground">Preconditions: </span>
                            <span className="whitespace-pre-wrap">{displayField(item.content.precondition)}</span>
                          </div>
                        )}
                        {item.content.testData && (
                          <div>
                            <span className="font-medium text-foreground">Test data: </span>
                            <span className="whitespace-pre-wrap">{displayField(item.content.testData)}</span>
                          </div>
                        )}
                        <div>
                          <span className="font-medium text-foreground">Steps: </span>
                          <span className="whitespace-pre-wrap">
                            {item.content.steps ? displayField(item.content.steps) : "Steps are missing."}
                          </span>
                        </div>
                        <div>
                          <span className="font-medium text-foreground">Expected result: </span>
                          <span className="whitespace-pre-wrap">
                            {item.content.expected ? displayField(item.content.expected) : "Expected result is missing."}
                          </span>
                        </div>
                      </div>
                    </details>
                  </td>
                  <td className="p-3 align-top">{item.current_version}</td>
                  <td className="p-3 align-top">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge
                        variant={
                          !item.retired
                          && (preparation?.status === "READY"
                            || (!preparation && !item.content.draft && !item.content.skipReason))
                            ? "emerald"
                            : "muted"
                        }
                      >
                        {item.retired
                          ? "Retired"
                          : preparation
                            ? preparationLabels[preparation.status]
                            : item.content.draft
                              ? needsCredentialReview(item.content)
                                ? "Draft · Credential review"
                                : "Draft"
                              : item.content.skipReason
                                ? "Skip configured"
                                : "Ready for preparation"}
                      </Badge>
                      {!item.retired && latest && (
                        <Badge variant={outcomeBadgeVariant(latest.status)}>
                          {outcomeDisplayLabel(latest.status)}
                        </Badge>
                      )}
                    </div>
                    {preparation && !item.retired && (
                      <div className="mt-2">
                        <PreparationDetails preparation={preparation} />
                      </div>
                    )}
                  </td>
                  <td className="p-3 align-top">
                    <div className="flex flex-wrap gap-2">
                      <Button asChild size="sm" variant="ghost">
                        <Link href={`/projects/${projectId}/cases/${item.id}`}>Version History</Link>
                      </Button>
                      {canEdit && !item.retired && (
                        <>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => setEditor(item)}
                            disabled={isBusy}
                          >
                            {preparation && preparation.status !== "READY" && preparation.status !== "SKIPPED"
                              ? "Edit Instructions"
                              : "Edit"}
                          </Button>
                          {ready.includes(item) && (
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={isBusy}
                              onClick={() =>
                                startRun({
                                  selected: [item.id],
                                  label: `${item.case_key} — ${item.content.title}`,
                                })
                              }
                            >
                              {latest && (latest.status === "FAIL" || latest.status === "ERROR" || latest.status === "BLOCKED")
                                ? "Rerun Case"
                                : item.current_version > 1
                                  ? "Run Updated Case"
                                  : "Run Case"}
                            </Button>
                          )}
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={isBusy}
                            onClick={() => {
                              setError("");
                              setRetirement(item);
                            }}
                          >
                            Retire
                          </Button>
                        </>
                      )}
                      {canEdit && item.retired && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={isBusy}
                          onClick={() => void submit({ action: "restore", id: item.id }, "Case restored.")}
                        >
                          Unretire
                        </Button>
                      )}
                      {canEdit && (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="text-red-400 hover:text-red-300"
                          disabled={isBusy}
                          onClick={() => {
                            setError("");
                            setDeleteConfirmText("");
                            setDeletionTarget(item);
                          }}
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          Delete
                        </Button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
            {!visible.length && (
              <tr>
                <td className="p-5 text-muted-foreground" colSpan={canEdit ? 5 : 4}>
                  {showRetired
                    ? "No retired cases match this filter."
                    : cases.length === 0
                      ? "Upload an Excel workbook above or create a custom test case to get started."
                      : "No active cases match this filter."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Zendesk OAuth Configuration Card (auto-detected from uploaded workbook or project cases) */}
      {canEdit && (projectAuthRequirements.requiresZendeskOAuth || connectedOAuth || manualOAuthKey.trim()) ? (
        <Card>
          <CardContent className="space-y-3 p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
                <KeyRound className="h-4 w-4 text-[var(--gold-primary)]" aria-hidden="true" />
                Zendesk OAuth
              </div>
              <Badge variant={connectedOAuth ? "emerald" : "gold"}>
                {connectedOAuth ? "Connected" : "Detected in test cases"}
              </Badge>
            </div>
            <ZendeskOAuthConnector
              idPrefix="zendesk-oauth-inline"
              detectedSubdomain={projectAuthRequirements.zendeskSubdomain}
              connectedSession={connectedOAuth}
              manualKey={manualOAuthKey}
              disabled={isRunning}
              onConnected={(session) => {
                setConnectedOAuth(session);
                setManualOAuthKey("");
              }}
              onDisconnected={() => setConnectedOAuth(null)}
              onChangeManualKey={(next) => {
                setManualOAuthKey(next);
                if (next.trim()) setConnectedOAuth(null);
              }}
            />
            <p className="text-xs text-[var(--text-secondary)]">
              Applied as <code>Authorization: Bearer</code> for <code>*.zendesk.com</code>{" "}
              requests and runtime <code>{"{{ZENDESK_OAUTH_KEY}}"}</code> placeholders during
              execution.
            </p>
          </CardContent>
        </Card>
      ) : null}

      {/* QA Allowed Origins Card (auto-populated from workbook & case URLs, editable before running) */}
      {canEdit && (
        <Card>
          <CardContent className="space-y-2 p-5">
            <Label
              htmlFor="qa-allowed-origins-input"
              className="flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]"
            >
              <Globe className="h-4 w-4 text-[var(--gold-primary)]" aria-hidden="true" />
              QA Allowed Origins
            </Label>
            <Input
              id="qa-allowed-origins-input"
              type="text"
              placeholder="https://www.saucedemo.com, https://harayabank.zendesk.com"
              value={allowedOrigins}
              onChange={(event) => setAllowedOrigins(event.target.value)}
              disabled={isRunning}
            />
            <p className="text-xs text-[var(--text-secondary)]">
              Comma-separated HTTP(S) origins applied dynamically when running test cases
              (auto-filled from uploaded workbook and case URLs). Leave blank to auto-extract on
              the server or fall back to <code>apps/worker/.env</code>.
            </p>
          </CardContent>
        </Card>
      )}

      {/* Edit / Create Test Case Modal (blurs the background) */}
      <Dialog
        open={editor !== null}
        onOpenChange={(open) => {
          if (!open && !isBusy) setEditor(null);
        }}
      >
        <DialogContent
          className="max-h-[90vh] max-w-3xl overflow-y-auto"
          overlayClassName="bg-[var(--bg-deep)]/65 backdrop-blur-md"
        >
          {editor && (
            <CaseEditor
              key={editor === "new" ? "new" : `${editor.id}:${editor.current_version}`}
              item={editor === "new" ? null : editor}
              busy={isBusy}
              error={error}
              preparation={editor === "new" ? undefined : prepFor(editor)}
              decryptedByToken={decryptedByToken}
              isRevealing={revealingKey === (editor === "new" ? "editor" : editor.id)}
              onRevealTokens={revealVaultTokens}
              onCancel={() => setEditor(null)}
              onSave={(key, content) =>
                void submit(
                  {
                    action: "save",
                    key,
                    content,
                    ...(editor === "new" ? {} : { id: editor.id, version: editor.current_version }),
                  },
                  "Test case saved.",
                )
              }
            />
          )}
        </DialogContent>
      </Dialog>

      {/* Retire Confirmation Dialog */}
      <Dialog open={retirement !== null} onOpenChange={(open) => { if (!open && !busy) setRetirement(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Retire {retirement?.case_key}?</DialogTitle>
            <DialogDescription>
              {retirement?.content.title} will be excluded from future runs. Its versions and past
              results will remain visible, and you can unretire it later.
            </DialogDescription>
          </DialogHeader>
          {error && <p role="alert" className="text-sm text-red-500">{error}</p>}
          <DialogFooter>
            <Button variant="outline" disabled={busy} onClick={() => setRetirement(null)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={busy || !retirement}
              onClick={() => {
                if (retirement) void submit({ action: "remove", id: retirement.id }, "Case retired.");
              }}
            >
              {busy ? "Retiring…" : "Retire Case"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Permanent Delete Confirmation Dialog (must type exact case name) */}
      <Dialog
        open={deletionTarget !== null}
        onOpenChange={(open) => {
          if (!open && !busy) {
            setDeletionTarget(null);
            setDeleteConfirmText("");
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete {deletionTarget?.case_key} permanently?</DialogTitle>
            <DialogDescription>
              This permanently removes this test case and its version history from the project. This
              action cannot be undone.
            </DialogDescription>
          </DialogHeader>
          {deletionTarget && (
            <div className="space-y-2 text-sm">
              <p>Type the exact case name below to confirm:</p>
              <p className="rounded-md border bg-muted/40 px-3 py-2 font-mono text-xs break-words">
                {expectedDeleteName}
              </p>
              <Input
                aria-label="Confirm test case name"
                placeholder="Type exact case name to delete"
                value={deleteConfirmText}
                disabled={busy}
                onChange={(event) => setDeleteConfirmText(event.target.value)}
              />
            </div>
          )}
          {error && <p role="alert" className="text-sm text-red-500">{error}</p>}
          <DialogFooter>
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => {
                setDeletionTarget(null);
                setDeleteConfirmText("");
              }}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={busy || !deleteMatches || !deletionTarget}
              onClick={() => {
                if (deletionTarget && deleteMatches) {
                  void submit(
                    {
                      action: "delete",
                      id: deletionTarget.id,
                      confirmName: deleteConfirmText.trim(),
                    },
                    "Test case permanently deleted.",
                  );
                }
              }}
            >
              {busy ? "Deleting…" : "Delete Permanently"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Live Execution Progress & 2FA Modals */}
      {isRunning && !activeTwoFactorChallenge && (
        <AutomationProgressModal
          fileName={runningLabel}
          progress={activeProgress}
        />
      )}

      {activeTwoFactorChallenge && (
        <TwoFactorModal
          challenge={activeTwoFactorChallenge}
          onSubmitCode={handleSubmitTwoFactorCode}
          onCancelChallenge={handleCancelTwoFactorChallenge}
        />
      )}

      <ZendeskOAuthModal
        open={pendingRunPayload !== null}
        detectedSubdomain={pendingRunPayload?.detectedSubdomain ?? null}
        connectedSession={connectedOAuth}
        manualKey={manualOAuthKey}
        matchedSignals={pendingRunPayload?.matchedSignals ?? []}
        onConnected={(session) => {
          setConnectedOAuth(session);
          setManualOAuthKey("");
        }}
        onDisconnected={() => setConnectedOAuth(null)}
        onChangeManualKey={(next) => {
          setManualOAuthKey(next);
          if (next.trim()) setConnectedOAuth(null);
        }}
        onCancel={() => setPendingRunPayload(null)}
        onConfirm={() => {
          if (!pendingRunPayload) return;
          const next = pendingRunPayload;
          setPendingRunPayload(null);
          void executeRunDirect(
            { selected: next.selected, previous: next.previous, label: next.label },
            { oauthKey: manualOAuthKey, oauthSessionId: connectedOAuth?.sessionId },
          );
        }}
      />
    </div>
  );
}

function InlineRunResultsPanel({
  projectId,
  run,
  casesById,
  decryptedByToken,
  onRevealTokens,
  canEdit,
  busy,
  onRerunFailed,
  onDismiss,
}: {
  projectId: string;
  run: InlineRunResult;
  casesById: ReadonlyMap<string, LibraryCase>;
  decryptedByToken: Readonly<Record<string, string>>;
  onRevealTokens: (tokens: string[], caseId?: string) => Promise<Record<string, string>>;
  canEdit: boolean;
  busy: boolean;
  onRerunFailed: () => void;
  onDismiss: () => void;
}) {
  const [showCredentials, setShowCredentials] = useState(false);
  const [revealing, setRevealing] = useState(false);

  const resultVaultTokens = useMemo(() => {
    const tokens = new Set<string>();
    for (const row of run.cases) {
      const source = casesById.get(row.caseId);
      if (source) {
        for (const token of collectVaultTokenIdsFromFields(
          source.content as unknown as Record<string, unknown>,
        )) {
          tokens.add(token);
        }
      }
    }
    return Array.from(tokens);
  }, [run.cases, casesById]);

  const hasSensitive = useMemo(
    () =>
      resultVaultTokens.length > 0
      || run.cases.some((row) => {
        const source = casesById.get(row.caseId);
        return (
          containsSensitiveCredentials(row.actualResult)
          || containsSensitiveCredentials(source?.content.testData ?? "")
          || containsSensitiveCredentials(source?.content.expected ?? "")
        );
      }),
    [resultVaultTokens, run.cases, casesById],
  );

  const maskText = (value: string) =>
    formatCredentialsForDisplay(value, { revealed: showCredentials, decryptedByToken });

  async function handleToggle() {
    if (showCredentials) {
      setShowCredentials(false);
      return;
    }
    if (resultVaultTokens.length > 0) {
      setRevealing(true);
      try {
        await onRevealTokens(resultVaultTokens);
      } catch {
        setRevealing(false);
        return;
      } finally {
        setRevealing(false);
      }
    }
    setShowCredentials(true);
  }

  return (
    <Card>
      <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <CardTitle className="text-base">Latest Test Run Results</CardTitle>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Completed {new Date(run.generatedAt).toLocaleString()} · {run.cases.length}{" "}
            {run.cases.length === 1 ? "case" : "cases"} executed
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {hasSensitive && canEdit && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={revealing}
              onClick={() => void handleToggle()}
            >
              {showCredentials ? (
                <>
                  <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                  Hide Credentials
                </>
              ) : (
                <>
                  <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                  {revealing ? "Loading…" : "Show Credentials"}
                </>
              )}
            </Button>
          )}
          <Button asChild size="sm" variant="outline">
            <a href={run.workbookUrl} download={`qa-results-${run.runId.slice(0, 8)}.xlsx`}>
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              Download Excel Results
            </a>
          </Button>
          {canEdit && (run.counts.FAIL ?? 0) > 0 && (
            <Button size="sm" disabled={busy} onClick={onRerunFailed}>
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              Rerun Failed ({run.counts.FAIL})
            </Button>
          )}
          <Button asChild size="sm" variant="ghost">
            <Link href={`/projects/${projectId}/runs/${run.runId}`}>Open Full Run</Link>
          </Button>
          <Button size="sm" variant="ghost" onClick={onDismiss}>
            Dismiss
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
          {outcomeStatuses.map((status) => (
            <div className="rounded-md border p-2.5" key={status}>
              <dt className="text-xs text-muted-foreground">{outcomeLabels[status]}</dt>
              <dd className="text-lg font-semibold tabular-nums">{run.counts[status] ?? 0}</dd>
            </div>
          ))}
        </dl>

        <div className="space-y-2.5">
          {run.cases.map((item) => {
            const sourceCase = casesById.get(item.caseId);
            const screenshots = workflowScreenshotPreviews(run.runId, item.screenshots);
            return (
              <details key={item.caseId} className="rounded-lg border p-3.5" open={item.status !== "PASS"}>
                <summary className="flex cursor-pointer flex-wrap items-center gap-2 text-sm font-medium">
                  <span>{item.key}</span>
                  <span>·</span>
                  <span>{maskText(item.title)}</span>
                  <Badge variant={outcomeBadgeVariant(item.status)}>
                    {outcomeLabels[item.status]}
                  </Badge>
                </summary>
                <div className="mt-3 space-y-2.5 text-sm">
                  <dl className="grid gap-3 md:grid-cols-3">
                    <div>
                      <dt className="font-medium">Test input</dt>
                      <dd className="whitespace-pre-wrap break-words text-muted-foreground">
                        {sourceCase?.content.testData
                          ? maskText(sourceCase.content.testData)
                          : "No test data supplied."}
                      </dd>
                    </div>
                    <div>
                      <dt className="font-medium">Expected result</dt>
                      <dd className="whitespace-pre-wrap break-words text-muted-foreground">
                        {sourceCase?.content.expected ? maskText(sourceCase.content.expected) : "—"}
                      </dd>
                    </div>
                    <div>
                      <dt className="font-medium">Actual result</dt>
                      <dd className="whitespace-pre-wrap break-words text-muted-foreground">
                        {maskText(item.actualResult)}
                      </dd>
                    </div>
                  </dl>
                  {item.remarks && (
                    <p className="text-xs text-muted-foreground">{maskText(item.remarks)}</p>
                  )}
                  {item.attempts.map((attempt) => (
                    <section className="rounded border p-3" key={attempt.attempt}>
                      <h4 className="text-xs font-semibold">
                        Attempt {attempt.attempt} · {attempt.status}
                      </h4>
                      <ul className="mt-1.5 list-inside list-disc space-y-1 text-xs text-muted-foreground">
                        {attempt.actions.map((action) => (
                          <li key={`action-${action.index}`}>{maskText(action.detail)}</li>
                        ))}
                        {attempt.assertions.map((assertion) => (
                          <li key={`assertion-${assertion.index}`}>{maskText(assertion.detail)}</li>
                        ))}
                        {attempt.errors.map((entry, idx) => (
                          <li key={`err-${idx}`} className="text-red-400">
                            {maskText(entry)}
                          </li>
                        ))}
                      </ul>
                      {screenshots.some((shot) => shot.attempt === attempt.attempt) && (
                        <div className="mt-2">
                          <WorkflowScreenshotGallery
                            screenshots={screenshots.filter((shot) => shot.attempt === attempt.attempt)}
                          />
                        </div>
                      )}
                    </section>
                  ))}
                </div>
              </details>
            );
          })}
        </div>
      </CardContent>
    </Card>
  );
}

function PreparationDetails({ preparation }: { preparation: CasePreparation }) {
  return (
    <details open={preparation.status !== "READY"} className="max-w-md space-y-1 text-sm">
      <summary className="cursor-pointer">Preparation details</summary>
      {preparation.reasons.length > 0 && (
        <ul className="list-disc pl-5">
          {preparation.reasons.map((reason) => (
            <li key={reason}>{reason}</li>
          ))}
        </ul>
      )}
      {!!preparation.actions?.length && (
        <div>
          <p className="font-medium">Actions</p>
          <ol className="list-decimal pl-5">
            {preparation.actions.map((action, index) => (
              <li key={index}>{action}</li>
            ))}
          </ol>
        </div>
      )}
      {!!preparation.assertions?.length && (
        <div>
          <p className="font-medium">Assertions</p>
          <ol className="list-decimal pl-5">
            {preparation.assertions.map((assertion, index) => (
              <li key={index}>{assertion}</li>
            ))}
          </ol>
        </div>
      )}
    </details>
  );
}

type EditableTextFieldName = "title" | "precondition" | "testData" | "steps" | "expected" | "loginGroup" | "skipReason";

function buildMaskedEditorState(initial: QaCaseContent): {
  maskedContent: QaCaseContent;
  tokenMaps: Record<EditableTextFieldName, Array<{ mask: string; placeholder: string }>>;
} {
  const fields: EditableTextFieldName[] = [
    "title",
    "precondition",
    "testData",
    "steps",
    "expected",
    "loginGroup",
    "skipReason",
  ];
  const next: QaCaseContent = { ...initial };
  const tokenMaps = {} as Record<EditableTextFieldName, Array<{ mask: string; placeholder: string }>>;

  for (const field of fields) {
    const raw = initial[field];
    if (typeof raw === "string") {
      const { maskedText, tokenMap } = maskFieldForHiddenEditing(raw);
      (next as unknown as Record<string, unknown>)[field] = maskedText;
      tokenMaps[field] = tokenMap;
    } else {
      tokenMaps[field] = [];
    }
  }
  return { maskedContent: next, tokenMaps };
}

function CaseEditor({
  item,
  busy,
  error,
  onCancel,
  onSave,
  preparation,
  decryptedByToken,
  isRevealing,
  onRevealTokens,
}: {
  item: LibraryCase | null;
  busy: boolean;
  error?: string;
  onCancel: () => void;
  onSave: (key: string, content: QaCaseContent) => void;
  preparation?: CasePreparation | undefined;
  decryptedByToken: Readonly<Record<string, string>>;
  isRevealing: boolean;
  onRevealTokens: (tokens: string[], caseId?: string) => Promise<Record<string, string>>;
}) {
  const fieldId = useId();
  const baseContent = item?.content ?? blank;
  const vaultTokens = useMemo(
    () => collectVaultTokenIdsFromFields(baseContent as unknown as Record<string, unknown>),
    [baseContent],
  );

  const [initialEditorState] = useState(() => buildMaskedEditorState(baseContent));
  const [key, setKey] = useState(item?.case_key ?? "");
  const [content, setContent] = useState<QaCaseContent>(initialEditorState.maskedContent);
  const [tokenMaps, setTokenMaps] = useState(initialEditorState.tokenMaps);
  const [showCredentials, setShowCredentials] = useState(false);
  const [overrides, setOverrides] = useState(Object.entries(baseContent.assertionMethods));

  async function handleToggleCredentials() {
    const fields: EditableTextFieldName[] = [
      "title",
      "precondition",
      "testData",
      "steps",
      "expected",
      "loginGroup",
      "skipReason",
    ];

    if (!showCredentials) {
      let resolvedMap: Readonly<Record<string, string>> = decryptedByToken;
      if (vaultTokens.length > 0) {
        try {
          resolvedMap = await onRevealTokens(vaultTokens, item?.id);
        } catch {
          return;
        }
      }
      setContent((current) => {
        const next: QaCaseContent = { ...current };
        for (const field of fields) {
          const val = current[field];
          if (typeof val !== "string") continue;
          const withTokens = restoreHiddenMasksToTokens(val, tokenMaps[field] ?? []);
          (next as unknown as Record<string, unknown>)[field] = formatCredentialsForDisplay(
            withTokens,
            { revealed: true, decryptedByToken: resolvedMap },
          );
        }
        return next;
      });
      setShowCredentials(true);
      return;
    }

    // Re-mask known vaulted values back to `••••••••` without discarding edits to other text.
    const nextTokenMaps = { ...tokenMaps };
    setContent((current) => {
      const next: QaCaseContent = { ...current };
      for (const field of fields) {
        const val = current[field];
        if (typeof val !== "string") continue;
        let withTokens = val;
        // Replace any revealed vaulted secret value back to its placeholder before re-masking
        const entries = Object.entries(decryptedByToken)
          .filter(([token, secret]) => vaultTokens.includes(token) && secret.length > 0)
          .sort((a, b) => b[1].length - a[1].length);
        for (const [token, secret] of entries) {
          if (withTokens.includes(secret)) {
            withTokens = withTokens.split(secret).join(formatVaultPlaceholder(token));
          }
        }
        const { maskedText, tokenMap } = maskFieldForHiddenEditing(withTokens);
        (next as unknown as Record<string, unknown>)[field] = maskedText;
        nextTokenMaps[field] = tokenMap;
      }
      return next;
    });
    setTokenMaps(nextTokenMaps);
    setShowCredentials(false);
  }

  function submitCase(draftOverride?: boolean) {
    const fields: EditableTextFieldName[] = [
      "title",
      "precondition",
      "testData",
      "steps",
      "expected",
      "loginGroup",
      "skipReason",
    ];
    const outgoing: QaCaseContent = {
      ...content,
      ...(draftOverride !== undefined ? { draft: draftOverride } : {}),
      assertionMethods: Object.fromEntries(overrides),
    };
    if (!showCredentials) {
      for (const field of fields) {
        const val = outgoing[field];
        if (typeof val === "string") {
          (outgoing as unknown as Record<string, unknown>)[field] = restoreHiddenMasksToTokens(
            val,
            tokenMaps[field] ?? [],
          );
        }
      }
    }
    onSave(key, outgoing);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    submitCase();
  }

  return (
    <div className="space-y-4">
      <DialogHeader>
        <DialogTitle>
          {item ? `Edit ${item.case_key} · version ${item.current_version}` : "New Custom Test Case"}
        </DialogTitle>
        <DialogDescription>
          {item
            ? "Saving creates a new version in the project library while keeping version history intact."
            : "Create a custom test case. Any credentials entered in steps or test data are automatically extracted and encrypted."}
        </DialogDescription>
      </DialogHeader>

      {/* Security Guardrail Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/20 px-3.5 py-2.5 text-xs">
        <div className="flex items-center gap-2 text-muted-foreground">
          <Lock className="h-3.5 w-3.5 shrink-0 text-[var(--gold-primary)]" aria-hidden="true" />
          <span>
            {vaultTokens.length > 0
              ? `${vaultTokens.length} encrypted ${vaultTokens.length === 1 ? "credential is" : "credentials are"} stored in the separate vault and masked with asterisks by default.`
              : "Inline passwords, API keys, and tokens are automatically extracted and stored encrypted in the separate vault on save."}
          </span>
        </div>
        {vaultTokens.length > 0 && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={isRevealing || busy}
            onClick={() => void handleToggleCredentials()}
          >
            {showCredentials ? (
              <>
                <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                Hide Credentials
              </>
            ) : (
              <>
                <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                {isRevealing ? "Loading…" : "Show Credentials"}
              </>
            )}
          </Button>
        )}
      </div>

      {error && (
        <p role="alert" className="text-sm text-red-500">
          {error}
        </p>
      )}

      <form onSubmit={submit} className="space-y-4">
        {needsCredentialReview(content) && (
          <p className="text-sm">
            Review fields marked <code>{credentialReviewMarker}</code>. Replace the marked value
            with the credential (it will be automatically encrypted in the vault on save) or a
            supported runtime placeholder before clearing the draft status.
          </p>
        )}
        {preparation && <PreparationDetails preparation={preparation} />}
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="space-y-1 text-sm">
            Case ID
            <Input
              required
              maxLength={150}
              readOnly={Boolean(item)}
              value={key}
              onChange={(event) => setKey(event.target.value)}
            />
          </label>
          <label className="space-y-1 text-sm">
            Title
            <Input
              required
              maxLength={240}
              value={content.title}
              onChange={(event) =>
                setContent((current) => ({ ...current, title: event.target.value }))
              }
            />
          </label>
        </div>
        {textFields.map(([field, label, limit]) => (
          <div key={field} className="space-y-1 text-sm">
            <div className="flex items-center justify-between gap-2">
              <label className="block" htmlFor={`${fieldId}-${field}`}>
                {label}
              </label>
              {(tokenMaps[field]?.length ?? 0) > 0 && !showCredentials && (
                <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
                  <Lock className="h-3 w-3 text-[var(--gold-primary)]" aria-hidden="true" />
                  Masked ({tokenMaps[field]!.length})
                </span>
              )}
            </div>
            <textarea
              id={`${fieldId}-${field}`}
              className={fieldClass}
              rows={field === "steps" ? 5 : 2}
              maxLength={limit}
              value={content[field]}
              required={!content.draft && !content.skipReason?.trim() && field !== "testData"}
              onChange={(event) => {
                const value = event.currentTarget.value;
                setContent((current) => ({ ...current, [field]: value }));
              }}
            />
          </div>
        ))}
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="space-y-1 text-sm">
            Default matching method
            <select
              className={fieldClass}
              value={content.method}
              onChange={(event) =>
                setContent((current) => ({
                  ...current,
                  method: event.target.value as QaCaseContent["method"],
                }))
              }
            >
              {matchingMethods.map((method) => (
                <option key={method} value={method}>
                  {method}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1 text-sm">
            Login dependency group (optional)
            <Input
              maxLength={100}
              placeholder="Same value for cases that depend on the same login"
              value={content.loginGroup ?? ""}
              onChange={(event) =>
                setContent((current) => ({ ...current, loginGroup: event.target.value }))
              }
            />
          </label>
        </div>
        <label className="block space-y-1 text-sm">
          Reason to skip this case during execution (optional)
          <Input
            maxLength={1000}
            value={content.skipReason ?? ""}
            onChange={(event) =>
              setContent((current) => ({ ...current, skipReason: event.target.value }))
            }
          />
        </label>
        <fieldset className="space-y-2 rounded-md border p-3">
          <legend className="px-1 text-sm font-medium">Assertion overrides</legend>
          <p className="text-sm text-muted-foreground">
            Matching methods apply to text, value, and URL assertions. Visibility and element-state
            checks keep their own behavior.
          </p>
          {overrides.map(([index, method], row) => (
            <div className="flex flex-wrap items-center gap-2" key={row}>
              <Input
                className="w-28"
                type="number"
                min={1}
                max={99}
                required
                aria-label="Assertion number"
                value={index}
                onChange={(event) =>
                  setOverrides((current) =>
                    current.map((entry, i) => (i === row ? [event.target.value, entry[1]] : entry)),
                  )
                }
              />
              <select
                className="rounded border bg-background px-3 py-2 text-sm"
                aria-label="Assertion matching method"
                value={method}
                onChange={(event) =>
                  setOverrides((current) =>
                    current.map((entry, i) =>
                      i === row
                        ? [entry[0], event.target.value as QaCaseContent["method"]]
                        : entry,
                    ),
                  )
                }
              >
                {matchingMethods.map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
              </select>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => setOverrides((current) => current.filter((_, i) => i !== row))}
              >
                Remove Override
              </Button>
            </div>
          ))}
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={overrides.length >= 99}
            onClick={() => setOverrides((current) => [...current, ["", "exact"]])}
          >
            Add Override
          </Button>
        </fieldset>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={content.draft}
            onChange={(event) => {
              const draft = event.currentTarget.checked;
              setContent((current) => ({ ...current, draft }));
            }}
          />{" "}
          Save as draft
        </label>
        <DialogFooter>
          <Button type="button" variant="outline" disabled={busy} onClick={onCancel}>
            Cancel
          </Button>
          {content.draft && !needsCredentialReview(content) && (
            <Button
              type="button"
              disabled={busy || new Set(overrides.map(([index]) => index)).size !== overrides.length}
              onClick={() => submitCase(false)}
            >
              {busy ? "Saving…" : "Save & Mark Ready"}
            </Button>
          )}
          <Button
            type="submit"
            variant={content.draft && !needsCredentialReview(content) ? "outline" : "default"}
            disabled={busy || new Set(overrides.map(([index]) => index)).size !== overrides.length}
          >
            {busy ? "Saving…" : content.draft ? "Save Draft" : "Save Case"}
          </Button>
        </DialogFooter>
      </form>
    </div>
  );
}
