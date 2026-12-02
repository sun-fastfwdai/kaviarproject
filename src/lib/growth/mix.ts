import "server-only";
import { z } from "zod";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { db, schema } from "../db";
import { ask, type Block } from "../ai/client";
import { readAssets, saveAsset } from "../assets/storage";
import { brandContext } from "../creative/remy";
import { cleanPlan } from "../creative/adplan";
import { checkShot, finishVideoJob, shoot, startVideoJob, type VideoJob } from "../creative/shoots";
import { cutAd } from "../creative/cut";
import { getIdentity } from "../brand/identity";
import type { AdConcept, AdPlan } from "../db/schema";
import type { AdCheck } from "../creative/rubric";
import { marketContext } from "../research/context";
import { read } from "../seo/run";
import type { KeptAd, LibAd, ManualAd, RivalAds } from "../research/types";
import { daysRan, mixCombos, PROVEN_DAYS } from "./mix-rules";
import { savePlanChoice } from "./plans";
import type { DataSignal, Mix, MixSource, PlanCard, SavedPlans } from "./plans-rules";
import type { Quote } from "./reviews-rules";
import { storeImages } from "../shopify/media";
import { keepInstagramPost, type IgFeed } from "../meta/instagram";
import { fpCompetitorAds, fpReady, imageOk, plainText, fpPageAds, type FpAd, type FpTags } from "../research/foreplay";
import { decodeAd, direction, getDecoded } from "../research/decode";
import { libBrief, libInfoSoon } from "../research/libinfo";
import { getCompete } from "../seo/bench";

/**
 * Making a campaign's ads from what the brand picks, the way an agency would brief them: competitor ads that kept running (their hook,
 * angle and layout), what real customers said (the proof), the brand's own pictures (the look) and its guidelines. Remy writes each ad
 * from its own pairing; the pictures are then art-directed on the competitor ad's layout and rendered (adplan.ts, shoots.ts).
 */
export type RivalPick = {
  id: string; // the Ad Library id, "asset:<id>" for a screenshot the brand added, or "fp:<id>" for one from Foreplay
  page: string; text: string; title: string | null; days: number | null; running: boolean; reach: number | null;
  asset: string | null; kind: "image" | "video" | "carousel" | "text"; proven: boolean;
  image?: string | null; video?: string | null; // Foreplay's own links to the ad's picture (or a video's thumbnail) and video — shown from there, never copied
  says?: string | null; // what a video ad says, from Foreplay's transcript
  link?: string | null; // where the ad sends people
  fid?: string | null; // Foreplay's own id for it, when Foreplay has it
  tags?: FpTags | null; // how Foreplay categorises it (content type, emotions, persona, niche)
  pic?: "foreplay" | null; // an Ad Library ad whose picture comes from Foreplay (same Meta ad id)
  cards?: string[]; // a carousel's card pictures (Foreplay's links)
};
/**
 * A picture the brand can give Remy for the look, from wherever it lives: its Brand assets (made by Kaviar or uploaded), every photo on
 * its Shopify store, and its Instagram. `key` is the asset id, or "shopify:<url>" / "ig:<post id>" for one not copied in yet — it is
 * copied into Brand assets only when an ad uses it.
 */
export type PicSource = "product" | "shopify" | "instagram" | "kaviar" | "upload";
export type PicturePick = { key: string; src: string; name: string; source: PicSource; mine: boolean };
export type MixInputs = { rivals: RivalPick[]; pictures: PicturePick[]; saved: Mix | null; note: string };

const clean = (v: unknown, n: number) => plainText(String(v ?? "")).slice(0, n);

