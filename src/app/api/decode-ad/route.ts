import { NextResponse, type NextRequest } from "next/server";
import { requireMember } from "@/lib/auth";
import { aiReady } from "@/lib/ai/client";
import { getBrand } from "@/lib/queries/brands";
import { decodeAd, getDecoded, type DecodeIn } from "@/lib/research/decode";
import { libInfoSoon } from "@/lib/research/libinfo";
import type { FpTags } from "@/lib/research/foreplay";

export const maxDuration = 300; // a video is watched through ffmpeg (frames and cuts) before Iris reads it

// Media are read only from where competitor ads live: Foreplay's storage and Meta's CDN.
const HOSTS = /^https:\/\/([a-z0-9-]+\.)*(foreplay\.co|storage\.googleapis\.com|fbcdn\.net|cdninstagram\.com)\//i;
const url = (v: unknown) => (typeof v === "string" && v.length < 2000 && HOSTS.test(v) ? v : null);
const list = (v: unknown, k: number) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").map((x) => x.slice(0, 40)).slice(0, k) : []);
/** Foreplay's categories as the page sent them back — short strings only. */
const tagsIn = (v: unknown): FpTags | null => {
  if (!v || typeof v !== "object") return null;
  const t = v as Record<string, unknown>, s = (x: unknown, n: number) => (typeof x === "string" ? x.slice(0, n) : null);
  return { niches: list(t.niches, 3), category: s(t.category, 60), market: s(t.market, 10), targeting: s(t.targeting, 200), content: list(t.content, 3), emotions: list(t.emotions, 3), persona: s(t.persona, 40) };
};
const str = (v: unknown, n: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, n) : "");

/**
 * Iris decodes one competitor ad the brand picked: its angle, hook, camera and edit. `peek` only returns a breakdown already made.
 * Signed-in members of the brand only. A route, not a server action, so several ads decode at once.
 */
export async function POST(req: NextRequest) {
  await requireMember();
  const b = (await req.json().catch(() => null)) as { slug?: string; ad?: Record<string, unknown>; force?: boolean; peek?: boolean } | null;
  const a = b?.ad;
  const id = str(a?.id, 140);
  if (!b?.slug || !a || !/^(fp:[\w-]{1,80}|asset:[0-9a-f-]{36}|[\w:.-]{1,120})$/i.test(id)) return NextResponse.json({ error: "Missing ad." }, { status: 400 });
  const brand = await getBrand(String(b.slug));
  // A peek never asks Iris; Meta's Ad Library record is free to look up, so it is.
  if (b.peek) { const [decoded, meta] = await Promise.all([getDecoded(brand.id, id), libInfoSoon(brand.id, { id, page: str(a.page, 60), text: str(a.text, 800) })]); return NextResponse.json({ decoded, meta }); }
  if (!aiReady()) return NextResponse.json({ error: "Iris needs the Claude API key." });
  const kind = (["image", "video", "carousel", "text"] as const).find((k) => k === a.kind) ?? "text";
  const ad: DecodeIn = {
    id, page: str(a.page, 60) || "A competitor", text: str(a.text, 800), title: str(a.title, 160) || null,
    days: typeof a.days === "number" && Number.isFinite(a.days) ? Math.round(a.days) : null, running: a.running === true, kind,
    asset: typeof a.asset === "string" && /^[0-9a-f-]{36}$/i.test(a.asset) ? a.asset : null,
    image: url(a.image), video: url(a.video), says: str(a.says, 1500) || null,
    cards: (Array.isArray(a.cards) ? a.cards : []).map(url).filter((u): u is string => Boolean(u)).slice(0, 8),
    fid: typeof a.fid === "string" && /^[\w-]{1,80}$/.test(a.fid) ? a.fid : null, tags: tagsIn(a.tags),
  };
  // Meta's Ad Library record of the same ad first (who it reached, where, what was targeted), so Iris reads the audience off real numbers.
  const meta = await libInfoSoon(brand.id, { id, page: ad.page, text: ad.text });
  const decoded = await decodeAd(brand.id, ad, b.force === true, meta).catch((e: Error) => { console.error("decode", e.message.slice(0, 160)); return null; });
  return NextResponse.json(decoded ? { decoded, meta } : { error: "Iris couldn’t read this ad — try again.", meta });
}
