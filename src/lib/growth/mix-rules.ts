/**
 * How a campaign's ads are mixed from what the brand picks: each ad takes its hook and its layout from one competitor ad that kept
 * running — a competitor paying for an ad week after week is the nearest public sign that it sells — and its proof from one thing a
 * real customer said. Several picks make the variations a test needs. Pure (tested).
 */
export type Combo = { rival: number | null; review: number | null };
export const MIX_MAX = 6;
/** A competitor ad that ran a month or more is one they kept paying for. */
export const PROVEN_DAYS = 30;

/** How many ads to make by default: one for each pairing of the picks, at least two (a test needs two), at most six. */
export function mixCount(rivals: number, reviews: number): number {
  const pairs = rivals && reviews ? rivals * reviews : Math.max(rivals, reviews);
  return Math.min(MIX_MAX, Math.max(2, pairs || 3));
}

/**
 * Which competitor ad and which review each of `n` ads is built from. Every pick is used before any is used twice, and no pairing
 * repeats until every pairing has been made.
 */
export function mixCombos(rivals: number, reviews: number, n: number): Combo[] {
  const out: Combo[] = [], useR: number[] = Array(rivals).fill(0), useV: number[] = Array(reviews).fill(0), seen = new Map<string, number>();
  for (let k = 0; k < Math.max(0, n); k++) {
    if (!rivals && !reviews) { out.push({ rival: null, review: null }); continue; }
    if (!reviews) { out.push({ rival: k % rivals, review: null }); continue; }
    if (!rivals) { out.push({ rival: null, review: k % reviews }); continue; }
    let best: [number, number] = [0, 0], score = Infinity;
    for (let r = 0; r < rivals; r++) for (let v = 0; v < reviews; v++) {
      const s = (seen.get(`${r}:${v}`) ?? 0) * 1000 + useR[r] + useV[v];
      if (s < score) { score = s; best = [r, v]; }
    }
    const [r, v] = best;
    useR[r]++; useV[v]++; seen.set(`${r}:${v}`, (seen.get(`${r}:${v}`) ?? 0) + 1);
    out.push({ rival: r, review: v });
  }
  return out;
}

/** How long a competitor ad ran, in days: to the day it stopped, or to today while it still runs. */
export function daysRan(start: string | null | undefined, stop: string | null | undefined, today = new Date()): number | null {
  if (!start) return null;
  const a = Date.parse(start), b = stop ? Date.parse(stop) : today.getTime();
  return Number.isFinite(a) && Number.isFinite(b) ? Math.max(0, Math.floor((b - a) / 86_400_000)) : null;
}

/** Reviews as the brand pasted them: one per line (or per blank-line block), trimmed, quotes taken off, no repeats, none too short to say anything. */
export function splitReviews(text: string): string[] {
  const parts = text.includes("\n\n") ? text.split(/\n\s*\n/) : text.split(/\n/);
  const out: string[] = [];
  for (const p of parts) {
    const v = p.replace(/\s+/g, " ").trim().replace(/^[“"'‘]+|[”"'’]+$/g, "").trim();
    if (v.length >= 8 && !out.some((x) => x.toLowerCase() === v.toLowerCase())) out.push(v.slice(0, 400));
  }
  return out;
}
