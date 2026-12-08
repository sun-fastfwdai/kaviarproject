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

function unzip(buf: Buffer): Map<string, Buffer> {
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
    if (/^xl\/(sharedStrings\.xml|workbook\.xml|_rels\/workbook\.xml\.rels|worksheets\/[^/]+\.xml)$/.test(name)) {
      files.set(name, method === 8 ? inflateRawSync(raw) : raw);
    }
    p += 46 + nameLen + extraLen + commentLen;
  }
  return files;
}

const unxml = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d))).replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&amp;/g, "&");
const texts = (xml: string) => [...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => unxml(m[1])).join("");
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
  const strings = [...(files.get("xl/sharedStrings.xml")?.toString("utf8") ?? "").matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => texts(m[1]));
  const wb = files.get("xl/workbook.xml")?.toString("utf8") ?? "", rels = files.get("xl/_rels/workbook.xml.rels")?.toString("utf8") ?? "";
  const target = (rid: string) => rels.match(new RegExp(`<Relationship\\b[^>]*Id="${rid}"[^>]*Target="([^"]+)"`))?.[1] ?? rels.match(new RegExp(`<Relationship\\b[^>]*Target="([^"]+)"[^>]*Id="${rid}"`))?.[1];
  const tabs = [...wb.matchAll(/<sheet\b([^>]*)\/?>/g)].map((m) => {
    const name = unxml(m[1].match(/\bname="([^"]*)"/)?.[1] ?? "Sheet"), rid = m[1].match(/\br:id="([^"]+)"/)?.[1];
    const t = rid ? target(rid) : null;
    return { name, path: t ? `xl/${t.replace(/^\/?xl\//, "").replace(/^\//, "")}` : "" };
  }).filter((t) => files.has(t.path));
  if (!tabs.length) for (const k of [...files.keys()].filter((k) => k.startsWith("xl/worksheets/")).sort()) tabs.push({ name: k.split("/").pop()!.replace(/\.xml$/, ""), path: k });
  return tabs.map(({ name, path }) => ({ name, grid: readSheetXml(files.get(path)!.toString("utf8"), strings) }));
}

function readSheetXml(sheet: string, strings: string[]): Grid {
  const out: Grid = [];
  for (const r of sheet.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
    if (out.length >= MAX_ROWS) break;
    const row: string[] = [];
    for (const c of r[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = c[1], body = c[2] ?? "";
      const ref = attrs.match(/\br="([A-Z]+\d+)"/)?.[1];
      const type = attrs.match(/\bt="([^"]+)"/)?.[1];
      const v = body.match(/<v>([\s\S]*?)<\/v>/)?.[1];
      const value = type === "s" ? strings[Number(v)] ?? "" : type === "inlineStr" ? texts(body) : v == null ? "" : !type || type === "n" ? plainNumber(v) : unxml(v);
      const i = ref ? colIndex(ref) : row.length;
      while (row.length < i) row.push("");
      row[i] = value.trim();
    }
    if (row.some((x) => x)) out.push(row);
  }
  return out;
}
