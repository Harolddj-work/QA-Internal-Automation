import { posix as path } from "node:path";
import ExcelJS from "exceljs";
import JSZip from "jszip";

const parts = {
  comments: { pathStem: "xl/comments", extension: ".xml", canonical: /^xl\/comments\d+\.xml$/ },
  vmlDrawing: { pathStem: "xl/drawings/vmlDrawing", extension: ".vml", canonical: /^xl\/drawings\/vmlDrawing\d+\.vml$/ },
} as const;

async function normalizeNoteRelationships(bytes: Buffer): Promise<Buffer | undefined> {
  const zip = await JSZip.loadAsync(bytes);
  const relationships = Object.values(zip.files).filter(entry =>
    /^xl\/worksheets\/_rels\/sheet\d+\.xml\.rels$/.test(entry.name),
  );
  const normalizedParts = new Map<string, string>();
  let changed = false;

  for (const relationshipsFile of relationships) {
    const original = await relationshipsFile.async("string");
    const normalized = original.replace(/<(?:[\w.-]+:)?Relationship(?=\s)[^>]*>/g, tag => {
      const type = /\sType\s*=\s*(['"])([^'"]+)\1/.exec(tag)?.[2];
      const target = /\sTarget\s*=\s*(['"])([^'"]+)\1/.exec(tag);
      const partType = type?.split("/").at(-1);
      if ((partType !== "comments" && partType !== "vmlDrawing") || !target?.[2]
        || /\sTargetMode\s*=\s*(['"])External\1/i.test(tag)) return tag;

      const originalPath = path.resolve("/xl/worksheets", target[2]).slice(1);
      if (!originalPath.startsWith("xl/")) return tag;
      const entry = zip.file(originalPath);
      if (!entry) return tag;

      const part = parts[partType];
      let canonicalPath = normalizedParts.get(originalPath) ?? originalPath;
      if (!part.canonical.test(canonicalPath)) {
        // ExcelJS recognizes note parts by filename and indexes them by their conventional relative targets.
        let index = 1;
        do {
          canonicalPath = part.pathStem + index++ + part.extension;
        } while (zip.file(canonicalPath));
        zip.file(canonicalPath, entry.async("nodebuffer"));
        normalizedParts.set(originalPath, canonicalPath);
      }

      const relativeTarget = path.relative("xl/worksheets", canonicalPath);
      return relativeTarget === target[2] ? tag : tag.replace(target[0], " Target=" + target[1] + relativeTarget + target[1]);
    });
    if (normalized !== original) {
      zip.file(relationshipsFile.name, normalized);
      changed = true;
    }
  }
  return changed ? zip.generateAsync({ type: "nodebuffer" }) : undefined;
}

export async function readWorkbook(bytes: Buffer): Promise<ExcelJS.Workbook> {
  const load = async (input: Buffer) => {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(input as unknown as Parameters<ExcelJS.Xlsx["load"]>[0]);
    return workbook;
  };

  try {
    return await load(bytes);
  } catch (error) {
    if (!(error instanceof TypeError) || !error.message.includes("reading 'comments'")) throw error;
    const normalized = await normalizeNoteRelationships(bytes);
    if (!normalized) throw new Error("Unable to read Excel notes because the workbook references a missing or unsupported note file.", { cause: error });
    return load(normalized);
  }
}
