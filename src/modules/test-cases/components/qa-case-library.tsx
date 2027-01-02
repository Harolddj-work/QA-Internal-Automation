"use client";

import { displayTime } from "@/shared/utils/display-time";
import { useCallback, useEffect, useId, useMemo, useReducer, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { createPortal } from "react-dom";
import Link from "next/link";
import {
  AlertCircle,
  AlertTriangle,
  Archive,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Download,
  Eye,
  EyeOff,
  FileSpreadsheet,
  History,
  Loader2,
  Lock,
  MessageSquare,
  Pencil,
  Play,
  Plug,
  Plus,
  RotateCcw,
  Search,
  Settings2,
  ShieldAlert,
  Table2,
  Trash2,
  Upload,
  WandSparkles,
  X,
} from "lucide-react";
import { ActionMenu, type ActionMenuItem } from "@/shared/components/ui/action-menu";
import { Alert, AlertDescription, AlertTitle } from "@/shared/components/ui/alert";
import { Badge, StatusBadge } from "@/shared/components/ui/badge";
import { Button, IconButton } from "@/shared/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/shared/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/shared/components/ui/dialog";
import { Input } from "@/shared/components/ui/input";
import { Label } from "@/shared/components/ui/label";
import { Pagination } from "@/shared/components/ui/pagination";
import { SelectField } from "@/shared/components/ui/select-field";
import {
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableHeader,
  TableRow,
} from "@/shared/components/ui/table";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/shared/components/ui/tooltip";
import {
  CaseDetailsDrawer,
  hasPotentialUnvaultedSecret,
} from "@/modules/test-cases/components/case-details-drawer";
import type { CaseEnvironmentVariable } from "@/modules/projects/services/project-environment-settings";
import { getPaginationBounds, paginateItems } from "@/shared/utils/pagination";
import {
  filterPreparedForActiveCases,
  getServerPreparedSnapshot,
  mergeStoredPreparedCases,
  readPreparationEnvironment,
  readStoredPreparedCases,
  restoreTabPreparations,
  savePreparationEnvironment,
  subscribePreparedCases,
  summarizePreparedVerificationSources,
  writeStoredPreparedCases,
} from "@/modules/test-cases/services/prepared-state-storage";
import { useActiveAutomation } from "@/modules/automation/components/active-automation-provider";
import {
  ApiValidationBadge,
  ApiValidationDetailsCard,
} from "@/modules/automation/components/api-validation-result-view";
import { ApiValidationFieldsModal } from "@/modules/test-cases/components/api-validation-fields-modal";
import { AdvancedExecutionPanel } from "@/modules/test-cases/components/advanced-execution-panel";
import { readyDependencySelection, resolveMissingPrerequisites } from "@/modules/test-cases/services/dependency-selection";
import {
  detectPredefinedApiFieldHints,
  formatApiValidationSubtext,
} from "@/modules/test-cases/services/api-validation-hints";
import { QaCaseCertificationLink } from "@/modules/test-cases/components/qa-case-certification-link";
import { currentCaseOutcome, type CaseOutcomeMap, type CaseRunCertifications } from "@/modules/test-cases/services/qa-case-certification";
import { ColumnMappingPanel } from "@/modules/workbooks/components/column-mapping-panel";
import { FileDropzone } from "@/modules/workbooks/components/file-dropzone";
import { ImportSummaryBar } from "@/modules/workbooks/components/import-summary-bar";
import {
  createInitialImportLifecycleState,
  resolveImportLifecycleSubtitle,
  transitionImportLifecycle,
} from "@/modules/workbooks/services/import-lifecycle";
import { TwoFactorModal } from "@/modules/automation/components/two-factor-modal";
import {
  UploadedFileCard,
  type UploadedFileStatus,
} from "@/modules/workbooks/components/uploaded-file-card";
import { ValidationPanel } from "@/modules/workbooks/components/validation-panel";
import { WorkflowScreenshotGallery } from "@/modules/automation/components/workflow-screenshot-gallery";
import { CaseTemplateDialog } from "./qa-case-templates";
import { QaCaseInputField, QaCaseTextField } from "./qa-case-text-field";
import { ConversationBuilderPanel } from "./conversation-builder-panel";
import {
  buildMaskedEditorState,
  buildOutgoingCaseContent,
  createDefaultConversationFromContent,
  getProvenanceLabel,
  isReadyImportedDraft,
  partitionSelectionForExecution,
  preparedBulkSelection,
  READINESS_DISPLAY_LABELS,
  validateConversationDraft,
  type EditableTextFieldName,
  type EditorTokenMaps,
} from "../services/case-editor-state";
import {
  conversationTurnLabels,
} from "../../../../apps/worker/src/qa/contracts.ts";
import { caseUsesEnvironmentVariables } from "../../../../apps/worker/src/qa/project-environment.ts";
import { formatFriendlyCaseSummary } from "@/modules/automation/services/case-summary-formatter";
import { FriendlyCaseSummaryCard } from "@/modules/automation/components/friendly-case-summary";
import type { ConnectedZendeskOAuth } from "@/modules/workbooks/components/zendesk-oauth-connector";
import { ZendeskOAuthModal } from "@/modules/workbooks/components/zendesk-oauth-modal";
import type { SignedInZendeskAccount } from "@/modules/workbooks/components/zendesk-account-connector";
import type { ConnectedEmailAccount } from "@/modules/workbooks/components/email-connector";
import { ZendeskAccountModal } from "@/modules/workbooks/components/zendesk-account-modal";
import { BrowserPreparationQuestions, TicketSourceEditor } from "./browser-preparation-questions";
import { SocialSetupDialog, socialRows } from "./social-setup-dialog";
import { CaseOutcomeEvidenceDialog } from "./case-outcome-evidence-dialog";
import { findMissingDynamicDependency } from "../services/dynamic-dependencies";
import { PreparationProgressPanel, type PreparationActivity } from "./preparation-progress-panel";
import { BrowserAccountRunDialog } from "@/modules/workbooks/components/browser-account-run-dialog";
import {
  CONNECTION_CATALOG,
  WorkbookConnectionsDialog,
} from "@/modules/workbooks/components/workbook-connections-dialog";
import {
  browserAccountProviderIds,
  type BrowserAccountProvider,
} from "../../../../apps/worker/src/execution/browser-account-session";
import {
  matchingMethods,
  outcomeLabels,
  outcomeStatuses,
  preparationLabels,
  qaRequest,
  type CaseAnalysisRequirement,
  type CasePreparation,
  type LibraryCase,
  type QaCaseApiValidationConfig,
  type QaCaseContent,
  type QaResultCase,
  type QaReviewCase,
} from "@/modules/reviews/services/qa-workflow";
import {
  collectVaultTokenIdsFromFields,
  containsSensitiveCredentials,
  credentialReviewMarker,
  formatCredentialsForDisplay,
  formatVaultPlaceholder,
  maskFieldForHiddenEditing,
  restoreHiddenMasksToTokens,
} from "@/infrastructure/security/qa-credentials";
import {
  parseBrowserWorkbookFile,
  processParsedWorksheet,
  WorkbookImportError,
} from "@/modules/workbooks/services";
import {
  detectCaseListAuthRequirements,
  detectWorkbookAuthRequirements,
  detectWorkbookConnections,
  resolveMissingAuthPrompts,
  type WorkbookAuthRequirements,
} from "@/modules/workbooks/services/auth-requirements";
import {
  fetchAutomationChallenge,
  submitAutomationTwoFactorCode,
  workflowScreenshotPreviews,
  type AutomationProgressSnapshot,
  type AutomationTwoFactorChallenge,
} from "@/modules/automation/services/automation-service";
import type {
  CanonicalImportField,
  ColumnMapping,
  ParsedWorkbookResult,
} from "@/shared/types";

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

const leftEditorFields = [
  ["precondition", "Preconditions", 4000, 5, "min-h-[124px]"],
  ["testData", "Test Data", 4000, 6, "min-h-[156px]"],
] as const;

const rightEditorFields = [
  ["steps", "Test Steps", 12000, 9, "min-h-[212px]"],
  ["expected", "Expected Result", 8000, 5, "min-h-[124px]"],
] as const;

const MANUAL_FILE_FILTER = "__manual__";

const statusLabels = {
  all: "All statuses",
  ready: "Ready",
  review: "Review",
  needs_attention: "Needs setup",
  passed: "Passed",
  failed: "Failed",
  run_review: "Run review",
  not_run: "Not run",
  retired: "Retired",
} as const;

type StatusFilter = keyof typeof statusLabels;

function isFailedResult(status: QaReviewCase["status"] | undefined) {
  return status === "FAIL" || status === "ERROR" || status === "BLOCKED";
}

interface InlineRunResult {
  runId: string;
  status: "COMPLETED";
  generatedAt: string;
  counts: Record<QaResultCase["status"], number>;
  cases: QaResultCase[];
  workbookUrl: string;
}

interface WorkbookRunRequest {
  selected: string[];
  requestedIds?: string[];
  label: string;
  initiator: "all" | "selected" | "single";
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

function safeCaseScenarioPreview(rawTitle: string): { text: string; muted: boolean } {
  const normalized = rawTitle.replace(/\s+/g, " ").trim();
  if (!normalized) {
    return { text: "No scenario summary available", muted: true };
  }
  if (hasPotentialUnvaultedSecret(normalized)) {
    return {
      text: "Scenario preview withheld pending credential review",
      muted: true,
    };
  }
  const masked = formatCredentialsForDisplay(normalized, {
    revealed: false,
    decryptedByToken: {},
  });
  return {
    text: masked,
    muted: false,
  };
}

function formatReadinessTooltip(
  baseTitle: string,
  preparation: CasePreparation,
): string {
  const analysis = preparation.analysis;
  if (!analysis) return baseTitle;
  const parts: string[] = [baseTitle];
  if (analysis.derivedBehaviorCheckTypes.length > 0) {
    parts.push(`Auto checks: ${analysis.derivedBehaviorCheckTypes.join(", ")}`);
  }
  if (analysis.provenance.length > 0) {
    const counts = new Map<string, number>();
    for (const origin of analysis.provenance) {
      const label = getProvenanceLabel(origin);
      counts.set(label, (counts.get(label) ?? 0) + 1);
    }
    const sourceSummary = [...counts.entries()]
      .map(([label, count]) => `${count} ${label}`)
      .join(", ");
    parts.push(`Sources: ${sourceSummary}`);
  }
  if (analysis.warnings.length > 0) {
    parts.push(analysis.warnings[0]!);
  }
  return parts.join(" · ");
}

function compactPrepBadge(
  item: LibraryCase,
  preparation: CasePreparation | undefined,
): { label: string; title: string; variant: "emerald" | "gold" | "muted" | "default" } {
  if (item.retired) {
    return { label: "Retired", title: "Case is retired from active runs.", variant: "muted" };
  }
  if (item.content.draft && !isReadyImportedDraft(item, preparation)) {
    return needsCredentialReview(item.content)
      ? {
        label: "Review",
        title: "Draft requires credential review before running.",
        variant: "gold",
      }
      : { label: "Draft", title: "Draft test case (incomplete).", variant: "muted" };
  }
  if (preparation) {
    if (preparation.status === "SKIPPED") {
      return { label: "Skipped", title: preparationLabels.SKIPPED, variant: "muted" };
    }
    if (preparation.readiness) {
      const label = READINESS_DISPLAY_LABELS[preparation.readiness];
      const variant: "emerald" | "gold" | "muted" =
        preparation.readiness === "auto_ready"
          ? "emerald"
          : preparation.readiness === "unsupported_or_unavailable"
            ? "muted"
            : "gold";
      const baseTitle =
        preparation.reasons[0] || preparationLabels[preparation.status] || label;
      return {
        label,
        title: formatReadinessTooltip(baseTitle, preparation),
        variant,
      };
    }
    if (preparation.status === "READY") {
      return {
        label: "Ready",
        title: formatReadinessTooltip(preparationLabels.READY, preparation),
        variant: "emerald",
      };
    }
    if (
      preparation.status === "NEEDS_CLARIFICATION" ||
      preparation.status === "CREDENTIAL_REVIEW"
    ) {
      return {
        label: "Review",
        title: formatReadinessTooltip(preparationLabels[preparation.status], preparation),
        variant: "gold",
      };
    }
    if (preparation.status === "UNSUPPORTED") {
      return {
        label: "Unsupported",
        title: formatReadinessTooltip(preparationLabels.UNSUPPORTED, preparation),
        variant: "muted",
      };
    }
    return {
      label: "Invalid",
      title: formatReadinessTooltip(preparationLabels[preparation.status], preparation),
      variant: "gold",
    };
  }
  if (item.content.draft) {
    return needsCredentialReview(item.content)
      ? {
        label: "Review",
        title: "Draft requires credential review before running.",
        variant: "gold",
      }
      : { label: "Draft", title: "Draft test case (incomplete).", variant: "muted" };
  }
  if (item.content.skipReason) {
    return { label: "Skipped", title: "Skip configured for this case.", variant: "muted" };
  }
  return {
    label: "Not prepared",
    title: "Prepare this case to check its readiness for the selected environment.",
    variant: "muted",
  };
}

function renderCaseOutcomeBadge(status: QaReviewCase["status"]) {
  if (status === "PASS") return <StatusBadge status="PASS" />;
  if (status === "FAIL") return <StatusBadge status="FAIL" />;
  if (status === "NEEDS_REVIEW") return <StatusBadge status="NEEDS_REVIEW" />;
  if (status === "FLAKY") return <StatusBadge status="FLAKY" />;
  if (status === "BLOCKED") return <StatusBadge status="BLOCKED" />;
  if (status === "ERROR") {
    return (
      <Badge
        title="Execution stopped because of a browser, login, or runtime error."
        className="border-[var(--status-fail-border)] bg-[var(--status-fail-bg)] text-[var(--status-fail-fg)]"
      >
        Error
      </Badge>
    );
  }
  if (status === "SKIPPED") return <StatusBadge status="SKIPPED" />;
  return null;
}

export function QaCaseLibrary({
  userId,
  projectId,
  cases,
  canEdit,
  isCertified = false,
  initialCaseId,
  initialOutcomes,
  certifications,
  certificationsUnavailable,
  environments,
  environmentVariables,
  requiresEnvironment,
}: {
  userId: string;
  projectId: string;
  cases: LibraryCase[];
  canEdit: boolean;
  isCertified?: boolean;
  initialCaseId?: string | undefined;
  initialOutcomes: CaseOutcomeMap;
  certifications: CaseRunCertifications;
  certificationsUnavailable: boolean;
  environments: { id: string; name: string; base_url: string }[];
  environmentVariables: readonly CaseEnvironmentVariable[];
  requiresEnvironment: boolean;
}) {
  const router = useRouter();
  const path = `/api/projects/${projectId}/qa`;
  const { startActiveRun, finishActiveRun, preparation: pendingPreparation, startPreparation, finishPreparation } = useActiveAutomation();

  // Editable case state & filters
  const [editor, setEditor] = useState<LibraryCase | "new" | null>(() =>
    canEdit ? cases.find((item) => item.id === initialCaseId && !item.retired) ?? null : null,
  );
  const [initialFocusRequirement, setInitialFocusRequirement] = useState<
    CaseAnalysisRequirement | undefined
  >(undefined);
  const [selected, setSelected] = useState<string[]>([]);
  const [filter, setFilter] = useState("");
  const [fileFilter, setFileFilter] = useState("all");
  const [includedWorksheets, setIncludedWorksheets] = useState<string[] | null>(null);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const showRetired = statusFilter === "retired";
  const [previewCase, setPreviewCase] = useState<LibraryCase | null>(null);
  const [prepDetailTarget, setPrepDetailTarget] = useState<{
    item: LibraryCase;
    preparation: CasePreparation;
  } | null>(null);
  const [outcomeModalTarget, setOutcomeModalTarget] = useState<{
    item: LibraryCase;
    runId: string;
  } | null>(null);

  // Collapsible section dropdowns (divide Upload vs. Test Cases to reduce crowding)
  const [uploadSectionOpen, setUploadSectionOpen] = useState(() => cases.length === 0);
  const [testCasesSectionOpen, setTestCasesSectionOpen] = useState(() => cases.length > 0);
  const [excludedListOpen, setExcludedListOpen] = useState(false);
  const [showApiCheckColumn, setShowApiCheckColumn] = useState(() =>
    cases.some((item) => !item.retired && item.content.apiValidation?.enabled === true),
  );
  const [worksheetMenuOpen, setWorksheetMenuOpen] = useState(false);
  const worksheetMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!worksheetMenuOpen) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (
        worksheetMenuRef.current
        && !worksheetMenuRef.current.contains(event.target as Node)
      ) {
        setWorksheetMenuOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setWorksheetMenuOpen(false);
    };
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [worksheetMenuOpen]);

  // Unified Workbook Upload & Preview state
  const uploadSeqRef = useRef(0);
  const [importLifecycle, dispatchImportLifecycle] = useReducer(
    transitionImportLifecycle,
    undefined,
    createInitialImportLifecycleState,
  );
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
  const [prepVerificationSummary, setPrepVerificationSummary] = useState<{
    deterministic: number;
    ai: number;
    cached: number;
  } | null>(null);
  const [pendingImportPreview, setPendingImportPreview] = useState<{
    file: File;
    sheetName?: string;
    sourceFile: string;
    sheetsProcessed: string[];
    conversationConflicts: number;
    credentialReviewCount: number;
    diff: {
      totalIncoming: number;
      unchangedCount: number;
      modifiedCount: number;
      addedCount: number;
    };
    skipUnchanged: boolean;
  } | null>(null);

  // Execution, Allowed Origins, and Zendesk OAuth state
  const [allowedOrigins, setAllowedOrigins] = useState(() => extractCaseOrigins(cases).join(", "));
  const [selectedEnvironment, setSelectedEnvironment] = useState("");
  useEffect(() => {
    setSelectedEnvironment(readPreparationEnvironment(userId, projectId));
  }, [userId, projectId]);
  const environmentId = environments.some((item) => item.id === selectedEnvironment) ? selectedEnvironment : "";
  const preparationScope = useMemo(() => ({ userId, projectId, environmentId }), [userId, projectId, environmentId]);
  const [busy, setBusy] = useState(false);
  const [preparationActivity, setPreparationActivity] = useState<PreparationActivity | null>(null);
  const preparing = pendingPreparation !== null;
  const [isRunning, setIsRunning] = useState(false);
  const [runningLabel, setRunningLabel] = useState<string | null>(null);
  const [runningCaseIds, setRunningCaseIds] = useState<string[]>([]);
  const [runInitiator, setRunInitiator] = useState<WorkbookRunRequest["initiator"] | null>(null);
  const [casePage, setCasePage] = useState(1);
  const [casePageSize, setCasePageSize] = useState(10);
  const [activeInteractionId, setActiveInteractionId] = useState<string | null>(null);
  const [activeProgress, setActiveProgress] = useState<AutomationProgressSnapshot | null>(null);
  const [activeTwoFactorChallenge, setActiveTwoFactorChallenge] =
    useState<AutomationTwoFactorChallenge | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const prepared = useSyncExternalStore(
    subscribePreparedCases,
    () => readStoredPreparedCases(preparationScope),
    getServerPreparedSnapshot,
  );
  useEffect(() => {
    restoreTabPreparations(preparationScope, cases);
  }, [preparationScope, cases]);
  const effectivePrepSummary = useMemo(() => {
    if (prepVerificationSummary) return prepVerificationSummary;
    const validPrepared = filterPreparedForActiveCases(prepared, cases);
    return summarizePreparedVerificationSources(validPrepared);
  }, [prepVerificationSummary, prepared, cases]);
  const [sharedSetupOpen, setSharedSetupOpen] = useState(false);
  const [preparationReview, setPreparationReview] = useState<{ ids: string[]; runReady?: WorkbookRunRequest } | null>(null);
  const [retirement, setRetirement] = useState<{
    ids: string[];
    scope: "selected" | "single";
    caseKey?: string;
  } | null>(null);
  const [deletionTarget, setDeletionTarget] = useState<LibraryCase | null>(null);
  const [deleteConfirmText, setDeleteConfirmText] = useState("");

  // Inline execution results & latest per-case outcomes
  const [liveOutcomes, setLiveOutcomes] = useState<{ base: CaseOutcomeMap; outcomes: CaseOutcomeMap } | null>(null);
  const [inlineRun, setInlineRun] = useState<InlineRunResult | null>(null);
  const [emailAccount, setEmailAccount] = useState<ConnectedEmailAccount | null>(null);

  useEffect(() => {
    if (!canEdit) return;
    let cancelled = false;
    fetch("/api/email-connection")
      .then((res) => (res.ok ? res.json() : null))
      .then((data: (ConnectedEmailAccount & { connected?: boolean }) | null) => {
        if (!cancelled && data?.connected && data.email && data.connectionId) {
          setEmailAccount(data);
        }
      })
      .catch(() => { });
    return () => {
      cancelled = true;
    };
  }, [canEdit]);
  const [apiFieldsModalCaseId, setApiFieldsModalCaseId] = useState<string | null>(null);
  const [togglingApiCaseId, setTogglingApiCaseId] = useState<string | null>(null);
  const [apiConfigOverrides, setApiConfigOverrides] = useState<
    Record<string, { baseVersion: number; config: QaCaseApiValidationConfig | undefined }>
  >({});

  // Zendesk OAuth + Zendesk Account (direct API call) session state
  const [connectedOAuth, setConnectedOAuth] = useState<ConnectedZendeskOAuth | null>(null);
  const [manualOAuthKey, setManualOAuthKey] = useState("");
  const [zendeskAccountSession, setZendeskAccountSession] =
    useState<SignedInZendeskAccount | null>(null);
  const [browserAccountSignedIn, setBrowserAccountSignedIn] = useState<
    Partial<Record<BrowserAccountProvider, boolean>>
  >({});
  const handleBrowserAccountStatusChange = useCallback(
    (provider: BrowserAccountProvider, signedIn: boolean) => {
      setBrowserAccountSignedIn((prev) =>
        prev[provider] === signedIn ? prev : { ...prev, [provider]: signedIn },
      );
    },
    [],
  );
  const [connectionsOpen, setConnectionsOpen] = useState(false);
  const [checkingBrowserAccounts, setCheckingBrowserAccounts] = useState(false);
  const browserAccountCheckInFlight = useRef(false);
  const [preparationSignIn, setPreparationSignIn] = useState<{
    providers: BrowserAccountProvider[];
    zendeskSite: string | null;
    error?: string;
    cancel: () => void;
    resume: () => void;
  } | null>(null);
  const [pendingBrowserRun, setPendingBrowserRun] = useState<{ payload: WorkbookRunRequest; missing: BrowserAccountProvider[] } | null>(null);
  const [runSetupError, setRunSetupError] = useState<string | null>(null);
  const [pendingRunPayload, setPendingRunPayload] = useState<(WorkbookRunRequest & {
    matchedSignals: string[];
    detectedSubdomain: string | null;
    requiresOAuth: boolean;
    requiresAccountLogin: boolean;
    apiCallSignals: string[];
    apiSubdomain: string | null;
  }) | null>(null);
  const [pendingAccountModalOpen, setPendingAccountModalOpen] = useState(false);
  const [accountSetupError, setAccountSetupError] = useState("");

  useEffect(() => {
    let active = true;
    fetch("/api/zendesk-session", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: SignedInZendeskAccount | { signedIn: false } | null) => {
        if (!active) return;
        if (data && data.signedIn === true) {
          setZendeskAccountSession(data);
        }
      })
      .catch(() => undefined);
    if (canEdit) {
      for (const provider of browserAccountProviderIds) {
        fetch(`/api/browser-account-session/${provider}`, { cache: "no-store" })
          .then((res) => (res.ok ? res.json() : null))
          .then((data: { signedIn?: boolean } | null) => {
            if (!active || !data) return;
            setBrowserAccountSignedIn((prev) => ({
              ...prev,
              [provider]: Boolean(data.signedIn),
            }));
          })
          .catch(() => undefined);
      }
    }
    return () => {
      active = false;
    };
  }, [canEdit]);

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
    () => liveOutcomes?.base === initialOutcomes ? { ...initialOutcomes, ...liveOutcomes.outcomes } : initialOutcomes,
    [initialOutcomes, liveOutcomes],
  );
  const hasRunCertifications = cases.some((item) => certifications[item.id]?.length);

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

  const effectiveIncludedWorksheets = useMemo(() => {
    if (includedWorksheets === null) return null;
    if (includedWorksheets.length === 0) return [];
    const valid = includedWorksheets.filter((name) => availableWorksheets.includes(name));
    if (valid.length === 0) return null;
    if (valid.length === availableWorksheets.length) return null;
    return valid;
  }, [includedWorksheets, availableWorksheets]);

  const isWorksheetSubsetActive = effectiveIncludedWorksheets !== null;

  const resetViewOnFilterChange = useCallback(() => {
    setSelected([]);
    setCasePage(1);
    setExcludedListOpen(false);
    setInlineRun(null);
    setMessage("");
    setError("");
    setPreparationActivity(null);
    setPrepVerificationSummary(null);
  }, []);

  const toggleWorksheetIncluded = useCallback(
    (sheetName: string) => {
      resetViewOnFilterChange();
      setIncludedWorksheets((current) => {
        const base = current === null ? availableWorksheets : current;
        const exists = base.includes(sheetName);
        const next = exists
          ? base.filter((name) => name !== sheetName)
          : [...base, sheetName];
        if (
          next.length === availableWorksheets.length
          && availableWorksheets.every((name) => next.includes(name))
        ) {
          return null;
        }
        return next;
      });
    },
    [availableWorksheets, resetViewOnFilterChange],
  );

  const matchesFileAndWorksheetScope = useCallback(
    (item: LibraryCase) => {
      if (fileFilter !== "all") {
        const itemFile = item.content.sourceFile?.trim() || "";
        if (fileFilter === MANUAL_FILE_FILTER) {
          if (itemFile) return false;
        } else if (itemFile !== fileFilter) {
          return false;
        }
      }
      if (effectiveIncludedWorksheets !== null) {
        const sheet = item.content.sourceSheet?.trim() || "";
        if (!sheet || !effectiveIncludedWorksheets.includes(sheet)) return false;
      }
      return true;
    },
    [fileFilter, effectiveIncludedWorksheets],
  );

  const effectiveCases = useMemo(
    () =>
      cases.map((item) => {
        const override = apiConfigOverrides[item.id];
        if (!override || override.baseVersion !== item.current_version) {
          return item;
        }
        const nextContent: QaCaseContent = { ...item.content };
        if (override.config) {
          nextContent.apiValidation = override.config;
        } else {
          delete nextContent.apiValidation;
        }
        return { ...item, content: nextContent };
      }),
    [cases, apiConfigOverrides],
  );

  const active = useMemo(() => effectiveCases.filter((item) => !item.retired), [effectiveCases]);
  const retiredCount = cases.length - active.length;
  const scopedCasesForCounts = useMemo(
    () => (showRetired ? cases.filter((item) => item.retired) : active),
    [cases, active, showRetired],
  );

  const prepFor = useCallback(
    (item: LibraryCase) =>
      prepared[item.id]?.version === item.current_version ? prepared[item.id] : undefined,
    [prepared],
  );

  // Refresh older Facebook results when the required setup has changed.
  useEffect(() => {
    if (!canEdit) return;
    const stale = active.filter(item => {
      const result = prepFor(item);
      return result && (result.browserQuestions?.some(q => q.field === "Message text" || q.field === "Requester ID" || q.sharedKey === "facebook test page")
        || (result.status === "READY" && /\bfacebook\b/i.test([item.content.channel, item.content.steps, item.content.testData].join(" "))));
    });
    if (!stale.length) return;
    const selected = socialRows(stale, environmentId)
      .filter(({ item, legacySocialPlan: plan }) => {
        if (!plan) return false;
        const prompts = prepFor(item)?.browserQuestions ?? [];
        if (prompts.some(q => q.field === "Requester ID")) return true;
        if (plan.operation === "Find social ticket") return false;
        return prompts.some(q => q.field === "Message text" || q.sharedKey === "facebook test page")
          || (plan.operation === "Post Facebook comment" && plan.questions.some(q => q.field === "URL"));
      })
      .map(({ item }) => item.id);
    if (!selected.length) return;
    const controller = new AbortController();
    void qaRequest<{ preparation: CasePreparation[] }>(path, {
      action: "prepare", selected, deterministicOnly: true, ...(environmentId ? { environmentId } : {}),
    }, controller.signal).then(({ preparation }) => {
      const current = readStoredPreparedCases(preparationScope);
      const refreshed = preparation.filter(entry => current[entry.id] === prepared[entry.id]
        && !entry.browserQuestions?.some(q => q.field === "Message text" || q.field === "Requester ID" || q.sharedKey === "facebook test page")
        && (entry.status !== "READY" || !entry.browserQuestions?.length));
      mergeStoredPreparedCases(preparationScope, refreshed);
    }).catch(() => {
      if (!controller.signal.aborted) setError("Could not refresh Facebook setup. Use Prepare to update these cases.");
    });
    return () => controller.abort();
  }, [active, canEdit, environmentId, path, preparationScope, prepared, prepFor]);

  const { visible, statusOptions } = useMemo(() => {
    const query = filter.trim().toLowerCase();
    const available = new Set<StatusFilter>(["all", "ready", "review", statusFilter]);
    if (retiredCount) available.add("retired");
    const visible = effectiveCases.filter((item) => {
      if (!matchesFileAndWorksheetScope(item)) return false;
      if (query) {
        const haystack = `${item.case_key} ${item.content.title} ${item.content.sourceFile ?? ""} ${item.content.sourceSheet ?? ""}`.toLowerCase();
        if (!haystack.includes(query)) return false;
      }
      if (item.retired) return showRetired;

      const label = compactPrepBadge(item, prepFor(item)).label;
      const result = currentCaseOutcome(item, outcomes)?.status;
      const needsSetup = label !== "Ready" && label !== "Skipped";
      const runStatus = !result ? "not_run"
        : result === "PASS" ? "passed"
          : isFailedResult(result) ? "failed"
            : result === "NEEDS_REVIEW" || result === "FLAKY" ? "run_review" : undefined;
      if (runStatus) available.add(runStatus);
      if (needsSetup && label !== "Review") available.add("needs_attention");

      return statusFilter === "all"
        || (statusFilter === "ready" && label === "Ready")
        || (statusFilter === "review" && label === "Review")
        || (statusFilter === "needs_attention" && needsSetup)
        || statusFilter === runStatus;
    });
    const statusOptions = (Object.keys(statusLabels) as StatusFilter[])
      .filter(value => available.has(value))
      .map(value => ({ value, label: statusLabels[value] }));
    return { visible, statusOptions };
  }, [effectiveCases, filter, matchesFileAndWorksheetScope, statusFilter, showRetired, retiredCount, outcomes, prepFor]);

  const visibleActive = useMemo(() => visible.filter((item) => !item.retired), [visible]);
  const caseBounds = getPaginationBounds(casePage, casePageSize, visible.length);
  const pagedVisible = paginateItems(visible, caseBounds.currentPage, casePageSize);
  const pagedVisibleActive = useMemo(
    () => pagedVisible.filter((item) => !item.retired),
    [pagedVisible],
  );
  const selectedActive = useMemo(
    () => selected.filter((id) => visibleActive.some((item) => item.id === id)),
    [selected, visibleActive],
  );
  const scopedActive = useMemo(
    () => active.filter(matchesFileAndWorksheetScope),
    [active, matchesFileAndWorksheetScope],
  );
  const searchScopedActive = useMemo(() => {
    const query = filter.trim().toLowerCase();
    if (!query) return scopedActive;
    return scopedActive.filter((item) =>
      `${item.case_key} ${item.content.title} ${item.content.steps} ${item.content.expected} ${item.content.channel ?? ""} ${item.content.sourceSheet ?? ""} ${item.content.sourceFile ?? ""}`
        .toLowerCase()
        .includes(query),
    );
  }, [scopedActive, filter]);
  const activePartition = useMemo(
    () => partitionSelectionForExecution(scopedActive, prepared),
    [scopedActive, prepared],
  );
  const visiblePartition = useMemo(
    () => partitionSelectionForExecution(visibleActive, prepared),
    [visibleActive, prepared],
  );
  const ready = activePartition.runnable;
  const selectedCases = useMemo(
    () => visibleActive.filter((item) => selectedActive.includes(item.id)),
    [visibleActive, selectedActive],
  );
  const selectedPartition = useMemo(
    () => partitionSelectionForExecution(selectedCases, prepared),
    [selectedCases, prepared],
  );
  const failedActiveIds = useMemo(
    () =>
      searchScopedActive
        .filter(item => isFailedResult(currentCaseOutcome(item, outcomes)?.status))
        .map((item) => item.id),
    [searchScopedActive, outcomes],
  );
  const selectedReady = useMemo(
    () => selectedPartition.runnable.map((item) => item.id),
    [selectedPartition.runnable],
  );
  const hasRunSelection = selectedActive.length > 0;
  const bulkRunIds = hasRunSelection ? selectedReady : ready.map((item) => item.id);
  const excludedExecutionCases = useMemo(
    () =>
      hasRunSelection
        ? selectedPartition.excluded
        : activePartition.excluded.filter((entry) => Boolean(prepFor(entry.item))),
    [hasRunSelection, selectedPartition.excluded, activePartition.excluded, prepFor],
  );
  const actionableExcludedCases = useMemo(
    () =>
      excludedExecutionCases.filter(
        (entry) => entry.kind === "qa_actionable" || entry.kind === "structural_error",
      ),
    [excludedExecutionCases],
  );
  const nonActionableExcludedCount =
    excludedExecutionCases.length - actionableExcludedCases.length;

  const connectedZendeskSubdomain = environmentId ? undefined : zendeskAccountSession?.subdomain ?? connectedOAuth?.subdomain;
  const setupRows = useMemo(
    () => socialRows(scopedActive, environmentId, connectedZendeskSubdomain),
    [scopedActive, environmentId, connectedZendeskSubdomain],
  );
  const hasSharedSetup = useMemo(
    () => setupRows.some(row => row.needsDestination !== null || row.isFollowUp),
    [setupRows],
  );
  const openResolutionStartingAt = useCallback(
    (targetCaseId: string) => {
      const withQuestions: string[] = [];
      const withoutQuestions: string[] = [];
      for (const entry of actionableExcludedCases) {
        if (entry.item.id === targetCaseId) continue;
        if ((prepFor(entry.item)?.browserQuestions?.length ?? 0) > 0) {
          withQuestions.push(entry.item.id);
        } else {
          withoutQuestions.push(entry.item.id);
        }
      }
      setPreparationReview({ ids: [targetCaseId, ...withQuestions, ...withoutQuestions] });
    },
    [actionableExcludedCases, prepFor],
  );

  const openCaseResolution = useCallback(
    (entry: (typeof excludedExecutionCases)[number]) => {
      openResolutionStartingAt(entry.item.id);
    },
    [openResolutionStartingAt],
  );

  const openBulkResolution = useCallback(() => {
    if (actionableExcludedCases.length === 0) return;
    if (
      setupRows.some(row => row.needsDestination !== null)
      && actionableExcludedCases.some(entry => setupRows.some(row => row.item.id === entry.item.id && row.needsDestination !== null))
    ) {
      setSharedSetupOpen(true);
      return;
    }
    if (actionableExcludedCases.length === 1) {
      openResolutionStartingAt(actionableExcludedCases[0]!.item.id);
      return;
    }
    const withQuestions: string[] = [];
    const withoutQuestions: string[] = [];
    for (const entry of actionableExcludedCases) {
      if ((prepFor(entry.item)?.browserQuestions?.length ?? 0) > 0) {
        withQuestions.push(entry.item.id);
      } else {
        withoutQuestions.push(entry.item.id);
      }
    }
    setPreparationReview({ ids: [...withQuestions, ...withoutQuestions] });
  }, [actionableExcludedCases, openResolutionStartingAt, prepFor, setupRows]);
  const isBulkRunning = isRunning && (runInitiator === "all" || runInitiator === "selected");
  const allPageSelected =
    pagedVisibleActive.length > 0 && pagedVisibleActive.every((item) => selected.includes(item.id));
  const allVisibleSelected =
    visibleActive.length > 0 && visibleActive.every((item) => selected.includes(item.id));
  const preparationIds = selectedActive.length ? selectedActive : visibleActive.map((item) => item.id);

  const hasActiveFilters =
    Boolean(filter.trim())
    || fileFilter !== "all"
    || isWorksheetSubsetActive
    || statusFilter !== "all";

  // Workbook preview processing & Zendesk OAuth detection across workbook + saved active cases
  const processingResult = useMemo(() => {
    if (!parsedWorkbook || !selectedSheetName) return null;
    return processParsedWorksheet(parsedWorkbook, {
      sheetName: selectedSheetName,
      caseRowsOnly: true,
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
    const casesAuth = detectCaseListAuthRequirements(active.map((item) => item.content));
    return {
      requiresZendeskOAuth: workbookAuth.requiresZendeskOAuth || casesAuth.requiresZendeskOAuth,
      zendeskSubdomain: workbookAuth.zendeskSubdomain ?? casesAuth.zendeskSubdomain,
      matchedSignals: Array.from(
        new Set([...workbookAuth.matchedSignals, ...casesAuth.matchedSignals]),
      ),
      requiresZendeskAccountLogin:
        workbookAuth.requiresZendeskAccountLogin || casesAuth.requiresZendeskAccountLogin,
      zendeskApiSubdomain:
        casesAuth.zendeskApiSubdomain ?? workbookAuth.zendeskApiSubdomain ?? casesAuth.zendeskSubdomain,
      apiCallSignals: Array.from(
        new Set([...workbookAuth.apiCallSignals, ...casesAuth.apiCallSignals]),
      ),
      requiresZendeskTransferAgent: Boolean(casesAuth.requiresZendeskTransferAgent),
    };
  }, [parsedWorkbook, active]);

  const isLocalParsing = parsingPhase !== "idle";
  const isBusy = busy || preparing || isRunning || isLocalParsing || checkingBrowserAccounts;
  const isXlsxFile = Boolean(selectedFile?.name.toLocaleLowerCase().endsWith(".xlsx"));
  const needsAutomaticMappingFix = Boolean(processingResult?.needsMappingConfirmation);

  const resetWorkbookPreview = useCallback(() => {
    uploadSeqRef.current += 1;
    dispatchImportLifecycle({ type: "RESET" });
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

  const requestPreparation = useCallback(async (selected: unknown[], signal?: AbortSignal) => {
    const body = { action: "prepare", selected, checkAccounts: true, ...(environmentId ? { environmentId } : {}) };
    let promptedZendeskSite: string | null = null;
    for (;;) {
      const response = await qaRequest<{ preparation?: CasePreparation[]; zendeskAccount?: SignedInZendeskAccount | null; signIn?: { providers: BrowserAccountProvider[]; zendeskSite: string | null } }>(path, body, signal);
      if (response.preparation) return { preparation: response.preparation };
      const signIn = response.signIn;
      if (!signIn || (!signIn.providers.length && !signIn.zendeskSite)) throw new Error("The server did not return preparation results.");
      signal?.throwIfAborted();
      if (response.zendeskAccount !== undefined) setZendeskAccountSession(response.zendeskAccount);
      const promptingZendesk = signIn.zendeskSite && !signIn.providers.length;
      const error = promptingZendesk && signIn.zendeskSite === promptedZendeskSite ? "Workbench could not find a saved session for this site. Sign in again to continue preparation." : undefined;
      if (promptingZendesk) promptedZendeskSite = signIn.zendeskSite;
      await new Promise<void>((resolve, reject) => {
        const finish = (cancelled: boolean) => { signal?.removeEventListener("abort", cancel); setPreparationSignIn(null); if (cancelled) reject(new DOMException("Preparation cancelled.", "AbortError")); else resolve(); };
        const cancel = () => finish(true);
        signal?.addEventListener("abort", cancel, { once: true });
        setPreparationSignIn({ ...signIn, error, cancel, resume: () => finish(false) });
      });
    }
  }, [path, environmentId]);
      });
    }
  }, [path, environmentId]);

  const prepareReviewCase = useCallback(async (id: string, signal?: AbortSignal, peerIds?: readonly string[]) => {
    try {
      const selectedIds = peerIds?.length ? [...new Set([id, ...peerIds])] : [id];
      const { preparation } = await requestPreparation(selectedIds, signal);
      const result = preparation.find(item => item.id === id);
      if (!result) throw new Error("Workbench did not return setup details for this case.");
      mergeStoredPreparedCases(projectId, environmentId, preparation);
      return result;
    } finally {
      router.refresh();
    }
  }, [requestPreparation, projectId, environmentId, router]);

  const submit = useCallback(
    async (
      body: Record<string, unknown> | FormData,
      notice: string,
      review?: { editId?: string; run?: WorkbookRunRequest; uploadSeq?: number },
    ) => {
      const importSeq = body instanceof FormData ? (review?.uploadSeq ?? uploadSeqRef.current) : undefined;
      const selection = !(body instanceof FormData) && body.action === "prepare" && Array.isArray(body.selected)
        ? new Set(body.selected) : null;
      const activity = selection
        ? {
          startedAt: Date.now(),
          cases: active.filter(item => selection.has(item.id)).map(item => ({ id: item.id, key: item.case_key })),
        }
        : null;
      const signal = activity ? startPreparation(activity) : undefined;
      setPreparationActivity(null);
      setBusy(true);
      setMessage("");
      setError("");
      try {
        const response: {
          data?: string | number;
          deleted?: boolean;
          retiredCount?: number;
          credentialReviewCount?: number;
          vaultedCredentialCount?: number;
          sourceFile?: string;
          sheetsProcessed?: string[];
          separatedCount?: number;
          generatedIdentityCount?: number;
          completeSheet?: string;
          otherFilesDetected?: string[];
          conversationConflicts?: readonly unknown[];
          preparation?: CasePreparation[];
          importedCaseIds?: string[];
          skippedUnchangedCount?: number;
        } = selection ? await requestPreparation([...selection], signal) : await qaRequest(path, body, signal);
        if (response.preparation) {
          const preparation = response.preparation;
          if (activity) setPreparationActivity({ ...activity, outcome: { results: preparation } });
          mergeStoredPreparedCases(preparationScope, preparation);
          const summaryCounts = { deterministic: 0, ai: 0, cached: 0 };
          for (const entry of preparation) {
            if (entry.verificationSource === "ai") summaryCounts.ai += 1;
            else if (entry.verificationSource === "cached") summaryCounts.cached += 1;
            else summaryCounts.deterministic += 1;
          }
          setPrepVerificationSummary(summaryCounts);
          const passed = preparation.filter((item) => item.status === "READY").length;
          const skipped = preparation.filter((item) => item.status === "SKIPPED").length;
          const reviewIds = preparation
            .filter(
              (item) =>
                (item.status !== "READY" || item.rewritten)
                && item.status !== "SKIPPED"
                && item.status !== "UNSUPPORTED",
            )
            .map((item) => item.id);
          const setupIds = preparation.filter(item => item.browserQuestions?.length || item.rewritten).map(item => item.id);
          if (review?.run ? reviewIds.length : setupIds.length) {
            setPreparationReview(
              (current) =>
                current ?? {
                  ids: review?.run ? reviewIds : setupIds,
                  ...(review?.run ? { runReady: review.run } : {}),
                },
            );
          }
          setMessage(
            `${passed} ready for execution, ${preparation.length - passed - skipped} need attention, ${skipped} configured to skip.`,
          );
          return preparation;
        }

        if (response.deleted && typeof response.data === "string") {
          setSelected((current) => current.filter((id) => id !== response.data));
          setDeletionTarget(null);
          setDeleteConfirmText("");
          setMessage("Test case permanently deleted.");
          router.refresh();
          return;
        }

        if (typeof response.retiredCount === "number" && !(body instanceof FormData) && Array.isArray(body.selected)) {
          const retiredIds = new Set(body.selected);
          setSelected((current) => current.filter((id) => !retiredIds.has(id)));
          setRetirement(null);
          const count = response.retiredCount;
          setMessage(count === 0 ? "These cases were already retired." : `${count} ${count === 1 ? "case" : "cases"} retired.`);
          router.refresh();
          return;
        }

        if (typeof response.data === "number") {
          if (importSeq !== undefined && uploadSeqRef.current !== importSeq) {
            return;
          }
          if (importSeq !== undefined) {
            dispatchImportLifecycle({
              type: "SAVE_SUCCEEDED",
              uploadSeq: importSeq,
              importedCount: response.data,
              skippedUnchangedCount: response.skippedUnchangedCount,
              sheetsProcessed: response.sheetsProcessed,
            });
          }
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
          const conflictCount = response.conversationConflicts?.length ?? 0;
          const conflictNotice =
            conflictCount > 0
              ? ` ${conflictCount} structured chat ${conflictCount === 1 ? "case" : "cases"} kept existing configuration pending review.`
              : "";
          const generatedCount = response.generatedIdentityCount ?? 0;
          const generatedNotice = generatedCount > 0
            ? ` Saved ${generatedCount} ${generatedCount === 1 ? "case" : "cases"} as drafts with temporary IDs or titles.`
            : "";
          const completeSheetNotice = response.completeSheet
            ? ` Imported "${response.completeSheet}" because it covers every case ID and fits the 500-case import limit.`
            : "";
          const skippedUnchangedNotice =
            (response.skippedUnchangedCount ?? 0) > 0
              ? ` Skipped ${response.skippedUnchangedCount} unchanged ${response.skippedUnchangedCount === 1 ? "case" : "cases"} (preserved existing versions & AI prep).`
              : "";
          setMessage(
            response.data === 0 && (response.skippedUnchangedCount ?? 0) > 0
              ? `All ${response.skippedUnchangedCount} cases in ${response.sourceFile ?? "workbook"} matched existing project cases — nothing re-imported (0 AI tokens used).`
              : `${response.data} ${response.data === 1 ? "case" : "cases"} loaded from ${response.sourceFile ?? "workbook"}${sheetsNote}.${skippedUnchangedNotice}${separatedNote}${vaultNotice}${reviewNotice}${conflictNotice}${generatedNotice}${completeSheetNotice}`,
          );
          if (response.sourceFile) {
            setFileFilter(response.sourceFile);
            setIncludedWorksheets(null);
            setStatusFilter("all");
          }
          setTestCasesSectionOpen(true);
          router.refresh();
          if (response.importedCaseIds?.length) {
            void qaRequest<{ preparation: CasePreparation[] }>(path, {
              action: "prepare",
              selected: response.importedCaseIds,
              deterministicOnly: true,
              ...(environmentId ? { environmentId } : {}),
            }).then(({ preparation }) => {
              mergeStoredPreparedCases(preparationScope, preparation, {
                onlyIfNewerVersion: true,
              });
              setPrepVerificationSummary({
                deterministic: preparation.length,
                ai: 0,
                cached: 0,
              });
            }).catch(() => {
              setMessage(current => `${current} Use Prepare to review the imported cases.`);
            });
          }
          return;
        }

        const savedVaultNotice =
          (response.vaultedCredentialCount ?? 0) > 0
            ? ` ${response.vaultedCredentialCount} credential${response.vaultedCredentialCount === 1 ? "" : "s"} extracted & encrypted in vault.`
            : "";
        setMessage(`${notice}${savedVaultNotice}`);
        if (review?.editId) {
          await prepareReviewCase(review.editId).catch(cause => {
            setMessage(`Test case saved. ${cause instanceof Error ? cause.message : "Check the case setup again."}`);
          });
        } else {
          router.refresh();
        }
        setEditor(null);
        setInitialFocusRequirement(undefined);
        setRetirement(null);
      } catch (cause) {
        if (activity && (signal?.aborted || (cause instanceof DOMException && cause.name === "AbortError"))) {
          setPreparationActivity({ ...activity, outcome: { cancelled: true } });
          setMessage("Preparation cancelled.");
          return;
        }
        const errorMessage = cause instanceof Error ? cause.message : "Unable to update the case library.";
        if (importSeq !== undefined) {
          if (uploadSeqRef.current !== importSeq) return;
          dispatchImportLifecycle({
            type: "SAVE_FAILED",
            uploadSeq: importSeq,
            error: errorMessage,
          });
        }
        if (activity) setPreparationActivity({ ...activity, outcome: { error: errorMessage } });
        setError(errorMessage);
      } finally {
        if (signal) finishPreparation(signal);
        setBusy(false);
      }
    },
    [path, projectId, router, environmentId, preparationScope, prepareReviewCase, requestPreparation, active, startPreparation, finishPreparation],
  );

  async function saveSharedSetup(updates: Map<string, QaCaseContent>, ids: string[]) {
    const saved: string[] = [];
    try {
      for (const [id, content] of updates) {
        const item = active.find(entry => entry.id === id);
        if (!item) throw new Error("The case list has changed. Refresh it and try again.");
        await qaRequest(path, { action: "save", id, key: item.case_key, version: item.current_version, content });
        saved.push(item.case_key);
      }
    } catch (cause) {
      if (saved.length) router.refresh();
      const detail = cause instanceof Error ? cause.message : "Unable to save setup.";
      throw new Error(saved.length ? "Saved " + saved.join(", ") + ". " + detail : detail);
    }
    setSharedSetupOpen(false);
    router.refresh();
    await submit({ action: "prepare", selected: ids }, "");
  }

  const importWorkbookFile = useCallback(
    async (
      file: File,
      sheetName?: string,
      options?: { skipPreview?: boolean; skipUnchanged?: boolean; uploadSeq?: number },
    ) => {
      const seq = options?.uploadSeq ?? uploadSeqRef.current;
      if (!options?.skipPreview && cases.length > 0) {
        setBusy(true);
        setError("");
        dispatchImportLifecycle({ type: "SAVE_STARTED", uploadSeq: seq });
        try {
          const previewForm = new FormData();
          previewForm.set("workbook", file);
          previewForm.set("previewOnly", "1");
          if (sheetName) previewForm.set("sheetName", sheetName);

          const preview = await qaRequest<{
            preview?: boolean;
            sourceFile: string;
            sheetsProcessed: string[];
            conversationConflicts?: readonly unknown[];
            credentialReviewCount?: number;
            diff?: {
              totalIncoming: number;
              unchangedCount: number;
              modifiedCount: number;
              addedCount: number;
            };
          }>(path, previewForm);

          if (uploadSeqRef.current !== seq) return;

          if (
            preview.diff
            && (preview.diff.unchangedCount > 0 || preview.diff.modifiedCount > 0)
          ) {
            dispatchImportLifecycle({ type: "PREVIEW_PENDING", uploadSeq: seq });
            setPendingImportPreview({
              file,
              ...(sheetName ? { sheetName } : {}),
              sourceFile: preview.sourceFile ?? file.name,
              sheetsProcessed: preview.sheetsProcessed ?? [],
              conversationConflicts: preview.conversationConflicts?.length ?? 0,
              credentialReviewCount: preview.credentialReviewCount ?? 0,
              diff: preview.diff,
              skipUnchanged: preview.diff.unchangedCount > 0,
            });
            return;
          }
        } catch (cause) {
          if (uploadSeqRef.current !== seq) return;
          const errorMessage = cause instanceof Error ? cause.message : "Unable to preview workbook changes.";
          dispatchImportLifecycle({ type: "SAVE_FAILED", uploadSeq: seq, error: errorMessage });
          setError(errorMessage);
          return;
        } finally {
          setBusy(false);
        }
      }

      if (uploadSeqRef.current !== seq) return;
      dispatchImportLifecycle({ type: "SAVE_STARTED", uploadSeq: seq });
      const formData = new FormData();
      formData.set("workbook", file);
      if (sheetName) {
        formData.set("sheetName", sheetName);
      }
      if (options?.skipUnchanged) {
        formData.set("skipUnchanged", "1");
      }
      await submit(formData, "Workbook cases loaded.", { uploadSeq: seq });
    },
    [cases.length, path, submit],
  );

  const handleWorkbookSelected = useCallback(
    async (file: File) => {
      const seq = uploadSeqRef.current + 1;
      uploadSeqRef.current = seq;
      dispatchImportLifecycle({ type: "FILE_SELECTED", uploadSeq: seq });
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
      dispatchImportLifecycle({ type: "PARSE_STARTED", uploadSeq: seq });

      try {
        const parsed = await parseBrowserWorkbookFile(file, {
          onReadProgress: (percent) => {
            if (uploadSeqRef.current === seq) setReadProgress(percent);
          },
          onStageChange: (stage) => {
            if (uploadSeqRef.current === seq) setParsingPhase(stage);
          },
        });
        if (uploadSeqRef.current !== seq) return;

        setParsingPhase("validating");
        processParsedWorksheet(parsed, { sheetName: parsed.selectedSheetName });
        setParsedWorkbook(parsed);
        setSelectedSheetName(parsed.selectedSheetName);
        dispatchImportLifecycle({ type: "PARSE_SUCCEEDED", uploadSeq: seq });

        const detectedOrigins = extractWorkbookOrigins(parsed);
        if (detectedOrigins.length > 0) {
          setAllowedOrigins((current) => mergeOriginStrings(current, detectedOrigins));
        }

        if (canEdit && file.name.toLocaleLowerCase().endsWith(".xlsx")) {
          setParsingPhase("importing");
          await importWorkbookFile(file, undefined, { uploadSeq: seq });
        }
      } catch (err) {
        if (uploadSeqRef.current !== seq) return;
        if (err instanceof WorkbookImportError) {
          const nonRecoverableCodes = new Set([
            "UNSUPPORTED_EXTENSION",
            "EMPTY_FILE",
            "FILE_TOO_LARGE",
            "BINARY_AS_CSV",
            "MALFORMED_XLSX",
            "MALFORMED_XLS",
          ]);
          dispatchImportLifecycle({ type: "PARSE_FAILED", uploadSeq: seq, error: err.message });
          setParseError({
            message: err.message,
            remediation: err.remediation,
            recoverable: !nonRecoverableCodes.has(err.code),
          });
        } else {
          const fallbackMsg = "The selected file could not be read as a valid Excel or CSV workbook.";
          dispatchImportLifecycle({ type: "PARSE_FAILED", uploadSeq: seq, error: fallbackMsg });
          setParseError({
            message: fallbackMsg,
            remediation: "Verify the file is not corrupted or password-protected and try again.",
            recoverable: true,
          });
        }
      } finally {
        if (uploadSeqRef.current === seq) {
          setParsingPhase("idle");
          setReadProgress(null);
        }
      }
    },
    [canEdit, importWorkbookFile],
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
      payload: WorkbookRunRequest,
      oauthOverrides?: { oauthKey?: string; oauthSessionId?: string; zendeskSubdomain?: string },
    ) => {
      const interactionId = crypto.randomUUID();
      const effectiveKey = (oauthOverrides?.oauthKey ?? manualOAuthKey).trim();
      const effectiveSession = (oauthOverrides?.oauthSessionId ?? connectedOAuth?.sessionId ?? "").trim();
      const effectiveSubdomain = (
        oauthOverrides?.zendeskSubdomain
        ?? connectedOAuth?.subdomain
        ?? zendeskAccountSession?.subdomain
        ?? projectAuthRequirements.zendeskApiSubdomain
        ?? projectAuthRequirements.zendeskSubdomain
        ?? ""
      ).trim();
      const targetIds = payload.selected;

      setPreparationActivity(null);
      setBusy(true);
      setIsRunning(true);
      setRunningLabel(payload.label);
      setRunningCaseIds(targetIds);
      setRunInitiator(payload.initiator);
      setActiveInteractionId(interactionId);
      setActiveProgress(null);
      setActiveTwoFactorChallenge(null);
      setError("");
      setMessage("");
      startActiveRun({
        interactionId,
        fileName: payload.label,
        totalCases: targetIds.length,
        projectId,
      });

      let completedSummary:
        | {
          runId: string;
          projectId: string;
          fileName: string | null;
          passed: number;
          failed: number;
          review: number;
          other: number;
        }
        | undefined;
      try {
        const response = await qaRequest<{ data: string; run?: InlineRunResult; status?: "CANCELLED" }>(path, {
          action: "run",
          selected: targetIds,
          ...(environmentId ? { environmentId } : {}),
          interactionId,
          ...(!requiresEnvironment && allowedOrigins.trim() ? { allowedOrigins: allowedOrigins.trim() } : {}),
          ...(!requiresEnvironment && effectiveKey ? { zendeskOAuthKey: effectiveKey } : {}),
          ...(!requiresEnvironment && !effectiveKey && effectiveSession ? { zendeskOAuthSessionId: effectiveSession } : {}),
          ...(!requiresEnvironment && effectiveSubdomain ? { zendeskSubdomain: effectiveSubdomain } : {}),
        });

        const run = response.run;
        if (run) {
          setInlineRun(run);
          setLiveOutcomes((current) => {
            const next = { ...(current?.base === initialOutcomes ? current.outcomes : {}) };
            for (const row of run.cases) {
              next[row.caseId] = {
                version: row.version,
                status: row.status,
                runId: run.runId,
                ...(row.apiValidation ? { apiValidation: row.apiValidation } : {}),
              };
            }
            return { base: initialOutcomes, outcomes: next };
          });
          const c = run.counts;
          completedSummary = {
            runId: run.runId,
            projectId,
            fileName: payload.label,
            passed: c.PASS ?? 0,
            failed: (c.FAIL ?? 0) + (c.ERROR ?? 0) + (c.BLOCKED ?? 0),
            review: (c.NEEDS_REVIEW ?? 0) + (c.FLAKY ?? 0),
            other: c.SKIPPED ?? 0,
          };
          setMessage(
            `Test run completed: ${c.PASS ?? 0} passed · ${c.FAIL ?? 0} failed${(c.NEEDS_REVIEW ?? 0) > 0 ? ` · ${c.NEEDS_REVIEW} needs review` : ""} · ${c.FLAKY ?? 0} flaky · ${(c.ERROR ?? 0) + (c.BLOCKED ?? 0)} error/blocked.`,
          );
          router.refresh();
          window.setTimeout(() => {
            resultsSection.current?.scrollIntoView({ behavior: "smooth", block: "start" });
          }, 100);
        } else if (response.status === "CANCELLED") {
          setMessage("Run cancelled.");
          router.refresh();
        } else {
          setMessage("The run was picked up by the queue worker. Open Runs & History to follow it.");
          router.refresh();
        }
      } catch (cause) {
        const msg = cause instanceof Error ? cause.message : "Test execution failed.";
        if (/^Select .+ together with .+ to verify its ticket in the same run\.$/i.test(msg)) {
          setRunSetupError(msg);
        } else {
          setError(msg);
        }
      } finally {
        setIsRunning(false);
        setBusy(false);
        setRunningLabel(null);
        setRunningCaseIds([]);
        setRunInitiator(null);
        setActiveInteractionId(null);
        setActiveProgress(null);
        setActiveTwoFactorChallenge(null);
        finishActiveRun(interactionId, completedSummary);
      }
    },
    [path, projectId, allowedOrigins, environmentId, requiresEnvironment, manualOAuthKey, connectedOAuth, zendeskAccountSession, projectAuthRequirements, router, initialOutcomes, startActiveRun, finishActiveRun],
  );

  const allApiEnabledCases = useMemo(
    () => active.filter((item) => item.content.apiValidation?.enabled === true),
    [active],
  );

  const selectedApiEnabledCases = useMemo(
    () =>
      allApiEnabledCases.filter((item) => selectedActive.includes(item.id)),
    [allApiEnabledCases, selectedActive],
  );

  const showSeparateApiResultColumn = useMemo(
    () =>
      allApiEnabledCases.length > 0
      || active.some((item) => Boolean(currentCaseOutcome(item, outcomes)?.apiValidation?.enabled))
      || Boolean(inlineRun?.cases.some((c) => c.apiValidation?.enabled)),
    [allApiEnabledCases.length, active, outcomes, inlineRun],
  );

  const apiFieldsModalCase = useMemo(
    () =>
      apiFieldsModalCaseId
        ? effectiveCases.find((item) => item.id === apiFieldsModalCaseId && !item.retired) ?? null
        : null,
    [apiFieldsModalCaseId, effectiveCases],
  );

  const handleToggleCaseApiValidation = useCallback(
    async (item: LibraryCase, nextEnabled: boolean) => {
      if (isBusy || togglingApiCaseId) return;
      const existingCfg = item.content.apiValidation;
      const hints = detectPredefinedApiFieldHints(item.content);
      const nextConfig: QaCaseApiValidationConfig | undefined = nextEnabled
        ? {
          enabled: true,
          ...(existingCfg?.subdomain ? { subdomain: existingCfg.subdomain } : {}),
          fields:
            existingCfg?.fields && existingCfg.fields.length > 0
              ? existingCfg.fields
              : hints.suggestedRules,
        }
        : existingCfg?.fields?.length || existingCfg?.subdomain
          ? {
            ...existingCfg,
            enabled: false,
          }
          : undefined;

      setApiConfigOverrides((prev) => ({
        ...prev,
        [item.id]: { baseVersion: item.current_version, config: nextConfig },
      }));
      setTogglingApiCaseId(item.id);
      setError("");
      try {
        await qaRequest(path, {
          action: "bulk_update_api_validation",
          caseIds: [item.id],
          apiValidation: nextConfig ?? null,
        });
        router.refresh();
      } catch (cause) {
        setApiConfigOverrides((prev) => {
          const copy = { ...prev };
          delete copy[item.id];
          return copy;
        });
        setError(
          cause instanceof Error ? cause.message : "Unable to update API validation toggle.",
        );
      } finally {
        setTogglingApiCaseId(null);
      }
    },
    [isBusy, togglingApiCaseId, path, router],
  );

  const handleSaveApiValidationFields = useCallback(
    async ({
      caseIds,
      config,
    }: {
      caseIds: string[];
      config: QaCaseApiValidationConfig;
    }) => {
      setError("");
      setMessage("");
      setApiConfigOverrides((prev) => {
        const next = { ...prev };
        for (const id of caseIds) {
          const found = effectiveCases.find((c) => c.id === id);
          if (found) {
            next[id] = { baseVersion: found.current_version, config };
          }
        }
        return next;
      });
      await qaRequest(path, {
        action: "bulk_update_api_validation",
        caseIds,
        apiValidation: config,
      });
      setMessage(
        caseIds.length > 1
          ? `Saved predefined API validation fields across ${caseIds.length} test cases.`
          : "Saved predefined API validation fields.",
      );
      router.refresh();
    },
    [effectiveCases, path, router],
  );

  async function startRun(payload: WorkbookRunRequest, confirmingZendesk = false) {
    if (isBusy || browserAccountCheckInFlight.current || !payload.selected.length) return;
    if (payload.initiator === "single" && !confirmingZendesk) {
      const item = active.find(candidate => candidate.id === payload.selected[0]);
      if (item?.content.dependencies?.requires?.length) return reviewOrRunCases([item], true);
    }
    const targetCases = effectiveCases.filter((item) => payload.selected.includes(item.id));
    const missingDep = findMissingDynamicDependency(
      targetCases,
      effectiveCases,
      environmentId || undefined,
      zendeskAccountSession?.subdomain ?? connectedOAuth?.subdomain ?? null,
    );
    if (missingDep) {
      setRunSetupError(missingDep.message);
      return;
    }
    const targetUsesEnvironmentVars = targetCases.some(
      (item) => !item.content.skipReason?.trim() && caseUsesEnvironmentVariables(item.content),
    );
    if (!environmentId && targetUsesEnvironmentVars) {
      setRunSetupError("Select a project environment before running cases that use environment variables such as {{BASE_URL}}.");
      return;
    }
    browserAccountCheckInFlight.current = true;
    setCheckingBrowserAccounts(true);
    setError("");
    setAccountSetupError("");
    let authReq: WorkbookAuthRequirements;
    let hasZendeskAccount: boolean;
    try {
      const { missing, zendesk, zendeskAccount, hasZendeskAccount: signedIn, requiresTransferAgent, hasTransferAgent, missingIdentities } = await qaRequest<{
        missing: BrowserAccountProvider[];
        zendesk: WorkbookAuthRequirements;
        zendeskAccount: SignedInZendeskAccount | null;
        hasZendeskAccount: boolean;
        requiresTransferAgent?: boolean;
        hasTransferAgent?: boolean;
        missingIdentities?: Array<{ alias: string; reason: string }>;
      }>(path, {
        action: "check_browser_accounts",
        selected: payload.selected,
        ...(environmentId ? { environmentId } : {}),
      });
      if (zendesk.requiresZendeskAccountLogin && !environmentId) setZendeskAccountSession(zendeskAccount);
      if (missingIdentities && missingIdentities.length > 0) {
        const aliasSummary = missingIdentities.map((m) => `"${m.alias}" (${m.reason})`).join("; ");
        const msg = `Connect required Zendesk identity alias(es) in Connections before running: ${aliasSummary}`;
        if (confirmingZendesk) setAccountSetupError(msg);
        else setRunSetupError(msg);
        return;
      }
      if (missing.length) {
        setPendingAccountModalOpen(false);
        setPendingRunPayload(null);
        setPendingBrowserRun({ payload, missing });
        return;
      }
      if (requiresTransferAgent && !hasTransferAgent && !environmentId) {
        setPendingAccountModalOpen(false);
        setPendingRunPayload(null);
        setConnectionsOpen(true);
        setRunSetupError("Connect Agent B (Transfer Only) in Connections before running 2-agent Omnichannel routing tests.");
        return;
      }
      authReq = zendesk;
      hasZendeskAccount = signedIn;
    } catch (cause) {
      const details = cause instanceof Error ? cause.message : "Unable to check the required sign-ins.";
      if (confirmingZendesk) setAccountSetupError(details);
      else setRunSetupError(details);
      return;
    } finally {
      browserAccountCheckInFlight.current = false;
      setCheckingBrowserAccounts(false);
    }
    if (environmentId) {
      void executeRunDirect(payload);
      return;
    }
    const prompts = resolveMissingAuthPrompts(authReq, {
      hasOAuthConnection: Boolean(manualOAuthKey.trim() || (connectedOAuth
        && (!authReq.zendeskSubdomain || connectedOAuth.subdomain === authReq.zendeskSubdomain))),
      hasAccountSession: hasZendeskAccount,
    });
    if (confirmingZendesk && prompts.needsAccountLogin) {
      setAccountSetupError("Workbench could not verify a saved session for this site. Sign in again from this popup and wait for Workbench to confirm the connection.");
      return;
    }
    if (prompts.needsAccountLogin || prompts.needsOAuth) {
      setPendingRunPayload({
        ...payload,
        matchedSignals: authReq.matchedSignals,
        detectedSubdomain: authReq.zendeskSubdomain,
        requiresOAuth: prompts.needsOAuth,
        requiresAccountLogin: prompts.needsAccountLogin,
        apiCallSignals: authReq.apiCallSignals,
        apiSubdomain: authReq.zendeskStaffSubdomain ?? authReq.zendeskApiSubdomain ?? authReq.zendeskSubdomain,
      });
      setPendingAccountModalOpen(prompts.needsAccountLogin);
      return;
    }
    setPendingAccountModalOpen(false);
    setPendingRunPayload(null);
    const verifiedSite = authReq.zendeskStaffSubdomain ?? authReq.zendeskApiSubdomain;
    const savedBrowserOnly = verifiedSite && hasZendeskAccount && !authReq.requiresStrictOAuthToken;
    void executeRunDirect(payload, savedBrowserOnly ? {
      zendeskSubdomain: verifiedSite,
      ...(connectedOAuth && connectedOAuth.subdomain !== verifiedSite ? { oauthSessionId: "" } : {}),
    } : undefined);
  }

  function runPreparedSubset(
    request: WorkbookRunRequest,
    targets: LibraryCase[],
    checked: Record<string, CasePreparation>,
    allowedIds = request.selected,
  ) {
    const { selected: eligible, excluded, errors } = preparedBulkSelection(targets, checked, allowedIds);
    const selected = readyDependencySelection(request.requestedIds, eligible, targets);
    if (request.requestedIds && !selected.length) {
      setMessage("The requested cases need review. No prerequisites were run on their own.");
      return;
    }
    if (excluded.length) {
      const details = excluded.map(item => {
        const result = checked[item.id];
        const reason = item.content.draft ? "Draft"
          : result?.version !== item.current_version ? "Preparation required"
          : result.status === "READY" ? "Not selected for this run" : result.status;
        return item.case_key + " - " + (errors.get(item.case_key.trim().toLowerCase()) ?? result?.reasons[0] ?? reason);
      }).join("\n");
      const notice = excluded.length + " excluded from this run.\n" + details;
      setMessage(notice);
      if (!selected.length || !window.confirm(notice + "\n\nRun only the " + selected.length + " ready cases?")) return;
    }
    if (selected.length) void startRun({ ...request, selected, label: "Ready cases (" + selected.length + ")" });
  }

  function reviewOrRunBulk() {
    return reviewOrRunCases(hasRunSelection ? selectedCases : scopedActive, hasRunSelection);
  }

  async function reviewOrRunCases(requested: LibraryCase[], explicit: boolean) {
    let targets = requested;
    if (explicit) {
      const prereqCheck = resolveMissingPrerequisites(
        targets.map((item) => item.id),
        active,
      );
      if (prereqCheck.missingCases.length > 0) {
        const missingKeys = prereqCheck.missingCases.map((c) => c.case_key).join(", ");
        const mutationNote = prereqCheck.includesMutatingPrerequisite
          ? "\n\nNote: One or more included prerequisites perform sandbox mutations or email submissions."
          : "";
        const include = window.confirm(
          `Selected cases depend on unselected prerequisite(s): ${missingKeys}.${mutationNote}\n\nInclude prerequisite(s) and run in dependency order?`,
        );
        if (!include) return;
      }
      const byId = new Map(active.map((c) => [c.id, c]));
      targets = prereqCheck.orderedIds
        .map((id) => byId.get(id))
        .filter((item): item is LibraryCase => Boolean(item));
    }
    // A dependent prepared alone can have a cached INVALID result at the same version.
    const missing = targets.filter(item => !item.content.draft && !item.content.skipReason?.trim() &&
      (!prepFor(item) || (item.content.dependencies?.requires?.length && prepFor(item)?.status !== "READY")));
    const runReady: WorkbookRunRequest = {
      selected: targets.map(item => item.id),
      ...(targets.length > requested.length ? { requestedIds: requested.map(item => item.id) } : {}),
      label: explicit
        ? `Selected cases (${targets.length})`
        : isWorksheetSubsetActive
          ? `${effectiveIncludedWorksheets.length} selected ${effectiveIncludedWorksheets.length === 1 ? "worksheet" : "worksheets"} (${targets.length})`
          : fileFilter !== "all"
            ? `Filtered workbook cases (${bulkRunIds.length})`
            : `All ready cases (${bulkRunIds.length})`,
      initiator: explicit ? "selected" : "all",
    };
    if (missing.length) {
      const preparation = await submit({ action: "prepare", selected: targets.filter(item => !item.content.draft).map(item => item.id) }, "", { run: runReady });
      if (
        preparation?.length
        && preparation.every(
          (item) =>
            (item.status === "READY" && !item.rewritten)
            || item.status === "SKIPPED"
            || item.status === "UNSUPPORTED",
        )
      ) {
        const checked = Object.fromEntries(preparation.map(item => [item.id, item]));
        runPreparedSubset(runReady, targets, checked);
      }
      return;
    }
    const reviewIds = targets.filter(item => {
      const status = prepFor(item)?.status;
      return status && status !== "READY" && status !== "SKIPPED" && status !== "UNSUPPORTED";
    }).map(item => item.id);
    if (reviewIds.length) {
      setPreparationReview({ ids: reviewIds, runReady });
      return;
    }
    runPreparedSubset(runReady, targets, prepared);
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

  const visibleReadyCount = visiblePartition.runnable.length;
  const attentionCount = visibleActive.filter((item) => {
    const prep = prepFor(item);
    if (prep?.status === "READY" && (!item.content.draft || isReadyImportedDraft(item, prep))) {
      return false;
    }
    if (prep?.status === "SKIPPED" || (!prep && item.content.skipReason?.trim())) {
      return false;
    }
    return true;
  }).length;

  const detectedConnections = useMemo(
    () => detectWorkbookConnections(active.map((item) => item.content)),
    [active],
  );

  const missingPromptsForBadge = resolveMissingAuthPrompts(projectAuthRequirements, {
    hasOAuthConnection: Boolean(requiresEnvironment || connectedOAuth || manualOAuthKey.trim()),
    hasAccountSession: Boolean(zendeskAccountSession),
  });
  const missingConnectionLabels = useMemo(() => {
    const labels: string[] = [];
    if (missingPromptsForBadge.needsAccountLogin) {
      labels.push(CONNECTION_CATALOG.zendesk_account.label);
    }
    if (missingPromptsForBadge.needsOAuth) {
      labels.push(CONNECTION_CATALOG.zendesk_oauth.label);
    }
    if (detectedConnections.email_smtp.detected && !emailAccount) {
      labels.push(CONNECTION_CATALOG.email_smtp.label);
    }
    for (const provider of browserAccountProviderIds) {
      if (detectedConnections[provider].detected && !browserAccountSignedIn[provider]) {
        labels.push(CONNECTION_CATALOG[provider].label);
      }
    }
    return labels;
  }, [
    missingPromptsForBadge.needsAccountLogin,
    missingPromptsForBadge.needsOAuth,
    detectedConnections,
    emailAccount,
    browserAccountSignedIn,
  ]);
  const missingConnCount = missingConnectionLabels.length;
  const hasAnyConnection = Boolean(
    zendeskAccountSession ||
    connectedOAuth ||
    manualOAuthKey.trim() ||
    emailAccount ||
    Object.values(browserAccountSignedIn).some(Boolean),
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

  const isUploadExpanded = uploadSectionOpen || isLocalParsing || parseError !== null;

  return (
    <div className="space-y-4">
      {/* Collapsible Section 1: Upload Workbook */}
      {canEdit && (
        <section
          aria-label="Upload workbook section"
          className="overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-primary)] shadow-[var(--card-shadow)]"
        >
          <button
            type="button"
            onClick={() => setUploadSectionOpen((prev) => !prev)}
            aria-expanded={isUploadExpanded}
            className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-[var(--surface-secondary)]/35"
          >
            <div className="flex min-w-0 flex-wrap items-center gap-2.5">
              <Upload className="h-4 w-4 shrink-0 text-[var(--primary)]" aria-hidden="true" />
              <span className="text-sm font-semibold text-[var(--text-primary)]">
                Upload Workbook
              </span>
              {selectedFileMeta ? (
                <Badge variant="muted" className="max-w-[260px] truncate text-[11px]">
                  {selectedFileMeta.name}
                </Badge>
              ) : (
                <span className="text-xs text-[var(--text-muted)]">
                  Import .xlsx or .csv test cases
                </span>
              )}
            </div>
            <span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-[var(--text-secondary)]">
              {isUploadExpanded ? "Hide" : "Expand"}
              {isUploadExpanded ? (
                <ChevronDown className="h-4 w-4" aria-hidden="true" />
              ) : (
                <ChevronRight className="h-4 w-4" aria-hidden="true" />
              )}
            </span>
          </button>

          {isUploadExpanded && (
            <div className="space-y-4 border-t border-[var(--border-subtle)] p-4">
              <div ref={dropzoneRef}>
                <FileDropzone
                  selectedFileName={selectedFileMeta?.name ?? null}
                  hasError={parseError !== null}
                  isParsing={isBusy}
                  onFileSelected={(file) => {
                    setUploadSectionOpen(true);
                    void handleWorkbookSelected(file);
                  }}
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
                    showMetrics={false}
                    showWorksheetSelector={false}
                    importStatus={importLifecycle.status}
                    subtitle={resolveImportLifecycleSubtitle(importLifecycle, {
                      isXlsxFile,
                      sheetCount: parsedWorkbook.sheetNames.length,
                    })}
                    onRetryImport={
                      selectedFile && isXlsxFile && canEdit
                        ? () => void importWorkbookFile(selectedFile, undefined, { uploadSeq: uploadSeqRef.current })
                        : undefined
                    }
                    retryDisabled={isBusy}
                    onReplaceFile={handleReplaceFileAction}
                    onDismiss={resetWorkbookPreview}
                    dismissDisabled={isBusy}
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
                  ) : null}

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

                  {(() => {
                    const actionableIssues = processingResult.allIssues.filter(
                      (issue) => issue.severity === "error" || issue.severity === "warning",
                    );
                    return actionableIssues.length > 0 ? (
                      <ValidationPanel issues={actionableIssues} />
                    ) : null;
                  })()}
                </div>
              ) : null}
            </div>
          )}
        </section>
      )}

      {/* Feedback Alerts */}
      {(message || effectivePrepSummary) && (
        <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-3.5 py-2.5">
          <div className="flex flex-wrap items-center gap-2">
            {message && (
              <p className="text-xs font-medium text-[var(--status-pass-fg)]">
                {message}
              </p>
            )}
            {effectivePrepSummary && (
              <div className="flex flex-wrap items-center gap-1.5">
                {effectivePrepSummary.deterministic > 0 && (
                  <Badge
                    variant="muted"
                    className="border-[var(--status-pass-border)] bg-[var(--status-pass-bg)] text-[10.5px] text-[var(--status-pass-fg)]"
                    title="Validated deterministically using built-in rules — 0 OpenAI tokens used."
                  >
                    {effectivePrepSummary.deterministic} Deterministic · 0 AI tokens
                  </Badge>
                )}
                {effectivePrepSummary.cached > 0 && (
                  <Badge
                    variant="muted"
                    className="border-sky-500/35 bg-sky-500/10 text-[10.5px] text-sky-600 dark:text-sky-300"
                    title="Reused previously verified AI preparation from cache — 0 OpenAI tokens used."
                  >
                    {effectivePrepSummary.cached} Cached · 0 AI tokens
                  </Badge>
                )}
                {effectivePrepSummary.ai > 0 && (
                  <Badge
                    variant="gold"
                    className="text-[10.5px]"
                    title="Prepared using OpenAI for ambiguous or natural-language steps."
                  >
                    {effectivePrepSummary.ai} AI-verified
                  </Badge>
                )}
              </div>
            )}
          </div>
          {effectivePrepSummary && (
            <Link
              href={`/projects/${projectId}`}
              className="shrink-0 text-xs font-medium text-[var(--link-accent)] hover:text-[var(--link-accent-hover)] hover:underline"
            >
              View Token Usage →
            </Link>
          )}
        </div>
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

      {/* Non-blocking Certified Project Warning */}
      {isCertified && (
        <Alert variant="warning">
          <ShieldAlert className="h-4 w-4" aria-hidden="true" />
          <AlertTitle>This project is already certified</AlertTitle>
          <AlertDescription>
            Further edits, workbook imports, retirements, deletions, or test runs should be
            treated carefully as they may differ from the certified snapshot.
          </AlertDescription>
        </Alert>
      )}
      {!isCertified && hasRunCertifications && (
        <Alert variant="warning">
          <ShieldAlert className="h-4 w-4" aria-hidden="true" />
          <AlertTitle>Some test cases in this project are covered by a certified run</AlertTitle>
          <AlertDescription>
            Certification applies to the case version in that run. Edited versions need a new certified run.
          </AlertDescription>
        </Alert>
      )}
      {certificationsUnavailable && (
        <Alert variant="warning">
          <AlertCircle className="h-4 w-4" aria-hidden="true" />
          <AlertDescription>Run certification history is unavailable. Refresh the page to try again.</AlertDescription>
        </Alert>
      )}

      {/* Section B: Dedicated Main Workflow Actions */}
      {canEdit && (requiresEnvironment || environments.length > 0) && (
        <div className="space-y-2 rounded-lg border p-4">
          <div className="space-y-0.5">
            <Label htmlFor="project-run-environment">Run environment (optional)</Label>
            <p className="text-xs text-[var(--text-secondary)]">
              Only required when selected test cases use environment variables such as{" "}
              <code>{"{{BASE_URL}}"}</code>. Leave unselected to run cases with their literal URLs.
            </p>
          </div>
          {environments.length ? (
            <SelectField
              id="project-run-environment"
              aria-label="Run environment"
              placeholder="Select an environment"
              className="max-w-md flex-1"
              value={environmentId}
              disabled={isBusy}
              onValueChange={(next) => {
                setSelectedEnvironment(next);
                savePreparationEnvironment({ userId, projectId, environmentId: next });
                setPrepVerificationSummary(null);
                setError("");
              }}
              options={[
                { value: "", label: "No environment (use case URLs directly)" },
                ...environments.map((environment) => ({
                  value: environment.id,
                  label: `${environment.name} (${environment.base_url})`,
                })),
              ]}
            />
          ) : (
            <p className="text-sm text-[var(--text-secondary)]">
              <Link href={`/projects/${projectId}/environments`} className="underline underline-offset-4">Add a project environment</Link> to use variables like <code>{"{{BASE_URL}}"}</code>.
            </p>
          )}
        </div>
      )}
      {canEdit && (
        <section
          aria-label="Test case actions"
          className="space-y-2.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-4 py-3 shadow-[var(--card-shadow)]">
            <div className="flex min-w-0 flex-wrap items-center gap-2.5">
              <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                Test Cases
              </h2>
              {failedActiveIds.length > 0 && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={isRunning}
                  title={missingConnCount > 0 ? `${missingConnCount} detected connection${missingConnCount === 1 ? "" : "s"} not connected: ${missingConnectionLabels.join(", ")}` : "Manage account connections for your test cases"}
                  onClick={() => setConnectionsOpen(true)}
                  className={missingConnCount > 0 ? "border-[var(--status-flaky-border)] text-[var(--text-primary)]" : undefined}
                >
                  <Plug className="h-3.5 w-3.5" aria-hidden="true" />
                  Connections
                  {missingConnCount > 0 ? <span aria-label={`${missingConnCount} required`} className="inline-flex h-4 min-w-[1rem] items-center justify-center rounded-full bg-[var(--status-flaky-fg)] px-1 text-[10px] font-bold text-[var(--bg-deep)]">{missingConnCount}</span> : hasAnyConnection ? <span aria-hidden="true" className="h-2 w-2 rounded-full bg-[var(--status-pass-fg)]" /> : null}
                </Button>
                <CaseTemplateDialog projectId={projectId} triggerLabel="Templates" />
                <Button type="button" size="sm" variant={ready.length === 0 && preparationIds.length > 0 ? "secondary" : "outline"} disabled={isBusy || !preparationIds.length} title={`Prepare ${selectedActive.length || preparationIds.length} eligible test case(s) for browser automation`} onClick={() => void submit({ action: "prepare", selected: resolveMissingPrerequisites(preparationIds, active).orderedIds }, "")}>
                  <WandSparkles className="h-3.5 w-3.5" aria-hidden="true" /> Prepare
                </Button>
                  disabled={isBusy}
                  title="Filter and select failed or blocked cases"
                  onClick={() => {
                    setStatusFilter("failed");
                    setCasePage(1);
                    setSelected(failedActiveIds);
                  }}
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  Failed ({failedActiveIds.length})
                </Button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {/* Utility: Connections */}
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={isRunning}
                title={
                  missingConnCount > 0
                    ? `${missingConnCount} detected connection${missingConnCount === 1 ? "" : "s"} not connected: ${missingConnectionLabels.join(", ")}`
                    : "Manage account connections for your test cases"
                }
                onClick={() => setConnectionsOpen(true)}
                className={
                  missingConnCount > 0
                    ? "border-[var(--status-flaky-border)] text-[var(--text-primary)]"
                    : undefined
                }
              >
                <Plug className="h-3.5 w-3.5" aria-hidden="true" />
                Connections
                {missingConnCount > 0 ? (
                  <span
                    aria-label={`${missingConnCount} required`}
                    className="inline-flex h-4 min-w-[1rem] items-center justify-center rounded-full bg-[var(--status-flaky-fg)] px-1 text-[10px] font-bold text-[var(--bg-deep)]"
                  >
                    {missingConnCount}
                  </span>
                ) : hasAnyConnection ? (
                  <span
                    aria-hidden="true"
                    className="h-2 w-2 rounded-full bg-[var(--status-pass-fg)]"
                  />
                ) : null}
              </Button>

              {/* Utility: Templates */}
              <CaseTemplateDialog projectId={projectId} triggerLabel="Templates" />

              {canEdit && hasSharedSetup && (
                <Button type="button" size="sm" variant="outline" disabled={isBusy} onClick={() => setSharedSetupOpen(true)}>
                  <Settings2 className="h-3.5 w-3.5" aria-hidden="true" />Shared setup
                </Button>
              )}

              {/* Secondary: Prepare */}
              <Button
                type="button"
                size="sm"
                variant={
                  ready.length === 0 && preparationIds.length > 0
                    ? "secondary"
                    : "outline"
                }
                disabled={isBusy || !preparationIds.length}
                title={`Prepare ${selectedActive.length || preparationIds.length} eligible test case(s) for browser automation`}
                onClick={() =>
                  void submit({ action: "prepare", selected: preparationIds }, "")
                }
              >
                {preparing ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  : <WandSparkles className="h-3.5 w-3.5" aria-hidden="true" />}
                {preparing ? "Preparing..." : "Prepare"}
              </Button>

              {/* Secondary: Add */}
              <Button
                type="button"
                size="sm"
                variant={cases.length === 0 ? "default" : "outline"}
                disabled={isBusy}
                title="Create a new custom test case"
                onClick={() => setEditor("new")}
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                Add
              </Button>

              <Button
                type="button"
                size="sm"
                disabled={isBusy || (!bulkRunIds.length && !(hasRunSelection ? selectedCases : visibleActive).length)}
                onClick={reviewOrRunBulk}
              >
                {isBulkRunning ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Play className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                {isBulkRunning
                  ? "Running…"
                  : bulkRunIds.length && (!hasRunSelection || !selectedPartition.unprepared.length)
                    ? hasRunSelection
                      ? `Run selected (${bulkRunIds.length})`
                      : isWorksheetSubsetActive
                        ? `Run ${effectiveIncludedWorksheets.length} ${effectiveIncludedWorksheets.length === 1 ? "sheet" : "sheets"} (${bulkRunIds.length})`
                        : fileFilter !== "all"
                          ? `Run workbook (${bulkRunIds.length})`
                          : `Run all (${bulkRunIds.length})`
                    : "Check run setup"}
              </Button>
            </div>
          </div>

          {missingConnCount > 0 && (
            <div
              role="status"
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--status-flaky-border)] bg-[var(--status-flaky-bg)]/70 px-3.5 py-2 text-xs text-[var(--text-primary)]"
            >
              <span className="flex items-center gap-2">
                <AlertTriangle
                  className="h-3.5 w-3.5 shrink-0 text-[var(--status-flaky-fg)]"
                  aria-hidden="true"
                />
                <span>
                  {missingConnectionLabels.length === 1
                    ? `${missingConnectionLabels[0]} is needed by test cases in this project.`
                    : `${missingConnectionLabels.slice(0, -1).join(", ")} and ${missingConnectionLabels[missingConnectionLabels.length - 1]} are needed by test cases in this project.`}
                </span>
              </span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7 px-2.5 text-xs"
                onClick={() => setConnectionsOpen(true)}
              >
                Connections
              </Button>
            </div>
          )}
        </section>
      )}

      {/* Inline Test Run Results (runs directly here without navigating away) */}
      {inlineRun && (
        <div ref={resultsSection} className="scroll-mt-24">
          <InlineRunResultsPanel
            key={inlineRun.runId}
            projectId={projectId}
            run={inlineRun}
            casesById={new Map(cases.map((c) => [c.id, c]))}
            decryptedByToken={decryptedByToken}
            onRevealTokens={revealVaultTokens}
            canEdit={canEdit}
            onDismiss={() => setInlineRun(null)}
          />
        </div>
      )}

      {/* Collapsible Section 2: Test Case Table & Filters */}
      <section
        aria-label="Test cases table section"
        className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-primary)] shadow-[var(--card-shadow)]"
      >
        <button
          type="button"
          onClick={() => setTestCasesSectionOpen((prev) => !prev)}
          aria-expanded={testCasesSectionOpen}
          className={`flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-[var(--surface-secondary)]/35 ${testCasesSectionOpen ? "rounded-t-xl" : "rounded-xl"}`}
        >
          <div className="flex min-w-0 flex-wrap items-center gap-2.5">
            <Table2 className="h-4 w-4 shrink-0 text-[var(--primary)]" aria-hidden="true" />
            <span className="text-sm font-semibold text-[var(--text-primary)]">
              Test Case Table
            </span>
            <Badge variant="muted" className="tabular-nums text-[11px]">
              {hasActiveFilters
                ? `${visible.length} of ${cases.length} shown`
                : `${cases.length} ${cases.length === 1 ? "case" : "cases"}`}
            </Badge>
            <span className="text-xs tabular-nums text-[var(--status-pass-fg)]">
              {visibleReadyCount} ready
            </span>
            {attentionCount > 0 && (
              <span className="text-xs tabular-nums text-[var(--status-flaky-fg)]">
                {attentionCount} need attention
              </span>
            )}
            {selectedActive.length > 0 && (
              <Badge variant="muted" className="tabular-nums text-[11px]">
                {selectedActive.length} selected
              </Badge>
            )}
          </div>
          <span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-[var(--text-secondary)]">
            {testCasesSectionOpen ? "Hide" : "Expand"}
            {testCasesSectionOpen ? (
              <ChevronDown className="h-4 w-4" aria-hidden="true" />
            ) : (
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            )}
          </span>
        </button>

        {testCasesSectionOpen && (
          <div className="space-y-3 border-t border-[var(--border-subtle)] p-4">
            {/* Compact Single-Row Filter Toolbar */}
            <div aria-label="Test case filters" className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative min-w-[200px] max-w-xs flex-1">
                  <Search
                    className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]"
                    aria-hidden="true"
                  />
                  <Input
                    className="h-9 pl-8 text-xs"
                    aria-label="Search test cases"
                    placeholder="Search cases, files, or sheets…"
                    value={filter}
                    onChange={(event) => {
                      setFilter(event.target.value);
                      resetViewOnFilterChange();
                    }}
                  />
                </div>

                {availableSourceFiles.files.length + (availableSourceFiles.hasManual ? 1 : 0) > 1 && (
                  <SelectField
                    aria-label="Filter by workbook"
                    className="h-9 w-52 text-xs"
                    value={fileFilter}
                    onValueChange={(next) => {
                      setFileFilter(next);
                      setIncludedWorksheets(null);
                      resetViewOnFilterChange();
                    }}
                    options={[
                      { value: "all", label: `All workbooks (${scopedCasesForCounts.length})` },
                      ...availableSourceFiles.files.map((fileName) => {
                        const count = scopedCasesForCounts.filter(
                          (c) => (c.content.sourceFile?.trim() || "") === fileName,
                        ).length;
                        return {
                          value: fileName,
                          label: `${fileName} (${count})`,
                        };
                      }),
                      ...(availableSourceFiles.hasManual
                        ? [
                          {
                            value: MANUAL_FILE_FILTER,
                            label: `Custom cases (${scopedCasesForCounts.filter((c) => !c.content.sourceFile?.trim()).length})`,
                          },
                        ]
                        : []),
                    ]}
                  />
                )}

                {availableWorksheets.length > 0 && (
                  <div ref={worksheetMenuRef} className="relative">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      aria-haspopup="menu"
                      aria-expanded={worksheetMenuOpen}
                      aria-label="Select worksheets to include"
                      onClick={() => setWorksheetMenuOpen((prev) => !prev)}
                      className={
                        isWorksheetSubsetActive
                          ? "h-9 gap-1.5 border-[var(--primary)]/50 bg-[var(--primary)]/10 px-3 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--primary)]/15"
                          : "h-9 gap-1.5 px-3 text-xs font-normal text-[var(--text-primary)]"
                      }
                    >
                      <FileSpreadsheet className="h-3.5 w-3.5 shrink-0 opacity-75" aria-hidden="true" />
                      <span className="max-w-[160px] truncate">
                        {effectiveIncludedWorksheets === null
                          ? `Worksheets: All (${availableWorksheets.length})`
                          : effectiveIncludedWorksheets.length === 0
                            ? "Worksheets: None"
                            : effectiveIncludedWorksheets.length === 1
                              ? `Sheet: ${effectiveIncludedWorksheets[0]}`
                              : `Worksheets: ${effectiveIncludedWorksheets.length}/${availableWorksheets.length}`}
                      </span>
                      <ChevronDown className="h-3.5 w-3.5 shrink-0 opacity-60" aria-hidden="true" />
                    </Button>

                    {worksheetMenuOpen && (
                      <div
                        role="dialog"
                        aria-label="Worksheets to include"
                        className="absolute left-0 top-full z-30 mt-1.5 w-72 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-2 shadow-lg"
                      >
                        <div className="mb-1.5 flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-1.5 pb-1.5">
                          <span className="text-[11px] font-semibold text-[var(--text-secondary)]">
                            Include in table &amp; run
                          </span>
                          {availableWorksheets.length > 1 && (
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                className="rounded px-1.5 py-0.5 text-[11px] font-medium text-[var(--primary)] hover:bg-[var(--surface-secondary)]"
                                onClick={() => {
                                  setIncludedWorksheets(null);
                                  resetViewOnFilterChange();
                                }}
                              >
                                All
                              </button>
                              <button
                                type="button"
                                className="rounded px-1.5 py-0.5 text-[11px] font-medium text-[var(--text-muted)] hover:bg-[var(--surface-secondary)] hover:text-[var(--text-secondary)]"
                                onClick={() => {
                                  setIncludedWorksheets([]);
                                  resetViewOnFilterChange();
                                }}
                              >
                                None
                              </button>
                            </div>
                          )}
                        </div>
                        <div className="max-h-60 space-y-0.5 overflow-y-auto">
                          {availableWorksheets.map((sheetName) => {
                            const checked =
                              effectiveIncludedWorksheets === null
                              || effectiveIncludedWorksheets.includes(sheetName);
                            const count = scopedCasesForCounts.filter((c) => {
                              if (fileFilter !== "all") {
                                const itemFile = c.content.sourceFile?.trim() || "";
                                if (fileFilter === MANUAL_FILE_FILTER) {
                                  if (itemFile) return false;
                                } else if (itemFile !== fileFilter) {
                                  return false;
                                }
                              }
                              return (c.content.sourceSheet?.trim() || "") === sheetName;
                            }).length;
                            return (
                              <label
                                key={sheetName}
                                className="flex cursor-pointer select-none items-center justify-between gap-2 rounded-md px-2 py-1.5 text-xs transition-colors hover:bg-[var(--surface-secondary)]/60"
                              >
                                <span className="flex min-w-0 items-center gap-2">
                                  <input
                                    type="checkbox"
                                    className="h-3.5 w-3.5 shrink-0 cursor-pointer rounded accent-[var(--primary)]"
                                    checked={checked}
                                    onChange={() => toggleWorksheetIncluded(sheetName)}
                                  />
                                  <span className="truncate text-[var(--text-primary)]" title={sheetName}>
                                    {sheetName}
                                  </span>
                                </span>
                                <span className="shrink-0 tabular-nums text-[11px] text-[var(--text-muted)]">
                                  {count}
                                </span>
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                <SelectField
                  aria-label="Filter by status or outcome"
                  className="h-9 w-40 text-xs"
                  value={statusFilter}
                  onValueChange={next => {
                    setStatusFilter(next as StatusFilter);
                    resetViewOnFilterChange();
                  }}
                  options={statusOptions}
                />

                <label
                  className={
                    showApiCheckColumn
                      ? "inline-flex h-9 cursor-pointer select-none items-center gap-1.5 rounded-md border border-[var(--primary)]/45 bg-[var(--primary)]/10 px-3 text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--primary)]/15"
                      : "inline-flex h-9 cursor-pointer select-none items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-3 text-xs text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-secondary)]/50 hover:text-[var(--text-primary)]"
                  }
                  title="Show or hide the optional API Check (Beta) column in the table"
                >
                  <input
                    type="checkbox"
                    className="h-3.5 w-3.5 cursor-pointer rounded accent-[var(--primary)]"
                    checked={showApiCheckColumn}
                    onChange={(event) => setShowApiCheckColumn(event.target.checked)}
                  />
                  <span>API Check</span>
                  {allApiEnabledCases.length > 0 ? (
                    <span className="tabular-nums text-[11px] opacity-75">
                      ({allApiEnabledCases.length})
                    </span>
                  ) : (
                    <Badge variant="gold" className="px-1 py-0 text-[9.5px]">
                      Beta
                    </Badge>
                  )}
                </label>

                {hasActiveFilters && !(fileFilter !== "all" || isWorksheetSubsetActive || statusFilter !== "all") && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-9 px-2.5 text-xs text-[var(--text-secondary)]"
                    onClick={() => {
                      setFilter("");
                      resetViewOnFilterChange();
                    }}
                  >
                    Clear
                  </Button>
                )}
              </div>

              {/* Active Filter Chips (only shown when filters are narrowing the table/run scope) */}
              {(fileFilter !== "all" || isWorksheetSubsetActive || statusFilter !== "all") && (
                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  {fileFilter !== "all" && (
                    <span className="inline-flex items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/60 px-2.5 py-0.5 text-[11px] text-[var(--text-primary)]">
                      <span className="max-w-[200px] truncate" title={fileFilter === MANUAL_FILE_FILTER ? "Custom cases" : fileFilter}>
                        {fileFilter === MANUAL_FILE_FILTER ? "Custom cases" : fileFilter}
                      </span>
                      <button
                        type="button"
                        aria-label="Remove workbook filter"
                        className="rounded-full p-0.5 text-[var(--text-muted)] hover:bg-[var(--surface-secondary)] hover:text-[var(--text-primary)]"
                        onClick={() => {
                          setFileFilter("all");
                          setIncludedWorksheets(null);
                          resetViewOnFilterChange();
                        }}
                      >
                        <X className="h-3 w-3" aria-hidden="true" />
                      </button>
                    </span>
                  )}

                  {effectiveIncludedWorksheets !== null && effectiveIncludedWorksheets.length === 0 && (
                    <span className="inline-flex items-center gap-1 rounded-full border border-[var(--status-flaky-border)] bg-[var(--status-flaky-bg)]/60 px-2.5 py-0.5 text-[11px] text-[var(--text-primary)]">
                      <span>No worksheets selected</span>
                      <button
                        type="button"
                        aria-label="Include all worksheets"
                        className="rounded-full p-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                        onClick={() => {
                          setIncludedWorksheets(null);
                          resetViewOnFilterChange();
                        }}
                      >
                        <X className="h-3 w-3" aria-hidden="true" />
                      </button>
                    </span>
                  )}

                  {effectiveIncludedWorksheets !== null && effectiveIncludedWorksheets.map((sheetName) => (
                    <span
                      key={sheetName}
                      className="inline-flex items-center gap-1 rounded-full border border-[var(--primary)]/35 bg-[var(--primary)]/10 px-2.5 py-0.5 text-[11px] font-medium text-[var(--text-primary)]"
                    >
                      <span className="max-w-[180px] truncate" title={sheetName}>
                        {sheetName}
                      </span>
                      <button
                        type="button"
                        aria-label={`Exclude worksheet ${sheetName}`}
                        className="rounded-full p-0.5 text-[var(--text-muted)] hover:bg-[var(--primary)]/15 hover:text-[var(--text-primary)]"
                        onClick={() => toggleWorksheetIncluded(sheetName)}
                      >
                        <X className="h-3 w-3" aria-hidden="true" />
                      </button>
                    </span>
                  ))}

                  {statusFilter !== "all" && (
                    <span className="inline-flex items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/60 px-2.5 py-0.5 text-[11px] text-[var(--text-primary)]">
                      <span>
                        Status:{" "}
                        {statusLabels[statusFilter]}
                      </span>
                      <button
                        type="button"
                        aria-label="Clear status filter"
                        className="rounded-full p-0.5 text-[var(--text-muted)] hover:bg-[var(--surface-secondary)] hover:text-[var(--text-primary)]"
                        onClick={() => {
                          setStatusFilter("all");
                          resetViewOnFilterChange();
                        }}
                      >
                        <X className="h-3 w-3" aria-hidden="true" />
                      </button>
                    </span>
                  )}

                  <button
                    type="button"
                    className="px-1.5 py-0.5 text-[11px] font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                    onClick={() => {
                      setFilter("");
                      setFileFilter("all");
                      setIncludedWorksheets(null);
                      setStatusFilter("all");
                      resetViewOnFilterChange();
                    }}
                  >
                    Clear all
                  </button>
                </div>
              )}
            </div>

            {/* Cross-page selection summary banner */}
            {canEdit && selectedActive.length > 0 && (
              <div
                role="status"
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/50 px-3.5 py-2 text-xs text-[var(--text-secondary)]"
              >
                <span>
                  <strong className="font-semibold text-[var(--text-primary)] tabular-nums">
                    {selectedActive.length}
                  </strong>{" "}
                  case{selectedActive.length === 1 ? "" : "s"} selected
                  {selectedReady.length !== selectedActive.length ? ` (${selectedReady.length} ready to run)` : ""}
                  {visibleActive.length > pagedVisibleActive.length
                    ? ` across pages (${pagedVisibleActive.filter((item) => selected.includes(item.id)).length} on this page)`
                    : ""}
                  .
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    disabled={isBusy}
                    className="h-7 px-2.5 text-xs"
                    onClick={reviewOrRunBulk}
                  >
                    {isBulkRunning ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <Play className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    {isBulkRunning
                      ? "Running…"
                      : selectedPartition.unprepared.length ? "Check run setup" : `Run selected (${selectedReady.length})`}
                  </Button>
                  {!allVisibleSelected && visibleActive.length > pagedVisibleActive.length ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={isBusy}
                      className="h-7 px-2.5 text-xs"
                      onClick={() => {
                        const ids = new Set(visibleActive.map((item) => item.id));
                        setSelected((current) => [...new Set([...current, ...ids])]);
                      }}
                    >
                      Select all {visibleActive.length} matching
                    </Button>
                  ) : null}
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={isBusy}
                    className="h-7 px-2.5 text-xs"
                    onClick={() => setSelected([])}
                  >
                    Clear selection
                  </Button>
                </div>
              </div>
            )}

            {/* Unified Compact Setup & Execution Exclusion Banner */}
            {canEdit && excludedExecutionCases.length > 0 && (
              <div
                role="status"
                className="rounded-xl border border-[var(--status-flaky-border)] bg-[var(--status-flaky-bg)]/60 px-3.5 py-2.5 text-xs text-[var(--text-primary)]"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <AlertTriangle
                      className="h-4 w-4 shrink-0 text-[var(--status-flaky-fg)]"
                      aria-hidden="true"
                    />
                    <span className="font-semibold">
                      {actionableExcludedCases.length > 0 ? (
                        <>
                          {actionableExcludedCases.length}{" "}
                          {hasRunSelection ? "selected " : ""}
                          case{actionableExcludedCases.length === 1 ? "" : "s"} need setup before running
                        </>
                      ) : (
                        <>
                          {excludedExecutionCases.length}{" "}
                          {hasRunSelection ? "selected " : ""}
                          case{excludedExecutionCases.length === 1 ? "" : "s"} excluded (skipped or unsupported)
                        </>
                      )}
                    </span>
                    {bulkRunIds.length > 0 && (
                      <span className="text-[var(--text-secondary)]">
                        · {bulkRunIds.length} ready case{bulkRunIds.length === 1 ? "" : "s"} can still run
                      </span>
                    )}
                    {actionableExcludedCases.length > 0 && nonActionableExcludedCount > 0 && (
                      <span className="text-[var(--text-secondary)]">
                        · {nonActionableExcludedCount} skipped/unsupported
                      </span>
                    )}
                  </div>

                  {/* Actions */}
                  <TableCell className="whitespace-nowrap text-right align-middle">
                    <div className="inline-flex items-center justify-end gap-1.5">
                      {canRunCase ? (
                        <Button size="sm" variant="secondary" disabled={isBusy} title={`Run ${item.case_key}`} onClick={() => startRun({ selected: [item.id], label: `${item.case_key} — ${item.content.title}`, initiator: "single" })}>
                          {isInActiveRun ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" /> : <Play className="h-3 w-3" aria-hidden="true" />}
                          {isInActiveRun ? (isActivelyExecuting ? "Running" : "Queued") : "Run"}
                        </Button>
                      ) : canPrepareCase ? (
                        <Button size="sm" variant="outline" disabled={isBusy} title={`Prepare ${item.case_key}`} onClick={() => void submit({ action: "prepare", selected: resolveMissingPrerequisites([item.id], active).orderedIds }, "")}><WandSparkles className="h-3 w-3" aria-hidden="true" /> Prepare</Button>
                      ) : canEdit && item.retired ? (
                        <Button size="sm" variant="outline" disabled={isBusy} onClick={() => void submit({ action: "restore", id: item.id }, "Case restored.")}>Restore</Button>
                      ) : (
                        <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                    </Button>
                  </div>
                </div>

                {excludedListOpen && (
                  <ul className="mt-2.5 space-y-1.5 border-t border-[var(--status-flaky-border)]/60 pt-2.5">
                    {excludedExecutionCases.map((entry) => {
                      const canResolve =
                        entry.kind === "qa_actionable" || entry.kind === "structural_error";
                      return (
                        <li
                          key={entry.item.id}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-2.5 py-1.5"
                        >
                          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                            <span className="font-mono text-[11px] font-semibold text-[var(--text-primary)]">
                              {entry.item.case_key}
                            </span>
                            <Badge
                              variant={
                                entry.kind === "platform_limitation" || entry.kind === "skipped"
                                  ? "muted"
                                  : "gold"
                              }
                              className="px-1.5 py-0 text-[10px]"
                            >
                              {entry.readinessLabel}
                            </Badge>
                            <span className="text-[var(--text-secondary)]">
                              {entry.reason}
                            </span>
                          </div>
                          {canResolve && (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              className="h-7 shrink-0 px-2.5 text-xs"
                              disabled={isBusy}
                              onClick={() => openCaseResolution(entry)}
                            >
                              Resolve
                            </Button>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            )}

            {/* Minimalist Test Case Table (content-aware column widths inside horizontal scroll container) */}
            <TableContainer
              className="case-library-table overflow-visible rounded-xl bg-[var(--surface-elevated)]"
              style={{ containerName: showApiCheckColumn ? "cases-with-api" : "cases" }}
            >
              <Table className="table-fixed" aria-label="Test case library">
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    {canEdit && (
                      <TableHead className="w-10 text-center" scope="col">
                        <label className="inline-flex cursor-pointer items-center gap-2">
                          <input
                            type="checkbox"
                            aria-label="Select all cases on this page"
                            className="h-4 w-4 cursor-pointer rounded align-middle accent-[var(--primary)]"
                            disabled={!pagedVisibleActive.length || isBusy}
                            checked={allPageSelected}
                            onChange={(event) => {
                              const checked = event.currentTarget.checked;
                              const ids = new Set(pagedVisibleActive.map((item) => item.id));
                              setSelected((current) =>
                                checked
                                  ? [...new Set([...current, ...ids])]
                                  : current.filter((id) => !ids.has(id)),
                              );
                            }}
                          />
                          <span className="case-select-label">Select all on this page</span>
                        </label>
                      </TableHead>
                    )}
                    <TableHead scope="col">Case</TableHead>
                    <TableHead className="w-[74px]" scope="col">Version</TableHead>
                    {showApiCheckColumn && (
                      <TableHead className="w-[130px]" scope="col">
                        <span className="inline-flex items-center gap-1">
                          API Check
                          <Badge variant="gold" className="px-1 py-0 text-[9.5px]">
                            Beta
                          </Badge>
                        </span>
                      </TableHead>
                    )}
                    <TableHead className="w-[128px]" scope="col">Status</TableHead>
                    <TableHead className="w-[116px]" scope="col">Result</TableHead>
                    {showApiCheckColumn && showSeparateApiResultColumn && (
                      <TableHead className="w-[112px]" scope="col">
                        API Result
                      </TableHead>
                    )}
                    <TableHead className="w-[154px]" scope="col">Certification</TableHead>
                    <TableHead className="w-24 text-right" scope="col">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {pagedVisible.map((item) => {
                    const preparation = prepFor(item);
                    const prepBadge = compactPrepBadge(item, preparation);
                    const scenarioPreview = safeCaseScenarioPreview(item.content.title);
                    const latest = currentCaseOutcome(item, outcomes);
                    const caseCertifications = certifications[item.id];
                    const currentCertification = caseCertifications?.find(
                      ({ version }) => version === item.current_version,
                    );
                    const isSelected = selectedActive.includes(item.id);
                    const isInActiveRun = isRunning && runningCaseIds.includes(item.id);
                    const completedInRun = activeProgress?.completedTestCaseIds ?? [];
                    const isFinishedInActiveRun =
                      isInActiveRun &&
                      (activeProgress?.phase === "writeback" ||
                        activeProgress?.phase === "completed" ||
                        completedInRun.includes(item.case_key) ||
                        completedInRun.includes(item.id));
                    const isActivelyExecuting =
                      isInActiveRun &&
                      !isFinishedInActiveRun &&
                      activeProgress?.phase === "execution" &&
                      (activeProgress?.currentTestCaseId === item.case_key ||
                        activeProgress?.currentTestCaseId === item.id ||
                        runningCaseIds.length === 1);
                    const canRunCase = canEdit && !item.retired && ready.includes(item);
                    const canPrepareCase =
                      canEdit &&
                      !item.retired &&
                      !ready.includes(item) &&
                      !item.content.draft &&
                      !item.content.skipReason;

                    const isPreparing = pendingPreparation?.cases.some(target => target.id === item.id);
                    const canRestoreCase = canEdit && item.retired;
                    const isViewAction = !canRunCase && !canPrepareCase && !canRestoreCase;
                    const action = canRunCase
                      ? {
                        label: isInActiveRun ? (isActivelyExecuting ? "Running" : "Queued") : "Run",
                        Icon: isInActiveRun ? Loader2 : Play,
                        onClick: () => startRun({
                          selected: [item.id],
                          label: `${item.case_key} — ${item.content.title}`,
                          initiator: "single",
                        }),
                      }
                      : canPrepareCase
                        ? {
                          label: isPreparing ? "Preparing" : "Prepare",
                          Icon: isPreparing ? Loader2 : WandSparkles,
                          onClick: () => void submit({ action: "prepare", selected: [item.id] }, ""),
                        }
                        : canRestoreCase
                          ? {
                            label: "Restore",
                            Icon: RotateCcw,
                            onClick: () => void submit({ action: "restore", id: item.id }, "Case restored."),
                          }
                          : { label: "View", Icon: Eye, onClick: () => setPreviewCase(item) };
                    const actionLabel = action.label + " " + item.case_key;

                    const menuItems: ActionMenuItem[] = [
                      {
                        id: "preview",
                        label: "Details",
                        icon: <Eye className="h-3.5 w-3.5" />,
                        onSelect: () => setPreviewCase(item),
                      },
                      ...(preparation && !item.retired
                        ? [
                          {
                            id: "prep-details",
                            label: "Preparation",
                            icon: <WandSparkles className="h-3.5 w-3.5" />,
                            onSelect: () => setPrepDetailTarget({ item, preparation }),
                          },
                        ]
                        : []),
                      ...(canEdit && !item.retired
                        ? [
                          {
                            id: "edit",
                            label: "Edit",
                            icon: <Pencil className="h-3.5 w-3.5" />,
                            disabled: isBusy,
                            onSelect: () => setEditor(item),
                          },
                        ]
                        : []),
                      {
                        id: "history",
                        label: "History",
                        icon: <History className="h-3.5 w-3.5" />,
                        href: `/projects/${projectId}/cases/${item.id}`,
                      },
                      ...(canEdit && !item.retired
                        ? [
                          {
                            id: "retire",
                            label: "Retire",
                            icon: <Archive className="h-3.5 w-3.5" />,
                            disabled: isBusy,
                            onSelect: () => {
                              setError("");
                              setRetirement(hasRunSelection
                                ? { ids: selectedActive, scope: "selected" }
                                : { ids: [item.id], scope: "single", caseKey: item.case_key });
                            },
                          },
                        ]
                        : []),
                      ...(canEdit
                        ? [
                          {
                            id: "delete",
                            label: "Delete",
                            icon: <Trash2 className="h-3.5 w-3.5" />,
                            disabled: isBusy,
                            destructive: true,
                            onSelect: () => {
                              setError("");
                              setDeleteConfirmText("");
                              setDeletionTarget(item);
                            },
                          },
                        ]
                        : []),
                    ];

                    return (
                      <TableRow
                        key={item.id}
                        className={
                          isSelected
                            ? "h-[66px] bg-[var(--primary)]/[0.06] transition-colors duration-150"
                            : "h-[66px] transition-colors duration-150"
                        }
                      >
                        {canEdit && (
                          <TableCell className="case-select text-center">
                            <input
                              type="checkbox"
                              aria-label={`Select ${item.case_key}`}
                              className="h-4 w-4 cursor-pointer rounded align-middle accent-[var(--primary)]"
                              disabled={item.retired || isBusy}
                              checked={isSelected}
                              onChange={(event) => {
                                const checked = event.currentTarget.checked;
                                setSelected((current) =>
                                  checked
                                    ? [...current.filter((id) => id !== item.id), item.id]
                                    : current.filter((id) => id !== item.id),
                                );
                              }}
                            />
                          </TableCell>
                        )}

                        <TableCell className="case-description py-2.5">
                          <div className="flex min-w-0 flex-col items-start gap-1">
                            <button
                              type="button"
                              onClick={() => setPreviewCase(item)}
                              aria-label={`Open details for ${item.case_key}`}
                              className="workbook-case-badge max-w-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] focus-visible:ring-offset-1 focus-visible:ring-offset-[var(--surface-elevated)]"
                            >
                              {item.case_key}
                            </button>
                            <p
                              title={scenarioPreview.text}
                              className={
                                scenarioPreview.muted
                                  ? "w-full min-w-0 text-[12.5px] font-normal italic leading-snug text-[var(--text-muted)]"
                                  : "w-full min-w-0 text-[12.5px] font-normal leading-snug text-[var(--text-secondary)]"
                              }
                            >
                              {scenarioPreview.text}
                            </p>
                          </div>
                        </TableCell>

                        {/* Version: Clickable Soft Blue Version Badge -> Direct Version History */}
                        <TableCell data-label="Version" className="tabular-nums">
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <Link
                                href={`/projects/${projectId}/cases/${item.id}`}
                                aria-label={`View version history for ${item.case_key} (v${item.current_version})`}
                                className="workbook-version-badge focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] focus-visible:ring-offset-1 focus-visible:ring-offset-[var(--surface-elevated)]"
                              >
                                v{item.current_version}
                              </Link>
                            </TooltipTrigger>
                            <TooltipContent side="top">
                              View version history
                            </TooltipContent>
                          </Tooltip>
                        </TableCell>

                        {/* Optional API Validation Checkbox + Predefined Fields Modal Trigger Below */}
                        {showApiCheckColumn && (
                          <TableCell data-label="API Check">
                            {(() => {
                              const apiCfg = item.content.apiValidation;
                              const apiEnabled = apiCfg?.enabled === true;
                              const hints = detectPredefinedApiFieldHints(item.content);
                              const subtext = formatApiValidationSubtext(apiCfg, hints);
                              const isTogglingThis = togglingApiCaseId === item.id;
                              return (
                                <div className="flex flex-col items-start gap-0.5">
                                  <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-[var(--text-primary)] select-none">
                                    <input
                                      type="checkbox"
                                      aria-label={`Enable API validation for ${item.case_key}`}
                                      className="h-3.5 w-3.5 cursor-pointer rounded accent-[var(--primary)]"
                                      disabled={!canEdit || item.retired || isBusy || isTogglingThis}
                                      checked={apiEnabled}
                                      onChange={(event) => {
                                        void handleToggleCaseApiValidation(item, event.currentTarget.checked);
                                      }}
                                    />
                                    <span>
                                      {isTogglingThis ? "Saving…" : "API Verify"}
                                    </span>
                                  </label>
                                  {(apiEnabled || hints.neededLabels.length > 0) && !item.retired && (
                                    <button
                                      type="button"
                                      disabled={!canEdit || isBusy}
                                      title={subtext.tooltip}
                                      onClick={() => setApiFieldsModalCaseId(item.id)}
                                      className={
                                        subtext.highlightNeeded && apiEnabled
                                          ? "max-w-full pl-5 text-left text-[11px] font-medium text-[var(--gold-primary)] underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--ring)]"
                                          : "max-w-full pl-5 text-left text-[11px] text-[var(--text-secondary)] underline-offset-2 hover:text-[var(--text-primary)] hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--ring)]"
                                      }
                                    >
                                      {subtext.text}
                                    </button>
                                  )}
                                </div>
                              );
                            })()}
                          </TableCell>
                        )}

                        {/* Status: Case Readiness ONLY */}
                        <TableCell data-label="Status">
                          <div className="flex flex-col items-start gap-0.5">
                            {preparation && (
                              prepBadge.label === "Review"
                              || preparation.status === "NEEDS_CLARIFICATION"
                              || preparation.status === "CREDENTIAL_REVIEW"
                              || preparation.status === "INVALID"
                              || preparation.status === "CONVERSION_ERROR"
                            ) ? (
                              <button
                                type="button"
                                aria-haspopup="dialog"
                                aria-label={`Resolve setup for ${item.case_key}`}
                                className="cursor-pointer rounded-full hover:underline focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
                                onClick={() => openResolutionStartingAt(item.id)}
                              >
                                <Badge variant={prepBadge.variant} title={prepBadge.title}>
                                  {prepBadge.label}
                                  <ChevronRight className="h-3 w-3" aria-hidden="true" />
                                </Badge>
                              </button>
                            ) : preparation && preparation.status === "READY" ? (
                              <button
                                type="button"
                                aria-haspopup="dialog"
                                aria-label={`View preparation details for ${item.case_key}`}
                                className="cursor-pointer rounded-full hover:opacity-85 focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
                                onClick={() => setPrepDetailTarget({ item, preparation })}
                              >
                                <Badge variant={prepBadge.variant} title={prepBadge.title}>
                                  {prepBadge.label}
                                </Badge>
                              </button>
                            ) : (
                              <Badge variant={prepBadge.variant} title={prepBadge.title}>
                                {prepBadge.label}
                              </Badge>
                            )}
                            {(() => {
                              const itemPrep = prepFor(item);
                              if (itemPrep?.verificationSource === "ai") {
                                return (
                                  <span className="text-[10px] font-medium text-[var(--gold-primary)]">
                                    AI-verified
                                  </span>
                                );
                              }
                              if (itemPrep?.verificationSource === "cached") {
                                return (
                                  <span className="text-[10px] font-medium text-sky-600 dark:text-sky-300">
                                    Cached · 0 tokens
                                  </span>
                                );
                              }
                              if (itemPrep?.verificationSource === "deterministic") {
                                return (
                                  <span className="text-[10px] text-[var(--text-muted)]">
                                    Rules · 0 tokens
                                  </span>
                                );
                              }
                              return null;
                            })()}
                          </div>
                        </TableCell>

                        {/* Result: Latest Execution Outcome ONLY */}
                        <TableCell data-label="Result">
                          {isInActiveRun ? (
                            isActivelyExecuting ? (
                              <Badge
                                variant="emerald"
                                className="inline-flex items-center gap-1"
                                title="Test case is currently executing"
                              >
                                <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                                Running
                              </Badge>
                            ) : isFinishedInActiveRun ? (
                              <Badge
                                variant="default"
                                className="inline-flex items-center gap-1 border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                                title="Execution finished for this case; waiting for the run to finalize results."
                              >
                                <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                                Finished
                              </Badge>
                            ) : (
                              <Badge
                                variant="gold"
                                className="inline-flex items-center gap-1"
                                title="Test case is queued in the active execution run"
                              >
                                <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                                Queued
                              </Badge>
                            )
                          ) : !item.retired && latest?.runId ? (
                            <button
                              type="button"
                              onClick={() => {
                                if (latest.runId) setOutcomeModalTarget({ item, runId: latest.runId });
                              }}
                              className="inline-flex cursor-pointer items-center hover:opacity-85"
                              title="View test outcome and evidence"
                            >
                              {renderCaseOutcomeBadge(latest.status)}
                            </button>
                          ) : (
                            <span
                              className="text-xs text-[var(--text-muted)]"
                              aria-label="No execution result"
                            >
                              —
                            </span>
                          )}
                        </TableCell>

                        {/* Separate Conditional API Validation Result Column (Beta — Does not affect UI Result) */}
                        {showApiCheckColumn && showSeparateApiResultColumn && (
                          <TableCell data-label="API Result">
                            {!item.retired && item.content.apiValidation?.enabled ? (
                              latest?.apiValidation?.enabled && latest.runId ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (latest.runId) setOutcomeModalTarget({ item, runId: latest.runId });
                                  }}
                                  className="inline-flex cursor-pointer items-center hover:opacity-85"
                                  title={latest.apiValidation.summary}
                                >
                                  <ApiValidationBadge result={latest.apiValidation} compact />
                                </button>
                              ) : (
                                <Badge
                                  variant="muted"
                                  className="text-[10.5px]"
                                  title="API validation is enabled for this test case and will run on the next execution."
                                >
                                  Enabled
                                </Badge>
                              )
                            ) : (
                              <span
                                className="text-xs text-[var(--text-muted)]"
                                aria-label="API validation disabled"
                              >
                                —
                              </span>
                            )}
                          </TableCell>
                        )}

                        {/* Certification: Independent Certification State */}
                        <TableCell data-label="Certification">
                          {certificationsUnavailable ? (
                            <span className="text-xs text-[var(--text-secondary)]">Unavailable</span>
                          ) : currentCertification ? (
                            <QaCaseCertificationLink
                              projectId={projectId}
                              certification={currentCertification}
                            />
                          ) : (
                            <Badge variant="muted">Not certified</Badge>
                          )}
                        </TableCell>

                        {/* Actions */}
                        <TableCell className="case-actions text-right">
                          <div className="flex flex-wrap items-center justify-end gap-1.5">
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <IconButton
                                  size="icon-sm"
                                  variant={canRunCase ? "secondary" : "outline"}
                                  aria-label={actionLabel}
                                  disabled={isBusy && !isViewAction}
                                  onClick={action.onClick}
                                >
                                  <action.Icon aria-hidden="true" className={action.Icon === Loader2 ? "animate-spin" : undefined} />
                                </IconButton>
                              </TooltipTrigger>
                              <TooltipContent side="top">{actionLabel}</TooltipContent>
                            </Tooltip>

                            <ActionMenu
                              items={menuItems}
                              triggerLabel={`More actions for ${item.case_key}`}
                            />
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                  {!visible.length && (
                    <TableRow className="hover:bg-transparent">
                      <TableCell
                        className="p-6 text-center text-sm text-[var(--text-muted)]"
                        colSpan={
                          (canEdit ? 1 : 0)
                          + 6
                          + (showApiCheckColumn ? 1 : 0)
                          + (showApiCheckColumn && showSeparateApiResultColumn ? 1 : 0)
                        }
                      >
                        {showRetired
                          ? "No retired cases match this filter."
                          : cases.length === 0
                            ? "Upload an Excel workbook above or create a custom test case to get started."
                            : "No active cases match this filter."}
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </TableContainer>

            {visible.length > 10 || casePageSize !== 10 ? (
              <Pagination
                currentPage={caseBounds.currentPage}
                totalItems={visible.length}
                pageSize={casePageSize}
                pageSizeOptions={[10, 25, 50]}
                itemLabel="test cases"
                ariaLabel="Test case library pagination"
                onPageChange={setCasePage}
                onPageSizeChange={(nextSize) => {
                  setCasePageSize(nextSize);
                  setCasePage(1);
                }}
              />
            ) : null}
          </div>
        )}
      </section>

      {/* Auto-Detecting Connections Manager Dialog */}
      {canEdit && (
        <WorkbookConnectionsDialog
          key={projectId}
          projectId={projectId}
          open={connectionsOpen}
          onOpenChange={setConnectionsOpen}
          disabled={isRunning}
          requiresEnvironment={requiresEnvironment}
          detected={detectedConnections}
          zendeskSubdomain={projectAuthRequirements.zendeskSubdomain}
          zendeskApiSubdomain={projectAuthRequirements.zendeskApiSubdomain}
          zendeskAccountSession={zendeskAccountSession}
          onZendeskAccountChange={(nextSession) => {
            setZendeskAccountSession(nextSession);
            writeStoredPreparedCases(projectId, environmentId, {});
          }}
          requiresTransferAgent={Boolean(projectAuthRequirements.requiresZendeskTransferAgent)}
          connectedOAuth={connectedOAuth}
          manualOAuthKey={manualOAuthKey}
          onOAuthConnected={(session) => {
            setConnectedOAuth(session);
            setManualOAuthKey("");
            writeStoredPreparedCases(projectId, environmentId, {});
          }}
          onOAuthDisconnected={() => {
            setConnectedOAuth(null);
            writeStoredPreparedCases(projectId, environmentId, {});
          }}
          onChangeManualOAuthKey={(next) => {
            setManualOAuthKey(next);
            if (next.trim()) setConnectedOAuth(null);
          }}
          emailAccount={emailAccount}
          onEmailAccountChange={(nextEmail) => {
            setEmailAccount(nextEmail);
            writeStoredPreparedCases(projectId, environmentId, {});
          }}
          browserAccountSignedIn={browserAccountSignedIn}
          onBrowserAccountStatusChange={handleBrowserAccountStatusChange}
        />
      )}

      {sharedSetupOpen && (
        <SocialSetupDialog
          rows={setupRows}
          zendeskSite={environmentId ? undefined : zendeskAccountSession?.subdomain ?? connectedOAuth?.subdomain}
          environmentId={environmentId}
          environmentName={environments.find(env => env.id === environmentId)?.name ?? "Default environment"}
          onClose={() => setSharedSetupOpen(false)}
          onSave={saveSharedSetup}
        />
      )}

      <CaseOutcomeEvidenceDialog
        open={outcomeModalTarget !== null}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setOutcomeModalTarget(null);
        }}
        projectId={projectId}
        item={outcomeModalTarget?.item ?? null}
        runId={outcomeModalTarget?.runId ?? null}
        initialResultCase={
          outcomeModalTarget && inlineRun && inlineRun.runId === outcomeModalTarget.runId
            ? inlineRun.cases.find(
              (c) => c.caseId === outcomeModalTarget.item.id || c.key === outcomeModalTarget.item.case_key,
            ) ?? null
            : null
        }
        initialGeneratedAt={
          outcomeModalTarget && inlineRun && inlineRun.runId === outcomeModalTarget.runId
            ? inlineRun.generatedAt
            : null
        }
        renderOutcomeBadge={renderCaseOutcomeBadge}
      />

      {preparationActivity && !preparing && !preparationReview && !prepDetailTarget && !editor && !isRunning && createPortal(
        <PreparationProgressPanel
          key={preparationActivity.startedAt}
          activity={preparationActivity}
          onDismiss={() => setPreparationActivity(null)}
          onReview={result => {
            const item = active.find(entry => entry.id === result.id);
            if (!item || item.current_version !== result.version) {
              setPreparationActivity(null);
              setError("This case has changed. Prepare it again to see the latest results.");
              return;
            }
            if (result.browserQuestions?.length || result.rewritten) {
              setPreparationReview({ ids: [item.id] });
            } else {
              setPrepDetailTarget({ item, preparation: result });
            }
          }}
        />,
        document.body,
      )}

      {preparationReview && (
        <BrowserPreparationQuestions
          open={editor === null}
          cases={active}
          reviewIds={preparationReview.ids}
          environmentId={environmentId}
          zendeskSite={environmentId ? undefined : zendeskAccountSession?.subdomain ?? connectedOAuth?.subdomain}
          requestedIds={preparationReview.runReady?.requestedIds}
          preparation={prepared}
          endpoint={path}
          onClose={() => setPreparationReview(null)}
          onEdit={canEdit ? setEditor : undefined}
          readyWithoutReview={preparationReview.runReady ? partitionSelectionForExecution(
            active.filter(item => preparationReview.runReady?.selected.includes(item.id)
              && !preparationReview.ids.includes(item.id) && prepFor(item)?.status === "READY"),
            prepared,
          ).runnable.map(item => item.id) : []}
          onRunReady={preparationReview.runReady ? ids => {
            const payload = preparationReview.runReady;
            setPreparationReview(null);
            if (payload) {
              const targets = active.filter(item => payload.selected.includes(item.id));
              runPreparedSubset(payload, targets, prepared, ids);
            }
          } : undefined}
          onSharedSetup={canEdit && hasSharedSetup
            && preparationReview.ids.some(id => setupRows.some(row => row.item.id === id)) ? () => {
              setPreparationReview(null);
              setSharedSetupOpen(true);
            } : undefined}
          onPrepare={prepareReviewCase}
        />
      )}

      {/* QA Allowed Origins removed from frontend display; backend & worker origin validation remains active */}

      {/* Edit / Create Test Case Modal (Wide Workspace Container) */}
      <Dialog
        open={editor !== null}
        onOpenChange={(open) => {
          if (!open && !isBusy) {
            setEditor(null);
            setInitialFocusRequirement(undefined);
          }
        }}
      >
        <DialogContent
          size="2xl"
          className="flex max-h-[92dvh] w-[min(95vw,1440px)] max-w-[1440px] flex-col gap-0 overflow-hidden p-0"
          overlayClassName="qa-drawer-overlay"
        >
          {editor && (
            <CaseEditor
              key={editor === "new" ? "new" : `${editor.id}:${editor.current_version}`}
              projectId={projectId}
              environmentVariables={environmentVariables}
              availableCases={active}
              item={editor === "new" ? null : editor}
              busy={isBusy}
              error={error}
              preparation={editor === "new" ? undefined : prepFor(editor)}
              initialFocusRequirement={editor === "new" ? undefined : initialFocusRequirement}
              decryptedByToken={decryptedByToken}
              isRevealing={revealingKey === (editor === "new" ? "editor" : editor.id)}
              onRevealTokens={revealVaultTokens}
              onCancel={() => {
                setEditor(null);
                setInitialFocusRequirement(undefined);
              }}
              onSave={(key, content, templateId) => {
                const existingPrepStatus =
                  editor !== "new" ? prepFor(editor)?.status : undefined;
                const shouldRePrepare =
                  editor !== "new"
                  && (Boolean(preparationReview)
                    || Boolean(initialFocusRequirement)
                    || Boolean(
                      existingPrepStatus
                      && existingPrepStatus !== "READY"
                      && existingPrepStatus !== "SKIPPED",
                    ));
                void submit(
                  {
                    action: "save",
                    key,
                    content,
                    ...(templateId ? { templateId } : {}),
                    ...(editor === "new" ? {} : { id: editor.id, version: editor.current_version }),
                  },
                  "Test case saved.",
                  shouldRePrepare ? { editId: editor.id } : undefined,
                );
              }}
            />
          )}
        </DialogContent>
      </Dialog>

      {/* Retire Confirmation Dialog */}
      <Dialog open={retirement !== null} onOpenChange={(open) => { if (!open && !busy) setRetirement(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {retirement?.scope === "single"
                ? `Retire ${retirement.caseKey}?`
                : `Retire ${retirement?.ids.length ?? 0} selected test ${retirement?.ids.length === 1 ? "case" : "cases"}?`}
            </DialogTitle>
            <DialogDescription>
              {retirement?.scope === "selected" && "This includes selected cases across all pages and filters. "}
              Retired cases are excluded from future runs. You can still view their history and unretire them later.
            </DialogDescription>
          </DialogHeader>
          {error && <p role="alert" className="text-sm text-[var(--status-fail-fg)]">{error}</p>}
          <DialogFooter>
            <Button variant="outline" disabled={busy} onClick={() => setRetirement(null)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={busy || !retirement}
              onClick={() => {
                if (!retirement) return;
                if (retirement.scope === "single") {
                  void submit({ action: "remove", id: retirement.ids[0] }, "Case retired.");
                } else {
                  void submit({ action: "retire_cases", selected: retirement.ids }, "");
                }
              }}
            >
              {busy ? "Retiring…" : `Retire ${retirement?.ids.length ?? 0} ${retirement?.ids.length === 1 ? "Case" : "Cases"}`}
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
          {error && <p role="alert" className="text-sm text-[var(--status-fail-fg)]">{error}</p>}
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

      {/* Pre-Upload Re-Import Diff Preview Dialog */}
      <Dialog
        open={pendingImportPreview !== null}
        onOpenChange={(open) => {
          if (!open && !busy) setPendingImportPreview(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Review Excel Re-upload Changes</DialogTitle>
            <DialogDescription>
              {pendingImportPreview
                ? `Comparing ${pendingImportPreview.sourceFile} (${pendingImportPreview.diff.totalIncoming} ${pendingImportPreview.diff.totalIncoming === 1 ? "case" : "cases"}) against this project's existing library.`
                : ""}
            </DialogDescription>
          </DialogHeader>
          {pendingImportPreview && (
            <div className="space-y-3 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <Badge
                  variant="muted"
                  className="border-sky-500/35 bg-sky-500/10 text-xs tabular-nums text-sky-600 dark:text-sky-300"
                >
                  {pendingImportPreview.diff.unchangedCount} unchanged (cached)
                </Badge>
                <Badge variant="gold" className="text-xs tabular-nums">
                  {pendingImportPreview.diff.modifiedCount} modified
                </Badge>
                <Badge
                  variant="muted"
                  className="border-[var(--status-pass-border)] bg-[var(--status-pass-bg)] text-xs tabular-nums text-[var(--status-pass-fg)]"
                >
                  {pendingImportPreview.diff.addedCount} new
                </Badge>
              </div>

              {pendingImportPreview.conversationConflicts > 0 && (
                <p className="rounded-md border border-[var(--status-flaky-border)] bg-[var(--status-flaky-bg)]/50 px-3 py-2 text-xs text-[var(--text-primary)]">
                  {pendingImportPreview.conversationConflicts} structured chat{" "}
                  {pendingImportPreview.conversationConflicts === 1 ? "case" : "cases"} will keep
                  existing chat configuration pending review.
                </p>
              )}

              {pendingImportPreview.diff.unchangedCount > 0 && (
                <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/30 p-3 text-xs">
                  <input
                    type="checkbox"
                    className="mt-0.5 h-4 w-4 cursor-pointer rounded accent-[var(--primary)]"
                    checked={pendingImportPreview.skipUnchanged}
                    onChange={(event) => {
                      const checked = event.currentTarget.checked;
                      setPendingImportPreview((current) =>
                        current ? { ...current, skipUnchanged: checked } : null,
                      );
                    }}
                  />
                  <span className="space-y-0.5">
                    <span className="block font-semibold text-[var(--text-primary)]">
                      Skip unchanged cases (recommended)
                    </span>
                    <span className="block text-[var(--text-secondary)]">
                      Preserves existing case versions, chat setup, and AI preparations — 0 AI
                      tokens spent on unchanged rows.
                    </span>
                  </span>
                </label>
              )}
            </div>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => {
                setPendingImportPreview(null);
                dispatchImportLifecycle({ type: "PREVIEW_CANCELLED", uploadSeq: uploadSeqRef.current });
              }}
            >
              Cancel
            </Button>
            {pendingImportPreview && (
              <Button
                type="button"
                disabled={busy}
                onClick={() => {
                  const pending = pendingImportPreview;
                  setPendingImportPreview(null);
                  void importWorkbookFile(pending.file, pending.sheetName, {
                    skipPreview: true,
                    skipUnchanged: pending.skipUnchanged,
                    uploadSeq: uploadSeqRef.current,
                  });
                }}
              >
                {pendingImportPreview.skipUnchanged
                  ? pendingImportPreview.diff.modifiedCount + pendingImportPreview.diff.addedCount === 0
                    ? "Keep Existing (0 Changes)"
                    : `Import Only Changes (${pendingImportPreview.diff.modifiedCount + pendingImportPreview.diff.addedCount})`
                  : `Import All (${pendingImportPreview.diff.totalIncoming})`}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Right-Side Case Details Drawer (Progressive Disclosure — Details, Steps, History) */}
      <CaseDetailsDrawer
        projectId={projectId}
        item={previewCase}
        open={previewCase !== null}
        onOpenChange={(open) => {
          if (!open) setPreviewCase(null);
        }}
        readinessBadge={
          previewCase
            ? compactPrepBadge(previewCase, prepFor(previewCase))
            : null
        }
        latestOutcome={
          previewCase ? currentCaseOutcome(previewCase, outcomes) : undefined
        }
        renderOutcomeBadge={renderCaseOutcomeBadge}
        currentCertification={
          previewCase
            ? certifications[previewCase.id]?.find(
              ({ version }) => version === previewCase.current_version,
            )
            : undefined
        }
        previousCertification={
          previewCase
            ? certifications[previewCase.id]?.find(
              ({ version }) => version < previewCase.current_version,
            )
            : undefined
        }
        certificationsUnavailable={certificationsUnavailable}
        displayField={(value) =>
          formatCredentialsForDisplay(value, {
            revealed: previewCase ? Boolean(revealedCaseIds[previewCase.id]) : false,
            decryptedByToken,
          })
        }
        vaultTokenCount={
          previewCase
            ? collectVaultTokenIdsFromFields(
              previewCase.content as unknown as Record<string, unknown>,
            ).length
            : 0
        }
        isRevealed={previewCase ? Boolean(revealedCaseIds[previewCase.id]) : false}
        isRevealing={previewCase ? revealingKey === previewCase.id : false}
        onToggleReveal={
          previewCase
            ? () => void handleToggleCasePreviewCredentials(previewCase)
            : undefined
        }
        canEdit={canEdit}
        canRun={Boolean(
          previewCase &&
          canEdit &&
          !previewCase.retired &&
          ready.includes(previewCase),
        )}
        isBusy={isBusy}
        isRunningThisCase={Boolean(
          previewCase && isRunning && runningCaseIds.includes(previewCase.id),
        )}
        onEdit={(target) => setEditor(target)}
        onRun={(target) =>
          startRun({
            selected: [target.id],
            label: `${target.case_key} — ${target.content.title}`,
            initiator: "single",
          })
        }
      />

      {/* Preparation Details Dialog */}
      <Dialog
        open={prepDetailTarget !== null}
        onOpenChange={(open) => {
          if (!open) setPrepDetailTarget(null);
        }}
      >
        <DialogContent size="lg" className="grid-cols-1 [overflow-wrap:anywhere]">
          {prepDetailTarget && (
            <>
              <DialogHeader className="pr-7">
                <DialogTitle className="flex flex-wrap items-center gap-2">
                  <span>Preparation Details · {prepDetailTarget.item.case_key}</span>
                  <Badge
                    variant={
                      prepDetailTarget.preparation.status === "READY"
                        ? "emerald"
                        : "gold"
                    }
                  >
                    {preparationLabels[prepDetailTarget.preparation.status]}
                  </Badge>
                </DialogTitle>
                <DialogDescription>
                  {prepDetailTarget.item.content.title}
                </DialogDescription>
              </DialogHeader>

              <div className="space-y-4 text-sm">
                <TicketSourceEditor
                  item={active.find(c => c.id === prepDetailTarget.item.id) ?? prepDetailTarget.item}
                  cases={active}
                  endpoint={path}
                  environmentId={environmentId}
                  canEdit={canEdit && !prepDetailTarget.item.retired}
                  disabled={isBusy}
                  onPrepare={prepareReviewCase}
                  onUpdated={(nextPrep, nextContent) => {
                    setPrepDetailTarget(current =>
                      current
                        ? {
                          item: {
                            ...current.item,
                            current_version: current.item.current_version + 1,
                            content: nextContent,
                          },
                          preparation: nextPrep,
                        }
                        : null,
                    );
                  }}
                />
                <PreparationDetails preparation={prepDetailTarget.preparation} />
              </div>

              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setPrepDetailTarget(null)}
                >
                  Close
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* Checkbox Selection Action Dialog */}
      {/* Live Execution Progress & 2FA Modals are rendered globally by ActiveAutomationProvider so they stay fixed while scrolling and persist across page navigation */}

      <ApiValidationFieldsModal
        open={apiFieldsModalCase !== null}
        targetCase={apiFieldsModalCase}
        selectedApiEnabledCases={selectedApiEnabledCases}
        allApiEnabledCases={allApiEnabledCases}
        detectedSubdomain={
          connectedOAuth?.subdomain
          ?? zendeskAccountSession?.subdomain
          ?? projectAuthRequirements.zendeskApiSubdomain
          ?? projectAuthRequirements.zendeskSubdomain
        }
        busy={isBusy}
        onClose={() => setApiFieldsModalCaseId(null)}
        onSave={handleSaveApiValidationFields}
      />

      {preparationSignIn && preparationSignIn.providers.length > 0 && (
        <BrowserAccountRunDialog
          preparing
          onStatusChange={handleBrowserAccountStatusChange}
          providers={preparationSignIn.providers}
          onClose={preparationSignIn.cancel}
          onContinue={preparationSignIn.resume}
        />
      )}
      {preparationSignIn?.zendeskSite && !preparationSignIn.providers.length && (
        <ZendeskAccountModal
          open
          preparing
          detectedSubdomain={preparationSignIn.zendeskSite}
          accountSession={zendeskAccountSession}
          apiCallSignals={[]}
          error={preparationSignIn.error}
          onSessionChange={session => {
            setZendeskAccountSession(session);
            setPreparationSignIn(current => current && { ...current, error: undefined });
          }}
          onCancel={preparationSignIn.cancel}
          onConfirm={preparationSignIn.resume}
        />
      )}
      {pendingBrowserRun && <BrowserAccountRunDialog
        providers={pendingBrowserRun.missing}
        onStatusChange={handleBrowserAccountStatusChange}
        onClose={() => setPendingBrowserRun(null)}
        onContinue={() => {
          const { payload } = pendingBrowserRun;
          setPendingBrowserRun(null);
          void startRun(payload);
        }}
      />}

      <Dialog open={runSetupError !== null} onOpenChange={open => { if (!open) setRunSetupError(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Complete run setup</DialogTitle>
            <DialogDescription>{runSetupError}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" onClick={() => setRunSetupError(null)}>Close</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ZendeskAccountModal
        open={pendingRunPayload !== null && pendingAccountModalOpen}
        detectedSubdomain={pendingRunPayload?.apiSubdomain ?? null}
        accountSession={zendeskAccountSession}
        apiCallSignals={pendingRunPayload?.apiCallSignals ?? []}
        checking={checkingBrowserAccounts}
        error={accountSetupError}
        onSessionChange={session => {
          setZendeskAccountSession(session);
          setAccountSetupError("");
        }}
        onCancel={() => {
          setPendingAccountModalOpen(false);
          setPendingRunPayload(null);
        }}
        onConfirm={() => {
          if (!pendingRunPayload) return;
          const next = pendingRunPayload;
          void startRun({ selected: next.selected, label: next.label, initiator: next.initiator }, true);
        }}
      />

      <ZendeskOAuthModal
        open={pendingRunPayload !== null && !pendingAccountModalOpen && pendingRunPayload.requiresOAuth}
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
            {
              selected: next.selected,
              label: next.label,
              initiator: next.initiator,
            },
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
  onDismiss,
}: {
  projectId: string;
  run: InlineRunResult;
  casesById: ReadonlyMap<string, LibraryCase>;
  decryptedByToken: Readonly<Record<string, string>>;
  onRevealTokens: (tokens: string[], caseId?: string) => Promise<Record<string, string>>;
  canEdit: boolean;
  onDismiss: () => void;
}) {
  const [showCredentials, setShowCredentials] = useState(false);
  const [revealing, setRevealing] = useState(false);
  const [resultPage, setResultPage] = useState(1);
  const [resultPageSize, setResultPageSize] = useState(10);
  const pagedResults = paginateItems(run.cases, resultPage, resultPageSize);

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

  const [detailedCaseIds, setDetailedCaseIds] = useState<Set<string>>(() => new Set());
  const toggleDetailedCase = (caseId: string) => {
    setDetailedCaseIds((prev) => {
      const next = new Set(prev);
      if (next.has(caseId)) next.delete(caseId);
      else next.add(caseId);
      return next;
    });
  };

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
            Completed {displayTime(run.generatedAt)} · {run.cases.length}{" "}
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

        {/* Conditional Summary Table with Separate API Validation Column when enabled on any case */}
        {run.cases.some((c) => c.apiValidation?.enabled) && (
          <div className="overflow-x-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-primary)]">
            <table className="w-full min-w-[540px] text-left text-xs">
              <thead className="border-b border-[var(--border-subtle)] bg-[var(--surface-secondary)]/40 font-semibold text-[var(--text-secondary)]">
                <tr>
                  <th className="px-3 py-2">Case</th>
                  <th className="px-3 py-2">UI Result</th>
                  <th className="px-3 py-2">
                    <span className="inline-flex items-center gap-1.5">
                      API Validation
                      <Badge variant="gold" className="px-1 py-0 text-[9.5px]">
                        Beta
                      </Badge>
                    </span>
                  </th>
                  <th className="px-3 py-2">API Summary</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {pagedResults.map((row) => (
                  <tr key={`api-summary-${row.caseId}`}>
                    <td className="px-3 py-2 font-medium text-[var(--text-primary)]">
                      {row.key}
                    </td>
                    <td className="px-3 py-2">{renderCaseOutcomeBadge(row.status)}</td>
                    <td className="px-3 py-2">
                      <ApiValidationBadge result={row.apiValidation} compact />
                    </td>
                    <td className="px-3 py-2 text-[var(--text-secondary)]">
                      {row.apiValidation?.enabled
                        ? maskText(row.apiValidation.summary)
                        : "Not enabled for this case"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="space-y-2.5">
          {pagedResults.map((item) => {
            const sourceCase = casesById.get(item.caseId);
            const screenshots = workflowScreenshotPreviews(run.runId, item.screenshots);
            const conversationAttempts = item.attempts.filter((attempt) => attempt.turns?.length);
            const friendlySummary = formatFriendlyCaseSummary(item);
            const showDetailed = detailedCaseIds.has(item.caseId);
            return (
              <details key={item.caseId} className="rounded-lg border p-3.5" open={item.status !== "PASS"}>
                <summary className="flex cursor-pointer flex-wrap items-center gap-2 text-sm font-medium">
                  <span>{item.key}</span>
                  <span>·</span>
                  <span>{maskText(item.title)}</span>
                  {sourceCase?.content.method && (
                    <Badge variant="muted" className="text-[11px]">
                      {sourceCase.content.method}
                    </Badge>
                  )}
                  {renderCaseOutcomeBadge(item.status)}
                  {item.apiValidation?.enabled && (
                    <ApiValidationBadge result={item.apiValidation} compact />
                  )}
                </summary>
                <div className="mt-3 space-y-3 text-sm">
                  <FriendlyCaseSummaryCard
                    compact
                    status={item.status}
                    summary={friendlySummary}
                    showDetailedReport={showDetailed}
                    onToggleDetailedReport={() => toggleDetailedCase(item.caseId)}
                    maskText={maskText}
                  />

                  {conversationAttempts.length > 0 ? (
                    <section aria-label="Conversation turn log" className="space-y-2.5">
                      <h4 className="text-xs font-semibold uppercase tracking-wide text-[var(--text-primary)]">
                        Conversation turn log
                      </h4>
                      {conversationAttempts.map((attempt) => (
                        <div key={attempt.attempt} className="space-y-2">
                          <p className="text-xs font-medium text-muted-foreground">
                            Attempt {attempt.attempt}
                          </p>
                          {attempt.turns?.map((turn) => (
                            <article
                              key={turn.number}
                              className="space-y-2 rounded-md border border-[var(--border-subtle)] p-2.5 text-xs"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="font-semibold text-[var(--text-primary)]">
                                  Turn {turn.number} · {conversationTurnLabels[turn.status]}
                                </span>
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <Badge variant="muted" className="text-[11px]">
                                    Method: {turn.method}
                                  </Badge>
                                  {turn.score !== undefined && (
                                    <Badge variant="muted" className="tabular-nums text-[11px]">
                                      Score: {turn.score}%
                                    </Badge>
                                  )}
                                </div>
                              </div>
                              <p className="text-[var(--text-primary)]">
                                {maskText(turn.explanation)}
                              </p>
                              <dl className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
                                <div className="min-w-0">
                                  <dt className="font-medium text-muted-foreground">Input</dt>
                                  <dd className="whitespace-pre-wrap break-words">
                                    {maskText(turn.input)}
                                  </dd>
                                </div>
                                <div className="min-w-0">
                                  <dt className="font-medium text-muted-foreground">Expected</dt>
                                  <dd>
                                    <ul className="space-y-0.5">
                                      {turn.expected.map((answer, idx) => (
                                        <li key={idx} className="whitespace-pre-wrap break-words">
                                          {maskText(answer)}
                                        </li>
                                      ))}
                                    </ul>
                                  </dd>
                                </div>
                                <div className="min-w-0">
                                  <dt className="font-medium text-muted-foreground">Actual</dt>
                                  <dd className="whitespace-pre-wrap break-words">
                                    {turn.actual === null ? "No reply captured" : maskText(turn.actual)}
                                  </dd>
                                </div>
                                <div className="min-w-0">
                                  <dt className="font-medium text-muted-foreground">Method &amp; Check</dt>
                                  <dd>
                                    {turn.method} · {conversationTurnLabels[turn.status]}
                                    {turn.score !== undefined ? ` (${turn.score}%)` : ""}
                                  </dd>
                                </div>
                              </dl>
                            </article>
                          ))}
                        </div>
                      ))}
                    </section>
                  ) : (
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
                          {maskText(friendlySummary.friendlyActual)}
                        </dd>
                      </div>
                    </dl>
                  )}

                  {item.apiValidation?.enabled && (
                    <ApiValidationDetailsCard result={item.apiValidation} maskText={maskText} />
                  )}

                  {!showDetailed && screenshots.length > 0 && (
                    <WorkflowScreenshotGallery screenshots={screenshots} />
                  )}

                  {showDetailed && (
                    <div className="space-y-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/20 p-3">
                      <p className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
                        Detailed Technical Report
                      </p>
                      {item.actualResult && item.actualResult.trim() !== friendlySummary.friendlyActual.trim() && (
                        <div className="space-y-1 text-xs">
                          <p className="font-medium text-[var(--text-primary)]">Raw actual result</p>
                          <p className="whitespace-pre-wrap break-words text-muted-foreground">
                            {maskText(item.actualResult)}
                          </p>
                        </div>
                      )}
                      {item.remarks && (
                        <div className="space-y-1 text-xs">
                          <p className="font-medium text-[var(--text-primary)]">Technical notes &amp; diagnostics</p>
                          <p className="whitespace-pre-wrap break-words text-muted-foreground">
                            {maskText(item.remarks)}
                          </p>
                        </div>
                      )}
                      {item.attempts.map((attempt) => (
                        <section className="space-y-2 rounded border bg-[var(--surface-primary)] p-3" key={attempt.attempt}>
                          <h4 className="text-xs font-semibold">
                            Attempt {attempt.attempt} · {attempt.status}
                          </h4>
                          {!attempt.turns?.length && attempt.assertions.length > 0 && (
                            <ul className="space-y-1.5 text-xs">
                              {attempt.assertions.map((assertion) => (
                                <li
                                  key={`check-${assertion.index}`}
                                  className="rounded border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/20 p-2"
                                >
                                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                                    <span className="font-medium">
                                      Check #{assertion.index + 1} · {assertion.status}
                                    </span>
                                    <div className="flex flex-wrap items-center gap-1">
                                      {assertion.validation?.method && (
                                        <Badge variant="muted" className="text-[11px]">
                                          Method: {assertion.validation.method}
                                        </Badge>
                                      )}
                                      {assertion.validation?.score !== undefined && (
                                        <Badge variant="muted" className="tabular-nums text-[11px]">
                                          Score: {assertion.validation.score}%
                                        </Badge>
                                      )}
                                    </div>
                                  </div>
                                  <p className="mt-1 text-muted-foreground">
                                    {maskText(assertion.validation?.explanation || assertion.detail)}
                                  </p>
                                </li>
                              ))}
                            </ul>
                          )}
                          {(attempt.actions.length > 0 || attempt.errors.length > 0) && (
                            <details className="text-xs text-muted-foreground">
                              <summary className="cursor-pointer font-medium hover:text-[var(--text-primary)]">
                                Technical execution details ({attempt.actions.length} action
                                {attempt.actions.length === 1 ? "" : "s"}
                                {attempt.errors.length > 0 ? ` · ${attempt.errors.length} error${attempt.errors.length === 1 ? "" : "s"}` : ""})
                              </summary>
                              <ul className="mt-1.5 list-inside list-disc space-y-1">
                                {attempt.actions.map((action) => (
                                  <li key={`action-${action.index}`}>{maskText(action.detail)}</li>
                                ))}
                                {attempt.assertions.map((assertion) => (
                                  <li key={`assertion-${assertion.index}`}>{maskText(assertion.detail)}</li>
                                ))}
                                {attempt.errors.map((entry, idx) => (
                                  <li key={`err-${idx}`} className="text-[var(--status-fail-fg)]">
                                    {maskText(entry)}
                                  </li>
                                ))}
                              </ul>
                            </details>
                          )}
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
                  )}
                </div>
              </details>
            );
          })}
        </div>
        {(run.cases.length > 10 || resultPageSize !== 10) && (
          <Pagination
            currentPage={resultPage}
            totalItems={run.cases.length}
            pageSize={resultPageSize}
            itemLabel="case results"
            ariaLabel="Latest test run results pagination"
            onPageChange={setResultPage}
            onPageSizeChange={(size) => {
              setResultPageSize(size);
              setResultPage(1);
            }}
          />
        )}
      </CardContent>
    </Card>
  );
}

function PreparationDetails({ preparation }: { preparation: CasePreparation }) {
  const reasons = [...new Set([
    ...preparation.reasons,
    ...(preparation.browserQuestions?.map(question => question.prompt) ?? []),
    ...(preparation.analysis?.missingRequirements.filter(requirement => requirement.severity === "blocking")
      .map(requirement => requirement.message) ?? []),
  ])];
  const hasActions = Boolean(preparation.actions?.length);
  const hasAssertions = Boolean(preparation.assertions?.length);

  if (!reasons.length && !hasActions && !hasAssertions) {
    return (
      <p className="text-sm text-[var(--text-secondary)]">
        No additional preparation notes, actions, or assertions were recorded for this case.
      </p>
    );
  }

  return (
    <div className="space-y-4 text-sm">
      {reasons.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-xs font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
            {preparation.readiness === "needs_human_input" || preparation.status === "NEEDS_CLARIFICATION" || preparation.status === "CREDENTIAL_REVIEW"
              ? "Why this case needs review" : "Notes & Warnings"}
          </p>
          <ul className="list-disc space-y-1 pl-5 text-[var(--text-primary)]">
            {reasons.map((reason) => (
              <li key={reason}>{reason}</li>
            ))}
          </ul>
        </div>
      )}
      {hasActions && (
        <div className="space-y-1.5">
          <p className="text-xs font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
            Actions
          </p>
          <ol className="list-decimal space-y-1 pl-5 text-[var(--text-primary)]">
            {preparation.actions!.map((action, index) => (
              <li key={index}>{action}</li>
            ))}
          </ol>
        </div>
      )}
      {hasAssertions && (
        <div className="space-y-1.5">
          <p className="text-xs font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
            Assertions
          </p>
          <ol className="list-decimal space-y-1 pl-5 text-[var(--text-primary)]">
            {preparation.assertions!.map((assertion, index) => (
              <li key={index}>{assertion}</li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}

function CaseEditor({
  projectId,
  environmentVariables,
  availableCases,
  item,
  busy,
  error,
  onCancel,
  onSave,
  preparation,
  initialFocusRequirement,
  decryptedByToken,
  isRevealing,
  onRevealTokens,
}: {
  projectId: string;
  environmentVariables: readonly CaseEnvironmentVariable[];
  availableCases: readonly LibraryCase[];
  item: LibraryCase | null;
  busy: boolean;
  error?: string;
  onCancel: () => void;
  onSave: (key: string, content: QaCaseContent, templateId?: string) => void;
  preparation?: CasePreparation | undefined;
  initialFocusRequirement?: CaseAnalysisRequirement | undefined;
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
  const [templateId, setTemplateId] = useState<string>();
  const [tokenMaps, setTokenMaps] = useState<EditorTokenMaps>(initialEditorState.tokenMaps);
  const [showCredentials, setShowCredentials] = useState(false);
  const [overrides, setOverrides] = useState(Object.entries(baseContent.assertionMethods));

  const hasConversation = Boolean(content.conversation);
  const conversationErrors = useMemo(
    () => (content.conversation ? validateConversationDraft(content.conversation) : []),
    [content.conversation],
  );

  const [advancedOpen, setAdvancedOpen] = useState(false);

  const hasDuplicateOverride = new Set(overrides.map(([index]) => index)).size !== overrides.length;
  const hasEmptyOverrideIndex = overrides.some(([index]) => !index.trim());
  const hasAdvancedValidationError = hasDuplicateOverride || hasEmptyOverrideIndex;
  const isAdvancedExpanded = advancedOpen || hasAdvancedValidationError;

  const advancedConfiguredCount =
    (content.method !== "exact" ? 1 : 0)
    + (content.loginGroup?.trim() ? 1 : 0)
    + (content.skipReason?.trim() ? 1 : 0)
    + (overrides.length > 0 ? 1 : 0)
    + (content.dependencies?.requires?.length || content.dependencies?.outputs?.length ? 1 : 0)
    + (content.identity?.primary || content.identity?.observer ? 1 : 0)
    + (content.mutation && content.mutation.mode !== "read_only" ? 1 : 0)
    + (content.asyncVerification ? 1 : 0)
    + (content.semanticEvaluation?.enabled ? 1 : 0);

  const hasPreparationInfo = Boolean(
    preparation
    && (preparation.reasons.length > 0 || preparation.actions?.length || preparation.assertions?.length),
  );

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
    if (conversationErrors.length > 0) {
      return;
    }
    const outgoing = buildOutgoingCaseContent({
      content,
      overrides,
      showCredentials,
      tokenMaps,
      draftOverride,
    });
    onSave(key, outgoing, templateId);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    submitCase();
  }

  return (
    <form
      onSubmit={submit}
      className="flex min-h-0 flex-1 flex-col overflow-hidden"
    >
      {/* Persistent Modal Header */}
      <DialogHeader className="shrink-0 border-b border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-6 py-4 pr-12">
        <div className="flex flex-wrap items-center gap-2.5">
          <DialogTitle className="text-base font-semibold tracking-tight text-[var(--text-primary)]">
            {item ? "Edit Case" : "Add Case"}
          </DialogTitle>
          {item && (
            <>
              <span className="workbook-case-badge">{item.case_key}</span>
              <span className="workbook-version-badge">v{item.current_version}</span>
            </>
          )}
        </div>
        <DialogDescription className="text-xs text-[var(--text-secondary)]">
          {item
            ? "Saving creates a new version in the project library while keeping version history intact."
            : "Create a custom test case for this project."}
        </DialogDescription>
      </DialogHeader>

      {/* Single Scrollable Dialog Body */}
      <div className="qa-scrollbar min-h-0 flex-1 overflow-y-auto px-6 py-5">
        <div className="space-y-5">
          <CaseTemplateDialog
            projectId={projectId}
            disabled={busy || isRevealing}
            editContext={item ? {
              content: { ...content, assertionMethods: Object.fromEntries(overrides) },
              knownSecrets: Object.values(decryptedByToken),
            } : undefined}
            onApply={(changes, sourceId) => {
              setTemplateId(sourceId);
              setContent(current => ({ ...current, ...changes }));
              if (!item || changes.expected !== undefined) setOverrides([]);
              setTokenMaps(current => ({
                ...current,
                ...Object.fromEntries(Object.keys(changes).filter(field => field !== "method").map(field => [field, []])),
              }));
            }}
          />
          {/* Compact Credential Protection Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/55 px-3.5 py-2 text-xs">
            <div className="flex min-w-0 items-center gap-2 text-[var(--text-secondary)]">
              <Lock className="h-3.5 w-3.5 shrink-0 text-[var(--gold-primary)]" aria-hidden="true" />
              <span className="leading-snug">
                {vaultTokens.length > 0
                  ? `${vaultTokens.length} encrypted ${vaultTokens.length === 1 ? "credential is" : "credentials are"} stored in the vault and masked by default.`
                  : "Inline passwords, API keys, and tokens are automatically extracted and encrypted on save."}
              </span>
            </div>
            {vaultTokens.length > 0 && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7 shrink-0 text-xs"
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
            <Alert variant="destructive" role="alert">
              <AlertCircle className="h-4 w-4" aria-hidden="true" />
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}

          {needsCredentialReview(content) && (
            <Alert variant="warning">
              <AlertTriangle className="h-4 w-4" aria-hidden="true" />
              <AlertDescription>
                Review fields marked <code className="font-mono text-xs">{credentialReviewMarker}</code>. Replace the marked value
                with the credential (it will be automatically encrypted in the vault on save) or a
                supported runtime placeholder before clearing the draft status.
              </AlertDescription>
            </Alert>
          )}

          {preparation && hasPreparationInfo && (
            <details className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/35 px-3.5 py-2.5 text-sm">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-xs font-medium text-[var(--text-secondary)] select-none">
                <span>Preparation notes</span>
                <Badge variant={preparation.status === "READY" ? "emerald" : "gold"}>
                  {preparationLabels[preparation.status]}
                </Badge>
              </summary>
              <div className="mt-3 border-t border-[var(--border-subtle)] pt-3">
                <PreparationDetails preparation={preparation} />
              </div>
            </details>
          )}

          {/* Case Information Row + Template Integration */}
          <section aria-label="Case information" className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                Case Information
              </h3>
              <CaseTemplateDialog
                projectId={projectId}
                disabled={busy || isRevealing}
                editContext={item ? {
                  content: { ...content, assertionMethods: Object.fromEntries(overrides) },
                  knownSecrets: Object.values(decryptedByToken),
                } : undefined}
                onApply={(changes, sourceId) => {
                  setTemplateId(sourceId);
                  setContent(current => ({ ...current, ...changes }));
                  if (!item || changes.expected !== undefined) setOverrides([]);
                  setTokenMaps(current => ({
                    ...current,
                    ...Object.fromEntries(Object.keys(changes).filter(field => field !== "method").map(field => [field, []])),
                  }));
                }}
              />
            </div>

            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-[minmax(180px,240px)_minmax(0,1fr)]">
              <div className="space-y-1.5">
                <Label htmlFor={`${fieldId}-case-key`} className="text-xs font-medium text-[var(--text-secondary)]">
                  Case ID
                </Label>
                <Input
                  id={`${fieldId}-case-key`}
                  required
                  maxLength={150}
                  readOnly={Boolean(item)}
                  className={item ? "bg-[var(--surface-secondary)]/60 font-mono text-xs text-[var(--text-secondary)]" : "font-mono text-xs"}
                  value={key}
                  onChange={(event) => setKey(event.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={`${fieldId}-title`} className="text-xs font-medium text-[var(--text-secondary)]">
                  Title
                </Label>
                <Input
                  id={`${fieldId}-title`}
                  required
                  maxLength={240}
                  value={content.title}
                  onChange={(event) =>
                    setContent((current) => ({ ...current, title: event.target.value }))
                  }
                />
              </div>
            </div>
          </section>

          {/* Test Case Definition */}
          <section aria-label="Test case definition" className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  {hasConversation ? "Chat Conversation" : "Test Case Definition"}
                </h3>
                {hasConversation && content.conversation && (
                  <Badge variant="default">
                    {content.conversation.turns.length}{" "}
                    {content.conversation.turns.length === 1 ? "message" : "messages"}
                  </Badge>
                )}
              </div>
              {!hasConversation && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 text-xs"
                  disabled={busy || isRevealing}
                  onClick={() =>
                    setContent((current) => ({
                      ...current,
                      conversation: createDefaultConversationFromContent(
                        current,
                        Object.fromEntries(overrides),
                      ),
                    }))
                  }
                >
                  <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
                  Chat Builder
                </Button>
              )}
            </div>

            {hasConversation && content.conversation ? (
              <div className="space-y-4">
                <QaCaseTextField
                  id={`${fieldId}-precondition`}
                  label="Preconditions"
                  rows={2}
                  textareaClassName="min-h-[60px]"
                  maxLength={4000}
                  value={content.precondition}
                  required={false}
                  maskedCount={showCredentials ? 0 : tokenMaps.precondition?.length ?? 0}
                  variables={environmentVariables.filter((variable) => !variable.credential)}
                  busy={busy}
                  onValueChange={(value) =>
                    setContent((current) => ({ ...current, precondition: value }))
                  }
                />
                <ConversationBuilderPanel
                  conversation={content.conversation}
                  caseContent={content}
                  analysis={preparation?.analysis}
                  initialFocusRequirement={initialFocusRequirement}
                  environmentVariables={environmentVariables}
                  disabled={busy || isRevealing}
                  onChange={(nextConv) =>
                    setContent((current) => ({ ...current, conversation: nextConv }))
                  }
                  onDisableBuilder={() =>
                    setContent((current) => {
                      const next = { ...current };
                      delete next.conversation;
                      return next;
                    })
                  }
                />
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
                {/* Left Column: Preconditions + Test Data */}
                <div className="min-w-0 space-y-4">
                  {leftEditorFields.map(([field, label, limit, rows, heightClass]) => (
                    <QaCaseTextField
                      key={field}
                      id={`${fieldId}-${field}`}
                      label={label}
                      rows={rows}
                      textareaClassName={heightClass}
                      maxLength={limit}
                      value={content[field]}
                      required={!content.draft && !content.skipReason?.trim() && field !== "testData"}
                      maskedCount={showCredentials ? 0 : tokenMaps[field]?.length ?? 0}
                      variables={field === "testData"
                        ? environmentVariables
                        : environmentVariables.filter((variable) => !variable.credential)}
                      busy={busy}
                      onValueChange={(value) => setContent((current) => ({ ...current, [field]: value }))}
                    />
                  ))}
                </div>

                {/* Right Column: Test Steps + Expected Result */}
                <div className="min-w-0 space-y-4">
                  {rightEditorFields.map(([field, label, limit, rows, heightClass]) => (
                    <QaCaseTextField
                      key={field}
                      id={`${fieldId}-${field}`}
                      label={label}
                      rows={rows}
                      textareaClassName={heightClass}
                      maxLength={limit}
                      value={content[field]}
                      required={!content.draft && !content.skipReason?.trim()}
                      maskedCount={showCredentials ? 0 : tokenMaps[field]?.length ?? 0}
                      variables={field === "steps"
                        ? environmentVariables
                        : environmentVariables.filter((variable) => !variable.credential)}
                      busy={busy}
                      onValueChange={(value) => setContent((current) => ({ ...current, [field]: value }))}
                    />
                  ))}
                </div>
              </div>
            )}
          </section>

          {/* Collapsible Advanced Settings */}
          <section
            aria-label="Advanced settings"
            className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-primary)]"
          >
            <button
              type="button"
              aria-expanded={isAdvancedExpanded}
              aria-controls={`${fieldId}-advanced-panel`}
              onClick={() => setAdvancedOpen((prev) => !prev)}
              className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-[var(--surface-secondary)]/45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]/40 rounded-lg"
            >
              <div className="flex min-w-0 items-center gap-2.5">
                <Settings2 className="h-4 w-4 shrink-0 text-[var(--text-muted)]" aria-hidden="true" />
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-medium text-[var(--text-primary)]">
                      Advanced
                    </span>
                    {advancedConfiguredCount > 0 && (
                      <Badge variant="default">
                        {advancedConfiguredCount} configured
                      </Badge>
                    )}
                    {hasDuplicateOverride && (
                      <Badge variant="gold">Duplicate override</Badge>
                    )}
                  </div>
                  <p className="text-xs text-[var(--text-muted)]">
                    Matching method, login dependency group, skip reason, and assertion overrides
                  </p>
                </div>
              </div>
              <ChevronDown
                className={`h-4 w-4 shrink-0 text-[var(--text-muted)] transition-transform duration-150 ${isAdvancedExpanded ? "rotate-180" : ""
                  }`}
                aria-hidden="true"
              />
            </button>

            {isAdvancedExpanded && (
              <div
                id={`${fieldId}-advanced-panel`}
                className="space-y-4 border-t border-[var(--border-subtle)] px-4 py-4"
              >
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  <div className="space-y-1.5">
                    <span className="block text-xs font-medium text-[var(--text-secondary)]">
                      Default matching method
                    </span>
                    <SelectField
                      aria-label="Default matching method"
                      value={content.method}
                      onValueChange={(next) =>
                        setContent((current) => ({
                          ...current,
                          method: next as QaCaseContent["method"],
                        }))
                      }
                      options={matchingMethods.map((method) => ({
                        value: method,
                        label: method,
                      }))}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor={`${fieldId}-login-group`} className="text-xs font-medium text-[var(--text-secondary)]">
                      Login dependency group (optional)
                    </Label>
                    <Input
                      id={`${fieldId}-login-group`}
                      maxLength={100}
                      placeholder="Same value for cases that depend on the same login"
                      value={content.loginGroup ?? ""}
                      onChange={(event) =>
                        setContent((current) => ({ ...current, loginGroup: event.target.value }))
                      }
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor={`${fieldId}-skip-reason`} className="text-xs font-medium text-[var(--text-secondary)]">
                    Reason to skip this case during execution (optional)
                  </Label>
                  <Input
                    id={`${fieldId}-skip-reason`}
                    maxLength={1000}
                    value={content.skipReason ?? ""}
                    onChange={(event) =>
                      setContent((current) => ({ ...current, skipReason: event.target.value }))
                    }
                  />
                </div>

                <fieldset className="space-y-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-3.5">
                  <legend className="px-1 text-xs font-semibold text-[var(--text-primary)]">
                    Assertion overrides
                  </legend>
                  <p className="text-xs text-[var(--text-secondary)]">
                    Matching methods apply to text, value, and URL assertions. Visibility and element-state
                    checks keep their own behavior.
                  </p>
                  {hasDuplicateOverride && (
                    <p role="alert" className="text-xs text-[var(--status-fail-fg)]">
                      Each assertion override must use a unique assertion number.
                    </p>
                  )}
                  {overrides.map(([index, method], row) => (
                    <div className="flex flex-wrap items-center gap-2" key={row}>
                      <Input
                        className="w-28"
                        type="number"
                        min={1}
                        max={99}
                        required
                        aria-label="Assertion number"
                        placeholder="#"
                        value={index}
                        onChange={(event) =>
                          setOverrides((current) =>
                            current.map((entry, i) => (i === row ? [event.target.value, entry[1]] : entry)),
                          )
                        }
                      />
                      <SelectField
                        className="w-36"
                        aria-label="Assertion matching method"
                        value={method}
                        onValueChange={(next) =>
                          setOverrides((current) =>
                            current.map((entry, i) =>
                              i === row
                                ? [entry[0], next as QaCaseContent["method"]]
                                : entry,
                            ),
                          )
                        }
                        options={matchingMethods.map((option) => ({
                          value: option,
                          label: option,
                        }))}
                      />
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

                <AdvancedExecutionPanel
                  content={content}
                  currentCaseKey={key}
                  availableCases={availableCases}
                  onChange={(patch) =>
                    setContent((current) => {
                      const next = { ...current, ...patch };
                      if (patch.dependencies === undefined && "dependencies" in patch) delete next.dependencies;
                      if (patch.identity === undefined && "identity" in patch) delete next.identity;
                      if (patch.mutation === undefined && "mutation" in patch) delete next.mutation;
                      if (patch.asyncVerification === undefined && "asyncVerification" in patch) delete next.asyncVerification;
                      if (patch.semanticEvaluation === undefined && "semanticEvaluation" in patch) delete next.semanticEvaluation;
                      return next;
                    })
                  }
                />
              </div>
            )}
          </section>
        </div>
      </div>

      {/* Persistent Modal Footer */}
      <DialogFooter className="shrink-0 flex-row flex-wrap items-center justify-between gap-3 border-t border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-6 py-3.5 sm:justify-between">
        <label className="inline-flex cursor-pointer items-center gap-2 text-sm text-[var(--text-primary)] select-none">
          <input
            type="checkbox"
            className="h-4 w-4 rounded border-[var(--border-subtle)] accent-[var(--primary)]"
            checked={content.draft}
            onChange={(event) => {
              const draft = event.currentTarget.checked;
              setContent((current) => ({ ...current, draft }));
            }}
          />
          <span>Save as draft</span>
        </label>
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button type="button" variant="outline" disabled={busy} onClick={onCancel}>
            Cancel
          </Button>
          {content.draft && !needsCredentialReview(content) && (
            <Button
              type="button"
              disabled={busy || hasDuplicateOverride || conversationErrors.length > 0}
              onClick={() => submitCase(false)}
            >
              {busy ? "Saving…" : "Save & Mark Ready"}
            </Button>
          )}
          <Button
            type="submit"
            variant={content.draft && !needsCredentialReview(content) ? "outline" : "default"}
            disabled={busy || hasDuplicateOverride || conversationErrors.length > 0}
          >
            {busy
              ? "Saving…"
              : content.draft
                ? "Save Draft"
                : item
                  ? "Save Case"
                  : "Add Case"}
          </Button>
        </div>
      </DialogFooter>
    </form>
  );
}
