import "server-only";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { and, eq } from "drizzle-orm";
import { schema } from "../db";
import { ask, type Block } from "../ai/client";
import { readAssets } from "../assets/storage";
import { ffmpegPath, run } from "../creative/cut";
import { read, write } from "../seo/run";
import { fpAd, imageOk, type FpTags } from "./foreplay";
import { libBrief, type LibInfo } from "./libinfo";

/**
 * A competitor ad taken apart by Iris, the way a creative director studies one that kept running: the angle and the hook, who it speaks
 * to and its proof; the CAMERA (shot, angle, light, set, talent, movement); the EDIT (its beats in order, pace, the words on screen, sound);
 * the layout; and what to borrow. She sees the ad itself — the picture, every card of a carousel, or frames pulled through the whole of a
 * video with where it cuts and what it says. Foreplay's media are read from their links and never kept; the breakdown is kept 30 days.
 */
export type Decoded = {
  at: string; kind: "image" | "video" | "carousel" | "text"; seen: string; // what Iris looked at, e.g. "6 frames, 9 cuts, the transcript"
  angle: string; hook: string; audience: string; proof: string;
  camera: { shot: string; angle: string; light: string; setting: string; talent: string; movement: string };
  edit: { beats: { at: string; what: string }[]; pace: string; text: string; sound: string };
  layout: string; why: string; borrow: string[];
};
export type DecodeIn = {
  id: string; page: string; text: string; title: string | null; days: number | null; running: boolean;
  kind: "image" | "video" | "carousel" | "text"; asset: string | null; image?: string | null; video?: string | null; says?: string | null; cards?: string[];
  fid?: string | null; tags?: FpTags | null; // Foreplay's own id and its categories for the ad
};

const KEEP = 30 * 86_400_000; // Foreplay's terms: text and details kept up to 30 days
const keyOf = (id: string) => `decode:${id.slice(0, 120)}`;
/** Whole words only: a long answer ends at a word with "…", never in the middle of one. */
const cut = (v: unknown, n: number) => { const t = String(v ?? "").replace(/\s+/g, " ").trim(); if (t.length <= n) return t; const c = t.slice(0, n); return `${c.slice(0, Math.max(c.lastIndexOf(" "), n * 0.7)).replace(/[\s,;:.–-]+$/, "")}…`; };

export async function getDecoded(brandId: string, id: string): Promise<Decoded | null> {
  const d = await read<Decoded>(brandId, keyOf(id)).catch(() => null);
  return d?.at && Date.now() - Date.parse(d.at) < KEEP ? d : null;
}

/** A video read through ffmpeg straight from its link: its length, every cut (where the picture changes), and frames across it — nothing saved. */
async function watch(url: string): Promise<{ seconds: number | null; cuts: number[]; frames: { at: number; data: string }[] }> {
  const dir = await mkdtemp(join(tmpdir(), "dec-"));
  try {
    const bin = await ffmpegPath();
    const info = await run(bin, ["-hide_banner", "-i", url], 30_000).catch((e: { stderr?: string }) => ({ stderr: e.stderr ?? "" }));
    const d = /Duration: (\d+):(\d+):(\d+(?:\.\d+)?)/.exec(info.stderr);
    const seconds = d ? Number(d[1]) * 3600 + Number(d[2]) * 60 + Number(d[3]) : null;
    const scan = await run(bin, ["-hide_banner", "-t", "90", "-i", url, "-an", "-vf", "scale=240:-2,select='gt(scene,0.3)',showinfo", "-f", "null", "-"], 90_000).catch((e: { stderr?: string }) => ({ stderr: e.stderr ?? "" }));
    const cuts = [...scan.stderr.matchAll(/pts_time:([\d.]+)/g)].map((m) => Math.round(Number(m[1]) * 10) / 10).filter((t) => t > 0.2).slice(0, 60);
    const len = seconds ?? Math.max(10, (cuts.at(-1) ?? 8) + 2);
    // The opening (the hook), the first cuts, then evenly through to the end.
    const want = [0.3, 1.5, ...cuts.slice(0, 2).map((t) => t + 0.3), len * 0.35, len * 0.55, len * 0.75, Math.max(0.3, len - 0.6)];
    const times = [...new Set(want.map((t) => Math.round(Math.min(Math.max(0.3, len - 0.4), t) * 10) / 10))].sort((a, b) => a - b).slice(0, 8);
    const frames = (await Promise.all(times.map(async (t, i) => {
      const out = join(dir, `f${i}.jpg`);
      try {
        await run(bin, ["-hide_banner", "-y", "-ss", String(t), "-i", url, "-frames:v", "1", "-vf", "scale=480:-2", "-q:v", "6", out], 45_000);
        return { at: t, data: (await readFile(out)).toString("base64") };
      } catch { return null; }
    }))).filter((f): f is { at: number; data: string } => Boolean(f));
    return { seconds, cuts, frames };
  } catch { return { seconds: null, cuts: [], frames: [] }; }
  finally { await rm(dir, { recursive: true, force: true }).catch(() => undefined); }
}

