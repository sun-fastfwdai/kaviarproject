"use server";
import { revalidatePath } from "next/cache";
import { requireMember } from "@/lib/auth";
import { getBrand, getConnections } from "@/lib/queries/brands";
import { and, desc, eq, sql } from "drizzle-orm";
import { db, schema } from "@/lib/db";
import { layoutBatch } from "@/lib/creative/design";
import { sendShots } from "../creative/shoots/actions";
import { aiReady } from "@/lib/ai/client";
import { deleteAssets, saveAsset } from "@/lib/assets/storage";
import { imageSize } from "@/lib/creative/higgsfield";
import { addOwnPlan, briefView, dropPlan, getPlans, planAds, planBrief, planMarket, productLink, removeOwnPlan, savePlanChoice, saveTarget, setOwnAudience } from "@/lib/growth/plans";
import { deleteCampaign, makeAd, makeAdSet, metaReady, sendPicture, setCampaignBudget, switchCampaign, type Ready } from "@/lib/meta/place";
import { countriesIn, countryFor, countryNames } from "@/lib/meta/place-rules";
import { placeAdvice } from "@/lib/meta/places";
import type { PlaceAdvice } from "@/lib/meta/places-rules";
import { META_URL_PARAMS } from "@/lib/sync/attribution";
import { readAssets } from "@/lib/assets/storage";
import { createPausedCampaign } from "@/lib/meta/apply";
import { mixInputs, pictureAssets, writeMix } from "@/lib/growth/mix";
import { competitorNeeds, findReviews } from "@/lib/growth/reviews";
import type { Quote } from "@/lib/growth/reviews-rules";
import { planAds as planCreative } from "@/lib/creative/adplan";
import { ctGet, ctReady, ctRender, ctToken, publicPicture, type CtRender } from "@/lib/creative/creatomate";
import { cleanEdit, editScript, lookOf, variantScript, VARIANT_KEYS, VARIANTS, type Variant } from "@/lib/creative/variants";
import { getIdentity } from "@/lib/brand/identity";
import { designScript, splitAd } from "@/lib/creative/split";
import { read, write } from "@/lib/seo/run";
import type { AdPlan } from "@/lib/db/schema";
import type { AdKind, DataSignal, SavedPlans } from "@/lib/growth/plans-rules";

/** A picture's width and height, in the words an asset keeps them in. */
const dims = (b: Buffer) => { const z = imageSize(b); return z ? { width: z.w, height: z.h } : {}; };

const fresh = (slug: string) => { for (const p of ["campaigns", "today", "plan"]) revalidatePath(`/brands/${slug}/${p}`, p === "campaigns" ? "layout" : "page"); };

/** Say yes to one plan, at the budget and length chosen. Its ads can be made from then on. */
export async function approvePlanFor(slug: string, key: string, budget: number, days: number): Promise<void> {
  const me = await requireMember();
  await savePlanChoice((await getBrand(slug)).id, key, { budget, days, approve: true, by: me.name });
  fresh(slug);
}
/** Change a plan's budget or length without approving it again. */
export async function setPlanBudget(slug: string, key: string, budget: number, days: number): Promise<void> {
  await requireMember();
  await savePlanChoice((await getBrand(slug)).id, key, { budget, days });
  fresh(slug);
}
/** The brand's monthly sales target: falling short of it is a reason to advertise. */
/** The brand's pictures from the Creative studio a campaign's ads can wear: photos shot in Shoots and its own uploads, the campaign's product first. */
export async function studioPhotos(slug: string, key: string): Promise<{ id: string; name: string; ai: boolean; mine: boolean }[]> {
  await requireMember();
  const brand = await getBrand(slug);
  const plans = await getPlans({ id: brand.id, currency: brand.currency ?? null, timezone: brand.timezone });
  const product = plans.list.find((x) => x.key === key)?.c.product ?? null;
  const A = schema.brandAssets;
  const rows = await db.select({ id: A.id, name: A.name, meta: A.meta }).from(A)
    .where(and(eq(A.brandId, brand.id), eq(A.kind, "imagery"), sql`${A.mime} like 'image/%'`, sql`coalesce(${A.meta}->>'edit', '') <> 'card'`)).orderBy(desc(A.createdAt)).limit(80);
  const list = rows.map((r) => ({ id: r.id, name: r.name, ai: Boolean(r.meta.ai), mine: Boolean(product && r.meta.product === product) }));
  return [...list.filter((x) => x.mine), ...list.filter((x) => !x.mine)];
}

/** Put chosen studio pictures on a campaign's ads, in order (they repeat when there are fewer pictures than ads), and design each card on its picture. */
export async function wearPhotos(slug: string, key: string, ids: string[]): Promise<{ error?: string; done?: number; cards?: number }> {
  await requireMember();
  const brand = await getBrand(slug);
  const plans = await getPlans({ id: brand.id, currency: brand.currency ?? null, timezone: brand.timezone });
  const p = plans.list.find((x) => x.key === key);
  if (!p?.ads) return { error: "This campaign has no ads yet" };
  if (Object.keys(p.meta?.placed ?? {}).length) return { error: "Its ads are already on Meta — make new ads to change the pictures" };
  const picked = ids.filter((id) => /^[0-9a-f-]{36}$/i.test(id)).slice(0, 12);
  if (!picked.length) return { error: "Pick at least one picture" };
  const r = await sendShots(slug, picked, p.ads.batchId);
  fresh(slug);
  return r.error ? { error: r.error } : { done: r.done, cards: r.cards };
}

/**
 * Design a campaign's ads as cards — its words set on its picture, a different layout on each — or put the plain pictures back.
 * Not once an ad is on Meta: what is running stays as it was approved.
 */
