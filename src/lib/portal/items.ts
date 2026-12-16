/** A line sheet's products, its columns and how they map to Kaviar's fields. Shared by the server and the brand portal's screens. */
export const FIELDS = ["sku", "name", "brandName", "barcode", "department", "category", "subcategory", "size", "scent", "variant", "image", "images", "cost", "wholesale", "retail", "stock", "description", "keyIngredients", "ingredients", "howTo", "origin", "dimensions", "shipSpeed", "casePack", "moq", "leadTime", "shipFrom", "weight"] as const;
export type Field = (typeof FIELDS)[number];
export type Item = {
  sku: string | null; name: string; variant: string | null; barcode: string | null; image?: string | null;
  cost: number | null; wholesale: number | null; retail: number | null; stock: number | null;
  description?: string | null; category?: string | null; casePack?: number | null; moq?: number | null;
  leadTime?: number | null; shipFrom?: string | null; weight?: number | null;
  brandName?: string | null; department?: string | null; subcategory?: string | null; size?: string | null; scent?: string | null;
  images?: string | null; keyIngredients?: string | null; ingredients?: string | null; howTo?: string | null;
  origin?: string | null; dimensions?: string | null; shipSpeed?: string | null;
};
export type Table = { columns: string[]; rows: string[][] };
export type Mapping = (Field | null)[]; // one per column; null = not used

export const MAX_ROWS = 3000;

export const FIELD_LABEL: Record<Field, string> = {
  sku: "SKU", name: "Product name", brandName: "Brand", variant: "Variant", barcode: "UPC / EAN", image: "Main image URL", images: "Additional image URLs",
  cost: "Cost", wholesale: "Wholesale / first cost", retail: "MSRP", stock: "Stock",
  description: "Description", category: "Category", department: "Department", subcategory: "Subcategory", size: "Size / volume", scent: "Color / scent",
  keyIngredients: "Key ingredients", ingredients: "Full ingredients", howTo: "How to use / care", origin: "Country of origin", dimensions: "Item dimensions", shipSpeed: "Ship speed",
  casePack: "Case pack", moq: "MOQ", leadTime: "Lead time (days)", shipFrom: "Ship-from country", weight: "Shipping weight (g)",
};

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
/** A picture in a line sheet: a web link to an image, or a picture placed inside the Excel file ("xlsx-image:" + its path in the file). */
export const IMAGE_CELL = /^(xlsx-image:xl\/media\/[\w.-]+|https?:\/\/\S+)$/i;
const imageOf = (v: string) => { const u = v.match(/^=?IMAGE\(\s*"([^"]+)"/i)?.[1] ?? v; return IMAGE_CELL.test(u) ? u.slice(0, 300) : null; };

export function itemsOf(table: Table, mapping: Mapping): Item[] {
  const col = (f: Field) => mapping.indexOf(f);
  const at = (r: string[], f: Field) => { const i = col(f); return i < 0 ? "" : (r[i] ?? "").trim(); };
  const out: Item[] = [];
  for (const r of table.rows) {
    const sku = at(r, "sku") || null, name = at(r, "name") || sku;
    if (!name || /^(sub)?total\b/i.test(name)) continue;
    const stock = num(at(r, "stock"));
    const asInt = (f: Field) => { const v = num(at(r, f)); return v == null ? null : Math.round(v); };
    const text = (f: Field, n: number) => at(r, f).slice(0, n) || null;
    out.push({
      sku: sku?.slice(0, 80) ?? null, name: name.slice(0, 200), variant: at(r, "variant").slice(0, 120) || null, barcode: at(r, "barcode").slice(0, 40) || null, image: imageOf(at(r, "image")),
      cost: num(at(r, "cost")), wholesale: num(at(r, "wholesale")), retail: num(at(r, "retail")), stock: stock == null ? null : Math.round(stock),
      description: text("description", 2000), category: text("category", 80), casePack: asInt("casePack"), moq: asInt("moq"),
      leadTime: asInt("leadTime"), shipFrom: text("shipFrom", 80), weight: asInt("weight"),
      brandName: text("brandName", 80), department: text("department", 80), subcategory: text("subcategory", 80),
      size: text("size", 80), scent: text("scent", 80), images: text("images", 2000),
      keyIngredients: text("keyIngredients", 1000), ingredients: text("ingredients", 4000), howTo: text("howTo", 1000),
      origin: text("origin", 80), dimensions: text("dimensions", 120), shipSpeed: text("shipSpeed", 40),
    });
    if (out.length >= MAX_ROWS) break;
  }
  return out;
}

/** A product picture at thumbnail size: Kaviar's own files take ?w=, Shopify's CDN takes width=, other sites' links stay as they are. */
export const thumbOf = (url: string, w = 96) => url.startsWith("/api/assets/") ? `${url}?w=${w * 2}` : /cdn\.shopify\.com|\/cdn\/shop\//.test(url) ? `${url}${url.includes("?") ? "&" : "?"}width=${w}` : url;