/** Every competitor ad Kaviar has for the brand — the live ones read from the Ad Library, the ones they ran longest, and screenshots — longest-running first. */
export async function mixInputs(brandId: string, product: string, key: string): Promise<MixInputs> {
  const R = schema.marketResearch, A = schema.brandAssets;
  const [rows, shots, pics, saved] = await Promise.all([
    db.select({ rivals: R.rivals, manual: R.manual }).from(R).where(eq(R.brandId, brandId)).orderBy(desc(R.updatedAt)).limit(6),
    db.select({ id: A.id, meta: A.meta, at: A.createdAt }).from(A).where(and(eq(A.brandId, brandId), eq(A.kind, "competitor"), sql`${A.meta}->>'from' = 'campaign'`)).orderBy(desc(A.createdAt)).limit(24),
    db.select({ id: A.id, name: A.name, meta: A.meta }).from(A).where(and(eq(A.brandId, brandId), eq(A.kind, "imagery"), sql`${A.mime} like 'image/%'`, sql`coalesce(${A.meta}->>'edit', '') <> 'card'`, sql`${A.meta}->>'variant' is null`)).orderBy(desc(A.createdAt)).limit(80),
    read<SavedPlans>(brandId, "plans").then((x) => x?.plans?.[key] ?? null),
  ]);
  const out = new Map<string, RivalPick>(), said = new Set<string>();
  const add = (p: Omit<RivalPick, "proven">) => {
    const sig = p.text.toLowerCase().slice(0, 80);
    if (out.has(p.id) || (!p.asset && p.text.length < 12) || (sig && said.has(sig))) return;
    if (sig) said.add(sig);
    out.set(p.id, { ...p, proven: (p.days ?? 0) >= PROVEN_DAYS });
  };
  const lib = (a: LibAd, page?: string) => add({ id: a.id, page: clean(page ?? a.page, 60), text: clean(a.bodies?.[0] ?? a.captions?.[0], 600), title: clean(a.titles?.[0], 120) || null,
    days: daysRan(a.start, a.stop), running: !a.stop, reach: a.reach ?? null, asset: a.media?.asset ?? null, kind: a.media?.kind ?? "text" });
  for (const s of shots) add({ id: `asset:${s.id}`, page: clean(s.meta.competitor || "Added by you", 60), text: clean(s.meta.note, 600), title: null, days: null, running: false, reach: null, asset: s.id, kind: "image" });
  for (const r of rows) {
    for (const m of (r.manual as ManualAd[]) ?? []) for (const a of m.ads ?? []) lib(a, m.competitor);
    for (const x of (r.rivals as RivalAds[]) ?? []) {
      for (const a of x.ads ?? []) lib(a);
      for (const k of (x.stats?.past?.kept ?? []) as KeptAd[]) add({ id: k.id, page: clean(x.name, 60), text: clean(k.text, 600), title: clean(k.title, 120) || null, days: k.days, running: k.open, reach: k.reach, asset: null, kind: "text" });
    }
  }
  // Foreplay, when its key is in: each competitor's longest-running ads with their real pictures, videos and transcripts — US ads included.
  if (fpReady()) {
    // The Ad Library's ads come without their picture (Meta's API gives the words and numbers): Foreplay has the same ads by Meta's ad id,
    // read per Facebook Page. Matched by id, else by the same opening words; shown from Foreplay's links.
    const libs = [...out.values()].filter((r) => !r.id.startsWith("asset:") && !r.asset);
    const pageIds = [...new Set(rows.flatMap((r) => ((r.rivals as RivalAds[]) ?? []).flatMap((x) => (x.ads ?? []).filter((a) => libs.some((l) => l.id === a.id)).map((a) => a.pageId))).filter((v): v is string => Boolean(v)))].slice(0, 6);
    const byPage = await Promise.all(pageIds.map((id) => fpPageAds(brandId, id, "").catch(() => [] as FpAd[])));
    const fpById = new Map<string, FpAd>(), fpByWords = new Map<string, FpAd>();
    for (const a of byPage.flat()) { fpById.set(a.id, a); const w = clean(a.text, 600).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "").slice(0, 40); if (w.length >= 20) fpByWords.set(w, a); }
    const groupIds = new Map(rows.flatMap((r) => ((r.rivals as RivalAds[]) ?? []).flatMap((x) => (x.ads ?? []).map((a) => [a.id, a.ids ?? [a.id]] as const))));
    for (const l of libs) {
      const f = (groupIds.get(l.id) ?? [l.id]).map((i) => fpById.get(i)).find(Boolean) ?? fpByWords.get(l.text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "").slice(0, 40));
      if (!f) continue;
      out.set(l.id, { ...l, kind: f.format === "other" ? (f.video ? "video" : "image") : f.format, image: f.image, video: f.video, cards: f.cards ?? [], says: f.transcript ? clean(f.transcript, 600) : null, link: f.link, fid: f.fid ?? null, tags: f.tags ?? null, pic: "foreplay" });
    }
    const sites = (await getCompete(brandId).catch(() => null))?.rivals ?? [];
    const names = [...new Set([...sites.map((r) => r.name), ...rows.flatMap((r) => ((r.rivals as RivalAds[]) ?? []).map((x) => x.name))])].slice(0, 5);
    const found = await Promise.all(names.map((n) => fpCompetitorAds(brandId, n, sites.find((r) => r.name === n)?.url ?? null).catch(() => null)));
    for (const b of found) for (const a of b?.ads ?? []) {
      const p: Omit<RivalPick, "proven"> = { id: `fp:${a.id}`, page: clean(a.brand, 60), text: clean(a.text || a.transcript, 600), title: clean(a.headline, 120) || null, days: a.days, running: a.live, reach: null,
        asset: null, kind: a.format === "other" ? (a.video ? "video" : a.image ? "image" : "text") : a.format, image: a.image, video: a.video, says: a.transcript ? clean(a.transcript, 600) : null, link: a.link, cards: a.cards ?? [],
        fid: a.fid ?? null, tags: a.tags ?? null };
      // The same ad already listed from the Ad Library (same Meta id): one card, with Meta's numbers and Foreplay's picture and tags.
      const twin = out.get(a.id);
      if (twin) { if (!twin.image && !twin.asset) out.set(a.id, { ...twin, kind: p.kind, image: p.image, video: p.video, cards: p.cards, says: p.says, link: p.link, fid: p.fid, tags: p.tags, pic: "foreplay" }); else if (!twin.tags) out.set(a.id, { ...twin, tags: p.tags, fid: p.fid }); continue; }
      if (!out.has(p.id) && (p.image || p.text.length >= 12)) out.set(p.id, { ...p, proven: (p.days ?? 0) >= PROVEN_DAYS });
    }
  }
  // Longest-running first; among equals, the ones with a picture to see.
  const shows = (r: RivalPick) => Number(Boolean(r.asset || r.image));
  // Per competitor and per source — up to 16 from Foreplay and 10 from Meta's Ad Library — so one brand that has advertised for years doesn't
  // fill the list, and Foreplay's years-long ads never push out the Ad Library's (which only reach back to the ads Meta lists, often weeks).
  // The brand's own screenshots always stay.
  const per = new Map<string, number>();
  const rivals = [...out.values()].sort((a, b) => (b.days ?? -1) - (a.days ?? -1) || shows(b) - shows(a))
    .filter((r) => { if (r.id.startsWith("asset:")) return true; const fp = r.id.startsWith("fp:"), k = `${fp ? "fp" : "lib"}|${r.page.toLowerCase()}`, n = per.get(k) ?? 0; per.set(k, n + 1); return n < (fp ? 16 : 10); }).slice(0, 150);
  // The brand's own pictures: of this product first, then what the brand shot or uploaded itself before what was generated.
  const [store, ig] = await Promise.all([storeImages(brandId).catch(() => []), read<IgFeed>(brandId, "instagram").catch(() => null)]);
  const owned: PicturePick[] = pics.map((p) => ({ key: p.id, src: `/api/assets/${p.id}?w=480`, name: p.name, mine: p.meta.product === product,
    source: p.meta.from === "instagram" ? "instagram" as const : p.meta.from === "shopify" ? "shopify" as const : p.meta.ai ? "kaviar" as const : "upload" as const }));
  const shop: PicturePick[] = store.slice(0, 120).map((m) => ({ key: `shopify:${m.url}`, src: m.url, name: m.alt?.trim() || m.product, mine: m.product === product, source: m.product === product ? "product" as const : "shopify" as const }));
  const gram: PicturePick[] = (ig?.posts ?? []).filter((x) => x.thumb).slice(0, 36).map((x) => ({ key: `ig:${x.id}`, src: x.thumb!, name: x.caption.split("\n")[0].slice(0, 80) || "Instagram post", mine: false, source: "instagram" as const }));
  // A store photo can sit on several products (sets share pictures): each picture is offered once.
  const seen = new Set<string>();
  const pictures = [...shop.filter((x) => x.mine), ...owned.filter((x) => x.mine), ...shop.filter((x) => !x.mine), ...gram, ...owned.filter((x) => !x.mine)]
    .filter((x) => (seen.has(x.key) ? false : (seen.add(x.key), true))).slice(0, 220);
  return { rivals, pictures, saved: saved?.mix ?? null, note: saved?.brief?.note ?? "" };
}

