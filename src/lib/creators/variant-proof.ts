import "server-only";
import { z } from "zod";
import { ask } from "../ai/client";
import { savedReviews } from "../growth/customer-reviews";
import { marketContext, metaLessons } from "../research/context";
import { fpDiscover } from "../research/foreplay";
import { thVideos } from "../research/tikhub";
import { read, write } from "../seo/run";
import { brandLiveVideos } from "./brand-view";
import { topicsOf } from "./discover";
import type { Proof } from "./variants-rules";

export type Brand = Parameters<typeof topicsOf>[0];

/**
 * What Kaviar already knows that should decide how a creator's video is re-cut, the way a good editor would ask before cutting:
 * which of the brand's creator videos did best, which competitor video ads kept running, what is being watched on TikTok, what
 * customers say, who buys, and what the brand's own ads taught. Each is read from what is saved, or kept a day once read.
 */
const n = (v: number) => v.toLocaleString("en-US");
const tidy = (t: string | null | undefined, max: number) => { const s = (t ?? "").replace(/#[\p{L}\p{N}_]+/gu, " ").replace(/\s+/g, " ").trim(); return s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s; };
const spoken = (t: string | null | undefined) => (t ?? "").split("\n").map((l) => l.replace(/^\s*[\d.]+s:\s*/, "")).join(" ").replace(/\s+/g, " ").trim();
const opening = (t: string) => tidy(t.split(/(?<=[.!?])\s/)[0] ?? "", 110);

/** The words people use for this kind of product, specific first, so ads and videos like it can be found. Asked once a product. */
async function topics(brand: Brand, product: string | null, caption: string): Promise<string[]> {
  const about = (product ?? caption).slice(0, 300), key = `ugc-topic:${about.toLowerCase().slice(0, 80)}`;
  const was = await read<{ topics?: string[] }>(brand.id, key).catch(() => null);
  if (was?.topics?.length) return was.topics;
  const r = about ? await ask("remy", { system: "You name the product category people type when they look for ads of a product like this. English, plain, 1 or 2 words each, no brand names.", content: `Brand: ${brand.name}. ${product ? "Product" : "Post"}: ${about}`, schema: z.object({ topics: z.array(z.string()).describe("Two: the specific category, then the broad one, e.g. \"face serum\", \"skincare\"") }), maxTokens: 400 }).catch(() => null) : null;
  const t = (r?.topics ?? []).map((x) => x.trim().toLowerCase()).filter((x) => x.length > 2 && x.length < 30).slice(0, 2);
  if (t.length) await write(brand.id, key, { topics: t }).catch(() => undefined);
  return t.length ? t : topicsOf(brand).slice(0, 2);
}

/** Competitor video ads of this kind that kept running: 30 days or more, one an advertiser, longest first. */
async function competitors(brand: Brand, asked: string[]): Promise<Proof[]> {
  const out: Proof[] = [], seen = new Set([brand.name.toLowerCase()]);
  for (const q of asked) {
    const r = await fpDiscover(brand.id, { q }).catch(() => null);
    for (const a of (r?.ads ?? []).filter((x) => x.format === "video" && (x.days ?? 0) >= 30).sort((x, y) => (y.days ?? 0) - (x.days ?? 0))) {
      const words = spoken(a.timed ?? a.transcript), who = a.brand.trim();
      if (words.length < 30 || !who || /top ads|ad library/i.test(who) || seen.has(who.toLowerCase())) continue; // a collection page is not an advertiser
      seen.add(who.toLowerCase());
      out.push({ kind: "competitor", label: `${who} ad, running ${n(a.days!)} days`, text: opening(words), more: `${a.seconds ? `${Math.round(a.seconds)}s long. ` : ""}${a.tags?.content.length ? `${a.tags.content.slice(0, 3).join(", ")}. ` : ""}Says: ${words.slice(0, 420)}` });
      if (out.length >= 6) return out;
    }
    if (out.length >= 3) break; // enough from the specific words; the broad ones cost more and fit less
  }
  return out;
}
async function watched(brand: Brand, asked: string[]): Promise<Proof[]> {
  const r = asked[0] ? await thVideos(brand.id, asked[0]).catch(() => null) : null;
  return (r?.posts ?? []).filter((p) => (p.views ?? 0) >= 50_000).sort((a, b) => (b.views ?? 0) - (a.views ?? 0)).slice(0, 4)
    .map((p): Proof => { const words = spoken(p.said); return { kind: "tiktok", label: `@${p.author.replace(/^@/, "")} on TikTok, ${n(p.views!)} views`, text: words ? opening(words) : tidy(p.text, 110), ...(words ? { more: `Says: ${words.slice(0, 300)}` } : {}) }; }).filter((p) => p.text);
}
/** The brand's other creator videos, by how many people reacted. The smallest are left out: a rate on a few hundred views says little. */
async function siblings(brandId: string, post: string): Promise<Proof[]> {
  return (await brandLiveVideos(brandId)).filter((p) => p.id !== post && (p.stat?.views ?? 0) >= 500)
    .map((p) => { const s = p.stat!, views = s.views!, rate = ((s.likes ?? 0) + (s.comments ?? 0) + (s.shares ?? 0) + (s.saves ?? 0)) / views; return { p, views, rate }; })
    .sort((a, b) => b.views * b.rate - a.views * a.rate).slice(0, 5)
    .map(({ p, views, rate }): Proof => ({ kind: "creator", label: `${p.handle}, ${n(views)} views, ${(rate * 100).toFixed(1)}% reacted`, text: tidy(p.stat?.caption, 110) })).filter((p) => p.text);
}

export async function gatherProof(brand: Brand, v: { post: string; product: string | null; caption: string }): Promise<Proof[]> {
  const asked = await topics(brand, v.product, v.caption);
  const [own, rivals, tt, reviews, market, lessons] = await Promise.all([
    siblings(brand.id, v.post).catch(() => []), competitors(brand, asked), watched(brand, asked), savedReviews(brand.id).catch(() => null),
    marketContext(brand.id, v.product).catch(() => null), metaLessons(brand.id).catch(() => []),
  ]);
  return [
    ...own, ...rivals, ...tt,
    ...(reviews?.reviews ?? []).slice(0, 8).map((r): Proof => ({ kind: "review", label: `Customer, ${r.source}`, text: r.text.slice(0, 300) })),
    ...(market?.buyers ?? []).slice(0, 4).map((b): Proof => ({ kind: "buyer", label: `Buyer: ${b.name}`, text: tidy(`${b.need}. ${b.message}`, 200) })),
    ...lessons.slice(0, 5).map((l): Proof => ({ kind: "lesson", label: "From your own ads", text: tidy(l, 200) })),
  ];
}
