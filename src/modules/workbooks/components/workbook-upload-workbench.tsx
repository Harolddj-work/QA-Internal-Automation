"use client";

import * as React from "react";
import {
  AlertCircle,
  Globe,
  KeyRound,
  LoaderCircle,
  WandSparkles,
} from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/shared/components/ui/alert";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import { Card, CardContent } from "@/shared/components/ui/card";
import { useActiveAutomation } from "@/modules/automation/components/active-automation-provider";
import { ColumnMappingPanel } from "@/modules/workbooks/components/column-mapping-panel";
import { ConversionResultsPanel } from "@/modules/workbooks/components/conversion-results-panel";
import { FileDropzone } from "@/modules/workbooks/components/file-dropzone";
import { ImportSummaryBar } from "@/modules/workbooks/components/import-summary-bar";
import { RecordDetailDialog } from "@/modules/workbooks/components/record-detail-dialog";
import { TestCasePreviewTable } from "@/modules/workbooks/components/test-case-preview-table";
import { TwoFactorModal } from "@/modules/automation/components/two-factor-modal";
import {
  UploadedFileCard,
  type UploadedFileStatus,
} from "@/modules/workbooks/components/uploaded-file-card";
import { ValidationPanel } from "@/modules/workbooks/components/validation-panel";
import {
  ZendeskOAuthConnector,
  type ConnectedZendeskOAuth,
} from "@/modules/workbooks/components/zendesk-oauth-connector";
import { ZendeskOAuthModal } from "@/modules/workbooks/components/zendesk-oauth-modal";
import {
  ZendeskAccountConnector,
  type SignedInZendeskAccount,
} from "@/modules/workbooks/components/zendesk-account-connector";
import { ZendeskAccountModal } from "@/modules/workbooks/components/zendesk-account-modal";
import {
  parseBrowserWorkbookFile,
  processParsedWorksheet,
  WorkbookImportError,
} from "@/modules/workbooks/services";
import {
  detectWorkbookAuthRequirements,
  resolveMissingAuthPrompts,
} from "@/modules/workbooks/services/auth-requirements";
import {
  runWorkbookConversion,
  type WorkbookConversionResult,
} from "@/modules/workbooks/services/conversion-service";
import {
  fetchAutomationChallenge,
  runWorkbookAutomation,
  submitAutomationTwoFactorCode,
  type AutomationProgressSnapshot,
  type AutomationTwoFactorChallenge,
  type WorkbookAutomationResult,
} from "@/modules/automation/services/automation-service";
import type {
  CanonicalImportField,
  ColumnMapping,
  ParsedWorkbookResult,
} from "@/shared/types";

