import { inflateRawSync } from "node:zlib";

export type SheetImage = { row: number; col: number; file: string };
export type SheetView = { name: string; rows: string[][]; images: SheetImage[] };
const MAX_ROWS = 80;

/** Every sheet in an .xlsx, with the product photos that sit in cells. Older .xls files are not read here. */
export function previewXlsx(file: Buffer): { sheets: SheetView[] } | null {
  const files = unzip(file);
  if (!files) return null;
  const book = text(files, "xl/workbook.xml");
  const rels = text(files, "xl/_rels/workbook.xml.rels");
  if (!book || !rels) return null;
  const sheets: SheetView[] = [];
  for (const tag of book.match(/<sheet\b[^>]*>/g) ?? []) {
    const name = /name="([^"]*)"/.exec(tag)?.[1];
    const rid = /r:id="([^"]+)"/.exec(tag)?.[1];
    if (!name || !rid) continue;
    const target = new RegExp(`Id="${rid}"[^>]*Target="([^"]+)"`).exec(rels)?.[1] ?? new RegExp(`Target="([^"]+)"[^>]*Id="${rid}"`).exec(rels)?.[1];
    if (!target) continue;
    const path = target.startsWith("/") ? target.slice(1) : `xl/${target.replace(/^\.\//, "")}`;
    const xml = text(files, path);
    if (!xml) continue;
    const view = readSheet(xml, shared(text(files, "xl/sharedStrings.xml") ?? ""), pictures(files, path));
    if (view.rows.length) sheets.push({ name: decode(name), ...view });
  }
  return sheets.length ? { sheets } : null;
}

/** One picture stored inside the workbook. `file` is a path like xl/media/image1.png. */
export function sheetMedia(file: Buffer, name: string): { mime: string; data: Buffer } | null {
  if (!/^xl\/media\/image\d+\.(png|jpe?g|gif|webp)$/i.test(name)) return null;
  const files = unzip(file);
  const data = files?.get(name);
  if (!data) return null;
  const ext = name.split(".").pop()?.toLowerCase();
  const mime = ext === "png" ? "image/png" : ext === "gif" ? "image/gif" : ext === "webp" ? "image/webp" : "image/jpeg";
  return { mime, data };
}

function readSheet(xml: string, strings: string[], images: { excelRow: number; col: number; file: string }[]): { rows: string[][]; images: SheetImage[] } {
  const cells = new Map<string, string>();
  let maxRow = 0, minCol = 999, maxCol = 0;
  for (const cell of xml.match(/<c\b[\s\S]*?(?:\/>|<\/c>)/g) ?? []) {
    const ref = /r="([A-Z]+)(\d+)"/.exec(cell);
    if (!ref) continue;
    const c = col(ref[1]), r = Number(ref[2]);
    const kind = /t="([^"]+)"/.exec(cell)?.[1] ?? "";
    const raw = /<v>([\s\S]*?)<\/v>/.exec(cell)?.[1] ?? (/<t[^>]*>([\s\S]*?)<\/t>/.exec(cell)?.[1] ?? "");
    const value = kind === "s" ? strings[Number(raw)] ?? "" : decode(raw);
    if (!value) continue;
    cells.set(`${r}:${c}`, value);
    maxRow = Math.max(maxRow, r);
    minCol = Math.min(minCol, c);
    maxCol = Math.max(maxCol, c);
  }
  for (const image of images) { minCol = Math.min(minCol, image.col); maxCol = Math.max(maxCol, image.col); }
  if (!Number.isFinite(minCol)) return { rows: [], images: [] };
  const rows: string[][] = [];
  const kept: number[] = [];
  for (let r = 1; r <= maxRow && rows.length < MAX_ROWS; r++) {
    const line: string[] = [];
    let used = images.some((image) => image.excelRow === r);
    for (let c = minCol; c <= maxCol; c++) { const v = cells.get(`${r}:${c}`) ?? ""; if (v) used = true; line.push(v); }
    if (!used) continue;
    kept.push(r);
    rows.push(line);
  }
  const at = new Map(kept.map((excel, i) => [excel, i]));
  return { rows, images: images.flatMap((image) => { const row = at.get(image.excelRow); return row == null ? [] : [{ row, col: image.col - minCol, file: image.file }]; }) };
}

