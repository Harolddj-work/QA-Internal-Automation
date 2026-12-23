import type ExcelJS from "exceljs";
import { redactEvidenceValue } from "../execution/evidence.ts";
import type {
    BehaviorValidationResult,
    ConversationBranchOutcome,
    ConversationContextValidationResult,
    ConversationExecutionTrace,
    ConversationTurnResult,
} from "../execution/results.ts";
import {
    conversationTurnLabels,
    type IntentAlignmentResult,
    type NluValidationResult,
} from "../qa/contracts.ts";

export const AI_VALIDATION_SHEET_NAME = "AI Validation" as const;

export type AiValidationColumnKey =
    | "testCaseId"
    | "attempt"
    | "turn"
    | "input"
    | "expected"
    | "actual"
    | "method"
    | "matchScore"
    | "checkResult"
    | "expectedIntent"
    | "intentScore"
    | "intentResult"
    | "nluConfidence"
    | "nluResult"
    | "contextResult"
    | "behaviorResult"
    | "flowResult"
    | "details";

export interface AiValidationColumnSpec {
    key: AiValidationColumnKey;
    header: string;
    width: number;
    kind: "text" | "number" | "score" | "verdict" | "intentLabel";
}

const ALL_AI_VALIDATION_COLUMNS: readonly AiValidationColumnSpec[] = [
    { key: "testCaseId", header: "Test Case ID", width: 18, kind: "text" },
    { key: "attempt", header: "Attempt", width: 10, kind: "number" },
    { key: "turn", header: "Turn", width: 8, kind: "number" },
    { key: "input", header: "Input", width: 30, kind: "text" },
    { key: "expected", header: "Expected", width: 34, kind: "text" },
    { key: "actual", header: "Actual", width: 34, kind: "text" },
    { key: "method", header: "Method", width: 12, kind: "text" },
    { key: "matchScore", header: "Match Score", width: 14, kind: "score" },
    { key: "checkResult", header: "Check result", width: 16, kind: "verdict" },
    { key: "expectedIntent", header: "Expected Intent", width: 24, kind: "intentLabel" },
    { key: "intentScore", header: "Intent Score", width: 14, kind: "score" },
    { key: "intentResult", header: "Intent Result", width: 16, kind: "verdict" },
    { key: "nluConfidence", header: "Native NLU Confidence", width: 20, kind: "score" },
    { key: "nluResult", header: "NLU Result", width: 16, kind: "verdict" },
    { key: "contextResult", header: "Context Result", width: 16, kind: "verdict" },
    { key: "behaviorResult", header: "Behavior Result", width: 16, kind: "verdict" },
    { key: "flowResult", header: "Flow Result", width: 16, kind: "verdict" },
    { key: "details", header: "Details", width: 54, kind: "text" },
];

export const CONVERSATION_TURN_LOG_HEADERS = ALL_AI_VALIDATION_COLUMNS.map(
    (col) => col.header,
);

export const CONVERSATION_TURN_LOG_COLUMN_WIDTHS: readonly number[] =
    ALL_AI_VALIDATION_COLUMNS.map((col) => col.width);

export function resolveAiValidationColumns(
    rows: readonly ConversationTurnLogEntry[],
): readonly AiValidationColumnSpec[] {
    let hasIntent = false;
    let hasNlu = false;
    let hasContext = false;
    let hasBehavior = false;
    let hasFlow = false;

    for (const entry of rows) {
        const { turn, trace } = entry;
        if (turn.intentAlignment && turn.intentAlignment.decision !== "not_applicable") {
            hasIntent = true;
        }
        if (turn.nluValidation) {
            hasNlu = true;
        }
        if (turn.contextValidation) {
            hasContext = true;
        }
        if (turn.behaviorValidation || (turn.number === 1 && trace?.initialGreetingValidation)) {
            hasBehavior = true;
        }
        if (turn.branchDecision) {
            hasFlow = true;
        }
    }

    return ALL_AI_VALIDATION_COLUMNS.filter((col) => {
        if (col.key === "expectedIntent" || col.key === "intentScore" || col.key === "intentResult") {
            return hasIntent;
        }
        if (col.key === "nluConfidence" || col.key === "nluResult") {
            return hasNlu;
        }
        if (col.key === "contextResult") {
            return hasContext;
        }
        if (col.key === "behaviorResult") {
            return hasBehavior;
        }
        if (col.key === "flowResult") {
            return hasFlow;
        }
        return true;
    });
}

