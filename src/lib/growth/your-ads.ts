import "server-only";
import { z } from "zod";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { db, schema } from "../db";
import { ask } from "../ai/client";
import { adResults, type Results } from "../queries/growth";
import { hfPresets } from "../creative/higgsfield";
import { passes, totalOf } from "../creative/rubric";
import { addOwnPlan, getPlans, type Plans } from "./plans";
import type { PlanCard } from "./plans-rules";

/**
 * Every ad the brand has, in a campaign or not. An ad is in a campaign when it sits in the batch that campaign shows (its newest batch with
 * ads); every other ad is unassigned — made from a style in the gallery, in Shoots, or left behind in an older batch. Ads move between
 * campaigns here, and Remy says where they fit best or sets up a new campaign for them. Nothing is spent by moving an ad: a campaign
 * still waits for the brand to approve its budget and publish it.
 */
const LOOSE = "Ads without a campaign";
const uuid = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f-]{36}$/i.test(v);

/** The standing batch that holds ads made without a campaign (signal null, so no campaign ever shows it). */
export async function looseBatch(brandId: string, memberId: string | null): Promise<string> {
  const B = schema.adBatches;
  const [had] = await db.select({ id: B.id }).from(B).where(and(eq(B.brandId, brandId), isNull(B.signal), eq(B.title, LOOSE))).orderBy(desc(B.createdAt)).limit(1);
  if (had) return had.id;
  const [b] = await db.insert(B).values({ brandId, title: LOOSE, brief: "Ads made without a campaign, waiting to be added to one.", audience: "Set by the campaign they join", createdBy: memberId })
    .returning({ id: B.id });
  return b.id;
}

/** A campaign an ad can go to: the brand's own, one with ads already, or one on Meta. Bare suggestions are left out. */
export type Home = { key: string; title: string; product: string; who: string; ads: number; onMeta: boolean; own: boolean };
export const homesOf = (plans: Plans): Home[] => plans.list.filter((p) => p.reason === "own" || p.ads || p.meta)
  .map((p) => ({ key: p.key, title: p.title, product: p.c.product, who: p.c.name, ads: p.ads ? p.ads.review + p.ads.approved : 0, onMeta: Boolean(p.meta), own: p.reason === "own" }));

export type AdRow = {
  id: string; format: string; status: "review" | "approved"; headline: string; hook: string; text: string; cta: string; product: string | null;
  picture: string | null; video: string | null; cards: number; at: string;
  home: { key: string; title: string; onMeta: boolean } | null; live: boolean; // live: placed on Meta, so it stays where it is
};

export async function listAds(brandId: string, plans: Plans): Promise<AdRow[]> {
  const r = await db.execute(sql`select a.id, a.batch_id as batch, a.format, a.status, a.headline, a.hook, a.primary_text as text, a.cta, a.product, a.image_url as image,
      (case when a.format = 'video' then a.design->>'video' end) as video,
      (case when a.format = 'carousel' and jsonb_typeof(a.design->'cards') = 'array' then a.design->'cards'->0->>'image' end) as card,
      (case when a.format = 'carousel' and jsonb_typeof(a.design->'cards') = 'array' then jsonb_array_length(a.design->'cards') else 0 end)::int as cards,
      a.updated_at as at
    from ads a where a.brand_id = ${brandId} and a.status in ('review', 'approved') order by a.updated_at desc limit 400`);
  const byBatch = new Map(plans.list.filter((p) => p.ads).map((p) => [p.ads!.batchId, p] as const));
  const placed = new Set(plans.list.flatMap((p) => Object.keys(p.meta?.placed ?? {})));
  return (r.rows as { id: string; batch: string; format: string; status: "review" | "approved"; headline: string; hook: string; text: string; cta: string; product: string | null; image: string | null; video: string | null; card: string | null; cards: number; at: string | Date }[])
    .map((x) => {
      const p = byBatch.get(x.batch);
      return { id: x.id, format: x.format, status: x.status, headline: x.headline, hook: x.hook, text: x.text, cta: x.cta, product: x.product,
        picture: x.card ?? x.image, video: x.video, cards: x.cards, at: new Date(x.at).toISOString(),
        home: p ? { key: p.key, title: p.title, onMeta: Boolean(p.meta) } : null, live: placed.has(x.id) };
    });
}

