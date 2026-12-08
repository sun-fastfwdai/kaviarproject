import "server-only";
import type Anthropic from "@anthropic-ai/sdk";
import { readCsv, readXlsx } from "./sheet";
import { bestTab } from "./linesheet";

export type Way = "shopify" | "sheet" | "website";
export type Turn = { who: "cleo" | "you"; text: string; file?: string };

/** Cleo's brief. Her reply is plain text; the way to open, when one clearly fits, goes last as <way>…</way>. */
export const cleoSystem = (brand: string) => `You are Cleo, the catalog agent at Kaviar, helping the brand ${brand} add its products. There are three ways:
- shopify: connect their Shopify store (products, prices, stock and orders come in by themselves)
- sheet: upload a line sheet — any spreadsheet, CSV, PDF or photo with products and prices. Kaviar's AI maps the columns. Exports from Faire, Amazon, Etsy, a wholesale portal or a Google Sheet (downloaded as Excel, or the link shared as "Anyone with the link") all work.
- website: give their website and Kaviar reads the products from it
When they attach a file, say in one short sentence what it holds (number of products and the useful columns: cost, wholesale, retail, stock). Kaviar lets them check the column mapping after import, so don't ask which column to use.
At most two short sentences, under 40 words. Plain words, no lists, no markdown, no emojis. If you need to know one thing first, ask one question.
Anything else (pricing, contracts, ads) — say their Kaviar contact will help.
When one way clearly fits, end your reply with <way>shopify</way>, <way>sheet</way> or <way>website</way> on its own. Otherwise end with nothing.`;

const SHEET = /\.(csv|tsv|txt|xlsx)$/i;
const IMAGE = /^image\/(png|jpeg|webp|gif)$/;

/** What the model sees of an attached file: a spreadsheet as text, a PDF as a document, a photo as an image. */
export async function fileBlocks(file: File): Promise<Anthropic.Beta.BetaContentBlockParam[]> {
  const buf = Buffer.from(await file.arrayBuffer());
  const head = `Attached file: ${file.name}`;
  if (SHEET.test(file.name)) {
    let grid: string[][] = [], note = "";
    if (/\.xlsx$/i.test(file.name)) {
      const tabs = readXlsx(buf);
      const tab = bestTab(tabs);
      grid = tab?.grid ?? [];
      note = tabs.length > 1 ? ` (tabs: ${tabs.map((t) => t.name).join(", ")}; showing "${tab?.name}")` : "";
    } else grid = readCsv(buf.toString("utf8"));
    const rows = grid.filter((r) => r.some((c) => c.trim()));
    const text = rows.slice(0, 60).map((r) => r.map((c) => (/[",\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(",")).join("\n").slice(0, 12000);
    return [{ type: "text", text: `${head}${note} — ${rows.length} rows. First rows:\n${text}` }];
  }
  if (file.type === "application/pdf" || /\.pdf$/i.test(file.name)) {
    return [{ type: "text", text: head }, { type: "document", source: { type: "base64", media_type: "application/pdf", data: buf.toString("base64") } }];
  }
  if (IMAGE.test(file.type)) {
    return [{ type: "text", text: head }, { type: "image", source: { type: "base64", media_type: file.type as "image/png", data: buf.toString("base64") } }];
  }
  return [{ type: "text", text: `${head} — a ${file.type || "file"} Kaviar can't read. Ask for a CSV, Excel, PDF or photo.` }];
}
