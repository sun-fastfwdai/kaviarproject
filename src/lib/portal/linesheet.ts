import "server-only";
import { z } from "zod";
import { ask, type Block } from "../ai/client";
import { readCsv, readXlsx, type Grid, type Tab } from "./sheet";
import { fetchPublic } from "../ai/site";
import { FIELDS, IMAGE_CELL, MAX_ROWS, type Field, type Mapping, type Table } from "./items";

export { FIELDS, MAX_ROWS, itemsOf, num, type Field, type Item, type Mapping, type Table } from "./items";
export type SheetRead = { table: Table; mapping: Mapping; tab: string | null; tabs: string[]; note?: string; error?: never } | { error: string; table?: never; mapping?: never };
const MAX_COLS = 40;

// A brand's line sheet, in any format: CSV first, but Excel, JSON, text, PDF and photos too.
// Everything becomes one table (column names + rows); Kaviar AI maps each column to a field; the brand checks the mapping before it's saved.

// Used when Kaviar AI can't be reached: the usual column names, most specific first.
const NAMES: [Field, RegExp][] = [
  ["images", /additional\s*image/i],
  ["image", /main\s*image|\bimage\b|image\s*url|image\s*src|photo|picture/i],
  ["barcode", /\b(upc|ean|gtin|barcode)\b/i],
  ["sku", /\bsku\b|style\s*(no|#|number|code)|item\s*(no\.?|#|code|number)|product\s*code/i],
  ["keyIngredients", /key\s*ingredient/i],
  ["ingredients", /full\s*ingredient|\bingredient/i],
  ["howTo", /how\s*to\s*use|\bcare\b/i],
  ["shipSpeed", /ship\s*speed/i],
  ["dimensions", /dimension/i],
  ["weight", /weight/i],
  ["origin", /country\s*of\s*origin|\borigin\b/i],
  ["shipFrom", /ship\s*from/i],
  ["department", /department/i],
  ["subcategory", /sub\s*category/i],
  ["category", /\bcategory\b/i],
  ["size", /\bsize\b|\bvolume\b/i],
  ["scent", /\bscent\b|\bcolou?r\b/i],
  ["wholesale", /wholesale|first\s*cost/i],
  ["retail", /\bmsrp\b|retail\s*price|\bretail\b/i],
  ["cost", /\b(cost|cogs|landed|fob)\b/i],
  ["stock", /\b(stock|qty|quantity|inventory|on\s*hand)\b/i],
  ["casePack", /case\s*pack|pack\s*size/i],
  ["moq", /\bmoq\b|minimum\s*order/i],
  ["leadTime", /lead\s*time/i],
  ["brandName", /\bbrand\b/i],
  ["description", /description|selling\s*point/i],
  ["name", /product\s*name|\bproduct\b|\bname\b|\btitle\b/i],
  ["variant", /\bvariant\b|\bshade\b|\boption\b/i],
];

function byNames(columns: string[]): Mapping {
  const used = new Set<Field>();
  return columns.map((c) => {
    const f = NAMES.find(([k, re]) => !used.has(k) && re.test(c))?.[0] ?? null;
    if (f) used.add(f);
    return f;
  });
}

/** Finds the row with the column names and maps every column to a field — by reading the names and the values under them. */
async function mapGrid(grid: Grid, headerKnown: boolean, currency: string): Promise<{ header: number; mapping: Mapping }> {
  const sample = grid.slice(0, 16).map((r, i) => `${i}: ${r.slice(0, MAX_COLS).map((c) => c.slice(0, 40)).join(" | ")}`).join("\n");
  const got = await ask("kaviar", {
    system: `You map a brand's line sheet (its product list for stores and buyers) to Kaviar's product fields.
Fields: brandName, name (product name), sku, barcode (UPC/EAN), department, category, subcategory, size, scent (color or scent), retail (MSRP), wholesale (first cost), description, keyIngredients, ingredients, howTo, origin (country of origin), dimensions, weight (grams), shipSpeed, image (main image URL), images (additional image URLs). Also variant, cost, stock, casePack, moq, leadTime, shipFrom when those columns exist.
Find the row that holds the column names${headerKnown ? " (it is row 0)" : ""}. Then give, for every column from left to right, the field it holds or null. Read the values under each name, not only the name. Each field at most once. When a column could be two fields, pick the closer one; never guess a field the sheet doesn't have.
The brand sells in ${currency}. When a price or cost is given in more than one currency, pick the column in ${currency}; when there are two candidates, pick the one with values over an empty one. A "No" or row-number column is not a SKU.`,
    content: sample,
    schema: z.object({ headerRow: z.number().int().min(0), columns: z.array(z.enum(FIELDS).nullable()) }),
  });
  if (got && got.headerRow < grid.length) {
    const width = grid[got.headerRow].length, seen = new Set<Field>();
    const mapping = Array.from({ length: width }, (_, i) => {
      const f = got.columns[i] ?? null;
      if (!f || seen.has(f)) return null;
      seen.add(f);
      return f;
    });
    if (mapping.some((f) => f === "name" || f === "sku")) return { header: got.headerRow, mapping };
  }
  // Kaviar AI didn't answer: take the row whose names match the most fields.
  let best = { header: 0, mapping: byNames(grid[0] ?? []), score: -1 };
  grid.slice(0, 20).forEach((row, i) => {
    const mapping = byNames(row), score = mapping.filter(Boolean).length;
    if (score > best.score) best = { header: i, mapping, score };
  });
  return best;
}

function fromJson(text: string): Grid | null {
  try {
    const j = JSON.parse(text) as unknown;
    const list = Array.isArray(j) ? j : j && typeof j === "object" ? Object.values(j).find(Array.isArray) : null;
    if (!Array.isArray(list) || !list.length) return null;
    if (Array.isArray(list[0])) return (list as unknown[][]).map((r) => r.map((c) => String(c ?? "")));
    const keys = [...new Set((list as Record<string, unknown>[]).flatMap((o) => (o && typeof o === "object" ? Object.keys(o) : [])))];
    return [keys, ...(list as Record<string, unknown>[]).map((o) => keys.map((k) => (o?.[k] == null ? "" : typeof o[k] === "object" ? JSON.stringify(o[k]) : String(o[k]))))];
  } catch { return null; }
}

const IMAGE = /^image\/(png|jpe?g|webp|gif)$/;

/** A PDF or a photo of a line sheet: Kaviar AI copies its table as it is, column names included. */
async function transcribe(mime: string, buf: Buffer): Promise<Grid | null> {
  const media: Block = mime === "application/pdf"
    ? { type: "document", source: { type: "base64", media_type: "application/pdf", data: buf.toString("base64") } }
    : { type: "image", source: { type: "base64", media_type: (mime === "image/jpg" ? "image/jpeg" : mime) as "image/png", data: buf.toString("base64") } };
  const got = await ask("kaviar", {
    maxTokens: 32000,
    system: "You copy the product table from a brand's line sheet exactly as printed: the column names, then every product row with one value per column. Keep values as text, as printed. Leave a cell empty when it is blank. Never add or guess a value.",
    content: [media, { type: "text", text: "Copy the product table." }],
    schema: z.object({ columns: z.array(z.string()), rows: z.array(z.array(z.string())) }),
  });
  return got?.columns.length ? [got.columns, ...got.rows] : null;
}

const LIKE_SHEET = /line\s*sheet|linesheet|price|product|sku|catalog|item|inventory|stock|order\s*form/i;

/** A workbook's product table is the tab whose column names match the most fields — Jina's master files keep it on "2.Linesheet". */
export function bestTab(tabs: Tab[]): Tab | null {
  let best: { tab: Tab; score: number } | null = null;
  for (const tab of tabs) {
    if (!tab.grid.length) continue;
    const head = Math.max(0, ...tab.grid.slice(0, 20).map((r) => byNames(r).filter(Boolean).length));
    const rows = tab.grid.filter((r) => r.filter(Boolean).length >= 3).length;
    const score = head * 2 + (LIKE_SHEET.test(tab.name) ? 3 : 0) + Math.min(rows, 40) / 20;
    if (!best || score > best.score) best = { tab, score };
  }
  return best?.tab ?? null;
}

/** Reads any line sheet into a table and a first mapping. In a workbook, the product tab is found; `tab` picks another. */
export async function readLineSheet(name: string, mime: string, buf: Buffer, opts: { currency: string; tab?: string | null }): Promise<SheetRead> {
  const ext = name.toLowerCase().split(".").pop() ?? "";
  let grid: Grid | null = null, headerKnown = false, tab: string | null = null, tabs: string[] = [];
  try {
    if (ext === "pdf" || mime === "application/pdf") { grid = await transcribe("application/pdf", buf); headerKnown = true; }
    else if (IMAGE.test(mime) || /^(png|jpe?g|webp|gif)$/.test(ext)) { grid = await transcribe(mime || `image/${ext === "jpg" ? "jpeg" : ext}`, buf); headerKnown = true; }
    else if (ext === "xlsx" || mime.includes("spreadsheetml") || buf.subarray(0, 2).toString() === "PK") {
      const all = readXlsx(buf).filter((t) => t.grid.length);
      const pick = all.find((t) => t.name === opts.tab) ?? bestTab(all);
      tabs = all.map((t) => t.name); tab = pick?.name ?? null; grid = pick?.grid ?? null;
    }
    else if (ext === "xls" || ext === "numbers") return { error: "Export it as CSV or .xlsx and upload again" };
    else {
      const text = buf.toString("utf8").replace(/^\uFEFF/, "");
      if (text.includes("\u0000")) return { error: "Can’t read this file type — try CSV, Excel or PDF" };
      grid = ext === "json" || /^\s*[[{]/.test(text) ? fromJson(text) ?? readCsv(text) : readCsv(text);
    }
  } catch {
    return { error: "Couldn’t open this file" };
  }
  if (!grid?.length) return { error: headerKnown ? "Couldn’t read a product table in it" : "The file is empty" };
  const { header, mapping } = await mapGrid(grid, headerKnown, opts.currency);
  const body = grid.slice(header + 1, header + 1 + MAX_ROWS).filter((r) => r.some(Boolean));
  if (!body.length) return { error: "No product rows found" };
  // Columns with neither a name nor a value (the empty space right of the table) are left out.
  const head = grid[header] ?? [];
  const width = Math.max(head.length, ...body.slice(0, 200).map((r) => r.length));
  const keep = Array.from({ length: width }, (_, i) => i).filter((i) => head[i]?.trim() || body.some((r) => r[i]?.trim())).slice(0, MAX_COLS);
  const columns = keep.map((i, n) => head[i]?.trim().slice(0, 60) || `Column ${n + 1}`);
  const rows = body.map((r) => keep.map((i) => (r[i] ?? "").trim().slice(0, 300)));
  // A column that is mostly picture links (or pictures inside the file) is the image, whatever its name.
  const mapped = keep.map((i) => mapping[i] ?? null);
  if (!mapped.includes("image")) {
    const at = keep.findIndex((i) => { const vals = body.slice(0, 50).map((r) => r[i]?.trim() ?? "").filter(Boolean); return vals.length > 0 && vals.filter((v) => IMAGE_CELL.test(v)).length / vals.length >= 0.6 && /xlsx-image:|\.(png|jpe?g|webp|gif)(\?|$)|cdn\.shopify|\/files\//i.test(vals.join(" ")); });
    if (at >= 0 && !mapped[at]) mapped[at] = "image";
  }
  // A CSV saved from Google Sheets or Excel drops pictures: the Image column arrives empty. Say so, and how to keep them.
  const emptyImages = /\.(csv|tsv)$/i.test(name) && keep.some((i) => /\b(image|photo|picture|img)\b/i.test(head[i] ?? "") && !body.some((r) => r[i]?.trim()));
  const note = emptyImages ? "This CSV has an Image column but no pictures — CSV files drop them. Upload the .xlsx or paste the Google Sheets link to bring pictures in." : undefined;
  return { table: { columns: columns.map((c, n) => mapped[n] === "image" && /^Column \d+$/.test(c) ? "Image" : c), rows }, mapping: mapped, tab, tabs, ...(note ? { note } : {}) };
}

/** A Google Sheets link: read as Excel when the sheet is shared as "Anyone with the link". */
export async function fetchGoogleSheet(link: string): Promise<{ buf: Buffer; name: string } | { error: string }> {
  const id = link.match(/docs\.google\.com\/spreadsheets\/d\/([\w-]{20,})/)?.[1];
  if (!id) return { error: "Paste a Google Sheets link" };
  const res = await fetchPublic(`https://docs.google.com/spreadsheets/d/${id}/export?format=xlsx`, 20_000, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,*/*");
  const buf = res?.ok ? Buffer.from(await res.arrayBuffer()) : null;
  if (!buf || buf.subarray(0, 2).toString() !== "PK") return { error: "Share the sheet as “Anyone with the link”, or download it as Excel" };
  if (buf.length > 8 * 1024 * 1024) return { error: "The sheet is over 8 MB" };
  const title = res?.headers.get("content-disposition")?.match(/filename\*?=(?:UTF-8'')?"?([^";]+)/i)?.[1];
  return { buf, name: title ? decodeURIComponent(title) : "Google Sheet.xlsx" };
}
