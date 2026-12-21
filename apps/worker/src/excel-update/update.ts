import { pngDimensions, readScreenshot, type ScreenshotEvidence } from "../execution/screenshots.js";
import { readWorkbook } from "../pipeline/readWorkbook.js";
import { collectEvidenceSecrets, redactEvidenceValue } from "../execution/evidence.js";
import { MAX_RECORDED_ATTEMPTS } from "../execution/attempt-policy.js";
import ExcelJS from "exceljs";
import fs from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { cellText, extractWorksheetCases, findHeaderMap, flagWorksheetDuplicates, type HeaderMap } from "../pipeline/normalize.js";
import type { NormalizedTestCase } from "../pipeline/types.js";
import { indexBySource, sourceKey, type CaseResult, type CaseStatus } from "../execution/results.js";
import { conversationTurnLabels } from "../qa/contracts.ts";
type Workbook = ExcelJS.Workbook;
type OutputColumns = {
    actualResult: number;
    status: number;
    remarks: number;
    screenshots: number;
};
export const excelStatus: Record<CaseStatus, string> = { PASS: "Passed", FAIL: "Failed", FLAKY: "Flaky", "CANNOT RUN": "Did not Run" };
const aliases = { actualResult: ["actual result", "actual results"], status: ["status", "test status", "test result"], remarks: ["remarks", "comments", "qa remarks"] };
const norm = (s: string | null) => (s ?? "").toLowerCase().replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
function outputColumns(sheet: ExcelJS.Worksheet, header: HeaderMap): OutputColumns {
    const found: Partial<OutputColumns> = {};
    for (const key of ["actualResult", "status", "remarks"] as const) {
        const cols: number[] = [];
        sheet.getRow(header.headerRow).eachCell({ includeEmpty: false }, (c, n) => { if (aliases[key].includes(norm(cellText(c))))
            cols.push(n); });
        if (cols.length !== 1 || !cols[0])
            throw new Error(`Worksheet '${sheet.name}' must contain exactly one ${aliases[key][0]} column.`);
        found[key] = cols[0];
    }
    if (new Set(Object.values(found)).size !== 3)
        throw new Error(`Overlapping output columns in '${sheet.name}'.`);
    const screenshotCols: number[] = [];
    const headerRow = sheet.getRow(header.headerRow);
    headerRow.eachCell({ includeEmpty: false }, (cell, col) => { if (norm(cellText(cell)) === "screenshots") screenshotCols.push(col); });
    if (screenshotCols.length > 1) throw new Error(`Duplicate Screenshots columns in '${sheet.name}'.`);
    const col = screenshotCols[0] ?? sheet.columnCount + 1;
    if (col > 16384) throw new Error(`No available Screenshots column in '${sheet.name}'.`);
    const cell = headerRow.getCell(col);
    if (cell.isMerged || cell.type === ExcelJS.ValueType.Formula) throw new Error(`Unsafe Screenshots header in '${sheet.name}'.`);
    if (!screenshotCols.length) {
        cell.style = { ...headerRow.getCell(found.remarks!).style };
        cell.value = "Screenshots";
    }
    sheet.getColumn(col).width = Math.max(sheet.getColumn(col).width ?? 0, 25);
    sheet.getColumn(col).hidden = false;
    found.screenshots = col;
    return found as OutputColumns;
}
export interface PreparedWorkbook {
    workbook: Workbook;
    cases: NormalizedTestCase[];
    columns: Map<string, OutputColumns>;
}
export async function prepareWorkbook(input: string): Promise<PreparedWorkbook> {
    const workbook = await readWorkbook(await fs.readFile(input));
    const columns = new Map<string, OutputColumns>();
    const cases: NormalizedTestCase[] = [];
    for (const sheet of workbook.worksheets) {
        if (["faqs", "terms registry"].includes(norm(sheet.name)))
            continue;
        const header = findHeaderMap(sheet);
        if (!header)
            continue;
        const rows = extractWorksheetCases(sheet, header);
        if (!rows.length)
            continue;
        flagWorksheetDuplicates(rows);
        const output = outputColumns(sheet, header);
        columns.set(sheet.name, output);
        for (const row of rows) {
            for (const col of Object.values(output)) {
                const cell = sheet.getRow(row.sourceRow).getCell(col);
                if (cell.isMerged)
                    throw new Error(`Merged result cell ${sheet.name}!${cell.address} cannot be updated safely.`);
                if (cell.type === ExcelJS.ValueType.Formula)
                    throw new Error(`Formula result cell ${sheet.name}!${cell.address} cannot be overwritten safely.`);
            }
        }
        // Avoid stacking fresh evidence over old drawings. Historical passed rows are left intact.
        const activeRows = new Set(rows.filter(r => r.classification !== "SKIPPED_ALREADY_PASSED").map(r => r.sourceRow));
        if (sheet.getImages().some(image => image.range.tl.nativeCol === output.screenshots - 1 && activeRows.has(image.range.tl.nativeRow + 1)))
            throw new Error(`Existing screenshot drawings on active rows in '${sheet.name}'; use the original QA workbook.`);
        cases.push(...rows);
    }
    if (!cases.length)
        throw new Error("No test-case rows found in original workbook.");
    indexBySource(cases);
    return { workbook, cases, columns };
}
function safeCellText(s: string): string { return s.length > 32000 ? s.slice(0, 31970) + " … [see execution-results.json]" : s; }
type WorkbookResult = Pick<CaseResult, "testCaseId" | "sourceSheet" | "sourceRow" | "status" | "disposition" | "actualResult" | "remarks" | "passedAfterRetry"> & {
    attempts?: CaseResult["attempts"];
};
export function formatWorkbookStatus(result: Pick<WorkbookResult, "status" | "passedAfterRetry">): string {
    if (result.passedAfterRetry === true) return "Passed after retry";
    return excelStatus[result.status];
}
export function applyResults(prepared: PreparedWorkbook, results: readonly WorkbookResult[], statusLabel: (result: WorkbookResult) => string = formatWorkbookStatus): void {
    const bySource = indexBySource(results);
    if (bySource.size !== prepared.cases.length || prepared.cases.some(c => !bySource.has(sourceKey(c))))
        throw new Error("Execution result rows do not exactly match the original workbook.");
    for (const original of prepared.cases) {
        const result = bySource.get(sourceKey(original))!;
        if ((result.disposition === "ALREADY_PASSED") !== (original.classification === "SKIPPED_ALREADY_PASSED"))
            throw new Error("Skipped-row disposition differs from original workbook.");
        if (result.disposition === "ALREADY_PASSED" && result.status !== "PASS")
            throw new Error("Already-passed row must retain PASS classification.");
        if (result.disposition !== "ALREADY_PASSED" && result.disposition !== "EXECUTED" && result.status !== "CANNOT RUN")
            throw new Error("Blocked or unselected rows must be CANNOT RUN.");
    }
    for (const original of prepared.cases) {
        const result = bySource.get(sourceKey(original))!;
        const sheet = prepared.workbook.getWorksheet(original.sourceSheet)!;
        const row = sheet.getRow(original.sourceRow);
        const cols = prepared.columns.get(original.sourceSheet)!;
        const put = (column: number, value: string) => { const cell = row.getCell(column); cell.value = safeCellText(value); cell.alignment = { ...cell.alignment, wrapText: true }; };
        if (result.disposition === "ALREADY_PASSED") {
            // Keep historical results and manual notes; fill only a missing actual-result cell.
            if (!cellText(row.getCell(cols.actualResult)))
                put(cols.actualResult, result.actualResult);
            continue;
        }
        put(cols.actualResult, result.actualResult);
        put(cols.status, statusLabel(result));
        // Preserve existing remarks as history, but separate them from the current automation result.
        const previous = original.remarks ? `Previous remarks: ${original.remarks}` : "";
        put(cols.remarks, [result.remarks ? `QA automation: ${result.remarks}` : "", previous].filter(Boolean).join("\n"));
    }
    const turnRows: Array<[string, number, number, string, string, string, string, string, string, string]> = [];
    for (const original of prepared.cases) {
        const result = bySource.get(sourceKey(original))!;
        for (const attempt of result.attempts ?? []) {
            for (const turn of attempt.turns ?? []) {
                turnRows.push([
                    original.testCaseId,
                    attempt.attempt,
                    turn.number,
                    safeCellText(turn.input),
                    safeCellText(turn.expected.join("\n")),
                    safeCellText(turn.actual ?? "No reply captured"),
                    turn.method,
                    turn.score !== undefined ? `${turn.score}%` : "—",
                    conversationTurnLabels[turn.status],
                    safeCellText(turn.explanation),
                ]);
            }
        }
    }
    if (turnRows.length > 0 && !prepared.workbook.getWorksheet("Conversation Turn Log")) {
        const logSheet = prepared.workbook.addWorksheet("Conversation Turn Log");
        const widths = [18, 10, 8, 32, 38, 38, 14, 10, 22, 52];
        logSheet.columns = widths.map(width => ({ width }));
        logSheet.views = [{ state: "frozen", ySplit: 1 }];
        const header = logSheet.addRow(["Test Case ID", "Attempt", "Turn", "Input", "Expected", "Actual", "Method", "Score", "Check result", "Explanation"]);
        header.font = { bold: true };
        for (const values of turnRows) {
            const added = logSheet.addRow(values);
            added.eachCell(cell => {
                cell.alignment = { wrapText: true, vertical: "top" };
            });
        }
    }
}
export function workbookEvidenceSecrets(prepared: PreparedWorkbook): string[] {
    const secrets = new Set<string>();
    prepared.workbook.eachSheet(sheet => sheet.eachRow(row => row.eachCell(cell => {
        for (const value of collectEvidenceSecrets(cell.text)) secrets.add(value);
    })));
    return [...secrets];
}