const MixOut = z.object({
  audience: z.string().describe("Who these ads are for, in Meta's terms, one line"),
  ads: z.array(z.object({
    borrowed: z.string().describe("What this ad takes from its competitor ad — the kind of hook, the angle, the layout idea — under 12 words; empty when it has none"),
    hook: z.string().describe("The words on the picture. Under 8 words."),
    headline: z.string().describe("Under 40 characters"),
    primaryText: z.string().describe("Meta primary text. The first 125 characters must stand alone."),
    cta: z.enum(["Shop now", "Learn more", "Get offer", "Order now", "See more"]),
    cards: z.array(z.object({
      headline: z.string().describe("Under 40 characters — shown under the card"),
      text: z.string().describe("Under 12 words — the card's description line"),
      scene: z.string().describe("What this card's picture shows, under 30 words"),
    })).describe("Only for an ad whose format is \"carousel\": exactly 3 cards. Empty for a static ad."),
    beats: z.array(z.object({
      caption: z.string().describe("The words on screen during this beat — under 7 words"),
      scene: z.string().describe("The frame this beat opens on: the set, the product, any hand or person — under 30 words"),
      motion: z.string().describe("What moves in these 4 seconds and how the camera moves — one simple move, under 20 words"),
    })).describe("Only for an ad whose format is \"video\": exactly 2 beats. Empty otherwise."),
  })),
});
const letter = (i: number) => String.fromCharCode(65 + i);

/**
 * Remy writes one ad per pairing and files them in the campaign's batch (a new one when it has none), each with where it came from.
 * Returns the new ads in order, the competitor picture each ad's layout follows, and the brand picture it takes its look from.
 */