const Out = z.object({
  angle: z.string().describe("The selling idea in one line: what it claims and why that should matter to the buyer"),
  hook: z.string().describe("What the first second (or first glance) does to stop the scroll — exactly what is seen and said"),
  audience: z.string().describe("Who it speaks to and the moment they are in"),
  proof: z.string().describe("What makes it believable: demo, numbers, a person, reviews, before/after, an expert — or none"),
  camera: z.object({
    shot: z.string().describe("Shot sizes and framing: macro, close-up, medium, wide; handheld selfie, top-down flat lay, product on a set…"),
    angle: z.string().describe("Camera height and angle: eye level, overhead, low angle, POV"),
    light: z.string().describe("Light source, direction, hard or soft, colour temperature"),
    setting: z.string().describe("Where it is: bathroom, studio sweep, a coloured field, outdoors…"),
    talent: z.string().describe("Who is on camera and what they do, or 'no person'"),
    movement: z.string().describe("For a video: how the camera moves (static, push in, handheld, whip pans); for a still: 'still'"),
  }),
  edit: z.object({
    beats: z.array(z.object({ at: z.string().describe("e.g. '0–2s', 'Card 2' or 'Top'"), what: z.string() })).describe("The ad's structure in order: 3–7 beats. For a still, the reading order"),
    pace: z.string().describe("For a video: cuts per second and rhythm; for a still or carousel: density and how the eye moves"),
    text: z.string().describe("Words on screen: style, size, placement, captions or headline treatment"),
    sound: z.string().describe("Voice-over, talking to camera, music, trending sound — or 'silent' / 'a still'"),
  }),
  layout: z.string().describe("Where the product, headline, proof and call to action sit; what is left empty"),
  why: z.string().describe("Why it likely kept running, in one sentence tied to what is on screen"),
  borrow: z.array(z.string()).describe("2–4 things a brand in the same category could take for its own ad — structure, camera, edit; never words, claims or brand"),
});