function pictures(files: Map<string, Buffer>, sheetPath: string): { excelRow: number; col: number; file: string }[] {
  const relPath = sheetPath.replace(/xl\/worksheets\//, "xl/worksheets/_rels/") + ".rels";
  const rels = text(files, relPath) ?? "";
  const drawing = /Target="([^"]*drawing[^"]+)"/.exec(rels)?.[1];
  if (!drawing) return [];
  const path = drawing.startsWith("/") ? drawing.slice(1) : `xl/worksheets/${drawing.replace(/^\.\//, "")}`.replace("xl/worksheets/../", "xl/");
  const xml = text(files, path);
  const drawRels = text(files, path.replace(/xl\/drawings\//, "xl/drawings/_rels/") + ".rels") ?? "";
  if (!xml) return [];
  const out: { excelRow: number; col: number; file: string }[] = [];
  for (const anchor of xml.match(/<xdr:(?:twoCellAnchor|oneCellAnchor)[\s\S]*?<\/xdr:(?:twoCellAnchor|oneCellAnchor)>/g) ?? []) {
    const row = Number(/<xdr:from>[\s\S]*?<xdr:row>(\d+)/.exec(anchor)?.[1]);
    const colN = Number(/<xdr:from>[\s\S]*?<xdr:col>(\d+)/.exec(anchor)?.[1]);
    const embed = /r:embed="([^"]+)"/.exec(anchor)?.[1];
    const target = embed ? (new RegExp(`Id="${embed}"[^>]*Target="([^"]+)"`).exec(drawRels)?.[1] ?? "") : "";
    const file = target.replace(/^\.\.\//, "xl/");
    if (Number.isFinite(row) && Number.isFinite(colN) && /^xl\/media\//.test(file)) out.push({ excelRow: row + 1, col: colN, file });
  }
  return out;
}

function shared(xml: string): string[] {
  const out: string[] = [];
  for (const si of xml.match(/<si\b[\s\S]*?<\/si>/g) ?? []) out.push(decode((si.match(/<t[^>]*>([\s\S]*?)<\/t>/g) ?? []).map((t) => t.replace(/<[^>]+>/g, "")).join("")));
  return out;
}

function col(letters: string): number {
  let n = 0;
  for (const c of letters) n = n * 26 + (c.charCodeAt(0) - 64);
  return n - 1;
}

function text(files: Map<string, Buffer>, path: string): string | null {
  const hit = files.get(path) ?? files.get(path.replace(/^xl\//, ""));
  return hit ? hit.toString("utf8") : null;
}

function decode(s: string): string {
  return s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
}

let packed: { data: Buffer; files: Map<string, Buffer> } | null = null;
function unzip(file: Buffer): Map<string, Buffer> | null {
  if (packed?.data === file) return packed.files;
  const out = new Map<string, Buffer>();
  let i = 0;
  while (i + 30 <= file.length) {
    if (file.readUInt32LE(i) !== 0x04034b50) break;
    const method = file.readUInt16LE(i + 8);
    const size = file.readUInt32LE(i + 18);
    const nameLen = file.readUInt16LE(i + 26);
    const extra = file.readUInt16LE(i + 28);
    const name = file.subarray(i + 30, i + 30 + nameLen).toString("utf8");
    const start = i + 30 + nameLen + extra;
    if (!size || start + size > file.length) return out.size ? out : null;
    try {
      const raw = method === 0 ? file.subarray(start, start + size) : method === 8 ? inflateRawSync(file.subarray(start, start + size)) : null;
      if (raw && !name.endsWith("/")) out.set(name, raw);
    } catch { return null; }
    i = start + size;
  }
  if (!out.size) return null;
  packed = { data: file, files: out };
  return out;
}