/** A carousel ad's card as written: its words, what its picture shows, and the competitor card it is laid out on. */
export type CardPlan = { headline: string; text: string; scene: string; template: string | null; frame?: boolean; motion?: string };
export async function writeMix(brandId: string, memberId: string, p: PlanCard, pick: { rivals: RivalPick[]; reviews: Quote[]; pictures: string[]; note: string; count: number; formats?: ("static" | "carousel" | "video")[]; person?: { id: string; name: string; description: string } | null; signal?: DataSignal | null }): Promise<{ batchId: string; adIds: string[]; templateFor: (string | null)[]; refs: (string | null)[]; directionFor: (ReturnType<typeof direction>)[]; cardsFor: (CardPlan[] | null)[] } | { error: string }> {
  const combos = mixCombos(pick.rivals.length, pick.reviews.length, pick.count);
  // Iris's breakdown of each competitor ad (made when the brand picked it; made now if not yet).
  // Meta's Ad Library record of each picked ad (who it reached in the EU and UK), then Iris's breakdown built on it.
  const metas = await Promise.all(pick.rivals.map((r) => libInfoSoon(brandId, { id: r.id, page: r.page, text: r.text }, 20_000)));
  const decodes = await Promise.all(pick.rivals.map((r, k) => getDecoded(brandId, r.id)
    .then((d) => d ?? Promise.race([decodeAd(brandId, r, false, metas[k]), new Promise<null>((ok) => setTimeout(() => ok(null), 75_000))])).catch(() => null)));
  const [ctx, market, shown] = await Promise.all([
    brandContext(brandId), marketContext(brandId, p.c.product).catch(() => null),
    pick.rivals.some((r) => r.asset) ? readAssets(and(eq(schema.brandAssets.brandId, brandId), inArray(schema.brandAssets.id, pick.rivals.map((r) => r.asset).filter((x): x is string => Boolean(x))))).catch(() => []) : Promise.resolve([]),
  ]);
  const blocks: Block[] = [];
  if (p.image?.startsWith("https://")) blocks.push({ type: "text", text: `The product, ${p.c.product}:` }, { type: "image", source: { type: "url", url: p.image } });
  const linkOk = await Promise.all(pick.rivals.map((r) => (!r.asset && r.image ? imageOk(r.image) : Promise.resolve(false))));
  pick.rivals.forEach((r, i) => {
    const a = shown.find((x) => x.id === r.asset && /^image\/(png|jpeg|webp)$/.test(x.mime)), label = `Competitor ad ${letter(i)} — ${r.page}${r.days != null ? `, ran ${r.days} days` : ""}${r.kind === "video" ? " (a video — its thumbnail)" : ""}:`;
    if (a) blocks.push({ type: "text", text: label }, { type: "image", source: { type: "base64", media_type: a.mime as "image/png" | "image/jpeg" | "image/webp", data: Buffer.from(a.data).toString("base64") } });
    else if (linkOk[i] && r.image) blocks.push({ type: "text", text: label }, { type: "image", source: { type: "url", url: r.image } });
  });
  const out = await ask("remy", {
    system: `You are Remy, Kaviar's creative director. You write ${combos.length} static Facebook and Instagram ads for one campaign of a brand. The brand chose what to build them from, and each ad has its own recipe in "ads":
- competitorAd: an ad a competitor kept paying for (it ran for the days shown — the nearest public sign it sells). Take its STRUCTURE only: the kind of hook (a question, a blunt claim, a problem called out, a number, a routine), its angle and the order of its ideas. Never copy its sentences, brand, product, claims or offer. When its picture is shown, this ad's picture will be built on that layout — write words that fit it. "decoded" is Iris's breakdown of it — its angle, hook, proof, camera, edit beats and layout: build this ad's hook on the same kind of opening and its angle on the same kind of idea, for this brand's product. "foreplayTags" is Foreplay's reading of it (the kind of content — testimonial, UGC, promotion…, the emotions it plays on, the persona it shows): use the same kind of content and emotional driver where they suit this product. "metaAdLibrary" is Meta's own record of who that ad reached in the EU and UK (by age and gender, where, what was targeted): when it is there, write for the people it actually reached, and let the "audience" line match them where this brand's product suits them.
- review: what a real customer said about this brand. When "mayQuote" is true (the brand's own store published it), use it as the proof: quote at most 14 of their words exactly, in quotation marks, in the primary text. When it is false (a public site such as Trustpilot or Reddit), take its point as the proof but say it in the ad's own words — no quotation marks, never name the site or the person. Never change, merge or invent what a customer said; never add a name or a star rating.
- review with "need" instead of words: something competitors' buyers praise, complain about or still want. This ad answers that need for this brand's product — in the ad's own words, never naming or hinting at the competitor or its buyers.
- With neither, choose a distinct angle yourself.
- person (when given): every ad's picture shows this person using the product. Where it fits, write as their own experience of it — plain and believable, never a result they couldn't know.
- dataSignal (when given): a real number from the brand's own Shopify or Meta data and who it is about. Aim every ad at those people — who it speaks to and what it leads with. Never print the number unless it is about customers and is given exactly.
- format "carousel": the ad is a swipeable carousel of 3 square cards that tell one story — card 1 the hook that makes people swipe, card 2 the proof or how it works, card 3 the reason to buy now. Write each card's headline (under 40 characters), its description line and what its picture shows; the hook and primary text still introduce the whole carousel. When its competitor ad is a carousel, follow how its cards build. A "static" ad has no cards.
- format "video": an 8-second vertical video in 2 beats of 4 seconds, then an end card with the real product photo, the headline and the button. Beat 1 stops the scroll in its first second — its caption is the hook; beat 2 is the proof or the product in use. For each beat write its caption (on screen, under 7 words), the frame it opens on and its motion: one simple camera move and one thing that moves (a pour, a turn, a hand reaching, the texture spreading). When its competitor ad is a video, follow its edit beats. Only a video ad has beats.
Rules: this brand's product and facts only; no medical, cure or guaranteed-result claims; no invented discount, number, award or rating; the brand's guidelines come first; every ad a different hook; plain, specific words in the brand's voice. Write in English.`,
    content: [...blocks, { type: "text", text: JSON.stringify({
      brand: ctx.brand, product: p.c.product, campaign: { title: p.title, why: p.why, audience: p.c.why },
      guidelines: pick.note || null, person: pick.person ? { name: pick.person.name, looks: pick.person.description } : null, dataSignal: pick.signal ? { about: pick.signal.data, number: pick.signal.value, evidence: (pick.signal.evidence ?? []).map(([k, v]) => `${k}: ${v}`) } : null, lessonsFromRejectedAds: ctx.rejected, whatWinsForThisBrand: ctx.lessons, market,
      ads: combos.map((c, i) => ({ ad: i + 1, format: pick.formats?.[i] === "carousel" ? "carousel" : pick.formats?.[i] === "video" ? "video" : "static",
        competitorAd: c.rival != null ? { label: letter(c.rival), page: pick.rivals[c.rival].page, ranDays: pick.rivals[c.rival].days, stillRunning: pick.rivals[c.rival].running, text: pick.rivals[c.rival].text, title: pick.rivals[c.rival].title, ...(pick.rivals[c.rival].says ? { videoSays: pick.rivals[c.rival].says } : {}), ...(decodes[c.rival] ? { decoded: direction(decodes[c.rival]) } : {}), ...(libBrief(metas[c.rival]) ? { metaAdLibrary: libBrief(metas[c.rival]) } : {}), ...(pick.rivals[c.rival].tags ? { foreplayTags: pick.rivals[c.rival].tags } : {}) } : null,
        review: c.review != null ? (pick.reviews[c.review].kind === "need" ? { need: pick.reviews[c.review].text } : { words: pick.reviews[c.review].text, mayQuote: pick.reviews[c.review].quotable, from: pick.reviews[c.review].source }) : null })),
    }) }],
    schema: MixOut,
    maxTokens: 6000,
  });
  if (!out?.ads.length) return { error: "Remy couldn’t write the ads right now — try again." };

  // Into the campaign's own batch, after the ads it already has; a campaign with none gets its batch now.
  let batchId = p.ads?.batchId ?? null, start = 0;
  if (batchId) start = Number((await db.execute(sql`select coalesce(max(position), -1)::int + 1 as n from ads where batch_id = ${batchId}`)).rows[0]?.n ?? 0);
  else {
    const [b] = await db.insert(schema.adBatches).values({ brandId, signal: p.c.signal ?? p.key, title: p.title.slice(0, 120), brief: clean(`${p.why}${pick.note ? ` · ${pick.note}` : ""}`, 600), audience: clean(out.audience, 300), evidence: [], createdBy: memberId })
      .returning({ id: schema.adBatches.id });
    batchId = b.id;
  }
  const list = combos.map((c, i) => ({ c, a: out.ads[i] ?? out.ads[i % out.ads.length] }));
  const isCarousel = (i: number) => pick.formats?.[i] === "carousel" && (list[i].a.cards?.length ?? 0) >= 2;
  const isVideo = (i: number) => pick.formats?.[i] === "video" && (list[i].a.beats?.length ?? 0) >= 1;
  // A video ad keeps its beats as cards: the caption, the motion, and (once drawn) the frame each beat opens on.
  const beatsOf = (i: number) => list[i].a.beats.slice(0, 3).map((b) => ({ headline: clean(b.caption, 60), text: clean(b.motion, 200), image: null }));
  const made = await db.insert(schema.ads).values(list.map(({ c, a }, i) => ({
    batchId: batchId!, brandId, position: start + i, format: isCarousel(i) ? "carousel" as const : isVideo(i) ? "video" as const : "static" as const,
    ...(isVideo(i) ? { design: { image: null, overlay: 0, layers: [], cards: beatsOf(i) } } : {}),
    ...(isCarousel(i) ? { design: { image: null, overlay: 0, layers: [], cards: a.cards.slice(0, 5).map((x) => ({ headline: clean(x.headline, 45), text: clean(x.text, 120), image: null })) } } : {}), hook: clean(a.hook, 120), primaryText: clean(a.primaryText, 1200), headline: clean(a.headline, 80),
    cta: a.cta, offer: "No offer", product: p.c.product, imageUrl: p.image,
    why: clean([c.rival != null ? `${a.borrowed || "Hook and layout"} from ${pick.rivals[c.rival].page}${pick.rivals[c.rival].days != null ? ` (ran ${pick.rivals[c.rival].days} days)` : ""}` : "", c.review != null ? (pick.reviews[c.review].kind === "need" ? `answers a need ${pick.reviews[c.review].source.split(" · ")[0]} voiced` : pick.reviews[c.review].quotable ? "proof from a customer review" : `proof from a ${pick.reviews[c.review].source} review`) : ""].filter(Boolean).join(" · ") || "Remy’s own angle", 240),
  }))).returning({ id: schema.ads.id });
  const adIds = made.map((m) => m.id);
  const sources: Record<string, MixSource> = Object.fromEntries(list.map(({ c }, i) => [adIds[i], {
    ...(c.rival != null ? { rival: { page: pick.rivals[c.rival].page, days: pick.rivals[c.rival].days, text: pick.rivals[c.rival].text.slice(0, 160), asset: pick.rivals[c.rival].asset, image: pick.rivals[c.rival].image ?? null } } : {}),
    ...(c.review != null ? { review: pick.reviews[c.review].text } : {}),
  }]));
  const was = (await read<SavedPlans>(brandId, "plans"))?.plans?.[p.key]?.mix;
  // Each ad's kind is kept, so the pipeline still says Video (or Carousel) for each ad once the page reloads.
  const kinds = (pick.formats ?? []).slice(0, combos.length);
  const one = kinds.length && kinds.every((k) => k === kinds[0]) ? kinds[0] : null;
  await savePlanChoice(brandId, p.key, { mix: { rivals: pick.rivals.map((r) => r.id), reviews: pick.reviews, pictures: pick.pictures, format: one ?? was?.format ?? null, formats: kinds, character: pick.person?.id ?? null, signal: pick.signal ?? null, at: new Date().toISOString(), made: { ...(was?.made ?? {}), ...sources } } });
  return {
    batchId: batchId!, adIds,
    // Each ad is built on its competitor ad's layout: a screenshot the brand added, or the ad's own picture on Foreplay's link.
    templateFor: list.map(({ c }, i) => { const r = c.rival != null && !isVideo(i) ? pick.rivals[c.rival] : null; return r ? r.asset ?? (r.image ? `url:${r.image}` : null) : null; }),
    refs: list.map((_, i) => (pick.pictures.length ? pick.pictures[i % pick.pictures.length] : null)),
    // Each ad's picture follows its competitor ad's camera and layout as Iris decoded them.
    directionFor: list.map(({ c }) => (c.rival != null ? direction(decodes[c.rival]) : null)),
    // A carousel's cards; each laid out on the matching card of its competitor carousel, else on that ad's own layout.
    cardsFor: list.map(({ c, a }, i) => {
      if (isVideo(i)) return a.beats.slice(0, 3).map((b) => ({ headline: clean(b.caption, 60), text: clean(b.motion, 200), scene: clean(b.scene, 300), template: null, frame: true, motion: clean(b.motion, 200) }));
      if (!isCarousel(i)) return null;
      const r = c.rival != null ? pick.rivals[c.rival] : null, base = r ? r.asset ?? (r.image ? `url:${r.image}` : null) : null;
      return a.cards.slice(0, 5).map((x, k) => ({ headline: clean(x.headline, 45), text: clean(x.text, 120), scene: clean(x.scene, 300), template: r?.kind === "carousel" && r.cards?.[k] ? `url:${r.cards[k]}` : base }));
    }),
  };
}