export type TurnLogCellValue = string | number;

export interface ConversationTurnLogEntry {
    testCaseId: string;
    attempt: number;
    turn: ConversationTurnResult;
    trace?: ConversationExecutionTrace | undefined;
    sensitiveValues?: readonly string[] | undefined;
}

const MAX_EXCEL_CELL_CHARS = 32_000;
const MAX_EXCEL_ROW_HEIGHT = 409;

const HEADER_FILL: ExcelJS.FillPattern = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: "FF003D5B" },
};

const CELL_BORDER: Partial<ExcelJS.Borders> = {
    top: { style: "thin", color: { argb: "FFCBD5E1" } },
    left: { style: "thin", color: { argb: "FFCBD5E1" } },
    bottom: { style: "thin", color: { argb: "FFCBD5E1" } },
    right: { style: "thin", color: { argb: "FFCBD5E1" } },
};

function excelColumnLetter(columnIndex: number): string {
    let index = columnIndex;
    let letter = "";
    while (index > 0) {
        const remainder = (index - 1) % 26;
        letter = String.fromCharCode(65 + remainder) + letter;
        index = Math.floor((index - 1) / 26);
    }
    return letter || "A";
}

/**
 * Prevents spreadsheet formula injection (DDE / CSV / Excel formula execution) by prefixing
 * any string whose leading or trimmed-start character is `=`, `+`, `-`, `@`, `\t`, or `\r`
 * with a single quote (`'`).
 */
export function escapeExcelFormula(value: string): string {
    if (!value) return value;
    const first = value[0];
    const trimmedFirst = value.trimStart()[0];
    if (
        first === "\t" ||
        first === "\r" ||
        trimmedFirst === "=" ||
        trimmedFirst === "+" ||
        trimmedFirst === "-" ||
        trimmedFirst === "@" ||
        trimmedFirst === "\t" ||
        trimmedFirst === "\r"
    ) {
        return `'${value}`;
    }
    return value;
}

export function safeCellText(value: string): string {
    return value.length > MAX_EXCEL_CELL_CHARS
        ? `${value.slice(0, MAX_EXCEL_CELL_CHARS - 30)} … [see execution-results.json]`
        : value;
}

export function sanitizeExcelCellText(
    value: string,
    sensitiveValues: readonly string[] = [],
): string {
    const redacted = redactEvidenceValue(value, sensitiveValues);
    const bounded = safeCellText(redacted);
    return escapeExcelFormula(bounded);
}

function normalizePercentScore(
    score: number | null | undefined,
    scale: "0_100" | "0_1",
): number | null {
    if (typeof score !== "number" || !Number.isFinite(score)) {
        return null;
    }
    if (scale === "0_100") {
        return Math.max(0, Math.min(1, score / 100));
    }
    if (score > 1 && score <= 100) {
        return Math.max(0, Math.min(1, score / 100));
    }
    return Math.max(0, Math.min(1, score));
}

function formatPercentForText(fraction: number): string {
    return `${Math.round(fraction * 100)}%`;
}

export function formatTurnCheckResult(status: ConversationTurnResult["status"]): string {
    if (status === "REVIEW") return "Needs Review";
    return conversationTurnLabels[status];
}

function formatExpectedIntent(
    alignment: IntentAlignmentResult | undefined,
    sensitiveValues: readonly string[],
): string {
    if (!alignment) return "Not recorded";
    if (alignment.expectedIntent && alignment.expectedIntent.trim()) {
        return sanitizeExcelCellText(alignment.expectedIntent.trim(), sensitiveValues);
    }
    if (alignment.decision === "not_applicable") return "Not applicable";
    return "Not recorded";
}