export async function designAds(slug: string, key: string, on: boolean): Promise<{ error?: string; made?: number }> {
  const me = await requireMember();
  const brand = await getBrand(slug);
  const plans = await getPlans({ id: brand.id, currency: brand.currency ?? null, timezone: brand.timezone });
  const p = plans.list.find((x) => x.key === key);
  if (!p?.ads) return { error: "This campaign has no ads yet" };
  if (Object.keys(p.meta?.placed ?? {}).length) return { error: "Its ads are already on Meta — make new ads to change the pictures" };
  const A = schema.ads;
  if (on) {
    if (!aiReady()) return { error: "Remy isn’t switched on for this workspace yet" };
    if (!p.image && !p.ads.thumbs.length) return { error: "These ads have no picture yet — add the product’s photo in Shopify, or a reference picture here" };
    const r = await layoutBatch(brand.id, p.ads.batchId, me.id, undefined, undefined, undefined, undefined, { plan: key, vary: true }).catch(() => ({ made: 0, error: "Remy couldn’t design them just now — try again" }));
    fresh(slug);
    return r.error || !r.made ? { error: r.error ?? "No picture could be designed" } : { made: r.made };
  }
  const rows = await db.select({ id: A.id, imageUrl: A.imageUrl, design: A.design }).from(A).where(and(eq(A.batchId, p.ads.batchId), eq(A.brandId, brand.id)));
  for (const a of rows) {
    const card = a.design?.card;
    if (!card || a.imageUrl !== card) continue;
    await db.update(A).set({ imageUrl: a.design?.image ?? null, design: null, updatedAt: new Date() }).where(eq(A.id, a.id));
    const id = /^\/api\/assets\/([0-9a-f-]{36})$/i.exec(card)?.[1];
    if (id) await deleteAssets(and(eq(schema.brandAssets.id, id), eq(schema.brandAssets.brandId, brand.id))).catch(() => undefined);
  }
  fresh(slug);
  return {};
}

/**
 * Take the set-up Iris worked out: the budget and length, and — for a campaign of the brand's own with no ads yet — who sees it. It is
 * saved, not approved: saying yes to the spend stays the brand's own press.
 */
export async function applySetup(slug: string, key: string, v: { budget: number; days: number; audience?: string }): Promise<{ error?: string }> {
  await requireMember();
  const brand = await getBrand(slug);
  const plans = await getPlans({ id: brand.id, currency: brand.currency ?? null, timezone: brand.timezone });
  const p = plans.list.find((x) => x.key === key);
  if (!p) return { error: "That campaign is no longer listed." };
  if (p.meta) return { error: "This campaign is on Meta. Change its budget there with “Change it on Meta”." };
  if (v.audience && p.reason === "own" && !p.ads) {
    const a = plans.options.audiences.find((x) => x.key === v.audience);
    if (a) await setOwnAudience(brand.id, key, { who: a.label.split(" · ")[0], kind: a.kind, audience: a.size });
  }
  await savePlanChoice(brand.id, key, { budget: v.budget, days: v.days });
  fresh(slug);
  return {};
}
export async function setSalesTarget(slug: string, target: number | null): Promise<void> {
  await requireMember();
  await saveTarget((await getBrand(slug)).id, target);
  fresh(slug);
}

const NOT_ALLOWED = "Kaviar isn’t allowed to change this ad account yet — allow it in Settings › Integrations.";
const said = (m: string) => (m === "Kaviar may not change this ad account yet" ? NOT_ALLOWED : m);
async function planOf(slug: string, key: string) {
  const brand = await getBrand(slug);
  const plans = await getPlans({ id: brand.id, currency: brand.currency ?? null, timezone: brand.timezone });
  return { brand, p: plans.list.find((x) => x.key === key) ?? null };
}

/** What Meta needs before this plan's ads can go on it, asked from Meta now. Creates nothing. */
export async function metaCheck(slug: string, key: string, country?: string): Promise<{ ready: Ready | null; country: string; link: string | null; advice: PlaceAdvice | null; error?: string }> {
  await requireMember();
  const { brand, p } = await planOf(slug, key);
  if (!p) return { ready: null, country: "US", link: null, advice: null, error: "That plan is no longer there." };
  const market = await planMarket(brand.id);
  // Where to show it: Iris's choice from the store's orders, where it ships, competitors' countries and the researched market —
  // until the brand has chosen, or the ad set already exists.
  const advice = p.meta?.adset ? null : await placeAdvice({ id: brand.id, currency: brand.currency ?? null }, market, p.budget / Math.max(1, p.days)).catch((e) => { console.error("place advice", (e as Error).message.slice(0, 160)); return null; });
  const c = countriesIn(country).join(",") || p.meta?.country || advice?.picks.join(",") || countryFor(market, brand.currency);
  const link = await productLink(brand.id, p.c.product);
  // Once the ad set is on Meta, the check is of the next ad to place: Meta is asked whether it would take it, and nothing is made.
  const m = p.meta, next = m?.adset && m.page && p.ads && link && p.image?.startsWith("https://")
    ? (await planAds(p.ads.batchId).catch(() => [])).find((a) => a.status === "approved" && !m.placed?.[a.id]) ?? null : null;
  const ready = await metaReady(brand.id, m?.campaignId ?? null, c, next && m?.adset && m.page && link && p.image
    ? { adsetId: m.adset, pageId: m.page, picture: p.image, urlTags: META_URL_PARAMS, copy: { text: next.text, headline: next.headline || next.hook, link, cta: next.cta } } : null).catch(() => null);
  return { ready, country: c, link, advice };
}

/** The picture of one ad, as a file: from Kaviar's own storage, or from the store's public address. */
async function pictureOf(brandId: string, src: string | null): Promise<Buffer | null> {
  if (!src) return null;
  const own = /^\/api\/assets\/([0-9a-f-]{36})/.exec(src);
  if (own) return (await readAssets(and(eq(schema.brandAssets.id, own[1]), eq(schema.brandAssets.brandId, brandId)), 1))[0]?.data ?? null;
  if (!src.startsWith("https://")) return null;
  const r = await fetch(src, { cache: "no-store" });
  if (!r.ok || !(r.headers.get("content-type") ?? "").startsWith("image/")) return null;
  const buf = Buffer.from(await r.arrayBuffer());
  return buf.length > 0 && buf.length <= 8 * 1024 * 1024 ? buf : null;
}

/**
 * Put a plan on Meta, one piece at a time, so the brand sees each piece land: the campaign (paused, at the plan's daily budget), then
 * one ad set, then each approved ad. Call it again until `done`. What is already there is never made twice — every piece is saved the
 * moment Meta confirms it — so stopping half-way and pressing again carries on from where it stopped.
 * Nothing is spent by this: the campaign stays paused until the brand switches it on.
 */