/**
 * One ad's picture: rendered from its concept on its competitor ad's layout (or in the look of the brand picture `ref`), put on the ad,
 * and checked by Otto against the real product. `revise` = what Otto sent an earlier render back for.
 */
export async function drawMixAd(brandId: string, memberId: string, p: PlanCard, input: { plan: unknown; i: number; ref: string | null; revise?: unknown; keep?: unknown; character?: unknown }): Promise<{ error?: string; image?: string; check?: AdCheck | null }> {
  if (!p.ads || !p.image?.startsWith("https://")) return { error: "That campaign has no ads to draw." };
  const plan = cleanPlan(input.plan), i = Math.round(Number(input.i)), c = plan?.concepts[i];
  if (!plan || !c?.adId) return { error: "Nothing to draw for this ad." };
  const [ad] = await db.select({ id: schema.ads.id }).from(schema.ads).where(and(eq(schema.ads.id, c.adId), eq(schema.ads.brandId, brandId), eq(schema.ads.batchId, p.ads.batchId)));
  if (!ad) return { error: "That ad is no longer in this campaign." };
  // After Otto's redraws: the best of the tries becomes the ad's picture again (an earlier one can outscore the last).
  if (typeof input.keep === "string" && /^[0-9a-f-]{36}$/i.test(input.keep)) {
    const [a] = await db.select({ id: schema.brandAssets.id }).from(schema.brandAssets).where(and(eq(schema.brandAssets.id, input.keep), eq(schema.brandAssets.brandId, brandId), sql`${schema.brandAssets.meta}->>'plan' = ${p.key}`));
    if (!a) return { error: "That picture isn’t one of this campaign’s." };
    await place(ad.id, c.card ?? null, `/api/assets/${a.id}`);
    return { image: `/api/assets/${a.id}` };
  }
  const ref = input.ref && /^[0-9a-f-]{36}$/i.test(input.ref) ? input.ref : null;
  const revise = (Array.isArray(input.revise) ? input.revise : []).slice(0, 4).map((v) => String(v).slice(0, 220)).filter(Boolean);
  // A video's frame: a photograph the beat opens on, 9:16 and without words — the captions and end card are added in the cut.
  const character = typeof input.character === "string" && /^[0-9a-f-]{36}$/i.test(input.character) ? input.character : null;
  const r = c.frame
    ? await shoot(brandId, memberId, { product: p.c.product, imageUrl: p.image, prompt: framePrompt(plan, c, Boolean(character)), aspect: "9:16", n: 1, model: "sunburst", referenceId: ref, characterId: character })
    // A carousel card is square (Meta shows every card 1:1); a single ad is the 4:5 feed portrait.
    : await shoot(brandId, memberId, { product: p.c.product, imageUrl: p.image, prompt: "", aspect: c.card != null ? "1:1" : "4:5", n: 1, model: "ads", referenceId: ref, characterId: character, ads: { plan, items: [{ i, ...(revise.length ? { revise } : {}) }] } });
  const id = r.made?.[0]?.id ?? r.ids[0];
  if (!id) return { error: r.error ?? "The picture didn’t come back — try again." };
  // Made for this campaign at the brand's request: shown as the ad's picture everywhere (not swapped for the Shopify photo).
  await db.update(schema.brandAssets).set({ meta: sql`${schema.brandAssets.meta} || ${JSON.stringify({ plan: p.key })}::jsonb` }).where(and(eq(schema.brandAssets.id, id), eq(schema.brandAssets.brandId, brandId)));
  await place(ad.id, c.card ?? null, `/api/assets/${id}`);
  const check = await checkShot(brandId, id, p.image, p.c.product).catch(() => null);
  return { image: `/api/assets/${id}`, check };
}

