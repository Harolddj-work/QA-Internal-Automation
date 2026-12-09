import type { Cell, Worksheet } from "exceljs";
import type { NormalizedTestCase } from "./types.js";
declare const HEADER_ALIASES: Record<string, string[]>;
export interface HeaderMap {
    headerRow: number;
    columns: Partial<Record<keyof typeof HEADER_ALIASES, number>>;
}
export declare function cellText(cell: Cell | undefined): string | null;
export declare function findHeaderMap(worksheet: Worksheet): HeaderMap | null;
export declare function extractWorksheetCases(worksheet: Worksheet, headerMap: HeaderMap): NormalizedTestCase[];
export declare function flagWorksheetDuplicates(cases: NormalizedTestCase[]): number;
export {};
//# sourceMappingURL=normalize.d.ts.map