export async function placeStep(slug: string, key: string, pick?: { page?: string; pixel?: string; country?: string }): Promise<{ done?: boolean; next?: string; placed: number; total: number; error?: string }> {
  await requireMember();
  const { brand, p } = await planOf(slug, key);
  if (!p) return { placed: 0, total: 0, error: "That plan is no longer there." };
  const ads = p.ads ? (await planAds(p.ads.batchId)).filter((a) => a.status === "approved") : [], total = ads.length;
  if (!total) return { placed: 0, total, error: "Approve at least one ad first." };
  const count = (m: { placed?: Record<string, string> }) => ads.filter((a) => m.placed?.[a.id]).length;

  if (!p.meta) {
    if (p.stage !== "ready") return { placed: 0, total, error: "Approve at least one ad first." };
    if (!p.approvedAt) return { placed: 0, total, error: "Approve this campaign’s budget first." };
    const daily = Math.max(1, Math.round((p.budget / p.days) * 100) / 100);
    const r = await createPausedCampaign(brand.id, `${brand.name} · ${p.title}`.slice(0, 180), daily);
    if (!r.ok) return { placed: 0, total, error: said(r.message) };
    await savePlanChoice(brand.id, key, { meta: { campaignId: r.id, account: r.account, at: new Date().toISOString(), daily } });
    fresh(slug);
    return { placed: 0, total, next: "Making the ad set" };
  }
  const m = p.meta;
  if (!m.adset) {
    // One or several countries, as the brand chose them ("US" or "US,CA").
    const country = countriesIn(pick?.country).join(",") || countryFor(await planMarket(brand.id), brand.currency);
    const ready = await metaReady(brand.id, null, country);
    if (!ready) return { placed: 0, total, error: "Meta isn’t connected." };
    const page = ready.pages.find((x) => x.id === pick?.page) ?? ready.pages[0], pixel = ready.pixels.find((x) => x.id === pick?.pixel) ?? ready.pixels[0];
    if (!page) return { placed: 0, total, error: "Kaviar can’t see a Facebook Page on this ad account. Ads are shown as coming from a Page — reconnect Meta in Settings › Integrations and include your Page." };
    if (!pixel) return { placed: 0, total, error: "This ad account has no Meta pixel, so Meta can’t count purchases. Add the Facebook & Instagram app in Shopify, then try again." };
    const r = await makeAdSet(brand.id, { campaignId: m.campaignId, name: `${p.title} · ${countryNames(country) || country}`, pixelId: pixel.id, country });
    if (!r.ok) return { placed: 0, total, error: said(r.message) };
    await savePlanChoice(brand.id, key, { meta: { ...m, adset: r.id, page: page.id, pixel: pixel.id, country } });
    fresh(slug);
    return { placed: 0, total, next: `Placing ad 1 of ${total}` };
  }
  const todo = ads.filter((a) => !m.placed?.[a.id]);
  if (!todo.length) return { done: true, placed: total, total };
  const ad = todo[0], link = await productLink(brand.id, p.c.product);
  if (!link) return { placed: count(m), total, error: "Kaviar doesn’t know this product’s page on your store yet — run a sync in Settings, then try again." };
  if (!m.page) return { placed: count(m), total, error: "No Facebook Page was chosen for this campaign." };
  const picture = await pictureOf(brand.id, ad.image).catch(() => null);
  if (!picture) return { placed: count(m), total, error: `“${ad.hook.slice(0, 50)}” has no picture Kaviar can send to Meta. Give it one in the studio.` };
  // A carousel goes as one: every card's picture, headline and line.
  let cards: { picture: Buffer; headline: string; text: string }[] | undefined;
  if (ad.format === "carousel" && ad.cards?.length) {
    const pics = await Promise.all(ad.cards.map((c) => (c.image ? pictureOf(brand.id, c.image).catch(() => null) : Promise.resolve(null))));
    if (pics.some((x) => !x)) return { placed: count(m), total, error: `A card of “${ad.hook.slice(0, 50)}” has no picture yet — draw it again in Create ads.` };
    cards = ad.cards.map((c, k) => ({ picture: pics[k]!, headline: c.headline || ad.headline, text: c.text }));
  }
  // A video goes by a link Meta can fetch; its first frame is its cover.
  let video: string | null = null;
  if (ad.format === "video") {
    video = ad.video ? await publicPicture(brand.id, ad.video).catch(() => null) : null;
    if (!video) return { placed: count(m), total, error: `“${ad.hook.slice(0, 50)}” has no finished video yet — make it again in Create ads.` };
  }
  const r = await makeAd(brand.id, { adsetId: m.adset, pageId: m.page, name: ad.hook.slice(0, 90), picture, urlTags: META_URL_PARAMS, copy: { text: ad.text, headline: ad.headline || ad.hook, link, cta: ad.cta }, ...(cards ? { cards } : {}), ...(video ? { video } : {}) });
  if (!r.ok) return { placed: count(m), total, error: said(r.message) };
  const placed = { ...(m.placed ?? {}), [ad.id]: r.id };
  await savePlanChoice(brand.id, key, { meta: { ...m, placed } });
  fresh(slug);
  const n = count({ placed });
  return n >= total ? { done: true, placed: n, total } : { placed: n, total, next: `Placing ad ${n + 1} of ${total}` };
}

/**
 * Put the approved ads' pictures in the ad account's media library on Meta, without making any ad. Used when Meta refuses the ad itself,
 * so the ads can be finished by hand in Ads Manager from the set-up sheet.
 */
export async function sendPictures(slug: string, key: string): Promise<{ sent: number; total: number; error?: string }> {
  await requireMember();
  const { brand, p } = await planOf(slug, key);
  if (!p?.ads) return { sent: 0, total: 0, error: "This campaign has no ads yet." };
  const ads = (await planAds(p.ads.batchId)).filter((a) => a.status === "approved" && !p.meta?.placed?.[a.id]);
  let sent = 0, error: string | undefined;
  for (const [i, ad] of ads.entries()) {
    // A carousel's every card goes to the library, named in order, so the carousel can be built by hand.
    const shots = ad.format === "carousel" && ad.cards?.length ? ad.cards.map((c, k) => ({ src: c.image, name: `Kaviar ${i + 1} · card ${k + 1} · ${c.headline}` })) : [{ src: ad.image, name: `Kaviar ${i + 1} · ${ad.headline || ad.hook}` }];
    let ok = true;
    for (const x of shots) {
      const picture = x.src ? await pictureOf(brand.id, x.src).catch(() => null) : null;
      if (!picture) { error = `“${ad.hook.slice(0, 50)}” has no picture Kaviar can send.`; ok = false; continue; }
      const r = await sendPicture(brand.id, { name: `${x.name}.png`, picture });
      if (!r.ok) { error = said(r.message); ok = false; }
    }
    if (ok) sent++;
  }
  return { sent, total: ads.length, ...(error ? { error } : {}) };
}