/** What the photo model is asked for a video ad's frame: the beat's scene in the ad's light and palette, calm where captions go, no words. */
function framePrompt(plan: AdPlan, c: AdConcept, person: boolean): string {
  return [
    `Cinematic advertising photograph, vertical 9:16 — the opening frame of one beat of a short video ad for ${plan.brand}. ${c.scene}`,
    c.light && `Light: ${c.light}.`, c.palette && `Palette: ${c.palette}.`,
    "Every frame of this ad shares one set, light and palette.",
    person ? "The person is exactly the one in the character sheet: same face, hair and build, shown once." : "",
    "Keep the top 14% and the bottom 25% calm and uncluttered — captions sit there.",
    "Photorealistic. No added text, captions, logos or watermarks.",
  ].filter(Boolean).join("\n").slice(0, 2400);
}

/**
 * A video ad from its drawn frames: each beat's frame becomes a 4-second clip (Higgsfield, started here, finished by `pollAdVideo`), then
 * `cutAdVideo` cuts the clips together with the captions burned in and an end card made from the real Shopify photo.
 */
export async function startAdVideo(brandId: string, p: PlanCard, adId: string): Promise<{ jobs?: VideoJob[]; error?: string }> {
  if (!p.ads) return { error: "That campaign has no ads yet." };
  const [ad] = await db.select({ format: schema.ads.format, design: schema.ads.design }).from(schema.ads).where(and(eq(schema.ads.id, adId), eq(schema.ads.brandId, brandId), eq(schema.ads.batchId, p.ads.batchId)));
  if (!ad || ad.format !== "video") return { error: "That isn’t one of this campaign’s video ads." };
  const beats = ad.design?.cards ?? [];
  const frames = beats.map((b) => /\/api\/assets\/([0-9a-f-]{36})/.exec(b.image ?? "")?.[1] ?? null);
  if (!beats.length || frames.some((f) => !f)) return { error: "A frame of this video isn’t drawn yet." };
  const out = await Promise.all(beats.map((b, k) => startVideoJob(brandId, { fromAssetId: frames[k]!, prompt: `${b.text}. Keep the camera steady and the product label readable.`, seconds: 4, res: "720p", model: "wan" })));
  const bad = out.find((x) => !x.job);
  if (bad) return { error: bad.error ?? "Higgsfield didn’t take the clip." };
  return { jobs: out.map((x) => x.job!) };
}
export async function pollAdVideo(brandId: string, memberId: string, jobs: VideoJob[]): Promise<{ clips: (string | null)[]; error?: string }> {
  const r = await Promise.all(jobs.slice(0, 3).map((j) => finishVideoJob(brandId, memberId, j).catch((e: Error) => ({ error: e.message, id: undefined }))));
  return { clips: r.map((x) => x.id ?? null), ...(r.find((x) => x.error) ? { error: r.find((x) => x.error)!.error } : {}) };
}
export async function cutAdVideo(brandId: string, memberId: string, p: PlanCard, adId: string, clips: string[]): Promise<{ video?: string; error?: string }> {
  if (!p.ads) return { error: "That campaign has no ads yet." };
  const [ad] = await db.select({ hook: schema.ads.hook, headline: schema.ads.headline, cta: schema.ads.cta, design: schema.ads.design }).from(schema.ads)
    .where(and(eq(schema.ads.id, adId), eq(schema.ads.brandId, brandId), eq(schema.ads.batchId, p.ads.batchId), eq(schema.ads.format, "video")));
  if (!ad) return { error: "That isn’t one of this campaign’s video ads." };
  const beats = ad.design?.cards ?? [], ok = clips.filter((c) => /^[0-9a-f-]{36}$/i.test(c)).slice(0, beats.length);
  if (!ok.length || ok.length < beats.length) return { error: "A clip of this video is missing." };
  const id = await getIdentity(brandId).catch(() => null);
  const r = await cutAd(brandId, memberId, {
    scenes: ok.map((clip, k) => ({ clip, seconds: 4, text: beats[k]?.headline ?? "" })), captions: true, sound: false, endCard: true,
    end: { headline: clean(ad.headline || ad.hook, 60), sub: clean(p.c.product, 80), cta: ad.cta || "Shop now", offer: "" },
    productImage: p.image?.startsWith("https://") ? p.image : null, palette: (id?.colors ?? []).map((c) => c.hex).filter(Boolean), title: clean(ad.hook, 80), product: p.c.product,
  });
  if (!r.id) return { error: r.error ?? "The cut didn’t finish — try again." };
  await db.update(schema.brandAssets).set({ meta: sql`${schema.brandAssets.meta} || ${JSON.stringify({ plan: p.key, ad: adId })}::jsonb` }).where(and(eq(schema.brandAssets.id, r.id), eq(schema.brandAssets.brandId, brandId)));
  const url = `/api/assets/${r.id}`;
  await db.execute(sql`update ads set design = jsonb_set(coalesce(design, '{}'::jsonb), '{video}', to_jsonb(${url}::text)), updated_at = now() where id = ${adId}`);
  return { video: url };
}