/** Where ads go: a campaign, a new campaign (as given, or as Remy sets it up), or back to unassigned. */
export type Fresh = { name: string; product: string; audience: string; budget: number; days: number };
export type To = { key: string } | { make: Fresh | "remy" } | { loose: true };

export async function fileAds(brand: { id: string; currency: string | null; timezone: string }, member: { id: string; name: string }, ids: string[], to: To):
  Promise<{ moved: number; kept: number; key?: string; title?: string; error?: string }> {
  const want = [...new Set(ids.filter(uuid))].slice(0, 60);
  if (!want.length) return { moved: 0, kept: 0, error: "Pick at least one ad." };
  const plans = await getPlans(brand);
  const rows = await db.select({ id: schema.ads.id, batch: schema.ads.batchId, image: schema.ads.imageUrl, design: schema.ads.design }).from(schema.ads)
    .where(and(eq(schema.ads.brandId, brand.id), inArray(schema.ads.id, want)));
  // An ad already placed on Meta stays in its campaign: what runs stays as it was approved.
  const placed = new Set(plans.list.flatMap((p) => Object.keys(p.meta?.placed ?? {})));
  const movable = rows.filter((x) => !placed.has(x.id)), kept = rows.length - movable.length;
  if (!movable.length) return { moved: 0, kept, error: "Those ads are on Meta already, so they stay in their campaign." };

  let target: PlanCard | null = null, batchId: string;
  if ("loose" in to) batchId = await looseBatch(brand.id, member.id);
  else {
    if ("key" in to) target = plans.list.find((p) => p.key === to.key) ?? null;
    else {
      const fresh = to.make === "remy" ? (await homeFor(brand, movable.map((x) => x.id), plans)).fresh : cleanFresh(to.make, plans, null);
      const who = fresh ? plans.options.audiences.find((a) => a.key === fresh.audience) : undefined;
      if (!fresh || !who || !plans.options.products.some((p) => p.title === fresh.product)) return { moved: 0, kept, error: "Pick a product and who should see it." };
      // A campaign Remy sets up waits for the brand to approve its budget, like any other: nothing is approved on its behalf.
      const key = await addOwnPlan(brand.id, { name: fresh.name, product: fresh.product, who: who.label.split(" · ")[0], kind: who.kind, audience: who.size, by: member.name }, fresh.budget, fresh.days, false);
      target = (await getPlans(brand)).list.find((p) => p.key === key) ?? null;
    }
    if (!target) return { moved: 0, kept, error: "That campaign is no longer there." };
    batchId = target.ads?.batchId ?? (await db.insert(schema.adBatches).values({ brandId: brand.id, signal: target.c.signal ?? target.key, title: target.title.slice(0, 120),
      brief: target.why.slice(0, 600), audience: target.c.name.slice(0, 300), evidence: [], createdBy: member.id }).returning({ id: schema.adBatches.id }))[0].id;
  }
  const start = Number((await db.execute(sql`select coalesce(max(position), -1)::int + 1 as n from ads where batch_id = ${batchId}`)).rows[0]?.n ?? 0);
  const move = movable.filter((x) => x.batch !== batchId);
  for (const [i, x] of move.entries()) await db.update(schema.ads).set({ batchId, position: start + i, updatedAt: new Date() }).where(eq(schema.ads.id, x.id));
  // A picture made in the studio shows on a campaign (and goes to Meta) once it is that campaign's own.
  if (target && move.length) {
    const pics = move.flatMap((x) => [x.image, ...((x.design as { cards?: { image?: string | null }[] } | null)?.cards ?? []).map((c) => c.image ?? null)])
      .map((u) => /^\/api\/assets\/([0-9a-f-]{36})/i.exec(u ?? "")?.[1]).filter(uuid);
    if (pics.length) await db.update(schema.brandAssets).set({ meta: sql`${schema.brandAssets.meta} || ${JSON.stringify({ plan: target.c.signal ?? target.key })}::jsonb` })
      .where(and(eq(schema.brandAssets.brandId, brand.id), inArray(schema.brandAssets.id, [...new Set(pics)])));
  }
  return { moved: move.length, kept, ...(target ? { key: target.key, title: target.title } : {}) };
}