/** Switch the plan's campaign on — for the plan's number of days, after which Meta stops it by itself — or pause it. This is the step that spends money. */
export async function switchPlan(slug: string, key: string, on: boolean): Promise<{ error?: string }> {
  await requireMember();
  const { brand, p } = await planOf(slug, key);
  const m = p?.meta;
  if (!p || !m) return { error: "This plan has no campaign on Meta yet." };
  if (on && (!m.adset || !Object.keys(m.placed ?? {}).length)) return { error: "Its ads aren’t on Meta yet." };
  const r = await switchCampaign(brand.id, { campaignId: m.campaignId, adsetId: m.adset, on, days: p.days });
  if (!r.ok) return { error: said(r.message) };
  await savePlanChoice(brand.id, key, { meta: { ...m, onAt: on ? new Date().toISOString() : undefined, until: on ? r.until : null } });
  fresh(slug);
  return {};
}

/**
 * Change the budget or length of a plan whose campaign is already on Meta. The campaign's daily budget is changed there first; the plan
 * is only updated once Meta confirms it. If it is running to an end date, that date moves with the new length.
 */
export async function changeBudgetOnMeta(slug: string, key: string, budget: number, days: number): Promise<{ error?: string }> {
  await requireMember();
  const { brand, p } = await planOf(slug, key), m = p?.meta;
  if (!p || !m) return { error: "This plan has no campaign on Meta." };
  if (!(budget >= 50) || !(days >= 3)) return { error: "Set a budget of at least 50 over at least 3 days." };
  const daily = Math.max(1, Math.round((budget / days) * 100) / 100);
  const until = m.onAt ? new Date(Date.parse(m.onAt) + days * 86_400_000).toISOString() : null;
  if (until && Date.parse(until) < Date.now() + 3_600_000) return { error: "That length has already passed for this campaign — pick a longer one, or pause it." };
  const r = await setCampaignBudget(brand.id, { campaignId: m.campaignId, daily, adsetId: m.adset, until });
  if (!r.ok) return { error: said(r.message) };
  await savePlanChoice(brand.id, key, { budget, days, meta: { ...m, daily, ...(until ? { until } : {}) } });
  fresh(slug);
  return {};
}

/** A campaign of the brand's own: what to sell, to whom, for how much. Starting it approves it. */
export async function createOwnPlan(slug: string, v: { name: string; product: string; audience: string; budget: number; days: number; ads?: "meta" | "amazon" | "tiktok" | null }): Promise<{ key?: string; error?: string }> {
  const me = await requireMember();
  const brand = await getBrand(slug);
  const plans = await getPlans({ id: brand.id, currency: brand.currency ?? null, timezone: brand.timezone });
  const product = plans.options.products.find((x) => x.title === v.product), who = plans.options.audiences.find((x) => x.key === v.audience);
  if (!product) return { error: "Pick a product." };
  if (!who) return { error: "Pick who should see it." };
  if (!(v.budget >= 50)) return { error: "Set a budget of at least 50." };
  const ads = v.ads === "meta" || v.ads === "amazon" || v.ads === "tiktok" ? v.ads : undefined;
  if (ads) {
    const conns = await getConnections(brand.id);
    const live = (status?: string) => status === "connected" || status === "sample";
    const ok = (ads === "meta" && live(conns.meta?.status)) || (ads === "amazon" && live(conns.amazonAds?.status));
    if (!ok) return { error: "Connect that ad account first." };
  }
  const name = v.name.trim().slice(0, 80) || `${product.title} · ${who.label.split(" · ")[0]}`;
  const key = await addOwnPlan(brand.id, { name, product: product.title, who: who.label.split(" · ")[0], kind: who.kind, audience: who.size, by: me.name, ...(ads ? { ads } : {}) }, v.budget, v.days);
  fresh(slug);
  return { key };
}
export async function deleteOwnPlan(slug: string, key: string): Promise<void> {
  await requireMember();
  if (!key.startsWith("own:")) return;
  await removeOwnPlan((await getBrand(slug)).id, key);
  fresh(slug);
}

/**
 * Delete a campaign from the Campaigns table: on Meta first when it is there (only once it's switched off — Meta keeps its results in
 * Ads Manager), then in Kaviar with its ads. Nothing is removed in Kaviar if Meta refuses.
 */
export async function deletePlan(slug: string, key: string): Promise<{ error?: string }> {
  await requireMember();
  const { brand, p } = await planOf(slug, key);
  if (!p) return { error: "That campaign is no longer there." };
  if (p.meta?.campaignId) {
    const r = await deleteCampaign(brand.id, p.meta.campaignId);
    if (!r.ok) return { error: said(r.message) };
  }
  await dropPlan(brand.id, p);
  fresh(slug);
  return {};
}

// ---------------------------------------------------------------- what the brand gives Remy to work from
const MAX_REF = 4 * 1024 * 1024; // a request can't carry more than 4.5 MB

/** A reference picture for one plan: the brand's own photo, a look it likes. Kept with the plan and with Brand assets. */
export async function addReference(slug: string, key: string, form: FormData): Promise<{ id?: string; error?: string }> {
  const me = await requireMember();
  const brand = await getBrand(slug), f = form.get("file");
  if (!(f instanceof File) || !f.size) return { error: "Pick a picture." };
  if (!/^image\/(png|jpeg|webp)$/.test(f.type)) return { error: `${f.name} isn’t a PNG, JPG or WebP picture.` };
  if (f.size > MAX_REF) return { error: `${f.name} is over 4 MB.` };
  const b = await planBrief(brand.id, key);
  if (b.refs.length >= 8) return { error: "Eight references at most — remove one first." };
  const buf = Buffer.from(await f.arrayBuffer());
  const [row] = await saveAsset({ brandId: brand.id, kind: "imagery", name: f.name.slice(0, 120), mime: f.type, size: f.size, data: buf, meta: { ...dims(buf), plan: key, ref: true }, createdBy: me.id });
  await savePlanChoice(brand.id, key, { brief: { ...b, refs: [...b.refs, row.id] } });
  fresh(slug);
  return { id: row.id };
}
export async function removeReference(slug: string, key: string, id: string): Promise<void> {
  await requireMember();
  const brand = await getBrand(slug), b = await planBrief(brand.id, key);
  if (!b.refs.includes(id)) return;
  await savePlanChoice(brand.id, key, { brief: { ...b, refs: b.refs.filter((x) => x !== id) } });
  // The file goes too, unless an ad is already using it.
  await deleteAssets(and(eq(schema.brandAssets.id, id), eq(schema.brandAssets.brandId, brand.id), sql`${schema.brandAssets.meta}->>'ref' = 'true'`, sql`not exists (select 1 from ads a where a.image_url = '/api/assets/' || ${id})`));
  fresh(slug);
}
/** The brand's own words for the campaign, and whether new pictures should be shot in the references' style. */
export async function saveBrief(slug: string, key: string, note: string, shoot: boolean): Promise<void> {
  await requireMember();
  const brand = await getBrand(slug), b = await planBrief(brand.id, key);
  await savePlanChoice(brand.id, key, { brief: { ...b, note: note.trim().slice(0, 600), shoot } });
  fresh(slug);
}

