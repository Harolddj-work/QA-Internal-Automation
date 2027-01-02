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

const SPREADSHEETML_MAIN_NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const SPREADSHEETML_PART_PATTERN =
  /^xl\/(?:workbook|sharedStrings|styles|calcChain|comments\d+|worksheets\/sheet\d+|tables\/table\d+)\.xml$/i;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function normalizeSpreadsheetMlXml(xml: string): string {
  // Locate the root opening tag (skipping XML declaration, BOM, comments, and whitespace).
  const rootTagMatch = xml.match(/^(?:\uFEFF)?(?:\s*<\?[\s\S]*?\?>|\s*<!--[\s\S]*?-->)*\s*(<[^!?][^>]*>)/);
  if (!rootTagMatch?.[1]) return xml;

  const rootTag = rootTagMatch[1];
  const nsDeclRegex = new RegExp(
    `\\sxmlns:([A-Za-z_][\\w.-]*)\\s*=\\s*(['"])${escapeRegExp(SPREADSHEETML_MAIN_NS)}\\2`,
  );
  const nsMatch = rootTag.match(nsDeclRegex);
  if (!nsMatch?.[1]) return xml;

  const prefix = nsMatch[1];
  const quote = nsMatch[2] ?? '"';
  const hasDefaultSpreadsheetNs = new RegExp(
    `\\sxmlns\\s*=\\s*(['"])${escapeRegExp(SPREADSHEETML_MAIN_NS)}\\1`,
  ).test(rootTag);

  const updatedRootTag = hasDefaultSpreadsheetNs
    ? rootTag.replace(nsDeclRegex, "")
    : rootTag.replace(nsDeclRegex, ` xmlns=${quote}${SPREADSHEETML_MAIN_NS}${quote}`);

  const rootStart = rootTagMatch.index! + rootTagMatch[0].length - rootTag.length;
  const withDefaultNs =
    xml.slice(0, rootStart) + updatedRootTag + xml.slice(rootStart + rootTag.length);

  // Strip only the SpreadsheetML main namespace prefix from XML element tag names,
  // preserving CDATA sections, XML comments, text nodes, attributes, and other namespaces.
  const tagNamePrefixRegex = new RegExp(`^<(\\/?)${escapeRegExp(prefix)}:([A-Za-z_][\\w.-]*)(?=[\\s/>])`);
  return withDefaultNs.replace(/<!\[CDATA\[[\s\S]*?\]\]>|<!--[\s\S]*?-->|<\/?[^>]+>/g, (token) => {
    if (token.startsWith("<![CDATA[") || token.startsWith("<!--")) return token;
    return token.replace(tagNamePrefixRegex, "<$1$2");
  });
}

export async function normalizeSpreadsheetMlNamespaces(bytes: Buffer): Promise<Buffer | undefined> {
  const zip = await JSZip.loadAsync(bytes);
  let changed = false;

  for (const entry of Object.values(zip.files)) {
    if (entry.dir || !SPREADSHEETML_PART_PATTERN.test(entry.name)) continue;
    const original = await entry.async("string");
    const normalized = normalizeSpreadsheetMlXml(original);
    if (normalized !== original) {
      zip.file(entry.name, normalized);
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

  let current = bytes;
  let normalizedNotes = false;
  let normalizedNamespaces = false;

  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return await load(current);
    } catch (error) {
      if (
        !normalizedNotes
        && error instanceof TypeError
        && error.message.includes("reading 'comments'")
      ) {
        normalizedNotes = true;
        const normalized = await normalizeNoteRelationships(current);
        if (!normalized) {
          throw new Error("Unable to read Excel notes because the workbook references a missing or unsupported note file.", { cause: error });
        }
        current = normalized;
        continue;
      }

      if (!normalizedNamespaces) {
        normalizedNamespaces = true;
        const normalized = await normalizeSpreadsheetMlNamespaces(current).catch(() => undefined);
        if (normalized) {
          current = normalized;
          continue;
        }
      }

      throw error;
    }
  }

  return load(current);
}
