"use server";
import { revalidatePath } from "next/cache";
import { requireMember } from "@/lib/auth";
import { getBrand } from "@/lib/queries/brands";
import { drawStyle, readStyle, type RecreateOut, type RecreateSpec } from "@/lib/creative/recreate";
import { detailOf, dropAds, fileAds, homeFor, type AdDetail, type Fresh, type HomeAdvice, type To } from "@/lib/growth/your-ads";

const fresh = (slug: string) => { for (const p of ["campaigns", "today"]) revalidatePath(`/brands/${slug}/${p}`, p === "campaigns" ? "layout" : "page"); };

type RecreateForm = { product: string; imageUrl: string; presetId: string; aspect: string };
const formOf = (input: RecreateForm) => {
  if (!/^https:\/\//.test(String(input.imageUrl))) return { error: "Pick a product photo." } as const;
  if (!/^[0-9a-f-]{36}$/i.test(String(input.presetId))) return { error: "Pick a style." } as const;
  return { product: String(input.product).slice(0, 200), imageUrl: String(input.imageUrl), presetId: String(input.presetId), aspect: (["4:5", "9:16", "1:1"] as const).find((x) => x === input.aspect) ?? "4:5" as const };
};

/** Recreate, step 1: Iris reads the style and writes this brand's words for it. */
export async function readDesign(slug: string, input: RecreateForm): Promise<{ spec: RecreateSpec | null; error?: string }> {
  await requireMember();
  const brand = await getBrand(slug);
  const f = formOf(input);
  if ("error" in f) return { spec: null, error: f.error };
  return readStyle(brand.id, f);
}

/** Recreate, step 2: drawn from Iris's sheet, saved as ads, and put where the brand said — a campaign, a new one Remy sets up, or Ads. */
export async function drawDesign(slug: string, input: RecreateForm & { n: number; spec: unknown; to?: string | null }): Promise<RecreateOut & { home?: { key: string; title: string }; homeError?: string }> {
  const me = await requireMember();
  const brand = await getBrand(slug);
  const f = formOf(input);
  if ("error" in f) return { ids: [], adIds: [], error: f.error };
  const r = await drawStyle(brand.id, me.id, { ...f, n: Number(input.n) || 1 }, input.spec);
  if (!r.adIds.length) return r;
  const to = typeof input.to === "string" && input.to ? input.to : null;
  if (to) {
    const m = await fileAds({ id: brand.id, currency: brand.currency ?? null, timezone: brand.timezone }, { id: me.id, name: me.name }, r.adIds, to === "new" ? { make: "remy" } : { key: to });
    fresh(slug);
    return { ...r, ...(m.key && m.title ? { home: { key: m.key, title: m.title } } : {}), ...(m.error ? { homeError: m.error } : {}) };
  }
  fresh(slug);
  return r;
}

/** Where Remy would put these ads: the campaign they fit, and the new campaign he'd set up for them. */
export async function adHome(slug: string, ids: string[]): Promise<HomeAdvice> {
  await requireMember();
  const brand = await getBrand(slug);
  return homeFor({ id: brand.id, currency: brand.currency ?? null, timezone: brand.timezone }, Array.isArray(ids) ? ids : []);
}

/** Put ads in a campaign, in a new one (as the brand set it up, or as Remy does), or back among the unassigned. */
export async function moveAds(slug: string, ids: string[], to: { key: string } | { make: Fresh | "remy" } | { loose: true }): Promise<{ moved: number; kept: number; key?: string; title?: string; error?: string }> {
  const me = await requireMember();
  const brand = await getBrand(slug);
  const dest: To | null = to && typeof to === "object"
    ? "key" in to && typeof to.key === "string" ? { key: to.key }
      : "make" in to ? { make: to.make === "remy" ? "remy" : { name: String(to.make?.name ?? ""), product: String(to.make?.product ?? ""), audience: String(to.make?.audience ?? ""), budget: Number(to.make?.budget), days: Number(to.make?.days) } }
        : "loose" in to ? { loose: true } : null
    : null;
  if (!dest) return { moved: 0, kept: 0, error: "Pick where they go." };
  const r = await fileAds({ id: brand.id, currency: brand.currency ?? null, timezone: brand.timezone }, { id: me.id, name: me.name }, Array.isArray(ids) ? ids : [], dest);
  fresh(slug);
  return r;
}

/** Delete ads for good (not ones on Meta). Their pictures stay in Brand assets. */
export async function deleteAds(slug: string, ids: string[]): Promise<{ deleted: number; kept: number }> {
  await requireMember();
  const brand = await getBrand(slug);
  const r = await dropAds({ id: brand.id, currency: brand.currency ?? null, timezone: brand.timezone }, Array.isArray(ids) ? ids : []);
  fresh(slug);
  return r;
}

/** One ad, opened: its results on Meta, Otto's score, and the style it was recreated from. */
export async function adDetail(slug: string, adId: string): Promise<AdDetail> {
  await requireMember();
  const brand = await getBrand(slug);
  return detailOf({ id: brand.id, currency: brand.currency ?? null, timezone: brand.timezone }, String(adId));
}
