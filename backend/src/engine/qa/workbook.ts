import ExcelJS from "exceljs";
import type { QaCaseSnapshot } from "./contracts.ts";

export async function writeQaWorkbook(filename: string, selection: readonly QaCaseSnapshot[]): Promise<void> {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("Test Cases");
    sheet.addRow(["Test Case ID", "Test Scenario", "Pre-Condition", "Test Data", "Test Steps", "Expected Output", "Actual Result", "Status", "Remarks", "Case Version", "Channel", "Actor/Role"]);
    for (const item of selection) {
        const { title, precondition, testData, steps, expected, channel, actorRole } = item.content;
        sheet.addRow([
            item.key,
            title,
            precondition,
            testData,
            steps,
            expected,
            "",
            "",
            "",
            item.version,
            channel?.trim() || "",
            actorRole?.trim() || "",
        ]);
    }
    sheet.views = [{ state: "frozen", ySplit: 1 }];
    sheet.columns.forEach((column, index) => { column.width = index === 0 ? 24 : 40; });
    await workbook.xlsx.writeFile(filename);
}
