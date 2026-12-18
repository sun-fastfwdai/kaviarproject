import "server-only";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { db, schema } from "../db";
import { ask, type Block } from "../ai/client";
import { readAssets, saveAsset } from "../assets/storage";
import { ffmpegPath, run } from "../creative/cut";
import { read, write } from "../seo/run";
import { thFetch, thVideoFile } from "../research/tikhub";
import { readLivePost } from "./performance";
import { brandLiveVideos, type BrandLivePost } from "./brand-view";
import { clean, filterGraph, hookLines, pieces, respell, texts, timeline, vttCues, type Cue, type Kind, type Variant } from "./variants-rules";

/**
 * Ads cut from a creator's live video. The team picks a video; Kaviar keeps a copy of it, reads its words and where it cuts, Remy plans
 * ten ads from it, and each is cut here with ffmpeg and saved as an ordinary video ad: it shows in Ad Campaigns › Ads, goes into a
 * campaign and onto Meta like any other. The creator stays real: only their own footage and their own words, spelled right.
 */
const FONT = join(process.cwd(), "src/lib/creative/fonts/Poppins-Bold.ttf");
const MAX_FILE = 200 * 1024 * 1024;
const B = { brand: (id: string) => eq(schema.ads.brandId, id) };

/** What Kaviar knows about one creator video once it is read: its own copy, length, sound, words and cuts. */
export type SourceRead = { post: string; asset: string; seconds: number; w: number; h: number; audio: boolean; cues: Cue[]; cuts: number[]; caption: string; views: number | null; handle: string; creator: string; campaign: string; campaignId: string; url: string };
type Plan = { at: string; post: string; fixes: { heard: string; meant: string }[]; variants: Variant[]; product: string | null };
const readKey = (post: string) => `ugc-read:${post}`, planKey = (batch: string) => `ugc-plan:${batch}`;

async function probe(bin: string, file: string) {
  const out = await run(bin, ["-hide_banner", "-i", file], 30_000).catch((e: { stderr?: string }) => ({ stderr: e.stderr ?? "" }));
  const d = /Duration: (\d+):(\d+):(\d+(?:\.\d+)?)/.exec(out.stderr), v = /Video:.*?(\d{3,5})x(\d{3,5})/.exec(out.stderr);
  return { seconds: d ? Number(d[1]) * 3600 + Number(d[2]) * 60 + Number(d[3]) : 0, w: v ? Number(v[1]) : 720, h: v ? Number(v[2]) : 1280, audio: /Audio:/.test(out.stderr) };
}
async function cutsOf(bin: string, file: string): Promise<number[]> {
  const scan = await run(bin, ["-hide_banner", "-t", "180", "-i", file, "-an", "-vf", "scale=240:-2,select='gt(scene,0.3)',showinfo", "-f", "null", "-"], 120_000).catch((e: { stderr?: string }) => ({ stderr: e.stderr ?? "" }));
  return [...scan.stderr.matchAll(/pts_time:([\d.]+)/g)].map((m) => Math.round(Number(m[1]) * 10) / 10).filter((t) => t > 0.2).slice(0, 80);
}

/** One of the brand's live creator videos, by its post id. */
async function postOf(brandId: string, post: string): Promise<BrandLivePost | null> {
  return (await brandLiveVideos(brandId)).find((p) => p.id === post) ?? null;
}

