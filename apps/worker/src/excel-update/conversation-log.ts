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

export const CONVERSATION_TURN_LOG_HEADERS = [
    "Test Case ID",
    "Attempt",
    "Turn",
    "Input",
    "Expected",
    "Actual",
    "Method",
    "Match Score",
    "Check result",
    "Expected Intent",
    "Intent Score",
    "Intent Result",
    "Native NLU Confidence",
    "NLU Result",
    "Context Result",
    "Behavior Result",
    "Flow Result",
    "Explanation",
    "Validation Details",
] as const;

export const CONVERSATION_TURN_LOG_COLUMN_WIDTHS: readonly number[] = [
    18, // Test Case ID
    10, // Attempt
    8,  // Turn
    30, // Input
    34, // Expected
    34, // Actual
    12, // Method
    14, // Match Score
    16, // Check result
    24, // Expected Intent
    14, // Intent Score
    16, // Intent Result
    20, // Native NLU Confidence
    16, // NLU Result
    16, // Context Result
    16, // Behavior Result
    16, // Flow Result
    42, // Explanation
    58, // Validation Details
];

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

const SCORE_COLUMN_INDICES = new Set([8, 11, 13]);
const VERDICT_COLUMN_INDICES = new Set([9, 12, 14, 15, 16, 17]);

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

    // 1. Response match
    const matchScoreText =
        typeof resolved.matchScore === "number"
            ? formatPercentForText(resolved.matchScore)
            : String(resolved.matchScore);
    const matchedRef = turn.matchedAnswer ? `; matched reference: "${turn.matchedAnswer}"` : "";
    sections.push(
        `Response match: ${turn.method} (score: ${matchScoreText}${matchedRef}).`,
    );

    // 2. Optional opt-in intent alignment (included only when explicitly recorded)
    if (turn.intentAlignment) {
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
    } else {
        sections.push("Intent alignment: Not recorded.");
    }

    // 3. Native NLU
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
    } else {
        sections.push("Native NLU: Not recorded.");
    }

    // 4. Context (recall & repeated questions)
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
    } else {
        sections.push("Context: Not recorded.");
    }

    // 5. Behavior (initial greeting on Turn 1 + per-turn behavior checks)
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
    } else {
        sections.push("Behavior: Not recorded.");
    }

    // 6. Flow / Branching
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
    } else {
        sections.push("Flow: Not recorded.");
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
    const explanation = sanitizeExcelCellText(
        turn.explanation || "Not recorded",
        sensitiveValues,
    );
    const validationDetails = buildValidationDetails(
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

    return [
        sanitizeExcelCellText(testCaseId, sensitiveValues),
        attempt,
        turn.number,
        sanitizeExcelCellText(turn.input, sensitiveValues),
        sanitizeExcelCellText(turn.expected.join("\n"), sensitiveValues),
        sanitizeExcelCellText(turn.actual ?? "No reply captured", sensitiveValues),
        sanitizeExcelCellText(turn.method, sensitiveValues),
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
        explanation,
        validationDetails,
    ];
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
    const sheet = workbook.addWorksheet(sheetName);
    sheet.columns = CONVERSATION_TURN_LOG_COLUMN_WIDTHS.map((width) => ({ width }));
    sheet.views = [{ state: "frozen", ySplit: 1 }];
    sheet.autoFilter = "A1:S1";

    const headerRow = sheet.addRow([...CONVERSATION_TURN_LOG_HEADERS]);
    headerRow.height = 24;
    headerRow.eachCell({ includeEmpty: true }, (cell) => {
        cell.fill = HEADER_FILL;
        cell.font = { name: "Calibri", size: 10, bold: true, color: { argb: "FFFFFFFF" } };
        cell.alignment = { wrapText: true, vertical: "middle", horizontal: "left" };
        cell.border = CELL_BORDER;
    });

    for (const entry of rows) {
        const values = buildConversationTurnLogRow(entry);
        const row = sheet.addRow(values);
        row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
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

            if (SCORE_COLUMN_INDICES.has(colNumber)) {
                if (isNumeric) {
                    cell.numFmt = "0%";
                } else if (typeof value === "string") {
                    applyVerdictStyle(cell, value);
                }
            } else if (VERDICT_COLUMN_INDICES.has(colNumber) && typeof value === "string") {
                applyVerdictStyle(cell, value);
            } else if (
                colNumber === 10 &&
                (value === "Not applicable" || value === "Not recorded")
            ) {
                applyVerdictStyle(cell, value);
            }
        });
        row.height = estimateRowHeight(values, CONVERSATION_TURN_LOG_COLUMN_WIDTHS);
    }

    return sheet;
}
