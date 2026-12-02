import "server-only";
import { desc, eq } from "drizzle-orm";
import { db, schema } from "../db";
import { read, write } from "../seo/run";
import { adLibraryToken, BASE, daysSince, findPages, groupAds, lib, norm, RICH, samePage, type Raw } from "./adlib";
import type { LibAd, RivalAds } from "./types";

/**
 * What Meta's Ad Library says about one competitor ad — most often one Foreplay found (Foreplay's ad IDs are Meta's Library IDs): the
 * people it reached in the EU and UK, who they were by age and gender, where, what was targeted, who paid and how long it ran.
 * Meta's API won't open an ad by its ID, so it is found on the competitor's own Pages by its opening words (the result is matched to the ID) — "words": Meta's numbers for the same words as they
 * ran in the EU and UK. Meta lists an ordinary ad only when it reached someone in the EU or UK, so a US-only ad has none (match null).
 * Kept 7 days per brand.
 */
export type LibInfo = {
  at: string; match: "ad" | "words" | null; page: string | null; start: string | null; stop: string | null; days: number | null; copies: number;
  reach: number | null; audience: LibAd["audience"] | null; countries: { code: string; reach: number }[]; target: LibAd["target"] | null; payer: string | null;
  platforms: string[]; languages: string[];
  how?: string; // how it was looked up — each step and what Meta answered
};
const KEEP = 7 * 86_400_000;
const keyOf = (id: string) => `libof4:${id.replace(/^fp:/, "").slice(0, 100)}`;
const none = (): LibInfo => ({ at: new Date().toISOString(), match: null, page: null, start: null, stop: null, days: null, copies: 0, reach: null, audience: null, countries: [], target: null, payer: null, platforms: [], languages: [] });
const infoOf = (a: LibAd, match: "ad" | "words"): LibInfo => ({
  at: new Date().toISOString(), match, page: a.page, start: a.start, stop: a.stop, days: daysSince(a.start, a.stop ? Date.parse(a.stop) : Date.now()), copies: a.copies ?? 1,
  reach: a.reach, audience: a.audience ?? null, countries: a.countries ?? [], target: a.target ?? null, payer: a.payer ?? null, platforms: a.platforms ?? [], languages: a.languages ?? [],
});
/** The ad's opening words to search Meta by — no links, emoji or punctuation. */
const opening = (t: string) => t.replace(/https?:\/\/\S+/g, " ").replace(/[^\p{L}\p{N}'’ ]+/gu, " ").split(/\s+/).filter(Boolean).slice(0, 7).join(" ");

export async function getLibInfo(brandId: string, id: string): Promise<LibInfo | null> {
  const v = await read<LibInfo>(brandId, keyOf(id)).catch(() => null);
  return v?.at && Date.now() - Date.parse(v.at) < KEEP ? v : null;
}

export async function libInfo(brandId: string, ad: { id: string; page: string; text: string }): Promise<LibInfo | null> {
  if (ad.id.startsWith("asset:")) return null;
  const had = await getLibInfo(brandId, ad.id);
  if (had) return had;
  const metaId = ad.id.replace(/^fp:/, "");
  // 1. Already read: the competitor's ads Kaviar keeps from the Library.
  const [mr] = await db.select({ rivals: schema.marketResearch.rivals }).from(schema.marketResearch).where(eq(schema.marketResearch.brandId, brandId)).orderBy(desc(schema.marketResearch.updatedAt)).limit(1);
  const rivals = ((mr?.rivals as RivalAds[] | null) ?? []);
  const kept = rivals.flatMap((x) => x.ads ?? []).find((a) => a.id === metaId || a.ids?.includes(metaId));
  let out: LibInfo;
  if (kept) out = infoOf(kept, "ad");
  else {
    const token = await adLibraryToken(brandId);
    if (!token) return null; // no Meta login on the team: nothing to ask, nothing kept
    // A refused or failed call is never kept as "not listed": the ad is looked up again next time.
    let failed = false;
    const ask = async (params: Record<string, string>): Promise<Raw[]> => {
      try { return (await lib({ ...params, fields: RICH }, token)).data ?? []; }
      catch (e) {
        if (/\(100\)/.test((e as Error).message)) { const r = await lib({ ...params, fields: BASE }, token).catch((x: Error) => { console.error("libinfo · search", x.message.slice(0, 200)); return null; }); if (r) return r.data ?? []; }
        else console.error("libinfo · search", (e as Error).message.slice(0, 200));
        failed = true; return [];
      }
    };
    let raw: Raw[] = [], match: "ad" | "words" = "ad";
    const how: string[] = [];
    // 2. On the competitor's own Pages, the ads that open with the same words — exactly, else the same words in any order.
    {
      const q = opening(ad.text);
      const known = rivals.filter((x) => samePage(x.name, ad.page) || (x.pages ?? []).some((p) => samePage(p.name, ad.page))).flatMap((x) => (x.pages ?? []).map((p) => p.id));
      // Foreplay names a brand as its Page reads ("ANUA_Global"): Meta is searched by the plain name ("ANUA").
      const plain = ad.page.replace(/[_\-.]+/g, " ").replace(/\b(global|official|us|usa|uk|eu|store|shop|beauty|skincare|cosmetics)\b/gi, " ").replace(/\s+/g, " ").trim() || ad.page;
      const ids = [...new Set(known.length ? known : (await findPages(plain, token).catch(() => [])).map((p) => p.id))].slice(0, 10);
      how.push(`pages: ${ids.length}${known.length ? " (kept)" : " (searched)"} · words: ${q}`);
      if (ids.length && q.split(" ").length >= 4) {
        let rows = await ask({ search_page_ids: JSON.stringify(ids), search_terms: q, search_type: "KEYWORD_EXACT_PHRASE", ad_active_status: "ALL", limit: "50" });
        if (!rows.length && !failed) { rows = (await ask({ search_page_ids: JSON.stringify(ids), search_terms: q, search_type: "KEYWORD_UNORDERED", ad_active_status: "ALL", limit: "50" })); how.push(`any order: ${rows.length}`); }
        const same = rows.filter((x) => x.id === metaId);
        how.push(`found ${rows.length} · same id ${same.length}${failed ? " · failed" : ""}`);
        if (same.length) raw = same;
        else {
          // Same opening (the first 40 letters), else the ads sharing most of its words — never ads that only share a few.
          const t = norm(ad.text).slice(0, 40), close = rows.filter((x) => norm(x.ad_creative_bodies?.[0] ?? "").slice(0, 40) === t);
          const words = new Set(q.toLowerCase().split(" ")), share = (x: Raw) => { const w = (x.ad_creative_bodies?.[0] ?? "").toLowerCase().replace(/[^\p{L}\p{N}'’ ]+/gu, " ").split(/\s+/).slice(0, 20); return [...words].filter((v) => w.includes(v)).length / words.size; };
          raw = close.length ? close : rows.filter((x) => share(x) >= 0.85); match = "words";
        }
      }
    }
    const g = raw.length ? groupAds(raw, ad.page).sort((a, b) => (b.reach ?? 0) - (a.reach ?? 0))[0] : null;
    if (!g && failed) return null;
    out = { ...(g ? infoOf(g, match) : none()), how: how.join(" | ").slice(0, 600) };
  }
  await write(brandId, keyOf(ad.id), out as unknown as Record<string, unknown>).catch(() => undefined);
  return out;
}

/** The same, never longer than `ms` (Meta's rate limits make it wait): null when it didn't come back in time. */
export const libInfoSoon = (brandId: string, ad: { id: string; page: string; text: string }, ms = 25_000) =>
  Promise.race([libInfo(brandId, ad).catch(() => null), new Promise<null>((ok) => setTimeout(() => ok(null), ms))]);

/** What an agent reads of it: Meta's record of who the ad reached, in plain fields. */
export const libBrief = (m: LibInfo | null) => (m?.match ? {
  record: m.match === "ad" ? "this ad, as Meta's Ad Library lists it" : "ads with these same words on the competitor's Pages, as Meta's Ad Library lists them",
  reachedInEuAndUk: m.reach, ranDays: m.days, copies: m.copies,
  whoSawIt: m.audience ? { biggest: m.audience.top, biggestShare: Math.round(m.audience.topShare * 100) / 100, women: Math.round(m.audience.women * 100) / 100, byAge: m.audience.ages.map((a) => `${a.age} ${Math.round(a.share * 100)}%`) } : null,
  countries: m.countries.slice(0, 4).map((c) => c.code), targeted: m.target, paidBy: m.payer, platforms: m.platforms,
} : null);
