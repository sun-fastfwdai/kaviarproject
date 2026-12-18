import type { Dropship, DropshipEvent, DropshipProfile, DropshipStage } from "../db/schema";

export const STAGES: { id: DropshipStage; label: string; hint: string }[] = [
  { id: "approved", label: "Approved", hint: "Catalog accepted. Not with retailers yet." },
  { id: "in-review", label: "In review", hint: "Retailer applications are in progress." },
  { id: "live", label: "Live", hint: "Selling through retailers." },
];

export type DropshipProduct = {
  id: string; name: string; sku: string | null; image: string | null; barcode: string | null;
  description: string | null; category: string | null; weight: number | null;
  wholesale: number | null; retail: number | null; casePack: number | null; moq: number | null; leadTime: number | null;
  sheet: import("../db/schema").ProductSheet | null;
};

/** Every column on the universal retail linesheet. A blank one is asked for after the row becomes a product. */
export const RETAIL_FIELDS: { key: string; label: string }[] = [
  { key: "brand", label: "Brand" },
  { key: "name", label: "Product name" },
  { key: "sku", label: "SKU" },
  { key: "barcode", label: "UPC / EAN" },
  { key: "department", label: "Department" },
  { key: "category", label: "Category" },
  { key: "subcategory", label: "Subcategory" },
  { key: "size", label: "Size / volume" },
  { key: "scent", label: "Color / scent" },
  { key: "retail", label: "MSRP (USD)" },
  { key: "wholesale", label: "Wholesale / first cost (USD)" },
  { key: "casePack", label: "Case pack" },
  { key: "moq", label: "MOQ" },
  { key: "leadTime", label: "Lead time (days)" },
  { key: "description", label: "Description" },
  { key: "keyIngredients", label: "Key ingredients" },
  { key: "ingredients", label: "Full ingredients" },
  { key: "howTo", label: "How to use / care" },
  { key: "origin", label: "Country of origin" },
  { key: "dimensions", label: "Item dimensions (in)" },
  { key: "weight", label: "Shipping weight (g)" },
  { key: "shipSpeed", label: "Ship speed" },
  { key: "image", label: "Main image URL" },
  { key: "images", label: "Additional images" },
];

/** Pictures saved on a product, from a linesheet cell or from uploads. Commas, spaces and new lines all separate them. */
export function imageList(value: string | null | undefined): string[] {
  return [...new Set((value ?? "").split(/[\s,]+/).map((s) => s.trim()).filter(Boolean))];
}

export function retailValue(p: DropshipProduct, key: string): string {
  const sheet = p.sheet ?? {};
  const fromSheet = sheet[key as keyof typeof sheet];
  if (key === "name") return p.name || "";
  if (key === "sku") return p.sku || "";
  if (key === "barcode") return p.barcode || "";
  if (key === "image") return p.image || "";
  if (key === "description") return p.description || "";
  if (key === "category") return p.category || "";
  if (key === "weight") return p.weight == null ? "" : String(p.weight);
  if (key === "wholesale") return p.wholesale == null ? "" : String(p.wholesale);
  if (key === "retail") return p.retail == null ? "" : String(p.retail);
  if (key === "casePack") return p.casePack == null ? "" : String(p.casePack);
  if (key === "moq") return p.moq == null ? "" : String(p.moq);
  if (key === "leadTime") return p.leadTime == null ? "" : String(p.leadTime);
  return fromSheet == null ? "" : String(fromSheet);
}

export function missingRetail(p: DropshipProduct) {
  return RETAIL_FIELDS.filter((f) => !retailValue(p, f.key).trim());
}

const EVENT_LABEL: Record<DropshipEvent["kind"], string> = {
  started: "Chose Online Retail",
  profile: "Saved the brand profile",
  linesheet: "Imported a linesheet",
  submitted: "Submitted for review",
  approved: "Approved",
  progress: "Updated progress",
};

export const eventLabel = (kind: DropshipEvent["kind"]) => EVENT_LABEL[kind];

export function blankDropship(by: string): Dropship {
  return { program: "online-retailer", status: "draft", events: [{ at: new Date().toISOString(), by, kind: "started" }] };
}

export function withEvent(drop: Dropship, by: string, kind: DropshipEvent["kind"], note?: string): Dropship {
  const events = [...(drop.events ?? []), { at: new Date().toISOString(), by, kind, ...(note ? { note } : {}) }].slice(-40);
  return { ...drop, events };
}

/** What the brand still owes before the catalog is complete. Missing lines do not block approval. */
export function profileGaps(brand: { name: string; website: string | null }, profile?: DropshipProfile): string[] {
  const gaps: string[] = [];
  if (!brand.name.trim()) gaps.push("Brand name");
  if (!profile?.legalName?.trim()) gaps.push("Legal company name");
  if (!brand.website) gaps.push("Website");
  if (!profile?.contactEmail?.trim()) gaps.push("Contact email");
  if (!profile?.categories?.length) gaps.push("A product category");
  if (!profile?.description?.trim()) gaps.push("Description");
  return gaps;
}

export function productNeed(p: DropshipProduct): string[] {
  const gaps: string[] = [];
  if (p.wholesale == null) gaps.push("wholesale");
  if (p.retail == null) gaps.push("retail");
  if (!p.image) gaps.push("image");
  if (p.casePack == null) gaps.push("case pack");
  if (p.moq == null) gaps.push("MOQ");
  if (p.leadTime == null) gaps.push("lead time");
  return gaps;
}

export function canSubmit(brand: { name: string; website: string | null }, profile: DropshipProfile | undefined, products: DropshipProduct[]) {
  return profileGaps(brand, profile).length === 0 && products.some((p) => p.name.trim() && p.sku?.trim());
}
