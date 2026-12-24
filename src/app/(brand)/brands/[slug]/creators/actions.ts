"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireTeam } from "@/lib/auth";
import { getBrand } from "@/lib/queries/brands";
import { addBoard, createBrief, deleteBrief, getBrief, moveAd, remind, removeAd, removeBoard, reviewUpload, saveAd, sendBrief, setShipping, updateBrief, type Sent } from "@/lib/creators/data";
import { copyAsAd, publishUgcAd, removeUgcAd } from "@/lib/creators/ugc";
import { addInfluencer, assignableCampaigns, assignBrief, createKayCampaign, creatorIdsOnCampaign, deleteKayCampaign, launchKayCampaign, placeOnCampaign, saveKaySetup, setAgent, startKayCampaign, type AssignableCampaign } from "@/lib/creators/kay";
import { openRegisteredSends, saveCampaignAgreements } from "@/lib/creators/agreements";
import { queueCampaignReply } from "@/lib/mail/campaign";
import { approveDraft, decideApplicant, discardDraft, markDelivered, markPaid, readDraft, savePostUrl, saveTracking } from "@/lib/creators/workflow";
import { GATE, launchGate, tickGate, type GateRow } from "@/lib/creators/gate";
import { confirmCampaignBrief, listCampaign, saveCampaignBrief, type OfferKind } from "@/lib/creators/form";
import { writeBrief } from "@/lib/creators/brief";
import { resetLogin } from "@/lib/creators/roster";
import { browsePool, creatorDetail, enlist, poolChoices } from "@/lib/creators/pool";
import { CARRIERS, type CampaignAgreement, type RefAd } from "@/lib/creators/types";
import { discoverMore, type More } from "@/lib/creators/discover";
import { thLatest } from "@/lib/research/tikhub";
import { refreshPosts } from "@/lib/creators/performance";
import type { PostSnapshot } from "@/lib/tikhub/read-post";

const fresh = (slug: string) => revalidatePath(`/brands/${slug}/creators`, "layout");
async function ctx(slug: string) { const me = await requireTeam(); return { me, brand: await getBrand(slug) }; }

