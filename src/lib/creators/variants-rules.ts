/**
 * Ad variations from a creator's video: the rules, with no database or network, so they can be tested.
 * The creator stays real: every ad is cut from their own video, and the words on it are theirs (only a misheard name is spelled right).
 * Our own words appear only as the text at the top, which is clearly ours.
 */

/** One caption line of the original video, in seconds. */
export type Cue = { from: number; to: number; text: string };
/** A stretch of the original video. */
export type Part = { from: number; to: number };
export type Kind = "opening" | "message" | "winner" | "proof" | "short" | "best";
/** What each kind of cut is called on screen. */
export const KIND: Record<Kind, string> = { opening: "New opening", message: "For one buyer", winner: "Proven format", proof: "Customer’s words", short: "Short cut", best: "Best moments" };
/**
 * Something Kaviar already knows that a plan can lean on: how the brand's other creator videos did, competitor ads that kept running,
 * what is being watched on TikTok, customers' words, buyers from research, lessons from the brand's own ads.
 */
export type Proof = { kind: "creator" | "competitor" | "tiktok" | "review" | "buyer" | "lesson"; label: string; text: string; more?: string };
export type Variant = {
  kind: Kind; name: string; why: string;
  hook: string; // our text at the top for the first seconds; may be empty
  parts: Part[]; captions: boolean;
  text: string; headline: string; // the ad's copy on Meta
  basis?: number | null; // which proof it leans on, by position
  thumb?: string | null; // its first frame, small, for the plan
};

const MIN_PART = 0.8, MIN_AD = 4, MAX_AD = 60, MAX_PARTS = 6;
const round = (n: number) => Math.round(n * 100) / 100;

/** A WebVTT caption file as cues with start and end. */
export function vttCues(vtt: string): Cue[] {
  const out: Cue[] = [];
  const t = (h: string | undefined, m: string, s: string, ms: string) => Number(h ?? 0) * 3600 + Number(m) * 60 + Number(s) + Number(ms) / 1000;
  for (const block of vtt.replace(/\r/g, "").split(/\n\n+/)) {
    const m = block.match(/(?:(\d+):)?(\d{1,2}):(\d{2})\.(\d{3})\s*-->\s*(?:(\d+):)?(\d{1,2}):(\d{2})\.(\d{3})/);
    const text = block.split("\n").filter((l) => l && !l.includes("-->") && !/^(WEBVTT|NOTE|\d+$)/.test(l)).join(" ").replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
    if (m && text) out.push({ from: round(t(m[1], m[2], m[3], m[4])), to: round(t(m[5], m[6], m[7], m[8])), text });
  }
  return out.sort((a, b) => a.from - b.from);
}

