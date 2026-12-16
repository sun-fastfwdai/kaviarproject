import "server-only";
import { inflateRawSync } from "node:zlib";

/** A spreadsheet as rows of text cells. Reads CSV/TSV and .xlsx (first sheet) without a library. */
export type Grid = string[][];

const MAX_ROWS = 3000;

export function readCsv(text: string): Grid {
  const first = text.split(/\r?\n/, 1)[0] ?? "";
  const delim = [",", ";", "\t"].sort((a, b) => first.split(b).length - first.split(a).length)[0];
  const out: Grid = [];
  let row: string[] = [], cell = "", quoted = false;
  for (let i = 0; i < text.length && out.length < MAX_ROWS; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === delim) { row.push(cell.trim()); cell = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell.trim()); out.push(row); row = []; cell = "";
    } else cell += ch;
  }
  if (cell || row.length) { row.push(cell.trim()); out.push(row); }
  return out.filter((r) => r.some((c) => c));
}

// ---------------------------------------------------------------- .xlsx: a zip of XML files

const PARTS = /^xl\/(sharedStrings\.xml|workbook\.xml|metadata\.xml|_rels\/workbook\.xml\.rels|worksheets\/[^/]+\.xml|worksheets\/_rels\/[^/]+\.rels|drawings\/[^/]+\.xml|drawings\/_rels\/[^/]+\.rels|richData\/[^/]+\.xml|richData\/_rels\/[^/]+\.rels)$/;

function unzip(buf: Buffer, keep: (name: string) => boolean = (n) => PARTS.test(n)): Map<string, Buffer> {
  const files = new Map<string, Buffer>();
  let end = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 66000); i--) if (buf.readUInt32LE(i) === 0x06054b50) { end = i; break; }
  if (end < 0) throw new Error("not a zip");
  const count = buf.readUInt16LE(end + 10);
  let p = buf.readUInt32LE(end + 16);
  for (let n = 0; n < count && buf.readUInt32LE(p) === 0x02014b50; n++) {
    const method = buf.readUInt16LE(p + 10), size = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28), extraLen = buf.readUInt16LE(p + 30), commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString("utf8", p + 46, p + 46 + nameLen);
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const raw = buf.subarray(start, start + size);
    if (keep(name)) {
      files.set(name, method === 8 ? inflateRawSync(raw) : raw);
    }
    p += 46 + nameLen + extraLen + commentLen;
  }
  return files;
}

const unxml = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d))).replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&amp;/g, "&");
// Some workbooks prefix every tag (`<x:row>`). The prefix is optional so plain Excel files still match.
const el = (name: string) => `(?:[\\w]+:)?${name}`;
const texts = (xml: string) => [...xml.matchAll(new RegExp(`<${el("t")}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${el("t")}>`, "g"))].map((m) => unxml(m[1])).join("");
const colIndex = (ref: string) => { let n = 0; for (const ch of ref.replace(/\d+/g, "")) n = n * 26 + (ch.charCodeAt(0) - 64); return n - 1; };

// Excel keeps numbers as text like "8.809840600294E12" or "20.0": barcodes and counts read back as people typed them.
function plainNumber(v: string): string {
  if (!/^-?\d+(\.\d+)?(E[+-]?\d+)?$/i.test(v)) return v;
  const n = Number(v);
  if (!Number.isFinite(n)) return v;
  return Number.isInteger(n) ? (Math.abs(n) < 1e21 ? BigInt(n).toString() : v) : String(Math.round(n * 1e6) / 1e6);
}

export type Tab = { name: string; grid: Grid };