/** Read a creator video once and keep it: our own copy (TikTok's links expire), its length and sound, its captions and its cuts. */
export async function readSource(brand: { id: string }, memberId: string, post: string): Promise<SourceRead | { error: string }> {
  const p = await postOf(brand.id, post);
  if (!p) return { error: "That video isn’t on one of this brand’s creator campaigns." };
  const had = await read<SourceRead>(brand.id, readKey(post)).catch(() => null);
  if (had?.asset) {
    const [ok] = await db.select({ id: schema.brandAssets.id }).from(schema.brandAssets).where(and(eq(schema.brandAssets.id, had.asset), eq(schema.brandAssets.brandId, brand.id))).limit(1);
    if (ok) return had;
  }
  // The file and its captions, read fresh.
  const tt = /tiktok\.com/i.test(p.url) ? await thVideoFile(p.url).catch(() => null) : null;
  const ig = tt ? null : await readLivePost(p.url).catch(() => null);
  const fileUrl = tt?.file ?? ig?.video ?? null;
  if (!fileUrl) return { error: "Couldn’t get this video’s file. It may be private or deleted." };
  const bytes = tt ? await thFetch(fileUrl, MAX_FILE) : await fetch(fileUrl, { cache: "no-store", signal: AbortSignal.timeout(90_000) }).then(async (r) => (r.ok ? Buffer.from(await r.arrayBuffer()) : null)).catch(() => null);
  if (!bytes?.length || bytes.length > MAX_FILE) return { error: "Couldn’t download this video." };
  const vtt = tt?.captions ? await thFetch(tt.captions, 512 * 1024).catch(() => null) : null;
  const bin = await ffmpegPath(), dir = await mkdtemp(join(tmpdir(), "ugc-"));
  try {
    const file = join(dir, "src.mp4");
    await writeFile(file, bytes);
    const [info, cuts] = await Promise.all([probe(bin, file), cutsOf(bin, file)]);
    if (!info.seconds) return { error: "Couldn’t read this video." };
    const [row] = await saveAsset({ brandId: brand.id, kind: "video", name: `${p.handle} · original`.slice(0, 120), mime: "video/mp4", size: bytes.length, data: bytes, createdBy: memberId,
      meta: { seconds: Math.round(info.seconds), ugc: { post, role: "source" } } });
    const out: SourceRead = { post, asset: row.id, seconds: Math.round(info.seconds * 100) / 100, w: info.w, h: info.h, audio: info.audio, cues: vtt ? vttCues(vtt.toString("utf8")).filter((c) => c.from < info.seconds) : [], cuts,
      caption: tt?.caption ?? ig?.caption ?? p.stat?.caption ?? "", views: tt?.views ?? p.stat?.views ?? null, handle: p.handle, creator: p.creator, campaign: p.campaign, campaignId: p.campaignId, url: p.url };
    await write(brand.id, readKey(post), out as unknown as Record<string, unknown>);
    return out;
  } finally { await rm(dir, { recursive: true, force: true }).catch(() => undefined); }
}

/** Frames through the video with their times, small, for Remy to see. */
async function frames(bin: string, file: string, s: SourceRead): Promise<{ at: number; data: string }[]> {
  const len = s.seconds, want = [0.4, 1.6, ...s.cuts.slice(0, 3).map((t) => t + 0.3), len * 0.3, len * 0.45, len * 0.6, len * 0.75, len - 0.8];
  const times = [...new Set(want.map((t) => Math.round(Math.min(Math.max(0.3, len - 0.4), t) * 10) / 10))].sort((a, b) => a - b).slice(0, 10);
  return (await Promise.all(times.map(async (t, i) => {
    const out = file.replace(/src\.mp4$/, `f${i}.jpg`);
    try { await run(bin, ["-hide_banner", "-y", "-ss", String(t), "-i", file, "-frames:v", "1", "-vf", "scale=360:-2", "-q:v", "6", out], 45_000); return { at: t, data: (await readFile(out)).toString("base64") }; }
    catch { return null; }
  }))).filter((f): f is { at: number; data: string } => Boolean(f));
}

const Out = z.object({
  ownCaptions: z.boolean().describe("True when any frame shows the creator's own on-screen captions or words (their spoken words written on the video)"),
  fixes: z.array(z.object({ heard: z.string(), meant: z.string() })).describe("Names the automatic captions misheard, e.g. the brand or a product, and the right spelling. Spelling only; empty if none."),
  variants: z.array(z.object({
    kind: z.enum(["opening", "message", "short", "best"]),
    name: z.string().describe("2 to 5 words naming the idea, e.g. \"Opens on the glow\""),
    why: z.string().describe("One sentence: why this cut might win"),
    hook: z.string().describe("Our text at the top for the first 3 seconds: 6 words at most, or empty"),
    parts: z.array(z.object({ from: z.number(), to: z.number() })).describe("Stretches of the original, in seconds, in the order they play"),
    captions: z.boolean().describe("Burn the creator's own words in as captions"),
    text: z.string().describe("The ad's primary text on Meta: one or two short sentences"),
    headline: z.string().describe("The ad's headline on Meta: 6 words at most"),
  })),
});