/**
 * What the New campaign chat brought in, picked for the campaign's ads in one save: competitor ads to build on, what customers say, and
 * the pictures sent in the chat — so the ads pipeline opens wired. Anything can still be changed there.
 */
export async function prefillMix(slug: string, key: string, v: { rivals: string[]; reviews: Quote[]; pictures: string[]; format?: AdKind | null; character?: string | null }): Promise<void> {
  await requireMember();
  const brand = await getBrand(slug);
  const rivals = v.rivals.filter((x) => typeof x === "string" && /^[\w:.-]{1,120}$/.test(x)).slice(0, 4);
  const reviews: Quote[] = v.reviews.filter((q) => q && typeof q.text === "string").slice(0, 4).map((q) => ({ text: q.text.slice(0, 400), source: String(q.source ?? "").slice(0, 80), url: typeof q.url === "string" ? q.url.slice(0, 400) : null, stars: typeof q.stars === "number" ? q.stars : null, quotable: Boolean(q.quotable), ...(q.kind ? { kind: q.kind } : {}) }));
  const pictures = v.pictures.filter((x) => /^[0-9a-f-]{36}$/i.test(x)).slice(0, 3);
  const format = v.format === "static" || v.format === "carousel" || v.format === "video" ? v.format : null;
  // A character the brand has, or "none" (the chat was told: no person in the videos).
  const character = v.character === "none" || (typeof v.character === "string" && /^[0-9a-f-]{36}$/i.test(v.character)) ? v.character : null;
  if (!rivals.length && !reviews.length && !pictures.length && !format && !character) return;
  const mix = (await read<SavedPlans>(brand.id, "plans"))?.plans?.[key]?.mix;
  await savePlanChoice(brand.id, key, { mix: { ...mix, rivals: rivals.length ? rivals : mix?.rivals ?? [], reviews: reviews.length ? reviews : mix?.reviews ?? [], pictures: pictures.length ? pictures : mix?.pictures ?? [], format: format ?? mix?.format ?? null, character: character ?? mix?.character ?? null } });
}

// ---------------------------------------------------------------- the studio: "make ads for this"
export type StudioPlan = { key: string; title: string; product: string; image: string | null; onMeta: boolean; approved: boolean; budget: number; days: number };
export type StudioAds = { plan: StudioPlan; ads: Awaited<ReturnType<typeof planAds>>; brief: Awaited<ReturnType<typeof briefView>>; batchId: string | null; placed: Record<string, string> };
/**
 * Where ads asked for in the studio belong. Every ad belongs to a campaign, so Kaviar finds it: the campaign named, or the one this
 * product already has. With several, Remy asks which — the occasion changes what the ads say. With none, a campaign of the brand's own
 * is started for the product, not approved: the brand asked for ads, not for spend, and its budget gets its yes on its own page.
 */
export async function studioTarget(slug: string, v: { plan?: string; product?: string; fresh?: boolean }): Promise<{ key: string; title: string; product: string; started?: boolean } | { ask: { key: string; title: string; sub: string }[]; product: string } | { error: string }> {
  const me = await requireMember();
  const brand = await getBrand(slug);
  const plans = await getPlans({ id: brand.id, currency: brand.currency ?? null, timezone: brand.timezone });
  const named = v.plan ? plans.list.find((x) => x.key === v.plan) : undefined;
  if (named && !named.meta && !v.fresh) return { key: named.key, title: named.title, product: named.c.product };
  const product = plans.options.products.find((x) => x.title === (v.product ?? named?.c.product));
  if (!product) return { error: "Pick a product first — type @." };
  const open = plans.list.filter((x) => x.c.product === product.title && !x.meta);
  if (!v.fresh && open.length === 1) return { key: open[0].key, title: open[0].title, product: product.title };
  if (!v.fresh && open.length > 1) return { product: product.title, ask: open.slice(0, 4).map((x) => ({ key: x.key, title: x.title,
    sub: [x.reason === "own" ? "Your campaign" : x.reason === "holiday" ? "Holiday" : x.reason === "lapsed" ? "Buyers gone quiet" : x.reason === "overstock" ? "Stock sitting" : "New buyers", x.when, x.ads ? `${x.ads.review + x.ads.approved} ads already` : null].filter(Boolean).join(" · ") })) };
  const key = await addOwnPlan(brand.id, { name: product.title.slice(0, 80), product: product.title, who: "New people", kind: "cold", audience: null, by: me.name }, plans.minBudget, 14, false);
  fresh(slug);
  return { key, title: product.title, product: product.title, started: true };
}
/** One campaign's ads and what Remy works from, for the studio's thread. */
export async function studioAds(slug: string, key: string): Promise<StudioAds | null> {
  await requireMember();
  const brand = await getBrand(slug);
  const p = (await getPlans({ id: brand.id, currency: brand.currency ?? null, timezone: brand.timezone })).list.find((x) => x.key === key);
  if (!p) return null;
  const [ads, brief] = await Promise.all([p.ads ? planAds(p.ads.batchId).catch(() => []) : Promise.resolve([]), briefView(brand.id, key)]);
  return { plan: { key: p.key, title: p.title, product: p.c.product, image: p.image, onMeta: Boolean(p.meta), approved: Boolean(p.approvedAt), budget: p.budget, days: p.days }, ads, brief, batchId: p.ads?.batchId ?? null, placed: p.meta?.placed ?? {} };
}