/** Delete ads for good. One already placed on Meta stays (what runs stays as it was approved); their pictures stay in Brand assets. */
export async function dropAds(brand: { id: string; currency: string | null; timezone: string }, ids: string[]): Promise<{ deleted: number; kept: number }> {
  const want = [...new Set(ids.filter(uuid))].slice(0, 500);
  if (!want.length) return { deleted: 0, kept: 0 };
  const plans = await getPlans(brand);
  const placed = new Set(plans.list.flatMap((p) => Object.keys(p.meta?.placed ?? {})));
  const go = want.filter((id) => !placed.has(id));
  const gone = go.length ? await db.delete(schema.ads).where(and(eq(schema.ads.brandId, brand.id), inArray(schema.ads.id, go))).returning({ id: schema.ads.id }) : [];
  return { deleted: gone.length, kept: want.length - go.length };
}

/** A new campaign as given, kept to the brand's own products, audiences and sensible numbers. */
function cleanFresh(v: Partial<Fresh> | null | undefined, plans: Plans, product: string | null): Fresh | null {
  const prod = plans.options.products.find((p) => p.title === v?.product) ?? plans.options.products.find((p) => p.title === product) ?? null;
  const who = plans.options.audiences.find((a) => a.key === v?.audience) ?? plans.options.audiences.find((a) => a.kind === "cold") ?? plans.options.audiences[0] ?? null;
  if (!prod || !who) return null;
  const budget = Number(v?.budget), days = Number(v?.days);
  return {
    product: prod.title, audience: who.key,
    budget: Number.isFinite(budget) && budget >= 50 && budget <= 1_000_000 ? Math.round(budget) : plans.minBudget,
    days: Number.isFinite(days) && days >= 3 && days <= 90 ? Math.round(days) : 14,
    name: String(v?.name ?? "").replace(/\s+/g, " ").trim().slice(0, 80) || `${prod.title} · ${who.label.split(" · ")[0]}`,
  };
}

const HOME = z.object({
  best: z.string().describe("The key of the existing campaign these ads fit best, or an empty string when none fits"),
  bestWhy: z.string().describe("Under 14 words: why that campaign — or why none fits"),
  fresh: z.object({
    name: z.string().describe("A short campaign name: the product and who it is for"),
    product: z.string().describe("Exactly one product title from products"),
    audience: z.string().describe("Exactly one key from audiences"),
    budget: z.number().describe("The total budget for the whole campaign"),
    days: z.number().describe("How many days it runs, 3–90"),
    why: z.string().describe("Under 16 words: why this product, these people and this budget"),
  }),
});
export type HomeAdvice = { best: { key: string; why: string } | null; fresh: (Fresh & { why: string }) | null };

