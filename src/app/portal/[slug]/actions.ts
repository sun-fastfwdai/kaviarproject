"use server";
import { savePhotos } from "@/lib/portal/photos";
import { xlsxImages } from "@/lib/portal/sheet";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { redirect } from "next/navigation";
import { and, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/lib/db";
import { requireMember } from "@/lib/auth";
import { getBrand } from "@/lib/queries/brands";
import { deleteAssets, readAssets, saveAsset } from "@/lib/assets/storage";
import { imageSize } from "@/lib/assets/image";
import { additionalImageProblem, EXTRA_MAX } from "@/lib/portal/image-standard";
import { fetchGoogleSheet, FIELDS, itemsOf, MAX_ROWS, missingStandard, readCatalog, readLineSheet, rowsMissingStandard, STANDARD_MISS, type Item, type Mapping, type Table } from "@/lib/portal/linesheet";
import { editProduct, removeProduct, saveCosts, saveItems, saveOnlineRetailLinesheet, setProductImage } from "@/lib/portal/products";
import { blankDropship, canSubmit, imageList, withEvent } from "@/lib/portal/dropship";
import { dropshipProducts, writeDropship } from "@/lib/portal/dropship-data";
import { readWebsite } from "@/lib/portal/website";
import type { AssetKind } from "@/lib/db/schema";
import { detect, type Social } from "@/lib/portal/socials";
import { readSocial } from "@/lib/portal/social-read";
import { draftVoice, runScan, scanRunning, setScanPart, startScan, VOICE_KEYS, type Voice } from "@/lib/portal/scan";
import { toUrl } from "@/lib/ai/site";
import { refreshBrandPosts } from "@/lib/creators/performance";
import { addBrandVideo, removeBrandVideo } from "@/lib/creators/add-live";
import { unnamedPost } from "@/lib/creators/brand-view";
import { setAddress } from "@/lib/creators/parcel";
import type { PostSnapshot } from "@/lib/tikhub/read-post";
import type { Field, Profile } from "@/lib/onboarding/types";

const MAX_FILE = 4 * 1024 * 1024;

async function brandFor(slug: string) {
  const me = await requireMember("/portal/login");
  const brand = await getBrand(slug); // a brand login sees its own brand only
  return { me, brand };
}
const done = (slug: string) => revalidatePath(`/portal/${slug}`, "layout");

// ---------------------------------------------------------------- Line sheet

export type SheetPreview = { fileId: string; file: string; table: Table; mapping: Mapping; tab: string | null; tabs: string[]; note?: string } | { error: string };

/**
 * Reads a line sheet — an uploaded file or a Google Sheets link — and maps its columns. Nothing is saved to the products until the brand
 * checks the mapping. `tab` reads another tab of the same workbook; `fileId` is the file already kept from the first read.
 */
export async function readSheet(slug: string, form: FormData): Promise<SheetPreview> {
  const { me, brand } = await brandFor(slug);
  const f = form.get("file"), link = String(form.get("link") ?? "").trim(), tab = String(form.get("tab") ?? "") || null;
  let buf: Buffer, name: string, mime: string, size: number;
  if (link) {
    const got = await fetchGoogleSheet(link);
    if ("error" in got) return { error: got.error };
    buf = got.buf; name = got.name; mime = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"; size = got.buf.length;
  } else {
    if (!(f instanceof File) || !f.size) return { error: "Pick a file" };
    if (f.size > MAX_FILE) return { error: "Files up to 4 MB" };
    buf = Buffer.from(await f.arrayBuffer()); name = f.name; mime = f.type || "application/octet-stream"; size = f.size;
  }
  const read = await readLineSheet(name, mime, buf, { currency: brand.currency || "USD", tab });
  if (!read.table) return { error: read.error ?? "Couldn’t read this file" };
  // The file itself is kept with the brand's files; it shows once the products are saved.
  let fileId = String(form.get("fileId") ?? "");
  if (!/^[0-9a-f-]{36}$/i.test(fileId)) {
    const [a] = await saveAsset({ brandId: brand.id, kind: "linesheet", name: name.slice(0, 120), mime, size, data: buf, meta: { pending: true }, createdBy: me.id });
    fileId = a.id;
  }
  return { fileId, file: name, table: read.table, mapping: read.mapping, tab: read.tab, tabs: read.tabs, ...(read.note ? { note: read.note } : {}) };
}

const SheetIn = z.object({
  fileId: z.string().uuid().nullable(),
  file: z.string().max(160),
  columns: z.array(z.string().max(80)).max(60),
  rows: z.array(z.array(z.string().max(4000)).max(60)).max(MAX_ROWS),
  mapping: z.array(z.enum(FIELDS).nullable()).max(60),
});

export async function saveSheet(slug: string, input: z.input<typeof SheetIn>): Promise<{ saved?: number; error?: string }> {
  const { me, brand } = await brandFor(slug);
  const p = SheetIn.safeParse(input);
  if (!p.success) return { error: "Something in the sheet couldn’t be read" };
  const { fileId, file, columns, rows, mapping } = p.data;
  if (missingStandard(mapping).length) return { error: STANDARD_MISS };
  const used = mapping.filter(Boolean);
  if (new Set(used).size !== used.length) return { error: "Each field can be used once" };
  const items = itemsOf({ columns, rows }, mapping);
  if (!items.length) return { error: "No product rows found" };
  const gaps = rowsMissingStandard(items);
  if (gaps) return { error: `${gaps} ${gaps === 1 ? "row is" : "rows are"} missing a brand, product name, or barcode. Fill those in the standard linesheet and upload it again.` };
  // Pictures inside the file are saved as the brand's photos, and each product points at its own.
  const inFile = [...new Set(items.map((i) => i.image).filter((v): v is string => Boolean(v?.startsWith("xlsx-image:"))))].slice(0, 300);
  if (inFile.length) {
    const [f] = fileId ? await readAssets(and(eq(schema.brandAssets.id, fileId), eq(schema.brandAssets.brandId, brand.id)), 1) : [];
    const pics = f ? xlsxImages(f.data, inFile.map((x) => x.slice("xlsx-image:".length))) : new Map<string, { data: Buffer; mime: string }>();
    const ids = new Map<string, string>();
    for (const [path, pic] of pics) {
      if (pic.data.length > 8 * 1024 * 1024) continue;
      const [a] = await saveAsset({ brandId: brand.id, kind: "imagery", name: `${file.replace(/\.[^.]+$/, "")} · ${path.split("/").pop()}`.slice(0, 120), mime: pic.mime, size: pic.data.length, data: pic.data, meta: { ...imageSize(pic.data), from: "line sheet" }, createdBy: me.id });
      ids.set(`xlsx-image:${path}`, `/api/assets/${a.id}`);
    }
    for (const i of items) if (i.image?.startsWith("xlsx-image:")) i.image = ids.get(i.image) ?? null;
  }
  const saved = await saveItems(brand.id, me.id, items, "line sheet", file);
  if (fileId) await db.update(schema.brandAssets).set({ meta: sql`(${schema.brandAssets.meta} - 'pending') || ${JSON.stringify({ rows: saved, mapping: Object.fromEntries(columns.map((c, i) => [c, mapping[i]]).filter(([, f]) => f)) })}::jsonb` })
    .where(and(eq(schema.brandAssets.id, fileId), eq(schema.brandAssets.brandId, brand.id)));
  done(slug);
  return { saved };
}

/** Reads the workbook, joins its tabs, and saves the products. The brand then fills whatever the file left blank. */
export async function importOnlineRetail(slug: string, form: FormData): Promise<{ saved?: number; note?: string; error?: string }> {
  const { me, brand } = await brandFor(slug);
  const f = form.get("file");
  if (!(f instanceof File) || !f.size) return { error: "Pick a file" };
  if (f.size > MAX_FILE) return { error: "Files up to 4 MB" };
  const buf = Buffer.from(await f.arrayBuffer());
  const name = f.name, mime = f.type || "application/octet-stream";
  const catalog = await readCatalog(name, mime, buf, brand.currency || "USD");
  if ("error" in catalog) return { error: catalog.error };
  const items = catalog.items;
  const inFile = [...new Set(items.map((i) => i.image).filter((v): v is string => Boolean(v?.startsWith("xlsx-image:"))))].slice(0, 300);
  if (inFile.length) {
    const pics = xlsxImages(buf, inFile.map((x) => x.slice("xlsx-image:".length)));
    const ids = new Map<string, string>();
    for (const [path, pic] of pics) {
      if (pic.data.length > 8 * 1024 * 1024) continue;
      const [a] = await saveAsset({ brandId: brand.id, kind: "imagery", name: `${name.replace(/\.[^.]+$/, "")} · ${path.split("/").pop()}`.slice(0, 120), mime: pic.mime, size: pic.data.length, data: pic.data, meta: { ...imageSize(pic.data), from: "line sheet" }, createdBy: me.id });
      ids.set(`xlsx-image:${path}`, `/api/assets/${a.id}`);
    }
    for (const i of items) if (i.image?.startsWith("xlsx-image:")) i.image = ids.get(i.image) ?? null;
  }
  await saveAsset({ brandId: brand.id, kind: "linesheet", name: name.slice(0, 120), mime, size: f.size, data: buf, meta: { rows: items.length }, createdBy: me.id });
  const saved = await saveOnlineRetailLinesheet(brand.id, me.id, items, name);
  const drop = brand.portal?.dropship ?? blankDropship(me.name);
  if (drop.status !== "approved") await writeDropship(brand.id, withEvent(drop, me.name, "linesheet"));
  revalidatePath(`/brands/${slug}/online-retail`);
  revalidatePath(`/portal/${slug}/online-retail`);
  done(slug);
  return { saved, ...(catalog.note ? { note: catalog.note } : {}) };
}

/** Saves the KAVIAR Standard Linesheet as its own product list. Shopify products are left alone. */
export async function saveOnlineRetailSheet(slug: string, input: z.input<typeof SheetIn>): Promise<{ saved?: number; error?: string }> {
  const { me, brand } = await brandFor(slug);
  const p = SheetIn.safeParse(input);
  if (!p.success) return { error: "Something in the sheet couldn’t be read" };
  const { file, columns, rows, mapping } = p.data;
  if (missingStandard(mapping).length) return { error: STANDARD_MISS };
  const items = itemsOf({ columns, rows }, mapping);
  if (!items.length) return { error: "No product rows found" };
  const gaps = rowsMissingStandard(items);
  if (gaps) return { error: `${gaps} ${gaps === 1 ? "row is" : "rows are"} missing a brand, product name, or barcode. Fill those in the standard linesheet and upload it again.` };
  const saved = await saveOnlineRetailLinesheet(brand.id, me.id, items, file);
  const drop = brand.portal?.dropship;
  if (drop && drop.status !== "approved") await writeDropship(brand.id, withEvent(drop, me.name, "linesheet"));
  revalidatePath(`/brands/${slug}/online-retail`);
  revalidatePath(`/portal/${slug}/online-retail`);
  done(slug);
  return { saved };
}

const SHEET_TEXT = ["brand", "department", "subcategory", "size", "scent", "keyIngredients", "ingredients", "howTo", "origin", "dimensions", "shipSpeed", "images", "casePack", "moq", "leadTime"] as const;

/** Fills retail linesheet fields that a product row left empty. Blank inputs keep what is already saved. */
export async function fillProduct(slug: string, id: string, values: Record<string, string>): Promise<{ error?: string }> {
  const { me, brand } = await brandFor(slug);
  if (brand.portal?.dropship?.status === "submitted" || brand.portal?.dropship?.status === "approved") return { error: "This is in review and can’t be changed" };
  if (!/^[0-9a-f-]{36}$/i.test(id)) return { error: "That product isn’t there" };
  const [row] = await db.select().from(schema.onlineRetailProducts).where(and(eq(schema.onlineRetailProducts.id, id), eq(schema.onlineRetailProducts.brandId, brand.id))).limit(1);
  if (!row) return { error: "That product isn’t there" };
  const text = (k: string, n = 500) => (values[k] ?? "").trim().slice(0, n);
  const amount = (k: string) => { const raw = text(k, 20).replace(/[^0-9.]/g, ""); const n = Number(raw); return raw && Number.isFinite(n) ? n : null; };
  const sheet = { ...(row.sheet ?? {}) };
  for (const k of SHEET_TEXT) { const v = text(k, k === "ingredients" || k === "images" ? 4000 : 1000); if (v) sheet[k] = v; }
  const wholesale = amount("wholesale"), price = amount("retail"), weight = amount("weight");
  await db.update(schema.onlineRetailProducts).set({
    name: text("name", 200) || row.name, sku: text("sku", 80) || row.sku, barcode: text("barcode", 40) || row.barcode,
    image: text("image", 300) || row.image, description: text("description", 2000) || row.description, category: text("category", 80) || row.category,
    wholesale: wholesale ?? row.wholesale, retail: price ?? row.retail, weightG: weight == null ? row.weightG : Math.round(weight),
    sheet, updatedBy: me.id, updatedAt: new Date(),
  }).where(eq(schema.onlineRetailProducts.id, row.id));
  done(slug);
  revalidatePath(`/brands/${slug}/online-retail`);
  return {};
}

// ---------------------------------------------------------------- Website

export async function readSite(slug: string, url: string): Promise<{ items?: Item[]; site?: string; error?: string }> {
  await brandFor(slug);
  const r = await readWebsite(url);
  return r.error ? { error: r.error } : { items: r.items.slice(0, 500), site: r.origin ?? url };
}

const ItemIn = z.object({
  sku: z.string().max(80).nullable(), name: z.string().min(1).max(200), variant: z.string().max(120).nullable(), barcode: z.string().max(40).nullable(),
  cost: z.number().nonnegative().nullable(), wholesale: z.number().nonnegative().nullable(), retail: z.number().nonnegative().nullable(), stock: z.number().int().nullable(),
});

export async function saveSite(slug: string, site: string, items: Item[]): Promise<{ saved?: number; error?: string }> {
  const { me, brand } = await brandFor(slug);
  const p = z.array(ItemIn).max(500).safeParse(items);
  if (!p.success || !p.data.length) return { error: "Nothing to save" };
  const saved = await saveItems(brand.id, me.id, p.data, "website", site.slice(0, 160));
  if (!brand.website) await db.update(schema.brands).set({ website: site.slice(0, 200) }).where(eq(schema.brands.id, brand.id));
  done(slug);
  return { saved };
}

// ---------------------------------------------------------------- Costs

export async function saveCostList(slug: string, costs: { ref: string; cost: number }[]): Promise<{ saved?: number; error?: string }> {
  const { me, brand } = await brandFor(slug);
  const p = z.array(z.object({ ref: z.string().max(60), cost: z.number().positive().max(1e7) })).max(300).safeParse(costs);
  if (!p.success) return { error: "Check the costs" };
  if (!p.data.length) return { error: "Add at least one cost" };
  const saved = await saveCosts(brand.id, me.id, p.data);
  done(slug);
  return { saved };
}

// ---------------------------------------------------------------- Materials

const KINDS = ["logo", "guidelines", "imagery", "video"] as const;
function sortKind(name: string, mime: string): AssetKind {
  const n = name.toLowerCase();
  if (mime === "application/pdf") return /guide|brand ?book|visual|identity/.test(n) ? "guidelines" : "deck";
  if (mime.startsWith("video/")) return "video";
  if (/logo|wordmark|symbol/.test(n) || mime === "image/svg+xml") return "logo";
  return "imagery";
}

export async function uploadMaterials(slug: string, kind: (typeof KINDS)[number] | "auto", form: FormData): Promise<{ saved?: number; error?: string }> {
  const { me, brand } = await brandFor(slug);
  const files = form.getAll("files").filter((f): f is File => f instanceof File && f.size > 0);
  if (!files.length) return { error: "Pick a file" };
  let saved = 0;
  const skipped: string[] = [];
  for (const f of files.slice(0, 20)) {
    if (f.size > MAX_FILE) { skipped.push(`${f.name} is over 4 MB`); continue; }
    const mime = f.type || "application/octet-stream";
    if (!/^(image\/|video\/|application\/pdf)/.test(mime)) { skipped.push(`${f.name} isn’t an image, video or PDF`); continue; }
    const buf = Buffer.from(await f.arrayBuffer());
    const meta = mime.startsWith("image/") ? imageSize(buf) : mime === "application/pdf" ? { pages: (buf.toString("latin1").match(/\/Type\s*\/Page[^s]/g) ?? []).length || undefined } : {};
    await saveAsset({ brandId: brand.id, kind: kind === "auto" ? sortKind(f.name, mime) : kind, name: f.name.slice(0, 120), mime, size: f.size, data: buf, meta, createdBy: me.id });
    saved++;
  }
  done(slug);
  return skipped.length ? { saved, error: `${skipped.length} skipped — ${skipped[0]}` } : { saved };
}

/** The brand removes a file it gave. Files made by Kaviar stay. */
export async function removeMaterial(slug: string, id: string): Promise<{ error?: string }> {
  const { brand } = await brandFor(slug);
  const own = sql`coalesce(${schema.brandAssets.meta}->>'ai', 'false') <> 'true' and ${schema.brandAssets.meta}->>'finished' is null`;
  await deleteAssets(and(eq(schema.brandAssets.id, id), eq(schema.brandAssets.brandId, brand.id), inArray(schema.brandAssets.kind, [...KINDS, "deck", "linesheet"]), own)!);
  done(slug);
  return {};
}

// ---------------------------------------------------------------- Goals

const GoalsIn = z.object({ revenue: z.number().positive().max(1e9).nullable(), budget: z.number().positive().max(1e9).nullable(), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(), dateLabel: z.string().max(60).nullable() });

export async function saveGoals(slug: string, input: z.input<typeof GoalsIn>): Promise<{ error?: string }> {
  const { me, brand } = await brandFor(slug);
  const p = GoalsIn.safeParse(input);
  if (!p.success) return { error: "Check the numbers" };
  if (!p.data.revenue && !p.data.budget) return { error: "Add a sales goal or an ad budget" };
  const goals = { ...p.data, at: new Date().toISOString(), by: me.name };
  await db.update(schema.brands).set({ portal: sql`${schema.brands.portal} || ${JSON.stringify({ goals })}::jsonb` }).where(eq(schema.brands.id, brand.id));
  done(slug);
  return {};
}

// ---------------------------------------------------------------- Socials

async function setSocials(brandId: string, fn: (list: Social[]) => Social[]) {
  const [b] = await db.select({ portal: schema.brands.portal }).from(schema.brands).where(eq(schema.brands.id, brandId));
  const socials = fn(b?.portal?.socials ?? []).slice(0, 20);
  await db.update(schema.brands).set({ portal: sql`${schema.brands.portal} || ${JSON.stringify({ socials })}::jsonb` }).where(eq(schema.brands.id, brandId));
  return socials;
}

/** Adds a social profile: the platform from the link, then Kaviar AI reads the public profile — followers, what they post, who follows. */
export async function addSocial(slug: string, link: string): Promise<{ social?: Social; error?: string }> {
  const { me, brand } = await brandFor(slug);
  const d = detect(link);
  if (!d) return { error: "Paste a link, like instagram.com/yourbrand" };
  if ((brand.portal?.socials ?? []).some((s) => s.url === d.url)) return { error: "Already added" };
  const r = await readSocial(d.url, d.platform, brand.name, brand.id);
  const social: Social = { ...d, at: new Date().toISOString(), by: me.name, status: r.status, read: r.read };
  await setSocials(brand.id, (list) => [...list.filter((s) => s.url !== d.url), social]);
  done(slug);
  return { social };
}

export async function readSocialAgain(slug: string, url: string): Promise<{ social?: Social; error?: string }> {
  const { brand } = await brandFor(slug);
  const s = (brand.portal?.socials ?? []).find((x) => x.url === url);
  if (!s) return { error: "Not found" };
  const r = await readSocial(s.url, s.platform, brand.name, brand.id);
  const social: Social = { ...s, status: r.status, read: r.status === "read" ? r.read : null };
  await setSocials(brand.id, (list) => list.map((x) => (x.url === url ? social : x)));
  done(slug);
  return { social };
}

export async function removeSocial(slug: string, url: string): Promise<{ error?: string }> {
  const { brand } = await brandFor(slug);
  await setSocials(brand.id, (list) => list.filter((s) => s.url !== url));
  done(slug);
  return {};
}

// ---------------------------------------------------------------- Cleo checks the website

/** Starts (or restarts) Cleo's check of the brand's website; the parts appear on Today as they finish. */
export async function checkSite(slug: string): Promise<{ error?: string }> {
  const { brand } = await brandFor(slug);
  if (!brand.website) return { error: "Add your website first" };
  if (scanRunning(brand.portal?.scan)) return {};
  await startScan(brand.id, brand.website);
  const id = brand.id, name = brand.name, site = brand.website;
  after(() => runScan(id, name, site).catch((e) => console.error("scan", (e as Error).message)));
  done(slug);
  return {};
}

/** Saves the products Cleo found on the website. */
export async function importFound(slug: string): Promise<{ saved?: number; error?: string }> {
  const { me, brand } = await brandFor(slug);
  const scan = brand.portal?.scan;
  const items = scan?.products.items ?? [];
  if (!scan || !items.length) return { error: "Nothing found to import" };
  const saved = await saveItems(brand.id, me.id, items, "website", new URL(scan.site).hostname);
  await setScanPart(brand.id, "products", { ...scan.products, imported: saved });
  done(slug);
  return { saved };
}

/** Keeps the product photos Cleo found on the website, as the brand's imagery. */
export async function keepPhotos(slug: string): Promise<{ saved?: number; error?: string }> {
  const { me, brand } = await brandFor(slug);
  const scan = brand.portal?.scan;
  const urls = (scan?.photos.urls ?? []).slice(0, 12);
  if (!scan || !urls.length) return { error: "No photos found" };
  const saved = await savePhotos(brand.id, urls, me.id);
  await setScanPart(brand.id, "photos", { ...scan.photos, kept: saved });
  done(slug);
  return saved ? { saved } : { error: "Couldn’t download the photos — upload them instead" };
}

/** The brand's own edits to its voice. Saved as typed by the brand, so a later read of the website never overwrites them. */
export async function saveVoice(slug: string, v: Voice): Promise<{ error?: string }> {
  const { brand } = await brandFor(slug);
  const prev: Profile = brand.onboarding?.profile ?? {};
  const merged: Profile = { ...prev };
  for (const k of VOICE_KEYS) {
    const value = String(v[k] ?? "").trim().slice(0, 400);
    if (value && value !== prev[k]?.value) merged[k] = { value, from: "entered", note: "Edited by the brand" } as Field;
  }
  await db.update(schema.brands).set({ onboarding: sql`${schema.brands.onboarding} || ${JSON.stringify({ profile: merged })}::jsonb` }).where(eq(schema.brands.id, brand.id));
  done(slug);
  return {};
}

/** Iris drafts the voice from the brand's website, products, socials and brand book — for the brand to check before saving. */
export async function askIris(slug: string): Promise<{ voice?: Voice; from?: string[]; error?: string }> {
  const { brand } = await brandFor(slug);
  const d = await draftVoice({ id: brand.id, name: brand.name, website: brand.website, socials: brand.portal?.socials });
  return d ?? { error: "Add your website, products or a brand book first, so Iris has something to read" };
}

// ---------------------------------------------------------------- Setup steps

/** Brand basics from the setup steps: name, category, website and currency (prices and charts use it). */
export async function saveBasics(slug: string, v: { name: string; category: string; website: string; currency: string }): Promise<{ error?: string }> {
  const { brand } = await brandFor(slug);
  const name = v.name.trim().slice(0, 60), category = v.category.trim().slice(0, 80) || null, currency = v.currency.trim().toUpperCase();
  if (!name) return { error: "Add the brand’s name" };
  if (!/^[A-Z]{3}$/.test(currency)) return { error: "Currency is a 3-letter code, like USD or KRW" };
  const site = v.website.trim() ? toUrl(v.website.trim()) : null;
  if (v.website.trim() && !site) return { error: "Check the website, like brand.com" };
  await db.update(schema.brands).set({ name, category, currency, website: site?.origin ?? null }).where(eq(schema.brands.id, brand.id));
  done(slug);
  return {};
}

/** Marks that the brand started the retailer application from the desk. */
export async function startDropshipApplication(slug: string): Promise<{ error?: string }> {
  const { me, brand } = await brandFor(slug);
  const cur = brand.portal?.dropship;
  if (cur?.status === "approved") return { error: "This application is already approved" };
  if (cur?.status === "submitted") return { error: "This is already in review" };
  const drop = cur?.program === "online-retailer" ? cur : blankDropship(me.name);
  if (!drop.applyStartedAt) await writeDropship(brand.id, { ...drop, applyStartedAt: new Date().toISOString() });
  done(slug);
  revalidatePath(`/portal/${slug}/online-retail`);
  revalidatePath(`/brands/${slug}/online-retail`);
  return {};
}

/** Online retailer, or back to a store. An approved application stays put. */
export async function chooseDropship(slug: string, program: "online-retailer" | "store"): Promise<{ error?: string }> {
  const { me, brand } = await brandFor(slug);
  const cur = brand.portal?.dropship;
  if (cur?.status === "approved") return { error: "This application is already approved" };
  if (program === "store") {
    if (cur) await writeDropship(brand.id, null);
  } else if (cur?.program !== "online-retailer") {
    await writeDropship(brand.id, blankDropship(me.name));
  }
  done(slug);
  revalidatePath(`/portal/setup/${slug}`);
  revalidatePath(`/brands/${slug}/online-retail`);
  return {};
}

const ProfileIn = z.object({
  name: z.string().trim().min(1, "Add the brand’s name").max(60),
  legalName: z.string().trim().min(1, "Add the legal company name").max(120),
  website: z.string().trim().max(200),
  headquarters: z.string().trim().max(120),
  contactName: z.string().trim().max(80),
  contactEmail: z.string().trim().toLowerCase().email("Enter a contact email"),
  contactPhone: z.string().trim().max(40),
  categories: z.array(z.string().trim().min(1).max(160)).min(1, "Add a product category").max(8),
  description: z.string().trim().min(1, "Add a short description").max(2000),
});

export async function saveDropshipProfile(slug: string, v: z.input<typeof ProfileIn>): Promise<{ error?: string }> {
  const { me, brand } = await brandFor(slug);
  const cur = brand.portal?.dropship;
  if (!cur || cur.status === "approved") return { error: "Choose Online Retail first" };
  if (cur.status === "submitted") return { error: "This is in review and can’t be changed" };
  const p = ProfileIn.safeParse(v);
  if (!p.success) return { error: p.error.issues[0]?.message ?? "Check the profile" };
  const site = p.data.website ? toUrl(p.data.website) : null;
  if (p.data.website && !site) return { error: "Check the website, like brand.com" };
  const profile = {
    legalName: p.data.legalName, headquarters: p.data.headquarters, contactName: p.data.contactName,
    contactEmail: p.data.contactEmail, contactPhone: p.data.contactPhone,
    categories: p.data.categories,
    description: p.data.description,
  };
  await db.update(schema.brands).set({ name: p.data.name, website: site?.origin ?? null }).where(eq(schema.brands.id, brand.id));
  await writeDropship(brand.id, withEvent({ ...cur, profile }, me.name, "profile"));
  done(slug);
  revalidatePath(`/portal/setup/${slug}`);
  revalidatePath(`/brands/${slug}/online-retail`);
  return {};
}

export async function uploadDropshipFile(slug: string, kind: "logo" | "deck", form: FormData): Promise<{ error?: string }> {
  const { me, brand } = await brandFor(slug);
  if (brand.portal?.dropship?.status === "approved" || brand.portal?.dropship?.status === "submitted") return { error: "This is in review and can’t be changed" };
  const f = form.get("file");
  if (!(f instanceof File) || !f.size) return { error: "Pick a file" };
  if (f.size > MAX_FILE) return { error: "That file is over 4 MB" };
  const mime = f.type || "application/octet-stream";
  const named = /\.(pdf|pptx?|docx?|svg|png|jpe?g|webp)$/i.test(f.name);
  if (kind === "logo" && !mime.startsWith("image/") && !named) return { error: "Use a PNG, JPG, SVG, or WebP" };
  if (kind === "deck" && !/pdf|presentation|msword|officedocument/.test(mime) && !/\.(pdf|pptx?|docx?)$/i.test(f.name)) return { error: "Use a PDF, PowerPoint, or Word file" };
  const data = Buffer.from(await f.arrayBuffer());
  const meta = /^image\/(png|jpe?g|webp|gif)$/.test(mime) ? imageSize(data) : {};
  await saveAsset({ brandId: brand.id, kind: kind === "logo" ? "logo" : "deck", name: f.name.slice(0, 120), mime, size: f.size, data, meta, createdBy: me.id });
  done(slug);
  return {};
}

export async function submitDropship(slug: string): Promise<{ error?: string }> {
  const { me, brand } = await brandFor(slug);
  const cur = brand.portal?.dropship;
  if (!cur || cur.status === "approved") return { error: "This application is already approved" };
  if (cur.status === "submitted") return { error: "This is already in review" };
  const products = await dropshipProducts(brand.id);
  if (!canSubmit({ name: brand.name, website: brand.website }, cur.profile, products)) return { error: "Add the brand profile and at least one product with a name and SKU" };
  await writeDropship(brand.id, withEvent({ ...cur, status: "submitted", submittedAt: new Date().toISOString() }, me.name, "submitted"));
  done(slug);
  revalidatePath(`/portal/setup/${slug}`);
  revalidatePath(`/brands/${slug}/online-retail`);
  return {};
}

/** The brand finished (or skipped) its setup steps; from now on it lands on Today. */
export async function finishSetup(slug: string): Promise<void> {
  const { me, brand } = await brandFor(slug);
  await db.update(schema.brands).set({ portal: sql`coalesce(${schema.brands.portal}, '{}'::jsonb) || ${JSON.stringify({ onboarded: { at: new Date().toISOString(), by: me.name } })}::jsonb` }).where(eq(schema.brands.id, brand.id));
  done(slug);
  redirect(brand.portal?.dropship?.program === "online-retailer" ? `/portal/${slug}/online-retail` : `/portal/${slug}`);
}

// ---------------------------------------------------------------- One product

const ProductIn = z.object({
  name: z.string().trim().min(1).max(200), variant: z.string().trim().max(120), sku: z.string().trim().max(80),
  cost: z.number().min(0).max(1e7).nullable(), wholesale: z.number().min(0).max(1e7).nullable(), retail: z.number().min(0).max(1e7).nullable(), stock: z.number().int().min(-1e6).max(1e8).nullable(),
});

export async function saveProduct(slug: string, ref: string, v: z.input<typeof ProductIn>): Promise<{ error?: string }> {
  const { me, brand } = await brandFor(slug);
  const p = ProductIn.safeParse(v);
  if (!p.success) return { error: "Check the name and numbers" };
  if (!(await editProduct(brand.id, me.id, ref, p.data))) return { error: "This product isn’t there anymore" };
  done(slug);
  return {};
}

/** Adds pictures to a product's additional images. A file that misses the KAVIAR image standard is refused, and nothing from that upload is kept. */
export async function addProductImages(slug: string, id: string, form: FormData): Promise<{ images?: string; error?: string }> {
  const { me, brand } = await brandFor(slug);
  if (brand.portal?.dropship?.status === "submitted" || brand.portal?.dropship?.status === "approved") return { error: "This is in review and can’t be changed" };
  if (!/^[0-9a-f-]{36}$/i.test(id)) return { error: "That product isn’t there" };
  const [row] = await db.select().from(schema.onlineRetailProducts).where(and(eq(schema.onlineRetailProducts.id, id), eq(schema.onlineRetailProducts.brandId, brand.id))).limit(1);
  if (!row) return { error: "That product isn’t there" };
  const files = form.getAll("file").filter((f): f is File => f instanceof File && f.size > 0);
  if (!files.length) return { error: "Pick a picture" };
  const have = imageList(row.sheet?.images);
  if (have.length + files.length > EXTRA_MAX) return { error: `A product can have ${EXTRA_MAX} additional images. This would make ${have.length + files.length}.` };
  if (files.some((f) => f.size > MAX_FILE)) return { error: "Pictures up to 4 MB" };
  const ready: { name: string; type: string; data: Buffer }[] = [];
  for (const f of files) {
    const data = Buffer.from(await f.arrayBuffer());
    const problem = additionalImageProblem(data);
    if (problem) return { error: `${f.name}: ${problem}` };
    ready.push({ name: f.name, type: data[0] === 0xff ? "image/jpeg" : "image/png", data });
  }
  const urls = [...have];
  for (const f of ready) {
    const [a] = await saveAsset({ brandId: brand.id, kind: "imagery", name: f.name.slice(0, 120), mime: f.type, size: f.data.length, data: f.data, meta: { ...imageSize(f.data), from: "entered" }, createdBy: me.id });
    urls.push(`/api/assets/${a.id}`);
  }
  const images = urls.join("\n");
  if (images.length > 4000) return { error: "Too many pictures" };
  await db.update(schema.onlineRetailProducts).set({ sheet: { ...(row.sheet ?? {}), images }, updatedBy: me.id, updatedAt: new Date() }).where(eq(schema.onlineRetailProducts.id, row.id));
  done(slug);
  revalidatePath(`/brands/${slug}/online-retail`);
  return { images };
}

export async function productPicture(slug: string, ref: string, form: FormData): Promise<{ image?: string; error?: string }> {
  const { me, brand } = await brandFor(slug);
  const f = form.get("file");
  if (!(f instanceof File) || !f.size) return { error: "Pick a picture" };
  if (f.size > MAX_FILE) return { error: "Pictures up to 4 MB" };
  if (!/^image\/(jpeg|png|webp|gif)$/.test(f.type)) return { error: "JPG, PNG or WebP" };
  const data = Buffer.from(await f.arrayBuffer());
  const [a] = await saveAsset({ brandId: brand.id, kind: "imagery", name: f.name.slice(0, 120), mime: f.type, size: data.length, data, meta: { ...imageSize(data), from: "entered" }, createdBy: me.id });
  const image = `/api/assets/${a.id}`;
  if (!(await setProductImage(brand.id, ref, image))) return { error: "This product isn’t there anymore" };
  done(slug);
  return { image };
}

/** Read the current counts for live creator videos on this brand. A handful at a time. */
/** The brand corrects where a creator's product goes, until it ships. */
export async function saveParcelAddress(slug: string, parcel: string, address: string): Promise<{ error?: string }> {
  const { me, brand } = await brandFor(slug);
  const r = await setAddress(brand.id, String(parcel), String(address), me.id);
  if ("error" in r) return { error: r.error };
  done(slug);
  revalidatePath(`/brands/${slug}/creators`, "layout");
  return {};
}

/** Add a live TikTok or Instagram video to one of this brand's campaigns. The brand never gets the creator's name or the link back. */
export async function addPortalVideo(slug: string, campaignId: string, url: string): Promise<{ post?: ReturnType<typeof unnamedPost>; error?: string }> {
  try {
    const { brand } = await brandFor(slug);
    const r = await addBrandVideo(brand.id, String(campaignId), String(url));
    if ("error" in r) return { error: r.error };
    done(slug);
    revalidatePath(`/brands/${slug}/creators`, "layout");
    revalidatePath(`/brands/${slug}/campaigns`, "layout");
    return { post: unnamedPost(r.post) };
  } catch (e) {
    console.error("addPortalVideo", e instanceof Error ? e.message : e);
    return { error: "That video couldn’t be added. Try again." };
  }
}

/** Remove a live video from this brand's UGC page. */
export async function removePortalVideo(slug: string, postId: string): Promise<{ error?: string }> {
  try {
    const { brand } = await brandFor(slug);
    const r = await removeBrandVideo(brand.id, String(postId));
    if ("error" in r) return { error: r.error };
    done(slug);
    revalidatePath(`/brands/${slug}/creators`, "layout");
    revalidatePath(`/brands/${slug}/campaigns`, "layout");
    return {};
  } catch (e) {
    console.error("removePortalVideo", e instanceof Error ? e.message : e);
    return { error: "That video couldn’t be removed. Try again." };
  }
}

export async function refreshPortalPosts(slug: string, postIds: string[]): Promise<{ stats: Record<string, PostSnapshot>; error?: string }> {
  const { brand } = await brandFor(slug);
  const ids = postIds.filter((id) => z.string().uuid().safeParse(id).success).slice(0, 8);
  if (!ids.length) return { stats: {}, error: "Those posts aren’t on this brand." };
  try {
    const stats = await refreshBrandPosts(brand.id, ids);
    done(slug);
    return { stats };
  } catch (e) {
    return { stats: {}, error: e instanceof Error ? e.message : "Couldn’t refresh these videos." };
  }
}

export async function deleteProduct(slug: string, ref: string): Promise<{ error?: string }> {
  const { brand } = await brandFor(slug);
  if (!(await removeProduct(brand.id, ref))) return { error: "Only products from your line sheet or website can be removed here" };
  done(slug);
  return {};
}