const SYSTEM = `You are Remy, Kaviar's creative director. You turn one creator's video into 10 Meta ads (Reels and Stories, 9:16) by re-cutting it.
The creator stays real: you only choose which stretches of their video play and in what order. You never add words to their mouth.
Make exactly 10:
- 4 "opening": each opens on a different strong moment of the video (the result on their skin, the problem, the product in hand, a surprising line), then continues in a sensible order.
- 3 "message": the same strong cut, each with a different text at the top for a different buyer.
- 2 "short": one of about 6 to 8 seconds, one of about 15 seconds.
- 1 "best": the best 20 to 30 seconds of the whole video.
Parts: times in seconds from the original video. Start and end each part at the edge of a caption line or at a picture cut, never in the middle of a sentence. Each part at least 1 second, at most 5 parts, 6 to 35 seconds in all. Every ad shows the product being used or named.
Hook: our own text, 6 words at most, plain and specific, true to what the video shows or says. No medical or cure claims, no prices or offers unless the creator says them, no emoji, no exclamation marks. Leave it empty when the opening speaks for itself.
Captions: true, unless the video already shows its spoken words as on-screen text (look closely at every frame: single animated words count). Then answer ownCaptions true and set captions false everywhere.
Text and headline: in the brand's voice, true to what the creator says; no claims beyond it.
Fixes: if the automatic captions misheard a name (the brand, a product), give the heard word and the right spelling.`;

/** Remy's ten ads for one video, made safe: real parts of it, no mid-sentence cuts, sane lengths. */
async function plan(s: SourceRead, brand: { name: string }, product: string | null, shots: { at: number; data: string }[]): Promise<Plan | null> {
  const blocks: Block[] = [];
  shots.forEach((f) => blocks.push({ type: "text", text: `Frame at ${f.at}s:` }, { type: "image", source: { type: "base64", media_type: "image/jpeg", data: f.data } }));
  const words = s.cues.map((c) => `${c.from.toFixed(1)}–${c.to.toFixed(1)}: ${c.text}`).join("\n");
  const r = await ask("remy", {
    system: SYSTEM,
    content: [...blocks, { type: "text", text: [
      `Brand: ${brand.name}${product ? `. Product: ${product}` : ""}.`,
      `Creator: ${s.creator} (${s.handle}), ${s.views != null ? `${s.views.toLocaleString("en-US")} views` : "views unknown"}.`,
      `Video: ${s.seconds.toFixed(1)} seconds. Picture cuts at: ${s.cuts.length ? s.cuts.join("s, ") + "s" : "none found"}.`,
      `The creator's post caption: ${s.caption.slice(0, 600) || "—"}`,
      words ? `What they say, with times:\n${words.slice(0, 6000)}` : "No captions: choose from what the frames show.",
    ].join("\n") }],
    schema: Out, maxTokens: 8000,
  }).catch(() => null);
  if (!r) return null;
  const fixes = r.fixes.filter((f) => f.heard.trim() && f.meant.trim() && f.heard.trim().toLowerCase() !== f.meant.trim().toLowerCase()).slice(0, 6);
  // The creator already wrote their words on the video: a second set of captions would repeat them.
  const variants = r.variants.map((v) => clean({ ...v, captions: v.captions && !r.ownCaptions }, s.cues, s.seconds)).filter((v): v is Variant => Boolean(v)).slice(0, 12);
  return variants.length ? { at: new Date().toISOString(), post: s.post, fixes, variants, product } : null;
}

const KIND: Record<Kind, string> = { opening: "New opening", message: "New message", short: "Shorter cut", best: "Best moments" };