// ---------------------------------------------------------------- create ads: competitor ads × customer words × the brand's pictures
/**
 * Remy writes one ad per pairing the brand picked (competitor ad × review), then Iris and Remy art-direct each picture on its competitor
 * ad's layout. Returns the creative plan and, for each ad, which concept it is and the brand picture its look comes from — the screen then
 * has every picture drawn at once through /api/campaign-ads (one request an ad, side by side), so no single request runs long.
 */
export async function mixAds(slug: string, key: string, input: { rivals: string[]; reviews: (string | Quote)[]; pictures: string[]; note: string; count: number; formats?: string[]; character?: string | null; signal?: DataSignal | null }): Promise<{ error?: string; plan?: AdPlan; items?: { i: number; adId: string; ref: string | null; card: number | null; video?: boolean }[] }> {
  const me = await requireMember();
  if (!aiReady()) return { error: "Remy needs the Claude API key." };
  const { brand, p } = await planOf(slug, key);
  if (!p) return { error: "That campaign is no longer there." };
  if (!p.image?.startsWith("https://")) return { error: "This product has no photo on Shopify — add one there first." };
  const have = await mixInputs(brand.id, p.c.product, key);
  const rivals = input.rivals.map((id) => have.rivals.find((r) => r.id === id)).filter((r): r is NonNullable<typeof r> => Boolean(r)).slice(0, 4);
  // A pasted review is the brand's own to quote; a found one keeps where it came from (and whether it may be quoted).
  const reviews: Quote[] = (Array.isArray(input.reviews) ? input.reviews : []).map((v) => (typeof v === "string" ? { text: v, source: "Pasted", quotable: true } : { text: String(v?.text ?? ""), source: String(v?.source ?? "The web").slice(0, 60), url: typeof v?.url === "string" ? v.url.slice(0, 400) : null, quotable: v?.quotable === true && v?.kind !== "need", ...(v?.kind === "need" ? { kind: "need" as const } : {}) }))
    .map((q) => ({ ...q, text: q.text.replace(/\s+/g, " ").trim().slice(0, 400) })).filter((q) => q.text.length >= 8).slice(0, 4);
  const pictures = await pictureAssets(brand.id, me.id, (Array.isArray(input.pictures) ? input.pictures : []).filter((k) => have.pictures.some((x) => x.key === k)).slice(0, 3));
  const note = String(input.note ?? "").trim().slice(0, 600), count = Math.min(6, Math.max(1, Math.round(Number(input.count) || 3)));
  const b = await planBrief(brand.id, key);
  if (note !== b.note) await savePlanChoice(brand.id, key, { brief: { ...b, note } });
  const formats = (Array.isArray(input.formats) ? input.formats : []).slice(0, 6).map((f) => (f === "carousel" ? "carousel" as const : f === "video" ? "video" as const : "static" as const));
  // A person in every picture (a character sheet of this brand's) and the number the ads aim at — both optional.
  const ch = typeof input.character === "string" && /^[0-9a-f-]{36}$/i.test(input.character)
    ? (await db.select({ id: schema.brandAssets.id, name: schema.brandAssets.name, meta: schema.brandAssets.meta }).from(schema.brandAssets).where(and(eq(schema.brandAssets.id, input.character), eq(schema.brandAssets.brandId, brand.id), eq(schema.brandAssets.kind, "character"))))[0] : undefined;
  const person = ch ? { id: ch.id, name: ch.name.slice(0, 40), description: String((ch.meta as { character?: { description?: string } } | null)?.character?.description ?? "").slice(0, 400) } : null;
  const sg = input.signal && typeof input.signal === "object" && typeof input.signal.data === "string" ? input.signal : null;
  const signal: DataSignal | null = sg ? { key: String(sg.key ?? "").slice(0, 60), data: sg.data.slice(0, 160), value: typeof sg.value === "string" ? sg.value.slice(0, 120) : null,
    evidence: (Array.isArray(sg.evidence) ? sg.evidence : []).slice(0, 4).filter((e): e is [string, string] => Array.isArray(e) && e.length === 2).map(([k, v]) => [String(k).slice(0, 60), String(v).slice(0, 120)] as [string, string]) } : null;
  const w = await writeMix(brand.id, me.id, p, { rivals, reviews, pictures, note, count, formats, person, signal });
  if ("error" in w) return { error: w.error };
  const plan = await planCreative(brand.id, { product: p.c.product, imageUrl: p.image, n: w.adIds.length, forBatch: w.batchId, adIds: w.adIds, templateFor: w.templateFor, directionFor: w.directionFor, person: Boolean(person) });
  // A carousel ad becomes one picture per card: each card a concept of its own, on the ad's art direction with the card's words and picture.
  // A video ad becomes one frame per beat, drawn without words, each moving for four seconds once drawn.
  const items: { i: number; adId: string; ref: string | null; card: number | null; video?: boolean }[] = [];
  w.adIds.forEach((adId, n) => {
    const at = plan.concepts.findIndex((c) => c.adId === adId), i = at >= 0 ? at : n, cards = w.cardsFor[n], base = plan.concepts[i];
    if (!cards?.length || !base) { items.push({ i, adId, ref: w.templateFor[n] ? null : w.refs[n], card: null }); return; }
    cards.forEach((cd, k) => {
      const concept = { ...base, adId, headline: cd.headline, sub: cd.text, message: cd.headline, callouts: k === 0 ? base.callouts : [],
        scene: cd.scene ? `${cd.scene}. Same set, materials and palette as the ${cd.frame ? "video's other beats" : "carousel's other cards"}: ${base.scene}`.slice(0, 700) : base.scene,
        template: cd.frame ? null : cd.template ?? base.template ?? null, card: k, cards: cards.length, ...(cd.frame ? { frame: true, motion: cd.motion ?? cd.text } : {}) };
      if (k === 0) plan.concepts[i] = concept; else plan.concepts.push(concept);
      items.push({ i: k === 0 ? i : plan.concepts.length - 1, adId, ref: concept.template ? null : w.refs[n], card: k, ...(cd.frame ? { video: true } : {}) });
    });
  });
  fresh(slug);
  return { plan, items };
}