/** Remy reads the ads (product, words, kind) and the brand's campaigns: the campaign they fit, and the new campaign he'd make for them. */
export async function homeFor(brand: { id: string; currency: string | null; timezone: string }, ids: string[], have?: Plans): Promise<HomeAdvice> {
  const plans = have ?? await getPlans(brand);
  const want = ids.filter(uuid).slice(0, 12);
  const ads = want.length ? await db.select({ id: schema.ads.id, batch: schema.ads.batchId, product: schema.ads.product, format: schema.ads.format, headline: schema.ads.headline, hook: schema.ads.hook, text: schema.ads.primaryText })
    .from(schema.ads).where(and(eq(schema.ads.brandId, brand.id), inArray(schema.ads.id, want))) : [];
  const homes = homesOf(plans), mine = new Set(ads.map((a) => a.batch));
  // The campaigns these ads aren't in already.
  const open = homes.filter((h) => !mine.has(plans.list.find((p) => p.key === h.key)?.ads?.batchId ?? ""));
  const counts = new Map<string, number>();
  for (const a of ads) if (a.product) counts.set(a.product, (counts.get(a.product) ?? 0) + 1);
  const top = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  const plain = (): HomeAdvice => {
    const same = open.filter((h) => h.product === top && !h.onMeta)[0] ?? null;
    const f = cleanFresh(null, plans, top);
    return { best: same ? { key: same.key, why: "Same product, and its ads aren’t on Meta yet" } : null, fresh: f ? { ...f, why: "A first test of these ads for new people" } : null };
  };
  if (!ads.length || !plans.options.products.length || !plans.options.audiences.length) return plain();
  const r = await ask("remy", {
    system: `You are Remy, Kaviar's creative and media agent. A brand made some ads without a campaign. Decide where they belong.
1. best: the existing campaign they fit — the same product first, then who it is shown to matching who the ads speak to, then one whose ads aren't on Meta yet (a campaign on Meta takes new ads only after the brand approves them). Empty when none sells the same product or the fit is poor.
2. fresh: the new campaign you would set up for them: their product, the audience their words speak to (past buyers for ads that speak to people who know the product, new people for ads that introduce it), a total budget of at least minBudget (what Meta needs to learn which ads work), and 7–28 days.
Use only keys and titles given. Plain words, no hype.`,
    content: JSON.stringify({
      ads: ads.map((a) => ({ product: a.product, kind: a.format, headline: a.headline, hook: a.hook, text: a.text.slice(0, 300) })),
      campaigns: open.slice(0, 20).map((h) => ({ key: h.key, title: h.title, product: h.product, shownTo: h.who, ads: h.ads, onMeta: h.onMeta })),
      products: plans.options.products.slice(0, 40).map((p) => ({ title: p.title, inStock: p.stock })),
      audiences: plans.options.audiences.map((a) => ({ key: a.key, label: a.label, kind: a.kind, size: a.size })),
      minBudget: plans.minBudget, currency: plans.currency,
    }),
    schema: HOME,
    maxTokens: 1500,
  });
  if (!r) return plain();
  const best = open.find((h) => h.key === r.best) ?? null;
  const fresh = cleanFresh(r.fresh, plans, top);
  if (!fresh) return plain();
  return { best: best ? { key: best.key, why: r.bestWhy.trim().slice(0, 120) } : null, fresh: { ...fresh, budget: Math.max(fresh.budget, plans.minBudget), why: r.fresh.why.trim().slice(0, 140) } };
}

/**
 * One ad, opened: how it did on Meta (spend, reach, clicks, and the Shopify orders it brought), Otto's score for its picture, and — for an
 * ad recreated from a style in the gallery — that style's picture, to compare before and after.
 */
export type AdDetail = {
  live: boolean; results: (Results & { status: string | null; ctr: number | null; roas: number | null }) | null;
  score: number | null; passed: boolean | null; before: { image: string; name: string } | null;
};
export async function detailOf(brand: { id: string; currency: string | null; timezone: string }, adId: string): Promise<AdDetail> {
  const none: AdDetail = { live: false, results: null, score: null, passed: null, before: null };
  if (!uuid(adId)) return none;
  const [plans, [ad]] = await Promise.all([getPlans(brand), db.select({ image: schema.ads.imageUrl }).from(schema.ads).where(and(eq(schema.ads.brandId, brand.id), eq(schema.ads.id, adId)))]);
  if (!ad) return none;
  const metaId = plans.list.map((p) => p.meta?.placed?.[adId]).find((x): x is string => Boolean(x)) ?? null;
  const assetId = /^\/api\/assets\/([0-9a-f-]{36})/i.exec(ad.image ?? "")?.[1] ?? null;
  const [stats, [asset]] = await Promise.all([
    metaId ? adResults(brand.id, [metaId]).catch(() => ({} as Record<string, Results & { status: string | null }>)) : Promise.resolve({} as Record<string, Results & { status: string | null }>),
    assetId ? db.select({ meta: schema.brandAssets.meta }).from(schema.brandAssets).where(and(eq(schema.brandAssets.brandId, brand.id), eq(schema.brandAssets.id, assetId))) : Promise.resolve([]),
  ]);
  const r = metaId ? stats[metaId] ?? null : null, check = asset?.meta.check ?? null, presetId = asset?.meta.preset?.id ?? null;
  const style = presetId ? (await hfPresets().catch(() => [])).find((x) => x.id === presetId) ?? null : null;
  return {
    live: Boolean(metaId),
    results: r ? { ...r, ctr: r.impressions ? r.clicks / r.impressions : null, roas: r.spend ? r.revenue / r.spend : null } : null,
    score: check?.scores ? totalOf(check.scores) : null, passed: check ? passes(check) : null,
    before: style?.cover ? { image: style.cover, name: style.name } : null,
  };
}