/** Step one: read the video and plan its ads. The ads are then cut one request at a time with `cutVariant`. */
export async function startVariants(brand: { id: string; name: string }, member: { id: string }, post: string): Promise<{ batch: string; names: string[] } | { error: string }> {
  const s = await readSource(brand, member.id, post);
  if ("error" in s) return s;
  const [file] = await readAssets(and(eq(schema.brandAssets.id, s.asset), eq(schema.brandAssets.brandId, brand.id)), 1);
  if (!file) return { error: "Kaviar’s copy of this video is missing. Try again." };
  const [kb] = await db.select({ info: schema.kayCampaignBriefs.productInfo }).from(schema.kayCampaignBriefs).where(eq(schema.kayCampaignBriefs.campaignId, s.campaignId)).limit(1);
  const product = ((kb?.info as { name?: string } | null)?.name ?? "").trim() || null;
  const bin = await ffmpegPath(), dir = await mkdtemp(join(tmpdir(), "ugc-"));
  let p: Plan | null = null;
  try { const f = join(dir, "src.mp4"); await writeFile(f, file.data); p = await plan(s, brand, product, await frames(bin, f, s)); }
  finally { await rm(dir, { recursive: true, force: true }).catch(() => undefined); }
  if (!p) return { error: "Remy couldn’t plan ads from this video. Try again." };
  const [b] = await db.insert(schema.adBatches).values({
    brandId: brand.id, signal: null, title: `UGC · ${s.handle}`.slice(0, 120), brief: `${p.variants.length} ads cut from ${s.creator}’s video (${s.handle}${s.views != null ? `, ${s.views.toLocaleString("en-US")} views` : ""}).`,
    audience: "", evidence: [["Creator", s.handle], ["Views", s.views != null ? s.views.toLocaleString("en-US") : "—"], ["Video", s.url], ["Campaign", s.campaign]], createdBy: member.id,
  }).returning({ id: schema.adBatches.id });
  await write(brand.id, planKey(b.id), p as unknown as Record<string, unknown>);
  return { batch: b.id, names: p.variants.map((v) => v.name) };
}

