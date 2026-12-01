import "server-only";
import { read, write } from "../seo/run";
import type { Quote } from "./reviews-rules";

/**
 * Trustpilot's Data Solutions API (developers.trustpilot.com/data-solutions-get-started): the public reviews of any business on
 * Trustpilot, found by its website — the brand's own, and its competitors'. Access is through Trustpilot's waitlist; the key goes in
 * Vercel as TRUSTPILOT_API_KEY. Trustpilot asks that shown reviews be refreshed every 24 hours (and deletions mirrored within 28 days),
 * so a business's reviews are kept here for a day at most and read again after that.
 */
const API = "https://datasolutions.trustpilot.com/v1";
const DAY = 24 * 3600_000;
export const tpKey = () => process.env.TRUSTPILOT_API_KEY?.trim() || process.env.TRUSTPILOT_KEY?.trim() || null;
export const tpReady = () => Boolean(tpKey());

type Unit = { id: string; displayName?: string; name?: string; numberOfReviews?: number; trustScore?: number; stars?: number };
type TpReview = { id: string; stars?: number; title?: string; text?: string; language?: string; createdAt?: string; isVerified?: boolean };
export type TpBusiness = { at: string; domain: string; name: string; id: string; reviews: number | null; score: number | null; list: { text: string; stars: number | null; at: string | null }[] };

async function get<T>(path: string): Promise<T | null> {
  const key = tpKey();
  if (!key) return null;
  const r = await fetch(`${API}${path}`, { headers: { apikey: key, accept: "application/json" }, cache: "no-store", signal: AbortSignal.timeout(15_000) }).catch(() => null);
  return r?.ok ? ((await r.json()) as T) : null;
}
const hostOf = (v: string) => { try { return new URL(/^https?:\/\//.test(v) ? v : `https://${v}`).hostname.replace(/^www\./, ""); } catch { return null; } };

/** A business on Trustpilot and its latest reviews, from its website. Kept for a day. */
export async function tpBusiness(brandId: string, website: string): Promise<TpBusiness | null> {
  const domain = hostOf(website);
  if (!domain || !tpReady()) return null;
  const k = `trustpilot:${domain}`, was = await read<TpBusiness>(brandId, k).catch(() => null);
  if (was?.at && Date.now() - Date.parse(was.at) < DAY) return was;
  const found = await get<{ businessUnits?: Unit[] } | Unit[]>(`/business-units?domain=${encodeURIComponent(domain)}`);
  const unit = Array.isArray(found) ? found[0] : found?.businessUnits?.[0];
  if (!unit?.id) return null;
  // The full list needs Trustpilot's Insights tier; the Display tier gives the latest five.
  const all = await get<{ reviews?: TpReview[] } | TpReview[]>(`/business-units/${unit.id}/reviews`);
  const latest = all ? null : await get<{ reviews?: TpReview[] } | TpReview[]>(`/business-units/${unit.id}/reviews/latest?limit=5`);
  const rows = ((Array.isArray(all) ? all : all?.reviews) ?? (Array.isArray(latest) ? latest : latest?.reviews) ?? []).filter((r) => (r.text ?? "").trim().length >= 12);
  const out: TpBusiness = { at: new Date().toISOString(), domain, id: unit.id, name: unit.displayName ?? unit.name ?? domain, reviews: unit.numberOfReviews ?? null, score: unit.trustScore ?? unit.stars ?? null,
    list: rows.slice(0, 20).map((r) => ({ text: `${r.title ? `${r.title}. ` : ""}${r.text}`.replace(/\s+/g, " ").trim().slice(0, 400), stars: r.stars ?? null, at: r.createdAt ?? null })) };
  await write(brandId, k, out as unknown as Record<string, unknown>);
  return out;
}

/** A business's Trustpilot reviews as quotes: shown with Trustpilot's name and link, used for their point (not quoted in ads). */
export const tpQuotes = (b: TpBusiness, about?: string): Quote[] =>
  b.list.map((r) => ({ text: r.text, source: about ? `Trustpilot · ${about}` : "Trustpilot", url: `https://www.trustpilot.com/review/${b.domain}`, stars: r.stars, quotable: false }));