/** Every tab of an .xlsx workbook, in the workbook's own order. */
export function readXlsx(buf: Buffer): Tab[] {
  const files = unzip(buf);
  const strings = [...(files.get("xl/sharedStrings.xml")?.toString("utf8") ?? "").matchAll(new RegExp(`<${el("si")}>([\\s\\S]*?)<\\/${el("si")}>`, "g"))].map((m) => texts(m[1]));
  const wb = files.get("xl/workbook.xml")?.toString("utf8") ?? "", rels = files.get("xl/_rels/workbook.xml.rels")?.toString("utf8") ?? "";
  const target = (rid: string) => rels.match(new RegExp(`<Relationship\\b[^>]*Id="${rid}"[^>]*Target="([^"]+)"`))?.[1] ?? rels.match(new RegExp(`<Relationship\\b[^>]*Target="([^"]+)"[^>]*Id="${rid}"`))?.[1];
  const tabs = [...wb.matchAll(new RegExp(`<${el("sheet")}\\b([^>]*)\\/?>`, "g"))].map((m) => {
    const name = unxml(m[1].match(/\bname="([^"]*)"/)?.[1] ?? "Sheet"), rid = m[1].match(/\br:id="([^"]+)"/)?.[1];
    const t = rid ? target(rid) : null;
    return { name, path: t ? `xl/${t.replace(/^\/?xl\//, "").replace(/^\//, "")}` : "" };
  }).filter((t) => files.has(t.path));
  if (!tabs.length) for (const k of [...files.keys()].filter((k) => k.startsWith("xl/worksheets/")).sort()) tabs.push({ name: k.split("/").pop()!.replace(/\.xml$/, ""), path: k });
  const inCell = cellPictures(files);
  return tabs.map(({ name, path }) => ({ name, grid: readSheetXml(files.get(path)!.toString("utf8"), strings, floating(files, path), inCell) }));
}

// ---------------------------------------------------------------- pictures inside the workbook

/** A part's relationships (id → path in the zip), from its _rels file. */
function relsOf(files: Map<string, Buffer>, part: string): Map<string, string> {
  const dir = part.split("/").slice(0, -1).join("/"), xml = files.get(`${dir}/_rels/${part.split("/").pop()}.rels`)?.toString("utf8") ?? "";
  const out = new Map<string, string>();
  for (const m of xml.matchAll(/<Relationship\b([^>]*)\/?>/g)) {
    const id = m[1].match(/\bId="([^"]+)"/)?.[1], target = m[1].match(/\bTarget="([^"]+)"/)?.[1];
    if (!id || !target) continue;
    const parts = target.startsWith("/") ? [] : dir.split("/");
    for (const seg of target.replace(/^\//, "").split("/")) { if (seg === "..") parts.pop(); else if (seg !== ".") parts.push(seg); }
    out.set(id, parts.join("/"));
  }
  return out;
}

/** Pictures floating over a sheet, by the row (0-based) and column their top-left corner sits in. */
function floating(files: Map<string, Buffer>, sheetPath: string): Map<number, { col: number; path: string }[]> {
  const out = new Map<number, { col: number; path: string }[]>();
  const sheet = files.get(sheetPath)?.toString("utf8") ?? "", rels = relsOf(files, sheetPath);
  for (const d of sheet.matchAll(new RegExp(`<${el("drawing")}\\b[^>]*r:id="([^"]+)"`, "g"))) {
    const dpath = rels.get(d[1]); const xml = dpath ? files.get(dpath)?.toString("utf8") : null;
    if (!dpath || !xml) continue;
    const drels = relsOf(files, dpath);
    for (const a of xml.matchAll(/<(?:\w+:)?(?:twoCellAnchor|oneCellAnchor)\b[\s\S]*?<\/(?:\w+:)?(?:twoCellAnchor|oneCellAnchor)>/g)) {
      const from = a[0].match(/<(?:\w+:)?from>([\s\S]*?)<\/(?:\w+:)?from>/)?.[1] ?? "";
      const col = Number(from.match(/<(?:\w+:)?col>(\d+)</)?.[1]), row = Number(from.match(/<(?:\w+:)?row>(\d+)</)?.[1]);
      const path = drels.get(a[0].match(/r:embed="([^"]+)"/)?.[1] ?? "");
      if (!path || !/^xl\/media\//.test(path) || !Number.isFinite(row)) continue;
      out.set(row, [...(out.get(row) ?? []), { col: Number.isFinite(col) ? col : -1, path }]);
    }
  }
  return out;
}

/** Excel's "Place in cell" pictures: a cell's vm number leads, through the workbook's rich values, to its picture. */
function cellPictures(files: Map<string, Buffer>): (vm: number) => string | null {
  const meta = files.get("xl/metadata.xml")?.toString("utf8") ?? "", rv = files.get("xl/richData/rdrichvalue.xml")?.toString("utf8") ?? "";
  if (!rv) return () => null;
  const block = (xml: string, tag: string) => xml.match(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`))?.[1] ?? "";
  const valueRc = [...block(meta, "valueMetadata").matchAll(/<bk>[\s\S]*?<rc\b[^>]*\bv="(\d+)"/g)].map((m) => Number(m[1]));
  const future = [...(meta.match(/<futureMetadata\b[^>]*name="XLRICHVALUE"[^>]*>([\s\S]*?)<\/futureMetadata>/)?.[1] ?? "").matchAll(/<bk>[\s\S]*?\bi="(\d+)"/g)].map((m) => Number(m[1]));
  const structs = [...(files.get("xl/richData/rdrichvaluestructure.xml")?.toString("utf8") ?? "").matchAll(/<s\b[^>]*>([\s\S]*?)<\/s>/g)]
    .map((m) => [...m[1].matchAll(/<k\b[^>]*\bn="([^"]+)"/g)].map((k) => k[1]).indexOf("_rvRel:LocalImageIdentifier"));
  const values = [...rv.matchAll(/<rv\b([^>]*)>([\s\S]*?)<\/rv>/g)].map((m) => ({ s: Number(m[1].match(/\bs="(\d+)"/)?.[1] ?? 0), v: [...m[2].matchAll(/<v\b[^>]*>([^<]*)<\/v>/g)].map((x) => x[1]) }));
  const relIds = [...(files.get("xl/richData/richValueRel.xml")?.toString("utf8") ?? "").matchAll(/<rel\b[^>]*r:id="([^"]+)"/g)].map((m) => m[1]);
  const rels = relsOf(files, "xl/richData/richValueRel.xml");
  return (vm) => {
    const rc = valueRc[vm - 1] ?? vm - 1, i = future[rc] ?? rc, val = values[i];
    if (!val) return null;
    const at = structs[val.s] ?? 0, rel = Number(val.v[at < 0 ? 0 : at]);
    const path = rels.get(relIds[rel] ?? "");
    return path && /^xl\/media\//.test(path) ? path : null;
  };
}

const IMAGE_MIME: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif" };
/** The pictures at these paths inside an .xlsx, for saving with the products they belong to. */
export function xlsxImages(buf: Buffer, paths: string[]): Map<string, { data: Buffer; mime: string }> {
  const want = new Set(paths), out = new Map<string, { data: Buffer; mime: string }>();
  for (const [path, data] of unzip(buf, (n) => want.has(n))) {
    const mime = IMAGE_MIME[path.split(".").pop()?.toLowerCase() ?? ""];
    if (mime) out.set(path, { data, mime });
  }
  return out;
}

function readSheetXml(sheet: string, strings: string[], pictures: Map<number, { col: number; path: string }[]> = new Map(), inCell: (vm: number) => string | null = () => null): Grid {
  const out: Grid = [];
  for (const r of sheet.matchAll(new RegExp(`<${el("row")}\\b([^>]*)>([\\s\\S]*?)<\\/${el("row")}>`, "g"))) {
    if (out.length >= MAX_ROWS) break;
    const row: string[] = [], rowNum = Number(r[1].match(/\br="(\d+)"/)?.[1] ?? out.length + 1);
    for (const c of r[2].matchAll(new RegExp(`<${el("c")}\\b([^>]*?)(?:\\/>|>([\\s\\S]*?)<\\/${el("c")}>)`, "g"))) {
      const attrs = c[1], body = c[2] ?? "";
      const ref = attrs.match(/\br="([A-Z]+\d+)"/)?.[1];
      const type = attrs.match(/\bt="([^"]+)"/)?.[1];
      const v = body.match(new RegExp(`<${el("v")}>([\\s\\S]*?)<\\/${el("v")}>`))?.[1];
      const vm = Number(attrs.match(/\bvm="(\d+)"/)?.[1] ?? 0), pic = vm ? inCell(vm) : null;
      // Google Sheets' =IMAGE("https://…") keeps its link in the formula; the cell itself is empty.
      const imageUrl = unxml(body.match(new RegExp(`<${el("f")}>([\\s\\S]*?)<\\/${el("f")}>`))?.[1] ?? "").match(/^\s*IMAGE\(\s*"([^"]+)"/i)?.[1];
      const value = pic ? `xlsx-image:${pic}` : imageUrl ? imageUrl : type === "s" ? strings[Number(v)] ?? "" : type === "inlineStr" ? texts(body) : v == null ? "" : !type || type === "n" ? plainNumber(v) : unxml(v);
      const i = ref ? colIndex(ref) : row.length;
      while (row.length < i) row.push("");
      row[i] = value.trim();
    }
    // A picture floating over this row goes in the cell under it (or after the last column when that cell has text).
    for (const p of pictures.get(rowNum - 1) ?? []) {
      const at = p.col >= 0 && !row[p.col] ? p.col : row.length;
      while (row.length < at) row.push("");
      row[at] = `xlsx-image:${p.path}`;
    }
    if (row.some((x) => x)) out.push(row);
  }
  return out;
}