/** Step two, once per ad: cut variation `i` of a batch and save it as a video ad waiting for review. */
export async function cutVariant(brand: { id: string }, member: { id: string }, batch: string, i: number): Promise<{ ad: string; name: string } | { error: string }> {
  const [b] = await db.select({ id: schema.adBatches.id }).from(schema.adBatches).where(and(eq(schema.adBatches.id, batch), eq(schema.adBatches.brandId, brand.id))).limit(1);
  const p = b ? await read<Plan>(brand.id, planKey(batch)).catch(() => null) : null;
  const v = p?.variants[i];
  if (!p || !v) return { error: "That ad isn’t in this plan." };
  const s = await read<SourceRead>(brand.id, readKey(p.post)).catch(() => null);
  const [file] = s ? await readAssets(and(eq(schema.brandAssets.id, s.asset), eq(schema.brandAssets.brandId, brand.id)), 1) : [];
  if (!s || !file) return { error: "Kaviar’s copy of this video is missing. Make the ads again." };
  const [done] = await db.select({ id: schema.ads.id }).from(schema.ads).where(and(B.brand(brand.id), eq(schema.ads.batchId, batch), eq(schema.ads.position, i))).limit(1);
  if (done) return { ad: done.id, name: v.name };
  // Captions are the creator's own words, with misheard names spelled right, in short pieces.
  const caps = v.captions ? timeline(v.parts, s.cues.map((c) => ({ ...c, text: respell(c.text, p.fixes) }))).flatMap((c) => pieces(c)) : [];
  const hook = hookLines(v.hook), w = s.w >= 1080 ? 1080 : 720, h = Math.round((w * 16) / 9 / 2) * 2;
  const bin = await ffmpegPath(), dir = await mkdtemp(join(tmpdir(), "ugc-"));
  try {
    const src = join(dir, "src.mp4"), out = join(dir, "ad.mp4"), cover = join(dir, "cover.jpg");
    await writeFile(src, file.data);
    const words = texts(hook, caps);
    await Promise.all(words.map((t, n) => writeFile(join(dir, `t${n}.txt`), t)));
    const graph = filterGraph({ parts: v.parts, captions: caps, hook, w, h, audio: s.audio, font: FONT, file: (n) => join(dir, `t${n}.txt`) });
    try { await run(bin, ["-hide_banner", "-y", "-i", src, "-filter_complex", graph, "-map", "[v]", "-map", "[a]", "-c:v", "libx264", "-preset", "veryfast", "-crf", "21", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart", out], 280_000); }
    catch (e) { console.error("ugc cut", (e as { stderr?: string }).stderr?.slice(-800)); return { error: "This ad couldn’t be cut. Try again." }; }
    await run(bin, ["-hide_banner", "-y", "-ss", "0.6", "-i", out, "-frames:v", "1", "-q:v", "3", cover], 60_000);
    const [vid, pic] = await Promise.all([readFile(out), readFile(cover)]);
    const seconds = Math.round(v.parts.reduce((n, x) => n + x.to - x.from, 0));
    const [va] = await saveAsset({ brandId: brand.id, kind: "video", name: `${s.handle} · ${v.name}`.slice(0, 120), mime: "video/mp4", size: vid.length, data: vid, createdBy: member.id, meta: { seconds, ai: true, ugc: { post: p.post, role: "ad" } } });
    const [ca] = await saveAsset({ brandId: brand.id, kind: "imagery", name: `${s.handle} · ${v.name} · cover`.slice(0, 120), mime: "image/jpeg", size: pic.length, data: pic, createdBy: member.id, meta: { ugc: { post: p.post, role: "cover" } } });
    const [ad] = await db.insert(schema.ads).values({
      batchId: batch, brandId: brand.id, position: i, format: "video", hook: (v.hook || v.name).slice(0, 200), primaryText: v.text || v.hook || v.name, headline: v.headline || v.name,
      cta: "Shop now", offer: "", product: p.product, imageUrl: `/api/assets/${ca.id}`, why: `${KIND[v.kind]}. ${v.why}`.slice(0, 400), status: "review",
      design: { image: `/api/assets/${ca.id}`, overlay: 0, layers: [], video: `/api/assets/${va.id}`, ugc: { post: p.post, handle: s.handle, creator: s.creator, kind: v.kind, name: v.name, seconds, parts: v.parts } },
    }).returning({ id: schema.ads.id });
    return { ad: ad.id, name: v.name };
  } finally { await rm(dir, { recursive: true, force: true }).catch(() => undefined); }
}

/** Every ad cut from a creator video, newest first, with the video it came from. */
export type UgcAdRow = { id: string; batch: string; post: string; handle: string; creator: string; kind: Kind; name: string; seconds: number; hook: string; why: string; video: string; cover: string | null; status: "review" | "approved" | "rejected" };
export async function ugcAds(brandId: string): Promise<UgcAdRow[]> {
  const A = schema.ads;
  const rows = await db.select({ id: A.id, batch: A.batchId, hook: A.hook, why: A.why, status: A.status, image: A.imageUrl, design: A.design }).from(A)
    .where(and(B.brand(brandId), sql`${A.design} ? 'ugc'`, inArray(A.status, ["review", "approved"]))).orderBy(desc(A.updatedAt)).limit(300);
  return rows.flatMap((r) => {
    const u = r.design?.ugc, video = r.design?.video;
    return u && video ? [{ id: r.id, batch: r.batch, post: u.post, handle: u.handle, creator: u.creator, kind: u.kind as Kind, name: u.name, seconds: u.seconds, hook: r.hook, why: r.why, video, cover: r.image, status: r.status }] : [];
  });
}

/** Keep or drop an ad made here. Dropped ads leave every list; placed ads are never changed. */
export async function setUgcStatus(brandId: string, id: string, status: "approved" | "rejected" | "review"): Promise<void> {
  await db.update(schema.ads).set({ status, updatedAt: new Date() }).where(and(B.brand(brandId), eq(schema.ads.id, id), sql`${schema.ads.design} ? 'ugc'`));
}