/** A competitor's ad the brand saw somewhere (a screenshot), added to pick from. Kept in Brand assets as a competitor picture. */
export async function addRivalShot(slug: string, form: FormData): Promise<{ id?: string; error?: string }> {
  const me = await requireMember();
  const brand = await getBrand(slug), f = form.get("file"), who = String(form.get("competitor") ?? "").trim().slice(0, 60);
  if (!(f instanceof File) || !f.size) return { error: "Pick a picture." };
  if (!/^image\/(png|jpeg|webp)$/.test(f.type)) return { error: `${f.name} isn’t a PNG, JPG or WebP picture.` };
  if (f.size > MAX_REF) return { error: `${f.name} is over 4 MB.` };
  const buf = Buffer.from(await f.arrayBuffer());
  const [row] = await saveAsset({ brandId: brand.id, kind: "competitor", name: `${who || "Competitor"} · ad`.slice(0, 80), mime: f.type, size: f.size, data: buf, meta: { ...dims(buf), competitor: who || "Added by you", from: "campaign" }, createdBy: me.id });
  return { id: `asset:${row.id}` };
}

// ---------------------------------------------------------------- Creatomate: an ad in every shape, and the brand's final touch
async function adOf(slug: string, key: string, adId: string) {
  const { brand, p } = await planOf(slug, key);
  if (!p?.ads || !/^[0-9a-f-]{36}$/i.test(adId)) return { brand, p, ad: null };
  const ad = (await planAds(p.ads.batchId).catch(() => [])).find((a) => a.id === adId) ?? null;
  return { brand, p, ad };
}
/** A finished render, kept in Brand assets with the ad it belongs to. Asking twice for the same render keeps it once. */
async function keepRender(brandId: string, memberId: string, r: CtRender, name: string, meta: Record<string, unknown>): Promise<{ id?: string; error?: string }> {
  const A = schema.brandAssets;
  const [had] = await db.select({ id: A.id }).from(A).where(and(eq(A.brandId, brandId), sql`${A.meta}->>'render' = ${r.id}`)).limit(1);
  if (had) return { id: had.id };
  if (!r.url) return { error: "Creatomate gave no file." };
  const res = await fetch(r.url, { cache: "no-store" });
  if (!res.ok) return { error: "The file didn’t download from Creatomate." };
  const data = Buffer.from(await res.arrayBuffer()), mime = res.headers.get("content-type")?.split(";")[0] || (r.url.endsWith(".mp4") ? "video/mp4" : "image/jpeg");
  const [row] = await saveAsset({ brandId, kind: mime.startsWith("video/") ? "video" : "imagery", name: name.slice(0, 120), mime, size: data.byteLength, data,
    meta: { ...meta, render: r.id, engine: "Creatomate", ...(r.width ? { width: r.width, height: r.height } : {}), ...(r.duration ? { seconds: Math.round(r.duration) } : {}) } as never, createdBy: memberId });
  return { id: row.id };
}

/** Start the ad's Story, square and video versions (the ones it doesn't have yet). The screen asks for each with `variantStatus`. */
export async function startVariants(slug: string, key: string, adId: string, which: Variant[]): Promise<{ started?: { variant: Variant; id: string }[]; error?: string }> {
  await requireMember();
  if (!ctReady()) return { error: "Creatomate isn’t connected — add its API key in Vercel." };
  const { brand, p, ad } = await adOf(slug, key, adId);
  if (!p || !ad) return { error: "That ad is no longer in this campaign." };
  const picture = await publicPicture(brand.id, ad.image);
  if (!picture) return { error: "This ad has no picture yet." };
  const id = await getIdentity(brand.id).catch(() => null);
  const look = { picture, ...lookOf(id?.colors ?? []), brand: brand.name, cta: ad.cta || "Shop now" };
  const started: { variant: Variant; id: string }[] = [];
  for (const v of which.filter((x) => VARIANT_KEYS.includes(x)).slice(0, 3)) {
    const r = await ctRender(variantScript(v, look), { ad: adId, variant: v });
    if (r.error || !r.render) return { started, error: r.error };
    started.push({ variant: v, id: r.render.id });
  }
  return { started };
}
export async function variantStatus(slug: string, key: string, adId: string, variant: Variant, renderId: string): Promise<{ state: "working" | "done" | "failed"; id?: string; error?: string }> {
  const me = await requireMember();
  const { brand, p, ad } = await adOf(slug, key, adId);
  if (!p || !ad) return { state: "failed", error: "That ad is no longer in this campaign." };
  const r = await ctGet(renderId);
  if ("error" in r) return { state: "failed", error: r.error };
  if (r.status === "failed") return { state: "failed", error: r.error_message ?? "Creatomate couldn’t render it." };
  if (r.status !== "succeeded") return { state: "working" };
  const kept = await keepRender(brand.id, me.id, r, `${ad.headline || ad.hook} · ${VARIANTS[variant].name}`, { ad: adId, plan: key, variant });
  if (kept.error) return { state: "failed", error: kept.error };
  fresh(slug);
  return { state: "done", id: kept.id };
}

