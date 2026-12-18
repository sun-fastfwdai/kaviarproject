/** When a TikTok or Instagram file link stops working, in ms: it is written in the link (`x-expires`, or `oe` in hex). Null when it isn't. */
export function linkEnds(u: string | null | undefined): number | null {
  try {
    const q = new URL(u ?? "").searchParams, t = q.get("x-expires"), ig = q.get("oe"), n = t ? Number(t) : ig && /^[0-9a-f]{6,10}$/i.test(ig) ? parseInt(ig, 16) : NaN;
    return Number.isFinite(n) && n > 0 ? n * 1000 : null;
  } catch { return null; }
}