function formatIntentScore(alignment: IntentAlignmentResult | undefined): TurnLogCellValue {
    if (!alignment) return "Not recorded";
    if (alignment.decision === "not_applicable") return "Not applicable";
    if (!alignment.available || alignment.decision === "unavailable") return "Unavailable";
    const normalized = normalizePercentScore(alignment.score, "0_100");
    return normalized !== null ? normalized : "Not recorded";
}

function formatIntentResult(alignment: IntentAlignmentResult | undefined): string {
    if (!alignment) return "Not recorded";
    switch (alignment.decision) {
        case "aligned":
            return "Passed";
        case "misaligned":
            return "Failed";
        case "uncertain":
            return "Needs Review";
        case "not_applicable":
            return "Not applicable";
        case "unavailable":
            return "Unavailable";
    }
}

function formatNativeNluConfidence(nlu: NluValidationResult | undefined): TurnLogCellValue {
    if (!nlu) return "Not recorded";
    if (!nlu.metadataAvailable || nlu.status === "UNAVAILABLE") return "Unavailable";
    const normalized = normalizePercentScore(nlu.observedConfidence, "0_1");
    return normalized !== null ? normalized : "Unavailable";
}

function formatNluResult(nlu: NluValidationResult | undefined): string {
    if (!nlu) return "Not recorded";
    if (!nlu.metadataAvailable) {
        return nlu.status === "FAIL" ? "Failed" : "Unavailable";
    }
    switch (nlu.status) {
        case "PASS":
            return "Passed";
        case "FAIL":
            return "Failed";
        case "UNAVAILABLE":
            return "Unavailable";
    }
}

function formatContextResult(context: ConversationContextValidationResult | undefined): string {
    if (!context) return "Not recorded";
    if (
        context.status === "FAIL" ||
        context.recallChecks?.some((check) => check.status === "FAIL")
    ) {
        return "Failed";
    }
    if (
        context.status === "REVIEW" ||
        context.recallChecks?.some((check) => check.status === "REVIEW")
    ) {
        return "Needs Review";
    }
    return "Passed";
}

function formatBehaviorResult(
    turn: ConversationTurnResult,
    trace: ConversationExecutionTrace | undefined,
): string {
    const validations: BehaviorValidationResult[] = [];
    if (turn.number === 1 && trace?.initialGreetingValidation) {
        validations.push(trace.initialGreetingValidation);
    }
    if (turn.behaviorValidation) {
        validations.push(turn.behaviorValidation);
    }
    if (validations.length === 0) return "Not recorded";
    if (validations.some((item) => item.status === "FAIL")) return "Failed";
    if (validations.some((item) => item.status === "REVIEW")) return "Needs Review";
    if (validations.some((item) => item.status === "UNAVAILABLE")) return "Unavailable";
    return "Passed";
}

function formatFlowResult(
    turn: ConversationTurnResult,
    branch: ConversationBranchOutcome | undefined,
    trace: ConversationExecutionTrace | undefined,
): string {
    if (!branch) return "Not recorded";
    if (branch.ambiguous) {
        return turn.status === "FAIL" || trace?.terminatedReason === "branch_error"
            ? "Failed"
            : "Needs Review";
    }
    if (!branch.terminated && branch.destinationTurnId === null) {
        return turn.status === "REVIEW" ? "Needs Review" : "Failed";
    }
    return "Passed";
}

function formatBehaviorDetailLines(
    label: string,
    validation: BehaviorValidationResult,
): string[] {
    const lines: string[] = [];
    const statusLabel =
        validation.status === "PASS"
            ? "Passed"
            : validation.status === "FAIL"
                ? "Failed"
                : validation.status === "REVIEW"
                    ? "Needs Review"
                    : "Unavailable";
    lines.push(`${label}: ${statusLabel}${validation.summary ? ` — ${validation.summary}` : ""}`);
    for (const check of validation.checks) {
        if (check.status !== "PASS") {
            lines.push(
                `  • [${check.type}] ${check.status} (${check.policy}): ${check.reason}`,
            );
        }
    }
    return lines;
}

