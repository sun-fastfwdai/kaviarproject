import "server-only";
import { z } from "zod";
import { ask, type Block } from "../ai/client";
import { readCsv, readXlsx, type Grid, type Tab } from "./sheet";
import { fetchPublic } from "../ai/site";
import { FIELDS, IMAGE_CELL, itemsOf, MAX_ROWS, type Field, type Item, type Mapping, type Table } from "./items";

export { FIELDS, MAX_ROWS, itemsOf, num, type Field, type Item, type Mapping, type Table } from "./items";
export type SheetRead = { table: Table; mapping: Mapping; tab: string | null; tabs: string[]; note?: string; error?: never } | { error: string; table?: never; mapping?: never };
const MAX_COLS = 48;

// A brand's line sheet, in any format: CSV first, but Excel, JSON, text, PDF and photos too.
// Everything becomes one table (column names + rows); Kaviar AI maps each column to a field; the brand checks the mapping before it's saved.

// Used when Kaviar AI can't be reached: the usual column names, most specific first.
// Carton weight, shelf life, and a supply rate are not these fields — those headers are skipped on purpose.
const NAMES: [Field, RegExp][] = [
  ["images", /additional\s*image/i],
  ["image", /main\s*image|\bimage\b|image\s*url|image\s*src|photo|picture|이미지/i],
  ["barcode", /\b(upc|ean|gtin|barcode|bar\s*code)\b|바코드/i],
  ["sku", /\bsku\b|style\s*(no|#|number|code)|item\s*(no\.?|#|code|number)|product\s*code|품번/i],
  ["keyIngredients", /key\s*ingredient/i],
  ["ingredients", /full\s*ingredient|\bingredient/i],
  ["howTo", /how\s*to\s*use|\bcare\b/i],
  ["shipSpeed", /ship\s*speed/i],
  ["dimensions", /item\s*dimension|(?<!carton )(?<!outbox )dimension/i],
  ["weight", /product\s*weigh|net\s*weight|(?<!outbox )(?<!carton )(?<!gross )\bweight\b|중량/i],
  ["origin", /country\s*of\s*origin|\borigin\b|원산지/i],
  ["shipFrom", /ship\s*from/i],
  ["department", /department/i],
  ["subcategory", /sub\s*category/i],
  ["category", /\bcategory\b|^line$/i],
  ["size", /\bsize\b|\bvolume\b|용량/i],
  ["scent", /\bscent\b|\bcolou?r\b/i],
  ["wholesale", /wholesale|first\s*cost|\bfob\b|공급가|도매/i],
  ["retail", /\bmsrp\b|\bsrp\b|retail\s*price|\bretail\b|소비자가|판매가/i],
  ["cost", /\b(cost|cogs|landed)\b/i],
  ["stock", /\b(stock|inventory|on\s*hand)\b/i],
  ["casePack", /case\s*pack|pack\s*size|outbox\s*q|carton|입수/i],
  ["moq", /\bmoq\b|minimum\s*order/i],
  ["leadTime", /lead\s*time/i],
  ["brandName", /\bbrand\b|브랜드/i],
  ["description", /description|selling\s*point/i],
  ["name", /product\s*name|\bproduct\b|\bname\b|\btitle\b|품명|제품명|상품명/i],
  ["variant", /\bvariant\b|\bshade\b|\boption\b/i],
];

function byNames(columns: string[]): Mapping {
  const used = new Set<Field>();
  return columns.map((c) => {
    if (/self\s*life|shelf\s*life|after opening|\bpao\b|supply\s*rate/i.test(c)) return null;
    const f = NAMES.find(([k, re]) => !used.has(k) && re.test(c))?.[0] ?? null;
    if (f) used.add(f);
    return f;
  });
}

const DIM_WORD = /^(width|length|height)$/i;

/** The row of column names. A title sitting above the table ("Price List") loses to the row of short labels. */
function guessHeader(grid: Grid): number {
  let best = 0, score = -1;
  grid.slice(0, 25).forEach((row, i) => {
    const cells = row.map((c) => c.trim()).filter(Boolean);
    const labels = cells.filter((c) => c.length <= 40 && !/^[\d$₩€£.,%-]+$/.test(c)).length;
    const s = labels + byNames(row).filter(Boolean).length * 3;
    if (s > score) { best = i; score = s; }
  });
  return best;
}

/** Width / Length / Height on the row under the titles belong to the group header above them ("Inbox Size"). */
function liftSubheads(grid: Grid, header: number): Grid {
  const sub = grid[header + 1];
  if (!sub) return grid;
  const words = sub.map((c) => c.trim().replace(/^\t/, "")).filter(Boolean);
  const dims = words.filter((c) => DIM_WORD.test(c)).length;
  if (dims < 3 || dims / words.length < 0.6) return grid;
  const rows = grid.map((r) => r.slice());
  let parent = "";
  rows[header] = rows[header].map((cell, i) => {
    if (cell.trim()) parent = cell.trim();
    const word = (sub[i] ?? "").trim().replace(/^\t/, "");
    return DIM_WORD.test(word) ? `${parent} ${word}`.trim() : cell.trim();
  });
  rows.splice(header + 1, 1);
  return rows;
}

/** Three size columns become one. Item size is kept; the carton size stays its own column so it is not mistaken for the item. */
function collapseDimensions(grid: Grid, header: number): Grid {
  const head = grid[header] ?? [];
  const groups: { start: number; unit: string; carton: boolean }[] = [];
  for (let i = 0; i < head.length; i++) {
    const m = head[i]?.trim().match(/^(.*?)\s+width$/i);
    if (!m) continue;
    const prefix = m[1];
    const length = head[i + 1]?.trim().match(/^(.*?)\s+length$/i);
    const height = head[i + 2]?.trim().match(/^(.*?)\s+height$/i);
    if (!length || !height || length[1] !== prefix || height[1] !== prefix) continue;
    const unit = /\(mm\)|\bmm\b/i.test(prefix) ? "mm" : /\(cm\)|\bcm\b/i.test(prefix) ? "cm" : "";
    groups.push({ start: i, unit, carton: /outbox|carton|master/i.test(prefix) });
    i += 2;
  }
  if (!groups.length) return grid;
  const drop = new Set(groups.flatMap((g) => [g.start + 1, g.start + 2]));
  return grid.map((row, r) => {
    const out: string[] = [];
    const width = Math.max(head.length, row.length);
    for (let i = 0; i < width; i++) {
      if (drop.has(i)) continue;
      const g = groups.find((g) => g.start === i);
      if (!g) { out.push(row[i] ?? ""); continue; }
      if (r === header) { out.push(g.carton ? `Carton dimensions${g.unit ? ` (${g.unit})` : ""}` : `Item dimensions${g.unit ? ` (${g.unit})` : ""}`); continue; }
      const parts = [row[i], row[i + 1], row[i + 2]].map((c) => (c ?? "").trim()).filter(Boolean);
      out.push(parts.length ? `${parts.join(" × ")}${g.unit ? ` ${g.unit}` : ""}` : "");
    }
    return out;
  });
}

function normalizeSheet(grid: Grid, headerKnown: boolean): { grid: Grid; header: number } {
  const header = headerKnown ? 0 : guessHeader(grid);
  const lifted = liftSubheads(grid, header);
  return { grid: collapseDimensions(lifted, header), header };
}

/** A repeated header in the middle of a price list ("SOS Line / Volume / SRP") is not a product. */
function repeatHeader(row: string[], header: string[]): boolean {
  const a = row.map((c) => c.trim().toLowerCase()).filter(Boolean);
  const b = new Set(header.map((c) => c.trim().toLowerCase()).filter(Boolean));
  if (a.length < 3) return false;
  return a.filter((c) => b.has(c)).length / a.length >= 0.6;
}

/** A footer sentence ("* All orders must be placed in carton units") is not a product. */
function footnote(row: string[]): boolean {
  const cells = row.map((c) => c.trim()).filter(Boolean);
  if (!cells.length || cells.length > 2) return false;
  const text = cells.join(" ");
  return text.startsWith("*") || (cells.length === 1 && text.length > 80);
}

function columnBrief(grid: Grid, header: number): string {
  const head = grid[header] ?? [];
  const body = grid.slice(header + 1, header + 13).filter((r) => !repeatHeader(r, head));
  const width = Math.min(MAX_COLS, Math.max(head.length, ...body.map((r) => r.length), 0));
  const lines: string[] = [];
  for (let i = 0; i < width; i++) {
    const name = head[i]?.trim().slice(0, 80) || "";
    const values = [...new Set(body.map((r) => (r[i] ?? "").trim()).filter(Boolean))].slice(0, 5);
    if (!name && !values.length) continue;
    lines.push(`${i}. ${name || "(no header)"}\n   values: ${values.map((v) => v.slice(0, 100)).join(" | ") || "(empty)"}`);
  }
  return lines.join("\n");
}

/** Headers that look right and values that contradict them. The model decides; this only undoes a trap. */
function correctMapping(columns: string[], mapping: Mapping, currency: string): Mapping {
  const next = mapping.slice();
  const code = currency.trim().toUpperCase();
  const english = columns.findIndex((c) => /english|영문/i.test(c) && /name|제품|상품|품명|title/i.test(c));
  if (english >= 0 && next[english] !== "name") {
    const cur = next.indexOf("name");
    if (cur >= 0) next[cur] = null;
    next[english] = "name";
  }
  const priceOf = (field: "retail" | "wholesale") => {
    const at = next.indexOf(field);
    if (at < 0 || !code) return;
    const header = columns[at] ?? "";
    if (new RegExp(code, "i").test(header)) return;
    const better = columns.findIndex((c, i) => i !== at && !next[i] && new RegExp(code, "i").test(c) && (field === "retail" ? /\bsrp\b|\bmsrp\b|retail/i : /\bfob\b|wholesale|first\s*cost/i).test(c));
    if (better >= 0) { next[at] = null; next[better] = field; }
  };
  priceOf("retail");
  priceOf("wholesale");
  next.forEach((f, i) => {
    const h = columns[i] ?? "";
    if (/supply\s*rate/i.test(h)) next[i] = null;
    if (f === "dimensions" && /carton|outbox|master/i.test(h)) next[i] = null;
    if (f === "weight" && /carton|outbox|gross/i.test(h)) next[i] = null;
    if (f === "leadTime" && /self\s*life|shelf|after opening|\bpao\b/i.test(h)) next[i] = null;
    if ((f === "stock" || f === null) && /carton|outbox|case/i.test(h) && /q.?ty|pack/i.test(h) && !next.includes("casePack")) next[i] = "casePack";
    if (f === "cost" && /\bfob\b|first\s*cost/i.test(h) && !next.includes("wholesale")) next[i] = "wholesale";
  });
  return next;
}

/** Maps every column by its header and the values under it. A name match is only the fallback. */
async function mapGrid(grid: Grid, header: number, currency: string, tab?: string | null): Promise<Mapping> {
  const head = (grid[header] ?? []).slice(0, MAX_COLS);
  const width = Math.max(head.length, 1);
  const blank = () => Array.from({ length: width }, () => null as Field | null);
  const got = await ask("kaviar", {
    effort: "medium",
    system: `You map a brand's line sheet onto Kaviar's product fields. You are given each column's header and a few real values. Decide from both. The sheet is ${tab ? `"${tab}"` : "one tab"}. The brand sells in ${currency}.

Fields, and what earns them:
- brandName: the brand, the same on every row.
- name: the product title a buyer reads. When the sheet has an English name and a Korean name, the English column is name. A long marketing paragraph is description, not name, when a shorter title exists.
- sku: a short item code. Not a barcode.
- barcode: UPC, EAN, or GTIN. Mostly 8–14 digit numbers. "BAR CODE" is this.
- category: a few repeated product lines or types (PLIOR, SOS, Lip). A column named LINE whose values repeat like that is category.
- size: the consumer volume or size (80ml, 50g). "Volume" is size.
- retail: the consumer price (SRP, MSRP, RRP) in ${currency}. Ignore the same price in another currency.
- wholesale: the trade price in ${currency}. FOB and first cost are wholesale. A supply rate (a ratio like 0.23) is not a price.
- cost: an internal cost lower than wholesale, and only when it is not FOB.
- casePack: units in a carton. "Outbox Qty" and "Qty / Carton" are case pack, not stock.
- weight: the product's own weight, in grams. A carton or outbox weight is not this.
- dimensions: the item's width × length × height. A carton or outbox size is not this.
- image: the main picture. images: further pictures.
- Also subcategory, department, scent, variant, description, keyIngredients, ingredients, howTo, origin, shipSpeed, shipFrom, moq, leadTime, stock when the values are that thing.
- Shelf life, period after opening, and PAO are not lead time. Leave them out.
- Each field at most once. Omit a column you cannot place. Never invent a field the values do not support.`,
    content: columnBrief(grid, header),
    schema: z.object({ columns: z.array(z.object({ index: z.number().int().min(0), field: z.enum(FIELDS) })) }),
  });
  const mapping = blank();
  const seen = new Set<Field>();
  if (got) for (const pick of got.columns) {
    if (pick.index >= width || seen.has(pick.field) || mapping[pick.index]) continue;
    mapping[pick.index] = pick.field;
    seen.add(pick.field);
  }
  const names = byNames(head);
  const used = new Set(mapping.filter((f): f is Field => f != null));
  const filled = mapping.map((f, i) => {
    const fallback = names[i];
    if (f || !fallback || used.has(fallback)) return f;
    used.add(fallback);
    return fallback;
  });
  return correctMapping(head, filled, currency);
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
  const norm = normalizeSheet(grid, headerKnown);
  grid = norm.grid;
  const header = norm.header;
  const mapping = await mapGrid(grid, header, opts.currency, tab);
  const headRow = grid[header] ?? [];
  const body = grid.slice(header + 1, header + 1 + MAX_ROWS).filter((r) => r.some(Boolean) && !repeatHeader(r, headRow) && !footnote(r));
  if (!body.length) return { error: "No product rows found" };
  // Columns with neither a name nor a value (the empty space right of the table) are left out.
  const head = headRow;
  const width = Math.max(head.length, ...body.slice(0, 200).map((r) => r.length));
  const keep = Array.from({ length: width }, (_, i) => i).filter((i) => {
    const label = head[i]?.trim() ?? "";
    const values = body.map((r) => (r[i] ?? "").trim()).filter(Boolean);
    // A blank column that only holds a footnote ("* no CPNP plan") is not a product field.
    if (!label && values.every((v) => v.startsWith("*") || v.length > 60)) return false;
    return label || values.length;
  }).slice(0, MAX_COLS);
  const columns = keep.map((i, n) => head[i]?.replace(/[\r\n\t]+/g, " ").replace(/ +/g, " ").trim().slice(0, 60) || `Column ${n + 1}`);
  const rows = body.map((r) => keep.map((i) => (r[i] ?? "").trim().slice(0, 300)));
  // A column that is mostly picture links (or pictures inside the file) is the image, whatever its name.
  const mapped = keep.map((i) => mapping[i] ?? null);
  if (!mapped.includes("image")) {
    const at = keep.findIndex((i) => { const vals = body.slice(0, 50).map((r) => r[i]?.trim() ?? "").filter(Boolean); return vals.length > 0 && vals.filter((v) => IMAGE_CELL.test(v)).length / vals.length >= 0.6 && /xlsx-image:|\.(png|jpe?g|webp|gif)(\?|$)|cdn\.shopify|\/files\//i.test(vals.join(" ")); });
    if (at >= 0 && !mapped[at]) mapped[at] = "image";
  }
  // A CSV saved from Google Sheets or Excel drops pictures: the Image column arrives empty. Say so, and how to keep them.
  const emptyImages = /\.(csv|tsv)$/i.test(name) && keep.some((i) => /\b(image|photo|picture|img)\b/i.test(head[i] ?? "") && !body.some((r) => r[i]?.trim()));
  const brokenImages = keep.some((i) => mapped[i] === "image" && body.some((r) => /^#(VALUE|REF|N\/A)!?$/i.test(r[i] ?? "")) && !body.some((r) => IMAGE_CELL.test(r[i] ?? "")));
  const priceTab = tabs.find((t) => t !== tab && /price|srp|wholesale|fob/i.test(t));
  const needsPrice = priceTab && !mapped.includes("retail") && !mapped.includes("wholesale");
  const note = [
    emptyImages ? "This CSV has an Image column but no pictures — CSV files drop them. Upload the .xlsx or paste the Google Sheets link to bring pictures in." : null,
    brokenImages ? "The Image column is a formula that didn’t come through, so the pictures are missing." : null,
    needsPrice ? `Wholesale and retail prices are on “${priceTab}”. Switch to that tab to map them.` : null,
  ].filter(Boolean).join(" ") || undefined;
  return { table: { columns: columns.map((c, n) => mapped[n] === "image" && /^Column \d+$/.test(c) ? "Image" : c), rows }, mapping: mapped, tab, tabs, ...(note ? { note } : {}) };
}

const normName = (s: string) => s.toLowerCase().replace(/\d+(?:\.\d+)?\s*(?:ml|g|kg|oz)\b/g, "").replace(/[^a-z0-9\uac00-\ud7af]/g, "");

function edits(a: string, b: string): number {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > 2) return 3;
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = i - 1;
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cur = a[i - 1] === b[j - 1] ? prev : Math.min(prev, row[j - 1], row[j]) + 1;
      prev = row[j];
      row[j] = cur;
    }
  }
  return row[b.length];
}

const FILL: (keyof Item)[] = ["sku", "variant", "barcode", "image", "cost", "wholesale", "retail", "stock", "description", "category", "casePack", "moq", "leadTime", "shipFrom", "weight", "brandName", "department", "subcategory", "size", "scent", "images", "keyIngredients", "ingredients", "howTo", "origin", "dimensions", "shipSpeed"];

function absorb(into: Item, from: Item): Item {
  const out = { ...into };
  for (const k of FILL) {
    const cur = out[k];
    const next = from[k];
    if ((cur == null || cur === "") && next != null && next !== "") out[k] = next as never;
  }
  return out;
}

/** One product list from every tab. A packing sheet and a price list for the same product become one row. */
export function mergeCatalog(lists: Item[][]): Item[] {
  const ranked = lists.filter((l) => l.length).sort((a, b) => (b.filter((i) => i.barcode).length * 3 + b.filter((i) => i.retail != null).length) - (a.filter((i) => i.barcode).length * 3 + a.filter((i) => i.retail != null).length));
  if (!ranked.length) return [];
  const base = ranked[0].map((i) => ({ ...i }));
  for (const extra of ranked.slice(1)) {
    const used = new Set<number>();
    for (const item of extra) {
      const n = normName(item.name);
      let hit = base.findIndex((b, i) => !used.has(i) && normName(b.name) === n);
      if (hit < 0 && n.length >= 8) {
        let best = -1, dist = 3;
        base.forEach((b, i) => {
          if (used.has(i)) return;
          const d = edits(normName(b.name), n);
          if (d < dist) { dist = d; best = i; }
        });
        hit = best;
      }
      if (hit >= 0) { base[hit] = absorb(base[hit], item); used.add(hit); }
      else base.push({ ...item });
    }
  }
  return base;
}

/** Every product tab in one file, mapped, then joined. A second tab that fails to read is skipped. */
export async function readCatalog(name: string, mime: string, buf: Buffer, currency: string): Promise<{ items: Item[]; note?: string } | { error: string }> {
  const first = await readLineSheet(name, mime, buf, { currency });
  if (!first.table) return { error: first.error ?? "Couldn’t read this file" };
  const lists = [itemsOf(first.table, first.mapping)];
  const rest = first.tabs.filter((t) => t !== first.tab && !/\bnotes?\b/i.test(t)).slice(0, 3);
  const more = await Promise.all(rest.map((tab) => readLineSheet(name, mime, buf, { currency, tab })));
  // A notes tab beside the product table is not another catalog. It has too few columns to be a linesheet.
  for (const read of more) if (read.table && read.table.columns.length >= 4 && (read.mapping.includes("name") || read.mapping.includes("sku"))) lists.push(itemsOf(read.table, read.mapping));
  const items = mergeCatalog(lists);
  if (!items.length) return { error: "No product rows found" };
  const note = first.note && !items.some((i) => i.retail != null || i.wholesale != null) ? first.note : undefined;
  return { items, ...(note ? { note } : {}) };
}

/** A short look at the file, before any model call, so the reader can talk through what it is opening. */
export function sheetGlance(name: string, buf: Buffer): string {
  try {
    const ext = name.toLowerCase().split(".").pop() ?? "";
    if (ext === "xlsx" || buf.subarray(0, 2).toString() === "PK") {
      const tabs = readXlsx(buf).filter((t) => t.grid.length);
      if (!tabs.length) return `${name} opened, but no rows were readable.`;
      return tabs.slice(0, 4).map((t) => {
        const head = (t.grid[0] ?? []).map((c) => c.trim()).filter((c) => c && !c.startsWith("xlsx-image:")).slice(0, 16);
        const sample = t.grid.slice(1, 5).map((r) => r.map((c) => c.trim()).find((c) => c && !c.startsWith("xlsx-image:") && c.length < 80) ?? "").filter(Boolean);
        const pictures = t.grid.flat().filter((c) => c.startsWith("xlsx-image:")).length;
        return `Tab “${t.name}”: ${Math.max(0, t.grid.length - 1)} rows. Columns: ${head.join(", ") || "(none)"}. Sample: ${sample.join("; ") || "(none)"}. Pictures in the sheet: ${pictures}.`;
      }).join("\n");
    }
    return `File ${name}:\n${buf.toString("utf8").replace(/^\uFEFF/, "").slice(0, 1200)}`;
  } catch {
    return `${name} could not be previewed.`;
  }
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