export function maskWorkbookEvidence(prepared: PreparedWorkbook, sensitiveValues: readonly string[]): void {
    function containsSensitiveText(value: unknown): boolean {
        if (typeof value === "string" || typeof value === "number") {
            return redactEvidenceValue(String(value), sensitiveValues) !== String(value);
        }
        return value !== null && typeof value === "object" && !(value instanceof Date)
            && Object.values(value).some(containsSensitiveText);
    }

    prepared.workbook.eachSheet(sheet => sheet.eachRow(row => row.eachCell(cell => {
        if (cell.master !== cell) return;
        const text = cell.text;
        const masked = redactEvidenceValue(text, sensitiveValues);
        if (masked !== text || containsSensitiveText(cell.value)) cell.value = masked;
        if (cell.note && containsSensitiveText(cell.note)) cell.note = "[redacted]";
    })));
}

export async function saveWorkbook(prepared: PreparedWorkbook, output: string): Promise<void> {
    // Stage beside destination and publish with exclusive copy; never overwrite the source or previous result.
    const temporary = `${output}.${randomUUID()}.tmp`;
    try {
        await prepared.workbook.xlsx.writeFile(temporary);
        await fs.copyFile(temporary, output, fs.constants.COPYFILE_EXCL);
    }
    finally {
        await fs.rm(temporary, { force: true });
    }
}