function buildValidationDetails(
    turn: ConversationTurnResult,
    trace: ConversationExecutionTrace | undefined,
    resolved: {
        matchScore: TurnLogCellValue;
        checkResult: string;
        intentScore: TurnLogCellValue;
        intentResult: string;
        nluConfidence: TurnLogCellValue;
        nluResult: string;
        contextResult: string;
        behaviorResult: string;
        flowResult: string;
    },
    sensitiveValues: readonly string[],
): string {
    const sections: string[] = [];

    // 0. Concise turn summary / explanation when provided
    if (turn.explanation && turn.explanation.trim()) {
        sections.push(turn.explanation.trim());
    }

    // 1. Response match
    const matchScoreText =
        typeof resolved.matchScore === "number"
            ? formatPercentForText(resolved.matchScore)
            : String(resolved.matchScore);
    const matchedRef = turn.matchedAnswer ? `; matched reference: "${turn.matchedAnswer}"` : "";
    sections.push(
        `Response match: ${turn.method} (score: ${matchScoreText}${matchedRef}).`,
    );

    // 2. Optional intent alignment (included only when recorded and applicable)
    if (turn.intentAlignment && turn.intentAlignment.decision !== "not_applicable") {
        const alignment = turn.intentAlignment;
        const notes: string[] = [];
        if (alignment.reusedSemanticEvaluation) {
            notes.push("reused semantic evaluation");
        }
        if (
            !alignment.controlsVerdict ||
            alignment.thresholdPolicy === "reporting_only_pending_aiv06_calibration"
        ) {
            notes.push("reporting-only; does not override verdict");
        }
        const scorePart =
            typeof resolved.intentScore === "number"
                ? `, score ${formatPercentForText(resolved.intentScore)}`
                : `, score ${String(resolved.intentScore)}`;
        const expectedPart = alignment.expectedIntent
            ? `, expected "${alignment.expectedIntent}"`
            : "";
        const notePart = notes.length > 0 ? ` [${notes.join("; ")}]` : "";
        const explanationPart = alignment.explanation ? ` — ${alignment.explanation}` : "";
        sections.push(
            `Intent alignment: ${resolved.intentResult}${expectedPart}${scorePart}${notePart}${explanationPart}`,
        );
    }

    // 3. Native NLU (included only when recorded)
    if (turn.nluValidation) {
        const nlu = turn.nluValidation;
        if (!nlu.metadataAvailable) {
            sections.push(
                `Native NLU: ${resolved.nluResult} (metadata unavailable; policy: ${nlu.metadataPolicy}) — ${nlu.summary}`,
            );
        } else {
            const confPart =
                typeof resolved.nluConfidence === "number"
                    ? formatPercentForText(resolved.nluConfidence)
                    : String(resolved.nluConfidence);
            const observedIntentPart = nlu.observedIntent
                ? `intent "${nlu.observedIntent}"`
                : "intent not observed";
            sections.push(
                `Native NLU: ${resolved.nluResult} (${observedIntentPart}, confidence: ${confPart}, policy: ${nlu.metadataPolicy}) — ${nlu.summary}`,
            );
        }
    }

    // 4. Context (recall & repeated questions — included only when recorded)
    if (turn.contextValidation) {
        const ctx = turn.contextValidation;
        const ctxLines: string[] = [
            `Context: ${resolved.contextResult} (policy: ${ctx.policy}) — ${ctx.summary}`,
        ];
        for (const check of ctx.recallChecks ?? []) {
            const expectedText = check.sensitive ? "[redacted]" : check.expectedDisplay;
            ctxLines.push(
                `  • Recall [${check.slot} from Turn ${check.sourceTurnIndex}]: ${check.status} (expected ${expectedText}) — ${check.reason}`,
            );
        }
        for (const finding of ctx.findings) {
            ctxLines.push(
                `  • Repeated question [${finding.slot} from Turn ${finding.suppliedAtTurn}]: ${finding.classification} — ${finding.reason}`,
            );
        }
        sections.push(ctxLines.join("\n"));
    }

    // 5. Behavior (initial greeting on Turn 1 + per-turn behavior checks — included only when recorded)
    const behaviorLines: string[] = [];
    if (turn.number === 1 && trace?.initialGreetingValidation) {
        behaviorLines.push(
            ...formatBehaviorDetailLines("Initial greeting", trace.initialGreetingValidation),
        );
    }
    if (turn.behaviorValidation) {
        behaviorLines.push(
            ...formatBehaviorDetailLines("Behavior", turn.behaviorValidation),
        );
    }
    if (behaviorLines.length > 0) {
        sections.push(behaviorLines.join("\n"));
    }

    // 6. Flow / Branching (included only when recorded)
    if (turn.branchDecision) {
        const branch = turn.branchDecision;
        const target = branch.terminated
            ? "End conversation"
            : branch.destinationTurnId ?? "Unresolved";
        const mode = branch.ambiguous
            ? "ambiguous"
            : branch.usedDefault
                ? "default"
                : branch.matchedRuleId
                    ? `rule ${branch.matchedRuleId}`
                    : "transition";
        sections.push(
            `Flow: ${resolved.flowResult} (${mode} -> ${target}) — ${branch.reason}`,
        );
    }

    // 7. Final verdict & precedence
    const failingDimensions: string[] = [];
    if (resolved.behaviorResult === "Failed") failingDimensions.push("Behavior");
    if (resolved.contextResult === "Failed") failingDimensions.push("Context");
    if (resolved.nluResult === "Failed") failingDimensions.push("Native NLU");
    if (resolved.flowResult === "Failed") failingDimensions.push("Flow");
    if (resolved.intentResult === "Failed") failingDimensions.push("Intent");

    if (turn.status === "FAIL" && failingDimensions.length > 0) {
        sections.push(
            `Final verdict: ${resolved.checkResult} (controlled by ${failingDimensions.join(", ")} failure; hard validation failures take precedence over match/intent scores).`,
        );
    } else {
        sections.push(`Final verdict: ${resolved.checkResult}.`);
    }

    return sanitizeExcelCellText(sections.join("\n"), sensitiveValues);
}