function extractWorkbookOrigins(parsed: ParsedWorkbookResult): string[] {
  const originSet = new Set<string>();
  const urlKeyPattern = /\bURL\s*[:=]\s*(https?:\/\/[^\s"'<>`)\]},;]+)/gi;
  const generalUrlPattern = /https?:\/\/[^\s"'<>`)\]},;]+/gi;

  const addCandidate = (raw: string) => {
    const cleaned = raw.replace(/[.,;:]+$/, "");
    try {
      const parsedUrl = new URL(cleaned);
      if (
        ["http:", "https:"].includes(parsedUrl.protocol) &&
        parsedUrl.hostname &&
        !parsedUrl.username &&
        !parsedUrl.password
      ) {
        originSet.add(parsedUrl.origin);
      }
    } catch {
      // Ignore malformed URL strings.
    }
  };

  for (const sheet of Object.values(parsed.worksheets)) {
    for (const row of sheet.rows) {
      for (const cell of row) {
        if (!cell || !cell.includes("http")) continue;
        for (const match of cell.matchAll(urlKeyPattern)) {
          if (match[1]) addCandidate(match[1]);
        }
        for (const match of cell.matchAll(generalUrlPattern)) {
          if (match[0]) addCandidate(match[0]);
        }
      }
    }
  }

  return Array.from(originSet);
}

type WorkbookUploadWorkbenchProps = {
  projectId: string;
};

export function WorkbookUploadWorkbench({ projectId }: WorkbookUploadWorkbenchProps) {
  const [selectedFile, setSelectedFile] = React.useState<File | null>(null);
  const [selectedFileMeta, setSelectedFileMeta] = React.useState<{
    name: string;
    size: number;
  } | null>(null);
  const [parsingPhase, setParsingPhase] = React.useState<
    "idle" | "reading" | "parsing" | "validating"
  >("idle");
  const [readProgress, setReadProgress] = React.useState<number | null>(null);
  const [isConverting, setIsConverting] = React.useState(false);
  const [conversionError, setConversionError] = React.useState<string | null>(
    null,
  );
  const [conversionResult, setConversionResult] =
    React.useState<WorkbookConversionResult | null>(null);
  const [isAutomating, setIsAutomating] = React.useState(false);
  const [allowedOrigins, setAllowedOrigins] = React.useState("");
  const [zendeskOAuthKey, setZendeskOAuthKey] = React.useState("");
  const [connectedOAuth, setConnectedOAuth] =
    React.useState<ConnectedZendeskOAuth | null>(null);
  const [isOAuthModalOpen, setIsOAuthModalOpen] = React.useState(false);
  const [zendeskAccountSession, setZendeskAccountSession] =
    React.useState<SignedInZendeskAccount | null>(null);
  const [isAccountModalOpen, setIsAccountModalOpen] = React.useState(false);

  React.useEffect(() => {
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
    return () => {
      active = false;
    };
  }, []);
  const [activeInteractionId, setActiveInteractionId] = React.useState<string | null>(null);
  const [activeTwoFactorChallenge, setActiveTwoFactorChallenge] =
    React.useState<AutomationTwoFactorChallenge | null>(null);
  const [activeProgress, setActiveProgress] =
    React.useState<AutomationProgressSnapshot | null>(null);
  const [automationError, setAutomationError] = React.useState<string | null>(null);
  const { startActiveRun, finishActiveRun } = useActiveAutomation();
  const [automationResult, setAutomationResult] =
    React.useState<WorkbookAutomationResult | null>(null);
  const [parseError, setParseError] = React.useState<{
    message: string;
    remediation?: string;
    recoverable: boolean;
  } | null>(null);

  const [parsedWorkbook, setParsedWorkbook] =
    React.useState<ParsedWorkbookResult | null>(null);
  const [selectedSheetName, setSelectedSheetName] = React.useState<string>("");
  const [headerRowOverride, setHeaderRowOverride] = React.useState<
    number | undefined
  >(undefined);
  const [mappingOverride, setMappingOverride] = React.useState<
    ColumnMapping | undefined
  >(undefined);
  const [selectedRecordId, setSelectedRecordId] = React.useState<string | null>(
    null,
  );
  const [isPreviewMinimized, setIsPreviewMinimized] = React.useState(false);
  const [isReportMinimized, setIsReportMinimized] = React.useState(false);

  const dropzoneRef = React.useRef<HTMLDivElement | null>(null);

  const handleReset = React.useCallback(() => {
    setSelectedFile(null);
    setSelectedFileMeta(null);
    setParsingPhase("idle");
    setReadProgress(null);
    setIsConverting(false);
    setConversionError(null);
    setConversionResult(null);
    setIsAutomating(false);
    setZendeskOAuthKey("");
    setConnectedOAuth(null);
    setIsOAuthModalOpen(false);
    setActiveInteractionId(null);
    setActiveTwoFactorChallenge(null);
    setActiveProgress(null);
    setAutomationError(null);
    setAutomationResult(null);
    setParseError(null);
    setParsedWorkbook(null);
    setSelectedSheetName("");
    setHeaderRowOverride(undefined);
    setMappingOverride(undefined);
    setSelectedRecordId(null);
    setIsPreviewMinimized(false);
    setIsReportMinimized(false);
  }, []);

  const handleRunConversion = React.useCallback(async () => {
    if (!selectedFile || isConverting || isAutomating) return;
    setIsPreviewMinimized(true);
    setIsReportMinimized(false);
    setIsConverting(true);
    setConversionError(null);
    setConversionResult(null);
    setAutomationError(null);
    setAutomationResult(null);
    try {
      setConversionResult(await runWorkbookConversion(selectedFile, projectId));
    } catch (error) {
      setConversionError(
        error instanceof Error
          ? error.message
          : "Test case preparation failed.",
      );
    } finally {
      setIsConverting(false);
    }
  }, [selectedFile, isConverting, isAutomating, projectId]);

  const authRequirements = React.useMemo(
    () => detectWorkbookAuthRequirements(parsedWorkbook),
    [parsedWorkbook],
  );

  React.useEffect(() => {
    if (!isAutomating || !activeInteractionId) return;

    let cancelled = false;
    let inFlight = false;

    const pollChallenge = async () => {
      if (cancelled || inFlight) return;
      inFlight = true;
      try {
        const result = await fetchAutomationChallenge(activeInteractionId);
        if (!cancelled) {
          setActiveTwoFactorChallenge(result.challenge);
          if (result.progress) {
            setActiveProgress(result.progress);
          }
        }
      } catch {
        // Ignore transient polling errors while run is active.
      } finally {
        inFlight = false;
      }
    };

    void pollChallenge();
    const interval = window.setInterval(() => {
      void pollChallenge();
    }, 900);

    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [isAutomating, activeInteractionId]);

  const executeAutomation = React.useCallback(
    async (overrides?: { oauthKey?: string; oauthSessionId?: string }) => {
      if (!selectedFile || isAutomating || isConverting) return;
      const interactionId = crypto.randomUUID();
      const effectiveOAuthKey = (overrides?.oauthKey ?? zendeskOAuthKey).trim();
      const effectiveSessionId = (
        overrides?.oauthSessionId ?? connectedOAuth?.sessionId ?? ""
      ).trim();

      setIsReportMinimized(true);
      setIsAutomating(true);
      setActiveInteractionId(interactionId);
      setActiveTwoFactorChallenge(null);
      setActiveProgress(null);
      setAutomationError(null);
      setAutomationResult(null);
      startActiveRun({
        interactionId,
        fileName: selectedFileMeta?.name ?? selectedFile.name,
        totalCases: 0,
        projectId,
      });
      try {
        setAutomationResult(
          await runWorkbookAutomation(selectedFile, projectId, {
            allowedOrigins,
            interactionId,
            ...(effectiveOAuthKey ? { zendeskOAuthKey: effectiveOAuthKey } : {}),
            ...(!effectiveOAuthKey && effectiveSessionId
              ? { zendeskOAuthSessionId: effectiveSessionId }
              : {}),
          }),
        );
      } catch (error) {
        setAutomationError(
          error instanceof Error ? error.message : "Test execution failed.",
        );
      } finally {
        setIsAutomating(false);
        setActiveInteractionId(null);
        setActiveTwoFactorChallenge(null);
        setActiveProgress(null);
        finishActiveRun(interactionId);
      }
    },
    [
      selectedFile,
      selectedFileMeta,
      projectId,
      allowedOrigins,
      zendeskOAuthKey,
      connectedOAuth,
      isAutomating,
      isConverting,
      startActiveRun,
      finishActiveRun,
    ],
  );

  const handleRunAutomation = React.useCallback(async () => {
    if (!selectedFile || isAutomating || isConverting) return;
    const prompts = resolveMissingAuthPrompts(authRequirements, {
      hasOAuthConnection: Boolean(connectedOAuth || zendeskOAuthKey.trim()),
      hasAccountSession: Boolean(zendeskAccountSession),
    });
    if (prompts.needsAccountLogin) {
      setIsAccountModalOpen(true);
      return;
    }
    if (prompts.needsOAuth) {
      setIsOAuthModalOpen(true);
      return;
    }
    await executeAutomation();
  }, [
    selectedFile,
    isAutomating,
    isConverting,
    authRequirements,
    zendeskAccountSession,
    connectedOAuth,
    zendeskOAuthKey,
    executeAutomation,
  ]);

  const handleSubmitTwoFactorCode = React.useCallback(
    async (challengeId: string, code: string) => {
      if (!activeInteractionId) return;
      await submitAutomationTwoFactorCode(activeInteractionId, { challengeId, code });
      setActiveTwoFactorChallenge(null);
    },
    [activeInteractionId],
  );

  const handleCancelTwoFactorChallenge = React.useCallback(
    async (challengeId: string) => {
      if (!activeInteractionId) return;
      await submitAutomationTwoFactorCode(activeInteractionId, {
        challengeId,
        cancel: true,
      });
      setActiveTwoFactorChallenge(null);
    },
    [activeInteractionId],
  );

  const runFileImport = React.useCallback(async (file: File) => {
    setSelectedFile(file);
    setSelectedFileMeta({ name: file.name, size: file.size });
    setParseError(null);
    setZendeskOAuthKey("");
    setIsOAuthModalOpen(false);
    setActiveInteractionId(null);
    setActiveTwoFactorChallenge(null);
    setConversionError(null);
    setConversionResult(null);
    setAutomationError(null);
    setAutomationResult(null);
    setParsedWorkbook(null);
    setSelectedSheetName("");
    setHeaderRowOverride(undefined);
    setMappingOverride(undefined);
    setSelectedRecordId(null);
    setIsPreviewMinimized(false);
    setIsReportMinimized(false);
    setReadProgress(0);
    setParsingPhase("reading");

    try {
      const parsed = await parseBrowserWorkbookFile(file, {
        onReadProgress: (percent) => setReadProgress(percent),
        onStageChange: (stage) => setParsingPhase(stage),
      });

      setParsingPhase("validating");
      processParsedWorksheet(parsed, {
        sheetName: parsed.selectedSheetName,
      });

      setParsedWorkbook(parsed);
      setSelectedSheetName(parsed.selectedSheetName);

      const origins = extractWorkbookOrigins(parsed);
      if (origins.length > 0) {
        setAllowedOrigins(origins.join(", "));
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
          message:
            "The selected file could not be read as a valid CSV or Excel workbook.",
          remediation:
            "Verify the file is not corrupted or password-protected and try again.",
          recoverable: true,
        });
      }
    } finally {
      setParsingPhase("idle");
      setReadProgress(null);
    }
  }, []);

  const processingResult = React.useMemo(() => {
    if (!parsedWorkbook || !selectedSheetName) {
      return null;
    }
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

  const handleSelectSheet = React.useCallback(
    (sheetName: string) => {
      if (!parsedWorkbook) {
        return;
      }
      setSelectedSheetName(sheetName);
      setHeaderRowOverride(undefined);
      setMappingOverride(undefined);
      setSelectedRecordId(null);
      setIsPreviewMinimized(false);
      setIsReportMinimized(false);
    },
    [parsedWorkbook],
  );

  const handleChangeHeaderRow = React.useCallback((rowIndex: number) => {
    setHeaderRowOverride(rowIndex);
    setMappingOverride(undefined);
    setSelectedRecordId(null);
  }, []);

  const handleChangeMapping = React.useCallback(
    (field: CanonicalImportField, column: string | null) => {
      if (!processingResult) {
        return;
      }
      setMappingOverride({
        ...processingResult.mapping,
        [field]: column,
      });
    },
    [processingResult],
  );

  const handleResetAutoMapping = React.useCallback(() => {
    setHeaderRowOverride(undefined);
    setMappingOverride(undefined);
  }, []);

  const handleReplaceFileAction = React.useCallback(() => {
    handleReset();
    dropzoneRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [handleReset]);

  const isLocalParsing = parsingPhase !== "idle";
  const isBusy = isLocalParsing || isConverting || isAutomating;
  const needsAutomaticMappingFix = Boolean(
    processingResult?.needsMappingConfirmation,
  );
  const selectedRecord =
    processingResult?.records.find((r) => r.id === selectedRecordId) ?? null;
  const isXlsxFile = Boolean(
    selectedFile?.name.toLocaleLowerCase().endsWith(".xlsx"),
  );

  let fileCardStatus: UploadedFileStatus = "selected";
  let fileCardDetail = "Waiting to open file";

  if (parsingPhase === "reading") {
    fileCardStatus = "reading";
    fileCardDetail = "Reading file bytes in your browser";
  } else if (parsingPhase === "parsing") {
    fileCardStatus = "parsing";
    fileCardDetail = "Opening workbook and detecting columns";
  } else if (parsingPhase === "validating") {
    fileCardStatus = "validating";
    fileCardDetail = "Normalizing rows and checking readiness";
  } else if (parseError) {
    fileCardStatus = "failed";
    fileCardDetail = parseError.message;
  } else if (processingResult) {
    const { summary } = processingResult;
    const issueTotal = summary.errorCount + summary.warningCount;
    const hasAttentionItems =
      issueTotal > 0 ||
      processingResult.needsMappingConfirmation ||
      summary.incompleteCount > 0 ||
      summary.invalidCount > 0;

    if (hasAttentionItems) {
      fileCardStatus = "needs_attention";
      fileCardDetail = `${summary.totalDataRecords} record${summary.totalDataRecords === 1 ? "" : "s"} imported · ${summary.readyForReviewCount} ready for review · ${issueTotal} issue${issueTotal === 1 ? "" : "s"}`;
    } else {
      fileCardStatus = "ready";
      fileCardDetail = `${summary.totalDataRecords} test case${summary.totalDataRecords === 1 ? "" : "s"} ready for review`;
    }
  }

  return (
    <div className="space-y-6">
      <div ref={dropzoneRef}>
        <FileDropzone
          selectedFileName={selectedFileMeta?.name ?? null}
          hasError={parseError !== null}
          isParsing={isBusy}
          onFileSelected={runFileImport}
        />
      </div>

      {/* Live status region for screen readers */}
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {selectedFileMeta
          ? `${selectedFileMeta.name}: ${fileCardDetail}`
          : "No workbook selected."}
      </div>

      {/* Dedicated local file loading / status indicator */}
      {selectedFileMeta && (isLocalParsing || parseError || !parsedWorkbook) ? (
        <UploadedFileCard
          fileName={selectedFileMeta.name}
          fileSize={selectedFileMeta.size}
          status={fileCardStatus}
          readProgress={readProgress}
          statusDetail={fileCardDetail}
          canRetry={Boolean(parseError?.recoverable && selectedFile)}
          onRetry={
            selectedFile ? () => void runFileImport(selectedFile) : undefined
          }
          onRemove={handleReset}
        />
      ) : null}

      {/* Parse Failure Alert */}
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

      {/* Parsed Workbook Summary, Validation, Preview & Preparation */}
      {parsedWorkbook && processingResult && activeWorksheet && selectedFileMeta ? (
        <div className="space-y-6">
          <ImportSummaryBar
            fileName={selectedFileMeta.name}
            fileSize={selectedFileMeta.size}
            parsed={parsedWorkbook}
            result={processingResult}
            onSelectSheet={handleSelectSheet}
            onReplaceFile={handleReplaceFileAction}
          />

          {/* Only surface column confirmation automatically when auto-detection cannot resolve required columns */}
          {needsAutomaticMappingFix ? (
            <div className="space-y-3">
              <Alert variant="warning">
                <AlertCircle className="h-4 w-4" aria-hidden="true" />
                <AlertTitle>Column Confirmation Needed</AlertTitle>
                <AlertDescription>
                  Some required columns (Test Case Title, Test Steps, or
                  Expected Result) could not be matched automatically. Select the
                  matching columns below to continue reviewing your workbook.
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

          <TestCasePreviewTable
            key={`${selectedFileMeta.name}:${selectedSheetName}:${processingResult.records.length}`}
            records={processingResult.records}
            isMinimized={isPreviewMinimized}
            onToggleMinimize={() => setIsPreviewMinimized((prev) => !prev)}
            onInspectRecord={setSelectedRecordId}
          />

          {/* Prepare Test Cases Action Card */}
          <Card>
            <CardContent className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between">
              <div className="space-y-1">
                <p className="text-sm font-semibold text-[var(--text-primary)]">
                  Prepare Test Cases
                </p>
                <p className="text-xs text-[var(--text-secondary)]">
                  {isXlsxFile
                    ? "Validate your workbook and prepare eligible test cases for automation."
                    : "Automated test preparation currently requires an .xlsx workbook. Upload an .xlsx file to prepare and run browser tests."}
                </p>
              </div>
              <Button
                type="button"
                onClick={() => void handleRunConversion()}
                disabled={!selectedFile || !isXlsxFile || isConverting || isAutomating}
              >
                {isConverting ? (
                  <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <WandSparkles className="h-4 w-4" aria-hidden="true" />
                )}
                {isConverting ? "Preparing Test Cases…" : "Prepare Test Cases"}
              </Button>
            </CardContent>
          </Card>

          {conversionError ? (
            <Alert variant="destructive">
              <AlertCircle className="h-4 w-4" aria-hidden="true" />
              <AlertTitle>Test Case Preparation Failed</AlertTitle>
              <AlertDescription>{conversionError}</AlertDescription>
            </Alert>
          ) : null}

          {conversionResult?.reusedCachedPreparation ? (
            <Alert>
              <AlertDescription>
                Detected that this workbook was already prepared with AI — reused the verified preparation without re-verifying (0 AI tokens used).
              </AlertDescription>
            </Alert>
          ) : null}

          {conversionResult ? (
            <ConversionResultsPanel
              key={`${conversionResult.sourceFileName}:${conversionResult.pipeline.totalTestCases}:${conversionResult.summary.convertedReady}:${conversionResult.summary.needsClarification}`}
              result={conversionResult}
              isConverting={isConverting}
              isAutomating={isAutomating}
              automationError={automationError}
              automationResult={automationResult}
              isMinimized={isReportMinimized}
              onToggleMinimize={() => setIsReportMinimized((prev) => !prev)}
              onRetryConversion={() => void handleRunConversion()}
              onProceedAutomation={() => void handleRunAutomation()}
            />
          ) : null}
        </div>
      ) : null}

      {authRequirements.requiresZendeskAccountLogin || zendeskAccountSession ? (
        <Card>
          <CardContent className="space-y-3 p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
                <Globe className="h-4 w-4 text-[var(--gold-primary)]" aria-hidden="true" />
                Zendesk Account Sign-In (API Test Cases)
              </div>
              <Badge variant={zendeskAccountSession ? "emerald" : "gold"}>
                {zendeskAccountSession ? "Signed in" : "API calls detected — OAuth not used"}
              </Badge>
            </div>
            <ZendeskAccountConnector
              idPrefix="zendesk-account-inline"
              detectedSubdomain={authRequirements.zendeskApiSubdomain ?? authRequirements.zendeskSubdomain}
              accountSession={zendeskAccountSession}
              disabled={isAutomating}
              onSessionChange={setZendeskAccountSession}
            />
          </CardContent>
        </Card>
      ) : null}

      {authRequirements.requiresZendeskOAuth ? (
        <Card>
          <CardContent className="space-y-3 p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
                <KeyRound className="h-4 w-4 text-[var(--gold-primary)]" aria-hidden="true" />
                Zendesk OAuth
              </div>
              <Badge variant={connectedOAuth ? "emerald" : "gold"}>
                {connectedOAuth ? "Connected" : "Detected in workbook"}
              </Badge>
            </div>
            <ZendeskOAuthConnector
              idPrefix="zendesk-oauth-inline"
              detectedSubdomain={authRequirements.zendeskSubdomain}
              connectedSession={connectedOAuth}
              manualKey={zendeskOAuthKey}
              disabled={isAutomating}
              onConnected={(session) => {
                setConnectedOAuth(session);
                setZendeskOAuthKey("");
              }}
              onDisconnected={() => setConnectedOAuth(null)}
              onChangeManualKey={(next) => {
                setZendeskOAuthKey(next);
                if (next.trim()) setConnectedOAuth(null);
              }}
            />
            <p className="text-xs text-[var(--text-secondary)]">
              Used automatically to verify Zendesk steps during this test run. Your credentials
              stay hidden and protected.
            </p>
          </CardContent>
        </Card>
      ) : null}

      <ZendeskAccountModal
        open={isAccountModalOpen}
        detectedSubdomain={authRequirements.zendeskApiSubdomain ?? authRequirements.zendeskSubdomain}
        accountSession={zendeskAccountSession}
        apiCallSignals={authRequirements.apiCallSignals}
        onSessionChange={setZendeskAccountSession}
        onCancel={() => setIsAccountModalOpen(false)}
        onConfirm={() => {
          setIsAccountModalOpen(false);
          const prompts = resolveMissingAuthPrompts(authRequirements, {
            hasOAuthConnection: Boolean(connectedOAuth || zendeskOAuthKey.trim()),
            hasAccountSession: true,
          });
          if (prompts.needsOAuth) {
            setIsOAuthModalOpen(true);
            return;
          }
          void executeAutomation();
        }}
      />

      <ZendeskOAuthModal
        open={isOAuthModalOpen}
        detectedSubdomain={authRequirements.zendeskSubdomain}
        connectedSession={connectedOAuth}
        manualKey={zendeskOAuthKey}
        matchedSignals={authRequirements.matchedSignals}
        onConnected={(session) => {
          setConnectedOAuth(session);
          setZendeskOAuthKey("");
        }}
        onDisconnected={() => setConnectedOAuth(null)}
        onChangeManualKey={(next) => {
          setZendeskOAuthKey(next);
          if (next.trim()) setConnectedOAuth(null);
        }}
        onCancel={() => setIsOAuthModalOpen(false)}
        onConfirm={() => {
          setIsOAuthModalOpen(false);
          void executeAutomation({
            oauthKey: zendeskOAuthKey,
            oauthSessionId: connectedOAuth?.sessionId,
          });
        }}
      />

      {/* Live Execution Progress & 2FA Modals are rendered globally by ActiveAutomationProvider */}

      <RecordDetailDialog
        record={selectedRecord}
        onClose={() => setSelectedRecordId(null)}
      />
    </div>
  );
}