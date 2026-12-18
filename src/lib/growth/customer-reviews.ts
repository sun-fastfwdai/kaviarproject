import "server-only";
import { z } from "zod";
import { and, eq, sql } from "drizzle-orm";
import { db, schema } from "../db";
import { ask, searchWeb } from "../ai/client";
import { readPage } from "../ai/site";
import { read, write } from "../seo/run";
import { channelOf, parseReviews, sourceName, type CustomerReview } from "./reviews-rules";
import { tpBusiness, tpQuotes } from "./trustpilot";

export type { CustomerReview };

const KEY = "customer-reviews";

function keep(rows: CustomerReview[], row: CustomerReview) {
  const text = row.text.replace(/\s+/g, " ").trim().slice(0, 400);
  if (text.length < 12 || rows.some((x) => x.text.toLowerCase() === text.toLowerCase())) return;
  rows.push({ ...row, text });
}

/** The last reading, if one has been saved. */
export async function savedReviews(brandId: string): Promise<{ at: string; reviews: CustomerReview[] } | null> {
  const was = await read<{ at?: string; reviews?: CustomerReview[] }>(brandId, KEY);
  if (!was?.at || !Array.isArray(was.reviews)) return null;
  const reviews = was.reviews.filter((r) => r && typeof r.text === "string" && typeof r.channel === "string");
  return { at: was.at, reviews };
}

/**
 * Read what customers have said: the brand's own product pages, Amazon, TikTok, social, and the other public review pages.
 * Saved so the page does not search again on every visit.
 */
export async function gatherReviews(brandId: string): Promise<{ at: string; reviews: CustomerReview[] }> {
  const reviews: CustomerReview[] = [];
  const [[shop], brand] = await Promise.all([
    db.select({ details: schema.connections.details }).from(schema.connections).where(and(eq(schema.connections.brandId, brandId), eq(schema.connections.provider, "shopify"))).limit(1),
    db.select({ name: schema.brands.name, website: schema.brands.website }).from(schema.brands).where(eq(schema.brands.id, brandId)).limit(1).then((r) => r[0]),
  ]);
  const host = (shop?.details as { primaryHost?: string } | undefined)?.primaryHost ?? null;
  const name = brand?.name ?? "This brand";
  const site = brand?.website ?? (host ? `https://${host}` : "");

  if (host) {
    const products = await db.execute(sql`select handle from shop_products where brand_id = ${brandId} and handle is not null and coalesce(status, 'ACTIVE') = 'ACTIVE' order by total_inventory desc nulls last limit 4`)
      .then((r) => r.rows as { handle: string }[]);
    const pages = await Promise.all(products.map(async (p) => ({ url: `https://${host}/products/${p.handle}`, page: await readPage(`https://${host}/products/${p.handle}`).catch(() => null) })));
    for (const { url, page } of pages) {
      if (!page) continue;
      for (const q of parseReviews(page.html).reviews) keep(reviews, { text: q.text, source: q.source, url, stars: q.stars ?? null, channel: "store" });
    }
  }

  const found = await searchWeb({
    system: "You find what real customers say about a brand. Search Amazon reviews, TikTok comments and shop reviews, Instagram comments, Reddit, YouTube, and review sites. Quote customers word for word, each quote right after the page it comes from. Only genuine customer words; no marketing copy, no press, no paraphrase. If you find none, say so.",
    prompt: `Brand: ${name}${site ? ` (${site})` : ""}. Find up to 12 customer reviews or comments. Include Amazon, TikTok, and social when they exist. Say which product each one is about when you can tell.`,
    maxUses: 6,
  }).catch(() => null);
  if (found?.sources.length) {
    const out = await ask("iris", {
      system: "From these research notes, list each customer quote exactly as written in the notes, with the number of its source: the S# it is marked with, or else the S# whose address or title matches the page the notes list it under. Skip anything that isn't a customer's own words, and any quote whose page isn't in the list.",
      content: `${found.text}\n\nSources:\n${found.sources.map((s, i) => `S${i + 1}: ${s.title} — ${s.url}`).join("\n")}`,
      schema: z.object({ quotes: z.array(z.object({ text: z.string(), source: z.number().describe("The N of S#"), stars: z.number().nullable() })) }),
      maxTokens: 3000,
    });
    for (const q of out?.quotes ?? []) {
      const s = found.sources[q.source - 1];
      const text = q.text.replace(/^["“]|["”]$/g, "").trim();
      if (!s || text.length < 12) continue;
      const nameOf = sourceName(s.url);
      keep(reviews, { text, source: nameOf, url: s.url, stars: q.stars, channel: channelOf(nameOf, s.url) });
    }
  }

  if (host) {
    const tp = await tpBusiness(brandId, host).catch(() => null);
    if (tp) for (const q of tpQuotes(tp)) keep(reviews, { text: q.text, source: "Trustpilot", url: q.url ?? null, stars: q.stars ?? null, channel: "web" });
  }

  const saved = { at: new Date().toISOString(), reviews: reviews.slice(0, 40) };
  await write(brandId, KEY, saved as unknown as Record<string, unknown>);
  return saved;
}