/** The editor's starting point for one ad: its picture on a 4:5 canvas, and the token that lets the browser show it. */
export async function editorSource(slug: string, key: string, adId: string): Promise<{ source?: Record<string, unknown>; token?: string; error?: string }> {
  await requireMember();
  const token = ctToken();
  if (!ctReady() || !token) return { error: "Creatomate’s editor needs its public token in Vercel (Project Settings in Creatomate)." };
  const { brand, p, ad } = await adOf(slug, key, adId);
  if (!p || !ad) return { error: "That ad is no longer in this campaign." };
  if (p.meta?.placed?.[adId]) return { error: "This ad is already on Meta — its picture can’t change there. Make a new ad instead." };
  // An ad taken apart opens as its layers — the clean picture and each piece of type; one that isn't opens as its single picture.
  const [row] = await db.select({ design: schema.ads.design }).from(schema.ads).where(and(eq(schema.ads.id, adId), eq(schema.ads.brandId, brand.id)));
  const d = row?.design;
  // What the brand last saved in this editor: its pictures re-linked for the hour.
  if (d?.script && Array.isArray(d.script.elements)) {
    const els = await Promise.all((d.script.elements as Record<string, unknown>[]).map(async (el) => {
      const m = typeof el.source === "string" ? /^asset:([0-9a-f-]{36})$/.exec(el.source) : null;
      return m ? { ...el, source: await publicPicture(brand.id, `/api/assets/${m[1]}`) } : el;
    }));
    if (els.every((el) => el.type !== "image" || el.source)) return { source: { ...d.script, elements: els }, token };
  }
  if (d?.image && d.layers?.length && d.split === 2) {
    const plate = await publicPicture(brand.id, d.image);
    if (plate) return { source: designScript(plate, d.layers), token };
  }
  const picture = await publicPicture(brand.id, ad.image);
  if (!picture) return { error: "This ad has no picture yet." };
  return { source: editScript(picture), token };
}
/** Take a finished ad apart into its picture and its pieces of type, so each can be edited. */
export async function makeEditable(slug: string, key: string, adId: string): Promise<{ ok?: true; error?: string }> {
  const me = await requireMember();
  const { brand, p, ad } = await adOf(slug, key, adId);
  if (!p || !ad) return { error: "That ad is no longer in this campaign." };
  if (p.meta?.placed?.[adId]) return { error: "This ad is already on Meta — make a new one to change it." };
  const r = await splitAd(brand.id, me.id, adId, key);
  if (r.error) return { error: r.error };
  fresh(slug);
  return { ok: true };
}
/** Render what the brand made in the editor; `editStatus` puts it on the ad when it is ready. */
export async function saveEdit(slug: string, key: string, adId: string, source: unknown): Promise<{ id?: string; error?: string }> {
  await requireMember();
  const { p, ad } = await adOf(slug, key, adId);
  if (!p || !ad) return { error: "That ad is no longer in this campaign." };
  const s = cleanEdit(source);
  if (!s) return { error: "Nothing to save." };
  const r = await ctRender(s, { ad: adId, edit: true });
  if (!r.render) return { error: r.error };
  // Kept to reopen as layers: the bottom picture written as the asset it came from (its link only lasts an hour).
  const [row] = await db.select({ design: schema.ads.design, image: schema.ads.imageUrl }).from(schema.ads).where(eq(schema.ads.id, adId));
  const base = /^\/api\/assets\/([0-9a-f-]{36})/.exec(row?.design?.image ?? row?.image ?? "")?.[1];
  const keep = { ...s, elements: (s.elements as Record<string, unknown>[]).map((el) => (el.type === "image" && el.name === "Picture" && base ? { ...el, source: `asset:${base}` } : el)) };
  await write((await getBrand(slug)).id, `edit:${r.render.id}`, { script: keep });
  return { id: r.render.id };
}
export async function editStatus(slug: string, key: string, adId: string, renderId: string): Promise<{ state: "working" | "done" | "failed"; image?: string; error?: string }> {
  const me = await requireMember();
  const { brand, p, ad } = await adOf(slug, key, adId);
  if (!p || !ad) return { state: "failed", error: "That ad is no longer in this campaign." };
  const r = await ctGet(renderId);
  if ("error" in r) return { state: "failed", error: r.error };
  if (r.status === "failed") return { state: "failed", error: r.error_message ?? "Creatomate couldn’t render it." };
  if (r.status !== "succeeded") return { state: "working" };
  const kept = await keepRender(brand.id, me.id, r, `${ad.headline || ad.hook} · edited`, { ad: adId, plan: key, finished: true, edit: "creatomate", product: p.c.product });
  if (!kept.id) return { state: "failed", error: kept.error };
  if (p.meta?.placed?.[adId]) return { state: "failed", error: "This ad went on Meta meanwhile — the edit is kept in Brand assets." };
  // The edited picture becomes the ad's picture; its Otto score was for the old one, so it goes back to waiting for a yes.
  const saved = await read<{ script?: Record<string, unknown> }>(brand.id, `edit:${renderId}`).catch(() => null);
  const [was] = await db.select({ design: schema.ads.design }).from(schema.ads).where(eq(schema.ads.id, adId));
  const design = saved?.script ? { ...(was?.design ?? { image: null, overlay: 0, layers: [] }), card: null, script: saved.script } : null;
  await db.update(schema.ads).set({ imageUrl: `/api/assets/${kept.id}`, design, status: "review", updatedAt: new Date() }).where(and(eq(schema.ads.id, adId), eq(schema.ads.brandId, brand.id)));
  fresh(slug);
  return { state: "done", image: `/api/assets/${kept.id}` };
}

/** A picture the brand uploads for the look of its ads, kept in Brand assets. */
export async function uploadPicture(slug: string, form: FormData): Promise<{ key?: string; error?: string }> {
  const me = await requireMember();
  const brand = await getBrand(slug), f = form.get("file");
  if (!(f instanceof File) || !f.size) return { error: "Pick a picture." };
  if (!/^image\/(png|jpeg|webp)$/.test(f.type)) return { error: `${f.name} isn’t a PNG, JPG or WebP picture.` };
  if (f.size > MAX_REF) return { error: `${f.name} is over 4 MB.` };
  const buf = Buffer.from(await f.arrayBuffer());
  const [row] = await saveAsset({ brandId: brand.id, kind: "imagery", name: f.name.slice(0, 120), mime: f.type, size: f.size, data: buf, meta: { ...dims(buf), ref: true }, createdBy: me.id });
  return { key: row.id };
}

/** Customers' words for this campaign's product: from the brand's own product pages, and from the public web. */
export async function findReviewsFor(slug: string, key: string): Promise<{ store: Quote[]; web: Quote[]; app: string | null; trustpilot: { ready: boolean; found: boolean; reviews: number | null; score: number | null } | null; error?: string }> {
  await requireMember();
  const { brand, p } = await planOf(slug, key);
  if (!p) return { store: [], web: [], app: null, trustpilot: null, error: "That campaign is no longer there." };
  const r = await findReviews(brand.id, p.c.product).catch((e: Error) => ({ store: [], web: [], app: null, host: null, trustpilot: null, error: e.message }));
  return { store: r.store, web: r.web, app: r.app, trustpilot: r.trustpilot };
}
/** What competitors' buyers praise, complain about and want — needs for this campaign's ads to answer. */
export async function learnFromCompetitors(slug: string, key: string, names: string[]): Promise<{ needs: Quote[]; error?: string }> {
  await requireMember();
  const { brand, p } = await planOf(slug, key);
  if (!p) return { needs: [], error: "That campaign is no longer there." };
  const needs = await competitorNeeds(brand.id, (Array.isArray(names) ? names : []).map((n) => String(n).slice(0, 60)), p.c.product).catch(() => []);
  return needs.length ? { needs } : { needs, error: "Nothing came back about their buyers — try other competitors." };
}