// Images are embedded in the workbook, not external Excel hyperlinks. Existing result
// mutation stays synchronous; both workflow entry points call this before publishing.
export async function embedScreenshots(prepared: PreparedWorkbook, results: readonly Pick<CaseResult, "testCaseId" | "sourceSheet" | "sourceRow" | "status" | "disposition" | "screenshots" | "screenshotWarnings" | "remarks">[], directory: string, keepAttempts = false): Promise<void> {
    const bySource = indexBySource(results);
    if (bySource.size !== prepared.cases.length || prepared.cases.some(c => !bySource.has(sourceKey(c)))) throw new Error("Screenshot rows do not match workbook.");
    for (const original of prepared.cases) {
        const result = bySource.get(sourceKey(original))!;
        const images: ScreenshotEvidence[] = [...(result.screenshots ?? [])].sort((a, b) => a.attempt - b.attempt);
        if (images.length > (keepAttempts || result.status === "FLAKY" ? MAX_RECORDED_ATTEMPTS : 1) || new Set(images.map(i => i.attempt)).size !== images.length || (result.disposition !== "EXECUTED" && images.length)) throw new Error("Invalid screenshot retention contract.");
        if ((result.status === "PASS" || result.status === "FAIL") && images.some(i => i.status !== result.status)) throw new Error("Screenshot status differs from case result.");
        if (result.status === "FLAKY" && images.length === MAX_RECORDED_ATTEMPTS && new Set(images.map(i => i.status)).size < 2) throw new Error("Invalid flaky screenshot statuses.");
        if (result.disposition === "ALREADY_PASSED") continue;
        const sheet = prepared.workbook.getWorksheet(original.sourceSheet)!;
        const col = prepared.columns.get(original.sourceSheet)!.screenshots;
        const row = sheet.getRow(original.sourceRow), cell = row.getCell(col);
        if (result.disposition !== "EXECUTED" || !images.length) {
            cell.value = result.disposition !== "EXECUTED"
                ? `Not executed — no new screenshot. ${result.remarks}`.trim()
                : result.screenshotWarnings?.join("\n") || "Screenshot unavailable — see remarks / execution results.";
            cell.alignment = { ...cell.alignment, wrapText: true, vertical: "top" };
            continue;
        }
        // A wide column and vertically stacked thumbnails keep each test on its own row.
        sheet.getColumn(col).width = Math.max(sheet.getColumn(col).width ?? 0, 64);
        sheet.getColumn(col).hidden = false;
        const labels = images.map(i => `Attempt ${i.attempt}: ${i.status}${i.maskedCategories?.length ? ` (masked: ${i.maskedCategories.join(", ")})` : ""}`).join(" | ");
        cell.value = [original.testCaseId.slice(0, 80), labels, ...(result.screenshotWarnings ?? [])].join("\n");
        cell.alignment = { ...cell.alignment, wrapText: true, vertical: "top", horizontal: "left", shrinkToFit: false };
        cell.font = { name: "Calibri", size: 10 };
        // Use shorter thumbnails for four attempts to stay within Excel's row height limit.
        const thumbnailHeight = images.length === MAX_RECORDED_ATTEMPTS ? 100 : 120;
        let y = 88;
        for (const evidence of images) {
            const bytes = await readScreenshot(directory, original, evidence);
            const { width, height } = pngDimensions(bytes);
            const scale = Math.min(1, 380 / width, thumbnailHeight / height);
            const w = Math.max(1, Math.floor(width * scale)), h = Math.max(1, Math.floor(height * scale));
            const imageId = prepared.workbook.addImage({ base64: `data:image/png;base64,${bytes.toString("base64")}`, extension: "png" });
            // ExcelJS accepts native anchor offsets in EMUs (9525 EMU per pixel).
            // col/row are included for compatibility with the public ImagePosition type.
            const anchor = { col: col - 1, row: row.number - 1, nativeCol: col - 1, nativeRow: row.number - 1, nativeColOff: 4 * 9525, nativeRowOff: y * 9525 };
            sheet.addImage(imageId, { tl: anchor, ext: { width: w, height: h }, editAs: "oneCell" });
            y += h + 8;
        }
        row.height = Math.max(row.height ?? sheet.properties.defaultRowHeight ?? 15, Math.ceil((y + 4) * 0.75));
    }
}