/** Iris decodes one competitor ad (kept 30 days per brand). `force` decodes it again. */
export async function decodeAd(brandId: string, ad: DecodeIn, force = false, meta: LibInfo | null = null): Promise<Decoded | null> {
  if (!force) { const had = await getDecoded(brandId, ad.id); if (had) return had; }
  let { image = null, video = null, says = null, cards = [] } = ad, transcript: string | null = null;
  // A Foreplay ad is read fresh by its id: today's media links, every card of a carousel, and the transcript with its times.
  if (ad.fid || ad.id.startsWith("fp:")) {
    const f = await fpAd(ad.fid ?? ad.id.slice(3)).catch(() => null);
    if (f) { image = f.image ?? image; video = f.video ?? video; cards = f.cards?.length ? f.cards : cards; says = f.transcript ?? says; transcript = f.timed ?? null; }
  }
  const blocks: Block[] = [];
  let seen = "";
  if (ad.asset && /^[0-9a-f-]{36}$/i.test(ad.asset)) {
    const [a] = await readAssets(and(eq(schema.brandAssets.id, ad.asset), eq(schema.brandAssets.brandId, brandId)));
    if (a && /^image\/(png|jpeg|webp)$/.test(a.mime)) { blocks.push({ type: "text", text: "The ad:" }, { type: "image", source: { type: "base64", media_type: a.mime as "image/png", data: Buffer.from(a.data).toString("base64") } }); seen = "the screenshot"; }
  } else if (ad.kind === "video" && video) {
    const v = await watch(video);
    if (v.frames.length) {
      v.frames.forEach((f) => blocks.push({ type: "text", text: `Frame at ${f.at}s:` }, { type: "image", source: { type: "base64", media_type: "image/jpeg", data: f.data } }));
      blocks.push({ type: "text", text: `The video is ${v.seconds ? `${Math.round(v.seconds)}s long` : "of unknown length"}; the picture cuts at: ${v.cuts.length ? v.cuts.join("s, ") + "s" : "no hard cuts found"}.` });
      seen = `${v.frames.length} frames · ${v.cuts.length} cuts${says ? " · what it says" : ""}`;
    } else if (image && (await imageOk(image))) { blocks.push({ type: "text", text: "The video's cover (the video itself couldn't be read):" }, { type: "image", source: { type: "url", url: image } }); seen = "the cover"; }
  } else if (ad.kind === "carousel" && cards.length) {
    const ok = await Promise.all(cards.slice(0, 6).map((u) => imageOk(u)));
    cards.slice(0, 6).forEach((u, i) => { if (ok[i]) blocks.push({ type: "text", text: `Card ${i + 1}:` }, { type: "image", source: { type: "url", url: u } }); });
    seen = `${ok.filter(Boolean).length} cards`;
  }
  if (!blocks.length && image && (await imageOk(image))) { blocks.push({ type: "text", text: "The ad:" }, { type: "image", source: { type: "url", url: image } }); seen = "the picture"; }
  if (!seen) seen = "the words only";
  const r = await ask("iris", {
    system: `You are Iris, Kaviar's analyst, decoding a competitor's ad for a creative team the way an agency creative director studies one that kept running. Describe exactly what is on screen — specific, visual, concrete (shot sizes, light direction, where text sits, how long each beat lasts). Every field is ONE short sentence of at most 25 words (a beat at most 18); for a carousel, describe what the cards share, naming a card only where it differs. foreplayTags is Foreplay's own reading of the ad (content type, emotions, persona) — a hint to check against what you see, never a fact over it. When metaAdLibrary is given it is Meta's own record of who the ad reached in the EU and UK: base the audience on it, with its numbers. Never guess what you can't see: write "not visible" instead. This is for learning its STRUCTURE, camera and edit — the brand will never copy its words, claims, product or people.`,
    content: [...blocks, { type: "text", text: JSON.stringify({
      advertiser: ad.page, format: ad.kind, ranDays: ad.days, stillRunning: ad.running, adText: cut(ad.text, 800), headline: ad.title,
      ...(libBrief(meta) ? { metaAdLibrary: libBrief(meta) } : {}),
      ...(ad.tags ? { foreplayTags: ad.tags } : {}),
      ...(transcript ? { transcriptWithTimes: cut(transcript, 2500) } : says ? { whatItSays: cut(says, 1500) } : {}),
    }) }],
    schema: Out, maxTokens: 3000,
  }).catch(() => null);
  if (!r) return null;
  const out: Decoded = {
    at: new Date().toISOString(), kind: ad.kind, seen,
    angle: cut(r.angle, 320), hook: cut(r.hook, 320), audience: cut(r.audience, 280), proof: cut(r.proof, 280),
    camera: { shot: cut(r.camera.shot, 280), angle: cut(r.camera.angle, 220), light: cut(r.camera.light, 240), setting: cut(r.camera.setting, 240), talent: cut(r.camera.talent, 240), movement: cut(r.camera.movement, 240) },
    edit: { beats: r.edit.beats.slice(0, 7).map((b) => ({ at: cut(b.at, 20), what: cut(b.what, 240) })), pace: cut(r.edit.pace, 240), text: cut(r.edit.text, 280), sound: cut(r.edit.sound, 240) },
    layout: cut(r.layout, 360), why: cut(r.why, 320), borrow: r.borrow.slice(0, 4).map((b) => cut(b, 220)),
  };
  await write(brandId, keyOf(ad.id), out as unknown as Record<string, unknown>);
  return out;
}

/** The parts of a decoded ad Remy builds from — the structure, camera and edit, never its words. */
export const direction = (d: Decoded | null) => (d ? {
  angle: d.angle, hook: d.hook, proof: d.proof, camera: d.camera, edit: { beats: d.edit.beats, pace: d.edit.pace, text: d.edit.text }, layout: d.layout, borrow: d.borrow,
} : null);