/**
 * A drawn picture onto its ad: the ad's picture (a fresh picture drops any earlier edit), or one card of a carousel — written in place,
 * so cards drawn at the same time never overwrite each other. The first card is also the ad's picture.
 */
async function place(adId: string, card: number | null, url: string) {
  if (card == null) { await db.update(schema.ads).set({ imageUrl: url, design: null, updatedAt: new Date() }).where(eq(schema.ads.id, adId)); return; }
  const path = `{cards,${card},image}`;
  await db.execute(sql`update ads set design = jsonb_set(design, ${path}::text[], to_jsonb(${url}::text)), updated_at = now()${card === 0 ? sql`, image_url = ${url}` : sql``}
    where id = ${adId} and jsonb_typeof(design->'cards') = 'array' and jsonb_array_length(design->'cards') > ${card}`);
}

/**
 * The pictures the brand picked, as Brand assets the image model can use: an asset is used as it is; a Shopify photo or an Instagram post
 * is copied in now (once — the same photo picked again is found by where it came from).
 */
export async function pictureAssets(brandId: string, memberId: string, keys: string[]): Promise<string[]> {
  const A = schema.brandAssets, out: string[] = [];
  for (const k of keys.slice(0, 3)) {
    if (/^[0-9a-f-]{36}$/i.test(k)) { out.push(k); continue; }
    if (k.startsWith("shopify:")) {
      const url = k.slice(8);
      if (!/^https:\/\/cdn\.shopify\.com\//.test(url)) continue;
      const [had] = await db.select({ id: A.id }).from(A).where(and(eq(A.brandId, brandId), sql`${A.meta}->>'from' = 'shopify'`, sql`${A.meta}->>'note' = ${url}`)).limit(1);
      if (had) { out.push(had.id); continue; }
      const r = await fetch(url, { cache: "no-store" }).catch(() => null);
      const mime = r?.headers.get("content-type")?.split(";")[0] ?? "";
      if (!r?.ok || !/^image\/(png|jpeg|webp)$/.test(mime)) continue;
      const data = Buffer.from(await r.arrayBuffer());
      const [row] = await saveAsset({ brandId, kind: "imagery", name: "Shopify photo", mime, size: data.byteLength, data, meta: { from: "shopify", note: url }, createdBy: memberId });
      out.push(row.id);
    } else if (k.startsWith("ig:")) {
      const post = k.slice(3);
      const [had] = await db.select({ id: A.id }).from(A).where(and(eq(A.brandId, brandId), sql`${A.meta}->'ig'->>'id' = ${post}`)).limit(1);
      if (had) { out.push(had.id); continue; }
      const r = await keepInstagramPost(brandId, memberId, post).catch(() => null);
      if (r?.id) out.push(r.id);
    }
  }
  return out;
}
