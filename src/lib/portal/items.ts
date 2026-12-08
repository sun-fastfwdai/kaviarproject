/** A line sheet's products, its columns and how they map to Kaviar's fields. Shared by the server and the brand portal's screens. */
export const FIELDS = ["sku", "name", "variant", "barcode", "cost", "wholesale", "retail", "stock"] as const;
export type Field = (typeof FIELDS)[number];
export type Item = { sku: string | null; name: string; variant: string | null; barcode: string | null; cost: number | null; wholesale: number | null; retail: number | null; stock: number | null };
export type Table = { columns: string[]; rows: string[][] };
export type Mapping = (Field | null)[]; // one per column; null = not used

export const MAX_ROWS = 3000;

export const FIELD_LABEL: Record<Field, string> = { sku: "SKU", name: "Product", variant: "Variant", barcode: "Barcode", cost: "Cost", wholesale: "Wholesale", retail: "Retail price", stock: "Stock" };

export function num(s: string | null | undefined): number | null {
  if (!s) return null;
  let t = s.replace(/[^\d.,-]/g, "");
  if (!/\d/.test(t)) return null;
  if (t.includes(",") && t.includes(".")) t = t.lastIndexOf(",") > t.lastIndexOf(".") ? t.replace(/\./g, "").replace(",", ".") : t.replace(/,/g, "");
  else if (t.includes(",")) t = /,\d{1,2}$/.test(t) ? t.replace(",", ".") : t.replace(/,/g, "");
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

/** The products a table gives under a mapping. Rows without a name or SKU, and total rows, are left out. */
export function itemsOf(table: Table, mapping: Mapping): Item[] {
  const col = (f: Field) => mapping.indexOf(f);
  const at = (r: string[], f: Field) => { const i = col(f); return i < 0 ? "" : (r[i] ?? "").trim(); };
  const out: Item[] = [];
  for (const r of table.rows) {
    const sku = at(r, "sku") || null, name = at(r, "name") || sku;
    if (!name || /^(sub)?total\b/i.test(name)) continue;
    const stock = num(at(r, "stock"));
    out.push({
      sku: sku?.slice(0, 80) ?? null, name: name.slice(0, 200), variant: at(r, "variant").slice(0, 120) || null, barcode: at(r, "barcode").slice(0, 40) || null,
      cost: num(at(r, "cost")), wholesale: num(at(r, "wholesale")), retail: num(at(r, "retail")), stock: stock == null ? null : Math.round(stock),
    });
    if (out.length >= MAX_ROWS) break;
  }
  return out;
}