const url = z.string().url().startsWith("https://").max(2000).nullable();
const Ad = z.object({
  id: z.string().min(1).max(120), fid: z.string().max(120).nullish(), brand: z.string().max(120), text: z.string().max(1200), headline: z.string().max(300).nullable(), cta: z.string().max(60).nullable(),
  format: z.enum(["image", "video", "carousel", "other"]), image: url, video: url, transcript: z.string().max(3200).nullable(), days: z.number().nullable(), live: z.boolean(),
  platforms: z.array(z.string().max(30)).max(8), link: url, kinds: z.array(z.string().max(40)).max(6), hook: z.string().max(200).nullable(), source: z.enum(["live", "library", "sample", "tiktok"]), stats: z.object({ views: z.number().nonnegative().nullable(), likes: z.number().nonnegative().nullable(), posted: z.string().max(40).nullish() }).nullish(), tone: z.string().regex(/^#[0-9A-Fa-f]{6}$/).optional(),
  read: z.object({ emotions: z.array(z.string().max(30)).max(5), persona: z.string().max(60).nullable(), targeting: z.string().max(240).nullable(), category: z.string().max(80).nullable(), niches: z.array(z.string().max(40)).max(5), productAt: z.number().min(0).max(3600).nullable(), seconds: z.number().min(0).max(3600).nullable() }).nullish(),
});

const MoreIn = z.object({
  f: z.object({ q: z.string().max(80), format: z.enum(["video", "image", "carousel"]).nullable(), platform: z.string().max(30).nullable(), minDays: z.number().int().min(0).max(3650).nullable(), source: z.enum(["", "library", "tt"]), lang: z.enum(["en"]).nullable(), script: z.enum(["yes", "no"]).nullable() }),
  more: z.object({
    lib: z.union([z.object({ kind: z.literal("search"), cursor: z.string().min(1).max(400), q: z.string().max(40).optional() }), z.object({ kind: z.literal("rivals"), page: z.number().int().min(1).max(8) })]).optional(),
    ttv: z.array(z.object({ offset: z.number().int().min(0).max(200), q: z.string().min(1).max(80) })).max(3).optional(),
  }),
});
/** Discover › Show more: the next ads for the same search or the same competitors. */
export async function moreAdsAction(slug: string, f: { q: string; format: string; platform: string; days: string; source: string; lang?: string; script?: string }, more: NonNullable<More>): Promise<{ ads: RefAd[]; more: More; credits: number | null } | { error: string }> {
  const { brand } = await ctx(slug);
  const p = MoreIn.safeParse({ f: { q: f.q.trim(), format: f.format || null, platform: f.platform || null, minDays: Number(f.days) || null, source: f.source ?? "", lang: f.lang === "en" ? "en" : null, script: f.script === "yes" || f.script === "no" ? f.script : null }, more });
  if (!p.success) return { error: "Couldn’t load more ads." };
  const r = await discoverMore(brand, p.data.f, p.data.more).catch(() => null);
  return r ?? { error: "Couldn’t load more ads. Try again." };
}

/** Opens an empty creator campaign under the name given here. Details and launch happen on the campaign itself. */
export async function startCampaignAction(slug: string, name: string): Promise<{ id: string } | { error: string }> {
  const { me, brand } = await ctx(slug);
  const title = name.trim().slice(0, 80);
  if (!title) return { error: "Name the campaign." };
  const id = await startKayCampaign(brand.id, me.id, title);
  fresh(slug);
  return { id };
}

/** Read the live videos on this campaign again and store the current counts. A handful at a time, so a long roster can keep going. */
export async function refreshPostsAction(slug: string, campaignId: string, postIds: string[]): Promise<{ stats: Record<string, PostSnapshot>; error?: string }> {
  const { brand } = await ctx(slug);
  const ids = postIds.filter((id) => z.string().uuid().safeParse(id).success).slice(0, 8);
  if (!z.string().uuid().safeParse(campaignId).success || !ids.length) return { stats: {}, error: "Those posts aren’t on this campaign." };
  try {
    const stats = await refreshPosts(brand.id, campaignId, ids);
    fresh(slug);
    return { stats };
  } catch (e) {
    return { stats: {}, error: e instanceof Error ? e.message : "Couldn’t refresh these videos." };
  }
}

// A starter agreement written from the brief keeps its own id ("starter-" and a hash of its words) until someone edits it.
const AgreementIn = z.object({ id: z.string().uuid().or(z.string().regex(/^starter-[0-9a-f]{16}$/)), title: z.string().trim().min(1, "Give each agreement a title").max(80), body: z.string().trim().min(1, "Write the terms of each agreement").max(4000) });
const AREAS = ["people", "ops", "content", "performance"] as const;

/** The agreements stored on this creator campaign. No area means the ones a creator agrees to before it opens. */
export async function saveCampaignAgreementsAction(slug: string, id: string, items: CampaignAgreement[], area?: "people" | "ops" | "content" | "performance" | null): Promise<{ error?: string }> {
  const { brand } = await ctx(slug);
  const where = area && (AREAS as readonly string[]).includes(area) ? area : null;
  const p = z.array(AgreementIn).max(12).safeParse(items);
  if (!p.success) return { error: p.error.issues[0]?.message ?? "Check the agreements." };
  if (!(await saveCampaignAgreements(brand.id, id, where, p.data))) return { error: "That campaign isn’t on this brand." };
  fresh(slug);
  revalidatePath("/creator", "layout");
  return {};
}

export async function deleteCampaignAction(slug: string, campaignId: string, typed: string): Promise<{ error?: string }> {
  const { brand } = await ctx(slug);
  if (!z.string().uuid().safeParse(campaignId).success || !z.string().max(80).safeParse(typed).success) return { error: "Type the campaign name to delete it." };
  const result = await deleteKayCampaign(brand.id, campaignId, typed);
  if (result === "name") return { error: "Type the campaign name exactly." };
  if (result !== "ok") return { error: "That campaign isn’t on this brand." };
  fresh(slug);
  return {};
}

export async function saveCampaignSetupAction(slug: string, campaignId: string, v: { name: string; product: string; goal: string; budget: number | null; weeks: number; offer: "gifted" | "paid" | "paid_affiliate" | ""; fee: number | null }): Promise<{ error?: string }> {
  const { brand } = await ctx(slug);
  if (!z.string().uuid().safeParse(campaignId).success) return { error: "That campaign isn’t here." };
  if (!v.name.trim()) return { error: "Name the campaign." };
  if (!(await saveKaySetup(brand.id, campaignId, v))) return { error: "That campaign isn’t on this brand." };
  fresh(slug);
  return {};
}

export async function launchCampaignAction(slug: string, campaignId: string): Promise<{ error?: string }> {
  const { me, brand } = await ctx(slug);
  if (!z.string().uuid().safeParse(campaignId).success) return { error: "That campaign isn’t here." };
  const r = await launchKayCampaign(brand.id, campaignId, me.id);
  if ("error" in r) return r;
  fresh(slug);
  return {};
}

/** A Kay campaign: one campaigns row and its brief. Not a Creative Studio brief. */
export async function createCampaignAction(slug: string, v: { name: string; product: string; goal: string; budget: number; weeks: number; offer: "gifted" | "paid" | "paid_affiliate"; fee: number | null }): Promise<{ id: string } | { error: string }> {
  const { me, brand } = await ctx(slug);
  const name = v.name.trim().slice(0, 80);
  const product = v.product.trim().slice(0, 120);
  if (!name || !product || !(v.budget > 0) || ![2, 4, 6, 8].includes(v.weeks)) return { error: "Add a product, a budget, and a length." };
  if (!["videos", "views", "gmv", "profit"].includes(v.goal) || !["gifted", "paid", "paid_affiliate"].includes(v.offer)) return { error: "Pick a goal and how you’ll work with creators." };
  const id = await createKayCampaign(brand.id, me.id, { ...v, name, product, fee: v.offer === "gifted" ? null : v.fee });
  fresh(slug);
  return { id };
}

/** Put a Creative Studio brief on a campaign, or take it off. */
export async function assignBriefAction(slug: string, campaignId: string, briefId: string | null): Promise<{ error?: string }> {
  const { brand } = await ctx(slug);
  const ok = z.string().uuid().safeParse(campaignId).success && (briefId === null || z.string().uuid().safeParse(briefId).success);
  if (!ok || !(await assignBrief(brand.id, campaignId, briefId))) return { error: "That brief couldn’t be assigned." };
  if (briefId) {
    const ids = await creatorIdsOnCampaign(campaignId);
    if (ids.length) { await sendBrief(brand, briefId, ids); await openRegisteredSends(briefId, ids); }
  }
  fresh(slug);
  return {};
}

/** A short list from the creator pool, for assigning someone onto this campaign. */
export async function searchPoolAction(slug: string, q: string): Promise<{ rows: { id: string; name: string; email: string; handle: string }[] } | { error: string }> {
  await ctx(slug);
  const query = q.trim();
  if (query.length < 2) return { rows: [] };
  const lists = await Promise.all(poolChoices().map((source) => browsePool({ source, q: query, page: 1 })));
  const seen = new Set<string>();
  const rows: { id: string; name: string; email: string; handle: string }[] = [];
  for (const list of lists) for (const r of list.rows) {
    if (seen.has(r.id)) continue;
    seen.add(r.id);
    rows.push({ id: r.id, name: r.name, email: r.email, handle: r.handles[0]?.handle ?? "" });
    if (rows.length >= 8) return { rows };
  }
  return { rows };
}

export async function saveAdAction(slug: string, ad: RefAd): Promise<{ board: string } | { error: string }> {
  const { me, brand } = await ctx(slug), p = Ad.safeParse(ad);
  if (!p.success) return { error: "That ad couldn’t be saved." };
  const r = await saveAd(brand.id, me.id, p.data as RefAd);
  fresh(slug);
  return r;
}

/** Remy writes a brief from the ad; the ad is saved to its board on the way. */
export async function makeBrief(slug: string, ad: RefAd, product?: string | null): Promise<{ id: string } | { error: string }> {
  const { me, brand } = await ctx(slug), p = Ad.safeParse(ad);
  if (!p.success) return { error: "That ad couldn’t be read." };
  await saveAd(brand.id, me.id, p.data as RefAd);
  const id = await createBrief(brand, me.id, p.data as RefAd, product?.slice(0, 200) || null);
  fresh(slug);
  return { id };
}

export async function moveAdAction(slug: string, id: string, boardId: string) { const { brand } = await ctx(slug); await moveAd(brand.id, id, boardId); fresh(slug); }
export async function removeAdAction(slug: string, id: string) { const { brand } = await ctx(slug); await removeAd(brand.id, id); fresh(slug); }
export async function addBoardAction(slug: string, name: string): Promise<{ error?: string }> {
  const { brand } = await ctx(slug), n = name.trim().slice(0, 40);
  if (!n) return { error: "Name the board." };
  await addBoard(brand.id, n); fresh(slug);
  return {};
}
export async function removeBoardAction(slug: string, id: string) { const { brand } = await ctx(slug); await removeBoard(brand.id, id); fresh(slug); }

const line = z.string().trim().max(400);
const Body = z.object({
  product: z.object({ name: z.string().trim().max(200), image: z.string().max(2000).nullable() }).nullable(),
  goal: line, angle: line, keep: z.array(line).max(5).optional(), hooks: z.array(line).max(5),
  shots: z.array(z.object({ scene: z.string().trim().max(80), see: line, say: line, text: z.string().trim().max(160), seconds: z.number().min(1).max(120) })).max(12),
  dos: z.array(line).max(8), donts: z.array(line).max(8),
  deliverables: z.array(z.object({ label: z.string().trim().min(1).max(60), seconds: z.number().min(3).max(600), ratio: z.enum(["9:16", "1:1", "16:9"]) })).min(1).max(5),
  raw: z.boolean(), caption: line,
});
const Terms = z.object({ fee: z.number().min(0).max(1_000_000).nullable(), currency: z.string().length(3), due: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(), usage: z.enum(["organic", "ads"]), usageDays: z.number().int().min(1).max(3650).nullable(), ships: z.boolean(), extra: z.string().max(1200).optional() });
const Brief = z.object({ title: z.string().trim().min(1, "Give the brief a title").max(80), body: Body, terms: Terms });
export type BriefIn = z.infer<typeof Brief>;

export async function saveBrief(slug: string, id: string, v: BriefIn): Promise<{ error?: string }> {
  const { brand } = await ctx(slug), p = Brief.safeParse(v);
  if (!p.success) return { error: p.error.issues[0]?.message ?? "Check the brief." };
  await updateBrief(brand.id, id, p.data);
  fresh(slug);
  return {};
}

/** Remy writes the brief again from the same ad. Nothing is saved until the team presses Save. */
export async function rewriteBrief(slug: string, id: string): Promise<{ title: string; body: BriefIn["body"] } | { error: string }> {
  const { brand } = await ctx(slug), b = await getBrief(brand.id, id);
  if (!b?.ad) return { error: "This brief has no ad to write from." };
  return writeBrief(brand, b.ad, b.body.product?.name ?? null);
}

export async function deleteBriefAction(slug: string, id: string) { const { brand } = await ctx(slug); await deleteBrief(brand.id, id); fresh(slug); }

/** Campaigns this brand can put a pool creator on, and the brief already on each one. */
export async function creatorCampaignsAction(slug: string, poolId: string): Promise<{ campaigns: AssignableCampaign[] } | { error: string }> {
  const { brand } = await ctx(slug);
  const ids = await enlist([poolId]);
  return { campaigns: await assignableCampaigns(brand.id, ids[0] ?? null) };
}

/** Assign a pool creator to a creator campaign. If that campaign has a brief, it is sent to them. */
export async function assignPoolCampaignAction(slug: string, poolId: string, campaignId: string): Promise<{ error?: string }> {
  const { brand } = await ctx(slug);
  if (!z.string().uuid().safeParse(campaignId).success) return { error: "Pick a campaign." };
  const ids = await enlist([poolId]);
  const creatorId = ids[0];
  if (!creatorId) return { error: "This creator has no email, so they can’t be assigned." };
  const placed = await placeOnCampaign(brand.id, campaignId, creatorId);
  if ("error" in placed) return placed;
  if (placed.briefId) { await sendBrief(brand, placed.briefId, [creatorId]); await openRegisteredSends(placed.briefId, [creatorId]); }
  fresh(slug);
  return {};
}

/** The collected or affiliate record behind one pool row. */
export async function poolDetailAction(id: string) {
  await requireTeam();
  const row = await creatorDetail(id);
  return row ?? { error: "That creator isn’t in this list." };
}
/** The creator's newest TikTok videos, for their profile. */
export async function poolVideosAction(slug: string, handle: string): Promise<{ id: string; cover: string | null; video: string | null; link: string; views: number | null; likes: number | null }[]> {
  const { brand } = await ctx(slug);
  return ((await thLatest(brand.id, handle).catch(() => null)) ?? []).map((p) => ({ id: p.id, cover: p.cover, video: p.video, link: p.link, views: p.views, likes: p.likes }));
}

export async function sendAction(slug: string, id: string, creatorIds: string[]): Promise<{ sent: Sent[] } | { error: string }> {
  const { brand } = await ctx(slug);
  const ids = z.array(z.string().regex(/^(roster:[0-9a-f-]{36}|own:[A-Za-z0-9._]{1,64}|aff:[0-9]{1,32}|[0-9a-f-]{36})$/i)).min(1).max(50).safeParse(creatorIds);
  if (!ids.success) return { error: "Pick at least one creator." };
  const people = await enlist(ids.data); // someone picked from the roster becomes a creator with a sign-in
  if (!people.length) return { error: "Those creators have no email." };
  const sent = await sendBrief(brand, id, people);
  await openRegisteredSends(id, people);
  fresh(slug);
  return { sent };
}

export async function remindAction(slug: string, sendId: string) { const { brand } = await ctx(slug); await remind(brand.id, sendId); fresh(slug); }

const Ship = z.object({ status: z.enum(["preparing", "shipped", "delivered"]), carrier: z.enum(CARRIERS).nullable(), tracking: z.string().trim().max(60).nullable() });
export async function shippingAction(slug: string, sendId: string, v: z.infer<typeof Ship>): Promise<{ error?: string }> {
  const { brand } = await ctx(slug), p = Ship.safeParse(v);
  if (!p.success || !/^[0-9a-f-]{36}$/i.test(sendId)) return { error: "Check the shipping details." };
  if (!(await setShipping(brand, sendId, p.data))) return { error: "That creator isn’t on this brief any more." };
  fresh(slug);
  return {};
}

// ------------------------------------------------------------------ ads made from creators' videos
const id36 = z.string().uuid();
export async function copyAsAdAction(slug: string, briefId: string, uploadId: string, name: string): Promise<{ error?: string }> {
  const { me, brand } = await ctx(slug);
  if (!id36.safeParse(briefId).success || !id36.safeParse(uploadId).success || !name.trim()) return { error: "Name the ad." };
  if (!(await copyAsAd(brand.id, me.id, briefId, uploadId, name))) return { error: "That video couldn’t be copied. Try again." };
  fresh(slug);
  return {};
}
export async function publishAdAction(slug: string, id: string, on: boolean) {
  const { brand } = await ctx(slug);
  if (!id36.safeParse(id).success) return;
  await publishUgcAd(brand.id, id, on);
  fresh(slug); revalidatePath(`/portal/${slug}/creators`, "layout");
}
export async function removeAdFileAction(slug: string, id: string) {
  const { brand } = await ctx(slug);
  if (!id36.safeParse(id).success) return;
  await removeUgcAd(brand.id, id);
  fresh(slug); revalidatePath(`/portal/${slug}/creators`, "layout");
}

export async function reviewAction(slug: string, uploadId: string, v: { approve: true } | { approve: false; notes: { t: number | null; text: string }[] }): Promise<{ done: "approved" | "changes"; assetId?: string } | { error: string }> {
  const { me, brand } = await ctx(slug);
  if (!v.approve && !v.notes.some((n) => n.text.trim())) return { error: "Add a note first." };
  const r = await reviewUpload(brand, me, uploadId, v);
  fresh(slug);
  return r ?? { error: "That video isn’t there any more." };
}

const NewCreator = z.object({
  name: z.string().trim().min(1, "Add a name").max(80), email: z.string().trim().toLowerCase().email("Enter a valid email"),
  niche: z.string().trim().max(40), country: z.string().trim().max(3), rate: z.number().min(0).max(100_000).nullable(), instagram: z.string().trim().max(60), tiktok: z.string().trim().max(60),
});
export async function addCreatorAction(slug: string, v: z.infer<typeof NewCreator>): Promise<{ error?: string }> {
  await ctx(slug);
  const p = NewCreator.safeParse(v);
  if (!p.success) return { error: p.error.issues[0]?.message ?? "Check the form." };
  const h = (s: string) => s.replace(/^@/, "").replace(/^https?:\/\/(www\.)?(instagram|tiktok)\.com\/@?/, "").replace(/\/.*$/, "");
  const handles = [p.data.instagram ? { platform: "instagram", handle: h(p.data.instagram), followers: null } : null, p.data.tiktok ? { platform: "tiktok", handle: h(p.data.tiktok), followers: null } : null].filter((x): x is { platform: string; handle: string; followers: null } => Boolean(x));
  const r = await addInfluencer({ name: p.data.name, email: p.data.email, niche: p.data.niche || null, country: p.data.country.toUpperCase() || null, handles });
  if ("error" in r) return r;
  fresh(slug);
  return {};
}

const Offer = z.enum(["gifted", "paid", "paid_affiliate"]);

/** Save the campaign brief. The signup form stays closed until it is confirmed. */
export async function saveBriefAction(slug: string, campaignId: string, v: { objective: string; product: string; products: string[]; guidelines: string; budget: number; weeks: number; offer: OfferKind; fee: number | null }): Promise<{ ok: true } | { error: string }> {
  const { brand } = await ctx(slug);
  if (!Offer.safeParse(v.offer).success) return { error: "Pick how you’ll work with creators." };
  const products = [...new Set(v.products.map((name) => name.trim()).filter(Boolean))].slice(0, 24);
  if (!products.length || products.some((name) => name.length > 160)) return { error: "Choose a product to promote." };
  const r = await saveCampaignBrief(brand.id, campaignId, { ...v, products });
  if ("ok" in r) fresh(slug);
  return r;
}

/** Confirm the brief. That creates the one signup link and marks the brief ready. */
export async function confirmBriefAction(slug: string, campaignId: string, v: { objective: string; product: string; products: string[]; guidelines: string; budget: number; weeks: number; offer: OfferKind; fee: number | null }): Promise<{ ok: true; path: string } | { error: string }> {
  const { brand } = await ctx(slug);
  if (!Offer.safeParse(v.offer).success) return { error: "Pick how you’ll work with creators." };
  const products = [...new Set(v.products.map((name) => name.trim()).filter(Boolean))].slice(0, 24);
  if (!products.length || products.some((name) => name.length > 160)) return { error: "Choose a product to promote." };
  const r = await confirmCampaignBrief(brand.id, campaignId, { ...v, products });
  if ("ok" in r) fresh(slug);
  return r;
}

/** Show the campaign on the public creators page, where anyone can apply. */
export async function listCampaignAction(slug: string, campaignId: string, on: boolean): Promise<{ ok: true } | { error: string }> {
  const { brand } = await ctx(slug);
  const r = await listCampaign(brand.id, campaignId, on);
  if ("ok" in r) fresh(slug);
  return r;
}

/** Approve a staged email. The deal changes only at this moment, then the send queue takes it. */
export async function approveDraftAction(slug: string, draftId: string, edit: { subject: string; body: string }): Promise<{ ok: true } | { error: string }> {
  const { me, brand } = await ctx(slug);
  const p = z.object({ subject: z.string().max(200), body: z.string().max(20_000) }).safeParse(edit);
  if (!Id.safeParse(draftId).success || !p.success) return { error: "That email is no longer here." };
  const r = await approveDraft(brand.id, me.id, draftId, p.data);
  if ("ok" in r) fresh(slug);
  return r;
}

const Id = z.string().uuid();
/** The whole email, for the person about to approve it. */
export async function readDraftAction(slug: string, draftId: string): Promise<Awaited<ReturnType<typeof readDraft>>> {
  const { brand } = await ctx(slug);
  return Id.safeParse(draftId).success ? readDraft(brand.id, draftId) : null;
}
/** The email as it will arrive, for the review modal. */
export async function previewDraftAction(slug: string, draftId: string, body: string): Promise<string | null> {
  const { brand } = await ctx(slug);
  if (!Id.safeParse(draftId).success || !(await readDraft(brand.id, draftId))) return null;
  const { previewDraftLetter } = await import("@/lib/mail/queue");
  return previewDraftLetter(draftId, String(body ?? "").slice(0, 20000));
}
export async function discardDraftAction(slug: string, draftId: string): Promise<{ ok: true } | { error: string }> {
  const { me, brand } = await ctx(slug);
  if (!Id.safeParse(draftId).success) return { error: "That email is no longer here." };
  const r = await discardDraft(brand.id, me.id, draftId);
  if ("ok" in r) fresh(slug);
  return r;
}
/** The agent may write drafts on this campaign, or not. */
export async function setAgentAction(slug: string, campaignId: string, on: boolean): Promise<{ error?: string }> {
  const { brand } = await ctx(slug);
  if (!Id.safeParse(campaignId).success || !(await setAgent(brand.id, campaignId, on === true))) return { error: "That campaign isn’t on this brand." };
  fresh(slug);
  return {};
}
/** Put someone who applied on the campaign, or turn them down. */
export async function applicantAction(slug: string, personId: string, yes: boolean): Promise<{ ok: true } | { error: string }> {
  const { brand } = await ctx(slug);
  if (!Id.safeParse(personId).success) return { error: "That creator is not on this campaign." };
  const r = await decideApplicant(brand.id, personId, yes === true);
  if ("ok" in r) fresh(slug);
  return r;
}
export async function gateAction(slug: string, campaignId: string): Promise<GateRow[]> {
  const { brand } = await ctx(slug);
  return Id.safeParse(campaignId).success ? (await launchGate(brand.id, campaignId)) ?? [] : [];
}
export async function tickGateAction(slug: string, campaignId: string, key: string, on: boolean): Promise<GateRow[]> {
  const { me, brand } = await ctx(slug), k = z.enum(GATE).safeParse(key);
  if (Id.safeParse(campaignId).success && k.success) await tickGate(brand.id, campaignId, k.data, on === true, me.id);
  return gateAction(slug, campaignId);
}

export async function saveTrackingAction(slug: string, personId: string, carrier: string, tracking: string): Promise<{ ok: true } | { error: string }> {
  const { brand } = await ctx(slug);
  const r = await saveTracking(brand.id, personId, carrier, tracking);
  if ("ok" in r) fresh(slug);
  return r;
}

export async function markDeliveredAction(slug: string, personId: string): Promise<{ ok: true } | { error: string }> {
  const { brand } = await ctx(slug);
  const r = await markDelivered(brand.id, personId);
  if ("ok" in r) fresh(slug);
  return r;
}

export async function savePostAction(slug: string, personId: string, url: string): Promise<{ ok: true } | { error: string }> {
  const { brand } = await ctx(slug);
  const r = await savePostUrl(brand.id, personId, url);
  if ("ok" in r) fresh(slug);
  return r;
}

export async function markPaidAction(slug: string, personId: string): Promise<{ ok: true } | { error: string }> {
  const { brand } = await ctx(slug);
  const r = await markPaid(brand.id, personId);
  if ("ok" in r) fresh(slug);
  return r;
}

/** Save a reply draft for a creator on this brand. Approval puts it on the reply queue. */
export async function replyToCreator(slug: string, campaignInfluencerId: string, subject: string, body: string): Promise<{ ok: true } | { error: string }> {
  const { me, brand } = await ctx(slug);
  const r = await queueCampaignReply(brand.id, me.id, campaignInfluencerId, subject, body);
  if ("ok" in r) fresh(slug);
  return r;
}

/** A new one-time password for a creator who lost theirs. Shown once to the team; only its hash is kept. */
export async function resetLoginAction(slug: string, creatorId: string): Promise<{ email: string; password: string } | { error: string }> {
  await ctx(slug);
  return (await resetLogin(creatorId)) ?? { error: "This creator can’t sign in." };
}