export function buildConversationTurnLogRow(
    entry: ConversationTurnLogEntry,
    columns: readonly AiValidationColumnSpec[] = ALL_AI_VALIDATION_COLUMNS,
): TurnLogCellValue[] {
    const { testCaseId, attempt, turn, trace, sensitiveValues = [] } = entry;

    const matchScoreNormalized = normalizePercentScore(turn.score, "0_100");
    const matchScore: TurnLogCellValue =
        matchScoreNormalized !== null ? matchScoreNormalized : "Not recorded";
    const checkResult = formatTurnCheckResult(turn.status);
    const expectedIntent = formatExpectedIntent(turn.intentAlignment, sensitiveValues);
    const intentScore = formatIntentScore(turn.intentAlignment);
    const intentResult = formatIntentResult(turn.intentAlignment);
    const nluConfidence = formatNativeNluConfidence(turn.nluValidation);
    const nluResult = formatNluResult(turn.nluValidation);
    const contextResult = formatContextResult(turn.contextValidation);
    const behaviorResult = formatBehaviorResult(turn, trace);
    const flowResult = formatFlowResult(turn, turn.branchDecision, trace);
    const details = buildValidationDetails(
        turn,
        trace,
        {
            matchScore,
            checkResult,
            intentScore,
            intentResult,
            nluConfidence,
            nluResult,
            contextResult,
            behaviorResult,
            flowResult,
        },
        sensitiveValues,
    );

    const cellMap: Record<AiValidationColumnKey, TurnLogCellValue> = {
        testCaseId: sanitizeExcelCellText(testCaseId, sensitiveValues),
        attempt,
        turn: turn.number,
        input: sanitizeExcelCellText(turn.input, sensitiveValues),
        expected: sanitizeExcelCellText(turn.expected.join("\n"), sensitiveValues),
        actual: sanitizeExcelCellText(turn.actual ?? "No reply captured", sensitiveValues),
        method: sanitizeExcelCellText(turn.method, sensitiveValues),
        matchScore,
        checkResult,
        expectedIntent,
        intentScore,
        intentResult,
        nluConfidence,
        nluResult,
        contextResult,
        behaviorResult,
        flowResult,
        details,
    };

    return columns.map((col) => cellMap[col.key]);
}