/** Spell names right in the creator's words (TikTok hears "RAUME" as "Rom"): whole words only, nothing else changes. */
export function respell(text: string, fixes: { heard: string; meant: string }[]): string {
  let s = text;
  for (const f of fixes) {
    const heard = f.heard.trim();
    if (!heard || heard.length > 40 || !f.meant.trim()) continue;
    s = s.replace(new RegExp(`(?<![\\p{L}\\p{N}])${heard.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "giu"), f.meant.trim());
  }
  return s;
}

/**
 * A part never starts or ends in the middle of a sentence: an edge inside a caption line moves out to that line's start or end.
 * Then it is kept inside the video, and parts shorter than a moment are dropped.
 */
export function snap(parts: Part[], cues: Cue[], seconds: number): Part[] {
  return parts.map((p) => {
    let from = Math.max(0, Math.min(p.from, p.to)), to = Math.min(seconds, Math.max(p.from, p.to));
    const a = cues.find((c) => from > c.from + 0.05 && from < c.to - 0.05), b = cues.find((c) => to > c.from + 0.05 && to < c.to - 0.05);
    if (a) from = a.from;
    if (b) to = Math.min(seconds, b.to + 0.15);
    return { from: round(Math.max(0, from - (a ? 0.1 : 0))), to: round(to) };
  }).filter((p) => p.to - p.from >= MIN_PART).slice(0, MAX_PARTS);
}

export const lengthOf = (parts: Part[]) => round(parts.reduce((n, p) => n + (p.to - p.from), 0));

/** A plan the model wrote, made safe: real parts of the video, a sane length, short words. Null when nothing usable is left. */
export function clean(v: Variant, cues: Cue[], seconds: number): Variant | null {
  const parts = snap(v.parts, cues, seconds);
  const len = lengthOf(parts);
  if (!parts.length || len < MIN_AD || len > MAX_AD) return null;
  return {
    kind: v.kind, name: v.name.trim().slice(0, 60) || "Variation", why: v.why.trim().slice(0, 280),
    hook: v.hook.replace(/\s+/g, " ").trim().slice(0, 60), parts, captions: Boolean(v.captions && cues.length),
    text: v.text.trim().slice(0, 500), headline: v.headline.trim().slice(0, 60), basis: v.basis ?? null, thumb: v.thumb ?? null,
  };
}

/** A customer's words on an ad must really be a customer's: the quote has to be in one of the reviews, letter case and punctuation aside. */
export function quoted(hook: string, reviews: string[]): boolean {
  const flat = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim(), q = flat(hook);
  return q.length >= 8 && reviews.some((r) => ` ${flat(r)} `.includes(` ${q} `));
}

/** The first thing said in an ad: what a viewer hears before deciding to stay. */
export const opensWith = (parts: Part[], cues: Cue[]) => timeline(parts, cues)[0]?.text ?? null;

/** The creator's own words, placed on the new ad's timeline: each line where its part lands, cut to the part. */
export function timeline(parts: Part[], cues: Cue[]): Cue[] {
  const out: Cue[] = [];
  let at = 0;
  for (const p of parts) {
    for (const c of cues) {
      const from = Math.max(c.from, p.from), to = Math.min(c.to, p.to);
      if (to - from >= 0.3) out.push({ from: round(at + from - p.from), to: round(at + to - p.from), text: c.text });
    }
    at += p.to - p.from;
  }
  return out;
}

/** A line split into short pieces shown one after another, so captions stay big and never run off the side. */
export function pieces(c: Cue, max = 26): Cue[] {
  const words = c.text.split(" ").filter(Boolean), lines: string[] = [];
  let cur = "";
  for (const w of words) { if (cur && (cur + " " + w).length > max) { lines.push(cur); cur = w; } else cur = cur ? `${cur} ${w}` : w; }
  if (cur) lines.push(cur);
  const total = lines.reduce((n, l) => n + l.length, 0) || 1, span = c.to - c.from;
  let at = c.from;
  return lines.map((l) => { const d = span * (l.length / total); const piece = { from: round(at), to: round(at + d), text: l }; at += d; return piece; });
}

/** The text at the top as one line, or two of about the same length, so no word is left alone on the second. */
export function hookLines(hook: string, max = 22): string[] {
  const words = hook.split(" ").filter(Boolean), whole = words.join(" ");
  if (whole.length <= max || words.length < 2) return whole ? [whole] : [];
  let best = 1, gap = Infinity;
  for (let i = 1; i < words.length; i++) { const d = Math.abs(words.slice(0, i).join(" ").length - words.slice(i).join(" ").length); if (d < gap) { gap = d; best = i; } }
  return [words.slice(0, best).join(" "), words.slice(best).join(" ")];
}

/** Words laid over the ad: where they sit (from the top) and when they show. Their pictures are ffmpeg's inputs after the parts. */
export type Over = { y: number; from: number; to: number };
export const overlays = (hook: string[], captions: Cue[], h: number): Over[] => [
  ...(hook.length ? [{ y: Math.round(h * 0.11), from: 0, to: 3 }] : []),
  ...captions.map((c) => ({ y: Math.round(h * 0.63), from: c.from, to: c.to })),
];

/** The video opened once for each part, each starting at its own moment. Opened only once, an ad that starts late in the video
 *  makes ffmpeg hold every frame before that in memory (over a gigabyte), and repeat frames until the ad is far too long. */
export const partInputs = (src: string, parts: Part[]): string[] => parts.flatMap((p) => ["-threads", "2", "-ss", String(p.from), "-t", String(round(p.to - p.from)), "-i", src]);

/** The ffmpeg filter for one ad, after partInputs: the parts joined with their own sound, sized to the frame, with the words laid over. */
export function filterGraph(v: { parts: Part[]; over: Over[]; w: number; h: number; audio: boolean }): string {
  const { parts, over, w, h } = v, f: string[] = [];
  parts.forEach((p, i) => {
    f.push(`[${i}:v]setpts=PTS-STARTPTS,scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h},fps=30,setsar=1,format=yuv420p[v${i}]`);
    f.push(v.audio ? `[${i}:a]asetpts=PTS-STARTPTS,aresample=48000,aformat=channel_layouts=stereo[a${i}]` : `anullsrc=r=48000:cl=stereo,atrim=0:${round(p.to - p.from)}[a${i}]`);
  });
  f.push(`${parts.map((_, i) => `[v${i}][a${i}]`).join("")}concat=n=${parts.length}:v=1:a=1[o0][a]`);
  over.forEach((o, i) => f.push(`[o${i}][${parts.length + i}:v]overlay=0:${o.y}:enable='between(t,${o.from},${o.to})'[o${i + 1}]`));
  f.push(`[o${over.length}]format=yuv420p[v]`);
  return f.join(";");
}