function estimateRowHeight(
    values: readonly TurnLogCellValue[],
    widths: readonly number[],
    minHeight = 20,
): number {
    let maxLines = 1;
    for (let i = 0; i < values.length; i += 1) {
        const value = values[i];
        if (typeof value !== "string" || !value) continue;
        const width = Math.max(8, (widths[i] ?? 20) - 2);
        let lines = 0;
        for (const segment of value.split("\n")) {
            lines += Math.max(1, Math.ceil(segment.length / width));
        }
        if (lines > maxLines) {
            maxLines = lines;
        }
    }
    return Math.min(MAX_EXCEL_ROW_HEIGHT, Math.max(minHeight, maxLines * 15 + 8));
}

function applyVerdictStyle(cell: ExcelJS.Cell, text: string): void {
    if (text === "Passed") {
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFDCFCE7" } };
        cell.font = { name: "Calibri", size: 10, bold: true, color: { argb: "FF166534" } };
        return;
    }
    if (text === "Failed") {
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFEE2E2" } };
        cell.font = { name: "Calibri", size: 10, bold: true, color: { argb: "FF991B1B" } };
        return;
    }
    if (text === "Needs Review") {
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFEF3C7" } };
        cell.font = { name: "Calibri", size: 10, bold: true, color: { argb: "FF92400E" } };
        return;
    }
    if (text === "Unavailable" || text === "Execution error") {
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF1F5F9" } };
        cell.font = { name: "Calibri", size: 10, bold: false, color: { argb: "FF475569" } };
        return;
    }
    if (text === "Not applicable" || text === "Not recorded" || text === "Not run") {
        cell.font = { name: "Calibri", size: 10, bold: false, color: { argb: "FF64748B" } };
    }
}

export function writeConversationTurnLogSheet(
    workbook: ExcelJS.Workbook,
    sheetName: string,
    rows: readonly ConversationTurnLogEntry[],
): ExcelJS.Worksheet {
    const columns = resolveAiValidationColumns(rows);
    const columnWidths = columns.map((col) => col.width);
    const sheet = workbook.addWorksheet(sheetName);
    sheet.columns = columnWidths.map((width) => ({ width }));
    sheet.views = [{ state: "frozen", ySplit: 1 }];
    sheet.autoFilter = `A1:${excelColumnLetter(columns.length)}1`;

    const headerRow = sheet.addRow(columns.map((col) => col.header));
    headerRow.height = 24;
    headerRow.eachCell({ includeEmpty: true }, (cell) => {
        cell.fill = HEADER_FILL;
        cell.font = { name: "Calibri", size: 10, bold: true, color: { argb: "FFFFFFFF" } };
        cell.alignment = { wrapText: true, vertical: "middle", horizontal: "left" };
        cell.border = CELL_BORDER;
    });

    for (const entry of rows) {
        const values = buildConversationTurnLogRow(entry, columns);
        const row = sheet.addRow(values);
        row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
            const colSpec = columns[colNumber - 1];
            const value = values[colNumber - 1];
            const isNumeric = typeof value === "number";
            cell.alignment = {
                wrapText: true,
                vertical: "top",
                horizontal: isNumeric ? "right" : "left",
            };
            cell.font = {
                name: "Calibri",
                size: 10,
                color: { argb: "FF0F172A" },
            };
            cell.border = CELL_BORDER;

            if (colSpec?.kind === "score") {
                if (isNumeric) {
                    cell.numFmt = "0%";
                } else if (typeof value === "string") {
                    applyVerdictStyle(cell, value);
                }
            } else if (colSpec?.kind === "verdict" && typeof value === "string") {
                applyVerdictStyle(cell, value);
            } else if (
                colSpec?.kind === "intentLabel" &&
                (value === "Not applicable" || value === "Not recorded")
            ) {
                applyVerdictStyle(cell, value);
            }
        });
        row.height = estimateRowHeight(values, columnWidths);
    }

    return sheet;
}
